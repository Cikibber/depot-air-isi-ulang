import { LIMITS } from '../contract';

export type Tone = 'ok' | 'warn' | 'bad' | 'neutral';
export interface Badge { tone: Tone; text: string }

/** Badge kartu level dari jarak sensor ke air (cm). Penanda visual, BUKAN keputusan perangkat. */
export function levelBadge(cm: number): Badge {
  if (cm <= LIMITS.level.emergencyCm) return { tone: 'warn', text: 'Penuh' };
  if (cm > LIMITS.level.minSellCm) return { tone: 'bad', text: 'Rendah' };
  return { tone: 'ok', text: 'Normal' };
}
export function tdsBadge(v: number): Badge {
  if (v >= LIMITS.tds.close) return { tone: 'bad', text: 'Tutup' };
  if (v > LIMITS.tds.open) return { tone: 'warn', text: 'Waspada' };
  return { tone: 'ok', text: 'Normal' };
}
export function phBadge(v: number): Badge {
  const p = LIMITS.ph;
  if (v < p.closeMin || v > p.closeMax) return { tone: 'bad', text: 'Tutup' };
  if (v < p.openMin || v > p.openMax) return { tone: 'warn', text: 'Waspada' };
  return { tone: 'ok', text: 'Normal' };
}

export type Conn = 'ok' | 'stale' | 'down';
/**
 * ok: data segar. stale: umur data > staleAfterS. down: WebSocket putus, server menandai
 * perangkat tidak aktif, atau tidak ada data > 60 s.
 */
export function connState(nowMs: number, lastTs: number | undefined, linkUp: boolean, deviceActive: boolean | undefined, staleAfterS: number): Conn {
  if (!linkUp || deviceActive === false || lastTs == null) return 'down';
  const age = (nowMs - lastTs) / 1000;
  if (age > LIMITS.disconnectedAfterS) return 'down';
  if (age > staleAfterS) return 'stale';
  return 'ok';
}
