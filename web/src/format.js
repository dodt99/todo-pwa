import { WEEKDAYS, deadline } from '../../shared/recurrence.js';

export const UNIT_LABEL = { day: 'ngày', week: 'tuần', month: 'tháng' };
export const WEEKDAY_LABEL = { 0: 'CN', 1: 'T2', 2: 'T3', 3: 'T4', 4: 'T5', 5: 'T6', 6: 'T7' };
export const WEEKDAY_NAME = {
  0: 'Chủ nhật',
  1: 'Thứ hai',
  2: 'Thứ ba',
  3: 'Thứ tư',
  4: 'Thứ năm',
  5: 'Thứ sáu',
  6: 'Thứ bảy',
};
export const PRIORITY = [
  { value: 0, label: 'Bình thường' },
  { value: 1, label: 'Quan trọng', mark: '!' },
  { value: 2, label: 'Khẩn cấp', mark: '!!' },
];
export const REMIND_OPTIONS = [
  ['', 'Không nhắc'],
  ['0', 'Đúng giờ hạn'],
  ['5', '5 phút trước'],
  ['15', '15 phút trước'],
  ['60', '1 giờ trước'],
  ['180', '3 giờ trước'],
  ['1440', '1 ngày trước'],
];

/** All-day deadlines notify at this hour, on the day or a day before. */
export const ALL_DAY_TIME = '09:00';
export const ALL_DAY_REMIND_OPTIONS = [
  ['', 'Không nhắc'],
  ['0', '9:00 trong ngày'],
  ['1440', '9:00 hôm trước'],
];

export const tzOffset = () => -new Date().getTimezoneOffset();

export function toInputValue(ms) {
  if (ms == null) return '';
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}

/** Suggested deadline when one is switched on: this evening, or tomorrow morning once it is late. */
export function defaultDue(now = new Date()) {
  const evening = now.getHours() < 17;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + (evening ? 0 : 1), evening ? 18 : 9).getTime();
}

/** When a task (or a past period of one) becomes late; null without a deadline. */
export const lateAfter = (t) => (t.dueAt == null ? null : deadline(t.dueAt, t.allDay, tzOffset()));
export const isOverdue = (t, now) => !t.done && t.dueAt != null && lateAfter(t) < now;

/** `date` ("2026-12-23") itself, or the first day after it whose weekday is in the bitmask. */
export function firstOnWeekdays(date, mask) {
  const d = new Date(date); // midnight UTC
  for (let k = 0; k < 7 && !(mask & (1 << d.getUTCDay())); k++) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
/** Calendar days from today to `ms`: 0 = today, 1 = tomorrow, -1 = yesterday. */
const daysFromNow = (ms) => Math.round((startOfDay(new Date(ms)) - startOfDay(new Date())) / 864e5);

// Made once: creating a formatter is slow, and every row in the list needs them.
const time = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' });
const DAY_PARTS = { weekday: 'short', day: '2-digit', month: '2-digit' };
const day = new Intl.DateTimeFormat('vi-VN', DAY_PARTS);
const dayWithYear = new Intl.DateTimeFormat('vi-VN', { ...DAY_PARTS, year: 'numeric' });

export const formatTime = (ms) => time.format(ms);

/** "Hôm nay 18:00", "CN, 27/12 18:00"; without the time for an all-day deadline. */
export function formatDue(ms, allDay) {
  const at = allDay ? '' : ` ${formatTime(ms)}`;
  const days = daysFromNow(ms);
  if (days === 0) return `Hôm nay${at}`;
  if (days === 1) return `Ngày mai${at}`;
  if (days === -1) return `Hôm qua${at}`;
  const sameYear = new Date(ms).getFullYear() === new Date().getFullYear();
  return `${(sameYear ? day : dayWithYear).format(ms)}${at}`;
}

const DUE_GROUPS = [
  { key: 'late', title: 'Quá hạn' },
  { key: 'today', title: 'Hôm nay', timeOnly: true },
  { key: 'tomorrow', title: 'Ngày mai', timeOnly: true },
  { key: 'week', title: '7 ngày tới' },
  { key: 'later', title: 'Sau đó' },
  { key: 'none', title: 'Không có hạn' },
];
function dueGroup(t, now) {
  if (t.dueAt == null) return 'none';
  if (lateAfter(t) < now) return 'late';
  const days = daysFromNow(t.dueAt);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  return days <= 7 ? 'week' : 'later';
}

/** Splits sorted open tasks into titled groups, by deadline or by priority. Empty groups are left out. */
export function groupTasks(tasks, sortBy, now) {
  const groups =
    sortBy === 'priority'
      ? [...PRIORITY].reverse().map((p) => ({ key: `p${p.value}`, title: p.label }))
      : DUE_GROUPS;
  const keyOf = (t) => (sortBy === 'priority' ? `p${t.priority || 0}` : dueGroup(t, now));
  const byKey = new Map(groups.map((g) => [g.key, { ...g, tasks: [] }]));
  for (const t of tasks) byKey.get(keyOf(t)).tasks.push(t);
  return [...byKey.values()].filter((g) => g.tasks.length);
}

/** "21/12 18:00", or "21/12" for a whole day (adds the year when it is not this year). */
export function formatDate(ms, allDay) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  const year = d.getFullYear() !== new Date().getFullYear() ? `/${d.getFullYear()}` : '';
  const at = allDay ? '' : ` ${p(d.getHours())}:${p(d.getMinutes())}`;
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}${year}${at}`;
}

export function describeRepeat(t) {
  const n = t.repeatEvery || 1;
  if (t.repeatUnit === 'week' && t.repeatDays) {
    const days = WEEKDAYS.filter((d) => t.repeatDays & (1 << d)).map((d) => WEEKDAY_LABEL[d]).join(', ');
    return n > 1 ? `${days} · mỗi ${n} tuần` : days;
  }
  return n > 1 ? `Mỗi ${n} ${UNIT_LABEL[t.repeatUnit]}` : `Hằng ${UNIT_LABEL[t.repeatUnit]}`;
}

/** Lowercase, accents stripped: "Đóng Tiền" -> "dong tien". For search. */
export const fold = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
