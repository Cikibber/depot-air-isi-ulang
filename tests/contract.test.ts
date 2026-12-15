import { describe, expect, it } from 'vitest';
import { LIMITS, RPC_ALLOWED_IN_FAULT, RPC_NEEDS_SESSION, cmFromLevelPct, levelPctFromCm, validateRpcParams as v } from '../src/contract';

describe('validasi parameter RPC (tabel 4.5)', () => {
  it('setSetpoint 30 sampai 70 %', () => {
    for (const value of [30, 60, 70]) expect(v('setSetpoint', { value })).toBeNull();
    for (const value of [29.9, 70.1, NaN]) expect(v('setSetpoint', { value })).toMatch(/30 sampai 70/);
  });
  it('parameter PID hasil uji di alat: Kp 3, Ki 0,05, Kd 0', () => {
    expect([LIMITS.pid.kp, LIMITS.pid.ki, LIMITS.pid.kd]).toEqual([3, 0.05, 0]);
  });
  it('setTariff bilangan bulat positif', () => {
    expect(v('setTariff', { rp_per_l: 500 })).toBeNull();
    expect(v('setTariff', { rp_per_l: 0 })).not.toBeNull();
    expect(v('setTariff', { rp_per_l: 2.5 })).not.toBeNull();
  });
  it('setTargetVolume > 0 dan maksimum 2 L', () => {
    expect(v('setTargetVolume', { liters: 1 })).toBeNull();
    expect(v('setTargetVolume', { liters: 0 })).not.toBeNull();
    expect(v('setTargetVolume', { liters: 2.5 })).toMatch(/maksimum/);
  });
  it('manualPump hanya ON/OFF (boolean)', () => {
    expect(v('manualPump', { on: true })).toBeNull();
    expect(v('manualPump', { on: false })).toBeNull();
    expect(v('manualPump', { on: 1 as unknown as boolean })).toMatch(/ON atau OFF/);
  });
  it('dispense 0,1 sampai 2 L', () => {
    expect(v('dispense', { liters: 0.6 })).toBeNull();
    expect(v('dispense', { liters: 0.1 })).toBeNull();
    expect(v('dispense', { liters: 0.05 })).not.toBeNull();
    expect(v('dispense', { liters: 2.1 })).not.toBeNull();
  });
  it('topUp butuh kartu dan nominal bulat positif', () => {
    expect(v('topUp', { card: 'Pelanggan 1', amount_rp: 10000 })).toBeNull();
    expect(v('topUp', { card: '', amount_rp: 10000 })).not.toBeNull();
    expect(v('topUp', { card: 'Pelanggan 1', amount_rp: -5 })).not.toBeNull();
  });
  it('setMode hanya AUTO/MANUAL', () => {
    expect(v('setMode', { mode: 'AUTO' })).toBeNull();
    expect(v('setMode', { mode: 'X' as 'AUTO' })).not.toBeNull();
  });
  it('stop tidak butuh sesi dan selalu diizinkan saat fault', () => {
    expect(RPC_NEEDS_SESSION.stop).toBe(false);
    expect(RPC_ALLOWED_IN_FAULT).toEqual(['stop', 'resetFault']);
  });
});

describe('ambang level dari geometri tangki (HANDOFF 2.1)', () => {
  it('D_kosong 21, H 20: darurat 5, lepas 7, min. jual 16 cm, setpoint 9 cm', () => {
    const L = LIMITS.level;
    expect([L.emergencyCm, L.fullClearCm, L.minSellCm, L.fullCm]).toEqual([5, 7, 16, 1]);
    expect(cmFromLevelPct(LIMITS.pid.setpointPct)).toBe(9);
  });
  it('level_pct = (21 - jarak) / 20 x 100, dibatasi 0..100', () => {
    expect(levelPctFromCm(11)).toBe(50);
    expect(levelPctFromCm(25)).toBe(0);
    expect(levelPctFromCm(0)).toBe(100);
  });
});
