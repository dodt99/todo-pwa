import { useState } from 'preact/hooks';
import { api } from './api.js';
import { disablePush, syncPush } from './push.js';
import { PushToggle } from './PushToggle.jsx';

function offsetLabel(min) {
  const sign = min >= 0 ? '+' : '-';
  const a = Math.abs(min);
  return `UTC${sign}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, '0')}` : ''}`;
}

export function Settings({ user, queued, onClose, onLogout, onSignedOut }) {
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmNext, setConfirmNext] = useState('');
  const [deletePw, setDeletePw] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (fn) => {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      await fn();
    } catch (e) {
      if (e.status === 401) onSignedOut();
      else setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const unsyncedWarning = queued > 0 ? `\n\nCòn ${queued} thay đổi chưa đồng bộ trên máy này sẽ bị mất.` : '';

  const changePassword = (e) => {
    e.preventDefault();
    if (next !== confirmNext) return setError('Mật khẩu nhập lại không khớp');
    run(async () => {
      await api('/me/password', { method: 'PUT', body: { current, next } });
      syncPush(user.id).catch(() => {}); // the server dropped every device's subscription, this one's too
      setCurrent('');
      setNext('');
      setConfirmNext('');
      setMsg('Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất và tắt thông báo.');
    });
  };

  const logoutAll = () => {
    if (!confirm(`Đăng xuất khỏi mọi thiết bị, kể cả máy này? Thông báo trên các máy đó cũng sẽ tắt.${unsyncedWarning}`)) return;
    run(async () => {
      await api('/logout-all', { method: 'POST' });
      await disablePush().catch(() => {});
      onSignedOut();
    });
  };

  const deleteAccount = (e) => {
    e.preventDefault();
    if (!confirm(`Xoá vĩnh viễn tài khoản "${user.username}" và toàn bộ công việc? Không thể khôi phục.`)) return;
    run(async () => {
      await api('/me', { method: 'DELETE', body: { password: deletePw } });
      await disablePush().catch(() => {});
      onSignedOut();
    });
  };

  const logout = () => {
    if (queued > 0 && !confirm(`Đăng xuất?${unsyncedWarning}`)) return;
    onLogout();
  };

  return (
    <div class="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet">
        <div class="row between">
          <h2>Tài khoản</h2>
          <button class="ghost" onClick={onClose} aria-label="Đóng">
            ✕
          </button>
        </div>
        <p class="muted">
          Đăng nhập: <strong>{user.username}</strong> · múi giờ {offsetLabel(user.tzOffset ?? 420)}
        </p>

        {msg && <p class="banner ok">{msg}</p>}
        {error && <p class="error">{error}</p>}

        <section>
          <h3>Thông báo</h3>
          <PushToggle withLabel userId={user.id} onError={setError} />
        </section>

        <section>
          <h3>Đổi mật khẩu</h3>
          <form onSubmit={changePassword}>
            <input type="text" autocomplete="username" value={user.username} hidden readOnly />
            <label>
              Mật khẩu hiện tại
              <input
                type="password"
                autocomplete="current-password"
                value={current}
                onInput={(e) => setCurrent(e.target.value)}
                required
              />
            </label>
            <div class="grid2">
              <label>
                Mật khẩu mới
                <input
                  type="password"
                  autocomplete="new-password"
                  minLength={6}
                  value={next}
                  onInput={(e) => setNext(e.target.value)}
                  required
                />
              </label>
              <label>
                Nhập lại
                <input
                  type="password"
                  autocomplete="new-password"
                  minLength={6}
                  value={confirmNext}
                  onInput={(e) => setConfirmNext(e.target.value)}
                  required
                />
              </label>
            </div>
            <button class="primary" disabled={busy}>
              Đổi mật khẩu
            </button>
          </form>
        </section>

        <section>
          <h3>Phiên đăng nhập</h3>
          <div class="row wrap">
            <button class="secondary" onClick={logout} disabled={busy}>
              Đăng xuất
            </button>
            <button class="secondary" onClick={logoutAll} disabled={busy}>
              Đăng xuất mọi thiết bị
            </button>
          </div>
        </section>

        <section class="danger">
          <h3>Xoá tài khoản</h3>
          <form onSubmit={deleteAccount}>
            <label>
              Nhập mật khẩu để xác nhận
              <input
                type="password"
                autocomplete="current-password"
                value={deletePw}
                onInput={(e) => setDeletePw(e.target.value)}
                required
              />
            </label>
            <button class="danger-btn" disabled={busy}>
              Xoá tài khoản và mọi dữ liệu
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
