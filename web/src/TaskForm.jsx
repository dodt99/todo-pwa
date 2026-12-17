import { useEffect, useState } from 'preact/hooks';
import { api } from './api.js';
import { WEEKDAYS, localWeekday } from '../../shared/recurrence.js';
import {
  UNIT_LABEL,
  WEEKDAY_LABEL,
  PRIORITY,
  REMIND_OPTIONS,
  toInputValue,
  tzOffset,
  formatDate,
} from './format.js';

export function TaskForm({ task, allTags, onSave, onClose }) {
  const [title, setTitle] = useState(task.title || '');
  const [notes, setNotes] = useState(task.notes || '');
  const [due, setDue] = useState(toInputValue(task.dueAt));
  const [repeatUnit, setRepeatUnit] = useState(task.repeatUnit || '');
  const [repeatEvery, setRepeatEvery] = useState(task.repeatEvery || 1);
  const [repeatDays, setRepeatDays] = useState(task.repeatDays || 0);
  const [remind, setRemind] = useState(task.remindBefore != null ? String(task.remindBefore) : task.id ? '' : '60');
  const [priority, setPriority] = useState(task.priority || 0);
  const [tags, setTags] = useState(task.tags || []);
  const [tagInput, setTagInput] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState(null);

  const synced = typeof task.id === 'number';
  useEffect(() => {
    if (synced && task.repeatUnit) {
      api(`/tasks/${task.id}/history`)
        .then(setHistory)
        .catch(() => {});
    }
  }, []);

  const toggleDay = (d) => setRepeatDays((m) => m ^ (1 << d));

  const changeUnit = (unit) => {
    setRepeatUnit(unit);
    // Start the weekday picker on the due date's weekday.
    if (unit === 'week' && !repeatDays && due) setRepeatDays(1 << localWeekday(new Date(due).getTime(), tzOffset()));
  };

  const addTag = (raw) => {
    const tag = raw.replace(/[,#]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (tag && !tags.some((t) => t.toLowerCase() === tag.toLowerCase()) && tags.length < 10) setTags([...tags, tag]);
    setTagInput('');
  };

  const submit = async (e) => {
    e.preventDefault();
    if (repeatUnit && !due) return setError('Việc định kỳ cần có hạn (lần đầu tiên)');
    const pendingTag = tagInput.trim();
    setSaving(true);
    await onSave({
      title,
      notes,
      dueAt: due ? new Date(due).getTime() : null,
      repeatUnit: repeatUnit || null,
      repeatEvery: Number(repeatEvery) || 1,
      repeatDays: repeatUnit === 'week' && repeatDays ? repeatDays : null,
      remindBefore: due && remind !== '' ? Number(remind) : null,
      priority: Number(priority),
      tags: pendingTag ? [...tags, pendingTag] : tags,
    });
    setSaving(false);
  };

  const suggestions = allTags.filter((t) => !tags.some((x) => x.toLowerCase() === t.toLowerCase()));

  return (
    <div class="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form class="sheet" onSubmit={submit}>
        <h2>{task.id ? 'Sửa việc' : 'Việc mới'}</h2>
        <label>
          Tiêu đề
          <input value={title} onInput={(e) => setTitle(e.target.value)} required maxLength={200} autofocus />
        </label>
        <label>
          Ghi chú
          <textarea rows={3} value={notes} onInput={(e) => setNotes(e.target.value)} />
        </label>
        <label>
          Hạn
          <div class="row">
            <input type="datetime-local" value={due} onInput={(e) => setDue(e.target.value)} />
            {due && (
              <button type="button" class="ghost" onClick={() => setDue('')} aria-label="Bỏ hạn">
                ✕
              </button>
            )}
          </div>
        </label>
        <div class="grid2">
          <label>
            Nhắc
            <select value={remind} onChange={(e) => setRemind(e.target.value)} disabled={!due}>
              {REMIND_OPTIONS.map(([v, l]) => (
                <option value={v}>{l}</option>
              ))}
            </select>
          </label>
          <label>
            Ưu tiên
            <select value={priority} onChange={(e) => setPriority(e.target.value)}>
              {PRIORITY.map((p) => (
                <option value={p.value}>{p.label}</option>
              ))}
            </select>
          </label>
        </div>
        <div class="grid2">
          <label>
            Lặp lại
            <select value={repeatUnit} onChange={(e) => changeUnit(e.target.value)}>
              <option value="">Không lặp</option>
              <option value="day">Theo ngày</option>
              <option value="week">Theo tuần</option>
              <option value="month">Theo tháng</option>
            </select>
          </label>
          {repeatUnit && (
            <label>
              Mỗi
              <div class="row">
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={repeatEvery}
                  onInput={(e) => setRepeatEvery(e.target.value)}
                />
                <span class="muted">{UNIT_LABEL[repeatUnit]}</span>
              </div>
            </label>
          )}
        </div>
        {repeatUnit === 'week' && (
          <div class="field">
            <span class="label">Vào các thứ</span>
            <div class="weekdays">
              {WEEKDAYS.map((d) => (
                <button
                  type="button"
                  class={repeatDays & (1 << d) ? 'on' : ''}
                  aria-pressed={!!(repeatDays & (1 << d))}
                  onClick={() => toggleDay(d)}
                >
                  {WEEKDAY_LABEL[d]}
                </button>
              ))}
            </div>
            {!repeatDays && <p class="hint">Không chọn thứ nào: lặp đúng thứ của hạn đầu tiên.</p>}
          </div>
        )}
        <div class="field">
          <span class="label">Nhãn</span>
          <div class="tags-edit">
            {tags.map((t) => (
              <button type="button" class="tag active" onClick={() => setTags(tags.filter((x) => x !== t))}>
                #{t} ✕
              </button>
            ))}
            <input
              class="tag-input"
              placeholder="Thêm nhãn…"
              value={tagInput}
              onInput={(e) => (e.target.value.includes(',') ? addTag(e.target.value) : setTagInput(e.target.value))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && tagInput.trim()) {
                  e.preventDefault();
                  addTag(tagInput);
                }
              }}
            />
          </div>
          {suggestions.length > 0 && (
            <div class="tags-suggest">
              {suggestions.slice(0, 12).map((t) => (
                <button type="button" class="tag" onClick={() => addTag(t)}>
                  + #{t}
                </button>
              ))}
            </div>
          )}
        </div>

        {history && (
          <div class="history">
            <div class="row">
              <strong>🔥 Chuỗi {history.streak} kỳ</strong>
              <span class="muted">· đã làm {history.total} lần</span>
            </div>
            {history.completions.length > 0 && (
              <ul>
                {history.completions.slice(0, 10).map((c) => (
                  <li>
                    Kỳ {formatDate(c.dueAt)} — xong {formatDate(c.completedAt)}
                    {c.completedAt > c.dueAt ? <span class="overdue"> (trễ)</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {error && <p class="error">{error}</p>}
        <div class="row end">
          <button type="button" class="ghost" onClick={onClose}>
            Huỷ
          </button>
          <button class="primary" disabled={saving}>
            Lưu
          </button>
        </div>
      </form>
    </div>
  );
}
