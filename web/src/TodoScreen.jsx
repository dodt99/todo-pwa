import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from './api.js';
import { useTaskStore } from './store.js';
import { fold, formatDate } from './format.js';
import { TaskItem } from './TaskItem.jsx';
import { TaskForm } from './TaskForm.jsx';
import { Settings } from './Settings.jsx';
import { PushToggle } from './PushToggle.jsx';

const UNDO_MS = 6000;

export function TodoScreen({ user, onLogout, onSignedOut }) {
  const [error, setError] = useState('');
  const store = useTaskStore({ onUnauthorized: onSignedOut, onError: setError });
  const { tasks, loading, offline, queued } = store;

  const [tab, setTab] = useState('open');
  const [editing, setEditing] = useState(null); // null | {} (new) | task
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quick, setQuick] = useState('');
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState(null);
  const [sortBy, setSortBy] = useState(() => localStorage.getItem('todo.sort') || 'due');
  const [busy, setBusy] = useState(() => new Set()); // task ids with a request in flight
  const [now, setNow] = useState(Date.now());
  const [toast, setToast] = useState(null); // { text, undo }
  const [completions, setCompletions] = useState(null);
  const toastTimer = useRef();

  // Re-render every minute so "quá hạn" / "sắp đến hạn" stay current while the app is open.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => localStorage.setItem('todo.sort', sortBy), [sortBy]);

  // Recent recurring completions for the "Đã xong" tab.
  useEffect(() => {
    if (tab !== 'done') return;
    api('/completions')
      .then((r) => setCompletions(r.completions))
      .catch(() => setCompletions(null));
  }, [tab, tasks]);

  const showToast = (text, undo) => {
    clearTimeout(toastTimer.current);
    setToast({ text, undo });
    toastTimer.current = setTimeout(() => setToast(null), UNDO_MS);
  };

  // Blocks double taps: a second toggle on a recurring task would skip a whole period.
  const withBusy = async (id, fn) => {
    if (busy.has(id)) return;
    setBusy((s) => new Set(s).add(id));
    try {
      await fn();
    } catch {
      // the store already reported it
    } finally {
      setBusy((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  };

  const toggle = (t) =>
    withBusy(t.id, async () => {
      const recurring = !t.done && !!t.repeatUnit && t.dueAt != null;
      const elsewhere = `Việc này đã được ${t.done ? 'mở lại' : 'đánh xong'} trên máy khác`;
      const r = await store.toggle(t);
      if (r.unchanged) return showToast(elsewhere);
      const text = t.done ? 'Đã chuyển về Đang làm' : recurring ? 'Đã xong lần này, chuyển sang kỳ sau' : 'Đã xong';
      showToast(text, async () => {
        const u = await store.undoToggle(t, recurring, r.opId);
        if (u.unchanged) showToast(elsewhere);
      });
    });

  const remove = (t) =>
    withBusy(t.id, async () => {
      await store.remove(t);
      showToast(`Đã xoá "${t.title}"`, () => store.restore(t));
    });

  const save = async (data) => {
    try {
      if (editing.id) await store.update(editing, data);
      else {
        await store.create(data);
        setQuick('');
      }
      setEditing(null);
    } catch {
      // error shown by the store; keep the form open
    }
  };

  const quickAdd = async (e) => {
    e.preventDefault();
    const title = quick.trim();
    if (!title) return;
    // Clear right away so typing the next task is not wiped when this request returns.
    setQuick('');
    try {
      await store.create({ title, tags: tagFilter ? [tagFilter] : [] });
    } catch {
      setQuick((cur) => cur || title); // put it back unless something new was typed
    }
  };

  const allTags = useMemo(() => {
    const seen = new Map();
    for (const t of tasks) for (const tag of t.tags || []) seen.set(tag.toLowerCase(), seen.get(tag.toLowerCase()) || tag);
    return [...seen.values()].sort((a, b) => a.localeCompare(b, 'vi'));
  }, [tasks]);

  const q = fold(search.trim());
  const matches = (t) =>
    (!tagFilter || (t.tags || []).some((x) => x.toLowerCase() === tagFilter.toLowerCase())) &&
    (!q || fold(`${t.title} ${t.notes} ${(t.tags || []).join(' ')}`).includes(q));

  const byDue = (a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity);
  const shown = tasks
    .filter((t) => (tab === 'done' ? t.done : !t.done) && matches(t))
    .sort((a, b) => {
      if (tab === 'done') return (b.doneAt ?? 0) - (a.doneAt ?? 0);
      if (sortBy === 'priority') return (b.priority || 0) - (a.priority || 0) || byDue(a, b);
      return byDue(a, b) || (b.priority || 0) - (a.priority || 0);
    });
  const recentRecurring = (completions || []).filter((c) => !q || fold(c.title).includes(q));

  const openCount = tasks.filter((t) => !t.done).length;
  const overdueCount = tasks.filter((t) => !t.done && t.dueAt != null && t.dueAt < now).length;

  return (
    <div class="app">
      <header>
        <div>
          <h1>Việc cần làm</h1>
          <p class="muted small">
            {user.username} · {openCount} việc
            {overdueCount > 0 && <span class="overdue"> · {overdueCount} quá hạn</span>}
          </p>
        </div>
        <div class="row">
          <PushToggle userId={user.id} onError={setError} />
          <button class="ghost icon" onClick={() => setSettingsOpen(true)} aria-label="Tài khoản" title="Tài khoản">
            ⚙︎
          </button>
        </div>
      </header>

      {(offline || queued > 0) && (
        <p class="banner info">
          {offline ? 'Đang offline. ' : ''}
          {queued > 0 ? `${queued} thay đổi chờ đồng bộ.` : 'Thay đổi sẽ đồng bộ khi có mạng.'}
        </p>
      )}

      <form class="quick" onSubmit={quickAdd}>
        <input placeholder="Thêm việc nhanh…" value={quick} onInput={(e) => setQuick(e.target.value)} />
        <button class="primary" type="submit" disabled={!quick.trim()}>
          Thêm
        </button>
        <button
          class="ghost"
          type="button"
          onClick={() => setEditing({ title: quick, tags: tagFilter ? [tagFilter] : [] })}
          title="Thêm chi tiết"
        >
          ⋯
        </button>
      </form>

      <div class="toolbar">
        <input
          type="search"
          class="search"
          placeholder="🔍 Tìm kiếm…"
          value={search}
          onInput={(e) => setSearch(e.target.value)}
        />
        {tab === 'open' && (
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sắp xếp">
            <option value="due">Theo hạn</option>
            <option value="priority">Theo ưu tiên</option>
          </select>
        )}
      </div>

      {allTags.length > 0 && (
        <div class="tagbar">
          <button class={`tag ${!tagFilter ? 'active' : ''}`} onClick={() => setTagFilter(null)}>
            Tất cả
          </button>
          {allTags.map((tag) => (
            <button
              class={`tag ${tagFilter === tag ? 'active' : ''}`}
              onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
            >
              #{tag}
            </button>
          ))}
        </div>
      )}

      <nav class="tabs">
        <button class={tab === 'open' ? 'active' : ''} onClick={() => setTab('open')}>
          Đang làm
        </button>
        <button class={tab === 'done' ? 'active' : ''} onClick={() => setTab('done')}>
          Đã xong
        </button>
      </nav>

      {error && (
        <p class="error banner" onClick={() => setError('')}>
          {error}
        </p>
      )}

      {loading ? (
        <p class="center muted">Đang tải…</p>
      ) : shown.length === 0 && !(tab === 'done' && recentRecurring.length) ? (
        <p class="center muted">
          {q || tagFilter ? 'Không có việc nào khớp' : tab === 'open' ? 'Không có việc nào 🎉' : 'Chưa hoàn thành việc nào'}
        </p>
      ) : (
        shown.length > 0 && (
          <ul class="list">
            {shown.map((t) => (
              <TaskItem
                key={t.id}
                task={t}
                now={now}
                busy={busy.has(t.id)}
                onToggle={toggle}
                onEdit={setEditing}
                onDelete={remove}
                onTag={setTagFilter}
              />
            ))}
          </ul>
        )
      )}

      {tab === 'done' && recentRecurring.length > 0 && (
        <>
          <h3 class="section">Việc định kỳ đã làm gần đây</h3>
          <ul class="list">
            {recentRecurring.map((c) => (
              <li class="task done compact">
                <span class="check static">✓</span>
                <div class="body">
                  <div class="title">{c.title}</div>
                  <div class="meta">
                    <span class="chip">Xong {formatDate(c.completedAt)}</span>
                    <span class="chip">Kỳ {formatDate(c.dueAt)}</span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <button class="fab" onClick={() => setEditing({ tags: tagFilter ? [tagFilter] : [] })} aria-label="Thêm việc">
        +
      </button>

      {toast && !editing && !settingsOpen && (
        <div class="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              onClick={() => {
                const undo = toast.undo;
                setToast(null);
                undo().catch(() => {});
              }}
            >
              Hoàn tác
            </button>
          )}
        </div>
      )}

      {editing && <TaskForm task={editing} allTags={allTags} onSave={save} onClose={() => setEditing(null)} />}
      {settingsOpen && (
        <Settings
          user={user}
          queued={queued}
          onClose={() => setSettingsOpen(false)}
          onLogout={onLogout}
          onSignedOut={onSignedOut}
        />
      )}
    </div>
  );
}
