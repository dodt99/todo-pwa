import { HttpError, json, readJson, userTz } from './http.js';
import { pushToSubs, deleteSubs } from './webpush.js';
import { verifyAction } from './actions.js';
import { completeTask } from './tasks.js';

const SNOOZE_MS = 10 * 60 * 1000;
const TEST_MESSAGE = { title: 'Todo', body: 'Thông báo thử hoạt động 🎉', tag: 'test' };

/** The deadline in the token was already completed, e.g. from the same notification on another device. */
const periodDone = async (db, claim) =>
  !!(await db.prepare('SELECT 1 FROM completions WHERE task_id = ? AND due_at = ?').bind(claim.taskId, claim.dueAt).first());

/** No session: the notification buttons authenticate with a signed per-task token. */
export async function notifyActionRoute(request, env, path, method) {
  if (path !== '/api/notify-action' || method !== 'POST') return null;
  const db = env.DB;
  const b = await readJson(request);
  const claim = await verifyAction(env, b.token);
  // The device must still be registered: signing it out also disables notifications already on screen.
  const device =
    claim && (await db.prepare('SELECT 1 FROM push_subs WHERE id = ? AND user_id = ?').bind(claim.subId, claim.userId).first());
  if (!device) throw new HttpError(403, 'Liên kết đã hết hạn');
  const task = await db
    .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .bind(claim.taskId, claim.userId)
    .first();
  if (!task) throw new HttpError(404, 'Không tìm thấy việc');
  const now = Date.now();
  const moved = !!task.repeat_unit && task.due_at !== claim.dueAt;
  const finished = !!task.done || (moved && (await periodDone(db, claim)));

  if (b.action === 'done') {
    if (finished) return json({ ok: true });
    // Completing now would tick off a period this notification was not about.
    if (moved) throw new HttpError(409, 'Việc này đã đổi hạn');
    const user = await db.prepare('SELECT tz_offset FROM users WHERE id = ?').bind(claim.userId).first();
    await completeTask(db, task, userTz(user || {}, env), now);
    return json({ ok: true });
  }
  if (b.action === 'snooze') {
    if (finished) return json({ ok: true });
    await db
      .prepare('UPDATE tasks SET snoozed_until = ?, updated_at = ? WHERE id = ?')
      .bind(now + SNOOZE_MS, now, task.id)
      .run();
    return json({ ok: true, snoozedUntil: now + SNOOZE_MS });
  }
  throw new HttpError(400, 'Hành động không hợp lệ');
}

/** Validates a PushSubscription as serialised by the browser. */
function subInput(b) {
  const endpoint = b?.endpoint;
  const p256dh = b?.keys?.p256dh;
  const auth = b?.keys?.auth;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || !p256dh || !auth)
    throw new HttpError(400, 'Subscription không hợp lệ');
  return { endpoint, p256dh: String(p256dh), auth: String(auth) };
}

/**
 * No session: the service worker calls this when the browser replaces a subscription while the
 * app is closed. Knowing the old endpoint and its auth secret proves it is the same device.
 */
export async function pushRenewRoute(request, env, path, method) {
  if (path !== '/api/push/renew' || method !== 'POST') return null;
  const db = env.DB;
  const b = await readJson(request);
  const next = subInput(b.subscription);
  const old = await db
    .prepare('SELECT id FROM push_subs WHERE endpoint = ? AND auth = ?')
    .bind(String(b.old?.endpoint ?? ''), String(b.old?.auth ?? ''))
    .first();
  // Also the answer for a device that was signed out remotely: it must not get back in.
  if (!old) throw new HttpError(404, 'Không tìm thấy subscription');
  await db.batch([
    // Keeps the id, so buttons on notifications already on screen go on working. Ignored when the
    // app itself already registered the new endpoint; then only the old row has to go.
    db
      .prepare('UPDATE OR IGNORE push_subs SET endpoint = ?, p256dh = ?, auth = ? WHERE id = ?')
      .bind(next.endpoint, next.p256dh, next.auth, old.id),
    db.prepare('DELETE FROM push_subs WHERE id = ? AND endpoint != ?').bind(old.id, next.endpoint),
  ]);
  return json({ ok: true });
}

export async function pushRoutes(request, env, user, path, method) {
  const db = env.DB;

  if (path === '/api/push/subscribe' && method === 'POST') {
    const { endpoint, p256dh, auth } = subInput(await readJson(request));
    await db
      .prepare(
        `INSERT INTO push_subs (user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
      )
      .bind(user.id, endpoint, p256dh, auth, Date.now())
      .run();
    return json({ ok: true });
  }

  if (path === '/api/push/unsubscribe' && method === 'POST') {
    const b = await readJson(request);
    await db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(String(b.endpoint ?? ''), user.id).run();
    return json({ ok: true });
  }

  if (path === '/api/push/test' && method === 'POST') {
    // With an endpoint: test that device only and say what the push service answered.
    const { endpoint } = await request.json().catch(() => ({}));
    const { results: subs } = await db
      .prepare('SELECT * FROM push_subs WHERE user_id = ?1 AND (?2 IS NULL OR endpoint = ?2)')
      .bind(user.id, endpoint ? String(endpoint) : null)
      .all();
    const { sent, gone, statuses } = await pushToSubs(subs, () => TEST_MESSAGE, env);
    if (gone.length) await deleteSubs(db, gone).run();
    return json({ sent, status: statuses[0] ?? null });
  }

  return null;
}
