// Mesin proses depot (HANDOFF_PERUBAHAN_DESAIN.md): pompa PWM dengan PID level (HC-SR04),
// pengaman level/pompa, status distribusi, transaksi, dan RPC.
// Logika murni (tanpa Arduino), dimiliki SATU task kontrol. Diuji dengan `pio test -e native`.
#pragma once
#include <ArduinoJson.h>
#include <stdint.h>
#include "config.h"
#include "contract.h"
#include "pid.h"

using contract::Alarm;
using contract::DistStatus;
using contract::Mode;
using contract::Rpc;
using contract::RunState;

struct HwFlags { bool valve, rfid, lcd, stop_btn; };

/** Satu cuplikan sensor (200 ms). levelCm = satu bacaan jarak mentah (median dihitung Process). */
struct SensorInput {
  bool levelValid = false; float levelCm = 0;
  bool tdsValid = false;   float tds = 0;
  bool phValid = false;    float ph = 0; float phV = 0;
  bool flowValid = true;   float flowLpm = 0;
  float flowLiters = 0;    // volume sejak cuplikan sebelumnya
};

/** Penerima kejadian dan perubahan atribut (task jaringan / NVS di ESP32, perekam di tes). */
class EventSink {
 public:
  virtual ~EventSink() = default;
  /** key = tx_event | alarm_event | cmd_log; value = objek JSON kejadian. */
  virtual void onEvent(const char* key, JsonObjectConst value) = 0;
  /** mask = gabungan bit Process::CH_*. */
  virtual void onChanged(uint32_t mask) = 0;
};

constexpr int MAX_CARDS = 8;
struct Card { char name[24]; int32_t balance; };

/** Setpoint level (%) dalam rentang yang diizinkan. Sama dengan setSetpoint di src/contract.ts. */
bool setpointValid(float pct);

class Process {
 public:
  // bit perubahan (atribut klien dan/atau NVS)
  static constexpr uint32_t CH_SETPOINT = 1, CH_TARIFF = 2, CH_TARGET = 4, CH_BALANCES = 8,
                            CH_MODE = 32, CH_HW = 64;

  Process(const HwFlags& hw, EventSink& sink);

  // ----- state awal dari NVS (dipanggil sebelum tick pertama) -----
  void loadSettings(Mode mode, float setpointPct, int32_t tariff, float targetL);
  bool addCard(const char* name, int32_t balance);

  /** Satu siklus kontrol. nowMs = epoch ms (0 bila waktu belum sinkron). */
  void tick(const SensorInput& in, float dt, int64_t nowMs);

  /**
   * Proses satu RPC; jawaban {ok, reason, applied} ditulis ke reply. Mencatat cmd_log.
   * localSerial = perintah dari Serial Monitor di alat: cek cmd_id, expires_at, dan sesi dilewati
   * karena operator berada di depan alat; validasi parameter dan interlock tetap berlaku.
   */
  void handleRpc(const char* method, JsonVariantConst params, JsonDocument& reply, int64_t nowMs, bool timeSynced,
                 bool localSerial = false);

  // ----- Tahap 4 -----
  void stopButton(int64_t nowMs);        // sama dengan RPC stop
  void operatorCard();                   // mulai sesi operator 5 menit
  /** Kartu pelanggan ditempel. name = nullptr bila UID tidak terdaftar. */
  void customerCard(const char* name, int64_t nowMs);

  // ----- keluaran -----
  bool pumpOn() const { return pump_; }
  /** Duty PWM pompa (0..100 %); selalu 0 bila pompa OFF. */
  float pwmPct() const { return pump_ ? pwm_ : 0; }
  float pidOut() const { return pidOut_; }
  bool valveOpen() const { return valve_; }
  bool haveLevel() const { return haveLevel_; }
  float levelCm() const { return levelCm_; }
  float levelPct() const;
  float setpointPct() const { return setpoint_; }
  RunState runState() const { return run_; }
  Mode mode() const { return mode_; }
  DistStatus distStatus() const { return dist_; }
  const char* distReason() const { return reason_; }
  Alarm alarmCode() const;
  bool alarmActive(Alarm a) const { return (alarms_ >> static_cast<int>(a)) & 1u; }
  int32_t opSession() const;
  int cardCount() const { return nCards_; }
  const Card& card(int i) const { return cards_[i]; }
  int32_t tariff() const { return tariff_; }
  float targetL() const { return targetL_; }
  bool txActive() const { return tx_.active; }
  float txVolume() const { return tx_.active ? tx_.vol : 0; }

  void writeTelemetry(JsonObject out) const;
  void writeAttributes(JsonObject out, uint32_t mask) const;

  float tdsLast() const { return tds_; }
  float phLast() const { return ph_; }
  float phVLast() const { return phV_; }
  float flowLast() const { return flow_; }

 private:
  enum class Q : uint8_t { UNKNOWN, OK, BAD };  // histeresis kualitas

  HwFlags hw_;
  EventSink& sink_;

  // setelan
  float setpoint_ = SETPOINT_DEFAULT_PCT;
  Mode mode_ = Mode::AUTO;
  int32_t tariff_ = TARIFF_DEFAULT_RP;
  float targetL_ = TARGET_VOLUME_DEFAULT_L;

  // state
  RunState run_ = RunState::STOPPED;   // boot: STOPPED, butuh start
  bool pump_ = false, manualOn_ = false, valve_ = false;
  Pid pid_{contract::limits::pid_kp, contract::limits::pid_ki, contract::limits::pid_kd};
  float pidOut_ = 0, pwm_ = 0;         // output PID U dan duty PWM (%)
  float lastSwitchT_ = -1e9f;          // waktu (s) perubahan pompa terakhir, untuk POMPA_JEDA_MS
  float t_ = 0;                        // detik sejak boot (waktu kontrol)
  int64_t now_ = 0;
  uint32_t alarms_ = 0;

  // level (jarak cm, median 5 bacaan valid terakhir)
  float readings_[5] = {0};
  int nReadings_ = 0, iReading_ = 0, levelFails_ = 0;
  float levelCm_ = 0;
  bool haveLevel_ = false, full_ = false, levelOk_ = false;

  // kualitas (monitoring; menahan distribusi hanya bila QUALITY_INTERLOCK)
  float tds_ = 0, ph_ = 0, phV_ = 0, flow_ = 0;
  bool sensorsValid_ = false;
  Q tdsQ_ = Q::UNKNOWN, phQ_ = Q::UNKNOWN;

  // distribusi
  DistStatus dist_ = DistStatus::DITAHAN;
  char reason_[64] = "Sistem berhenti";

  // PUMP_NO_RISE: jendela direset setiap jarak turun >= POMPA_MIN_TURUN_CM
  bool noRiseTracking_ = false;
  float noRiseSince_ = 0, noRiseRefCm_ = 0;

  // sesi operator (detik), dipakai hanya bila hw.rfid
  float session_ = 0;

  // transaksi. card = -1: isi galon dari dashboard (RPC dispense), tanpa kartu dan tanpa potong saldo
  struct { bool active; int card; float vol, openS, zeroS, target; } tx_ = {false, -1, 0, 0, 0, 0};

  // kartu
  Card cards_[MAX_CARDS];
  int nCards_ = 0;

  // cmd_id yang sudah diproses
  char seen_[16][40] = {{0}};
  int seenNext_ = 0;

  void setAlarm(Alarm a, bool on);
  void raiseFault(Alarm a);
  void doStop();
  void setPump(bool want);
  void updateLevel(const SensorInput& in);
  void updateQuality(const SensorInput& in);
  void updatePump(float dt);
  void updateDist();
  bool qualityOk() const;
  const char* startTx(int card, float target);
  void stepTransaction(const SensorInput& in, float dt);
  void endTx(contract::TxResult r, const char* note);
  void emitTx(const char* card, float vol, int32_t cost, contract::TxResult r, const char* note);
  int findCard(const char* name) const;
  bool seenCmd(const char* id);
  const char* validateParams(Rpc m, JsonVariantConst p) const;
  const char* execute(Rpc m, JsonVariantConst p, JsonObject applied);
};
