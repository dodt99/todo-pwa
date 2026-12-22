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
  const { id, user_id: owner } = await s.env.DB.prepare('SELECT * FROM push_subs').first();

  const renew = (auth, next) =>
    s.call('/push/renew', { body: { old: { endpoint: old.endpoint, auth }, subscription: next } });
  assert.equal((await renew('guess', subscription('evil'))).status, 404, 'the endpoint alone is not enough');
  assert.equal((await renew(undefined, subscription('evil'))).status, 404);
  assert.equal((await renew(old.keys.auth, { endpoint: 'http://x' })).status, 400);
  assert.deepEqual(await s.endpoints(), ['old']);

  const next = subscription('new');
  assert.equal((await renew(old.keys.auth, next)).status, 200);
  const row = await s.env.DB.prepare('SELECT * FROM push_subs').first();
  assert.deepEqual(
    [row.id, row.user_id, row.endpoint, row.p256dh, row.auth],
    [id, owner, next.endpoint, next.keys.p256dh, next.keys.auth],
  );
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

/** A recurring task whose notification is on the screen of two devices; `press` taps a button there. */
async function onTwoDevices(t, body) {
  const now = Date.now();
  const s = await withTask(t, () => 201, { dueAt: now - MIN, ...body });
  await s.call('/push/subscribe', { token: s.token, body: subscription('laptop') });
  await runReminders(s.env, now);
  const tokens = Object.fromEntries(s.hits.map((h) => [h.name, h.message.token]));
  const press = (device, action) => s.call('/notify-action', { body: { action, token: tokens[device] } });
  const completions = async () => (await s.env.DB.prepare('SELECT COUNT(*) AS n FROM completions').first()).n;
  return { ...s, now, press, completions, current: () => s.task(s.id) };
}

test('"Xong" on a second device does not skip a period', async (t) => {
  const s = await onTwoDevices(t, { repeatUnit: 'day' });
  const { due_at: due } = await s.current();
  assert.equal((await s.press('phone', 'done')).status, 200);
  assert.equal((await s.current()).due_at, due + 1440 * MIN);
  assert.equal((await s.press('laptop', 'done')).status, 200, 'already done is not an error');
  assert.equal((await s.current()).due_at, due + 1440 * MIN);
  assert.equal(await s.completions(), 1);

  assert.equal((await s.press('laptop', 'snooze')).status, 200);
  assert.equal((await s.current()).snoozed_until, null, 'no reminder for a period that is done');
});

test('"Xong" works again after an undo, and refuses a rescheduled recurring task', async (t) => {
  const s = await onTwoDevices(t, { repeatUnit: 'day' });
  await s.press('phone', 'done');
  await s.call(`/tasks/${s.id}/undo-complete`, { token: s.token, method: 'POST' });
  assert.equal((await s.press('laptop', 'done')).status, 200);
  assert.equal(await s.completions(), 1);

  await s.call(`/tasks/${s.id}/undo-complete`, { token: s.token, method: 'POST' });
  const moved = s.now + 600 * MIN;
  await s.call(`/tasks/${s.id}`, { token: s.token, method: 'PUT', body: { title: 'x', dueAt: moved, repeatUnit: 'day' } });
  assert.equal((await s.press('phone', 'done')).status, 409);
  assert.equal((await s.current()).due_at, moved);
});

test('a one-off task can be finished from an old notification after its deadline moved', async (t) => {
  const s = await onTwoDevices(t, { remindBefore: 0 });
  await s.call(`/tasks/${s.id}`, { token: s.token, method: 'PUT', body: { title: 'x', dueAt: s.now + 600 * MIN } });
  assert.equal((await s.press('phone', 'snooze')).status, 200);
  assert.ok((await s.current()).snoozed_until);
  assert.equal((await s.press('phone', 'done')).status, 200);
  assert.equal((await s.current()).done, 1);
});

test('buttons stop working once the device is signed out remotely', async (t) => {
  const s = await onTwoDevices(t, { repeatUnit: 'day' });
  await s.call('/me/password', { token: s.token, method: 'PUT', body: { current: 'secret1', next: 'secret2' } });
  assert.equal((await s.press('phone', 'done')).status, 403);
  assert.equal(await s.completions(), 0);
});

test('one cron run stays within the Workers Free limits and the rest follows, oldest first', async (t) => {
  const now = Date.now();
  const s = await withTask(t, () => 201, { dueAt: now - 60 * MIN, remindBefore: 0 });
  await s.call('/push/subscribe', { token: s.token, body: subscription('laptop') });
  for (let i = 0; i < 34; i++) {
    await s.call('/tasks', { token: s.token, body: { title: `due ${i}`, dueAt: now - MIN, repeatUnit: 'day' } });
    await s.call('/tasks', { token: s.token, body: { title: `soon ${i}`, dueAt: now + 60 * MIN, remindBefore: 60 } });
  }
  let queries = 0;
  const { prepare } = s.env.DB;
  t.mock.method(s.env.DB, 'prepare', (sql) => (queries++, prepare(sql)));
  const seen = [];
  for (let run = 0; run < 10; run++) {
    queries = 0;
    const before = s.hits.length;
    if (!(await runReminders(s.env, now + run))) break;
    assert.ok(queries <= 50, `${queries} D1 queries`);
    assert.ok(s.hits.length - before <= 50, `${s.hits.length - before} requests`);
    seen.push(...s.hits.slice(before).map((h) => `${h.name} ${h.message.tag}`));
  }
  assert.equal(seen.length, 69 * 2);
  assert.equal(new Set(seen).size, seen.length, 'nothing sent twice');
  assert.equal(s.hits[0].message.tag, `task-${s.id}`, 'oldest first');
  assert.equal(new Set(s.hits.slice(0, 40).map((h) => h.headers.Authorization)).size, 1, 'one VAPID signature per run');
});

test('"due soon" expires at the deadline, other reminders after a day', async (t) => {
  const now = Date.now();
  const s = await withTask(t, () => 201, { dueAt: now + 15 * MIN, remindBefore: 15 });
  await runReminders(s.env, now);
  await runReminders(s.env, now + 15 * MIN);
  assert.deepEqual(s.hits.map((h) => [h.message.title, h.headers.TTL]), [['⏰ Sắp hết hạn', '900'], ['📌 Đến hạn', '86400']]);
});

test('the test notification reports what the push service said about this device', async (t) => {
  let status = 201;
  const s = await withTask(t, (name) => (name === 'phone' ? status : 201), {});
  await s.call('/push/subscribe', { token: s.token, body: subscription('laptop') });
  const run = async (endpoint) => {
    const r = await s.call('/push/test', { token: s.token, method: 'POST', body: endpoint && { endpoint } });
    return [r.sent, r.status];
  };
  const phone = 'https://push.example.com/phone';
  assert.deepEqual(await run(phone), [1, 201]);
  assert.deepEqual(s.hits.map((h) => h.name), ['phone'], 'other devices are left alone');
  assert.deepEqual(await run(), [2, 201], 'older clients send no endpoint');
  status = 403;
  assert.deepEqual(await run(phone), [0, 403]);
  s.env.VAPID_PRIVATE_KEY = 'broken';
  assert.deepEqual(await run(phone), [0, null]);
});
