/**
 * Klien ThingsBoard: REST (login JWT, histori, atribut, RPC two-way) + WebSocket (/api/ws).
 * Dashboard login sebagai akun operator; TIDAK memakai MQTT dan TIDAK memegang device token.
 * Semua permintaan memakai path relatif /api, yang di-proxy Vite ke VITE_TB_HOST (lihat vite.config.ts),
 * supaya tidak terkena CORS. Untuk hosting statis perlu reverse proxy yang sama (lihat README).
 */
import {
  ATTRIBUTE_KEYS, EVENT_KEYS, SERIES_KEYS, TELEMETRY_KEYS,
  type Attributes, type RpcMethod, type RpcParams, type RpcReply,
} from '../contract';
import type { DataSource, History, SourceMsg } from './DataSource';

const SS_KEY = 'tb_auth';
type Tokens = { token: string; refreshToken: string };

export const auth = {
  get(): Tokens | null {
    try { return JSON.parse(sessionStorage.getItem(SS_KEY) ?? 'null'); } catch { return null; }
  },
  set(t: Tokens | null) {
    if (t) sessionStorage.setItem(SS_KEY, JSON.stringify(t)); else sessionStorage.removeItem(SS_KEY);
  },
};

export async function login(username: string, password: string): Promise<void> {
  const res = await fetch('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }),
  });
  if (res.status === 401) throw new Error('Username atau password salah');
  if (!res.ok) throw new Error(`Login gagal (HTTP ${res.status})`);
  const { token, refreshToken } = await res.json();
  auth.set({ token, refreshToken });
}

async function refresh(): Promise<boolean> {
  const t = auth.get();
  if (!t) return false;
  const res = await fetch('/api/auth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: t.refreshToken }),
  });
  if (!res.ok) { auth.set(null); return false; }
  const { token, refreshToken } = await res.json();
  auth.set({ token, refreshToken });
  return true;
}

const SERIES = new Set<string>(SERIES_KEYS);
const NUMERIC_TELE = new Set<string>([...SERIES_KEYS, 'op_session_s']);
const ATTR_NUM = new Set<string>(['setpoint_pct', 'pid_kp', 'pid_ki', 'pid_kd', 'tariff_rp_per_l', 'target_volume_l', 'flow_pulses_per_l']);
const ATTR_BOOL = new Set<string>(['quality_calibrated', 'quality_interlock']);
const ATTR_JSON = new Set<string>(['balances', 'hw']);

function parseTele(key: string, v: unknown): unknown {
  return NUMERIC_TELE.has(key) ? Number(v) : v; // event JSON tetap string, di-parse oleh store
}
function parseAttr(key: string, v: unknown): unknown {
  if (ATTR_NUM.has(key)) return Number(v);
  if (ATTR_BOOL.has(key)) return v === true || v === 'true';
  if (ATTR_JSON.has(key) && typeof v === 'string') { try { return JSON.parse(v); } catch { return v; } }
  return v;
}

export class ThingsBoardSource implements DataSource {
  readonly kind = 'thingsboard';
  private listeners = new Set<(m: SourceMsg) => void>();
  private ws: WebSocket | null = null;
  private stopped = false;
  private retry?: ReturnType<typeof setTimeout>;

  constructor(private deviceId: string, private onAuthLost: () => void) {
    if (!deviceId) throw new Error('VITE_TB_DEVICE_ID belum diisi di .env');
  }

  subscribe(fn: (m: SourceMsg) => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private send(m: SourceMsg) { this.listeners.forEach((f) => f(m)); }

  /** fetch dengan JWT; refresh sekali bila 401, lalu kembali ke login bila gagal. */
  private async api(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
    const t = auth.get();
    if (!t) { this.onAuthLost(); throw new Error('Sesi login habis'); }
    const res = await fetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', 'X-Authorization': `Bearer ${t.token}`, ...init.headers },
    });
    if (res.status === 401 && !retried) {
      if (await refresh()) return this.api(path, init, true);
      this.onAuthLost();
      throw new Error('Sesi login habis, silakan masuk lagi');
    }
    return res;
  }

  async start() {
    this.stopped = false;
    this.openWs();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    this.ws?.close();
  }

  private openWs() {
    const t = auth.get();
    if (!t) { this.onAuthLost(); return; }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/ws`);
    this.ws = ws;
    const base = { entityType: 'DEVICE', entityId: this.deviceId };
    ws.onopen = () => {
      ws.send(JSON.stringify({
        authCmd: { cmdId: 0, token: t.token },
        cmds: [
          { cmdId: 1, type: 'TIMESERIES', ...base, scope: 'LATEST_TELEMETRY', keys: [...TELEMETRY_KEYS, EVENT_KEYS.tx, EVENT_KEYS.alarm, EVENT_KEYS.cmd].join(',') },
          { cmdId: 2, type: 'ATTRIBUTES', ...base, scope: 'CLIENT_SCOPE', keys: ATTRIBUTE_KEYS.join(',') },
          { cmdId: 3, type: 'ATTRIBUTES', ...base, scope: 'SERVER_SCOPE', keys: 'active' },
        ],
      }));
      this.send({ type: 'link', up: true });
    };
    ws.onmessage = (ev) => {
      let msg: { subscriptionId?: number; errorCode?: number; errorMsg?: string; data?: Record<string, [number, unknown][]> };
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.errorCode) {
        console.error('[TB ws]', msg.errorCode, msg.errorMsg);
        if (msg.errorCode === 401 || /token/i.test(msg.errorMsg ?? '')) refresh().then((ok) => (ok ? ws.close() : this.onAuthLost()));
        return;
      }
      const data = msg.data ?? {};
      if (msg.subscriptionId === 1) {
        // kelompokkan per ts supaya satu paket telemetri = satu baris grafik
        const byTs = new Map<number, Record<string, unknown>>();
        for (const [key, points] of Object.entries(data)) {
          for (const [ts, v] of points ?? []) {
            if (!byTs.has(ts)) byTs.set(ts, {});
            byTs.get(ts)![key] = parseTele(key, v);
          }
        }
        [...byTs.entries()].sort((a, b) => a[0] - b[0]).forEach(([ts, values]) => this.send({ type: 'telemetry', ts, values }));
      } else if (msg.subscriptionId === 2) {
        const values: Record<string, unknown> = {};
        for (const [key, points] of Object.entries(data)) if (points?.length) values[key] = parseAttr(key, points[0][1]);
        if (Object.keys(values).length) this.send({ type: 'attributes', values: values as Partial<Attributes> });
      } else if (msg.subscriptionId === 3) {
        const a = data.active?.[0]?.[1];
        if (a != null) this.send({ type: 'link', up: true, deviceActive: String(a) === 'true' });
      }
    };
    ws.onclose = () => {
      this.send({ type: 'link', up: false });
      if (!this.stopped) this.retry = setTimeout(() => this.openWs(), 3000);
    };
  }

  async getHistory(keys: readonly string[], startTs: number, endTs: number): Promise<History> {
    const q = new URLSearchParams({
      keys: keys.join(','), startTs: String(startTs), endTs: String(endTs),
      limit: '50000', agg: 'NONE', orderBy: 'ASC',
    });
    const res = await this.api(`/api/plugins/telemetry/DEVICE/${this.deviceId}/values/timeseries?${q}`);
    if (!res.ok) throw new Error(`Histori gagal dimuat (HTTP ${res.status})`);
    const raw: Record<string, { ts: number; value: unknown }[]> = await res.json();
    const out: History = {};
    for (const [k, arr] of Object.entries(raw)) out[k] = arr.map((p) => ({ ts: p.ts, value: SERIES.has(k) ? Number(p.value) : p.value }));
    return out;
  }

  async getAttributes(): Promise<Partial<Attributes>> {
    const res = await this.api(`/api/plugins/telemetry/DEVICE/${this.deviceId}/values/attributes/CLIENT_SCOPE?keys=${ATTRIBUTE_KEYS.join(',')}`);
    if (!res.ok) throw new Error(`Atribut gagal dimuat (HTTP ${res.status})`);
    const arr: { key: string; value: unknown }[] = await res.json();
    return Object.fromEntries(arr.map((a) => [a.key, parseAttr(a.key, a.value)])) as Partial<Attributes>;
  }

  async sendRpc<M extends RpcMethod>(method: M, params: RpcParams[M] & { cmd_id: string; expires_at: number }, timeoutMs: number): Promise<RpcReply> {
    const ctl = new AbortController();
    const guard = setTimeout(() => ctl.abort(), timeoutMs + 3000);
    try {
      const res = await this.api(`/api/rpc/twoway/${this.deviceId}`, {
        method: 'POST', signal: ctl.signal, body: JSON.stringify({ method, params, timeout: timeoutMs }),
      });
      // ThingsBoard: 408/504 bila perangkat tidak menjawab dalam batas waktu
      if (res.status === 408 || res.status === 504) throw new Error('timeout');
      if (res.status === 409) throw new Error('Perangkat tidak terhubung ke ThingsBoard');
      if (!res.ok) throw new Error(`RPC gagal (HTTP ${res.status})`);
      const body = await res.json().catch(() => null);
      if (!body || typeof body.ok !== 'boolean') return { ok: false, reason: 'Jawaban perangkat tidak sesuai kontrak' };
      return { ok: body.ok, reason: String(body.reason ?? ''), applied: body.applied };
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new Error('timeout');
      throw e;
    } finally {
      clearTimeout(guard);
    }
  }
}
