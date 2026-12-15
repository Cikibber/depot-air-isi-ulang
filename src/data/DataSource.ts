import type { Attributes, RpcMethod, RpcParams, RpcReply, Telemetry } from '../contract';

/** Nilai mentah per key, apa adanya dari sumber (event JSON masih string atau objek). */
export type Point = { ts: number; value: unknown };
export type History = Record<string, Point[]>;

export type SourceMsg =
  /** Telemetri live: satu atau beberapa key pada satu ts (termasuk tx_event, alarm_event, cmd_log). */
  | { type: 'telemetry'; ts: number; values: Partial<Telemetry> & Record<string, unknown> }
  | { type: 'attributes'; values: Partial<Attributes> }
  /** link = koneksi dashboard ke server (WebSocket); deviceActive = status perangkat menurut server. */
  | { type: 'link'; up: boolean; deviceActive?: boolean };

export interface DataSource {
  readonly kind: 'mock' | 'thingsboard';
  start(): Promise<void>;
  stop(): void;
  subscribe(listener: (msg: SourceMsg) => void): () => void;
  getHistory(keys: readonly string[], startTs: number, endTs: number): Promise<History>;
  getAttributes(): Promise<Partial<Attributes>>;
  /** Kirim RPC two-way. Reject dengan Error('timeout') bila perangkat tidak menjawab. */
  sendRpc<M extends RpcMethod>(method: M, params: RpcParams[M] & { cmd_id: string; expires_at: number }, timeoutMs: number): Promise<RpcReply>;
}
