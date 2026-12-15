/**
 * Simulator firmware untuk mode mock (DASHBOARD_SPEC.md bagian 6, HANDOFF_PERUBAHAN_DESAIN.md).
 * Murni (tanpa timer): MockSource yang memanggil tick() dan rpc().
 * Aturan sama dengan firmware/DepotAir/process.cpp; semua ambang diambil dari contract.ts.
 */
import {
  ALARM_CODES, FAULT_CODES, HW_ALL, LIMITS, MANUAL_TX_CARD, OP_SESSION_NOT_USED, RPC_ALLOWED_IN_FAULT,
  OPERATOR_SESSION_REQUIRED, RPC_NEEDS_SESSION, levelPctFromCm, validateRpcParams,
  type AlarmCode, type AlarmEvent, type Attributes, type CmdLog, type DistStatus, type Mode, type RpcMethod,
  type RpcParams, type RpcReply, type RunState, type Telemetry, type TxEvent, type TxResult,
} from '../../contract';

export type ScenarioId = 'tdsHigh' | 'phOut' | 'levelSensorFail' | 'pumpNoRise' | 'flowNone' | 'disconnect';
export const SCENARIOS: { id: ScenarioId; label: string; oneShot?: boolean }[] = [
  { id: 'tdsHigh', label: 'TDS naik di atas 300 (monitoring)' },
  { id: 'phOut', label: 'pH keluar rentang (monitoring)' },
  { id: 'levelSensorFail', label: 'Sensor level gagal' },
  { id: 'pumpNoRise', label: 'Pompa tidak menaikkan air' },
  { id: 'flowNone', label: 'Valve terbuka tanpa aliran' },
  { id: 'disconnect', label: 'Perangkat terputus 30 detik', oneShot: true },
];

export type SimEvent =
  | { key: 'tx_event'; value: TxEvent }
  | { key: 'alarm_event'; value: AlarmEvent }
  | { key: 'cmd_log'; value: CmdLog };

// Parameter plant (maket). ponytail: model laju tetap, cukup untuk demo dan uji UI.
const L_PER_CM = 0.5;            // tangki olahan ~10 L untuk 20 cm
const PUMP_CM_PER_S = 0.1;       // PWM 100 %: air naik 0,1 cm/s (jarak turun); PWM minimum: belum mengalir
// Asumsi plant mock (bukan aturan firmware): pemakaian kontinu selama RUNNING supaya PID terus bekerja.
const BASE_DRAIN_CM_PER_S = 0.03;
const VALVE_LPM = 1.5;           // debit distribusi saat valve terbuka
const TX_INTERVAL_S = 120;       // transaksi kartu otomatis tiap 2 menit (hanya bila RFID terpasang)
const CARDS = ['Pelanggan 1', 'Pelanggan 1', 'Kartu asing'];

/** Urutan prioritas untuk alarm_code, sama dengan firmware. */
const ALARM_PRIORITY: AlarmCode[] = [
  'LEVEL_SENSOR_FAIL', 'PUMP_NO_RISE', 'STOP_PRESSED', 'TDS_HIGH', 'PH_OUT', 'SENSOR_INVALID',
  'FLOW_NONE', 'LEVEL_LOW_STOP', 'QUALITY_NOT_READY', 'LEVEL_FULL',
];

/** U < offBelow → 0 (OFF); selain itu dipetakan ke pwmMin..100 %. Sama dengan pidToPwm() di firmware. */
const pidToPwm = (u: number) => {
  const P = LIMITS.pid;
  return u < P.offBelowPct ? 0 : P.pwmMinPct + (u * (100 - P.pwmMinPct)) / 100;
};
const noise = (amp: number) => (Math.random() * 2 - 1) * amp;
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

export class Sim {
  /** Waktu dinding (epoch ms) untuk ts kejadian. */
  wall: number;
  /** Detik fisika sejak mulai (bisa dipercepat). */
  t = 0;

  // plant: jarak sebenarnya sensor -> air (cm)
  dist = 10;
  private readings: number[] = [10, 10, 10, 10, 10];
  levelCm = 10;
  private sensorFails = 0;
  tds = 180;
  ph = 7.4;
  flow = 0;

  // pengendali
  mode: Mode = 'AUTO';
  run: RunState = 'RUNNING';
  pump = false;
  pidOut = 0;
  private pwmCmd = 0;
  private integral = 0;
  private prevPct: number | null = null;
  private manualOn = false;
  private lastSwitchT = -1e9;
  valve = false;
  private full = false;
  private quality = { tds: true, ph: true };
  session: number = LIMITS.sessionS;
  attrs: Attributes = {
    setpoint_pct: LIMITS.pid.setpointPct, pid_kp: LIMITS.pid.kp, pid_ki: LIMITS.pid.ki, pid_kd: LIMITS.pid.kd,
    tariff_rp_per_l: 500, target_volume_l: 0.6,
    balances: { 'Pelanggan 1': 24300 },
    hw: { ...HW_ALL }, fw_version: '0.6.0-sim',
    flow_pulses_per_l: LIMITS.flowPulsesPerL, quality_calibrated: false, quality_interlock: false,
  };

  readonly active = new Set<AlarmCode>();
  readonly scen = new Set<ScenarioId>();
  private tx: { card: string; vol: number; openS: number; zeroS: number; target: number; charge: boolean } | null = null;
  private nextTxAt = 30;
  private cardIdx = 0;
  private noRise: { since: number; refCm: number } | null = null;
  private seen = new Set<string>();

  constructor(wall: number, private emit: (e: SimEvent) => void, private onAttrs: (a: Partial<Attributes>) => void) {
    this.wall = wall;
  }

  get levelPct() { return levelPctFromCm(this.levelCm); }
  /** Duty PWM pompa (%); selalu 0 bila pompa OFF. */
  get pwmPct() { return this.pump ? this.pwmCmd : 0; }
  private get interlock() { return this.attrs.quality_interlock; }
  private get qualityBad() { return this.interlock && (!this.quality.tds || !this.quality.ph); }
  private get levelOk() { return this.levelCm <= LIMITS.level.minSellCm; }

  /** Satu cuplikan pengendali (200 ms waktu fisika). wallMs = waktu dinding sesudah langkah ini. */
  tick(dt: number, wallMs: number) {
    this.t += dt;
    const wallDt = Math.max(0, (wallMs - this.wall) / 1000);  // sesi berjalan di waktu dinding
    this.wall = wallMs;
    this.session = this.attrs.hw.rfid ? Math.max(0, this.session - wallDt) : 0;

    this.stepQuality();
    this.stepLevel();
    this.stepPump(dt);
    this.stepTransaction(dt);
    this.setAlarm('QUALITY_NOT_READY', this.interlock && this.full && !(this.quality.tds && this.quality.ph));
    if (this.levelOk) this.setAlarm('LEVEL_LOW_STOP', false);
    this.stepPlant(dt);
  }

  /** TDS/pH: monitoring saja kecuali quality_interlock (HANDOFF 2.3). */
  private stepQuality() {
    this.tds += ((this.scen.has('tdsHigh') ? 340 : 180) - this.tds) * 0.02 + noise(0.8);
    this.ph += ((this.scen.has('phOut') ? 6.1 : 7.4) - this.ph) * 0.02 + noise(0.01);
    const { tds: T, ph: P } = LIMITS;
    if (this.tds >= T.close) this.quality.tds = false; else if (this.tds <= T.open) this.quality.tds = true;
    if (this.ph < P.closeMin || this.ph > P.closeMax) this.quality.ph = false;
    else if (this.ph >= P.openMin && this.ph <= P.openMax) this.quality.ph = true;
    this.setAlarm('TDS_HIGH', this.interlock && !this.quality.tds);
    this.setAlarm('PH_OUT', this.interlock && !this.quality.ph);
  }

  /** Median 5 bacaan; 5 gagal berturut-turut -> FAULT. Darurat <= 5 cm, hilang di atas 7 cm. */
  private stepLevel() {
    if (this.scen.has('levelSensorFail')) {
      if (++this.sensorFails >= LIMITS.levelSensorFailCount && this.run !== 'FAULT') this.raiseFault('LEVEL_SENSOR_FAIL');
    } else {
      this.sensorFails = 0;
      this.readings.push(this.dist + noise(0.2));
      this.readings.shift();
      this.levelCm = median(this.readings);
    }
    if (this.levelCm <= LIMITS.level.emergencyCm) this.full = true;
    else if (this.levelCm > LIMITS.level.fullClearCm) this.full = false;
    this.setAlarm('LEVEL_FULL', this.full);
  }

  private setPump(want: boolean) {
    if (want === this.pump) return;
    if (want && (this.t - this.lastSwitchT) * 1000 < LIMITS.pump.minSwitchMs) return;  // jeda hanya saat ON
    this.pump = want;
    this.lastSwitchT = this.t;
  }

  /** Sama dengan Pid::step() di firmware: D dari PV, anti-windup bersyarat, U 0..100. */
  private pidStep(dt: number): number {
    const { pid_kp: kp, pid_ki: ki, pid_kd: kd, setpoint_pct } = this.attrs;
    const pv = this.levelPct;
    const e = setpoint_pct - pv;
    const d = this.prevPct === null ? 0 : (-kd * (pv - this.prevPct)) / dt;
    this.prevPct = pv;
    let u = kp * e + this.integral + d;
    if (u > 0 && u < 100) { this.integral += ki * e * dt; u = kp * e + this.integral + d; }
    return Math.min(100, Math.max(0, u));
  }

  private stepPump(dt: number) {
    if (this.full) this.manualOn = false;
    const allowed = this.run === 'RUNNING' && !this.full;
    if (allowed && this.mode === 'AUTO') {
      this.pidOut = this.pidStep(dt);
      this.pwmCmd = pidToPwm(this.pidOut);
    } else {
      this.integral = 0;
      this.prevPct = null;
      this.pidOut = 0;
      this.pwmCmd = allowed && this.manualOn ? 100 : 0;
    }
    this.setPump(this.pwmCmd > 0);

    // Output kecil tidak diawasi: di sekitar setpoint PID memang menahan level tetap.
    const P = LIMITS.pump;
    const effort = this.mode === 'AUTO' ? this.pidOut : this.pwmCmd;
    if (this.pump && this.run === 'RUNNING' && effort >= P.noRiseMinOutPct) {
      if (!this.noRise) this.noRise = { since: this.t, refCm: this.levelCm };
      else if (this.levelCm <= this.noRise.refCm - P.noRiseMinDropCm) this.noRise = { since: this.t, refCm: this.levelCm };
      else if (this.t - this.noRise.since >= P.noRiseWindowS) this.raiseFault('PUMP_NO_RISE');
    } else this.noRise = null;
  }

  private stepPlant(dt: number) {
    this.flow = this.valve && !this.scen.has('flowNone') ? Math.max(0, VALVE_LPM + noise(0.05)) : 0;
    const pwmMin = LIMITS.pid.pwmMinPct;
    const rise = this.scen.has('pumpNoRise') ? 0 : PUMP_CM_PER_S * Math.max(0, (this.pwmPct - pwmMin) / (100 - pwmMin));
    const drain = this.flow / 60 / L_PER_CM + (this.run === 'RUNNING' ? BASE_DRAIN_CM_PER_S : 0);
    this.dist = Math.min(LIMITS.level.emptyCm, Math.max(LIMITS.level.fullCm, this.dist - (rise - drain) * dt));
  }

  private stepTransaction(dt: number) {
    const tx = this.tx;
    if (tx) {
      tx.vol += (this.flow / 60) * dt;
      tx.openS += dt;
      const fn = LIMITS.flowNone;
      if (tx.openS > fn.graceS && this.flow <= 0) tx.zeroS += dt; else tx.zeroS = 0;
      if (this.flow > 0) this.setAlarm('FLOW_NONE', false);
      const spent = tx.vol * this.attrs.tariff_rp_per_l;

      if (this.run !== 'RUNNING') this.endTx('DIHENTIKAN', this.run === 'FAULT' ? 'fault' : 'dihentikan operator');
      else if (this.qualityBad) this.endTx('DIHENTIKAN', 'kualitas air');
      else if (!this.levelOk) { this.setAlarm('LEVEL_LOW_STOP', true); this.endTx('DIHENTIKAN', 'level rendah'); }
      else if (tx.zeroS >= fn.windowS) { this.setAlarm('FLOW_NONE', true); this.endTx('DIHENTIKAN', 'tidak ada aliran'); }
      else if (tx.vol >= tx.target) this.endTx('SELESAI', '');
      else if (tx.openS * 1000 >= LIMITS.valveMaxMs) this.endTx('DIHENTIKAN', 'batas waktu valve');
      else if (tx.charge && spent >= this.attrs.balances[tx.card]) this.endTx('DIHENTIKAN', 'saldo habis');
      return;
    }
    const hw = this.attrs.hw;
    if (this.t < this.nextTxAt || !hw.valve || !hw.rfid) return;
    this.nextTxAt = this.t + TX_INTERVAL_S;
    const card = CARDS[this.cardIdx++ % CARDS.length];
    const cost = this.attrs.tariff_rp_per_l * this.attrs.target_volume_l;
    const reject = (note: string, name = card) =>
      this.emit({ key: 'tx_event', value: { ts: this.wall, card: name, volume_l: 0, cost_rp: 0, result: 'DITOLAK', note } });
    if (!(card in this.attrs.balances)) return reject('kartu tidak terdaftar', 'Tidak terdaftar');
    if (this.attrs.balances[card] < cost) return reject('saldo tidak cukup');
    const why = this.startTx(card, this.attrs.target_volume_l, true);
    if (why) reject(why);
  }

  /** null = valve dibuka; selain itu alasan penolakan (sama dengan firmware startTx). */
  private startTx(card: string, target: number, charge: boolean): string | null {
    if (!this.attrs.hw.valve) return 'Valve belum terpasang';
    if (this.tx) return 'Transaksi sedang berjalan';
    if (this.run !== 'RUNNING') return 'Sistem berhenti, tekan START dulu';
    const d = this.distribution();
    if (d.status !== 'SIAP') return d.reason;
    this.tx = { card, vol: 0, openS: 0, zeroS: 0, target, charge };
    this.valve = true;
    return null;
  }

  private endTx(result: TxResult, note: string) {
    const tx = this.tx!;
    this.tx = null;
    this.valve = false;
    const vol = round(tx.vol);
    let cost = Math.round(vol * this.attrs.tariff_rp_per_l);
    if (tx.charge) {
      cost = Math.min(cost, this.attrs.balances[tx.card]);
      if (cost > 0) {
        this.attrs.balances = { ...this.attrs.balances, [tx.card]: this.attrs.balances[tx.card] - cost };
        this.onAttrs({ balances: this.attrs.balances });
      }
    }
    // Isi galon dari dashboard: cost_rp = nilai jual, saldo tidak dipotong.
    this.emit({ key: 'tx_event', value: { ts: this.wall, card: tx.card, volume_l: vol, cost_rp: cost, result, note } });
  }

  private setAlarm(code: AlarmCode, on: boolean) {
    if (on === this.active.has(code)) return;
    if (on) this.active.add(code); else this.active.delete(code);
    this.emit({ key: 'alarm_event', value: { ts: this.wall, code, active: on, message: ALARM_CODES[code] } });
  }

  private raiseFault(code: AlarmCode) {
    this.setAlarm(code, true);
    this.run = 'FAULT';
    this.setPump(false);
    this.manualOn = false;
    this.noRise = null;
    if (this.tx) this.endTx('DIHENTIKAN', 'fault');
    this.valve = false;
  }

  /** Paksa transaksi kartu berikutnya segera dimulai (panel debug). */
  txNow() { this.nextTxAt = this.t; }
  /** Kartu operator = START, lewat validasi RPC yang sama (sama dengan firmware). */
  tapOperatorCard(): RpcReply | null {
    if (!this.attrs.hw.rfid) return null;
    this.session = LIMITS.sessionS;
    return this.rpc('start', { cmd_id: `rfid-${this.wall}-${Math.random()}`, expires_at: this.wall + 30_000 });
  }

  distribution(): { status: DistStatus; reason: string } {
    if (this.tx) return { status: 'BERJALAN', reason: `Mengisi ${this.tx.card}` };
    const hold = (reason: string) => ({ status: 'DITAHAN' as const, reason });
    if (this.run === 'FAULT') return hold('Fault aktif, perlu reset');
    if (this.run === 'STOPPED') return hold('Sistem berhenti');
    if (this.interlock) {
      if (!this.quality.tds) return hold(`TDS ≥ ${LIMITS.tds.close} mg/L`);
      if (!this.quality.ph) return hold('pH di luar 6,5 sampai 8,5');
    }
    if (!this.levelOk) return hold(`Air di bawah batas jual (jarak > ${LIMITS.level.minSellCm} cm)`);
    return { status: 'SIAP', reason: this.interlock ? 'Kualitas air lolos, level cukup' : 'Level cukup (TDS/pH hanya monitoring)' };
  }

  snapshot(): Telemetry {
    const d = this.distribution();
    return {
      level_cm: round(this.levelCm, 1), level_pct: round(this.levelPct, 1),
      tds_mgl: Math.round(this.tds), ph: round(this.ph, 2), ph_v: round((this.ph - 21.34) / -5.7, 2),
      flow_lpm: round(this.flow, 2), volume_tx_l: round(this.tx?.vol ?? 0, 2),
      pid_out_pct: round(this.pidOut, 1), pwm_pct: round(this.pwmPct, 1),
      mode: this.mode, run_state: this.run,
      pump_cmd: this.pump ? 'ON' : 'OFF', valve_cmd: this.valve ? 'OPEN' : 'CLOSED',
      dist_status: d.status, dist_reason: d.reason,
      alarm_code: ALARM_PRIORITY.find((c) => this.active.has(c)) ?? 'NONE',
      op_session_s: this.attrs.hw.rfid && OPERATOR_SESSION_REQUIRED ? Math.ceil(this.session) : OP_SESSION_NOT_USED,
    };
  }

  /** Penanganan RPC, aturan sama dengan firmware (process_rpc.cpp). */
  rpc<M extends RpcMethod>(method: M, params: RpcParams[M] & { cmd_id: string; expires_at: number }): RpcReply {
    const reply = this.decide(method, params);
    this.emit({ key: 'cmd_log', value: { ts: this.wall, cmd_id: params.cmd_id, method, ok: reply.ok, reason: reply.reason } });
    return reply;
  }

  private decide<M extends RpcMethod>(method: M, params: RpcParams[M] & { cmd_id: string; expires_at: number }): RpcReply {
    const no = (reason: string): RpcReply => ({ ok: false, reason });
    const ok = (applied: Record<string, unknown> = {}): RpcReply => ({ ok: true, reason: '', applied });

    if (this.seen.has(params.cmd_id)) return no('Perintah ganda, sudah diproses');
    this.seen.add(params.cmd_id);
    if (params.expires_at < this.wall) return no('Perintah kedaluwarsa');
    const invalid = validateRpcParams(method, params);
    if (invalid) return no(invalid);

    if (method === 'stop') {
      if (this.run !== 'FAULT') this.run = 'STOPPED';
      this.setAlarm('STOP_PRESSED', true);
      this.setPump(false);
      this.manualOn = false;
      if (this.tx) this.endTx('DIHENTIKAN', 'dihentikan operator');
      this.valve = false;
      return ok({ pump_cmd: 'OFF', valve_cmd: 'CLOSED' });
    }
    if (this.run === 'FAULT' && !RPC_ALLOWED_IN_FAULT.includes(method)) {
      const code = FAULT_CODES.find((c) => this.active.has(c));
      return no(`Fault aktif${code ? ` (${code})` : ''}, hanya STOP dan reset fault yang diterima`);
    }
    if (OPERATOR_SESSION_REQUIRED && RPC_NEEDS_SESSION[method] && this.attrs.hw.rfid && this.session <= 0) return no('Tidak ada sesi operator');

    const p = params as unknown as Record<string, unknown>;
    switch (method) {
      case 'start':
        this.run = 'RUNNING';
        this.setAlarm('STOP_PRESSED', false);
        return ok({ run_state: 'RUNNING' });
      case 'setMode':
        if (p.mode !== this.mode) { this.mode = p.mode as Mode; this.manualOn = false; }
        return ok({ mode: this.mode });
      case 'setSetpoint':
        this.attrs = { ...this.attrs, setpoint_pct: p.value as number };
        this.onAttrs({ setpoint_pct: this.attrs.setpoint_pct });
        return ok({ setpoint_pct: p.value });
      case 'setTariff':
        this.attrs.tariff_rp_per_l = p.rp_per_l as number;
        this.onAttrs({ tariff_rp_per_l: this.attrs.tariff_rp_per_l });
        return ok({ tariff_rp_per_l: p.rp_per_l });
      case 'setTargetVolume':
        this.attrs.target_volume_l = p.liters as number;
        this.onAttrs({ target_volume_l: this.attrs.target_volume_l });
        return ok({ target_volume_l: p.liters });
      case 'topUp': {
        const card = p.card as string;
        if (!(card in this.attrs.balances)) return no('Kartu tidak terdaftar');
        this.attrs.balances = { ...this.attrs.balances, [card]: this.attrs.balances[card] + (p.amount_rp as number) };
        this.onAttrs({ balances: this.attrs.balances });
        return ok({ card, balance_rp: this.attrs.balances[card] });
      }
      case 'resetFault':
        if (this.run !== 'FAULT') return no('Tidak ada fault aktif');
        if (this.active.has('LEVEL_SENSOR_FAIL') && this.scen.has('levelSensorFail')) return no('Penyebab fault masih ada: sensor level masih gagal terbaca');
        // PUMP_NO_RISE tidak bisa diamati saat pompa mati: fault muncul lagi setelah 120 s bila masih ada.
        FAULT_CODES.forEach((c) => this.setAlarm(c, false));
        this.run = 'STOPPED';
        return ok({ run_state: 'STOPPED' });
      case 'manualPump': {
        const on = p.on as boolean;
        if (this.mode !== 'MANUAL') return no('Kontrol pompa manual hanya di mode Manual');
        if (this.run !== 'RUNNING') return no('Sistem berhenti, tekan START dulu');
        if (on && this.full) return no(`Air ≤ ${LIMITS.level.emergencyCm} cm dari sensor (penuh), pompa tidak boleh menyala`);
        this.manualOn = on;
        return ok({ pump_cmd: on ? 'ON' : 'OFF' });
      }
      case 'dispense': {
        const liters = p.liters as number;
        const why = this.startTx(MANUAL_TX_CARD, liters, false);
        return why ? no(why) : ok({ valve_cmd: 'OPEN', liters });
      }
    }
    return no('Method tidak dikenal');
  }
}
