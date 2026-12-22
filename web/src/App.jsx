import { useEffect, useState } from 'preact/hooks';
import { api, getToken, setToken } from './api.js';
import { disablePush, syncPush } from './push.js';
import { clearLocalData } from './store.js';
import { tzOffset } from './format.js';
import { TodoScreen } from './TodoScreen.jsx';

const USER_KEY = 'todo.user';

export function App() {
  const [user, setUser] = useState(() => (getToken() ? JSON.parse(localStorage.getItem(USER_KEY) || 'null') : null));
  const [checking, setChecking] = useState(!!getToken() && !user);

  const signIn = (u) => {
    localStorage.setItem(USER_KEY, JSON.stringify(u));
    setUser(u);
    syncPush(u.id).catch(() => {}); // retried the next time the app opens
  };

  /**
   * Local sign-out: drops the token and this device's cached data. Notifications stay as they are,
   * so an expired session does not silently end reminders; syncPush sorts them out at sign-in.
   */
  const signOutLocal = () => {
    setToken(null);
    localStorage.removeItem(USER_KEY);
    clearLocalData();
    setUser(null);
  };

  useEffect(() => {
    if (!getToken()) return;
    api('/me')
      .then((r) => {
        signIn(r.user);
        // Reminders are written in the user's timezone; follow the device if it moved.
        if (r.user.tzOffset !== tzOffset()) api('/me', { method: 'PUT', body: { tzOffset: tzOffset() } }).catch(() => {});
      })
      .catch((e) => e.status === 401 && signOutLocal()) // offline: keep the cached user
      .finally(() => setChecking(false));
  }, []);

  const logout = async () => {
    await disablePush().catch(() => {});
    await api('/logout', { method: 'POST' }).catch(() => {});
    signOutLocal();
  };

  if (checking) return <div class="center muted">Đang tải…</div>;
  if (!user) return <AuthScreen onAuth={signIn} />;
  return <TodoScreen user={user} onLogout={logout} onSignedOut={signOutLocal} />;
}

function AuthScreen({ onAuth }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api(mode === 'login' ? '/login' : '/register', {
        method: 'POST',
        body: { username, password, tzOffset: tzOffset() },
      });
      setToken(r.token);
      clearLocalData();
      onAuth(r.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="auth">
      <form class="card" onSubmit={submit}>
        <div class="logo">✓</div>
        <h1>{mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}</h1>
        <label>
          Username
          <input value={username} onInput={(e) => setUsername(e.target.value)} autocomplete="username" required autofocus />
        </label>
        <label>
          Mật khẩu
          <input
            type="password"
            value={password}
            onInput={(e) => setPassword(e.target.value)}
            autocomplete={mode === 'login' ? 'current-password' : 'new-password'}
            minLength={6}
            required
          />
        </label>
        {error && <p class="error">{error}</p>}
        <button class="primary" disabled={busy}>
          {busy ? '…' : mode === 'login' ? 'Đăng nhập' : 'Đăng ký'}
        </button>
        <button
          type="button"
          class="link"
          onClick={() => {
            setMode(mode === 'login' ? 'register' : 'login');
            setError('');
          }}
        >
          {mode === 'login' ? 'Chưa có tài khoản? Đăng ký' : 'Đã có tài khoản? Đăng nhập'}
        </button>
      </form>
    </div>
  );
}
