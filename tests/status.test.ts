import { describe, expect, it } from 'vitest';
import { connState, levelBadge, phBadge, tdsBadge } from '../src/lib/status';

describe('badge ambang (Tabel 1, keputusan batas yang disetujui)', () => {
  it('TDS: 250 Normal, 251 Waspada, 300 Tutup', () => {
    expect(tdsBadge(180).text).toBe('Normal');
    expect(tdsBadge(250).text).toBe('Normal');
    expect(tdsBadge(251).text).toBe('Waspada');
    expect(tdsBadge(299).text).toBe('Waspada');
    expect(tdsBadge(300).text).toBe('Tutup');
  });
  it('pH: 6,8 dan 8,2 Normal; 6,5 dan 8,5 Waspada; di luar itu Tutup', () => {
    expect(phBadge(7.4).text).toBe('Normal');
    expect(phBadge(6.8).text).toBe('Normal');
    expect(phBadge(8.2).text).toBe('Normal');
    expect(phBadge(6.5).text).toBe('Waspada');
    expect(phBadge(8.5).text).toBe('Waspada');
    expect(phBadge(6.49).text).toBe('Tutup');
    expect(phBadge(8.51).text).toBe('Tutup');
  });
  it('Level (jarak cm): ≤ 5 Penuh, 5,1 sampai 16 Normal, > 16 Rendah', () => {
    expect(levelBadge(5).text).toBe('Penuh');
    expect(levelBadge(5.1).text).toBe('Normal');
    expect(levelBadge(16).text).toBe('Normal');
    expect(levelBadge(16.1).text).toBe('Rendah');
  });
});

describe('data kedaluwarsa dan terputus', () => {
  const now = 1_000_000;
  it('segar, kedaluwarsa > 15 s, terputus > 60 s', () => {
    expect(connState(now, now - 5_000, true, true, 15)).toBe('ok');
    expect(connState(now, now - 15_000, true, true, 15)).toBe('ok');
    expect(connState(now, now - 16_000, true, true, 15)).toBe('stale');
    expect(connState(now, now - 60_000, true, true, 15)).toBe('stale');
    expect(connState(now, now - 61_000, true, true, 15)).toBe('down');
  });
  it('WebSocket putus atau perangkat tidak aktif = terputus walau data baru', () => {
    expect(connState(now, now, false, true, 15)).toBe('down');
    expect(connState(now, now, true, false, 15)).toBe('down');
    expect(connState(now, undefined, true, undefined, 15)).toBe('down');
  });
});
