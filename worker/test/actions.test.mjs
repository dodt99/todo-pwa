import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signAction, verifyAction } from '../src/actions.js';

const env = { VAPID_PRIVATE_KEY: 'test-private-key' };

test('action tokens round-trip and reject tampering/expiry', async () => {
  const claim = { taskId: 42, userId: 7, subId: 3, dueAt: 5000 };
  const token = await signAction(env, claim, 1000);
  assert.deepEqual(await verifyAction(env, token, 2000), claim);
  for (let i = 0; i < 5; i++) {
    const parts = token.split('.');
    parts[i] = String(Number(parts[i]) + 1);
    assert.equal(await verifyAction(env, parts.join('.'), 2000), null, `field ${i} is signed`);
  }
  assert.equal(await verifyAction({ VAPID_PRIVATE_KEY: 'other' }, token, 2000), null);
  assert.equal(await verifyAction(env, token, 1000 + 8 * 864e5), null);
  assert.equal(await verifyAction(env, 'garbage', 2000), null);
  assert.equal(await signAction({}, claim), null);
});
