import { hashPassword, verifyPassword, createSession, getUser, deleteSession } from './auth.js';
import { pushToUser } from './webpush.js';
import { nextDue } from './recurrence.js';

const UNITS = new Set(['day', 'week', 'month']);

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim());
  const ok = allowed.includes('*') || allowed.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin || '*' : allowed[0],
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

async function body(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'Dữ liệu không hợp lệ');
  }
}

function rowToTask(r) {
  return {
    id: r.id,
    title: r.title,
    notes: r.notes,
    dueAt: r.due_at,
    done: !!r.done,
    doneAt: r.done_at,
    repeatUnit: r.repeat_unit,
    repeatEvery: r.repeat_every,
    remindBefore: r.remind_before,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Validates and normalises task fields from the client. */
function taskInput(b) {
  const title = String(b.title ?? '').trim();
  if (!title) throw new HttpError(400, 'Tiêu đề không được để trống');
  if (title.length > 200) throw new HttpError(400, 'Tiêu đề quá dài');
  const notes = String(b.notes ?? '').slice(0, 2000);
  const dueAt = b.dueAt == null || b.dueAt === '' ? null : Number(b.dueAt);
  if (dueAt !== null && !Number.isFinite(dueAt)) throw new HttpError(400, 'Hạn không hợp lệ');
  let repeatUnit = b.repeatUnit || null;
  if (repeatUnit && !UNITS.has(repeatUnit)) throw new HttpError(400, 'Chu kỳ không hợp lệ');
  if (repeatUnit && dueAt === null) throw new HttpError(400, 'Việc định kỳ cần có hạn');
  const repeatEvery = Math.min(365, Math.max(1, parseInt(b.repeatEvery ?? 1, 10) || 1));
  const remindBefore = b.remindBefore == null || b.remindBefore === '' ? null : Math.max(0, parseInt(b.remindBefore, 10) || 0);
  return { title, notes, dueAt, repeatUnit, repeatEvery, remindBefore };
}

async function ownTask(db, userId, id) {
  const row = await db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').bind(id, userId).first();
  if (!row) throw new HttpError(404, 'Không tìm thấy việc');
  return row;
}

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;
  const db = env.DB;

  // ---------- public ----------
  if (path === '/api/register' && method === 'POST') {
    if (env.ALLOW_REGISTRATION === 'false') throw new HttpError(403, 'Đăng ký đang tắt');
    const b = await body(request);
    const username = String(b.username ?? '').trim();
    const password = String(b.password ?? '');
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username))
      throw new HttpError(400, 'Username 3–32 ký tự: chữ, số, _ . -');
    if (password.length < 6) throw new HttpError(400, 'Mật khẩu tối thiểu 6 ký tự');
    const exists = await db.prepare('SELECT 1 FROM users WHERE username = ?').bind(username).first();
    if (exists) throw new HttpError(409, 'Username đã tồn tại');
    const { hash, salt } = await hashPassword(password);
    const res = await db
      .prepare('INSERT INTO users (username, pw_hash, salt, created_at) VALUES (?, ?, ?, ?)')
      .bind(username, hash, salt, Date.now())
      .run();
    const userId = res.meta.last_row_id;
    return json({ token: await createSession(db, userId), user: { id: userId, username } }, 201);
  }

  if (path === '/api/login' && method === 'POST') {
    const b = await body(request);
    const username = String(b.username ?? '').trim();
    const user = await db.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
    if (!user || !(await verifyPassword(String(b.password ?? ''), user.salt, user.pw_hash)))
      throw new HttpError(401, 'Sai username hoặc mật khẩu');
    return json({ token: await createSession(db, user.id), user: { id: user.id, username: user.username } });
  }

  if (path === '/api/push/key' && method === 'GET') {
    return json({ publicKey: env.VAPID_PUBLIC_KEY || null });
  }

  // ---------- authenticated ----------
  const user = await getUser(request, db);
  if (!user) throw new HttpError(401, 'Chưa đăng nhập');

  if (path === '/api/me' && method === 'GET') return json({ user });

  if (path === '/api/logout' && method === 'POST') {
    await deleteSession(request, db);
    return json({ ok: true });
  }

  if (path === '/api/tasks' && method === 'GET') {
    const { results } = await db
      .prepare(
        `SELECT * FROM tasks WHERE user_id = ?
         ORDER BY done, CASE WHEN due_at IS NULL THEN 1 ELSE 0 END, due_at, id DESC`,
      )
      .bind(user.id)
      .all();
    return json({ tasks: results.map(rowToTask) });
  }

  if (path === '/api/tasks' && method === 'POST') {
    const t = taskInput(await body(request));
    const now = Date.now();
    const row = await db
      .prepare(
        `INSERT INTO tasks (user_id, title, notes, due_at, repeat_unit, repeat_every, remind_before, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .bind(user.id, t.title, t.notes, t.dueAt, t.repeatUnit, t.repeatEvery, t.remindBefore, now, now)
      .first();
    return json({ task: rowToTask(row) }, 201);
  }

  const m = path.match(/^\/api\/tasks\/(\d+)(\/toggle)?$/);
  if (m) {
    const id = Number(m[1]);
    const current = await ownTask(db, user.id, id);

    if (m[2] && method === 'POST') {
      const b = await request.json().catch(() => ({}));
      const now = Date.now();
      let row;
      if (!current.done && current.repeat_unit && current.due_at != null) {
        // Recurring: completing moves the deadline to the next period and keeps the task open.
        const tz = Number.isFinite(b.tzOffset) ? b.tzOffset : 0;
        const next = nextDue(current.due_at, current.repeat_unit, current.repeat_every, now, tz);
        row = await db
          .prepare(
            `UPDATE tasks SET due_at = ?, done_at = ?, reminded_for = NULL, notified_for = NULL, updated_at = ?
             WHERE id = ? RETURNING *`,
          )
          .bind(next, now, now, id)
          .first();
      } else {
        const done = current.done ? 0 : 1;
        row = await db
          .prepare('UPDATE tasks SET done = ?, done_at = ?, updated_at = ? WHERE id = ? RETURNING *')
          .bind(done, done ? now : null, now, id)
          .first();
      }
      return json({ task: rowToTask(row) });
    }

    if (!m[2] && method === 'PUT') {
      const t = taskInput(await body(request));
      const dueChanged = t.dueAt !== current.due_at || t.remindBefore !== current.remind_before;
      const row = await db
        .prepare(
          `UPDATE tasks SET title = ?, notes = ?, due_at = ?, repeat_unit = ?, repeat_every = ?, remind_before = ?,
             reminded_for = ?, notified_for = ?, updated_at = ?
           WHERE id = ? RETURNING *`,
        )
        .bind(
          t.title,
          t.notes,
          t.dueAt,
          t.repeatUnit,
          t.repeatEvery,
          t.remindBefore,
          dueChanged ? null : current.reminded_for,
          dueChanged ? null : current.notified_for,
          Date.now(),
          id,
        )
        .first();
      return json({ task: rowToTask(row) });
    }

    if (!m[2] && method === 'DELETE') {
      await db.prepare('DELETE FROM tasks WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
  }

  if (path === '/api/push/subscribe' && method === 'POST') {
    const b = await body(request);
    const endpoint = b?.endpoint;
    const p256dh = b?.keys?.p256dh;
    const auth = b?.keys?.auth;
    if (!endpoint?.startsWith('https://') || !p256dh || !auth) throw new HttpError(400, 'Subscription không hợp lệ');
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
    const b = await body(request);
    await db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(b?.endpoint ?? '', user.id).run();
    return json({ ok: true });
  }

  if (path === '/api/push/test' && method === 'POST') {
    const sent = await pushToUser(db, user.id, { title: 'Todo', body: 'Thông báo thử hoạt động 🎉', tag: 'test' }, env);
    return json({ sent });
  }

  throw new HttpError(404, 'Not found');
}

function fmtTime(ms, tzOffsetMin) {
  const d = new Date(ms + tzOffsetMin * 60000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())} ${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}`;
}

/** Cron: "due soon" reminders for any task, and "due now" pushes for recurring tasks. */
export async function runReminders(env, now = Date.now()) {
  const db = env.DB;
  const tz = parseInt(env.TZ_OFFSET_MINUTES ?? '420', 10);
  let count = 0;

  const { results: soon } = await db
    .prepare(
      `SELECT * FROM tasks WHERE done = 0 AND due_at IS NOT NULL AND remind_before IS NOT NULL
         AND due_at > ? AND due_at - remind_before * 60000 <= ?
         AND (reminded_for IS NULL OR reminded_for != due_at)`,
    )
    .bind(now, now)
    .all();
  for (const t of soon) {
    await pushToUser(
      db,
      t.user_id,
      { title: '⏰ Sắp hết hạn', body: `${t.title} — hạn ${fmtTime(t.due_at, tz)}`, tag: `task-${t.id}`, url: '/' },
      env,
    );
    await db.prepare('UPDATE tasks SET reminded_for = ? WHERE id = ?').bind(t.due_at, t.id).run();
    count++;
  }

  const { results: due } = await db
    .prepare(
      `SELECT * FROM tasks WHERE done = 0 AND repeat_unit IS NOT NULL AND due_at IS NOT NULL AND due_at <= ?
         AND (notified_for IS NULL OR notified_for != due_at)`,
    )
    .bind(now)
    .all();
  for (const t of due) {
    await pushToUser(
      db,
      t.user_id,
      { title: '🔁 Đến lúc làm việc định kỳ', body: t.title, tag: `task-${t.id}`, url: '/' },
      env,
    );
    await db.prepare('UPDATE tasks SET notified_for = ? WHERE id = ?').bind(t.due_at, t.id).run();
    count++;
  }

  await db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now).run();
  return count;
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    let res;
    try {
      res = await handle(request, env);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      res = json({ error: e instanceof HttpError ? e.message : 'Lỗi máy chủ' }, e.status || 500);
    }
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runReminders(env));
  },
};
