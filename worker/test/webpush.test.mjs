import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import { encryptPayload } from '../src/webpush.js';

const require = createRequire(import.meta.url);

test('aes128gcm payload decrypts with a reference implementation', async (t) => {
  let ece;
  try { ece = require('http_ece'); } catch { return t.skip('http_ece not installed'); }
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const body = await encryptPayload('{"title":"xin chào"}', ua.getPublicKey().toString('base64url'), auth.toString('base64url'));
  const plain = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: ua, authSecret: auth });
  assert.equal(plain.toString(), '{"title":"xin chào"}');
});

test('sendPush sends a valid VAPID ES256 JWT and headers', async () => {
  const { sendPush } = await import('../src/webpush.js');
  const kp = await crypto.webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = Buffer.from(await crypto.webcrypto.subtle.exportKey('raw', kp.publicKey)).toString('base64url');
  const d = (await crypto.webcrypto.subtle.exportKey('jwk', kp.privateKey)).d;
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  let captured;
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => { captured = { url, init }; return new Response(null, { status: 201 }); };
  try {
    const status = await sendPush(
      { endpoint: 'https://push.example.com/abc', p256dh: ua.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') },
      { title: 'x' },
      { VAPID_SUBJECT: 'mailto:a@b.c', VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: d },
    );
    assert.equal(status, 201);
  } finally { globalThis.fetch = orig; }
  const h = captured.init.headers;
  assert.equal(h['Content-Encoding'], 'aes128gcm');
  const m = h.Authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(m[2], pub);
  const [hd, cl, sig] = m[1].split('.');
  const claims = JSON.parse(Buffer.from(cl, 'base64url'));
  assert.equal(claims.aud, 'https://push.example.com');
  const ok = await crypto.webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey,
    Buffer.from(sig, 'base64url'), new TextEncoder().encode(`${hd}.${cl}`));
  assert.ok(ok, 'JWT signature verifies');
});
