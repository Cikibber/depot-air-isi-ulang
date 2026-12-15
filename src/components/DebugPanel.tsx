import { useReducer } from 'react';
import type { MockSource } from '../data/mock';
import { SCENARIOS } from '../data/mock/sim';
import { useStore } from '../state/store';

/** Panel debug skenario, hanya dirender di mode mock. */
export function DebugPanel({ mock }: { mock: MockSource }) {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const hw = useStore((s) => s.attrs.hw);
  const isCurrent = hw && hw.rfid && !hw.stop_btn;
  const act = (f: () => void) => () => { f(); rerender(); };

  return (
    <details className="debug">
      <summary>Simulator{mock.speed > 1 ? ` · ${mock.speed}x` : ''}</summary>
      <div className="card">
        <h3>Skenario</h3>
        {SCENARIOS.map((s) => {
          const on = mock.scenarios.has(s.id);
          return (
            <div className="scen" key={s.id}>
              <span>{s.label}{on && <span className="badge bad" style={{ marginLeft: 6 }}>aktif</span>}</span>
              {on
                ? <button className="btn" onClick={act(() => mock.clear(s.id))}>Pulihkan</button>
                : <button className="btn" onClick={act(() => mock.trigger(s.id))}>Picu</button>}
            </div>
          );
        })}
        <h3>Operator & transaksi</h3>
        <div className="scen"><span>Tempel kartu operator (START)</span><button className="btn" onClick={act(() => mock.tapOperatorCard())}>Tempel</button></div>
        <div className="scen"><span>Tempel kartu pelanggan sekarang</span><button className="btn" onClick={act(() => mock.txNow())}>Mulai</button></div>
        <h3>Perangkat keras (atribut hw)</h3>
        <div className="scen">
          <span>{isCurrent ? 'Wiring saat ini' : 'Semua terpasang'}</span>
          <button className="btn" onClick={act(() => mock.setHw(isCurrent ? 'all' : 'current'))}>
            {isCurrent ? 'Pakai semua terpasang' : 'Pakai wiring saat ini'}
          </button>
        </div>
        <p className="note">Percepat waktu: tambahkan <code>?speed=10</code> di URL.</p>
      </div>
    </details>
  );
}
