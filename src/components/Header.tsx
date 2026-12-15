import { ENV, sendCommand, useConn, useNow, useStore } from '../state/store';
import { num } from '../lib/format';
import { auth } from '../data/thingsboard';

export function Header() {
  const conn = useConn();
  const now = useNow();
  const lastTs = useStore((s) => s.lastTs);
  const mode = useStore((s) => s.latest.mode);
  const stopping = useStore((s) => !!s.pending.stop);
  const age = lastTs == null ? null : Math.max(0, Math.round((now - lastTs) / 1000));

  const connText = {
    ok: <><b>MQTT terhubung</b> · data terakhir {num(age)} detik lalu</>,
    stale: <><b>Data kedaluwarsa</b> · terakhir {num(age)} detik lalu</>,
    down: <><b>Perangkat terputus</b>{age != null ? ` · terakhir ${age >= 120 ? `${Math.round(age / 60)} menit` : `${age} detik`} lalu` : ''}</>,
  }[conn];

  return (
    <header className="header">
      <div>
        <h1>Depot Air Isi Ulang</h1>
        <p className="sub">Monitoring dan kontrol maket. Perintah dikirim ke ESP32; perangkat yang memutuskan.</p>
      </div>
      <div className="header-right">
        {ENV.mode === 'mock' && <span className="pill demo">Mode demo, data simulasi</span>}
        <span className="pill" role="status" aria-live="polite"><span className={`dot ${conn}`} aria-hidden />{connText}</span>
        <span className="pill"><b>Mode:</b> {mode === 'MANUAL' ? 'Manual' : mode === 'AUTO' ? 'Otomatis' : '–'}</span>
        {ENV.mode === 'thingsboard' && <button className="btn" onClick={() => { auth.set(null); location.reload(); }}>Keluar</button>}
        {/* Tombol darurat: satu klik, tanpa dialog, tetap aktif walau sesi habis. */}
        <button className="btn stop" onClick={() => sendCommand('stop', {})} aria-busy={stopping}>
          {stopping && <span className="spinner" aria-hidden />}STOP darurat
        </button>
      </div>
    </header>
  );
}
