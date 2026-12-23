import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runReminders } from '../src/cron.js';
import { setup, subscription, pushService } from './helpers/env.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SUN = Date.UTC(2026, 11, 27, 2); // Sunday 27/12/2026, 09:00 +07
const EVERY_SUNDAY = { repeatUnit: 'week', repeatDays: 1 };

/** One all-day task made at `now`, with one subscribed device. The clock is moved with `at`. */
async function withTask(t, now, body) {
  t.mock.timers.enable({ apis: ['Date'], now });
  const s = await setup();
  const hits = pushService(t);
  const token = await s.register('alice');
  await s.call('/push/subscribe', { token, body: subscription('phone') });
  const { task } = await s.call('/tasks', { token, body: { title: 'Hút bụi', dueAt: SUN, allDay: true, ...body } });
  const path = `/tasks/${task.id}`;
  return {
    ...s,
    task,
    at: (ms) => t.mock.timers.setTime(ms),
    /** Runs the cron at that time and returns what it sent. */
    async cron(ms) {
      t.mock.timers.setTime(ms);
      hits.length = 0;
      await runReminders(s.env, ms);
      return hits.map((h) => [h.message.title, h.message.body]);
    },
    get: async () => (await s.call(path, { token })).task,
    put: async (change) =>
      (await s.call(path, { token, method: 'PUT', body: { title: 'Hút bụi', dueAt: SUN, allDay: true, ...body, ...change } })).task,
    post: (action, payload) => s.call(`${path}/${action}`, { token, method: 'POST', body: payload }),
    history: async () => (await s.call(`${path}/history`, { token })).completions,
  };
}

test('an all-day task notifies at 9:00 on the day before and on the day', async (t) => {
  const s = await withTask(t, SUN - 4 * DAY, { ...EVERY_SUNDAY, remindBefore: 1440 });
  assert.equal(s.task.allDay, true);
  assert.deepEqual(await s.cron(SUN - DAY - 5 * MIN), []);
  assert.deepEqual(await s.cron(SUN - DAY), [['⏰ Sắp đến kỳ', 'Hút bụi — CN 27/12']]);
  assert.deepEqual(await s.cron(SUN - 5 * MIN), []);
  assert.deepEqual(await s.cron(SUN), [['🔁 Đến lúc làm việc định kỳ', 'Hút bụi']]);
  assert.deepEqual(await s.cron(SUN + 9 * HOUR), [], 'only once');
});

test('a finished repeating task sends no more notifications', async (t) => {
  const s = await withTask(t, SUN - 4 * DAY, { ...EVERY_SUNDAY, remindBefore: 1440 });
  await s.post('toggle', { done: true, finish: true, dueAt: SUN });
  assert.deepEqual([...(await s.cron(SUN - DAY)), ...(await s.cron(SUN))], []);
});

test('ticked early or on the day itself, the task moves to the next week and stays all-day', async (t) => {
  const s = await withTask(t, SUN - 4 * DAY, EVERY_SUNDAY);
  let r = await s.post('toggle', { done: true, dueAt: SUN });
  assert.deepEqual([r.task.dueAt, r.task.allDay, r.task.streak], [SUN + 7 * DAY, true, 1]);
  s.at(SUN + 7 * DAY + 14 * HOUR); // 23:00
  r = await s.post('toggle', { done: true, dueAt: SUN + 7 * DAY });
  assert.deepEqual([r.task.dueAt, r.task.streak], [SUN + 14 * DAY, 2]);
});

test('no ping right away when 9:00 has already passed', async (t) => {
  const noon = SUN + 3 * HOUR;
  const s = await withTask(t, noon, { remindBefore: 0 });
  assert.deepEqual(await s.cron(noon + 5 * MIN), [], 'added for today');

  await s.put({ dueAt: SUN + DAY, remindBefore: 1440 });
  assert.deepEqual(await s.cron(noon + 10 * MIN), [], 'moved to tomorrow, with a reminder the day before');
  assert.deepEqual(await s.cron(SUN + DAY), [['📌 Đến hạn', 'Hút bụi']]);

  await s.put({ dueAt: SUN + DAY, repeatUnit: 'day' });
  s.at(SUN + 2 * DAY + 3 * HOUR);
  const { task } = await s.post('toggle', { done: true, dueAt: SUN + DAY });
  assert.equal(task.dueAt, SUN + 2 * DAY, 'today can still be done');
  assert.deepEqual(await s.cron(SUN + 2 * DAY + 4 * HOUR), []);
  assert.deepEqual((await s.cron(SUN + 3 * DAY)).length, 0, 'today is still open, so tomorrow is not due yet');
});

test('switching between a time and the whole day', async (t) => {
  const at18 = SUN + 9 * HOUR;
  const s = await withTask(t, SUN - 4 * DAY, { ...EVERY_SUNDAY, dueAt: at18, allDay: false });
  assert.equal(s.task.allDay, false);
  await s.post('toggle', { done: true, dueAt: at18 });
  const next = SUN + 7 * DAY;
  assert.equal((await s.put({ dueAt: next, allDay: true })).streak, 1, 'the streak goes on');
  await s.post('toggle', { done: true, dueAt: next });
  assert.deepEqual((await s.history()).map((c) => [c.dueAt, c.allDay]), [[next, true], [at18, false]]);

  // Undo brings back the deadline as it was, with or without a time.
  let r = await s.post('undo-complete', { dueAt: next });
  assert.deepEqual([r.task.dueAt, r.task.allDay], [next, true]);
  r = await s.post('undo-complete', { dueAt: at18 });
  assert.deepEqual([r.task.dueAt, r.task.allDay], [at18, false]);
});

test('an app that does not know all-day deadlines keeps them when it saves', async (t) => {
  const s = await withTask(t, SUN - 4 * DAY, {});
  assert.equal((await s.put({ allDay: undefined, title: 'y' })).allDay, true);
  assert.equal((await s.put({ allDay: undefined, dueAt: SUN + HOUR })).allDay, false, 'it picked a time');
  assert.equal((await s.put({ dueAt: null })).allDay, false);
});

test('a monthly task keeps its original day when the time is removed', async (t) => {
  const jan31 = Date.UTC(2027, 0, 31, 11); // 18:00 +07
  const s = await withTask(t, jan31 - DAY, { dueAt: jan31, allDay: false, repeatUnit: 'month' });
  const { task } = await s.post('toggle', { done: true, dueAt: jan31 }); // now on 28/02
  const edited = await s.put({ dueAt: task.dueAt - 9 * HOUR, allDay: true });
  assert.equal(edited.anchorDay, 31);
});
