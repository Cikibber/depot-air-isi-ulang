import { useState } from 'react';
import { ALARM_CODES, HW_SLOT, type TxEvent } from '../contract';
import { clock, num, parseNum, rp } from '../lib/format';
import { dismissToast, sendCommand, useStore } from '../state/store';
import { SendButton, useLock } from './ControlPanel';
import { validateRpcParams } from '../contract';

const notInstalled = (slot: string) => `Belum terpasang (slot ${slot} dicadangkan)`;

export function DeviceStatus() {
  const t = useStore((s) => s.latest);
  const hw = useStore((s) => s.attrs.hw);
  const lastAlarm = useStore((s) => s.alarms.find((a) => a.active));
  const runText = { RUNNING: ['ok', 'Berjalan'], STOPPED: ['neutral', 'Berhenti'], FAULT: ['bad', 'Fault'] } as const;
  const run = t.run_state ? runText[t.run_state] : null;
  const alarm = t.alarm_code && t.alarm_code !== 'NONE' ? t.alarm_code : null;

  return (
    <section className="card" aria-label="Status perangkat">
      <h2 style={{ marginBottom: 8 }}>Status perangkat</h2>
      <div className="kv"><span>Sistem</span>{run && <span className={`badge lg ${run[0]}`}>{run[1]}</span>}</div>
      <div className="kv"><span>Pompa</span>
        <span className={`badge lg ${t.pump_cmd === 'ON' ? 'ok' : 'neutral'}`}>{t.pump_cmd ?? '–'}{t.pump_cmd === 'ON' && t.pwm_pct != null ? ` · PWM ${Math.round(t.pwm_pct)}%` : ''}</span>
      </div>
      <div className="kv"><span>Valve</span>
        {hw?.valve === false
          ? <span className="badge lg neutral">{notInstalled(HW_SLOT.valve)}</span>
          : <span className={`badge lg ${t.valve_cmd === 'OPEN' ? 'ok' : 'neutral'}`}>{t.valve_cmd ?? '–'}</span>}
      </div>
      <div className="kv"><span>Alarm aktif</span>
        <span className={`badge lg ${alarm ? 'bad' : 'ok'}`} title={alarm ? ALARM_CODES[alarm] : undefined}>{alarm ?? 'Tidak ada'}</span>
      </div>
      {hw?.stop_btn === false && <div className="kv"><span>Tombol STOP fisik</span><span className="badge lg neutral">{notInstalled(HW_SLOT.stop_btn)}</span></div>}
      <p className="note">ON dan OPEN menunjukkan perintah pengendali, bukan konfirmasi posisi fisik karena belum ada sensor umpan balik.</p>
      <p className="note" style={{ marginTop: 8 }}><b>Alarm terakhir:</b> {lastAlarm ? `${lastAlarm.message} (${clock(lastAlarm.ts)})` : 'tidak ada'}</p>
    </section>
  );
}

const resultText = (x: TxEvent) =>
  x.result === 'SELESAI' ? 'Selesai' : `${x.result === 'DIHENTIKAN' ? 'Dihentikan' : 'Ditolak'}${x.note ? `, ${x.note}` : ''}`;

export function Transactions() {
  const txs = useStore((s) => s.txs);
  const hw = useStore((s) => s.attrs.hw);
  const missing = hw && !hw.valve;
  return (
    <section className="card" aria-label="Transaksi terakhir">
      <h2>Transaksi terakhir</h2>
      {missing && (
        <div className="empty-state" style={{ marginTop: 10 }}>
          <div>Valve: {notInstalled(HW_SLOT.valve)}.</div>
          Transaksi baru belum bisa berjalan.
        </div>
      )}
      {hw && hw.valve && !hw.rfid && (
        <p className="note" style={{ marginTop: 8 }}>RFID: {notInstalled(HW_SLOT.rfid)}. Pengisian dimulai dari tombol Isi galon di panel Kontrol.</p>
      )}
      <div className="table-wrap scroll">
        <table>
          <thead><tr><th>Waktu</th><th>Kartu</th><th className="r">Volume (L)</th><th className="r">Biaya (Rp)</th><th>Hasil</th></tr></thead>
          <tbody>
            {txs.length === 0 && <tr><td colSpan={5} style={{ color: 'var(--muted)' }}>Belum ada transaksi.</td></tr>}
            {txs.slice(0, 20).map((x) => (
              <tr key={`${x.ts}-${x.card}`}>
                <td className="num">{clock(x.ts)}</td><td>{x.card}</td>
                <td className="r">{num(x.volume_l, 2)}</td><td className="r">{num(x.cost_rp)}</td>
                <td className={`res-${x.result}`}>{resultText(x)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Balances() {
  const balances = useStore((s) => s.attrs.balances);
  const hw = useStore((s) => s.attrs.hw);
  const lock = useLock();
  const cards = Object.keys(balances ?? {});
  const [card, setCard] = useState('');
  const [amount, setAmount] = useState('10000');
  const sel = card || cards[0] || '';
  const params = { card: sel, amount_rp: parseNum(amount) };
  const err = validateRpcParams('topUp', params);

  return (
    <section className="card" aria-label="Saldo kartu">
      <h2 style={{ marginBottom: 8 }}>Saldo kartu</h2>
      {cards.length === 0 && <p className="note">Belum ada data saldo dari perangkat.</p>}
      {cards.map((c) => <div className="balance" key={c}><span>{c}</span><b>{rp(balances![c])}</b></div>)}
      {hw?.rfid === false && <div className="empty-state" style={{ margin: '10px 0' }}>RFID: {notInstalled(HW_SLOT.rfid)}. Saldo dibaca dari NVS perangkat.</div>}
      <div style={{ marginTop: 10 }} title={lock ?? undefined}>
        <div className="row2" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <label><span className="sub-label">Kartu</span>
            <select className="select" style={{ width: '100%', height: 38 }} value={sel} disabled={!!lock} onChange={(e) => setCard(e.target.value)}>
              {cards.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label><span className="sub-label">Isi ulang (Rp)</span>
            <input className="input" inputMode="numeric" value={amount} disabled={!!lock} aria-invalid={!!err} onChange={(e) => setAmount(e.target.value)} />
          </label>
        </div>
        <div style={{ marginTop: 10 }}>
          <SendButton method="topUp" className="btn primary block" disabled={!!lock || !!err} onClick={() => sendCommand('topUp', params)}>Isi ulang</SendButton>
        </div>
      </div>
      <p className="note">{hw?.rfid === false
        ? 'RFID belum terpasang; saldo baru terpakai setelah kartu pelanggan bisa ditempel.'
        : 'Isi ulang diotorisasi lewat akun dashboard. Saldo dipotong saat kartu pelanggan ditempel di alat.'}</p>
    </section>
  );
}

export function AlarmLog() {
  const alarms = useStore((s) => s.alarms);
  return (
    <section className="card" aria-label="Riwayat alarm">
      <h2>Riwayat alarm</h2>
      <div className="table-wrap scroll">
        <table>
          <thead><tr><th>Waktu</th><th>Kode</th><th>Pesan</th><th>Status</th></tr></thead>
          <tbody>
            {alarms.length === 0 && <tr><td colSpan={4} style={{ color: 'var(--muted)' }}>Belum ada alarm.</td></tr>}
            {alarms.slice(0, 30).map((a, i) => (
              <tr key={`${a.ts}-${a.code}-${i}`}>
                <td className="num">{clock(a.ts, true)}</td><td><code>{a.code}</code></td><td>{a.message}</td>
                <td><span className={`badge ${a.active ? 'bad' : 'neutral'}`}>{a.active ? 'Aktif' : 'Selesai'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function CmdLogPanel() {
  const cmds = useStore((s) => s.cmds);
  return (
    <section className="card" aria-label="Jejak perintah">
      <h2>Jejak perintah</h2>
      <p className="hint">Perintah yang diproses perangkat (cmd_log).</p>
      <div className="table-wrap scroll">
        <table>
          <thead><tr><th>Waktu</th><th>Perintah</th><th>Hasil</th><th>Alasan</th></tr></thead>
          <tbody>
            {cmds.length === 0 && <tr><td colSpan={4} style={{ color: 'var(--muted)' }}>Belum ada perintah.</td></tr>}
            {cmds.slice(0, 30).map((c) => (
              <tr key={c.cmd_id}>
                <td className="num">{clock(c.ts, true)}</td><td><code>{c.method}</code></td>
                <td><span className={`badge ${c.ok ? 'ok' : 'bad'}`}>{c.ok ? 'Diterima' : 'Ditolak'}</span></td>
                <td>{c.reason || '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          <div><div className="title">{t.title}</div>{t.text && <div className="text">{t.text}</div>}</div>
          <button onClick={() => dismissToast(t.id)} aria-label="Tutup">×</button>
        </div>
      ))}
    </div>
  );
}
