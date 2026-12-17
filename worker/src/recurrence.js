const DAY = 24 * 3600 * 1000;

/** Next occurrence after `dueAt` for a repeat rule. Month steps clamp to the last day (Jan 31 -> Feb 28). */
export function step(dueAt, unit, every, tzOffsetMin = 0) {
  const n = Math.max(1, every | 0);
  if (unit === 'day') return dueAt + n * DAY;
  if (unit === 'week') return dueAt + n * 7 * DAY;
  if (unit === 'month') {
    // Shift into the user's timezone so "day of month" is the user's local day.
    const shift = tzOffsetMin * 60000;
    const d = new Date(dueAt + shift);
    const day = d.getUTCDate();
    const target = new Date(d);
    target.setUTCDate(1);
    target.setUTCMonth(target.getUTCMonth() + n);
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(day, lastDay));
    return target.getTime() - shift;
  }
  throw new Error(`bad repeat unit ${unit}`);
}

/** First occurrence strictly after `now` (skips missed periods), at least one step ahead of dueAt. */
export function nextDue(dueAt, unit, every, now = Date.now(), tzOffsetMin = 0) {
  let next = step(dueAt, unit, every, tzOffsetMin);
  let guard = 0;
  while (next <= now && guard++ < 10000) next = step(next, unit, every, tzOffsetMin);
  return next;
}
