import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from './api.js';
import { useTaskStore } from './store.js';
import { fold, formatDate, groupTasks, isOverdue, lateAfter } from './format.js';
import { wait } from './motion.js';
import { Back, Close, Search, Sort, Spinner, Tick } from './icons.jsx';
import { MotionList } from './MotionList.jsx';
import { Composer } from './Composer.jsx';
import { TaskItem } from './TaskItem.jsx';
import { TaskForm } from './TaskForm.jsx';
import { Settings } from './Settings.jsx';
import { Reveal } from './ui.jsx';

const UNDO_MS = 6000;
const TOAST_OUT_MS = 250; // as long as .toast.leaving in style.css
const TICK_MS = 600; // a ticked task stays put this long, so the tick is seen before the row moves

/** Every tag on these tasks once, whatever its capitals, in alphabetical order. */
function tagsOf(tasks) {
  const seen = new Map();
  for (const t of tasks) for (const tag of t.tags || []) seen.set(tag.toLowerCase(), seen.get(tag.toLowerCase()) || tag);
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'vi'));
}

/** 'open' is the main list. 'done' is opened from the account menu, with its own history entry so "back" leaves it. */
const viewInHistory = () => (history.state?.view === 'done' ? 'done' : 'open');

export function TodoScreen({ user, onLogout, onSignedOut }) {
  const [error, setError] = useState('');
  const store = useTaskStore({ onUnauthorized: onSignedOut, onError: setError });
  const { tasks, loading, offline, queued } = store;

  const [view, setView] = useState(viewInHistory);
  const [editing, setEditing] = useState(null); // null | {} (new) | task
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [tagFilter, setTagFilter] = useState(null);
  const [sortBy, setSortBy] = useState(() => localStorage.getItem('todo.sort') || 'due');
  const [busy, setBusy] = useState(() => new Set()); // task ids with a request in flight
  const [ticked, setTicked] = useState(() => new Map()); // id -> the task as it was when its box was tapped
  const [removed, setRemoved] = useState(() => new Set()); // ids hidden while their delete is in flight
  const [now, setNow] = useState(Date.now());
  const [scrolled, setScrolled] = useState(false);
  const [toast, setToast] = useState(null); // { text, undo, leaving }
  const [completions, setCompletions] = useState(null);
  const toastTimer = useRef();
  const searchBox = useRef();
  const clearComposer = useRef();
  const openScroll = useRef(0); // where the main list was when the done list was opened

  // Re-render every minute so "quá hạn" / "sắp đến hạn" stay current while the app is open.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => localStorage.setItem('todo.sort', sortBy), [sortBy]);

  // The large title gives way to a small one in the bar once it scrolls out.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 32);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const switchView = (next) => {
    setTagFilter(null); // each list has its own tags
    setView(next);
  };
  useEffect(() => {
    const onPop = () => switchView(viewInHistory());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useLayoutEffect(() => window.scrollTo(0, view === 'done' ? 0 : openScroll.current), [view]);

  const showDone = () => {
    openScroll.current = window.scrollY;
    history.pushState({ view: 'done' }, '');
    switchView('done');
  };

  // Recent recurring completions, listed under the done tasks.
  useEffect(() => {
    if (view !== 'done') return;
    api('/completions')
      .then((r) => setCompletions(r.completions))
      .catch(() => setCompletions(null));
  }, [view, tasks]);

  const hideToast = () => {
    clearTimeout(toastTimer.current);
    setToast((t) => t && { ...t, undo: null, leaving: true });
    toastTimer.current = setTimeout(() => setToast(null), TOAST_OUT_MS);
  };
  const showToast = (text, undo) => {
    clearTimeout(toastTimer.current);
    setToast({ text, undo });
    toastTimer.current = setTimeout(hideToast, UNDO_MS);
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

  const doneElsewhere = 'Việc này đã được đánh xong trên máy khác';
  const toggle = (t) =>
    withBusy(t.id, async () => {
      const recurring = !t.done && !!t.repeatUnit && t.dueAt != null;
      const elsewhere = t.done ? 'Việc này đã được mở lại trên máy khác' : doneElsewhere;
      setTicked((m) => new Map(m).set(t.id, t));
      const [r] = await Promise.all([store.toggle(t), wait(TICK_MS)]).finally(() =>
        setTicked((m) => {
          const next = new Map(m);
          next.delete(t.id);
          return next;
        }),
      );
      if (r.unchanged) return showToast(elsewhere);
      const text = t.done ? 'Đã chuyển về Todos' : recurring ? 'Đã xong lần này, chuyển sang kỳ sau' : 'Đã xong';
      showToast(text, async () => {
        const u = await store.undoToggle(t, recurring, r.opId);
        if (u.unchanged) showToast(elsewhere);
      });
    });

  /** Ends a repeating task: it goes to the finished ones instead of on to its next period. */
  const finish = (t) =>
    withBusy(t.id, async () => {
      const r = await store.finish(t);
      if (r.unchanged) return showToast(doneElsewhere);
      showToast('Đã xong hẳn, không lặp nữa', async () => {
        const u = await store.undoToggle(t, false, r.opId);
        if (u.unchanged) showToast('Việc này đã được mở lại trên máy khác');
      });
    });

  const remove = (t) =>
    withBusy(t.id, async () => {
      setRemoved((s) => new Set(s).add(t.id));
      await store.remove(t).finally(() =>
        setRemoved((s) => {
          const next = new Set(s);
          next.delete(t.id);
          return next;
        }),
      );
      showToast(`Đã xoá "${t.title}"`, () => store.restore(t));
    });

  /** Opens the form on a task, or on a new one when it has no id. */
  const edit = (task) => {
    setError('');
    setEditing(task);
  };
  const save = async (data) => {
    setError('');
    try {
      if (editing.id) await store.update(editing, data);
      else {
        await store.create(data);
        clearComposer.current();
      }
      return true;
    } catch {
      return false; // the store reported why; the form stays open and shows it
    }
  };

  const quickAdd = async (title) => {
    try {
      await store.create({ title, tags: activeTag ? [activeTag] : [] });
      return true;
    } catch {
      return false;
    }
  };

  // The same object on every render (rows compare their props), always calling the latest functions.
  const latest = useRef();
  latest.current = { toggle, edit, remove };
  const actions = useMemo(
    () => ({
      toggle: (t) => latest.current.toggle(t),
      edit: (t) => latest.current.edit(t),
      remove: (t) => latest.current.remove(t),
    }),
    [],
  );

  const allTags = useMemo(() => tagsOf(tasks), [tasks]);

  const inView = tasks
    .map((t) => ticked.get(t.id) ?? t)
    .filter((t) => !removed.has(t.id) && t.done === (view === 'done'));
  const viewTags = tagsOf(inView);
  // Null again when the last task here with this tag is gone, or there would be no way to clear the filter.
  const activeTag = viewTags.find((t) => t.toLowerCase() === tagFilter?.toLowerCase()) ?? null;
  const q = fold(search.trim());
  const matches = (t) =>
    (!activeTag || (t.tags || []).some((x) => x.toLowerCase() === activeTag.toLowerCase())) &&
    (!q || fold(`${t.title} ${t.notes} ${(t.tags || []).join(' ')}`).includes(q));

  const byDue = (a, b) => (lateAfter(a) ?? Infinity) - (lateAfter(b) ?? Infinity);
  const shown = inView
    .filter(matches)
    .sort((a, b) => {
      if (view === 'done') return (b.doneAt ?? 0) - (a.doneAt ?? 0);
      if (sortBy === 'priority') return (b.priority || 0) - (a.priority || 0) || byDue(a, b);
      return byDue(a, b) || (b.priority || 0) - (a.priority || 0);
    });
  const recentRecurring = (completions || []).filter((c) => !q || fold(c.title).includes(q));

  const doneCount = tasks.filter((t) => t.done).length;
  const openCount = tasks.length - doneCount;
  const overdueCount = tasks.filter((t) => isOverdue(t, now)).length;

  const groups = view === 'open' ? groupTasks(shown, sortBy, now) : [{ key: 'done', tasks: shown }];
  const plain = groups.length === 1 && (groups[0].key === 'none' || groups[0].key === 'done'); // needs no heading

  const toggleSearch = () => {
    if (searchOpen) {
      setSearch('');
      searchBox.current.blur();
    } else {
      // Focus within the tap itself: iOS does not bring up the keyboard for a later focus().
      searchBox.current.closest('.reveal').inert = false;
      searchBox.current.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    setSearchOpen(!searchOpen);
  };

  const heading = view === 'done' ? 'Việc đã xong' : 'Todos';

  return (
    <div class="app">
      <header class={`nav ${scrolled ? 'scrolled' : ''}`}>
        {view === 'done' && (
          <button class="icon-btn back" onClick={() => history.back()} aria-label="Quay lại" title="Quay lại">
            <Back size={24} />
          </button>
        )}
        <span class="nav-title" aria-hidden="true">
          {heading}
        </span>
        {view === 'open' && (
          <label class="icon-btn" title="Sắp xếp">
            <Sort />
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sắp xếp">
              <option value="due">Theo hạn</option>
              <option value="priority">Theo ưu tiên</option>
            </select>
          </label>
        )}
        <button
          class={`icon-btn ${searchOpen ? 'on' : ''}`}
          onClick={toggleSearch}
          aria-expanded={searchOpen}
          aria-label="Tìm kiếm"
          title="Tìm kiếm"
        >
          <Search />
        </button>
        {view === 'open' && (
          <button class="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="Tài khoản" title="Tài khoản">
            <span class="avatar">{user.username[0]}</span>
          </button>
        )}
      </header>

      <div class={`hero ${view === 'done' ? 'below' : ''}`}>
        <h1>{heading}</h1>
        <p>
          {view === 'done' ? doneCount : openCount} việc
          {view === 'open' && overdueCount > 0 && (
            <>
              , <span class="late">{overdueCount} quá hạn</span>
            </>
          )}
        </p>
        {(offline || queued > 0) && (
          <p class="sync" role="status">
            {offline ? 'Đang offline. ' : ''}
            {queued > 0 ? `${queued} thay đổi chờ đồng bộ.` : 'Thay đổi sẽ đồng bộ khi có mạng.'}
          </p>
        )}
      </div>

      <Reveal open={searchOpen}>
        <label class="search">
          <Search size={18} />
          <input
            ref={searchBox}
            type="search"
            placeholder="Tìm kiếm"
            aria-label="Tìm kiếm"
            value={search}
            onInput={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && toggleSearch()}
            enterkeyhint="search"
          />
        </label>
      </Reveal>

      {viewTags.length > 0 && (
        <div class="tagbar">
          <button class={`tag ${!activeTag ? 'active' : ''}`} aria-pressed={!activeTag} onClick={() => setTagFilter(null)}>
            Tất cả
          </button>
          {viewTags.map((tag) => (
            <button
              class={`tag ${activeTag === tag ? 'active' : ''}`}
              aria-pressed={activeTag === tag}
              onClick={() => setTagFilter(activeTag === tag ? null : tag)}
            >
              #{tag}
            </button>
          ))}
        </div>
      )}

      <main key={view}>
        {loading ? (
          <div class="empty">
            <Spinner />
          </div>
        ) : (
          <MotionList>
            {shown.length === 0 && !(view === 'done' && recentRecurring.length) && (
              <p class="empty" key="empty">
                {q || activeTag ? 'Không có việc nào khớp' : view === 'open' ? 'Không còn việc nào' : 'Chưa hoàn thành việc nào'}
              </p>
            )}
            {shown.length > 0 &&
              groups.map((g) => (
                <section key={g.key}>
                  {!plain && (
                    <h2 class={g.key === 'late' ? 'late' : ''} data-flip={`h-${g.key}`}>
                      {g.title}
                    </h2>
                  )}
                  <ul class="list">
                    {g.tasks.map((t) => (
                      <TaskItem
                        key={t.id}
                        task={t}
                        checked={ticked.has(t.id) ? !t.done : t.done}
                        timeOnly={g.timeOnly}
                        now={now}
                        busy={busy.has(t.id)}
                        actions={actions}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            {view === 'done' && recentRecurring.length > 0 && (
              <section key="recurring">
                <h2 data-flip="h-recurring">Việc định kỳ đã làm gần đây</h2>
                <ul class="list">
                  {recentRecurring.map((c) => (
                    <li class="row done">
                      <div class="row-content">
                        <span class="check" aria-hidden="true">
                          <Tick />
                        </span>
                        <div class="row-body">
                          <div class="title">{c.title}</div>
                          <div class="meta">
                            <span>Xong {formatDate(c.completedAt)}</span>
                            <span>Kỳ {formatDate(c.dueAt, c.allDay)}</span>
                          </div>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </MotionList>
        )}
      </main>

      <Composer
        hidden={view === 'done'}
        onAdd={quickAdd}
        onDetails={(title) => edit({ title, tags: activeTag ? [activeTag] : [] })}
        clearRef={clearComposer}
      />

      {error && !editing && (
        <button class="alert" role="alert" onClick={() => setError('')} title="Đóng">
          <span>{error}</span>
          <Close size={16} />
        </button>
      )}

      {toast && !editing && !settingsOpen && (
        <div class={`toast ${toast.leaving ? 'leaving' : ''}`} role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              onClick={() => {
                const undo = toast.undo;
                hideToast();
                undo().catch(() => {});
              }}
            >
              Hoàn tác
            </button>
          )}
        </div>
      )}

      {editing && (
        <TaskForm
          key={editing.id ?? 'new'}
          task={editing}
          userId={user.id}
          allTags={allTags}
          saveError={error}
          onSave={save}
          onFinish={finish}
          onDelete={remove}
          onClose={() => setEditing(null)}
        />
      )}
      {settingsOpen && (
        <Settings
          user={user}
          queued={queued}
          doneCount={doneCount}
          onShowDone={showDone}
          onClose={() => setSettingsOpen(false)}
          onLogout={onLogout}
          onSignedOut={onSignedOut}
        />
      )}
    </div>
  );
}
