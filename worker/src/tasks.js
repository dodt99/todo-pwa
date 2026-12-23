import { HttpError, json, readJson, userTz } from './http.js';
import { nextDue, localDay, dayNumber, streak } from '../../shared/recurrence.js';

const UNITS = new Set(['day', 'week', 'month']);
const HISTORY_WINDOW = 400 * 24 * 3600 * 1000;

export const ruleOf = (r) => ({
  unit: r.repeat_unit,
  every: r.repeat_every,
  anchorDay: r.anchor_day,
  days: r.repeat_days,
  allDay: !!r.all_day,
});

function parseTags(text) {
  try {
    const v = JSON.parse(text || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function rowToTask(r, streakCount = 0) {
  return {
    id: r.id,
    clientId: r.client_id,
    title: r.title,
    notes: r.notes,
    dueAt: r.due_at,
    allDay: !!r.all_day,
    done: !!r.done,
    doneAt: r.done_at,
    repeatUnit: r.repeat_unit,
    repeatEvery: r.repeat_every,
    repeatDays: r.repeat_days,
    anchorDay: r.anchor_day,
    remindBefore: r.remind_before,
    priority: r.priority,
    tags: parseTags(r.tags),
    snoozedUntil: r.snoozed_until,
    streak: streakCount,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function cleanTags(v) {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new HttpError(400, 'Nhãn không hợp lệ');
  const seen = new Set();
  const out = [];
  for (const raw of v) {
    const tag = String(raw).replace(/[,#]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      out.push(tag);
    }
  }
  return out.slice(0, 10);
}

/** Validates and normalises task fields from the client. */
function taskInput(b) {
  const title = String(b.title ?? '').trim();
  if (!title) throw new HttpError(400, 'Tiêu đề không được để trống');
  if (title.length > 200) throw new HttpError(400, 'Tiêu đề quá dài');
  const notes = String(b.notes ?? '').slice(0, 2000);
  const dueAt = b.dueAt == null || b.dueAt === '' ? null : Number(b.dueAt);
  if (dueAt !== null && !Number.isFinite(dueAt)) throw new HttpError(400, 'Hạn không hợp lệ');
  const allDay = dueAt !== null && !!b.allDay;
  const repeatUnit = b.repeatUnit || null;
  if (repeatUnit && !UNITS.has(repeatUnit)) throw new HttpError(400, 'Chu kỳ không hợp lệ');
  if (repeatUnit && dueAt === null) throw new HttpError(400, 'Việc định kỳ cần có hạn');
  const repeatEvery = Math.min(365, Math.max(1, parseInt(b.repeatEvery ?? 1, 10) || 1));
  const days = parseInt(b.repeatDays, 10) & 127;
  const repeatDays = repeatUnit === 'week' && days ? days : null;
  const remindBefore =
    b.remindBefore == null || b.remindBefore === '' ? null : Math.min(43200, Math.max(0, parseInt(b.remindBefore, 10) || 0));
  const priority = Math.min(2, Math.max(0, parseInt(b.priority ?? 0, 10) || 0));
  const tags = cleanTags(b.tags);
  return { title, notes, dueAt, allDay, repeatUnit, repeatEvery, repeatDays, remindBefore, priority, tags };
}

/** Day of month to keep for monthly tasks, in the user's timezone. */
const anchorFor = (t, tz) => (t.repeatUnit === 'month' && t.dueAt != null ? localDay(t.dueAt, tz) : null);

/**
 * [reminded_for, notified_for] for a task that just got this deadline. An all-day task notifies at a
 * fixed hour; when that has already gone by (e.g. added at noon for today) it must not ping right away.
 */
function skipPassed(dueAt, allDay, remindBefore, now) {
  if (!allDay) return [null, null];
  return [remindBefore != null && dueAt - remindBefore * 60000 <= now ? dueAt : null, dueAt <= now ? dueAt : null];
}

async function ownTask(db, userId, id, { deleted = false } = {}) {
  const row = await db
    .prepare(`SELECT * FROM tasks WHERE id = ? AND user_id = ? AND deleted_at IS ${deleted ? 'NOT NULL' : 'NULL'}`)
    .bind(id, userId)
    .first();
  if (!row) throw new HttpError(404, 'Không tìm thấy việc');
  return row;
}

async function completionDues(db, taskId, now) {
  const { results } = await db
    .prepare('SELECT due_at FROM completions WHERE task_id = ? AND completed_at > ? ORDER BY id DESC LIMIT 400')
    .bind(taskId, now - HISTORY_WINDOW)
    .all();
  return results.map((r) => r.due_at);
}

/** Task JSON with its current streak. */
async function present(db, row, tz, now = Date.now()) {
  if (!row.repeat_unit) return rowToTask(row);
  return rowToTask(row, streak(row.due_at, ruleOf(row), await completionDues(db, row.id, now), now, tz));
}

/**
 * What "xong" means now for someone who last saw this task due at `seenDue`:
 * 'open' = go ahead, 'done' = that work was already completed (e.g. on another device),
 * 'moved' = the recurring task got another deadline, so completing it would tick off a period
 * they were not looking at.
 */
export async function completionState(db, row, seenDue) {
  if (row.done) return 'done';
  if (!row.repeat_unit || row.due_at === seenDue) return 'open';
  const c = await db
    .prepare('SELECT 1 FROM completions WHERE task_id = ? AND due_at = ?')
    .bind(row.id, seenDue ?? null)
    .first();
  return c ? 'done' : 'moved';
}

/**
 * Marks a task complete. Recurring tasks record a completion and move to the next period;
 * others become done, and so do recurring ones with `finish`, which ends the repeating for good.
 * Shared by the app and the notification "Xong" button.
 */
export async function completeTask(db, row, tz, now = Date.now(), { finish = false } = {}) {
  if (row.repeat_unit && row.due_at != null && !finish) {
    const next = nextDue(row.due_at, ruleOf(row), now, tz);
    const [, updated] = await db.batch([
      db
        .prepare(
          'INSERT INTO completions (task_id, user_id, due_at, all_day, completed_at, prev_done_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .bind(row.id, row.user_id, row.due_at, row.all_day, now, row.done_at),
      db
        .prepare(
          `UPDATE tasks SET due_at = ?, done_at = ?, reminded_for = ?, notified_for = ?, snoozed_until = NULL,
             updated_at = ? WHERE id = ? RETURNING *`,
        )
        .bind(next, now, ...skipPassed(next, row.all_day, row.remind_before, now), now, row.id),
    ]);
    return updated.results[0];
  }
  return db
    .prepare('UPDATE tasks SET done = 1, done_at = ?, snoozed_until = NULL, updated_at = ? WHERE id = ? RETURNING *')
    .bind(now, now, row.id)
    .first();
}

/** Handles /api/tasks… and /api/completions; returns null when the path is not ours. */
export async function taskRoutes(request, env, user, path, method) {
  const db = env.DB;
  const tz = userTz(user, env);
  const now = Date.now();

  if (path === '/api/tasks' && method === 'GET') {
    const [{ results: rows }, { results: done }] = await db.batch([
      db
        .prepare(
          `SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL
           ORDER BY done, CASE WHEN due_at IS NULL THEN 1 ELSE 0 END, due_at, id DESC`,
        )
        .bind(user.id),
      db
        .prepare(
          `SELECT task_id, due_at FROM completions WHERE user_id = ? AND completed_at > ? ORDER BY task_id, id DESC`,
        )
        .bind(user.id, now - HISTORY_WINDOW),
    ]);
    const dues = new Map();
    for (const c of done) {
      if (!dues.has(c.task_id)) dues.set(c.task_id, []);
      dues.get(c.task_id).push(c.due_at);
    }
    return json({
      tasks: rows.map((r) =>
        rowToTask(r, r.repeat_unit ? streak(r.due_at, ruleOf(r), dues.get(r.id) || [], now, tz) : 0),
      ),
    });
  }

  if (path === '/api/tasks' && method === 'POST') {
    const b = await readJson(request);
    const t = taskInput(b);
    const clientId = b.clientId ? String(b.clientId).slice(0, 64) : null;
    if (clientId) {
      // Offline sync may resend a create whose response was lost.
      const existing = await db
        .prepare('SELECT * FROM tasks WHERE user_id = ? AND client_id = ?')
        .bind(user.id, clientId)
        .first();
      if (existing) return json({ task: await present(db, existing, tz, now) });
    }
    const row = await db
      .prepare(
        `INSERT INTO tasks (user_id, client_id, title, notes, due_at, all_day, repeat_unit, repeat_every, repeat_days,
           remind_before, priority, tags, anchor_day, reminded_for, notified_for, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .bind(
        user.id,
        clientId,
        t.title,
        t.notes,
        t.dueAt,
        Number(t.allDay),
        t.repeatUnit,
        t.repeatEvery,
        t.repeatDays,
        t.remindBefore,
        t.priority,
        JSON.stringify(t.tags),
        anchorFor(t, tz),
        ...skipPassed(t.dueAt, t.allDay, t.remindBefore, now),
        now,
        now,
      )
      .first();
    return json({ task: rowToTask(row) }, 201);
  }

  if (path === '/api/completions' && method === 'GET') {
    const { results } = await db
      .prepare(
        `SELECT c.id, c.task_id, c.due_at, c.all_day, c.completed_at, t.title FROM completions c
         JOIN tasks t ON t.id = c.task_id
         WHERE c.user_id = ? AND t.deleted_at IS NULL ORDER BY c.id DESC LIMIT 50`,
      )
      .bind(user.id)
      .all();
    return json({
      completions: results.map((c) => ({
        id: c.id,
        taskId: c.task_id,
        title: c.title,
        dueAt: c.due_at,
        allDay: !!c.all_day,
        completedAt: c.completed_at,
      })),
    });
  }

  const m = path.match(/^\/api\/tasks\/(\d+)(?:\/([a-z-]+))?$/);
  if (!m) return null;
  const id = Number(m[1]);
  const action = m[2] || '';

  if (action === 'restore' && method === 'POST') {
    await ownTask(db, user.id, id, { deleted: true });
    const row = await db
      .prepare('UPDATE tasks SET deleted_at = NULL, updated_at = ? WHERE id = ? RETURNING *')
      .bind(now, id)
      .first();
    return json({ task: await present(db, row, tz, now) });
  }

  const current = await ownTask(db, user.id, id);

  if (action === '' && method === 'GET') return json({ task: await present(db, current, tz, now) });

  if (action === 'toggle' && method === 'POST') {
    // `done` is the wanted result and `dueAt` the deadline the device was showing, so a device with
    // old data cannot undo or skip what another one did. `at` is when an offline change was made.
    // `finish` ends a recurring task whatever its current period, instead of moving it to the next.
    // Older clients send no body and just flip the task.
    const b = (await request.json().catch(() => null)) ?? {};
    const explicit = typeof b.done === 'boolean';
    const done = explicit ? b.done : !current.done;
    const at = Number.isFinite(b.at) ? Math.min(b.at, now) : now;
    const finish = done && b.finish === true;
    const seenDue = finish ? current.due_at : b.dueAt;
    const state = done && explicit ? await completionState(db, current, seenDue) : 'open';
    if (state === 'moved') throw new HttpError(409, 'Việc này đã đổi hạn trên máy khác');
    const unchanged = done ? state === 'done' : !current.done;
    let row = current;
    if (!unchanged) {
      row = done
        ? await completeTask(db, current, tz, at, { finish })
        : await db
            .prepare('UPDATE tasks SET done = 0, done_at = NULL, updated_at = ? WHERE id = ? RETURNING *')
            .bind(now, id)
            .first();
    }
    return json({ task: await present(db, row, tz, now), recurring: done && !finish && !!current.repeat_unit, unchanged });
  }

  if (action === 'undo-complete' && method === 'POST') {
    // `dueAt` is the period to undo; older clients send none and undo the latest.
    const b = (await request.json().catch(() => null)) ?? {};
    const c = await db
      .prepare('SELECT * FROM completions WHERE task_id = ? ORDER BY id DESC LIMIT 1')
      .bind(id)
      .first();
    if (!c) throw new HttpError(409, 'Không có lần hoàn thành nào để hoàn tác');
    if (b.dueAt != null && b.dueAt !== c.due_at) throw new HttpError(409, 'Việc này đã thay đổi trên máy khác');
    // Mark reminders for the restored deadline as sent if their time already passed, so undo
    // does not fire a burst of notifications.
    const [, updated] = await db.batch([
      db.prepare('DELETE FROM completions WHERE id = ?').bind(c.id),
      db
        .prepare(
          `UPDATE tasks SET due_at = ?1, all_day = ?5, done_at = ?2,
             reminded_for = CASE WHEN remind_before IS NOT NULL AND ?1 - remind_before * 60000 <= ?3 THEN ?1 END,
             notified_for = CASE WHEN ?1 <= ?3 THEN ?1 END,
             updated_at = ?3
           WHERE id = ?4 RETURNING *`,
        )
        .bind(c.due_at, c.prev_done_at, now, id, c.all_day),
    ]);
    return json({ task: await present(db, updated.results[0], tz, now) });
  }

  if (action === 'history' && method === 'GET') {
    const [{ results }, total] = await db.batch([
      db
        .prepare('SELECT due_at, all_day, completed_at FROM completions WHERE task_id = ? ORDER BY id DESC LIMIT 30')
        .bind(id),
      db.prepare('SELECT COUNT(*) AS n FROM completions WHERE task_id = ?').bind(id),
    ]);
    const task = await present(db, current, tz, now);
    return json({
      total: total.results[0].n,
      streak: task.streak,
      completions: results.map((c) => ({ dueAt: c.due_at, allDay: !!c.all_day, completedAt: c.completed_at })),
    });
  }

  if (action === '' && method === 'PUT') {
    const b = await readJson(request);
    // Older clients do not know about all-day deadlines and send none of it back.
    b.allDay ??= !!current.all_day && b.dueAt === current.due_at;
    const t = taskInput(b);
    const dueChanged =
      t.dueAt !== current.due_at || t.allDay !== !!current.all_day || t.remindBefore !== current.remind_before;
    const [remindedFor, notifiedFor] = dueChanged
      ? skipPassed(t.dueAt, t.allDay, t.remindBefore, now)
      : [current.reminded_for, current.notified_for];
    const sameDay =
      t.dueAt != null && current.due_at != null && dayNumber(t.dueAt, tz) === dayNumber(current.due_at, tz);
    // Keep the original day of month unless the task was moved to another day or repeats differently.
    const anchor =
      sameDay && t.repeatUnit === current.repeat_unit
        ? (current.anchor_day ?? anchorFor(t, tz))
        : anchorFor(t, tz);
    const row = await db
      .prepare(
        `UPDATE tasks SET title = ?, notes = ?, due_at = ?, all_day = ?, repeat_unit = ?, repeat_every = ?, repeat_days = ?,
           remind_before = ?, priority = ?, tags = ?, anchor_day = ?, reminded_for = ?, notified_for = ?,
           snoozed_until = ?, updated_at = ?
         WHERE id = ? RETURNING *`,
      )
      .bind(
        t.title,
        t.notes,
        t.dueAt,
        Number(t.allDay),
        t.repeatUnit,
        t.repeatEvery,
        t.repeatDays,
        t.remindBefore,
        t.priority,
        JSON.stringify(t.tags),
        anchor,
        remindedFor,
        notifiedFor,
        dueChanged ? null : current.snoozed_until,
        now,
        id,
      )
      .first();
    return json({ task: await present(db, row, tz, now) });
  }

  if (action === '' && method === 'DELETE') {
    // Soft delete so the app can offer "Hoàn tác"; the cron purges after 7 days.
    await db.prepare('UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ?').bind(now, now, id).run();
    return json({ ok: true });
  }

  return null;
}
