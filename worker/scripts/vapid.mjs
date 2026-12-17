// Tạo cặp khoá VAPID cho Web Push.
const { webcrypto: c } = await import('node:crypto');
const kp = await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const raw = Buffer.from(await c.subtle.exportKey('raw', kp.publicKey)).toString('base64url');
const jwk = await c.subtle.exportKey('jwk', kp.privateKey);
console.log('VAPID_PUBLIC_KEY  =', raw);
console.log('VAPID_PRIVATE_KEY =', jwk.d);
console.log('\nĐặt VAPID_PUBLIC_KEY vào worker/wrangler.toml [vars],');
console.log('rồi chạy: npx wrangler secret put VAPID_PRIVATE_KEY');
