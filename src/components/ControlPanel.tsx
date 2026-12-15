import { useEffect, useState, type ReactNode } from 'react';
import { HW_SLOT, LIMITS, OP_SESSION_NOT_USED, validateRpcParams, type RpcMethod } from '../contract';
import { mmss, num, parseNum } from '../lib/format';
import { sendCommand, useConn, useStore } from '../state/store';

/** Status kunci kontrol: null = boleh, string = alasan (tooltip). */
export function useLock(): string | null {
  const conn = useConn();
  const hw = useStore((s) => s.attrs.hw);
  const session = useStore((s) => s.latest.op_session_s ?? 0);
  if (conn === 'down') return 'Perangkat terputus. Perintah tidak dikirim.';
  // op_session_s = -1 (atau hw.rfid = false): sesi RFID tidak dipakai, perintah diotorisasi lewat akun dashboard.
  if (session === OP_SESSION_NOT_USED || hw?.rfid === false) return null;
  if (session <= 0) return 'Tidak ada sesi operator. Tempelkan kartu operator di alat.';
  return null;
}

export function SendButton({ method, onClick, disabled, className = 'btn', pressed, children }: {
  method: RpcMethod; onClick: () => void; disabled?: boolean; className?: string; pressed?: boolean; children: ReactNode;
}) {
  const busy = useStore((s) => !!s.pending[method]);
  return (
    <button className={className} onClick={onClick} disabled={disabled || busy} aria-busy={busy} aria-pressed={pressed}>
      {busy && <span className="spinner" aria-hidden />}{busy ? 'Memproses…' : children}
    </button>
  );
}

/** Input angka yang mengikuti nilai perangkat; kembali ke nilai perangkat setelah dikirim. */
function useDraft(deviceValue: number | undefined) {
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => { setDraft(null); }, [deviceValue]);
  const text = draft ?? (deviceValue == null ? '' : String(deviceValue).replace('.', ','));
  return { text, value: parseNum(text), setDraft, reset: () => setDraft(null) };
}

function SessionLine() {
  const hw = useStore((s) => s.attrs.hw);
  const s = useStore((x) => x.latest.op_session_s ?? 0);
  if (s === OP_SESSION_NOT_USED || hw?.rfid === false) {
    return hw?.rfid === false
      ? <div className="session">RFID belum terpasang (slot {HW_SLOT.rfid}); perintah diotorisasi lewat akun dashboard.</div>
      : <div className="session">Perintah diotorisasi lewat akun dashboard. Di alat: kartu operator = START, kartu pelanggan = isi volume target.</div>;
  }
  return s > 0
    ? <div className="session"><span>Sesi operator</span><b>{mmss(s)}</b></div>
    : <div className="session none">Tidak ada sesi. Tempelkan kartu operator di alat.</div>;
}

export function ControlPanel() {
  const lock = useLock();
  const t = useStore((s) => s.latest);
  const attrs = useStore((s) => s.attrs);
  const off = lock != null;
  const fault = t.run_state === 'FAULT';

  const onCm = useDraft(attrs.pump_on_cm), offCm = useDraft(attrs.pump_off_cm);
  const thr = { on_cm: onCm.value, off_cm: offCm.value };
  const thrErr = validateRpcParams('setLevelThresholds', thr);
  const thrChanged = thr.on_cm !== attrs.pump_on_cm || thr.off_cm !== attrs.pump_off_cm;
  const tariff = useDraft(attrs.tariff_rp_per_l);
  const vol = useDraft(attrs.target_volume_l);
  const tariffErr = validateRpcParams('setTariff', { rp_per_l: tariff.value });
  const volErr = validateRpcParams('setTargetVolume', { liters: vol.value });
  const fill = useDraft(attrs.target_volume_l);
  const fillErr = validateRpcParams('dispense', { liters: fill.value });
  const L = LIMITS.level;

  return (
    <section className="card ctl" aria-label="Kontrol">
      <h2>Kontrol</h2>
      <SessionLine />
      {lock?.startsWith('Perangkat') && <div className="fault-box">{lock}</div>}
      {fault && (
        <div className="fault-box" role="alert">
          <span><b>Fault aktif</b>{t.alarm_code && t.alarm_code !== 'NONE' ? ` (${t.alarm_code})` : ''}. Hanya STOP dan reset fault yang diterima.</span>
          <SendButton method="resetFault" className="btn outline-red" disabled={off} onClick={() => sendCommand('resetFault', {})}>Reset fault</SendButton>
        </div>
      )}

      <div title={lock ?? undefined}>
        <div className="field-label">Mode</div>
        <div className="seg" role="group" aria-label="Mode">
          {(['AUTO', 'MANUAL'] as const).map((m) => (
            <SendButton key={m} method="setMode" disabled={off} className="btn" pressed={t.mode === m}
              onClick={() => m !== t.mode && sendCommand('setMode', { mode: m })}>
              {m === 'AUTO' ? 'Otomatis' : 'Manual'}
            </SendButton>
          ))}
        </div>
      </div>

      <div className="seg">
        <span title={lock ?? undefined} style={{ display: 'grid' }}>
          <SendButton method="start" className="btn dark" disabled={off} onClick={() => sendCommand('start', {})}>START</SendButton>
        </span>
        {/* STOP tidak dikunci sesi */}
        <SendButton method="stop" className="btn outline-red" onClick={() => sendCommand('stop', {})}>STOP</SendButton>
      </div>

      <div title={lock ?? undefined}>
        <div className="field-label">Batas level pompa (jarak sensor ke air, cm)</div>
        <div className="row2">
          <label><span className="sub-label">Pompa nyala bila jarak ≥</span>
            <input className="input" inputMode="decimal" value={onCm.text} disabled={off} aria-invalid={!!thrErr}
              onChange={(e) => onCm.setDraft(e.target.value)} />
          </label>
          <label><span className="sub-label">Pompa mati bila jarak ≤</span>
            <input className="input" inputMode="decimal" value={offCm.text} disabled={off} aria-invalid={!!thrErr}
              onChange={(e) => offCm.setDraft(e.target.value)} />
          </label>
        </div>
        {thrErr && <div className="inline-err">{thrErr}</div>}
        <p className="note" style={{ marginTop: 6 }}>
          Bawaan {L.onCm} / {L.offCm} cm. Batas mati harus &gt; {L.emergencyCm} cm (darurat), selisih minimal {L.minGapCm} cm.
        </p>
        {thrChanged && (
          <div style={{ marginTop: 8 }}>
            <SendButton method="setLevelThresholds" className="btn outline-teal block" disabled={off || !!thrErr}
              onClick={() => sendCommand('setLevelThresholds', thr).then(() => { onCm.reset(); offCm.reset(); })}>
              Kirim ke ESP32
            </SendButton>
          </div>
        )}
      </div>

      <div title={lock ?? undefined}>
        <div className="field-label">Isi galon</div>
        {attrs.hw?.valve === false ? (
          <p className="note">Valve: belum terpasang (slot {HW_SLOT.valve} dicadangkan).</p>
        ) : (
          <>
            <label><span className="sub-label">Volume ({num(LIMITS.dispenseMinL, 1)} sampai {LIMITS.targetVolumeMaxL} L)</span>
              <div className="input-with-btn">
                <input className="input" inputMode="decimal" value={fill.text} disabled={off} aria-invalid={!!fillErr}
                  onChange={(e) => fill.setDraft(e.target.value)} />
                <SendButton method="dispense" className="btn dark" disabled={off || !!fillErr || t.dist_status !== 'SIAP'}
                  onClick={() => sendCommand('dispense', { liters: fill.value }).then(fill.reset)}>Buka valve</SendButton>
              </div>
            </label>
            {fillErr && <div className="inline-err">{fillErr}</div>}
            {t.dist_status === 'BERJALAN'
              ? <p className="note" style={{ marginTop: 6 }}>Sedang mengisi: {num(t.volume_tx_l, 2)} L. Tekan STOP untuk menghentikan.</p>
              : t.dist_status === 'DITAHAN' && <p className="note" style={{ marginTop: 6 }}>Ditahan: {t.dist_reason}</p>}
            <p className="note" style={{ marginTop: 6 }}>Tanpa kartu, saldo tidak dipotong. Valve ditutup oleh ESP32 saat volume tercapai.</p>
          </>
        )}
      </div>

      <div title={lock ?? undefined}>
        <div className="field-label">Penjualan</div>
        <div className="row2">
          <label><span className="sub-label">Tarif per liter (Rp)</span>
            <div className="input-with-btn">
              <input className="input" inputMode="numeric" value={tariff.text} disabled={off} aria-invalid={!!tariffErr}
                onChange={(e) => tariff.setDraft(e.target.value)} />
              {tariff.value !== attrs.tariff_rp_per_l && <SendButton method="setTariff" className="btn outline-teal" disabled={off || !!tariffErr}
                onClick={() => sendCommand('setTariff', { rp_per_l: tariff.value }).then(tariff.reset)}>Kirim</SendButton>}
            </div>
          </label>
          <label><span className="sub-label">Volume target (L)</span>
            <div className="input-with-btn">
              <input className="input" inputMode="decimal" value={vol.text} disabled={off} aria-invalid={!!volErr}
                onChange={(e) => vol.setDraft(e.target.value)} />
              {vol.value !== attrs.target_volume_l && <SendButton method="setTargetVolume" className="btn outline-teal" disabled={off || !!volErr}
                onClick={() => sendCommand('setTargetVolume', { liters: vol.value }).then(vol.reset)}>Kirim</SendButton>}
            </div>
          </label>
        </div>
        {(tariffErr || volErr) && <div className="inline-err">{tariffErr ?? volErr}</div>}
      </div>

      {t.mode === 'MANUAL' && (
        <div title={lock ?? undefined}>
          <hr className="divider" style={{ marginBottom: 14 }} />
          <div className="field-label">Pompa manual</div>
          <div className="seg" role="group" aria-label="Pompa manual">
            {([true, false] as const).map((on) => (
              <SendButton key={String(on)} method="manualPump" disabled={off} className={on ? 'btn dark' : 'btn'}
                pressed={(t.pump_cmd === 'ON') === on} onClick={() => sendCommand('manualPump', { on })}>
                Pompa {on ? 'ON' : 'OFF'}
              </SendButton>
            ))}
          </div>
          <p className="note" style={{ marginTop: 6 }}>Perangkat tetap menolak ON bila air ≤ {L.emergencyCm} cm dari sensor (darurat penuh) atau fault.</p>
        </div>
      )}
    </section>
  );
}
