import { hashPassword, verifyPassword, createSession, deleteSession, iterationsFrom } from './auth.js';
import { HttpError, json, readJson, rateLimit, tzInput, defaultTz, userTz } from './http.js';

const USERNAME = /^[a-zA-Z0-9_.-]{3,32}$/;
const MIN_PASSWORD = 6;

const publicUser = (u, env) => ({ id: u.id, username: u.username, tzOffset: userTz(u, env) });

/** Routes that need no session. Returns null when the path is not ours. */
export async function publicAccountRoutes(request, env, path, method) {
  const db = env.DB;
  const ip = request.headers.get('CF-Connecting-IP') || 'local';

  if (path === '/api/register' && method === 'POST') {
    if (env.ALLOW_REGISTRATION === 'false') throw new HttpError(403, 'Đăng ký đang tắt');
    await rateLimit(env, `ip:${ip}`);
    const b = await readJson(request);
    const username = String(b.username ?? '').trim();
    const password = String(b.password ?? '');
    if (!USERNAME.test(username)) throw new HttpError(400, 'Username 3–32 ký tự: chữ, số, _ . -');
    if (password.length < MIN_PASSWORD) throw new HttpError(400, 'Mật khẩu tối thiểu 6 ký tự');
    const exists = await db.prepare('SELECT 1 FROM users WHERE username = ?').bind(username).first();
    if (exists) throw new HttpError(409, 'Username đã tồn tại');
    const { hash, salt } = await hashPassword(password, iterationsFrom(env));
    const tz = tzInput(b.tzOffset);
    let res;
    try {
      res = await db
        .prepare('INSERT INTO users (username, pw_hash, salt, tz_offset, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(username, hash, salt, tz, Date.now())
        .run();
    } catch (e) {
      // Two sign-ups racing for the same name.
      if (String(e).includes('UNIQUE')) throw new HttpError(409, 'Username đã tồn tại');
      throw e;
    }
    const userId = res.meta.last_row_id;
    return json(
      { token: await createSession(db, userId), user: { id: userId, username, tzOffset: tz ?? defaultTz(env) } },
      201,
    );
  }

  if (path === '/api/login' && method === 'POST') {
    const b = await readJson(request);
    const username = String(b.username ?? '').trim();
    await rateLimit(env, `ip:${ip}`, `user:${username.toLowerCase()}`);
    const user = await db.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
    const password = String(b.password ?? '');
    const iterations = iterationsFrom(env);
    const check = user ? await verifyPassword(password, user.salt, user.pw_hash, iterations) : { ok: false };
    if (!check.ok) throw new HttpError(401, 'Sai username hoặc mật khẩu');
    if (check.rehash) {
      const { hash, salt } = await hashPassword(password, iterations);
      await db.prepare('UPDATE users SET pw_hash = ?, salt = ? WHERE id = ?').bind(hash, salt, user.id).run();
    }
    const tz = tzInput(b.tzOffset);
    if (tz !== null && tz !== user.tz_offset) {
      await db.prepare('UPDATE users SET tz_offset = ? WHERE id = ?').bind(tz, user.id).run();
      user.tz_offset = tz;
    }
    return json({ token: await createSession(db, user.id), user: publicUser(user, env) });
  }

  return null;
}

async function requirePassword(env, user, password) {
  await rateLimit(env, `user:${user.username.toLowerCase()}`);
  const { ok } = await verifyPassword(String(password ?? ''), user.salt, user.pw_hash, iterationsFrom(env));
  if (!ok) throw new HttpError(403, 'Mật khẩu hiện tại không đúng');
}

/** Routes for a signed-in user. Returns null when the path is not ours. */
export async function accountRoutes(request, env, user, path, method) {
  const db = env.DB;

  if (path === '/api/me' && method === 'GET') return json({ user: publicUser(user, env) });

  if (path === '/api/me' && method === 'PUT') {
    const tz = tzInput((await readJson(request)).tzOffset);
    if (tz === null) throw new HttpError(400, 'Múi giờ không hợp lệ');
    await db.prepare('UPDATE users SET tz_offset = ? WHERE id = ?').bind(tz, user.id).run();
    return json({ user: publicUser({ ...user, tz_offset: tz }, env) });
  }

  if (path === '/api/me/password' && method === 'PUT') {
    const b = await readJson(request);
    await requirePassword(env, user, b.current);
    const next = String(b.next ?? '');
    if (next.length < MIN_PASSWORD) throw new HttpError(400, 'Mật khẩu mới tối thiểu 6 ký tự');
    const { hash, salt } = await hashPassword(next, iterationsFrom(env));
    // Sign out every other device; this one stays signed in. Signed-out devices must stop getting
    // reminders too, so all subscriptions go and this device registers its own again.
    await db.batch([
      db.prepare('UPDATE users SET pw_hash = ?, salt = ? WHERE id = ?').bind(hash, salt, user.id),
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(user.id, user.session_hash),
      db.prepare('DELETE FROM push_subs WHERE user_id = ?').bind(user.id),
    ]);
    return json({ ok: true });
  }

  if (path === '/api/logout' && method === 'POST') {
    await deleteSession(request, db);
    return json({ ok: true });
  }

  if (path === '/api/logout-all' && method === 'POST') {
    // Other devices would otherwise keep receiving this user's reminders.
    await db.batch([
      db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
      db.prepare('DELETE FROM push_subs WHERE user_id = ?').bind(user.id),
    ]);
    return json({ ok: true });
  }

  if (path === '/api/me' && method === 'DELETE') {
    const b = await readJson(request);
    await requirePassword(env, user, b.password);
    await db.batch([
      db.prepare('DELETE FROM completions WHERE user_id = ?').bind(user.id),
      db.prepare('DELETE FROM tasks WHERE user_id = ?').bind(user.id),
      db.prepare('DELETE FROM push_subs WHERE user_id = ?').bind(user.id),
      db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
      db.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
    ]);
    return json({ ok: true });
  }

  return null;
}
