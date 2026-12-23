import { pushToSubs, deleteSubs } from './webpush.js';
import { signAction } from './actions.js';
import { defaultTz } from './http.js';

// Work per run, kept under the Workers Free limits of 50 D1 queries and 50 outgoing requests:
// each reminder costs one query (marking it sent) and one request per device, plus 6 queries for
// the run itself. Whatever is left over is picked up 5 minutes later, oldest first.
const MAX_REMINDERS = 40;
const MAX_PUSHES = 45;
const PURGE_AFTER = 7 * 24 * 3600 * 1000;
// "Đến hạn" is not sent for deadlines older than this (e.g. a task created already late).
const DUE_GRACE = 24 * 3600 * 1000;
// When the push service is down, keep trying this long after the planned time, then give up so
// undeliverable reminders do not fill every batch.
const RETRY_FOR = 30 * 60 * 1000;

const WEEKDAY = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** "18:00 27/12", or "CN 27/12" for an all-day deadline. */
function fmtDue(t, tz) {
  const d = new Date(t.due_at + tz * 60000);
  const p = (n) => String(n).padStart(2, '0');
  const at = t.all_day ? WEEKDAY[d.getUTCDay()] : `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  return `${at} ${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}`;
}

// The three kinds of reminder. `done` records that this one was dealt with.
const KINDS = {
  soon: {
    title: (t) => (t.repeat_unit ? '⏰ Sắp đến kỳ' : '⏰ Sắp hết hạn'),
    body: (t, tz) => `${t.title} — ${t.repeat_unit ? '' : 'hạn '}${fmtDue(t, tz)}`,
    // Pointless once the deadline has passed: "Đến hạn" takes over from there.
    ttl: (t, now) => (t.due_at - now) / 1000,
    done: 'UPDATE tasks SET reminded_for = due_at WHERE id = ? AND due_at = ?',
  },
  due: {
    title: (t) => (t.repeat_unit ? '🔁 Đến lúc làm việc định kỳ' : '📌 Đến hạn'),
    body: (t) => t.title,
    done: 'UPDATE tasks SET notified_for = due_at WHERE id = ? AND due_at = ?',
  },
  snoozed: {
    title: () => '⏰ Nhắc lại',
    body: (t) => t.title,
    done: 'UPDATE tasks SET snoozed_until = NULL WHERE id = ? AND snoozed_until = ?',
  },
};

// All-day tasks have due_at at the hour they notify, so they need nothing special here.
// Recurring tasks always ping when due; other tasks only if they have a reminder set.
const PENDING = `
  WITH pending AS (
    SELECT id, 'soon' AS kind, due_at - remind_before * 60000 AS planned_at FROM tasks
    WHERE done = 0 AND deleted_at IS NULL AND remind_before > 0
      AND due_at > ?1 AND due_at - remind_before * 60000 <= ?1
      AND (reminded_for IS NULL OR reminded_for != due_at)
    UNION ALL
    SELECT id, 'due', due_at FROM tasks
    WHERE done = 0 AND deleted_at IS NULL AND due_at <= ?1 AND due_at > ?2
      AND (repeat_unit IS NOT NULL OR remind_before IS NOT NULL)
      AND (notified_for IS NULL OR notified_for != due_at)
    UNION ALL
    SELECT id, 'snoozed', snoozed_until FROM tasks
    WHERE done = 0 AND deleted_at IS NULL AND snoozed_until <= ?1
  )
  SELECT t.*, u.tz_offset, p.kind, p.planned_at
  FROM pending p JOIN tasks t ON t.id = p.id JOIN users u ON u.id = t.user_id
  ORDER BY p.planned_at LIMIT ?3`;

/** Subscriptions of several users, as a Map from user id to a list. */
async function subsByUser(db, userIds) {
  const { results } = await db
    .prepare('SELECT * FROM push_subs WHERE user_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify([...userIds]))
    .all();
  const map = new Map([...userIds].map((id) => [id, []]));
  for (const s of results) map.get(s.user_id).push(s);
  return map;
}

/** Cron: "due soon" reminders, "due now" pings, snoozed reminders, and cleanup. */
export async function runReminders(env, now = Date.now()) {
  const db = env.DB;
  const { results: pending } = await db.prepare(PENDING).bind(now, now - DUE_GRACE, MAX_REMINDERS).all();
  const devices = pending.length ? await subsByUser(db, new Set(pending.map((t) => t.user_id))) : new Map();
  const jwts = new Map();
  const dead = [];
  let count = 0;
  let pushes = 0;

  for (const t of pending) {
    const kind = KINDS[t.kind];
    const subs = devices.get(t.user_id);
    if (pushes && pushes + subs.length > MAX_PUSHES) break;
    pushes += subs.length;

    const message = {
      title: kind.title(t),
      body: kind.body(t, t.tz_offset ?? defaultTz(env)),
      tag: `task-${t.id}`,
      url: '/',
      taskId: t.id,
      recurring: !!t.repeat_unit,
    };
    const { sent, retryable, gone } = await pushToSubs(
      subs,
      async (sub) => ({
        ...message,
        token: await signAction(env, { taskId: t.id, userId: t.user_id, subId: sub.id, dueAt: t.due_at }),
      }),
      env,
      { ttl: kind.ttl?.(t, now), jwts },
    );
    if (gone.length) {
      dead.push(...gone);
      devices.set(t.user_id, subs.filter((s) => !gone.includes(s.id)));
    }
    // Try again next run if nobody got it but somebody still might.
    if (!sent && retryable && now - t.planned_at < RETRY_FOR) continue;
    // Marked one by one, right after sending: a run that is cut short must not send these again.
    await db.prepare(kind.done).bind(t.id, t.kind === 'snoozed' ? t.snoozed_until : t.due_at).run();
    count++;
  }

  await db.batch([
    deleteSubs(db, dead),
    db.prepare('DELETE FROM completions WHERE task_id IN (SELECT id FROM tasks WHERE deleted_at < ?)').bind(now - PURGE_AFTER),
    db.prepare('DELETE FROM tasks WHERE deleted_at < ?').bind(now - PURGE_AFTER),
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
  ]);
  return count;
}
