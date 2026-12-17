import { HttpError, json, readJson, userTz } from './http.js';
import { pushToUser } from './webpush.js';
import { verifyAction } from './actions.js';
import { completeTask } from './tasks.js';

const SNOOZE_MS = 10 * 60 * 1000;

/** No session: the notification buttons authenticate with a signed per-task token. */
export async function notifyActionRoute(request, env, path, method) {
  if (path !== '/api/notify-action' || method !== 'POST') return null;
  const db = env.DB;
  const b = await readJson(request);
  const claim = await verifyAction(env, b.token);
  if (!claim) throw new HttpError(403, 'Liên kết đã hết hạn');
  const task = await db
    .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .bind(claim.taskId, claim.userId)
    .first();
  if (!task) throw new HttpError(404, 'Không tìm thấy việc');
  const now = Date.now();

  if (b.action === 'done') {
    if (!task.done) {
      const user = await db.prepare('SELECT tz_offset FROM users WHERE id = ?').bind(claim.userId).first();
      await completeTask(db, task, userTz(user || {}, env), now);
    }
    return json({ ok: true });
  }
  if (b.action === 'snooze') {
    await db
      .prepare('UPDATE tasks SET snoozed_until = ?, updated_at = ? WHERE id = ?')
      .bind(now + SNOOZE_MS, now, task.id)
      .run();
    return json({ ok: true, snoozedUntil: now + SNOOZE_MS });
  }
  throw new HttpError(400, 'Hành động không hợp lệ');
}

export async function pushRoutes(request, env, user, path, method) {
  const db = env.DB;

  if (path === '/api/push/subscribe' && method === 'POST') {
    const b = await readJson(request);
    const endpoint = b.endpoint;
    const p256dh = b.keys?.p256dh;
    const auth = b.keys?.auth;
    if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || !p256dh || !auth)
      throw new HttpError(400, 'Subscription không hợp lệ');
    await db
      .prepare(
        `INSERT INTO push_subs (user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
      )
      .bind(user.id, endpoint, String(p256dh), String(auth), Date.now())
      .run();
    return json({ ok: true });
  }

  if (path === '/api/push/unsubscribe' && method === 'POST') {
    const b = await readJson(request);
    await db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(String(b.endpoint ?? ''), user.id).run();
    return json({ ok: true });
  }

  if (path === '/api/push/test' && method === 'POST') {
    const sent = await pushToUser(db, user.id, { title: 'Todo', body: 'Thông báo thử hoạt động 🎉', tag: 'test' }, env);
    return json({ sent });
  }

  return null;
}
