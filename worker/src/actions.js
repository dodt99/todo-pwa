// Signed tokens that let a notification's "Xong" / "Nhắc lại" buttons act on one task
// without the session token (a service worker cannot read localStorage). A token belongs to one
// device's subscription, so it dies with it, and to the deadline the notification was about.
import { b64url, fromB64url, enc } from './b64.js';

const TTL = 7 * 24 * 3600 * 1000;

async function key(env) {
  if (!env.VAPID_PRIVATE_KEY) return null;
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(`todo-actions:${env.VAPID_PRIVATE_KEY}`));
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signAction(env, { taskId, userId, subId, dueAt }, now = Date.now()) {
  const k = await key(env);
  if (!k) return null;
  const payload = [taskId, userId, subId, dueAt ?? 0, now + TTL].join('.');
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(payload));
  return `${payload}.${b64url(sig)}`;
}

/** Returns { taskId, userId, subId, dueAt } or null. */
export async function verifyAction(env, token, now = Date.now()) {
  const parts = String(token || '').split('.');
  if (parts.length !== 6) return null;
  const sig = parts.pop();
  const [taskId, userId, subId, dueAt, exp] = parts.map(Number);
  const k = await key(env);
  if (!k || !(exp > now)) return null;
  let sigBytes;
  try {
    sigBytes = fromB64url(sig);
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify('HMAC', k, sigBytes, enc.encode(parts.join('.')));
  return ok ? { taskId, userId, subId, dueAt } : null;
}
