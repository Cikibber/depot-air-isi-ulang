#include "process.h"

#include <math.h>
#include <stdio.h>
#include <string.h>

namespace L = contract::limits;
using contract::TxResult;

static_assert(JARAK_PENUH_DARURAT_CM >= L::level_emergencyMinCm, "JARAK_PENUH_DARURAT_CM tidak boleh di bawah 5 cm");
static_assert(JARAK_PENUH_LEPAS_CM > JARAK_PENUH_DARURAT_CM, "batas lepas harus di atas batas darurat");
static_assert(TANK_EMPTY_CM - L::pid_setpointMaxPct / 100 * (TANK_EMPTY_CM - TANK_FULL_CM) > JARAK_PENUH_DARURAT_CM,
              "setpoint maksimum harus di bawah level darurat penuh");

// Prioritas alarm_code (satu alarm aktif yang dilaporkan), sama dengan simulator dashboard.
static const Alarm ALARM_PRIORITY[] = {
    Alarm::LEVEL_SENSOR_FAIL, Alarm::PUMP_NO_RISE, Alarm::STOP_PRESSED, Alarm::TDS_HIGH, Alarm::PH_OUT,
    Alarm::SENSOR_INVALID, Alarm::FLOW_NONE, Alarm::LEVEL_LOW_STOP, Alarm::QUALITY_NOT_READY, Alarm::LEVEL_FULL,
};

static void copyStr(char* dst, size_t n, const char* src) {
  strncpy(dst, src ? src : "", n - 1);
  dst[n - 1] = '\0';
}

bool setpointValid(float pct) {
  return isfinite(pct) && pct >= L::pid_setpointMinPct && pct <= L::pid_setpointMaxPct;
}

Process::Process(const HwFlags& hw, EventSink& sink) : hw_(hw), sink_(sink) {}

void Process::loadSettings(Mode mode, float setpointPct, int32_t tariff, float targetL) {
  mode_ = mode;
  if (setpointValid(setpointPct)) setpoint_ = setpointPct;
  if (tariff > 0) tariff_ = tariff;
  if (targetL > 0 && targetL <= L::targetVolumeMaxL) targetL_ = targetL;
}

bool Process::addCard(const char* name, int32_t balance) {
  if (nCards_ >= MAX_CARDS || !name || !*name || findCard(name) >= 0) return false;
  copyStr(cards_[nCards_].name, sizeof cards_[0].name, name);
  cards_[nCards_].balance = balance < 0 ? 0 : balance;
  nCards_++;
  return true;
}

int Process::findCard(const char* name) const {
  for (int i = 0; i < nCards_; i++) if (name && strcmp(cards_[i].name, name) == 0) return i;
  return -1;
}

int32_t Process::opSession() const {
  return hw_.rfid && contract::OPERATOR_SESSION_REQUIRED ? static_cast<int32_t>(ceilf(session_)) : contract::OP_SESSION_NOT_USED;
}

float Process::levelPct() const {
  const float p = (TANK_EMPTY_CM - levelCm_) / (TANK_EMPTY_CM - TANK_FULL_CM) * 100.0f;
  return p < 0 ? 0 : (p > 100 ? 100 : p);
}

Alarm Process::alarmCode() const {
  for (Alarm a : ALARM_PRIORITY) if (alarmActive(a)) return a;
  return Alarm::NONE;
}

void Process::setAlarm(Alarm a, bool on) {
  if (on == alarmActive(a)) return;
  const uint32_t bit = 1u << static_cast<int>(a);
  alarms_ = on ? (alarms_ | bit) : (alarms_ & ~bit);
  JsonDocument d;
  d["ts"] = now_;
  d["code"] = contract::ALARM_NAMES[static_cast<int>(a)];
  d["active"] = on;
  d["message"] = contract::ALARM_MESSAGES[static_cast<int>(a)];
  sink_.onEvent(contract::ev::alarm, d.as<JsonObjectConst>());
}

/** Pompa OFF selalu langsung; ON hanya bila sudah lewat POMPA_JEDA_MS sejak perubahan terakhir. */
void Process::setPump(bool want) {
  if (want == pump_) return;
  if (want && (t_ - lastSwitchT_) * 1000.0f < POMPA_JEDA_MS) return;
  pump_ = want;
  lastSwitchT_ = t_;
}

void Process::raiseFault(Alarm a) {
  setAlarm(a, true);
  run_ = RunState::FAULT;
  setPump(false);
  manualOn_ = false;
  noRiseTracking_ = false;
  if (tx_.active) endTx(TxResult::DIHENTIKAN, "fault");
  valve_ = false;
}

void Process::doStop() {
  if (run_ != RunState::FAULT) run_ = RunState::STOPPED;
  setAlarm(Alarm::STOP_PRESSED, true);
  setPump(false);
  manualOn_ = false;
  noRiseTracking_ = false;
  if (tx_.active) endTx(TxResult::DIHENTIKAN, "dihentikan operator");
  valve_ = false;
}

void Process::tick(const SensorInput& in, float dt, int64_t nowMs) {
  t_ += dt;
  now_ = nowMs;
  if (hw_.rfid) { session_ -= dt; if (session_ < 0) session_ = 0; } else session_ = 0;

  updateLevel(in);
  updateQuality(in);
  updatePump(dt);

  updateDist();
  stepTransaction(in, dt);
  updateDist();
  setAlarm(Alarm::QUALITY_NOT_READY, QUALITY_INTERLOCK && full_ && !qualityOk());
  if (levelOk_) setAlarm(Alarm::LEVEL_LOW_STOP, false);
  if (!hw_.valve) valve_ = false;  // tidak pernah menyentuh relay selama belum terpasang
}

/** Median 5 bacaan valid terakhir; 5 gagal berturut-turut -> fault. Batas jual dan darurat. */
void Process::updateLevel(const SensorInput& in) {
  if (in.levelValid) {
    levelFails_ = 0;
    readings_[iReading_] = in.levelCm;
    iReading_ = (iReading_ + 1) % 5;
    if (nReadings_ < 5) nReadings_++;
    float s[5];
    for (int i = 0; i < nReadings_; i++) s[i] = readings_[i];
    for (int i = 1; i < nReadings_; i++)  // insertion sort, 5 elemen
      for (int j = i; j > 0 && s[j - 1] > s[j]; j--) { const float x = s[j]; s[j] = s[j - 1]; s[j - 1] = x; }
    levelCm_ = s[nReadings_ / 2];
    haveLevel_ = true;
  } else if (++levelFails_ >= static_cast<int>(L::levelSensorFailCount) && run_ != RunState::FAULT) {
    raiseFault(Alarm::LEVEL_SENSOR_FAIL);
  }
  if (!haveLevel_) return;
  levelOk_ = levelCm_ <= JARAK_MIN_JUAL_CM;
  // Darurat penuh: aktif di <= 5 cm, hilang setelah jarak naik lagi di atas 7 cm.
  if (levelCm_ <= JARAK_PENUH_DARURAT_CM) full_ = true;
  else if (levelCm_ > JARAK_PENUH_LEPAS_CM) full_ = false;
  setAlarm(Alarm::LEVEL_FULL, full_);
}

void Process::updateQuality(const SensorInput& in) {
  if (in.tdsValid) {
    tds_ = in.tds;
    if (tds_ >= L::tds_close) tdsQ_ = Q::BAD; else if (tds_ <= L::tds_open) tdsQ_ = Q::OK;
  }
  if (in.phValid) {
    ph_ = in.ph;
    if (ph_ < L::ph_closeMin || ph_ > L::ph_closeMax) phQ_ = Q::BAD;
    else if (ph_ >= L::ph_openMin && ph_ <= L::ph_openMax) phQ_ = Q::OK;
  }
  phV_ = in.phV;
  flow_ = in.flowValid ? in.flowLpm : 0;
  // TDS/pH hanya ikut validitas bila interlock aktif; flow hanya bila valve terpasang.
  sensorsValid_ = (!QUALITY_INTERLOCK || (in.tdsValid && in.phValid)) && (!hw_.valve || in.flowValid);
  setAlarm(Alarm::TDS_HIGH, QUALITY_INTERLOCK && tdsQ_ == Q::BAD);
  setAlarm(Alarm::PH_OUT, QUALITY_INTERLOCK && phQ_ == Q::BAD);
  setAlarm(Alarm::SENSOR_INVALID, !sensorsValid_);
}

bool Process::qualityOk() const { return tdsQ_ == Q::OK && phQ_ == Q::OK; }

/** PID level -> PWM di AUTO, manualPump (PWM 100 %) di MANUAL; pengaman berlaku di semua mode. */
void Process::updatePump(float dt) {
  if (full_) manualOn_ = false;
  const bool allowed = run_ == RunState::RUNNING && haveLevel_ && !full_;
  if (allowed && mode_ == Mode::AUTO) {
    pidOut_ = pid_.step(setpoint_, levelPct(), dt);
    pwm_ = pidToPwm(pidOut_, PWM_MIN_PCT, L::pid_offBelowPct);
  } else {
    pid_.reset();
    pidOut_ = 0;
    pwm_ = allowed && manualOn_ ? 100.0f : 0.0f;
  }
  setPump(pwm_ > 0);

  // PUMP_NO_RISE: output besar selama POMPA_MAKS_DETIK tanpa jarak turun >= POMPA_MIN_TURUN_CM.
  // Output kecil tidak diawasi: di sekitar setpoint PID memang menahan level tetap. Bila pompa rusak,
  // integral menaikkan output sampai batas ini sehingga fault tetap muncul.
  const float effort = mode_ == Mode::AUTO ? pidOut_ : pwm_;
  if (pump_ && run_ == RunState::RUNNING && effort >= L::pump_noRiseMinOutPct) {
    if (!noRiseTracking_) { noRiseTracking_ = true; noRiseSince_ = t_; noRiseRefCm_ = levelCm_; }
    else if (levelCm_ <= noRiseRefCm_ - POMPA_MIN_TURUN_CM) { noRiseSince_ = t_; noRiseRefCm_ = levelCm_; }
    else if (t_ - noRiseSince_ >= POMPA_MAKS_DETIK) raiseFault(Alarm::PUMP_NO_RISE);
  } else {
    noRiseTracking_ = false;
  }
}

void Process::updateDist() {
  auto hold = [this](const char* r) { dist_ = DistStatus::DITAHAN; copyStr(reason_, sizeof reason_, r); };
  if (tx_.active) {
    dist_ = DistStatus::BERJALAN;
    snprintf(reason_, sizeof reason_, "Mengisi %s", tx_.card < 0 ? contract::MANUAL_TX_CARD : cards_[tx_.card].name);
    return;
  }
  if (run_ == RunState::FAULT) return hold("Fault aktif, perlu reset");
  if (run_ == RunState::STOPPED) return hold("Sistem berhenti");
  if (!sensorsValid_) return hold("Sensor tidak valid");
  if (QUALITY_INTERLOCK) {
    if (tdsQ_ == Q::BAD) return hold("TDS ≥ 300 mg/L");
    if (tdsQ_ != Q::OK) return hold("TDS belum ≤ 250 mg/L");
    if (phQ_ == Q::BAD) return hold("pH di luar 6,5 sampai 8,5");
    if (phQ_ != Q::OK) return hold("pH belum 6,8 sampai 8,2");
  }
  if (!haveLevel_) return hold("Level belum terbaca");
  if (!levelOk_) return hold("Air di bawah batas jual (jarak > 16 cm)");
  dist_ = DistStatus::SIAP;
  copyStr(reason_, sizeof reason_, QUALITY_INTERLOCK ? "Kualitas air lolos, level cukup" : "Level cukup (TDS/pH hanya monitoring)");
}

// ---------------- transaksi ----------------

void Process::emitTx(const char* card, float vol, int32_t cost, TxResult r, const char* note) {
  JsonDocument d;
  d["ts"] = now_;
  d["card"] = card;
  d["volume_l"] = roundf(vol * 100) / 100;
  d["cost_rp"] = cost;
  d["result"] = contract::TXRESULT_NAMES[static_cast<int>(r)];
  d["note"] = note;
  sink_.onEvent(contract::ev::tx, d.as<JsonObjectConst>());
}

/** Mulai transaksi. nullptr = valve dibuka; selain itu alasan penolakan. */
const char* Process::startTx(int card, float target) {
  if (!hw_.valve) return "Valve belum terpasang";
  if (tx_.active) return "Transaksi sedang berjalan";
  if (run_ != RunState::RUNNING) return "Sistem berhenti, tekan START dulu";
  if (dist_ != DistStatus::SIAP) return reason_;
  tx_ = {true, card, 0, 0, 0, target};
  valve_ = true;
  updateDist();
  return nullptr;
}

void Process::customerCard(const char* name, int64_t nowMs) {
  now_ = nowMs;
  if (!hw_.valve || !hw_.rfid || tx_.active) return;
  const int i = findCard(name);
  const int32_t cost = static_cast<int32_t>(lroundf(tariff_ * targetL_));
  auto reject = [&](const char* note) { emitTx(i < 0 ? "Tidak terdaftar" : cards_[i].name, 0, 0, TxResult::DITOLAK, note); };
  if (i < 0) return reject("kartu tidak terdaftar");
  if (cards_[i].balance < cost) return reject("saldo tidak cukup");
  if (const char* why = startTx(i, targetL_)) {
    char note[64];
    copyStr(note, sizeof note, why);
    reject(note);
  }
}

void Process::endTx(TxResult r, const char* note) {
  const int i = tx_.card;
  const float vol = tx_.vol;
  tx_.active = false;
  valve_ = false;
  int32_t cost = static_cast<int32_t>(lroundf(roundf(vol * 100) / 100 * tariff_));
  if (i >= 0) {
    if (cost > cards_[i].balance) cost = cards_[i].balance;
    if (cost > 0) { cards_[i].balance -= cost; sink_.onChanged(CH_BALANCES); }
  }
  // Isi galon dari dashboard: cost_rp = nilai jual (tarif x volume), tidak memotong saldo.
  emitTx(i >= 0 ? cards_[i].name : contract::MANUAL_TX_CARD, vol, cost, r, note);
}

void Process::stepTransaction(const SensorInput& in, float dt) {
  if (!tx_.active) return;
  tx_.vol += in.flowLiters;
  tx_.openS += dt;
  if (tx_.openS > L::flowNone_graceS && flow_ <= 0) tx_.zeroS += dt; else tx_.zeroS = 0;
  if (flow_ > 0) setAlarm(Alarm::FLOW_NONE, false);
  const float spent = tx_.vol * tariff_;

  if (run_ != RunState::RUNNING) endTx(TxResult::DIHENTIKAN, run_ == RunState::FAULT ? "fault" : "dihentikan operator");
  else if (!sensorsValid_ || (QUALITY_INTERLOCK && (tdsQ_ == Q::BAD || phQ_ == Q::BAD))) endTx(TxResult::DIHENTIKAN, "kualitas air");
  else if (!levelOk_) { setAlarm(Alarm::LEVEL_LOW_STOP, true); endTx(TxResult::DIHENTIKAN, "level rendah"); }
  else if (tx_.zeroS >= L::flowNone_windowS) { setAlarm(Alarm::FLOW_NONE, true); endTx(TxResult::DIHENTIKAN, "tidak ada aliran"); }
  else if (tx_.vol >= tx_.target) endTx(TxResult::SELESAI, "");
  else if (tx_.openS * 1000.0f >= VALVE_MAKS_MS) endTx(TxResult::DIHENTIKAN, "batas waktu valve");
  else if (tx_.card >= 0 && spent >= cards_[tx_.card].balance) endTx(TxResult::DIHENTIKAN, "saldo habis");
}

// ---------------- Tahap 4: tombol dan kartu operator ----------------

void Process::stopButton(int64_t nowMs) { now_ = nowMs; doStop(); }
void Process::operatorCard() { if (hw_.rfid) session_ = L::sessionS; }

// ---------------- keluaran JSON ----------------

static float r1(float v) { return roundf(v * 10) / 10; }
static float r2(float v) { return roundf(v * 100) / 100; }

void Process::writeTelemetry(JsonObject o) const {
  namespace T = contract::tele;
  if (haveLevel_) {
    o[T::level_cm] = r1(levelCm_);
    o[T::level_pct] = r1(levelPct());
  }
  o[T::tds_mgl] = lroundf(tds_);
  o[T::ph] = r2(ph_);
  o[T::ph_v] = r2(phV_);
  o[T::flow_lpm] = r2(flow_);
  o[T::volume_tx_l] = r2(txVolume());
  o[T::pid_out_pct] = r1(pidOut_);
  o[T::pwm_pct] = r1(pwmPct());
  o[T::mode] = contract::MODE_NAMES[static_cast<int>(mode_)];
  o[T::run_state] = contract::RUNSTATE_NAMES[static_cast<int>(run_)];
  o[T::pump_cmd] = contract::PUMPCMD_NAMES[static_cast<int>(pump_ ? contract::PumpCmd::ON : contract::PumpCmd::OFF)];
  o[T::valve_cmd] = contract::VALVECMD_NAMES[static_cast<int>(valve_ ? contract::ValveCmd::OPEN : contract::ValveCmd::CLOSED)];
  o[T::dist_status] = contract::DISTSTATUS_NAMES[static_cast<int>(dist_)];
  o[T::dist_reason] = reason_;
  o[T::alarm_code] = contract::ALARM_NAMES[static_cast<int>(alarmCode())];
  o[T::op_session_s] = opSession();
}

void Process::writeAttributes(JsonObject o, uint32_t mask) const {
  namespace A = contract::attr;
  if (mask & CH_SETPOINT) o[A::setpoint_pct] = setpoint_;
  if (mask & CH_TARIFF) o[A::tariff_rp_per_l] = tariff_;
  if (mask & CH_TARGET) o[A::target_volume_l] = targetL_;
  if (mask & CH_BALANCES) {
    JsonObject b = o[A::balances].to<JsonObject>();
    for (int i = 0; i < nCards_; i++) b[cards_[i].name] = cards_[i].balance;
  }
  if (mask & CH_HW) {
    JsonObject h = o[A::hw].to<JsonObject>();
    h[contract::hw::valve] = hw_.valve;
    h[contract::hw::rfid] = hw_.rfid;
    h[contract::hw::lcd] = hw_.lcd;
    h[contract::hw::stop_btn] = hw_.stop_btn;
    o[A::fw_version] = FW_VERSION;
    o[A::pid_kp] = pid_.kp;
    o[A::pid_ki] = pid_.ki;
    o[A::pid_kd] = pid_.kd;
    o[A::flow_pulses_per_l] = FLOW_PULSES_PER_L;
    o[A::quality_calibrated] = QUALITY_CALIBRATED != 0;
    o[A::quality_interlock] = QUALITY_INTERLOCK != 0;
  }
}
