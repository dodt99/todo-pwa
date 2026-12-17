import { useEffect, useState } from 'preact/hooks';
import { api, getToken, setToken } from './api.js';
import { pushSupported, currentSubscription, enablePush, disablePush } from './push.js';

const UNIT_LABEL = { day: 'ngày', week: 'tuần', month: 'tháng' };
const REMIND_OPTIONS = [
  ['', 'Không nhắc'],
  ['5', '5 phút trước'],
  ['15', '15 phút trước'],
  ['60', '1 giờ trước'],
  ['180', '3 giờ trước'],
  ['1440', '1 ngày trước'],
];

const tzOffset = () => -new Date().getTimezoneOffset();

function toInputValue(ms) {
  if (ms == null) return '';
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}

function formatDue(ms) {
  const d = new Date(ms);
  const now = new Date();
  const time = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOfDay(d) - startOfDay(now)) / 864e5);
  if (days === 0) return `Hôm nay ${time}`;
  if (days === 1) return `Ngày mai ${time}`;
  if (days === -1) return `Hôm qua ${time}`;
  const opts = { weekday: 'short', day: '2-digit', month: '2-digit' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return `${d.toLocaleDateString('vi-VN', opts)} ${time}`;
}

export function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(!!getToken());

  useEffect(() => {
    if (!getToken()) return;
    api('/me')
      .then((r) => {
        setUser(r.user);
        // Reminders are written in the user's timezone; follow the device if it moved.
        if (r.user.tzOffset !== tzOffset()) api('/me', { method: 'PUT', body: { tzOffset: tzOffset() } }).catch(() => {});
      })
      .catch((e) => e.status === 401 && setToken(null))
      .finally(() => setChecking(false));
  }, []);

  const logout = async () => {
    await disablePush().catch(() => {});
    await api('/logout', { method: 'POST' }).catch(() => {});
    setToken(null);
    setUser(null);
  };

  if (checking) return <div class="center muted">Đang tải…</div>;
  if (!user) return <AuthScreen onAuth={setUser} />;
  return <TodoScreen user={user} onLogout={logout} />;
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
        <button type="button" class="link" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
          {mode === 'login' ? 'Chưa có tài khoản? Đăng ký' : 'Đã có tài khoản? Đăng nhập'}
        </button>
      </form>
    </div>
  );
}

function TodoScreen({ user, onLogout }) {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('open');
  const [editing, setEditing] = useState(null); // null | {} (new) | task
  const [error, setError] = useState('');
  const [quick, setQuick] = useState('');
  const [pending, setPending] = useState(() => new Set()); // task ids with a request in flight
  const [now, setNow] = useState(Date.now());

  // Re-render every minute so "quá hạn" / "sắp đến hạn" stay current while the app is open.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const load = () =>
    api('/tasks')
      .then((r) => setTasks(r.tasks))
      .catch((e) => (e.status === 401 ? onLogout() : setError(e.message)))
      .finally(() => setLoading(false));

  useEffect(() => {
    load();
    const onFocus = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, []);

  const run = async (fn) => {
    setError('');
    try {
      await fn();
    } catch (e) {
      if (e.status === 401) return onLogout();
      setError(e.message);
    }
  };

  const upsert = (t) => setTasks((list) => [...list.filter((x) => x.id !== t.id), t]);

  // Blocks double taps: a second toggle on a recurring task would skip a whole period.
  const withPending = async (id, fn) => {
    if (pending.has(id)) return;
    setPending((s) => new Set(s).add(id));
    try {
      await run(fn);
    } finally {
      setPending((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  };

  const toggle = (t) =>
    withPending(t.id, async () => {
      const r = await api(`/tasks/${t.id}/toggle`, { method: 'POST' });
      upsert(r.task);
    });

  const remove = (t) =>
    confirm(`Xoá "${t.title}"?`) &&
    withPending(t.id, async () => {
      await api(`/tasks/${t.id}`, { method: 'DELETE' });
      setTasks((list) => list.filter((x) => x.id !== t.id));
    });

  const save = (data) =>
    run(async () => {
      const r = editing.id
        ? await api(`/tasks/${editing.id}`, { method: 'PUT', body: data })
        : await api('/tasks', { method: 'POST', body: data });
      upsert(r.task);
      if (!editing.id) setQuick('');
      setEditing(null);
    });

  const quickAdd = (e) => {
    e.preventDefault();
    const title = quick.trim();
    if (!title) return;
    run(async () => {
      const r = await api('/tasks', { method: 'POST', body: { title } });
      upsert(r.task);
      setQuick('');
    });
  };

  const sorted = [...tasks].sort((a, b) => {
    if (tab === 'done') return (b.doneAt ?? 0) - (a.doneAt ?? 0);
    return (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || b.id - a.id;
  });
  const shown = sorted.filter((t) => (tab === 'done' ? t.done : !t.done));
  const openCount = tasks.filter((t) => !t.done).length;
  const overdueCount = tasks.filter((t) => !t.done && t.dueAt != null && t.dueAt < now).length;

  return (
    <div class="app">
      <header>
        <div>
          <h1>Việc cần làm</h1>
          <p class="muted small">
            {user.username} · {openCount} việc{overdueCount > 0 && <span class="overdue"> · {overdueCount} quá hạn</span>}
          </p>
        </div>
        <div class="row">
          <PushToggle onError={setError} />
          <button class="ghost small" onClick={onLogout}>Đăng xuất</button>
        </div>
      </header>

      <form class="quick" onSubmit={quickAdd}>
        <input placeholder="Thêm việc nhanh…" value={quick} onInput={(e) => setQuick(e.target.value)} />
        <button class="primary" type="submit" disabled={!quick.trim()}>Thêm</button>
        <button class="ghost" type="button" onClick={() => setEditing({ title: quick })} title="Thêm chi tiết">⋯</button>
      </form>

      <nav class="tabs">
        <button class={tab === 'open' ? 'active' : ''} onClick={() => setTab('open')}>Đang làm</button>
        <button class={tab === 'done' ? 'active' : ''} onClick={() => setTab('done')}>Đã xong</button>
      </nav>

      {error && <p class="error banner" onClick={() => setError('')}>{error}</p>}

      {loading ? (
        <p class="center muted">Đang tải…</p>
      ) : shown.length === 0 ? (
        <p class="center muted">{tab === 'open' ? 'Không có việc nào 🎉' : 'Chưa hoàn thành việc nào'}</p>
      ) : (
        <ul class="list">
          {shown.map((t) => (
            <TaskItem
              key={t.id}
              task={t}
              now={now}
              busy={pending.has(t.id)}
              onToggle={toggle}
              onEdit={setEditing}
              onDelete={remove}
            />
          ))}
        </ul>
      )}

      <button class="fab" onClick={() => setEditing({})} aria-label="Thêm việc">+</button>

      {editing && <TaskForm task={editing} onSave={save} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TaskItem({ task: t, now, busy, onToggle, onEdit, onDelete }) {
  const overdue = !t.done && t.dueAt != null && t.dueAt < now;
  const soon = !t.done && !overdue && t.dueAt != null && t.dueAt - now < 24 * 3600e3;
  const recurring = !!t.repeatUnit;
  return (
    <li class={`task ${t.done ? 'done' : ''} ${busy ? 'busy' : ''}`}>
      <button
        class={`check ${recurring ? 'recurring' : ''}`}
        onClick={() => onToggle(t)}
        disabled={busy}
        aria-label={t.done ? 'Bỏ đánh dấu xong' : 'Đánh dấu xong'}
        title={recurring && !t.done ? 'Xong lần này, chuyển sang kỳ sau' : ''}
      >
        {t.done ? '✓' : ''}
      </button>
      <div
        class="body"
        role="button"
        tabIndex={0}
        onClick={() => onEdit(t)}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onEdit(t))}
      >
        <div class="title">{t.title}</div>
        {t.notes && <div class="notes">{t.notes}</div>}
        <div class="meta">
          {t.dueAt != null && (
            <span class={`chip ${overdue ? 'red' : soon ? 'amber' : ''}`}>
              {overdue ? 'Quá hạn · ' : ''}
              {formatDue(t.dueAt)}
            </span>
          )}
          {recurring && (
            <span class="chip blue">
              🔁 {t.repeatEvery > 1 ? `Mỗi ${t.repeatEvery} ${UNIT_LABEL[t.repeatUnit]}` : `Hằng ${UNIT_LABEL[t.repeatUnit]}`}
            </span>
          )}
          {t.remindBefore != null && !t.done && <span class="chip">🔔</span>}
        </div>
      </div>
      <button class="ghost del" onClick={() => onDelete(t)} disabled={busy} aria-label="Xoá">🗑</button>
    </li>
  );
}

function TaskForm({ task, onSave, onClose }) {
  const [title, setTitle] = useState(task.title || '');
  const [notes, setNotes] = useState(task.notes || '');
  const [due, setDue] = useState(toInputValue(task.dueAt));
  const [repeatUnit, setRepeatUnit] = useState(task.repeatUnit || '');
  const [repeatEvery, setRepeatEvery] = useState(task.repeatEvery || 1);
  const [remind, setRemind] = useState(task.remindBefore != null ? String(task.remindBefore) : task.id ? '' : '60');
  const [error, setError] = useState('');

  const submit = (e) => {
    e.preventDefault();
    if (repeatUnit && !due) return setError('Việc định kỳ cần có hạn (lần đầu tiên)');
    onSave({
      title,
      notes,
      dueAt: due ? new Date(due).getTime() : null,
      repeatUnit: repeatUnit || null,
      repeatEvery: Number(repeatEvery) || 1,
      remindBefore: due && remind !== '' ? Number(remind) : null,
    });
  };

  return (
    <div class="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form class="sheet" onSubmit={submit}>
        <h2>{task.id ? 'Sửa việc' : 'Việc mới'}</h2>
        <label>
          Tiêu đề
          <input value={title} onInput={(e) => setTitle(e.target.value)} required maxLength={200} autofocus />
        </label>
        <label>
          Ghi chú
          <textarea rows={3} value={notes} onInput={(e) => setNotes(e.target.value)} />
        </label>
        <label>
          Hạn
          <div class="row">
            <input type="datetime-local" value={due} onInput={(e) => setDue(e.target.value)} />
            {due && <button type="button" class="ghost" onClick={() => setDue('')}>✕</button>}
          </div>
        </label>
        <div class="grid2">
          <label>
            Lặp lại
            <select value={repeatUnit} onChange={(e) => setRepeatUnit(e.target.value)}>
              <option value="">Không lặp</option>
              <option value="day">Theo ngày</option>
              <option value="week">Theo tuần</option>
              <option value="month">Theo tháng</option>
            </select>
          </label>
          {repeatUnit && (
            <label>
              Mỗi
              <div class="row">
                <input type="number" min={1} max={365} value={repeatEvery} onInput={(e) => setRepeatEvery(e.target.value)} />
                <span class="muted">{UNIT_LABEL[repeatUnit]}</span>
              </div>
            </label>
          )}
        </div>
        <label>
          Nhắc trước hạn
          <select value={remind} onChange={(e) => setRemind(e.target.value)} disabled={!due}>
            {REMIND_OPTIONS.map(([v, l]) => (
              <option value={v}>{l}</option>
            ))}
          </select>
        </label>
        {error && <p class="error">{error}</p>}
        <div class="row end">
          <button type="button" class="ghost" onClick={onClose}>Huỷ</button>
          <button class="primary">Lưu</button>
        </div>
      </form>
    </div>
  );
}

function PushToggle({ onError }) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const supported = pushSupported();

  useEffect(() => {
    if (supported) currentSubscription().then((s) => setOn(!!s && Notification.permission === 'granted'));
  }, []);

  const click = async () => {
    setBusy(true);
    try {
      if (on) {
        await disablePush();
        setOn(false);
      } else {
        await enablePush();
        setOn(true);
        await api('/push/test', { method: 'POST' }).catch(() => {});
      }
    } catch (e) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      class={`ghost bell ${on ? 'on' : ''}`}
      onClick={supported ? click : () => onError('Trình duyệt không hỗ trợ thông báo đẩy. Trên iPhone, hãy "Thêm vào MH chính" rồi mở từ đó.')}
      disabled={busy}
      title={on ? 'Tắt thông báo' : 'Bật thông báo'}
    >
      {on ? '🔔' : '🔕'}
    </button>
  );
}
