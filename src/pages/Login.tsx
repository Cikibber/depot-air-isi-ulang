import { useState, type FormEvent } from 'react';
import { login } from '../data/thingsboard';

export function Login({ onDone }: { onDone: () => void }) {
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await login(user, pass); onDone(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className="app">
      <section className="card login">
        <h2>Masuk operator</h2>
        <p className="hint">Akun operator ThingsBoard. Token login hanya disimpan di tab ini.</p>
        <form onSubmit={submit}>
          <label><span className="sub-label">Email</span>
            <input className="input" type="email" autoComplete="username" required value={user} onChange={(e) => setUser(e.target.value)} />
          </label>
          <label><span className="sub-label">Password</span>
            <input className="input" type="password" autoComplete="current-password" required value={pass} onChange={(e) => setPass(e.target.value)} />
          </label>
          {err && <div className="inline-err" role="alert">{err}</div>}
          <button className="btn primary" disabled={busy} aria-busy={busy}>{busy && <span className="spinner" aria-hidden />}Masuk</button>
        </form>
      </section>
    </div>
  );
}
