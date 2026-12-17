import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, iterationsFrom } from '../src/auth.js';

test('hash stores iterations and verifies', async () => {
  const { hash, salt } = await hashPassword('secret1', 20000);
  assert.match(hash, /^20000\$/);
  assert.deepEqual(await verifyPassword('secret1', salt, hash, 20000), { ok: true, rehash: false });
  assert.equal((await verifyPassword('wrong', salt, hash, 20000)).ok, false);
  assert.equal((await verifyPassword('secret1', salt, hash, 50000)).rehash, true);
});

test('legacy bare hashes are read as 100k iterations', async () => {
  const { hash, salt } = await hashPassword('secret1', 100000);
  const bare = hash.split('$')[1];
  assert.deepEqual(await verifyPassword('secret1', salt, bare, 100000), { ok: true, rehash: false });
});

test('iterations from env are clamped', () => {
  assert.equal(iterationsFrom({}), 100000);
  assert.equal(iterationsFrom({ PBKDF2_ITERATIONS: '5' }), 10000);
  assert.equal(iterationsFrom({ PBKDF2_ITERATIONS: '500000' }), 100000);
});
