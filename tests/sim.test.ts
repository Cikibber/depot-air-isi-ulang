import { describe, expect, it } from 'vitest';
import { Sim, type SimEvent } from '../src/data/mock/sim';

const DT = 0.2;
function run(sim: Sim, seconds: number) {
  for (let i = 0; i < Math.round(seconds / DT); i++) sim.tick(DT, sim.wall + DT * 1000);
}
let n = 0;
const env = () => ({ cmd_id: `c${++n}`, expires_at: Date.now() + 1e12 });
/** Simulator tanpa transaksi kartu otomatis. */
function quiet(events?: SimEvent[]) {
  const sim = new Sim(Date.now(), (e) => events?.push(e), () => {});
  (sim as unknown as { nextTxAt: number }).nextTxAt = Infinity;
  return sim;
}

describe('simulator mock (aturan sama dengan firmware)', () => {
  it('PID: level naik ke setpoint 60 % lalu ditahan di sekitarnya', () => {
    const sim = quiet();
    sim.dist = 14; run(sim, 2);
    expect(sim.pidOut).toBeGreaterThan(60);      // error 25 %: output besar
    run(sim, 900);
    let min = 999, max = 0;
    for (let i = 0; i < 1500; i++) { run(sim, DT); min = Math.min(min, sim.levelPct); max = Math.max(max, sim.levelPct); }
    expect(min).toBeGreaterThan(55);
    expect(max).toBeLessThan(65);
    expect(sim.run).toBe('RUNNING');
  });

  it('PWM: 0 saat level jauh di atas setpoint, 35..100 % saat pompa ON, 100 % di manual', () => {
    const sim = quiet();
    sim.dist = 7.5; run(sim, 2);
    expect(sim.snapshot()).toMatchObject({ pump_cmd: 'OFF', pwm_pct: 0 });
    sim.dist = 15; run(sim, 5);
    expect(sim.pwmPct).toBeGreaterThanOrEqual(35);
    expect(sim.pwmPct).toBeLessThanOrEqual(100);
    sim.rpc('setMode', { mode: 'MANUAL', ...env() });
    sim.rpc('manualPump', { on: true, ...env() });
    run(sim, 5);
    expect(sim.snapshot()).toMatchObject({ pump_cmd: 'ON', pwm_pct: 100, pid_out_pct: 0 });
  });

  it('FAULT menolak perintah selain stop dan resetFault', () => {
    const sim = quiet();
    sim.scen.add('levelSensorFail');
    run(sim, 2);
    expect(sim.run).toBe('FAULT');
    expect(sim.rpc('setSetpoint', { value: 50, ...env() }).ok).toBe(false);
    expect(sim.rpc('resetFault', env()).reason).toMatch(/masih/);
    expect(sim.rpc('stop', env()).ok).toBe(true);
    sim.scen.delete('levelSensorFail');
    run(sim, 2);
    expect(sim.rpc('resetFault', env()).ok).toBe(true);
    expect(sim.run).toBe('STOPPED');
  });

  it('setSetpoint mengubah atribut; nilai tidak valid ditolak', () => {
    const attrs: unknown[] = [];
    const sim = new Sim(Date.now(), () => {}, (a) => attrs.push(a));
    expect(sim.rpc('setSetpoint', { value: 80, ...env() }).ok).toBe(false);
    expect(sim.rpc('setSetpoint', { value: 50, ...env() }).ok).toBe(true);
    expect(sim.attrs.setpoint_pct).toBe(50);
    expect(attrs).toContainEqual({ setpoint_pct: 50 });
  });

  it('RFID terpasang: perintah dashboard tidak butuh sesi; kartu operator = START', () => {
    const sim = quiet();
    sim.session = 0;
    expect(sim.rpc('topUp', { card: 'Pelanggan 1', amount_rp: 1000, ...env() }).ok).toBe(true);
    expect(sim.snapshot().op_session_s).toBe(-1);
    sim.rpc('stop', env());
    expect(sim.run).toBe('STOPPED');
    expect(sim.tapOperatorCard()?.ok).toBe(true);
    expect(sim.run).toBe('RUNNING');
    sim.attrs.hw = { valve: true, rfid: false, lcd: true, stop_btn: false };
    expect(sim.tapOperatorCard()).toBeNull();
  });

  it('kartu pelanggan: isi volume target, saldo dipotong; kartu asing ditolak', () => {
    const events: SimEvent[] = [];
    const sim = quiet(events);
    run(sim, 2);
    const before = sim.attrs.balances['Pelanggan 1'];
    sim.txNow(); run(sim, 60);
    const tx = events.find((e) => e.key === 'tx_event')?.value as { card: string; result: string; cost_rp: number; volume_l: number };
    expect(tx).toMatchObject({ card: 'Pelanggan 1', result: 'SELESAI' });
    expect(tx.volume_l).toBeGreaterThanOrEqual(sim.attrs.target_volume_l);
    expect(sim.attrs.balances['Pelanggan 1']).toBe(before - tx.cost_rp);
    sim.txNow(); run(sim, 60);
    sim.txNow(); run(sim, 2);
    const last = events.filter((e) => e.key === 'tx_event').at(-1)?.value;
    expect(last).toMatchObject({ result: 'DITOLAK', note: 'kartu tidak terdaftar' });
  });

  it('manualPump ON/OFF hanya di MANUAL; ditolak ON saat darurat penuh', () => {
    const sim = quiet();
    run(sim, 1);
    expect(sim.rpc('manualPump', { on: true, ...env() }).reason).toMatch(/mode Manual/);
    sim.rpc('setMode', { mode: 'MANUAL', ...env() });
    expect(sim.rpc('manualPump', { on: true, ...env() }).ok).toBe(true);
    run(sim, DT);
    expect(sim.pump).toBe(true);
    sim.dist = 4; run(sim, 2);
    expect(sim.pump).toBe(false);
    expect(sim.active.has('LEVEL_FULL')).toBe(true);
    expect(sim.rpc('manualPump', { on: true, ...env() }).reason).toMatch(/penuh/);
    const e = env();
    sim.rpc('setMode', { mode: 'AUTO', ...e });
    expect(sim.rpc('setMode', { mode: 'AUTO', ...e }).reason).toMatch(/ganda/);
    expect(sim.rpc('stop', { cmd_id: 'old', expires_at: 0 }).reason).toMatch(/kedaluwarsa/);
  });

  it('isi galon dari dashboard: valve buka, selesai di target, saldo tidak dipotong', () => {
    const events: SimEvent[] = [];
    const sim = quiet(events);
    run(sim, 2);
    const before = { ...sim.attrs.balances };
    expect(sim.rpc('dispense', { liters: 0.5, ...env() }).ok).toBe(true);
    expect(sim.snapshot().dist_status).toBe('BERJALAN');
    run(sim, 30);
    const tx = events.find((e) => e.key === 'tx_event');
    expect(tx?.value).toMatchObject({ card: 'Manual (dashboard)', result: 'SELESAI' });
    expect(sim.attrs.balances).toEqual(before);
    expect(sim.snapshot().valve_cmd).toBe('CLOSED');
  });

  it('TDS tinggi hanya monitoring (quality_interlock = false): distribusi tetap SIAP', () => {
    const sim = quiet();
    sim.scen.add('tdsHigh'); run(sim, 120);
    expect(sim.tds).toBeGreaterThan(300);
    expect(sim.snapshot().dist_status).toBe('SIAP');
    expect(sim.active.has('TDS_HIGH')).toBe(false);
  });

  it('pompa tidak menaikkan air -> FAULT PUMP_NO_RISE setelah 120 s', () => {
    const sim = quiet();
    sim.dist = 14; run(sim, 1);
    sim.scen.add('pumpNoRise');
    run(sim, 100);
    expect(sim.run).toBe('RUNNING');
    run(sim, 30);
    expect(sim.run).toBe('FAULT');
    expect(sim.active.has('PUMP_NO_RISE')).toBe(true);
    expect(sim.snapshot().pump_cmd).toBe('OFF');
  });

  it('STOP mematikan pompa dan menutup valve', () => {
    const sim = quiet();
    sim.dist = 13; run(sim, 2);
    sim.rpc('dispense', { liters: 1, ...env() });
    expect(sim.rpc('stop', env()).ok).toBe(true);
    const s = sim.snapshot();
    expect(s.pump_cmd).toBe('OFF');
    expect(s.valve_cmd).toBe('CLOSED');
    expect(s.run_state).toBe('STOPPED');
  });
});
