// Recurrence rules, shared by the Worker (source of truth) and the web app (offline preview).
// A rule is { unit: 'day'|'week'|'month', every: N, anchorDay?: 1-31, days?: bitmask }.
// `days` (weekly only) has bit d set for JS weekday d (0 = Sunday … 6 = Saturday).
// `tz` is the user's offset in minutes east of UTC; it decides what "day" and "week" mean.

const DAY = 24 * 3600 * 1000;

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0]; // display order: Mon … Sun

/** Day of month of `ms` in a timezone given as minutes east of UTC. */
export function localDay(ms, tz = 0) {
  return new Date(ms + tz * 60000).getUTCDate();
}

/** JS weekday (0 = Sunday) of `ms` in the given timezone. */
export function localWeekday(ms, tz = 0) {
  return new Date(ms + tz * 60000).getUTCDay();
}

function stepWeekdays(dueAt, n, tz, mask) {
  const dow = localWeekday(dueAt, tz);
  const mondayIndex = (dow + 6) % 7; // Mon = 0 … Sun = 6
  // A later selected day in the same week?
  for (let k = 1; mondayIndex + k <= 6; k++) {
    if (mask & (1 << ((dow + k) % 7))) return dueAt + k * DAY;
  }
  // Otherwise the first selected day of the week N weeks on.
  const monday = dueAt + (7 - mondayIndex + (n - 1) * 7) * DAY;
  for (let k = 0; k < 7; k++) {
    if (mask & (1 << ((1 + k) % 7))) return monday + k * DAY;
  }
  return dueAt + n * 7 * DAY; // unreachable with a non-empty mask
}

/**
 * Next occurrence after `dueAt`.
 * Month steps land on `anchorDay` (the original day of month), clamped to the month's length:
 * 31 Jan -> 28 Feb -> 31 Mar. Weekly steps with `days` visit each selected weekday.
 */
export function step(dueAt, rule, tz = 0) {
  const n = Math.max(1, rule.every | 0);
  if (rule.unit === 'day') return dueAt + n * DAY;
  if (rule.unit === 'week') {
    const mask = rule.days & 127;
    return mask ? stepWeekdays(dueAt, n, tz, mask) : dueAt + n * 7 * DAY;
  }
  if (rule.unit === 'month') {
    const shift = tz * 60000;
    const d = new Date(dueAt + shift);
    const day = rule.anchorDay || d.getUTCDate();
    const target = new Date(d);
    target.setUTCDate(1);
    target.setUTCMonth(target.getUTCMonth() + n);
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(day, lastDay));
    return target.getTime() - shift;
  }
  throw new Error(`bad repeat unit ${rule.unit}`);
}

/** First occurrence strictly after `now` (skips missed periods), at least one step ahead of dueAt. */
export function nextDue(dueAt, rule, now = Date.now(), tz = 0) {
  let next = step(dueAt, rule, tz);
  let guard = 0;
  while (next <= now && guard++ < 10000) next = step(next, rule, tz);
  return next;
}

/**
 * Number of periods in a row completed without skipping one.
 * `completedDues` are the due times of past completions, newest first. Each must be the
 * occurrence right before the next one. If the current period has already run out (its next
 * occurrence is in the past), the streak is broken.
 */
export function streak(dueAt, rule, completedDues, now = Date.now(), tz = 0) {
  if (!rule?.unit || dueAt == null || completedDues.length === 0) return 0;
  if (step(dueAt, rule, tz) <= now) return 0;
  let count = 0;
  let expect = dueAt;
  for (const d of completedDues) {
    if (step(d, rule, tz) !== expect) break;
    count++;
    expect = d;
  }
  return count;
}
