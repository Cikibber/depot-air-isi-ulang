// FILE INI DIBUAT OTOMATIS dari src/contract.ts oleh scripts/gen-contract-h.mjs.
// Jangan diedit manual. Ubah src/contract.ts lalu jalankan: npm run gen:contract
#pragma once
#include <stddef.h>
#include <stdint.h>

namespace contract {

// 4.1 Telemetri
namespace tele {
  constexpr const char* level_cm = "level_cm";
  constexpr const char* level_pct = "level_pct";
  constexpr const char* tds_mgl = "tds_mgl";
  constexpr const char* ph = "ph";
  constexpr const char* ph_v = "ph_v";
  constexpr const char* flow_lpm = "flow_lpm";
  constexpr const char* volume_tx_l = "volume_tx_l";
  constexpr const char* pid_out_pct = "pid_out_pct";
  constexpr const char* pwm_pct = "pwm_pct";
  constexpr const char* mode = "mode";
  constexpr const char* run_state = "run_state";
  constexpr const char* pump_cmd = "pump_cmd";
  constexpr const char* valve_cmd = "valve_cmd";
  constexpr const char* dist_status = "dist_status";
  constexpr const char* dist_reason = "dist_reason";
  constexpr const char* alarm_code = "alarm_code";
  constexpr const char* op_session_s = "op_session_s";
}  // namespace tele

// 4.2 Atribut klien
namespace attr {
  constexpr const char* setpoint_pct = "setpoint_pct";
  constexpr const char* pid_kp = "pid_kp";
  constexpr const char* pid_ki = "pid_ki";
  constexpr const char* pid_kd = "pid_kd";
  constexpr const char* tariff_rp_per_l = "tariff_rp_per_l";
  constexpr const char* target_volume_l = "target_volume_l";
  constexpr const char* balances = "balances";
  constexpr const char* hw = "hw";
  constexpr const char* fw_version = "fw_version";
  constexpr const char* flow_pulses_per_l = "flow_pulses_per_l";
  constexpr const char* quality_calibrated = "quality_calibrated";
  constexpr const char* quality_interlock = "quality_interlock";
}  // namespace attr

// Flag hw (isi atribut "hw")
namespace hw {
  constexpr const char* valve = "valve";
  constexpr const char* rfid = "rfid";
  constexpr const char* lcd = "lcd";
  constexpr const char* stop_btn = "stop_btn";
}  // namespace hw

// 4.3 Kejadian
namespace ev {
  constexpr const char* tx = "tx_event";
  constexpr const char* alarm = "alarm_event";
  constexpr const char* cmd = "cmd_log";
}  // namespace ev

// Nilai string
enum class Mode : uint8_t { AUTO, MANUAL, COUNT };
constexpr const char* MODE_NAMES[] = { "AUTO", "MANUAL" };
static_assert(sizeof(MODE_NAMES) / sizeof(const char*) == static_cast<size_t>(Mode::COUNT), "Mode names");

enum class RunState : uint8_t { RUNNING, STOPPED, FAULT, COUNT };
constexpr const char* RUNSTATE_NAMES[] = { "RUNNING", "STOPPED", "FAULT" };
static_assert(sizeof(RUNSTATE_NAMES) / sizeof(const char*) == static_cast<size_t>(RunState::COUNT), "RunState names");

enum class PumpCmd : uint8_t { ON, OFF, COUNT };
constexpr const char* PUMPCMD_NAMES[] = { "ON", "OFF" };
static_assert(sizeof(PUMPCMD_NAMES) / sizeof(const char*) == static_cast<size_t>(PumpCmd::COUNT), "PumpCmd names");

enum class ValveCmd : uint8_t { OPEN, CLOSED, COUNT };
constexpr const char* VALVECMD_NAMES[] = { "OPEN", "CLOSED" };
static_assert(sizeof(VALVECMD_NAMES) / sizeof(const char*) == static_cast<size_t>(ValveCmd::COUNT), "ValveCmd names");

enum class DistStatus : uint8_t { SIAP, DITAHAN, BERJALAN, COUNT };
constexpr const char* DISTSTATUS_NAMES[] = { "SIAP", "DITAHAN", "BERJALAN" };
static_assert(sizeof(DISTSTATUS_NAMES) / sizeof(const char*) == static_cast<size_t>(DistStatus::COUNT), "DistStatus names");

enum class TxResult : uint8_t { SELESAI, DIHENTIKAN, DITOLAK, COUNT };
constexpr const char* TXRESULT_NAMES[] = { "SELESAI", "DIHENTIKAN", "DITOLAK" };
static_assert(sizeof(TXRESULT_NAMES) / sizeof(const char*) == static_cast<size_t>(TxResult::COUNT), "TxResult names");

// 4.4 Kode alarm (NONE = tidak ada alarm aktif)
enum class Alarm : uint8_t { NONE, LEVEL_SENSOR_FAIL, PUMP_NO_RISE, LEVEL_FULL, LEVEL_LOW_STOP, TDS_HIGH, PH_OUT, FLOW_NONE, SENSOR_INVALID, STOP_PRESSED, QUALITY_NOT_READY, COUNT };
constexpr const char* ALARM_NAMES[] = { "NONE", "LEVEL_SENSOR_FAIL", "PUMP_NO_RISE", "LEVEL_FULL", "LEVEL_LOW_STOP", "TDS_HIGH", "PH_OUT", "FLOW_NONE", "SENSOR_INVALID", "STOP_PRESSED", "QUALITY_NOT_READY" };
static_assert(sizeof(ALARM_NAMES) / sizeof(const char*) == static_cast<size_t>(Alarm::COUNT), "Alarm names");

constexpr const char* ALARM_MESSAGES[] = { "", "Sensor level gagal terbaca 5 kali berturut-turut", "Output pompa ≥ 80 % selama 120 s tetapi jarak air tidak turun 1 cm", "Air ≤ 5 cm dari sensor, pompa dipaksa mati", "Air di bawah batas jual (jarak > 16 cm), valve ditutup", "TDS ≥ 300 mg/L, distribusi ditahan", "pH di luar 6,5 sampai 8,5, distribusi ditahan", "Valve terbuka tetapi tidak ada aliran", "Pembacaan TDS, pH, atau flow tidak valid", "STOP ditekan, pompa mati dan valve tertutup", "Tangki penuh tetapi kualitas belum lolos" };
constexpr bool ALARM_IS_FAULT[] = { false, true, true, false, false, false, false, false, false, false, false };

// 4.5 RPC
enum class Rpc : uint8_t { stop, start, setMode, setSetpoint, setTariff, setTargetVolume, topUp, resetFault, manualPump, dispense, COUNT };
constexpr const char* RPC_NAMES[] = { "stop", "start", "setMode", "setSetpoint", "setTariff", "setTargetVolume", "topUp", "resetFault", "manualPump", "dispense" };
static_assert(sizeof(RPC_NAMES) / sizeof(const char*) == static_cast<size_t>(Rpc::COUNT), "Rpc names");

constexpr bool RPC_NEEDS_SESSION[] = { false, true, true, true, true, true, true, true, true, true };
constexpr bool RPC_ALLOWED_IN_FAULT[] = { true, false, false, false, false, false, false, true, false, false };

// Sesi operator: -1 = RFID tidak dipakai (hw.rfid = false), 0 = tidak ada sesi, > 0 = sisa detik
constexpr int OP_SESSION_NOT_USED = -1;
constexpr bool OPERATOR_SESSION_REQUIRED = false;
// Nama kartu untuk transaksi dari tombol Isi galon (RPC dispense)
constexpr const char* MANUAL_TX_CARD = "Manual (dashboard)";

// Ambang proses (LIMITS)
namespace limits {
  constexpr float level_emptyCm = 21.0f;
  constexpr float level_heightCm = 20.0f;
  constexpr float level_fullCm = 1.0f;
  constexpr float level_emergencyCm = 5.0f;
  constexpr float level_fullClearCm = 7.0f;
  constexpr float level_minSellCm = 16.0f;
  constexpr float level_emergencyMinCm = 5.0f;
  constexpr float pid_kp = 3.0f;
  constexpr float pid_ki = 0.05f;
  constexpr float pid_kd = 0.0f;
  constexpr float pid_setpointPct = 60.0f;
  constexpr float pid_setpointMinPct = 30.0f;
  constexpr float pid_setpointMaxPct = 70.0f;
  constexpr float pid_offBelowPct = 2.0f;
  constexpr float pid_pwmMinPct = 35.0f;
  constexpr float pid_pwmFreqHz = 1000.0f;
  constexpr float pump_noRiseWindowS = 120.0f;
  constexpr float pump_noRiseMinOutPct = 80.0f;
  constexpr float pump_noRiseMinDropCm = 1.0f;
  constexpr float pump_minSwitchMs = 3000.0f;
  constexpr float valveMaxMs = 60000.0f;
  constexpr float flowPulsesPerL = 125.0f;
  constexpr float tds_open = 250.0f;
  constexpr float tds_close = 300.0f;
  constexpr float ph_openMin = 6.8f;
  constexpr float ph_openMax = 8.2f;
  constexpr float ph_closeMin = 6.5f;
  constexpr float ph_closeMax = 8.5f;
  constexpr float targetVolumeMaxL = 2.0f;
  constexpr float dispenseMinL = 0.1f;
  constexpr float sessionS = 300.0f;
  constexpr float rpcTimeoutMs = 10000.0f;
  constexpr float rpcExpiresMs = 30000.0f;
  constexpr float disconnectedAfterS = 60.0f;
  constexpr float flowNone_graceS = 5.0f;
  constexpr float flowNone_windowS = 10.0f;
  constexpr float levelSensorFailCount = 5.0f;
}  // namespace limits

}  // namespace contract
