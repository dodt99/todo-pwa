import { b64url, enc } from './b64.js';

// Cloudflare Workers caps PBKDF2 at 100k iterations.
const ITERATIONS = 100_000;
const SESSION_TTL = 30 * 24 * 3600 * 1000; // 30 days

export async function hashPassword(password, saltB64) {
  const salt = saltB64 ?? b64url(crypto.getRandomValues(new Uint8Array(16)));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: ITERATIONS },
    key,
    256,
  );
  return { hash: b64url(bits), salt };
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyPassword(password, salt, expected) {
  const { hash } = await hashPassword(password, salt);
  return timingSafeEqual(hash, expected);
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
      `SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .bind(await sha256(token), Date.now())
    .first();
}

export async function deleteSession(request, db) {
  const token = bearer(request);
  if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
}
