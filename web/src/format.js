import { WEEKDAYS } from '../../shared/recurrence.js';

export const UNIT_LABEL = { day: 'ngày', week: 'tuần', month: 'tháng' };
export const WEEKDAY_LABEL = { 0: 'CN', 1: 'T2', 2: 'T3', 3: 'T4', 4: 'T5', 5: 'T6', 6: 'T7' };
export const PRIORITY = [
  { value: 0, label: 'Bình thường' },
  { value: 1, label: 'Quan trọng', chip: '! Quan trọng', cls: 'amber' },
  { value: 2, label: 'Khẩn cấp', chip: '‼ Khẩn', cls: 'red' },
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

export const tzOffset = () => -new Date().getTimezoneOffset();

export function toInputValue(ms) {
  if (ms == null) return '';
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}

export function formatDue(ms) {
  const d = new Date(ms);
  const now = new Date();
  const time = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOfDay(d) - startOfDay(now)) / 864e5);
  if (days === 0) return `Hôm nay ${time}`;
  if (days === 1) return `Ngày mai ${time}`;
  if (days === -1) return `Hôm qua ${time}`;
  const opts = { weekday: 'short', day: '2-digit', month: '2-digit' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return `${d.toLocaleDateString('vi-VN', opts)} ${time}`;
}

/** "21/12 18:00" (adds the year when it is not this year). */
export function formatDate(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  const year = d.getFullYear() !== new Date().getFullYear() ? `/${d.getFullYear()}` : '';
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}${year} ${p(d.getHours())}:${p(d.getMinutes())}`;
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
