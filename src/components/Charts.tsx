import { useMemo } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { LIMITS, type SeriesKey } from '../contract';
import { clock, num } from '../lib/format';
import { ENV, loadHistory, useNow, useStore, type Row } from '../state/store';

export const RANGES = [
  { min: 15, label: '15 mnt' }, { min: 40, label: '40 mnt' }, { min: 60, label: '1 jam' },
  { min: 360, label: '6 jam' }, { min: 1440, label: '24 jam' },
];

export const COLORS: Record<string, string> = {
  level_cm: 'var(--s-level)', level_pct: 'var(--s-level)', pump: 'var(--s-pwm)', tds_mgl: 'var(--s-tds)', ph: 'var(--s-ph)',
};
const NAMES: Record<string, string> = { level_cm: 'Jarak air', level_pct: 'Level', pump: 'Pompa', tds_mgl: 'TDS', ph: 'pH' };
const UNITS: Record<string, string> = { level_cm: ' cm', level_pct: '%', tds_mgl: ' mg/L', ph: '' };
type ChartKey = SeriesKey | 'pump';
const fmtValue = (key: string, v: number) =>
  key === 'pump' ? (v ? 'ON' : 'OFF') : `${num(v, key === 'ph' ? 2 : key === 'tds_mgl' ? 0 : 1)}${UNITS[key] ?? ''}`;

const MAX_POINTS = 600;
/** Kurangi titik untuk rentang panjang, dan sisipkan celah bila data hilang (garis putus, bukan interpolasi palsu). */
export function prepare(rows: Row[], from: number, gapMs: number): Row[] {
  const inRange = rows.filter((r) => r.ts >= from);
  const step = Math.max(1, Math.ceil(inRange.length / MAX_POINTS));
  const out: Row[] = [];
  for (let i = 0; i < inRange.length; i += step) {
    const r = inRange[Math.min(i, inRange.length - 1)];
    const prev = out.at(-1);
    if (prev && r.ts - prev.ts > gapMs * step) out.push({ ts: prev.ts + 1 });
    out.push(r);
  }
  const last = inRange.at(-1);
  if (last && out.at(-1) !== last) out.push(last);
  return out;
}

function Tip({ active, payload, label }: { active?: boolean; payload?: { dataKey: string; value: number }[]; label?: number }) {
  if (!active || !payload?.length || label == null) return null;
  return (
    <div className="chart-tip">
      <div className="t">{clock(label, true)}</div>
      {payload.filter((p) => p.value != null).map((p) => (
        <div className="r" key={p.dataKey}>
          <span className="swatch" style={{ borderColor: COLORS[p.dataKey] }} />
          {NAMES[p.dataKey]}<b>{fmtValue(p.dataKey, p.value)}</b>
        </div>
      ))}
    </div>
  );
}

const axisStyle = { fontSize: 11, fill: 'var(--muted)' };
function relTick(now: number, rangeMin: number) {
  return (ts: number) => {
    const m = Math.round((now - ts) / 60_000);
    if (m <= 0) return 'sekarang';
    return rangeMin > 60 ? (m >= 60 ? `${num(m / 60, m % 60 ? 1 : 0)} jam lalu` : `${m} mnt lalu`) : `${m} mnt lalu`;
  };
}

interface RefDef { y: number; label?: string; tone?: 'ref' | 'bad' | 'ok' }
interface ChartProps {
  data: Row[]; from: number; to: number; rangeMin: number; height: number;
  series: { key: ChartKey; dashed?: boolean; step?: boolean }[];
  yDomain: [number | 'auto', number | 'auto']; yTicks?: number[]; refs?: RefDef[];
  syncId?: string; reversed?: boolean; yFormat?: (v: number) => string;
}
export function TimeChart({ data, from, to, rangeMin, height, series, yDomain, yTicks, refs = [], syncId, reversed, yFormat }: ChartProps) {
  const tick = relTick(to, rangeMin);
  if (!data.length) return <div className="empty-chart" style={{ height }}>Belum ada data pada rentang ini</div>;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 6, right: 26, bottom: 0, left: -18 }} syncId={syncId}>
        <CartesianGrid stroke="var(--line)" vertical={false} />
        <XAxis dataKey="ts" type="number" scale="time" domain={[from, to]} ticks={[from, (from + to) / 2, to]}
          tickFormatter={tick} tick={axisStyle} tickLine={false} axisLine={{ stroke: 'var(--line-strong)' }} />
        <YAxis domain={yDomain} ticks={yTicks} tick={axisStyle} tickLine={false} axisLine={false} width={48} reversed={reversed}
          tickFormatter={yFormat ?? ((v: number) => num(v, Number.isInteger(v) ? 0 : 1))} allowDataOverflow />
        {refs.map((r) => (
          <ReferenceLine key={r.y} y={r.y} stroke={r.tone === 'bad' ? 'var(--red)' : r.tone === 'ok' ? 'var(--ok-fg)' : 'var(--s-ref)'}
            strokeDasharray="2 4" strokeWidth={1}
            label={r.label ? { value: r.label, position: 'insideBottomRight', fontSize: 10.5, fill: 'var(--muted)' } : undefined} />
        ))}
        <Tooltip content={<Tip />} cursor={{ stroke: 'var(--ink-2)', strokeWidth: 1 }} isAnimationActive={false} />
        {series.map((s) => (
          <Line key={s.key} dataKey={s.key} type={s.step ? 'stepAfter' : 'monotone'} stroke={COLORS[s.key]}
            strokeWidth={s.dashed ? 1.75 : 2} strokeDasharray={s.dashed ? '5 4' : undefined}
            dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} isAnimationActive={false} connectNulls={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function RangePicker() {
  const rangeMin = useStore((s) => s.rangeMin);
  return (
    <div className="range" role="group" aria-label="Rentang waktu grafik">
      {RANGES.map((r) => (
        <button key={r.min} aria-pressed={r.min === rangeMin} onClick={() => loadHistory(r.min)}>{r.label}</button>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { key: string; dashed?: boolean }[] }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.key}><span className={`swatch${i.dashed ? ' dashed' : ''}`} style={{ borderColor: COLORS[i.key] }} />{NAMES[i.key]}</span>
      ))}
    </div>
  );
}

export function ChartsCard() {
  const rows = useStore((s) => s.rows);
  const rangeMin = useStore((s) => s.rangeMin);
  const now = useNow(5000);
  const from = now - rangeMin * 60_000;
  const data = useMemo(() => prepare(rows, from, ENV.telemetryIntervalS * 3000), [rows, from]);
  const attrs = useStore((s) => s.attrs);
  const L = LIMITS.level;
  const onCm = attrs.pump_on_cm ?? L.onCm;
  const offCm = attrs.pump_off_cm ?? L.offCm;
  const common = { data, from, to: now, rangeMin, syncId: 'dash' };
  const monitor = attrs.quality_interlock ? '' : ' (monitoring, belum dikalibrasi)';

  return (
    <section className="card" aria-label="Grafik">
      <RangePicker />
      <div className="chart-block">
        <div className="chart-head">
          <div>
            <h2>Level dan status pompa</h2>
            <p className="hint">Jarak sensor ke permukaan air (cm). Sumbu dibalik: garis naik berarti air bertambah. {RANGES.find((r) => r.min === rangeMin)?.label} terakhir</p>
          </div>
          <Legend items={[{ key: 'level_cm' }]} />
        </div>
        <TimeChart {...common} height={210} yDomain={[0, L.emptyCm]} yTicks={[0, 5, 10, 15, 20]} reversed
          series={[{ key: 'level_cm' }]}
          refs={[
            { y: onCm, label: `Batas nyala ${num(onCm, 1)} cm` },
            { y: offCm, label: `Batas mati ${num(offCm, 1)} cm` },
            { y: L.emergencyCm, label: `Darurat penuh ${L.emergencyCm} cm`, tone: 'bad' },
            { y: L.minSellCm, label: `Min. jual ${L.minSellCm} cm`, tone: 'bad' },
          ]} />
      </div>
      <div className="chart-block">
        <h2>Status pompa</h2>
        <p className="hint">ON bila jarak ≥ batas nyala, OFF bila jarak ≤ batas mati. Jeda minimal {LIMITS.pump.minSwitchMs / 1000} s sebelum menyala lagi</p>
        <TimeChart {...common} height={90} yDomain={[0, 1]} yTicks={[0, 1]} yFormat={(v) => (v ? 'ON' : 'OFF')}
          series={[{ key: 'pump', step: true }]} />
      </div>
      <div className="chart-pair">
        <div>
          <h2>TDS (mg/L){monitor}</h2>
          <p className="hint">Garis hijau buka ≤ {LIMITS.tds.open}, garis merah tutup ≥ {LIMITS.tds.close}</p>
          <TimeChart {...common} height={130} yDomain={[0, 400]} yTicks={[0, 200, 400]} series={[{ key: 'tds_mgl' }]}
            refs={[{ y: LIMITS.tds.close, tone: 'bad' }, { y: LIMITS.tds.open, tone: 'ok' }]} />
        </div>
        <div>
          <h2>pH{monitor}</h2>
          <p className="hint">Hijau buka {num(LIMITS.ph.openMin, 1)}–{num(LIMITS.ph.openMax, 1)}, merah tutup &lt; {num(LIMITS.ph.closeMin, 1)} atau &gt; {num(LIMITS.ph.closeMax, 1)}</p>
          <TimeChart {...common} height={130} yDomain={[5.5, 9.5]} yTicks={[6, 7, 8, 9]} series={[{ key: 'ph' }]}
            refs={[{ y: LIMITS.ph.closeMax, tone: 'bad' }, { y: LIMITS.ph.openMax, tone: 'ok' }, { y: LIMITS.ph.openMin, tone: 'ok' }, { y: LIMITS.ph.closeMin, tone: 'bad' }]} />
        </div>
      </div>
    </section>
  );
}
