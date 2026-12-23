import { test } from 'node:test';
import assert from 'node:assert/strict';
import { step, nextDue, streak, deadline } from '../../shared/recurrence.js';

const DAY = 864e5;
const iso = (t) => new Date(t).toISOString().slice(0, 16);
// 2027-01-04 is a Monday.
const MON = Date.UTC(2027, 0, 4, 2); // 09:00 +07
const bits = (...days) => days.reduce((m, d) => m | (1 << d), 0);

test('day/week steps', () => {
  assert.equal(step(0, { unit: 'day', every: 2 }), 2 * DAY);
  assert.equal(step(0, { unit: 'week', every: 1 }), 7 * DAY);
});

test('month clamps to last day and keeps the anchor day', () => {
  let t = Date.UTC(2027, 0, 31, 2);
  t = step(t, { unit: 'month', every: 1, anchorDay: 31 });
  assert.equal(iso(t).slice(0, 10), '2027-02-28');
  t = step(t, { unit: 'month', every: 1, anchorDay: 31 });
  assert.equal(iso(t).slice(0, 10), '2027-03-31');
});

test('month respects tz offset (VN 1st 06:00 = UTC prev day 23:00)', () => {
  const t = Date.UTC(2027, 0, 31, 23); // 2027-02-01 06:00 +07
  assert.equal(iso(step(t, { unit: 'month', every: 1 }, 420)), '2027-02-28T23:00');
});

test('weekdays: Mon/Wed/Fri cycle', () => {
  const rule = { unit: 'week', every: 1, days: bits(1, 3, 5) };
  const wed = step(MON, rule, 420);
  const fri = step(wed, rule, 420);
  const nextMon = step(fri, rule, 420);
  assert.deepEqual([wed, fri, nextMon].map((t) => (t - MON) / DAY), [2, 4, 7]);
});

test('weekdays every 2 weeks skip a week after the last selected day', () => {
  const rule = { unit: 'week', every: 2, days: bits(1, 4) }; // Mon, Thu
  const thu = step(MON, rule, 420);
  const monAfter = step(thu, rule, 420);
  assert.deepEqual([(thu - MON) / DAY, (monAfter - MON) / DAY], [3, 14]);
});

test('weekdays use the local weekday (Sunday 23:00 UTC = Monday in VN)', () => {
  const sunUtc = Date.UTC(2027, 0, 3, 23); // Mon 06:00 +07
  const rule = { unit: 'week', every: 1, days: bits(1, 2) }; // Mon, Tue
  assert.equal((step(sunUtc, rule, 420) - sunUtc) / DAY, 1); // -> Tue, not Mon
});

test('nextDue skips missed periods', () => {
  assert.equal(nextDue(0, { unit: 'day', every: 1 }, 5.5 * DAY), 6 * DAY);
  assert.equal(nextDue(10 * DAY, { unit: 'day', every: 1 }, 0), 11 * DAY);
});

test('streak counts periods done without a gap', () => {
  const rule = { unit: 'day', every: 1 };
  // Due tomorrow; done today, yesterday, two days ago; then a gap.
  const now = 10 * DAY + 1;
  assert.equal(streak(11 * DAY, rule, [10 * DAY, 9 * DAY, 8 * DAY, 5 * DAY], now), 3);
  // Current period missed entirely: next occurrence already passed.
  assert.equal(streak(8 * DAY, rule, [7 * DAY], now), 0);
  assert.equal(streak(11 * DAY, rule, [], now), 0);
});

test('all-day periods last until midnight', () => {
  const TZ = 420;
  const HOUR = 3600e3;
  const daily = { unit: 'day', every: 1, allDay: true };
  assert.equal(deadline(MON, true, TZ), MON + 15 * HOUR); // 09:00 -> 24:00
  assert.equal(deadline(MON, false, TZ), MON);

  // Monday's work done on Tuesday at noon: Tuesday can still be done, though 09:00 has passed.
  assert.equal(nextDue(MON, daily, MON + DAY + 3 * HOUR, TZ), MON + DAY);
  assert.equal(nextDue(MON, { ...daily, allDay: false }, MON + DAY + 3 * HOUR, TZ), MON + 2 * DAY);
  assert.equal(nextDue(MON, daily, MON + DAY + 15 * HOUR, TZ), MON + 2 * DAY, 'Tuesday is over');
  // Every Sunday, done early (Thursday) or late that evening: the Sunday after.
  const sundays = { unit: 'week', every: 1, days: bits(0), allDay: true };
  const sunday = MON + 6 * DAY;
  assert.equal(nextDue(sunday, sundays, MON + 3 * DAY, TZ), sunday + 7 * DAY);
  assert.equal(nextDue(sunday, sundays, sunday + 14 * HOUR, TZ), sunday + 7 * DAY);

  // The streak survives until the next day is over, and removing the time from the task.
  const at18 = (day) => day + 9 * HOUR;
  const dues = [MON - DAY, at18(MON - 2 * DAY), at18(MON - 3 * DAY)];
  assert.equal(streak(MON, daily, dues, MON + DAY + 14 * HOUR, TZ), 3);
  assert.equal(streak(MON, daily, dues, MON + DAY + 15 * HOUR, TZ), 0);
});
