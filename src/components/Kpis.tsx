import type { ReactNode } from 'react';
import { LIMITS, levelPctFromCm } from '../contract';
import { num } from '../lib/format';
import { levelBadge, phBadge, tdsBadge, type Badge } from '../lib/status';
import { useConn, useStore } from '../state/store';

const pct = (v: number, min: number, max: number) => `${Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100))}%`;

function Kpi({ label, badge, stale, children, foot }: { label: string; badge?: Badge | null; stale: boolean; children: ReactNode; foot: ReactNode }) {
  return (
    <section className={`card kpi${stale ? ' stale' : ''}`} aria-label={label}>
      <div className="kpi-top">
        <span>{label}</span>
        {stale ? <span className="badge neutral">Kedaluwarsa</span> : badge && <span className={`badge ${badge.tone}`}>{badge.text}</span>}
      </div>
      {children}
      <div className="kpi-foot">{foot}</div>
    </section>
  );
}

export function Kpis() {
  const t = useStore((s) => s.latest);
  const txs = useStore((s) => s.txs);
  const attrs = useStore((s) => s.attrs);
  const onCm = attrs.pump_on_cm ?? LIMITS.level.onCm;
  const offCm = attrs.pump_off_cm ?? LIMITS.level.offCm;
  const monitorOnly = !attrs.quality_interlock;
  const calib = attrs.quality_calibrated ? '' : ', belum dikalibrasi';
  const conn = useConn();
  const stale = conn !== 'ok';
  const has = (v: unknown): v is number => typeof v === 'number';

  const lastTxVol = txs.find((x) => x.result !== 'DITOLAK')?.volume_l;
  const tdsMax = 400;
  const phMin = 5.5, phMax = 9.5;
  const noFlow = t.flow_lpm === 0 && t.valve_cmd === 'CLOSED';

  return (
    <div className="kpis">
      <Kpi label="Level tangki olahan" stale={stale} badge={has(t.level_cm) ? levelBadge(t.level_cm) : null}
        foot={<>Pompa nyala ≥ {num(onCm, 1)} cm, mati ≤ {num(offCm, 1)} cm. Jarak sensor ke air: makin kecil makin penuh</>}>
        <div className="kpi-value num">{num(t.level_cm, 1)}<small>cm</small> <span className="kpi-sub">{num(t.level_pct)}%</span></div>
        <div className="bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={t.level_pct} aria-label="Level tangki (persen)">
          <div className="bar-fill" style={{ width: pct(t.level_pct ?? 0, 0, 100) }} />
          <div className="bar-mark" style={{ left: pct(levelPctFromCm(onCm), 0, 100) }} title={`Batas nyala ${onCm} cm`} />
          <div className="bar-mark" style={{ left: pct(levelPctFromCm(offCm), 0, 100) }} title={`Batas mati ${offCm} cm`} />
        </div>
      </Kpi>

      <Kpi label="TDS" stale={stale} badge={!has(t.tds_mgl) ? null : monitorOnly ? { tone: 'neutral', text: 'Monitoring' } : tdsBadge(t.tds_mgl)}
        foot={monitorOnly ? <>Monitoring{calib}. Tidak menahan distribusi</> : <>Buka ≤ {LIMITS.tds.open}, tutup ≥ {LIMITS.tds.close}</>}>
        <div className="kpi-value num">{num(t.tds_mgl)}<small>mg/L</small></div>
        <div className="bar" role="meter" aria-valuemin={0} aria-valuemax={tdsMax} aria-valuenow={t.tds_mgl} aria-label="TDS">
          <div className="bar-fill" style={{ width: pct(t.tds_mgl ?? 0, 0, tdsMax), background: has(t.tds_mgl) && t.tds_mgl >= LIMITS.tds.close ? 'var(--red)' : undefined }} />
          <div className="bar-mark" style={{ left: pct(LIMITS.tds.close, 0, tdsMax) }} title={`Batas tutup ${LIMITS.tds.close} mg/L`} />
        </div>
      </Kpi>

      <Kpi label="pH" stale={stale} badge={!has(t.ph) ? null : monitorOnly ? { tone: 'neutral', text: 'Monitoring' } : phBadge(t.ph)}
        foot={monitorOnly ? <>Monitoring{calib}. V_po {num(t.ph_v, 2)} V</> : <>Rentang buka {num(LIMITS.ph.openMin, 1)} sampai {num(LIMITS.ph.openMax, 1)}</>}>
        <div className="kpi-value num">{num(t.ph, 1)}</div>
        <div className="bar" role="meter" aria-valuemin={phMin} aria-valuemax={phMax} aria-valuenow={t.ph} aria-label="pH">
          <div className="bar-zone" style={{ left: pct(LIMITS.ph.openMin, phMin, phMax), right: `calc(100% - ${pct(LIMITS.ph.openMax, phMin, phMax)})` }} />
          {has(t.ph) && <div className="bar-dot" style={{ left: pct(t.ph, phMin, phMax) }} />}
        </div>
      </Kpi>

      <Kpi label="Debit distribusi" stale={stale}
        badge={noFlow ? { tone: 'neutral', text: 'Tidak ada aliran' } : t.valve_cmd === 'OPEN' ? { tone: 'ok', text: 'Mengalir' } : null}
        foot={t.valve_cmd === 'OPEN' ? <>Terisi {num(t.volume_tx_l, 2)} L pada transaksi ini</> : <>Volume transaksi terakhir {lastTxVol != null ? `${num(lastTxVol, 2)} L` : '–'}</>}>
        <div className="kpi-value num">{num(t.flow_lpm, 1)}<small>L/menit</small></div>
      </Kpi>

      <Kpi label="Status distribusi" stale={stale} foot={t.dist_reason || ' '}>
        <div className={`dist-value ${t.dist_status ?? ''}`}>
          {t.dist_status === 'SIAP' ? 'Siap' : t.dist_status === 'DITAHAN' ? 'Ditahan' : t.dist_status === 'BERJALAN' ? 'Berjalan' : '–'}
        </div>
      </Kpi>
    </div>
  );
}
