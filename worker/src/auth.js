import { b64url, enc } from './b64.js';

// Stored as "<iterations>$<hash>"; a bare hash means the original 100k.
// Workers caps PBKDF2 at 100k iterations; ~14ms CPU, above the Free plan's 10ms budget,
// so PBKDF2_ITERATIONS can lower it. Existing hashes are upgraded on the next login.
const DEFAULT_ITERATIONS = 100_000;
const SESSION_TTL = 30 * 24 * 3600 * 1000; // 30 days

export function iterationsFrom(env) {
  const n = parseInt(env?.PBKDF2_ITERATIONS ?? '', 10);
  return Number.isFinite(n) ? Math.min(100_000, Math.max(10_000, n)) : DEFAULT_ITERATIONS;
}

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations },
    key,
    256,
  );
  return b64url(bits);
}

export async function hashPassword(password, iterations = DEFAULT_ITERATIONS) {
  const salt = b64url(crypto.getRandomValues(new Uint8Array(16)));
  return { hash: `${iterations}$${await derive(password, salt, iterations)}`, salt };
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Returns { ok, rehash } where rehash says the stored hash uses a different iteration count. */
export async function verifyPassword(password, salt, stored, wantIterations = DEFAULT_ITERATIONS) {
  const i = stored.indexOf('$');
  const iterations = i > 0 ? parseInt(stored.slice(0, i), 10) : DEFAULT_ITERATIONS;
  const expected = i > 0 ? stored.slice(i + 1) : stored;
  const ok = timingSafeEqual(await derive(password, salt, iterations), expected);
  return { ok, rehash: ok && iterations !== wantIterations };
}

async function sha256(text) {
  return b64url(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

export async function createSession(db, userId) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  await db
    .prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(token), userId, Date.now() + SESSION_TTL)
    .run();
  return token;
}

function bearer(request) {
  const h = request.headers.get('Authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7) : null;
}

export async function getUser(request, db) {
  const token = bearer(request);
  if (!token) return null;
  return db
    .prepare(
      `SELECT u.id, u.username, u.tz_offset, u.salt, u.pw_hash, s.token_hash AS session_hash
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .bind(await sha256(token), Date.now())
    .first();
}

export async function deleteSession(request, db) {
  const token = bearer(request);
  if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
}
