const DAY = 24 * 3600 * 1000;

/** Day of month of `ms` in a timezone given as minutes east of UTC. */
export function localDay(ms, tzOffsetMin = 0) {
  return new Date(ms + tzOffsetMin * 60000).getUTCDate();
}

/**
 * Next occurrence after `dueAt`. Month steps land on `anchorDay` (the original day of month),
 * clamped to the month's length: 31 Jan -> 28 Feb -> 31 Mar.
 */
export function step(dueAt, unit, every, tzOffsetMin = 0, anchorDay = null) {
  const n = Math.max(1, every | 0);
  if (unit === 'day') return dueAt + n * DAY;
  if (unit === 'week') return dueAt + n * 7 * DAY;
  if (unit === 'month') {
    // Shift into the user's timezone so "day of month" is the user's local day.
    const shift = tzOffsetMin * 60000;
    const d = new Date(dueAt + shift);
    const day = anchorDay || d.getUTCDate();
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
export function nextDue(dueAt, unit, every, now = Date.now(), tzOffsetMin = 0, anchorDay = null) {
  let next = step(dueAt, unit, every, tzOffsetMin, anchorDay);
  let guard = 0;
  while (next <= now && guard++ < 10000) next = step(next, unit, every, tzOffsetMin, anchorDay);
  return next;
}
