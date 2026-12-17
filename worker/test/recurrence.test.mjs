import { test } from 'node:test';
import assert from 'node:assert/strict';
import { step, nextDue } from '../src/recurrence.js';

const DAY = 864e5;
test('day/week steps', () => {
  assert.equal(step(0, 'day', 2), 2 * DAY);
  assert.equal(step(0, 'week', 1), 7 * DAY);
});
test('month clamps to last day', () => {
  const jan31 = Date.UTC(2027, 0, 31, 2);
  assert.equal(new Date(step(jan31, 'month', 1)).toISOString(), '2027-02-28T02:00:00.000Z');
});
test('month respects tz offset (VN 1st 06:00 = UTC prev day 23:00)', () => {
  const t = Date.UTC(2027, 0, 31, 23); // 2027-02-01 06:00 +07
  const n = step(t, 'month', 1, 420);
  assert.equal(new Date(n).toISOString(), '2027-02-28T23:00:00.000Z'); // 2027-03-01 06:00 +07
});
test('nextDue skips missed periods', () => {
  assert.equal(nextDue(0, 'day', 1, 5.5 * DAY), 6 * DAY);
  assert.equal(nextDue(10 * DAY, 'day', 1, 0), 11 * DAY);
});
test('monthly anchor day does not drift after a short month', () => {
  let t = Date.UTC(2027, 0, 31, 2); // 31/01
  t = step(t, 'month', 1, 0, 31);
  assert.equal(new Date(t).toISOString().slice(0, 10), '2027-02-28');
  t = step(t, 'month', 1, 0, 31);
  assert.equal(new Date(t).toISOString().slice(0, 10), '2027-03-31');
});
