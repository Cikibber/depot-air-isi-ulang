// RPC dashboard -> ESP32 (DASHBOARD_SPEC 4.5, HANDOFF bagian 3, FIRMWARE_SPEC 5.7 dan 5.8).
#include <math.h>
#include <string.h>

#include "process.h"

namespace L = contract::limits;

static Rpc lookup(const char* m) {
  for (int i = 0; i < static_cast<int>(Rpc::COUNT); i++)
    if (m && strcmp(m, contract::RPC_NAMES[i]) == 0) return static_cast<Rpc>(i);
  return Rpc::COUNT;
}

static bool isNum(JsonVariantConst v) { return v.is<double>() && isfinite(v.as<double>()); }
static bool isPosInt(JsonVariantConst v) {
  if (!isNum(v)) return false;
  const double d = v.as<double>();
  return d > 0 && floor(d) == d;
}

bool Process::seenCmd(const char* id) {
  for (auto& s : seen_) if (strcmp(s, id) == 0) return true;
  strncpy(seen_[seenNext_], id, sizeof seen_[0] - 1);
  seen_[seenNext_][sizeof seen_[0] - 1] = '\0';
  seenNext_ = (seenNext_ + 1) % 16;
  return false;
}

/** Sama dengan validateRpcParams() di src/contract.ts. nullptr = valid. */
const char* Process::validateParams(Rpc m, JsonVariantConst p) const {
  switch (m) {
    case Rpc::stop: case Rpc::start: case Rpc::resetFault: return nullptr;
    case Rpc::setMode: {
      const char* s = p["mode"];
      return (s && (!strcmp(s, "AUTO") || !strcmp(s, "MANUAL"))) ? nullptr : "Mode harus AUTO atau MANUAL";
    }
    case Rpc::setLevelThresholds:
      if (!isNum(p["on_cm"]) || !isNum(p["off_cm"])) return "Batas nyala dan batas mati harus berupa angka";
      return validateThresholds(p["on_cm"].as<float>(), p["off_cm"].as<float>());
    case Rpc::setTariff:
      return isPosInt(p["rp_per_l"]) ? nullptr : "Tarif harus bilangan bulat positif";
    case Rpc::setTargetVolume:
      if (!isNum(p["liters"]) || p["liters"].as<float>() <= 0) return "Volume target harus lebih dari 0";
      return p["liters"].as<float>() <= L::targetVolumeMaxL ? nullptr : "Volume target maksimum 2 L";
    case Rpc::topUp: {
      const char* c = p["card"];
      if (!c || !*c) return "Pilih kartu";
      return isPosInt(p["amount_rp"]) ? nullptr : "Nominal isi ulang harus bilangan bulat positif";
    }
    case Rpc::manualPump:
      return p["on"].is<bool>() ? nullptr : "Perintah pompa harus ON atau OFF";
    case Rpc::dispense: {
      JsonVariantConst v = p["liters"];
      return isNum(v) && v.as<float>() >= L::dispenseMinL - 1e-6f && v.as<float>() <= L::targetVolumeMaxL
                 ? nullptr : "Volume isi 0,1 sampai 2 L";
    }
    default: return "Method tidak dikenal";
  }
}

/** Jalankan perintah yang sudah lolos validasi, fault, dan sesi. nullptr = diterima. */
const char* Process::execute(Rpc m, JsonVariantConst p, JsonObject applied) {
  switch (m) {
    case Rpc::start:
      run_ = RunState::RUNNING;
      setAlarm(Alarm::STOP_PRESSED, false);
      applied["run_state"] = "RUNNING";
      return nullptr;
    case Rpc::setMode: {
      const Mode nm = strcmp(p["mode"].as<const char*>(), "MANUAL") == 0 ? Mode::MANUAL : Mode::AUTO;
      if (nm != mode_) { mode_ = nm; manualOn_ = false; sink_.onChanged(CH_MODE); }
      applied["mode"] = contract::MODE_NAMES[static_cast<int>(mode_)];
      return nullptr;
    }
    case Rpc::setLevelThresholds:
      onCm_ = p["on_cm"].as<float>();
      offCm_ = p["off_cm"].as<float>();
      sink_.onChanged(CH_THRESH);
      applied["pump_on_cm"] = onCm_;
      applied["pump_off_cm"] = offCm_;
      return nullptr;
    case Rpc::setTariff:
      tariff_ = p["rp_per_l"].as<int32_t>();
      sink_.onChanged(CH_TARIFF);
      applied["tariff_rp_per_l"] = tariff_;
      return nullptr;
    case Rpc::setTargetVolume:
      targetL_ = p["liters"].as<float>();
      sink_.onChanged(CH_TARGET);
      applied["target_volume_l"] = targetL_;
      return nullptr;
    case Rpc::topUp: {
      const int i = findCard(p["card"].as<const char*>());
      if (i < 0) return "Kartu tidak terdaftar";
      cards_[i].balance += p["amount_rp"].as<int32_t>();
      sink_.onChanged(CH_BALANCES);
      applied["card"] = cards_[i].name;
      applied["balance_rp"] = cards_[i].balance;
      return nullptr;
    }
    case Rpc::resetFault:
      if (run_ != RunState::FAULT) return "Tidak ada fault aktif";
      if (alarmActive(Alarm::LEVEL_SENSOR_FAIL) && levelFails_ > 0) return "Penyebab fault masih ada: sensor level masih gagal terbaca";
      // PUMP_NO_RISE tidak bisa diamati saat pompa mati; bila masih ada, fault muncul lagi setelah 120 s.
      setAlarm(Alarm::LEVEL_SENSOR_FAIL, false);
      setAlarm(Alarm::PUMP_NO_RISE, false);
      run_ = RunState::STOPPED;
      applied["run_state"] = "STOPPED";
      return nullptr;
    case Rpc::manualPump: {
      const bool on = p["on"].as<bool>();
      if (mode_ != Mode::MANUAL) return "Kontrol pompa manual hanya di mode Manual";
      if (run_ != RunState::RUNNING) return "Sistem berhenti, tekan START dulu";
      if (on && full_) return "Air ≤ 5 cm dari sensor (penuh), pompa tidak boleh menyala";
      if (on && !haveLevel_) return "Level belum terbaca, pompa tidak boleh menyala";
      manualOn_ = on;
      applied["pump_cmd"] = on ? "ON" : "OFF";
      return nullptr;
    }
    case Rpc::dispense: {
      const float liters = p["liters"].as<float>();
      if (const char* why = startTx(-1, liters)) return why;
      applied["valve_cmd"] = "OPEN";
      applied["liters"] = liters;
      return nullptr;
    }
    default: return "Method tidak dikenal";
  }
}

void Process::handleRpc(const char* method, JsonVariantConst p, JsonDocument& reply, int64_t nowMs, bool timeSynced,
                        bool localSerial) {
  now_ = nowMs;
  reply.clear();
  JsonObject applied = reply["applied"].to<JsonObject>();
  const Rpc m = lookup(method);
  const char* cmdId = localSerial ? "serial" : (p["cmd_id"] | "");

  auto decide = [&]() -> const char* {
    if (m == Rpc::COUNT) return "Method tidak dikenal";
    if (!localSerial) {
      if (!*cmdId) return "cmd_id wajib diisi";
      if (seenCmd(cmdId)) return "Perintah ganda, sudah diproses";
      // Waktu belum sinkron: expires_at tidak bisa diperiksa; hanya stop yang diterima.
      if (!timeSynced) { if (m != Rpc::stop) return "Waktu perangkat belum sinkron"; }
      else if (!p["expires_at"].is<int64_t>() || p["expires_at"].as<int64_t>() < nowMs) return "Perintah kedaluwarsa";
    }
    if (const char* bad = validateParams(m, p)) return bad;

    if (m == Rpc::stop) {
      doStop();
      applied["pump_cmd"] = "OFF";
      applied["valve_cmd"] = "CLOSED";
      return nullptr;
    }
    const int mi = static_cast<int>(m);
    if (run_ == RunState::FAULT && !contract::RPC_ALLOWED_IN_FAULT[mi]) {
      return alarmActive(Alarm::PUMP_NO_RISE) ? "Fault aktif (PUMP_NO_RISE), hanya STOP dan reset fault yang diterima"
                                              : "Fault aktif (LEVEL_SENSOR_FAIL), hanya STOP dan reset fault yang diterima";
    }
    // 5.7: tanpa RFID, perintah dashboard dianggap sah (otorisasi akun operator ThingsBoard).
    if (contract::OPERATOR_SESSION_REQUIRED && contract::RPC_NEEDS_SESSION[mi] && hw_.rfid && session_ <= 0 && !localSerial) return "Tidak ada sesi operator";
    return execute(m, p, applied);
  };
  // Alasan bisa menunjuk ke reason_ (status distribusi): salin sebelum ada perubahan state lain.
  char reason[64] = "";
  const char* r = decide();
  if (r) strncpy(reason, r, sizeof reason - 1);

  reply["ok"] = r == nullptr;
  reply["reason"] = reason;
  if (r) reply.remove("applied");

  JsonDocument log;
  log["ts"] = nowMs;
  log["cmd_id"] = cmdId;
  log["method"] = method ? method : "";
  log["ok"] = r == nullptr;
  log["reason"] = reason;
  sink_.onEvent(contract::ev::cmd, log.as<JsonObjectConst>());
}
