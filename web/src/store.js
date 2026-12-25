// Task state with an offline queue. Changes made without a connection are applied locally,
// saved in localStorage and sent in order once the server is reachable again.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from './api.js';
import { nextDue } from '../../shared/recurrence.js';
import { tzOffset } from './format.js';

const TASKS_KEY = 'todo.tasks';
const QUEUE_KEY = 'todo.queue';

const load = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const readQueue = () => load(QUEUE_KEY, []);

export const pendingChanges = () => readQueue().length;
export function clearLocalData() {
  localStorage.removeItem(TASKS_KEY);
  localStorage.removeItem(QUEUE_KEY);
}

const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

function send(op) {
  const id = op.taskId;
  switch (op.type) {
    case 'create':
      return api('/tasks', { method: 'POST', body: op.body });
    case 'update':
      return api(`/tasks/${id}`, { method: 'PUT', body: op.body });
    case 'toggle':
      return api(`/tasks/${id}/toggle`, { method: 'POST', body: op.body });
    case 'delete':
      return api(`/tasks/${id}`, { method: 'DELETE' });
    case 'restore':
      return api(`/tasks/${id}/restore`, { method: 'POST' });
    case 'undoComplete':
      return api(`/tasks/${id}/undo-complete`, { method: 'POST', body: op.body });
    default:
      throw new Error(`unknown op ${op.type}`);
  }
}

const ruleOf = (t) => ({
  unit: t.repeatUnit,
  every: t.repeatEvery,
  anchorDay: t.anchorDay,
  days: t.repeatDays,
  allDay: t.allDay,
});

export function useTaskStore({ onUnauthorized, onError }) {
  const [tasks, setTasksState] = useState(() => load(TASKS_KEY, []));
  const [queued, setQueued] = useState(() => readQueue().length);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(() => load(TASKS_KEY, []).length === 0);
  const tasksRef = useRef(tasks);
  const flushing = useRef(false);
  // Temporary id -> server id, for undo snapshots taken before an offline create was synced.
  const idMap = useRef(new Map());
  // Toggles that changed nothing because another device had done the same (or moved the task).
  // Undoing one of these would undo the other device's work.
  const noops = useRef(new Set());
  const markNoop = (op) => {
    noops.current.add(op.id);
    if (readQueue().some((o) => o.undoes === op.id)) setQueue(readQueue().filter((o) => o.undoes !== op.id));
  };
  const real = (t) => (idMap.current.has(t.id) ? { ...t, id: idMap.current.get(t.id) } : t);

  const setTasks = (fn) => {
    const next = typeof fn === 'function' ? fn(tasksRef.current) : fn;
    tasksRef.current = next;
    save(TASKS_KEY, next);
    setTasksState(next);
  };
  const setQueue = (q) => {
    save(QUEUE_KEY, q);
    setQueued(q.length);
  };

  const upsert = (task, replaceId = task.id) =>
    setTasks((list) =>
      list.some((t) => t.id === replaceId)
        ? list.map((t) => (t.id === replaceId ? task : t))
        : [...list, task],
    );

  /** Puts a server response into local state. */
  const applyResult = (op, res) => {
    if (op.type === 'delete') {
      setTasks((list) => list.filter((t) => t.id !== op.taskId));
    } else if (op.type === 'create') {
      // Later queued ops still point at the temporary id.
      idMap.current.set(op.tempId, res.task.id);
      setQueue(readQueue().map((o) => (o.taskId === op.tempId ? { ...o, taskId: res.task.id } : o)));
      upsert(res.task, op.tempId);
    } else if (res?.task) {
      upsert(res.task);
    }
  };

  /** What to do with a failed request: 'stop' (retry later) or 'drop' (give up on this op). */
  const classify = (e) => {
    if (e.status === 0) {
      setOffline(true);
      return 'stop';
    }
    if (e.status === 401) {
      onUnauthorized();
      return 'stop';
    }
    if (e.status >= 500 || e.status === 429) return 'stop';
    return 'drop';
  };

  const refresh = async () => {
    if (readQueue().length) {
      await flush();
      if (readQueue().length) return setLoading(false);
    }
    try {
      const r = await api('/tasks');
      setTasks(r.tasks);
      setOffline(false);
    } catch (e) {
      if (e.status === 0) setOffline(true);
      else if (e.status === 401) onUnauthorized();
      else onError(e.message);
    } finally {
      setLoading(false);
    }
  };

  async function flush() {
    if (flushing.current) return;
    flushing.current = true;
    let settled = 0;
    try {
      for (;;) {
        const op = readQueue()[0];
        if (!op) break;
        try {
          const res = await send(op);
          setOffline(false);
          applyResult(op, res);
          if (res.unchanged) markNoop(op);
          setQueue(readQueue().filter((o) => o.id !== op.id));
          settled++;
        } catch (e) {
          if (classify(e) === 'stop') break;
          if (e.status !== 404) onError(`Không đồng bộ được: ${e.message}`);
          markNoop(op);
          setQueue(readQueue().filter((o) => o.id !== op.id));
          settled++; // the local change was wrong, so it has to be replaced by the server's state too
        }
      }
    } finally {
      flushing.current = false;
    }
    // Pull fresh state (streaks, server-computed dates) once everything is through.
    if (settled && !readQueue().length) refresh();
  }

  /**
   * Sends an op now, or queues it with an optimistic local change when offline
   * (or when earlier changes are still waiting, to keep the order).
   */
  const perform = async (op, optimistic) => {
    op.id = uid();
    const enqueue = () => {
      // The server works out the next period from when it was ticked, not from when it syncs.
      if (op.type === 'toggle') op.body.at = Date.now();
      setQueue([...readQueue(), op]);
      setTasks(optimistic);
      return { queued: true, opId: op.id };
    };
    if (readQueue().length || navigator.onLine === false) {
      const r = enqueue();
      if (navigator.onLine !== false) flush();
      return r;
    }
    try {
      const res = await send(op);
      setOffline(false);
      applyResult(op, res);
      return { ...res, opId: op.id };
    } catch (e) {
      if (e.status === 0) {
        setOffline(true);
        return enqueue();
      }
      if (e.status === 401) onUnauthorized();
      else onError(e.message);
      if (e.status === 409) refresh(); // this device was showing old data
      throw e;
    }
  };

  useEffect(() => {
    refresh();
    const online = () => refresh();
    const visible = () => document.visibilityState === 'visible' && refresh();
    // The service worker reports changes made from notification buttons.
    const fromWorker = (e) => e.data?.type === 'tasks-changed' && refresh();
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', visible);
    navigator.serviceWorker?.addEventListener('message', fromWorker);
    const retry = setInterval(() => readQueue().length && flush(), 30_000);
    return () => {
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', visible);
      navigator.serviceWorker?.removeEventListener('message', fromWorker);
      clearInterval(retry);
    };
  }, []);

  const pending = (t) => ({ ...t, _pending: true });

  return {
    tasks,
    loading,
    offline,
    queued,
    refresh,

    create(body) {
      const tempId = `tmp-${uid()}`;
      const full = { ...body, clientId: uid() };
      return perform({ type: 'create', taskId: tempId, tempId, body: full }, (list) => [
        ...list,
        pending({ id: tempId, done: false, doneAt: null, streak: 0, tags: [], priority: 0, repeatEvery: 1, ...full }),
      ]);
    },

    update(task, body) {
      task = real(task);
      return perform({ type: 'update', taskId: task.id, body }, (list) =>
        list.map((t) => (t.id === task.id ? pending({ ...t, ...body }) : t)),
      );
    },

    toggle(task) {
      task = real(task);
      const now = Date.now();
      return perform({ type: 'toggle', taskId: task.id, body: { done: !task.done, dueAt: task.dueAt } }, (list) =>
        list.map((t) => {
          if (t.id !== task.id) return t;
          if (t.done) return pending({ ...t, done: false, doneAt: null });
          if (t.repeatUnit && t.dueAt != null)
            return pending({ ...t, dueAt: nextDue(t.dueAt, ruleOf(t), now, tzOffset()), doneAt: now });
          return pending({ ...t, done: true, doneAt: now });
        }),
      );
    },

    /** Ends a repeating task for good. Undone like the tick of a one-off task. */
    finish(task) {
      task = real(task);
      const body = { done: true, finish: true, dueAt: task.dueAt };
      return perform({ type: 'toggle', taskId: task.id, body }, (list) =>
        list.map((t) => (t.id === task.id ? pending({ ...t, done: true, doneAt: Date.now() }) : t)),
      );
    },

    remove(task) {
      task = real(task);
      return perform({ type: 'delete', taskId: task.id }, (list) => list.filter((t) => t.id !== task.id));
    },

    /** Undo helpers put the saved snapshot back locally and send the inverse request. */
    restore(snapshot) {
      snapshot = real(snapshot);
      return perform({ type: 'restore', taskId: snapshot.id }, (list) => [
        ...list.filter((t) => t.id !== snapshot.id),
        pending(snapshot),
      ]);
    },

    async undoToggle(snapshot, wasRecurringCompletion, opId) {
      if (noops.current.has(opId)) return { unchanged: true };
      snapshot = real(snapshot);
      const { done, dueAt, repeatUnit } = snapshot;
      // A repeating task is only ever done when it was finished for good, so that is what to go back
      // to; without `finish` the server would tick off one more period instead.
      const op = wasRecurringCompletion
        ? { type: 'undoComplete', body: { dueAt } }
        : { type: 'toggle', body: { done, dueAt, finish: done && !!repeatUnit } };
      return perform({ ...op, taskId: snapshot.id, undoes: opId }, (list) => list.map((t) => (t.id === snapshot.id ? pending(snapshot) : t)));
    },
  };
}
