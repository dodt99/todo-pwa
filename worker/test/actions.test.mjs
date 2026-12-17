import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signAction, verifyAction } from '../src/actions.js';

const env = { VAPID_PRIVATE_KEY: 'test-private-key' };

test('action tokens round-trip and reject tampering/expiry', async () => {
  const token = await signAction(env, 42, 7, 1000);
  assert.deepEqual(await verifyAction(env, token, 2000), { taskId: 42, userId: 7 });
  const [, u, e, s] = token.split('.');
  assert.equal(await verifyAction(env, `43.${u}.${e}.${s}`, 2000), null);
  assert.equal(await verifyAction({ VAPID_PRIVATE_KEY: 'other' }, token, 2000), null);
  assert.equal(await verifyAction(env, token, 1000 + 8 * 864e5), null);
  assert.equal(await verifyAction(env, 'garbage', 2000), null);
  assert.equal(await signAction({}, 1, 1), null);
});
