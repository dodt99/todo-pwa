// Web Push with WebCrypto only: VAPID (RFC 8292) + aes128gcm payload encryption (RFC 8291).
import { b64url, fromB64url, concat, enc } from './b64.js';

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

async function vapidJwt(audience, subject, publicKey, privateKey) {
  const pub = fromB64url(publicKey);
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    d: privateKey,
    x: b64url(pub.slice(1, 33)),
    y: b64url(pub.slice(33, 65)),
  };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(
    enc.encode(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })),
  );
  const unsigned = `${header}.${claims}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
  return `${unsigned}.${b64url(sig)}`;
}

export async function encryptPayload(payload, p256dh, authSecret) {
  const uaPublic = fromB64url(p256dh);
  const auth = fromB64url(authSecret);
  const asKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asKeys.privateKey, 256),
  );

  const prkKey = await hmac(auth, ecdhSecret);
  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1]));
  const ikm = await hmac(prkKey, keyInfo);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const plaintext = concat(enc.encode(payload), new Uint8Array([2])); // 0x02 = last record
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, ciphertext);
}

// A push service that never answers must not hold up everyone else's reminders.
const SEND_TIMEOUT = 5_000;
/** Longest time, in seconds, a push service keeps a message for a device that is offline. */
const MAX_TTL = 24 * 3600;

/**
 * Sends one push message. Returns the HTTP status from the push service, or 0 when it could
 * not be reached. 404/410 mean the subscription is gone and should be deleted.
 * `ttl`: seconds after which an undelivered message is worthless. `jwts`: pass the same Map to
 * several calls to sign once per push service instead of once per message.
 */
export async function sendPush(sub, data, env, { ttl = MAX_TTL, jwts = new Map() } = {}) {
  const body = await encryptPayload(JSON.stringify(data), sub.p256dh, sub.auth);
  const audience = new URL(sub.endpoint).origin;
  let jwt = jwts.get(audience);
  if (!jwt) {
    jwt = await vapidJwt(audience, env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    jwts.set(audience, jwt);
  }
  try {
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(Math.max(0, Math.min(MAX_TTL, Math.ceil(ttl)))),
        Urgency: 'high',
      },
      body,
      signal: AbortSignal.timeout(SEND_TIMEOUT),
    });
    return res.status;
  } catch (e) {
    console.warn('push service unreachable', new URL(sub.endpoint).host, e);
    return 0;
  }
}

/**
 * Push to several devices. `dataFor(sub)` builds the message for one device. Returns how many
 * devices got it (`sent`), how many failed in a way that may work later (`retryable`), the ids of
 * subscriptions that no longer exist (`gone`), for the caller to delete, and the push service's
 * answer per device (`statuses`; null = the message could not even be built, e.g. a bad VAPID key).
 */
export async function pushToSubs(subs, dataFor, env, options) {
  let sent = 0;
  let retryable = 0;
  const gone = [];
  const statuses = [];
  for (const sub of subs) {
    try {
      const status = await sendPush(sub, await dataFor(sub), env, options);
      statuses.push(status);
      if (status === 404 || status === 410) {
        gone.push(sub.id);
      } else if (status >= 200 && status < 300) {
        sent++;
      } else {
        if (status === 0 || status === 429 || status >= 500) retryable++;
        // The full endpoint is a secret: whoever has it can target this device.
        console.warn('push failed', status, new URL(sub.endpoint).host, 'sub', sub.id);
      }
    } catch (e) {
      statuses.push(null);
      console.warn('push error', e);
    }
  }
  return { sent, retryable, gone, statuses };
}

export const deleteSubs = (db, ids) =>
  db.prepare('DELETE FROM push_subs WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids));
