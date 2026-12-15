import { HW_ALL, HW_CURRENT_WIRING, type Attributes, type HwFlags, type RpcMethod, type RpcParams, type RpcReply } from '../../contract';
import type { DataSource, History, SourceMsg } from '../DataSource';
import { Sim, type ScenarioId, type SimEvent } from './sim';

const DT = 0.2;                 // cuplik pengendali 200 ms
const PREFILL_MIN = 60;         // histori awal yang disimulasikan saat start
const DISCONNECT_S = 30;
const INACTIVE_AFTER_S = 20;    // meniru server menandai perangkat tidak aktif
const MAX_HISTORY_MS = 24 * 3600_000;

/**
 * Sumber data simulasi. Faktor waktu tersembunyi: tambahkan ?speed=10 di URL.
 * Pada speed > 1 fisika dipercepat; ts tetap waktu dinding, jadi waktu di grafik terkompresi.
 */
export class MockSource implements DataSource {
  readonly kind = 'mock';
  readonly speed: number;
  readonly telemetryIntervalS: number;
  private sim!: Sim;
  private listeners = new Set<(m: SourceMsg) => void>();
  private history: History = {};
  private timer?: ReturnType<typeof setInterval>;
  private sinceTelemetry = 0;
  private offlineUntil = 0;
  private recording = false;

  constructor(telemetryIntervalS = 5) {
    this.telemetryIntervalS = telemetryIntervalS;
    const s = Number(new URLSearchParams(location.search).get('speed'));
    this.speed = Number.isFinite(s) && s >= 1 && s <= 50 ? s : 1;
  }

  subscribe(fn: (m: SourceMsg) => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private send(m: SourceMsg) { this.listeners.forEach((fn) => fn(m)); }
  private get offline() { return Date.now() < this.offlineUntil; }

  private record(ts: number, values: Record<string, unknown>) {
    for (const [k, v] of Object.entries(values)) (this.history[k] ??= []).push({ ts, value: v });
  }

  private onSimEvent = (e: SimEvent) => {
    const ts = this.sim.wall;
    this.record(ts, { [e.key]: e.value });
    if (this.recording && !this.offline) this.send({ type: 'telemetry', ts, values: { [e.key]: e.value } });
  };
  private onSimAttrs = (a: Partial<Attributes>) => {
    if (this.recording && !this.offline) this.send({ type: 'attributes', values: a });
  };

  async start() {
    const now = Date.now();
    const t0 = now - PREFILL_MIN * 60_000;
    this.sim = new Sim(t0, this.onSimEvent, this.onSimAttrs);
    // Prefill: jalankan simulator dari 60 menit lalu supaya grafik level dan status pompa langsung berisi.
    let since = 0;
    for (let w = t0; w < now; w += DT * 1000) {
      this.sim.tick(DT, w);
      since += DT;
      if (since >= this.telemetryIntervalS) { since = 0; this.record(w, { ...this.sim.snapshot() }); }
    }
    this.recording = true;
    this.send({ type: 'link', up: true, deviceActive: true });
    this.send({ type: 'attributes', values: { ...this.sim.attrs } });
    this.emitTelemetry();
    this.timer = setInterval(() => this.loop(), DT * 1000);
  }

  stop() { clearInterval(this.timer); }

  private loop() {
    const wasOffline = this.offlineUntil > 0;
    for (let i = 0; i < this.speed; i++) this.sim.tick(DT, Date.now());
    this.sinceTelemetry += DT * this.speed;
    if (wasOffline) {
      const left = (this.offlineUntil - Date.now()) / 1000;
      if (left <= 0) {
        this.offlineUntil = 0;
        this.send({ type: 'link', up: true, deviceActive: true });
        this.send({ type: 'attributes', values: { ...this.sim.attrs } });
      } else if (left <= DISCONNECT_S - INACTIVE_AFTER_S) {
        this.send({ type: 'link', up: true, deviceActive: false });
      }
    }
    if (this.sinceTelemetry >= this.telemetryIntervalS) {
      this.sinceTelemetry = 0;
      this.emitTelemetry();
    }
    // buang histori > 24 jam
    const cut = Date.now() - MAX_HISTORY_MS;
    for (const arr of Object.values(this.history)) if (arr.length && arr[0].ts < cut) arr.splice(0, arr.findIndex((p) => p.ts >= cut));
  }

  private emitTelemetry() {
    const ts = Date.now();
    const values = { ...this.sim.snapshot() };
    if (this.offline) return; // perangkat offline: tidak ada data yang sampai ke server
    this.record(ts, values);
    this.send({ type: 'telemetry', ts, values });
  }

  async getHistory(keys: readonly string[], startTs: number, endTs: number): Promise<History> {
    const out: History = {};
    for (const k of keys) out[k] = (this.history[k] ?? []).filter((p) => p.ts >= startTs && p.ts <= endTs);
    return out;
  }

  async getAttributes() { return { ...this.sim.attrs }; }

  sendRpc<M extends RpcMethod>(method: M, params: RpcParams[M] & { cmd_id: string; expires_at: number }, timeoutMs: number): Promise<RpcReply> {
    return new Promise((resolve, reject) => {
      if (this.offline) { setTimeout(() => reject(new Error('timeout')), timeoutMs); return; }
      // latensi jaringan + pemrosesan
      setTimeout(() => {
        const reply = this.sim.rpc(method, params);
        resolve(reply);
        if (reply.ok) this.emitTelemetry(); // firmware mengirim telemetri segera setelah perubahan
      }, 250 + Math.random() * 350);
    });
  }

  // ---------- panel debug ----------
  get scenarios(): ReadonlySet<ScenarioId> { return this.sim.scen; }
  trigger(id: ScenarioId) {
    if (id === 'disconnect') this.offlineUntil = Date.now() + DISCONNECT_S * 1000;
    else this.sim.scen.add(id);
    this.emitTelemetry();
  }
  clear(id: ScenarioId) { this.sim.scen.delete(id); }
  setHw(preset: 'all' | 'current') {
    const hw: HwFlags = { ...(preset === 'all' ? HW_ALL : HW_CURRENT_WIRING) };
    this.sim.attrs.hw = hw;
    if (!hw.rfid) this.sim.session = 0;
    this.send({ type: 'attributes', values: { hw } });
    this.emitTelemetry();
  }
  tapOperatorCard() { this.sim.tapOperatorCard(); this.emitTelemetry(); }
  txNow() { this.sim.txNow(); }
}

