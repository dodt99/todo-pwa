import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers/env.mjs';

const MIN = 60_000;
const DAY = 1440 * MIN;

/** One task, and shorthands for what a device sends when it is ticked or undone. */
async function withTask(body) {
  const s = await setup();
  const token = await s.register('alice');
  const { task } = await s.call('/tasks', { token, body: { title: 'x', dueAt: Date.now() - MIN, ...body } });
  const post = (action) => (payload) => s.call(`/tasks/${task.id}/${action}`, { token, method: 'POST', body: payload });
  const edit = (change) =>
    s.call(`/tasks/${task.id}`, { token, method: 'PUT', body: { title: 'x', dueAt: task.dueAt, ...body, ...change } });
  const completions = async () =>
    (await s.env.DB.prepare('SELECT due_at, completed_at FROM completions ORDER BY id').all()).results;
  return { due: task.dueAt, toggle: post('toggle'), undo: post('undo-complete'), edit, completions };
}

test('ticking a recurring task from two devices completes one period', async () => {
  const s = await withTask({ repeatUnit: 'day' });
  const first = await s.toggle({ done: true, dueAt: s.due });
  assert.deepEqual([first.unchanged, first.task.dueAt], [false, s.due + DAY]);
  const second = await s.toggle({ done: true, dueAt: s.due });
  assert.deepEqual([second.status, second.unchanged, second.task.dueAt], [200, true, s.due + DAY]);
  assert.equal((await s.completions()).length, 1);

  const next = await s.toggle({ done: true, dueAt: s.due + DAY });
  assert.deepEqual([next.unchanged, next.task.dueAt], [false, s.due + 2 * DAY], 'the next period can still be ticked early');
});

test('ticking or reopening a one-off task twice does not flip it back', async () => {
  const s = await withTask({});
  for (const done of [true, false]) {
    for (const unchanged of [false, true]) {
      const r = await s.toggle({ done, dueAt: s.due });
      assert.deepEqual([r.task.done, r.unchanged], [done, unchanged]);
    }
  }
});

test('a recurring task that was rescheduled elsewhere is not ticked off', async () => {
  const s = await withTask({ repeatUnit: 'day' });
  await s.edit({ dueAt: s.due + 300 * MIN });
  assert.equal((await s.toggle({ done: true, dueAt: s.due })).status, 409);
  assert.equal((await s.completions()).length, 0);
});

test('a one-off task can be ticked even if its deadline changed elsewhere', async () => {
  const s = await withTask({});
  await s.edit({ dueAt: s.due + 300 * MIN });
  assert.equal((await s.toggle({ done: true, dueAt: s.due })).task.done, true);
});

test('undo only touches the period it was meant for', async () => {
  const s = await withTask({ repeatUnit: 'day' });
  await s.toggle({ done: true, dueAt: s.due });
  await s.toggle({ done: true, dueAt: s.due + DAY });
  assert.equal((await s.undo({ dueAt: s.due })).status, 409, 'a later period was completed since');
  assert.equal((await s.undo({ dueAt: s.due + DAY })).task.dueAt, s.due + DAY);
  assert.equal((await s.undo({ dueAt: s.due })).task.dueAt, s.due);
});

test('ticks made offline on different days are replayed as they happened', async () => {
  const now = Date.now();
  const due = now - 2 * DAY - 60 * MIN;
  const s = await withTask({ repeatUnit: 'day', dueAt: due });
  const ticks = [due + 5 * MIN, due + DAY + 5 * MIN];
  assert.equal((await s.toggle({ done: true, dueAt: due, at: ticks[0] })).task.dueAt, due + DAY);
  const r = await s.toggle({ done: true, dueAt: due + DAY, at: ticks[1] });
  assert.deepEqual([r.task.dueAt, r.task.streak], [due + 2 * DAY, 2]);
  assert.deepEqual((await s.completions()).map((c) => c.completed_at), ticks);
});

test('a device clock that runs ahead cannot complete things in the future', async () => {
  const s = await withTask({ repeatUnit: 'day' });
  const r = await s.toggle({ done: true, dueAt: s.due, at: Date.now() + 10 * DAY });
  assert.equal(r.task.dueAt, s.due + DAY);
  assert.ok(r.task.doneAt <= Date.now());
});

test('finishing a recurring task ends it, and reopening brings it back as it was', async () => {
  const s = await withTask({ repeatUnit: 'day' });
  await s.toggle({ done: true, dueAt: s.due });
  const end = { done: true, finish: true, dueAt: s.due }; // from a device that has not seen the tick
  let r = await s.toggle(end);
  assert.deepEqual([r.status, r.unchanged, r.recurring], [200, false, false]);
  assert.deepEqual([r.task.done, r.task.dueAt, r.task.repeatUnit], [true, s.due + DAY, 'day']);
  assert.equal((await s.toggle(end)).unchanged, true, 'already ended on another device');
  assert.equal((await s.toggle({ done: true, dueAt: s.due + DAY })).unchanged, true, 'no more periods to tick');
  assert.equal((await s.completions()).length, 1, 'only real ticks count');

  r = await s.toggle({ done: false, dueAt: s.due + DAY });
  assert.deepEqual([r.task.done, r.task.dueAt, r.task.streak], [false, s.due + DAY, 1]);

  r = await s.toggle({ done: true, finish: true, dueAt: s.due + DAY }); // "Hoàn tác" of the reopening
  assert.deepEqual([r.task.done, r.task.dueAt], [true, s.due + DAY], 'ended again, on the same period');
  assert.equal((await s.completions()).length, 1);
  await s.toggle({ done: false, dueAt: s.due + DAY });
  assert.equal((await s.toggle({ done: true, dueAt: s.due + DAY })).task.dueAt, s.due + 2 * DAY, 'and it repeats again');
});

test('older clients that send no body still toggle and undo', async () => {
  const s = await withTask({ repeatUnit: 'day' });
  assert.equal((await s.toggle()).task.dueAt, s.due + DAY);
  assert.equal((await s.undo()).task.dueAt, s.due);
  const once = await withTask({});
  assert.equal((await once.toggle()).task.done, true);
  assert.equal((await once.toggle()).task.done, false);
});
