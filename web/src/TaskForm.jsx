import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from './api.js';
import { WEEKDAYS, localWeekday } from '../../shared/recurrence.js';
import {
  UNIT_LABEL,
  WEEKDAY_LABEL,
  WEEKDAY_NAME,
  PRIORITY,
  REMIND_OPTIONS,
  toInputValue,
  tzOffset,
  defaultDue,
  formatDate,
  formatDue,
} from './format.js';
import { Close, Flame } from './icons.jsx';
import { Sheet } from './Sheet.jsx';
import { Group, Reveal, SelectCell, SwitchCell } from './ui.jsx';
import { usePush } from './usePush.js';

const REPEAT_OPTIONS = [
  ['', 'Không lặp'],
  ['day', 'Theo ngày'],
  ['week', 'Theo tuần'],
  ['month', 'Theo tháng'],
];

/** `onSave` resolves to true once the task is stored; `saveError` is shown when it was not. */
export function TaskForm({ task, userId, allTags, saveError, onSave, onDelete, onClose }) {
  const [title, setTitle] = useState(task.title || '');
  const [notes, setNotes] = useState(task.notes || '');
  const [hasDue, setHasDue] = useState(task.dueAt != null);
  const [due, setDue] = useState(() => toInputValue(task.dueAt ?? defaultDue()));
  const [repeatUnit, setRepeatUnit] = useState(task.repeatUnit || '');
  const [repeatEvery, setRepeatEvery] = useState(task.repeatEvery || 1);
  const [repeatDays, setRepeatDays] = useState(task.repeatDays || 0);
  const [remind, setRemind] = useState(task.remindBefore != null ? String(task.remindBefore) : task.id ? '' : '60');
  const [priority, setPriority] = useState(task.priority || 0);
  const [tags, setTags] = useState(task.tags || []);
  const [tagInput, setTagInput] = useState('');
  const [pushError, setPushError] = useState('');
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState(null);
  const push = usePush(userId, setPushError);
  const close = useRef();
  const notesBox = useRef();

  const synced = typeof task.id === 'number';
  useEffect(() => {
    if (synced && task.repeatUnit) {
      api(`/tasks/${task.id}/history`)
        .then(setHistory)
        .catch(() => {});
    }
  }, []);

  // The notes field grows with its text.
  useLayoutEffect(() => {
    const el = notesBox.current;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [notes]);

  const toggleDay = (d) => setRepeatDays((m) => m ^ (1 << d));

  const changeHasDue = (on) => {
    setHasDue(on);
    if (!on) setRepeatUnit(''); // repeating needs a first deadline
  };

  const changeUnit = (unit) => {
    setRepeatUnit(unit);
    if (unit) setHasDue(true);
    // Start the weekday picker on the due date's weekday.
    if (unit === 'week' && !repeatDays) setRepeatDays(1 << localWeekday(new Date(due).getTime(), tzOffset()));
  };

  const addTag = (raw) => {
    const tag = raw.replace(/[,#]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (tag && !tags.some((t) => t.toLowerCase() === tag.toLowerCase()) && tags.length < 10) setTags([...tags, tag]);
    setTagInput('');
  };

  const fields = () => {
    const pendingTag = tagInput.trim();
    return {
      title,
      notes,
      dueAt: hasDue ? new Date(due).getTime() : null,
      repeatUnit: repeatUnit || null,
      repeatEvery: Number(repeatEvery) || 1,
      repeatDays: repeatUnit === 'week' && repeatDays ? repeatDays : null,
      remindBefore: hasDue && remind !== '' ? Number(remind) : null,
      priority: Number(priority),
      tags: pendingTag ? [...tags, pendingTag] : tags,
    };
  };
  const initial = useRef(null);
  initial.current ??= JSON.stringify(fields());
  const discardOk = () => JSON.stringify(fields()) === initial.current || confirm('Bỏ những thay đổi chưa lưu?');

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    if (await onSave(fields())) close.current();
    else setSaving(false);
  };

  const suggestions = allTags.filter((t) => !tags.some((x) => x.toLowerCase() === t.toLowerCase()));
  const willNotify = hasDue && (remind !== '' || !!repeatUnit);

  return (
    <Sheet
      title={task.id ? 'Chi tiết' : 'Việc mới'}
      onClose={onClose}
      onSubmit={submit}
      confirmClose={discardOk}
      closeRef={close}
      left={(dismiss) => (
        <button type="button" class="text-btn" onClick={dismiss}>
          Huỷ
        </button>
      )}
      right={() => (
        <button class="text-btn strong" disabled={saving || !title.trim()}>
          Lưu
        </button>
      )}
    >
      {saveError && (
        <p class="error" role="alert">
          {saveError}
        </p>
      )}

      <Group>
        <input
          class="cell-field title-field"
          placeholder="Tiêu đề"
          aria-label="Tiêu đề"
          value={title}
          onInput={(e) => setTitle(e.target.value)}
          required
          maxLength={200}
          autofocus={!task.id}
          enterkeyhint="done"
        />
        <textarea
          ref={notesBox}
          class="cell-field"
          placeholder="Ghi chú"
          aria-label="Ghi chú"
          rows={2}
          value={notes}
          onInput={(e) => setNotes(e.target.value)}
        />
      </Group>

      <Group
        note={
          willNotify &&
          push.on === false && (
            <>
              {pushError || 'Thông báo đang tắt trên máy này.'}{' '}
              <button type="button" class="inline-link" onClick={push.toggle} disabled={push.busy}>
                Bật thông báo
              </button>
            </>
          )
        }
      >
        <SwitchCell
          label="Hạn"
          detail={hasDue && formatDue(new Date(due).getTime())}
          checked={hasDue}
          onChange={changeHasDue}
        />
        <Reveal open={hasDue}>
          <div class="cell">
            <input
              type="datetime-local"
              class="datetime"
              aria-label="Ngày giờ hạn"
              value={due}
              onInput={(e) => (e.target.value ? setDue(e.target.value) : changeHasDue(false))}
            />
          </div>
          <SelectCell label="Nhắc" value={remind} options={REMIND_OPTIONS} onChange={setRemind} />
        </Reveal>
        <SelectCell label="Lặp lại" value={repeatUnit} options={REPEAT_OPTIONS} onChange={changeUnit} />
        <Reveal open={!!repeatUnit}>
          <label class="cell">
            <span class="cell-label">Mỗi</span>
            <span class="cell-value">
              <input
                type="number"
                class="number"
                inputMode="numeric"
                min={1}
                max={365}
                disabled={!repeatUnit}
                value={repeatEvery}
                onInput={(e) => setRepeatEvery(e.target.value)}
              />
              {UNIT_LABEL[repeatUnit]}
            </span>
          </label>
        </Reveal>
        <Reveal open={repeatUnit === 'week'}>
          <div class="cell weekdays" role="group" aria-label="Lặp vào các thứ">
            {WEEKDAYS.map((d) => (
              <button
                type="button"
                aria-pressed={!!(repeatDays & (1 << d))}
                aria-label={WEEKDAY_NAME[d]}
                onClick={() => toggleDay(d)}
              >
                {WEEKDAY_LABEL[d]}
              </button>
            ))}
          </div>
          {!repeatDays && <p class="note inside">Chưa chọn thứ nào: lặp đúng thứ của hạn đầu tiên.</p>}
        </Reveal>
      </Group>

      <Group>
        <SelectCell
          label="Ưu tiên"
          value={priority}
          options={PRIORITY.map((p) => [p.value, p.label])}
          onChange={setPriority}
        />
      </Group>

      <Group>
        <div class="cell tags-edit">
          {tags.map((t) => (
            <button
              type="button"
              class="tag active"
              onClick={() => setTags(tags.filter((x) => x !== t))}
              aria-label={`Bỏ nhãn ${t}`}
            >
              #{t}
              <Close size={12} />
            </button>
          ))}
          <input
            placeholder="Thêm nhãn"
            aria-label="Thêm nhãn"
            value={tagInput}
            enterkeyhint="done"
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
          <div class="cell tags-suggest">
            {suggestions.slice(0, 12).map((t) => (
              <button type="button" class="tag" onClick={() => addTag(t)} aria-label={`Thêm nhãn ${t}`}>
                #{t}
              </button>
            ))}
          </div>
        )}
      </Group>

      {history && (
        <Group label="Lịch sử">
          <div class="cell">
            <span class="cell-label">Chuỗi liên tiếp</span>
            <span class="cell-value">
              <Flame size={16} />
              {history.streak} kỳ
            </span>
          </div>
          <div class="cell">
            <span class="cell-label">Đã làm</span>
            <span class="cell-value">{history.total} lần</span>
          </div>
          {history.completions.slice(0, 10).map((c) => (
            <div class="cell past">
              <span class="cell-label">Kỳ {formatDate(c.dueAt)}</span>
              <span class={`cell-value ${c.completedAt > c.dueAt ? 'late' : ''}`}>
                {c.completedAt > c.dueAt ? 'Trễ, xong' : 'Xong'} {formatDate(c.completedAt)}
              </span>
            </div>
          ))}
        </Group>
      )}

      {task.id && (
        <Group>
          <button
            type="button"
            class="cell tap danger"
            disabled={saving}
            onClick={() => {
              close.current();
              onDelete(task);
            }}
          >
            Xoá việc
          </button>
        </Group>
      )}
    </Sheet>
  );
}
