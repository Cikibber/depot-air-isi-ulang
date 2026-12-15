import { describe, expect, it } from 'vitest';
import { LIMITS, RPC_ALLOWED_IN_FAULT, RPC_NEEDS_SESSION, levelPctFromCm, validateRpcParams as v } from '../src/contract';

describe('validasi parameter RPC (tabel 4.5)', () => {
  it('setLevelThresholds: mati > 5 cm, selisih ≥ 3 cm, nyala ≤ 21 cm', () => {
    expect(v('setLevelThresholds', { on_cm: 12, off_cm: 7 })).toBeNull();
    expect(v('setLevelThresholds', { on_cm: 21, off_cm: 5.1 })).toBeNull();
    expect(v('setLevelThresholds', { on_cm: 12, off_cm: 5 })).toMatch(/darurat/);
    expect(v('setLevelThresholds', { on_cm: 9.9, off_cm: 7 })).toMatch(/minimal 3 cm/);
    expect(v('setLevelThresholds', { on_cm: 22, off_cm: 8 })).toMatch(/maksimum 21/);
    expect(v('setLevelThresholds', { on_cm: NaN, off_cm: 7 })).toMatch(/angka/);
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
  it('D_kosong 21, H 20: darurat 5, mati 7, nyala 12, min. jual 16 cm', () => {
    const L = LIMITS.level;
    expect([L.emergencyCm, L.offCm, L.onCm, L.minSellCm, L.fullCm]).toEqual([5, 7, 12, 16, 1]);
  });
  it('level_pct = (21 - jarak) / 20 x 100, dibatasi 0..100', () => {
    expect(levelPctFromCm(11)).toBe(50);
    expect(levelPctFromCm(25)).toBe(0);
    expect(levelPctFromCm(0)).toBe(100);
  });
});
