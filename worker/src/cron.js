import { pushToUser } from './webpush.js';
import { signAction } from './actions.js';
import { defaultTz } from './http.js';

// Caps work per cron run so a backlog cannot hit the Worker's subrequest/CPU limits;
// anything left over is picked up 5 minutes later.
const CRON_BATCH = 20;
const PURGE_AFTER = 7 * 24 * 3600 * 1000;
// "Đến hạn" is not sent for deadlines older than this (e.g. a task created already late).
const DUE_GRACE = 24 * 3600 * 1000;
// When the push service is down, keep trying this long after the planned time, then give up so
// undeliverable reminders do not fill every batch.
const RETRY_FOR = 30 * 60 * 1000;

function fmtTime(ms, tz) {
  const d = new Date(ms + tz * 60000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())} ${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}`;
}

/** Returns true when this reminder is finished with, false when the next run should try again. */
async function notify(env, t, title, body, plannedAt, now) {
  const token = await signAction(env, t.id, t.user_id);
  const { sent, retryable } = await pushToUser(
    env.DB,
    t.user_id,
    { title, body, tag: `task-${t.id}`, url: '/', taskId: t.id, token, recurring: !!t.repeat_unit },
    env,
  );
  return sent > 0 || retryable === 0 || now - plannedAt >= RETRY_FOR;
}

/** Cron: "due soon" reminders, "due now" pings, snoozed reminders, and cleanup. */
export async function runReminders(env, now = Date.now()) {
  const db = env.DB;
  const fallbackTz = defaultTz(env);
  let count = 0;

  const { results: soon } = await db
    .prepare(
      `SELECT t.*, u.tz_offset FROM tasks t JOIN users u ON u.id = t.user_id
       WHERE t.done = 0 AND t.deleted_at IS NULL AND t.due_at IS NOT NULL AND t.remind_before > 0
         AND t.due_at > ? AND t.due_at - t.remind_before * 60000 <= ?
         AND (t.reminded_for IS NULL OR t.reminded_for != t.due_at)
       ORDER BY t.due_at LIMIT ?`,
    )
    .bind(now, now, CRON_BATCH)
    .all();
  for (const t of soon) {
    const body = `${t.title} — hạn ${fmtTime(t.due_at, t.tz_offset ?? fallbackTz)}`;
    if (!(await notify(env, t, '⏰ Sắp hết hạn', body, t.due_at - t.remind_before * 60000, now))) continue;
    await db.prepare('UPDATE tasks SET reminded_for = ? WHERE id = ?').bind(t.due_at, t.id).run();
    count++;
  }

  // Recurring tasks always ping when due; other tasks only if they have a reminder set.
  const { results: due } = await db
    .prepare(
      `SELECT * FROM tasks
       WHERE done = 0 AND deleted_at IS NULL AND due_at IS NOT NULL AND due_at <= ? AND due_at > ?
         AND (repeat_unit IS NOT NULL OR remind_before IS NOT NULL)
         AND (notified_for IS NULL OR notified_for != due_at)
       ORDER BY due_at LIMIT ?`,
    )
    .bind(now, now - DUE_GRACE, CRON_BATCH)
    .all();
  for (const t of due) {
    const title = t.repeat_unit ? '🔁 Đến lúc làm việc định kỳ' : '📌 Đến hạn';
    if (!(await notify(env, t, title, t.title, t.due_at, now))) continue;
    await db.prepare('UPDATE tasks SET notified_for = ? WHERE id = ?').bind(t.due_at, t.id).run();
    count++;
  }

  const { results: snoozed } = await db
    .prepare(
      `SELECT * FROM tasks WHERE snoozed_until IS NOT NULL AND snoozed_until <= ? AND done = 0 AND deleted_at IS NULL
       ORDER BY snoozed_until LIMIT ?`,
    )
    .bind(now, CRON_BATCH)
    .all();
  for (const t of snoozed) {
    if (!(await notify(env, t, '⏰ Nhắc lại', t.title, t.snoozed_until, now))) continue;
    await db.prepare('UPDATE tasks SET snoozed_until = NULL WHERE id = ?').bind(t.id).run();
    count++;
  }

  await db.batch([
    db.prepare('DELETE FROM completions WHERE task_id IN (SELECT id FROM tasks WHERE deleted_at < ?)').bind(now - PURGE_AFTER),
    db.prepare('DELETE FROM tasks WHERE deleted_at < ?').bind(now - PURGE_AFTER),
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
  ]);
  return count;
}
