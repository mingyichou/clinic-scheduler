import { useState } from 'preact/hooks';
import { auth, hasSupabase, login, startDemo } from '../lib/auth';
import { useStore } from '../lib/store';

export function LoginPage() {
  const a = useStore(auth);
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const msg = await login(u, p);
    setBusy(false);
    if (msg) setErr(msg);
  };

  return (
    <div class="login-wrap">
      <form class="login-card" onSubmit={submit}>
        <h1>助理排班</h1>
        <div class="muted small" style={{ marginBottom: 16 }}>
          澤豐中醫聯盟 · 澤豐／澤沛
        </div>
        <label class="field">
          <span>帳號</span>
          <input value={u} onInput={(e) => setU(e.currentTarget.value)} autocomplete="username" autoFocus required />
        </label>
        <label class="field">
          <span>密碼</span>
          <input type="password" value={p} onInput={(e) => setP(e.currentTarget.value)} autocomplete="current-password" required />
        </label>
        {(err || a.error) && <div class="banner banner-err small">{err ?? a.error}</div>}
        <button class="btn btn-primary" style={{ width: '100%', padding: 8 }} disabled={busy || !hasSupabase}>
          {busy ? '登入中…' : '登入'}
        </button>
        {!navigator.onLine && <div class="muted small" style={{ marginTop: 8 }}>目前離線：只有在這台裝置登入過的帳號可以離線使用。</div>}
        <div style={{ marginTop: 18, borderTop: '1px solid var(--line)', paddingTop: 12 }} class="small muted">
          <button type="button" class="btn btn-sm" onClick={() => void startDemo()}>
            離線預覽（不連線，資料只存在這台裝置）
          </button>
        </div>
      </form>
    </div>
  );
}
