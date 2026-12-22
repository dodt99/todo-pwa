import { useRef, useState } from 'preact/hooks';
import { api } from './api.js';
import { disablePush, syncPush } from './push.js';
import { Chevron } from './icons.jsx';
import { Sheet } from './Sheet.jsx';
import { Group, Reveal, SwitchCell } from './ui.jsx';
import { usePush } from './usePush.js';

function offsetLabel(min) {
  const sign = min >= 0 ? '+' : '-';
  const a = Math.abs(min);
  return `UTC${sign}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, '0')}` : ''}`;
}

function PasswordCell({ label, value, onChange, isNew }) {
  return (
    <label class="cell">
      <span class="cell-label">{label}</span>
      <input
        type="password"
        placeholder={isNew ? 'Ít nhất 6 ký tự' : 'Bắt buộc'}
        autocomplete={isNew ? 'new-password' : 'current-password'}
        minLength={isNew ? 6 : undefined}
        value={value}
        onInput={(e) => onChange(e.target.value)}
        required
      />
    </label>
  );
}

/** A row that unfolds the form under it. */
function Disclosure({ label, danger, children }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" class={`cell tap ${danger ? 'danger' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class="cell-label">{label}</span>
        <Chevron size={16} />
      </button>
      <Reveal open={open}>{children}</Reveal>
    </>
  );
}

export function Settings({ user, queued, doneCount, onShowDone, onClose, onLogout, onSignedOut }) {
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmNext, setConfirmNext] = useState('');
  const [deletePw, setDeletePw] = useState('');
  const [busy, setBusy] = useState(false);
  const push = usePush(user.id, setError);
  const close = useRef();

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
    <Sheet
      title="Tài khoản"
      onClose={onClose}
      closeRef={close}
      right={(close) => (
        <button type="button" class="text-btn strong" onClick={close}>
          Xong
        </button>
      )}
    >
      <div class="profile">
        <span class="avatar large" aria-hidden="true">
          {user.username[0]}
        </span>
        <strong>{user.username}</strong>
        <span>Múi giờ {offsetLabel(user.tzOffset ?? 420)}</span>
      </div>

      {msg && (
        <p class="success" role="status">
          {msg}
        </p>
      )}
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}

      <Group>
        <button
          type="button"
          class="cell tap"
          onClick={() => {
            onShowDone();
            close.current();
          }}
        >
          <span class="cell-label">Việc đã xong</span>
          {doneCount > 0 && <span class="cell-value">{doneCount}</span>}
          <Chevron size={16} />
        </button>
      </Group>

      <Group note="Nhắc việc sắp đến hạn, ngay cả khi không mở app.">
        <SwitchCell
          label="Thông báo trên máy này"
          checked={!!push.on}
          disabled={push.busy}
          onChange={() => {
            setError('');
            push.toggle();
          }}
        />
      </Group>

      <Group>
        <Disclosure label="Đổi mật khẩu">
          <form onSubmit={changePassword}>
            <input type="text" autocomplete="username" value={user.username} hidden readOnly />
            <PasswordCell label="Hiện tại" value={current} onChange={setCurrent} />
            <PasswordCell label="Mới" value={next} onChange={setNext} isNew />
            <PasswordCell label="Nhập lại" value={confirmNext} onChange={setConfirmNext} isNew />
            <button class="cell tap action" disabled={busy}>
              Lưu mật khẩu mới
            </button>
          </form>
        </Disclosure>
      </Group>

      <Group>
        <button type="button" class="cell tap" onClick={logout} disabled={busy}>
          Đăng xuất
        </button>
        <button type="button" class="cell tap" onClick={logoutAll} disabled={busy}>
          Đăng xuất mọi thiết bị
        </button>
      </Group>

      <Group>
        <Disclosure label="Xoá tài khoản" danger>
          <form onSubmit={deleteAccount}>
            <PasswordCell label="Mật khẩu" value={deletePw} onChange={setDeletePw} />
            <button class="cell tap danger" disabled={busy}>
              Xoá tài khoản và mọi dữ liệu
            </button>
          </form>
        </Disclosure>
      </Group>
    </Sheet>
  );
}
