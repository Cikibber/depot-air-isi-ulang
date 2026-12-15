/**
 * Kontrak data dashboard <-> firmware ESP32 (DASHBOARD_SPEC.md bagian 4, HANDOFF_PERUBAHAN_DESAIN.md).
 * SATU-SATUNYA tempat key telemetri, atribut, kode alarm, ambang, dan tipe RPC didefinisikan.
 * firmware/DepotAir/contract.h dibuat dari file ini (npm run gen:contract).
 */

// ---------- Ambang (HANDOFF 2.1, Tabel 1 DASHBOARD_SPEC) ----------
/**
 * Geometri tangki olahan. D_kosong = jarak muka sensor ke dasar tangki.
 * TODO verifikasi: ukur D_kosong dengan test_level saat tangki kosong, ubah TANK_EMPTY_CM, lalu
 * `npm run gen:contract`. Semua ambang jarak dihitung ulang dengan rumus yang sama.
 */
const TANK_EMPTY_CM = 21;
const TANK_H_CM = 20;
/** Jarak sensor ke air saat tinggi air = pct % dari H: D_kosong − pct × H. */
const distAt = (pct: number) => Math.round((TANK_EMPTY_CM - (pct / 100) * TANK_H_CM) * 10) / 10;

export const LIMITS = {
  level: {
    emptyCm: TANK_EMPTY_CM,       // 0 %
    heightCm: TANK_H_CM,
    fullCm: distAt(100),          // 1 cm, hanya untuk menghitung persen
    emergencyCm: distAt(80),      // 5 cm: pompa dipaksa mati di semua mode (LEVEL_FULL)
    fullClearCm: distAt(70),      // 7 cm: LEVEL_FULL hilang setelah jarak di atas ini
    minSellCm: distAt(25),        // 16 cm: valve boleh buka bila jarak ≤ ini
    emergencyMinCm: 5,            // batas akurasi HC-SR04, darurat tidak boleh di bawah ini
  },
  /** PID level pompa: e = setpoint − level (%), output U 0..100 %, cuplik 200 ms. */
  pid: {
    kp: 3.0,                      // % output per % level (hasil uji di alat)
    ki: 0.05,
    kd: 0.0,
    setpointPct: 60,              // bawaan 60 % = jarak 9 cm; bisa diubah lewat RPC setSetpoint
    setpointMinPct: 30,           // di atas batas jual (25 %)
    setpointMaxPct: 70,           // di bawah darurat penuh (80 %)
    offBelowPct: 2,               // U < 2 % → pompa OFF
    pwmMinPct: 35,                // TODO kalibrasi: PWM terendah saat pompa mulai mengalir
    pwmFreqHz: 1000,
  },
  pump: {
    noRiseWindowS: 120,           // POMPA_MAKS_DETIK. TODO: 2 × waktu naik 5 cm pada PWM 100 %
    noRiseMinOutPct: 80,          // hanya diawasi saat output ≥ ini; output kecil wajar menahan level tetap
    noRiseMinDropCm: 1,           // POMPA_MIN_TURUN_CM
    minSwitchMs: 3000,            // POMPA_JEDA_MS: pompa tidak menyala lagi < 3 s setelah berubah
  },
  valveMaxMs: 60_000,             // VALVE_MAKS_MS: batas waktu valve terbuka per transaksi
  flowPulsesPerL: 125,            // Kalibrasi terakhir di alat (2026-12-09), disetel setelah 4 tes awal (55, 63, 51, 62 pulsa per 600 mL)
  tds: { open: 250, close: 300 },          // hanya dipakai bila quality_interlock = true
  ph: { openMin: 6.8, openMax: 8.2, closeMin: 6.5, closeMax: 8.5 },
  targetVolumeMaxL: 2,
  dispenseMinL: 0.1,
  sessionS: 300,                  // sesi operator 5 menit (RFID)
  rpcTimeoutMs: 10_000,
  rpcExpiresMs: 30_000,
  disconnectedAfterS: 60,
  flowNone: { graceS: 5, windowS: 10 },
  levelSensorFailCount: 5,
} as const;

/** Jarak sensor ke air (cm) dari level %. Kebalikan levelPctFromCm(). */
export function cmFromLevelPct(pct: number): number {
  const L = LIMITS.level;
  return L.emptyCm - (pct / 100) * (L.emptyCm - L.fullCm);
}

/** Level % dari jarak (dibatasi 0..100). Sama dengan rumus firmware. */
export function levelPctFromCm(cm: number): number {
  const L = LIMITS.level;
  const p = ((L.emptyCm - cm) / (L.emptyCm - L.fullCm)) * 100;
  return Math.min(100, Math.max(0, p));
}

// ---------- 4.1 Telemetri ----------
export const MODES = ['AUTO', 'MANUAL'] as const;
export const RUN_STATES = ['RUNNING', 'STOPPED', 'FAULT'] as const;
export const PUMP_CMDS = ['ON', 'OFF'] as const;
export const VALVE_CMDS = ['OPEN', 'CLOSED'] as const;
export const DIST_STATUSES = ['SIAP', 'DITAHAN', 'BERJALAN'] as const;
export type Mode = (typeof MODES)[number];
export type RunState = (typeof RUN_STATES)[number];
export type PumpCmd = (typeof PUMP_CMDS)[number];
export type ValveCmd = (typeof VALVE_CMDS)[number];
export type DistStatus = (typeof DIST_STATUSES)[number];

/**
 * op_session_s = -1: RFID belum terpasang (hw.rfid = false); sesi RFID tidak dipakai dan perintah
 * diotorisasi lewat akun operator dashboard (FIRMWARE_SPEC.md 5.7). 0 = tidak ada sesi. > 0 = sisa detik.
 */
export const OP_SESSION_NOT_USED = -1;
/**
 * false: perintah dashboard cukup diotorisasi akun login, walaupun RFID terpasang (keputusan 2026-12-08).
 * Kartu operator di alat berfungsi sebagai START. op_session_s selalu OP_SESSION_NOT_USED.
 */
export const OPERATOR_SESSION_REQUIRED = false;

export interface Telemetry {
  level_cm: number;      // jarak sensor ke permukaan air (median 5)
  level_pct: number;
  tds_mgl: number;
  ph: number;
  ph_v: number;          // V_po mentah (volt), untuk kalibrasi nanti
  flow_lpm: number;
  volume_tx_l: number;   // volume transaksi berjalan (0 bila tidak ada)
  mode: Mode;
  run_state: RunState;
  pump_cmd: PumpCmd;     // ON bila pwm_pct > 0
  pid_out_pct: number;   // output PID U (0..100); 0 di mode MANUAL
  pwm_pct: number;       // duty PWM pompa setelah pemetaan PWM minimum
  valve_cmd: ValveCmd;
  dist_status: DistStatus;
  dist_reason: string;
  alarm_code: AlarmCode | 'NONE';
  op_session_s: number;
}

export const TELEMETRY_KEYS = [
  'level_cm', 'level_pct', 'tds_mgl', 'ph', 'ph_v', 'flow_lpm', 'volume_tx_l', 'pid_out_pct', 'pwm_pct',
  'mode', 'run_state', 'pump_cmd', 'valve_cmd', 'dist_status', 'dist_reason', 'alarm_code', 'op_session_s',
] as const satisfies readonly (keyof Telemetry)[];

/** Key numerik yang digambar di grafik. */
export const SERIES_KEYS = [
  'level_cm', 'level_pct', 'tds_mgl', 'ph', 'ph_v', 'flow_lpm', 'volume_tx_l', 'pid_out_pct', 'pwm_pct',
] as const satisfies readonly (keyof Telemetry)[];
export type SeriesKey = (typeof SERIES_KEYS)[number];

// ---------- 4.3 Kejadian (telemetri JSON) ----------
export const EVENT_KEYS = { tx: 'tx_event', alarm: 'alarm_event', cmd: 'cmd_log' } as const;

export const TX_RESULTS = ['SELESAI', 'DIHENTIKAN', 'DITOLAK'] as const;
export type TxResult = (typeof TX_RESULTS)[number];
export interface TxEvent { ts: number; card: string; volume_l: number; cost_rp: number; result: TxResult; note: string }
export interface AlarmEvent { ts: number; code: AlarmCode; active: boolean; message: string }
export interface CmdLog { ts: number; cmd_id: string; method: RpcMethod; ok: boolean; reason: string }
/** Nama "kartu" untuk transaksi yang dimulai dari tombol Isi galon (RPC dispense, tanpa RFID). */
export const MANUAL_TX_CARD = 'Manual (dashboard)';

// ---------- 4.2 Atribut klien ----------
export interface HwFlags { valve: boolean; rfid: boolean; lcd: boolean; stop_btn: boolean }
export interface Attributes {
  setpoint_pct: number;
  pid_kp: number;
  pid_ki: number;
  pid_kd: number;
  tariff_rp_per_l: number;
  target_volume_l: number;
  balances: Record<string, number>;
  hw: HwFlags;
  fw_version: string;
  flow_pulses_per_l: number;
  quality_calibrated: boolean;
  quality_interlock: boolean;
}
export const ATTRIBUTE_KEYS = [
  'setpoint_pct', 'pid_kp', 'pid_ki', 'pid_kd', 'tariff_rp_per_l', 'target_volume_l', 'balances', 'hw', 'fw_version',
  'flow_pulses_per_l', 'quality_calibrated', 'quality_interlock',
] as const satisfies readonly (keyof Attributes)[];

/** Mock: semua terpasang, supaya semua panel bisa dicoba. */
export const HW_ALL: HwFlags = { valve: true, rfid: true, lcd: true, stop_btn: true };
/** Preset "wiring saat ini": valve dan LCD terpasang; RFID dan tombol STOP belum. */
export const HW_CURRENT_WIRING: HwFlags = { valve: true, rfid: true, lcd: true, stop_btn: false };
/** Slot GPIO yang dicadangkan, untuk teks keadaan kosong. */
export const HW_SLOT: Record<keyof HwFlags, string> = {
  valve: 'GPIO33', rfid: 'GPIO18/19/23/21/22', lcd: 'GPIO16/17', stop_btn: 'GPIO13',
};

// ---------- 4.4 Kode alarm ----------
const LV = LIMITS.level;
export const ALARM_CODES = {
  LEVEL_SENSOR_FAIL: 'Sensor level gagal terbaca 5 kali berturut-turut',
  PUMP_NO_RISE: `Output pompa ≥ ${LIMITS.pump.noRiseMinOutPct} % selama ${LIMITS.pump.noRiseWindowS} s tetapi jarak air tidak turun ${LIMITS.pump.noRiseMinDropCm} cm`,
  LEVEL_FULL: `Air ≤ ${LV.emergencyCm} cm dari sensor, pompa dipaksa mati`,
  LEVEL_LOW_STOP: `Air di bawah batas jual (jarak > ${LV.minSellCm} cm), valve ditutup`,
  TDS_HIGH: 'TDS ≥ 300 mg/L, distribusi ditahan',
  PH_OUT: 'pH di luar 6,5 sampai 8,5, distribusi ditahan',
  FLOW_NONE: 'Valve terbuka tetapi tidak ada aliran',
  SENSOR_INVALID: 'Pembacaan TDS, pH, atau flow tidak valid',
  STOP_PRESSED: 'STOP ditekan, pompa mati dan valve tertutup',
  QUALITY_NOT_READY: 'Tangki penuh tetapi kualitas belum lolos',
} as const;
export type AlarmCode = keyof typeof ALARM_CODES;
/** Alarm yang membuat run_state = FAULT (hanya bisa dihapus lewat resetFault). */
export const FAULT_CODES: readonly AlarmCode[] = ['LEVEL_SENSOR_FAIL', 'PUMP_NO_RISE'];

// ---------- 4.5 RPC ----------
export interface RpcParams {
  stop: Record<never, never>;
  start: Record<never, never>;
  setMode: { mode: Mode };
  setSetpoint: { value: number };  // level %
  setTariff: { rp_per_l: number };
  setTargetVolume: { liters: number };
  topUp: { card: string; amount_rp: number };
  resetFault: Record<never, never>;
  manualPump: { on: boolean };
  dispense: { liters: number };
}
export type RpcMethod = keyof RpcParams;

export const RPC_NEEDS_SESSION: Record<RpcMethod, boolean> = {
  stop: false, start: true, setMode: true, setSetpoint: true, setTariff: true,
  setTargetVolume: true, topUp: true, resetFault: true, manualPump: true, dispense: true,
};
/** Perintah yang tetap diproses saat FAULT (kriteria selesai bagian 8). */
export const RPC_ALLOWED_IN_FAULT: readonly RpcMethod[] = ['stop', 'resetFault'];

export interface RpcEnvelope { cmd_id: string; expires_at: number }
export interface RpcReply { ok: boolean; reason: string; applied?: Record<string, unknown> }

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Validasi parameter (rentang/tipe) dari tabel 4.5. Dipakai dashboard sebelum mengirim
 * DAN oleh simulator. Interlock yang bergantung keadaan (fault, level, mode, sesi) hanya
 * diputuskan perangkat. Mengembalikan alasan penolakan, atau null bila valid.
 */
export function validateRpcParams<M extends RpcMethod>(method: M, params: RpcParams[M]): string | null {
  const p = params as Record<string, unknown>;
  switch (method) {
    case 'stop': case 'start': case 'resetFault':
      return null;
    case 'setMode':
      return p.mode === 'AUTO' || p.mode === 'MANUAL' ? null : 'Mode harus AUTO atau MANUAL';
    case 'setSetpoint':
      return isNum(p.value) && p.value >= LIMITS.pid.setpointMinPct && p.value <= LIMITS.pid.setpointMaxPct
        ? null : `Setpoint level harus ${LIMITS.pid.setpointMinPct} sampai ${LIMITS.pid.setpointMaxPct} %`;
    case 'setTariff':
      return isNum(p.rp_per_l) && Number.isInteger(p.rp_per_l) && p.rp_per_l > 0
        ? null : 'Tarif harus bilangan bulat positif';
    case 'setTargetVolume':
      if (!isNum(p.liters) || p.liters <= 0) return 'Volume target harus lebih dari 0';
      return p.liters <= LIMITS.targetVolumeMaxL ? null : `Volume target maksimum ${LIMITS.targetVolumeMaxL} L`;
    case 'topUp':
      if (typeof p.card !== 'string' || !p.card) return 'Pilih kartu';
      return isNum(p.amount_rp) && Number.isInteger(p.amount_rp) && p.amount_rp > 0
        ? null : 'Nominal isi ulang harus bilangan bulat positif';
    case 'manualPump':
      return typeof p.on === 'boolean' ? null : 'Perintah pompa harus ON atau OFF';
    case 'dispense':
      return isNum(p.liters) && p.liters >= LIMITS.dispenseMinL && p.liters <= LIMITS.targetVolumeMaxL
        ? null : `Volume isi 0,1 sampai ${LIMITS.targetVolumeMaxL} L`;
  }
  return 'Perintah tidak dikenal';
}
