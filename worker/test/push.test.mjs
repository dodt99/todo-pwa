import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runReminders } from '../src/cron.js';
import { setup, subscription, pushService } from './helpers/env.mjs';

const MIN = 60_000;

/** One user with one subscribed device and one task; returns helpers for cron tests. */
async function withTask(t, reply, body) {
  const s = await setup();
  const hits = pushService(t, reply);
  const token = await s.register('alice');
  await s.call('/push/subscribe', { token, body: subscription('phone') });
  const { task } = await s.call('/tasks', { token, body: { title: 'x', ...body } });
  return { ...s, hits, token, id: task.id };
}

test('changing the password removes push subscriptions of every device', async () => {
  const s = await setup();
  const laptop = await s.register('alice');
  const phone = await s.login('alice');
  const other = await s.register('bob');
  await s.call('/push/subscribe', { token: laptop, body: subscription('laptop') });
  await s.call('/push/subscribe', { token: phone, body: subscription('phone') });
  await s.call('/push/subscribe', { token: other, body: subscription('bob') });

  const change = (current) =>
    s.call('/me/password', { token: laptop, method: 'PUT', body: { current, next: 'secret2' } });
  assert.equal((await change('wrong')).status, 403);
  assert.deepEqual(await s.endpoints(), ['bob', 'laptop', 'phone'], 'a failed change touches nothing');

  assert.equal((await change('secret1')).status, 200);
  assert.deepEqual(await s.endpoints(), ['bob']);
  // The device that changed it is still signed in and can register again; the other cannot.
  assert.equal((await s.call('/push/subscribe', { token: laptop, body: subscription('laptop') })).status, 200);
  assert.equal((await s.call('/push/subscribe', { token: phone, body: subscription('phone') })).status, 401);
});

test('renew swaps a subscription for its owner without a session', async () => {
  const s = await setup();
  const token = await s.register('alice');
  const old = subscription('old');
  await s.call('/push/subscribe', { token, body: old });
  const { user_id: owner } = await s.env.DB.prepare('SELECT user_id FROM push_subs').first();

  const renew = (auth, next) =>
    s.call('/push/renew', { body: { old: { endpoint: old.endpoint, auth }, subscription: next } });
  assert.equal((await renew('guess', subscription('evil'))).status, 404, 'the endpoint alone is not enough');
  assert.equal((await renew(undefined, subscription('evil'))).status, 404);
  assert.equal((await renew(old.keys.auth, { endpoint: 'http://x' })).status, 400);
  assert.deepEqual(await s.endpoints(), ['old']);

  const next = subscription('new');
  assert.equal((await renew(old.keys.auth, next)).status, 200);
  const row = await s.env.DB.prepare('SELECT * FROM push_subs').first();
  assert.deepEqual([row.user_id, row.endpoint, row.p256dh, row.auth], [owner, next.endpoint, next.keys.p256dh, next.keys.auth]);
  assert.equal((await renew(old.keys.auth, subscription('again'))).status, 404, 'the old one is used up');
});

test('renew keeps the row when the app already registered the new subscription', async () => {
  const s = await setup();
  const token = await s.register('alice');
  const [old, next] = [subscription('old'), subscription('new')];
  await s.call('/push/subscribe', { token, body: old });
  await s.call('/push/subscribe', { token, body: next });
  const r = await s.call('/push/renew', { body: { old: { endpoint: old.endpoint, auth: old.keys.auth }, subscription: next } });
  assert.equal(r.status, 200);
  assert.deepEqual(await s.endpoints(), ['new']);
});

test('a signed-out device cannot renew its way back in', async () => {
  const s = await setup();
  const token = await s.register('alice');
  const old = subscription('old');
  await s.call('/push/subscribe', { token, body: old });
  await s.call('/logout-all', { token, body: {} });
  const r = await s.call('/push/renew', { body: { old: { endpoint: old.endpoint, auth: old.keys.auth }, subscription: subscription('new') } });
  assert.equal(r.status, 404);
  assert.deepEqual(await s.endpoints(), []);
});

for (const [name, fail] of [
  ['a 503', () => 503],
  ['a 429', () => 429],
  ['a network error', () => { throw new TypeError('fetch failed'); }],
]) {
  test(`cron retries a due reminder after ${name}`, async (t) => {
    let up = false;
    const now = Date.now();
    const s = await withTask(t, () => (up ? 201 : fail()), { dueAt: now - MIN, remindBefore: 0 });
    assert.equal(await runReminders(s.env, now), 0);
    up = true;
    assert.equal(await runReminders(s.env, now + 5 * MIN), 1);
    assert.equal(await runReminders(s.env, now + 10 * MIN), 0, 'sent only once');
    assert.equal(s.hits.length, 2);
  });
}

test('cron also retries "due soon" and snoozed reminders', async (t) => {
  let up = false;
  const now = Date.now();
  const s = await withTask(t, () => (up ? 201 : 503), { dueAt: now + 60 * MIN, remindBefore: 60 });
  await s.env.DB.prepare('UPDATE tasks SET snoozed_until = ?').bind(now).run();
  assert.equal(await runReminders(s.env, now), 0);
  up = true;
  assert.equal(await runReminders(s.env, now + 5 * MIN), 2);
  const row = await s.task(s.id);
  assert.equal(row.reminded_for, row.due_at);
  assert.equal(row.snoozed_until, null);
});

test('cron gives up on a reminder after 30 minutes of failures', async (t) => {
  const now = Date.now();
  const s = await withTask(t, () => 503, { dueAt: now, remindBefore: 0 });
  for (let m = 0; m <= 60; m += 5) await runReminders(s.env, now + m * MIN);
  assert.equal(s.hits.length, 7); // 0, 5, … 30
});

test('cron does not retry when retrying cannot help', async (t) => {
  const now = Date.now();
  const s = await withTask(t, () => 403, { dueAt: now, remindBefore: 0 });
  await runReminders(s.env, now);
  await runReminders(s.env, now + 5 * MIN);
  assert.equal(s.hits.length, 1);
  assert.deepEqual(await s.endpoints(), ['phone'], 'a bad VAPID setup must not wipe subscriptions');
});

test('one delivered device is enough, and dead subscriptions are pruned', async (t) => {
  const now = Date.now();
  const s = await withTask(t, (name) => ({ phone: 201, laptop: 503, gone: 410 })[name], { dueAt: now, remindBefore: 0 });
  await s.call('/push/subscribe', { token: s.token, body: subscription('laptop') });
  await s.call('/push/subscribe', { token: s.token, body: subscription('gone') });
  assert.equal(await runReminders(s.env, now), 1);
  assert.equal(await runReminders(s.env, now + 5 * MIN), 0, 'the phone is not buzzed twice');
  assert.deepEqual(await s.endpoints(), ['laptop', 'phone']);
});
