import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  EVENT_KEYS, LIMITS, SERIES_KEYS, TELEMETRY_KEYS, validateRpcParams,
  type AlarmEvent, type Attributes, type CmdLog, type RpcMethod, type RpcParams, type SeriesKey, type Telemetry, type TxEvent,
} from '../contract';
import type { DataSource, History, SourceMsg } from '../data/DataSource';
import { connState, type Conn } from '../lib/status';

export const ENV = {
  mode: (import.meta.env.VITE_DATA_MODE === 'thingsboard' ? 'thingsboard' : 'mock') as 'mock' | 'thingsboard',
  telemetryIntervalS: Number(import.meta.env.VITE_TELEMETRY_INTERVAL_S) || 5,
  staleAfterS: Number(import.meta.env.VITE_STALE_AFTER_S) || 15,
};

/** Baris grafik. pump = 1 (ON) / 0 (OFF), diturunkan dari pump_cmd untuk grafik status pompa. */
export type Row = { ts: number; pump?: number } & Partial<Record<SeriesKey, number>>;
const pumpNum = (v: unknown) => (v === 'ON' ? 1 : v === 'OFF' ? 0 : undefined);
export interface Toast { id: number; tone: 'ok' | 'bad' | 'warn'; title: string; text?: string }

export interface State {
  latest: Partial<Telemetry>;
  lastTs?: number;
  rows: Row[];
  attrs: Partial<Attributes>;
  alarms: AlarmEvent[];
  txs: TxEvent[];
  cmds: CmdLog[];
  linkUp: boolean;
  deviceActive?: boolean;
  toasts: Toast[];
  pending: Partial<Record<RpcMethod, boolean>>;
  rangeMin: number;
  loading: boolean;
}

const MAX_LIST = 50;
const MAX_ROWS_MS = 24 * 3600_000;

let state: State = {
  latest: {}, rows: [], attrs: {}, alarms: [], txs: [], cmds: [],
  linkUp: false, toasts: [], pending: {}, rangeMin: 40, loading: true,
};
const subs = new Set<() => void>();
function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  subs.forEach((f) => f());
}
export const getState = () => state;

/** Pilih bagian state. Selektor harus mengembalikan referensi yang sudah ada (bukan objek baru). */
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => sel(state));
}

/** Waktu sekarang, diperbarui tiap detik (untuk umur data). */
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), intervalMs); return () => clearInterval(t); }, [intervalMs]);
  return now;
}

export function useConn(): Conn {
  const now = useNow();
  const { lastTs, linkUp, deviceActive } = useStore((s) => s);
  return connState(now, lastTs, linkUp, deviceActive, ENV.staleAfterS);
}

// ---------- sumber data ----------
let source: DataSource | null = null;
export const getSource = () => source;

const parseEvent = <T,>(v: unknown): T | null => {
  try { return (typeof v === 'string' ? JSON.parse(v) : v) as T; } catch { return null; }
};
const newestFirst = <T extends { ts: number }>(a: T[]) => a.sort((x, y) => y.ts - x.ts).slice(0, MAX_LIST);

function onMsg(m: SourceMsg) {
  if (m.type === 'link') { set({ linkUp: m.up, ...(m.deviceActive !== undefined ? { deviceActive: m.deviceActive } : {}) }); return; }
  if (m.type === 'attributes') { set((s) => ({ attrs: { ...s.attrs, ...m.values } })); return; }

  const v = m.values;
  set((s) => {
    const patch: Partial<State> = {};
    const tele: Record<string, unknown> = {};
    for (const k of TELEMETRY_KEYS) if (k in v) tele[k] = v[k];
    if (Object.keys(tele).length) {
      patch.latest = { ...s.latest, ...tele };
      if (s.lastTs == null || m.ts >= s.lastTs) patch.lastTs = m.ts;
      // Data dianggap datang dari perangkat; server tidak selalu mengirim ulang 'active'.
      if (s.deviceActive === false) patch.deviceActive = true;
    }
    const row: Row = { ts: m.ts };
    let has = false;
    for (const k of SERIES_KEYS) if (typeof v[k] === 'number') { row[k] = v[k] as number; has = true; }
    const pump = pumpNum(v.pump_cmd);
    if (pump !== undefined) { row.pump = pump; has = true; }
    if (has) {
      const cut = m.ts - MAX_ROWS_MS;
      patch.rows = [...s.rows.filter((r) => r.ts >= cut), row];
    }
    const tx = v[EVENT_KEYS.tx] !== undefined && parseEvent<TxEvent>(v[EVENT_KEYS.tx]);
    if (tx) patch.txs = newestFirst([tx, ...s.txs]);
    const al = v[EVENT_KEYS.alarm] !== undefined && parseEvent<AlarmEvent>(v[EVENT_KEYS.alarm]);
    if (al) patch.alarms = newestFirst([al, ...s.alarms]);
    const cmd = v[EVENT_KEYS.cmd] !== undefined && parseEvent<CmdLog>(v[EVENT_KEYS.cmd]);
    if (cmd) patch.cmds = newestFirst([cmd, ...s.cmds]);
    return patch;
  });
}

/** Gabungkan histori per-key menjadi baris per ts. */
export function historyToRows(h: History): Row[] {
  const byTs = new Map<number, Row>();
  for (const k of SERIES_KEYS) {
    for (const p of h[k] ?? []) {
      const n = Number(p.value);
      if (!Number.isFinite(n)) continue;
      let r = byTs.get(p.ts);
      if (!r) byTs.set(p.ts, (r = { ts: p.ts }));
      r[k] = n;
    }
  }
  for (const p of h.pump_cmd ?? []) {
    const n = pumpNum(p.value);
    if (n === undefined) continue;
    let r = byTs.get(p.ts);
    if (!r) byTs.set(p.ts, (r = { ts: p.ts }));
    r.pump = n;
  }
  return [...byTs.values()].sort((a, b) => a.ts - b.ts);
}

export async function loadHistory(rangeMin = state.rangeMin) {
  if (!source) return;
  set({ rangeMin, loading: true });
  const now = Date.now();
  try {
    const h = await source.getHistory([...SERIES_KEYS, 'pump_cmd'], now - rangeMin * 60_000, now);
    // pertahankan baris live yang datang selama permintaan berjalan
    set((s) => {
      const rows = historyToRows(h);
      const last = rows.at(-1)?.ts ?? 0;
      return { rows: [...rows, ...s.rows.filter((r) => r.ts > last)], loading: false };
    });
  } catch (e) {
    set({ loading: false });
    toast('bad', 'Gagal memuat histori', (e as Error).message);
  }
}

async function loadEvents() {
  if (!source) return;
  const now = Date.now();
  const keys = [EVENT_KEYS.tx, EVENT_KEYS.alarm, EVENT_KEYS.cmd, ...TELEMETRY_KEYS.filter((k) => !SERIES_KEYS.includes(k as SeriesKey))];
  const h = await source.getHistory(keys, now - MAX_ROWS_MS, now);
  const list = <T,>(k: string) => (h[k] ?? []).map((p) => parseEvent<T>(p.value)).filter((x): x is T => !!x);
  // nilai terakhir dari histori, sebagai awal sebelum telemetri live pertama tiba
  const latest: Record<string, unknown> = {};
  let lastTs: number | undefined;
  for (const k of TELEMETRY_KEYS) {
    const arr = h[k] ?? [];
    const p = arr.reduce<typeof arr[number] | undefined>((a, b) => (!a || b.ts > a.ts ? b : a), undefined);
    if (p) { latest[k] = p.value; lastTs = Math.max(lastTs ?? 0, p.ts); }
  }
  set((s) => ({
    txs: newestFirst([...list<TxEvent>(EVENT_KEYS.tx), ...s.txs]),
    alarms: newestFirst([...list<AlarmEvent>(EVENT_KEYS.alarm), ...s.alarms]),
    cmds: newestFirst([...list<CmdLog>(EVENT_KEYS.cmd), ...s.cmds]),
    latest: { ...latest, ...s.latest },
    lastTs: s.lastTs ?? lastTs,
  }));
}

export async function connect(src: DataSource) {
  source = src;
  src.subscribe(onMsg);
  await src.start();
  const attrs = await src.getAttributes().catch(() => ({}));
  set((s) => ({ attrs: { ...attrs, ...s.attrs } }));
  await Promise.all([loadHistory(), loadEvents().catch((e) => toast('bad', 'Gagal memuat riwayat kejadian', String(e)))]);
}

export function disconnect() {
  source?.stop();
  source = null;
  set({ latest: {}, lastTs: undefined, rows: [], attrs: {}, alarms: [], txs: [], cmds: [], linkUp: false, deviceActive: undefined });
}

// ---------- toast ----------
let toastId = 0;
export function toast(tone: Toast['tone'], title: string, text?: string) {
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts.slice(-4), { id, tone, title, text }] }));
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), tone === 'ok' ? 3500 : 6000);
}
export const dismissToast = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

// ---------- RPC ----------
const LABEL: Record<RpcMethod, string> = {
  stop: 'STOP', start: 'START', setMode: 'Ganti mode', setLevelThresholds: 'Batas level',
  setTariff: 'Tarif', setTargetVolume: 'Volume target', topUp: 'Isi ulang', resetFault: 'Reset fault',
  manualPump: 'Pompa manual', dispense: 'Isi galon',
};

/**
 * Kirim perintah ke perangkat. Tidak pernah menganggap berhasil sebelum ada jawaban ok: true.
 * Tidak di-antre: bila perangkat terputus, perintah tidak dikirim sama sekali.
 */
export async function sendCommand<M extends RpcMethod>(method: M, params: RpcParams[M]): Promise<boolean> {
  const label = LABEL[method];
  const invalid = validateRpcParams(method, params);
  if (invalid) { toast('bad', `${label} tidak dikirim`, invalid); return false; }
  const s = state;
  if (!source || connState(Date.now(), s.lastTs, s.linkUp, s.deviceActive, ENV.staleAfterS) === 'down') {
    toast('bad', `${label} tidak terkirim`, 'Perangkat tidak terhubung. Perintah tidak di-antre.');
    return false;
  }
  if (s.pending[method]) return false;
  set((x) => ({ pending: { ...x.pending, [method]: true } }));
  const env = { cmd_id: crypto.randomUUID(), expires_at: Date.now() + LIMITS.rpcExpiresMs };
  try {
    const reply = await source.sendRpc(method, { ...params, ...env }, LIMITS.rpcTimeoutMs);
    if (reply.ok) toast('ok', `${label}: diterima`);
    else toast('bad', `${label}: ditolak`, reply.reason || 'Tanpa alasan dari perangkat');
    return reply.ok;
  } catch (e) {
    const msg = (e as Error).message;
    if (msg === 'timeout') toast('warn', `${label}: tidak ada jawaban dari perangkat`, `Tidak ada jawaban dalam ${LIMITS.rpcTimeoutMs / 1000} detik. Periksa status perangkat sebelum mengulang.`);
    else toast('bad', `${label}: gagal dikirim`, msg);
    return false;
  } finally {
    set((x) => ({ pending: { ...x.pending, [method]: false } }));
  }
}
