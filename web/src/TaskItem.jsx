import { PRIORITY, formatDue, describeRepeat } from './format.js';

export function TaskItem({ task: t, now, busy, onToggle, onEdit, onDelete, onTag }) {
  const overdue = !t.done && t.dueAt != null && t.dueAt < now;
  const soon = !t.done && !overdue && t.dueAt != null && t.dueAt - now < 24 * 3600e3;
  const recurring = !!t.repeatUnit;
  const prio = PRIORITY[t.priority || 0];
  return (
    <li class={`task ${t.done ? 'done' : ''} ${busy ? 'busy' : ''} prio-${t.priority || 0}`}>
      <button
        class={`check ${recurring ? 'recurring' : ''}`}
        onClick={() => onToggle(t)}
        disabled={busy}
        aria-label={t.done ? 'Bỏ đánh dấu xong' : 'Đánh dấu xong'}
        title={recurring && !t.done ? 'Xong lần này, chuyển sang kỳ sau' : ''}
      >
        {t.done ? '✓' : ''}
      </button>
      <div
        class="body"
        role="button"
        tabIndex={0}
        onClick={() => onEdit(t)}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onEdit(t))}
      >
        <div class="title">{t.title}</div>
        {t.notes && <div class="notes">{t.notes}</div>}
        <div class="meta">
          {prio.chip && !t.done && <span class={`chip ${prio.cls}`}>{prio.chip}</span>}
          {t.dueAt != null && (
            <span class={`chip ${overdue ? 'red' : soon ? 'amber' : ''}`}>
              {overdue ? 'Quá hạn · ' : ''}
              {formatDue(t.dueAt)}
            </span>
          )}
          {recurring && <span class="chip blue">🔁 {describeRepeat(t)}</span>}
          {t.streak >= 2 && <span class="chip amber">🔥 {t.streak}</span>}
          {t.remindBefore != null && !t.done && <span class="chip">🔔</span>}
          {(t.tags || []).map((tag) => (
            <span
              class="chip tagchip"
              onClick={(e) => {
                e.stopPropagation();
                onTag(tag);
              }}
            >
              #{tag}
            </span>
          ))}
          {t._pending && <span class="chip">⏳ chờ đồng bộ</span>}
        </div>
      </div>
      <button class="ghost del" onClick={() => onDelete(t)} disabled={busy} aria-label="Xoá">
        🗑
      </button>
    </li>
  );
}
