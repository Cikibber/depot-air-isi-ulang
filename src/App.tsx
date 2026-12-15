import { useEffect, useState } from 'react';
import { MockSource } from './data/mock';
import { auth, ThingsBoardSource } from './data/thingsboard';
import { connect, disconnect, ENV } from './state/store';
import { Header } from './components/Header';
import { DebugPanel } from './components/DebugPanel';
import { Toasts } from './components/Panels';
import { Dashboard } from './pages/Dashboard';
import { Login } from './pages/Login';

export function App() {
  const [loggedIn, setLoggedIn] = useState(ENV.mode === 'mock' || !!auth.get());
  const [mock, setMock] = useState<MockSource | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!loggedIn) return;
    let src: MockSource | ThingsBoardSource;
    try {
      src = ENV.mode === 'mock'
        ? new MockSource(ENV.telemetryIntervalS)
        : new ThingsBoardSource(import.meta.env.VITE_TB_DEVICE_ID ?? '', () => { auth.set(null); setLoggedIn(false); });
    } catch (e) { setError((e as Error).message); return; }
    if (src instanceof MockSource) setMock(src);
    connect(src).then(() => setReady(true)).catch((e) => setError(String(e?.message ?? e)));
    return () => { disconnect(); setReady(false); };
  }, [loggedIn]);

  if (error) return <div className="app"><section className="card login"><h2>Gagal memulai</h2><p className="inline-err">{error}</p></section></div>;
  if (!loggedIn) return <Login onDone={() => setLoggedIn(true)} />;
  if (!ready) return <div className="app"><p className="hint">Memuat data…</p></div>;
  return (
    <div className="app">
      <Header />
      <Dashboard />
      <Toasts />
      {mock && <DebugPanel mock={mock} />}
    </div>
  );
}
