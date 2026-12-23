import { Component } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { PRIORITY, formatDate, formatDue, formatTime, describeRepeat, isOverdue, lateAfter } from './format.js';
import { Clock, Flame, Repeat, Tick, Trash } from './icons.jsx';
import { EASE, reducedMotion } from './motion.js';

const ACTION_WIDTH = 84;
const SETTLE_MS = 380;

/** Swipe left to uncover "Xoá"; a long or fast swipe deletes right away. Touch and pen only. */
function useSwipe(onDelete) {
  const row = useRef();
  const content = useRef();
  const touch = useRef(null);
  const offset = useRef(0);

  const moveTo = (x, animate) => {
    offset.current = x;
    const el = content.current;
    el.style.transition = animate && !reducedMotion() ? `transform ${SETTLE_MS}ms ${EASE}` : '';
    el.style.transform = x ? `translateX(${x}px)` : '';
    if (x) row.current.dataset.swiped = '';
    else if (!el.style.transition) delete row.current.dataset.swiped;
  };

  const close = () => {
    document.removeEventListener('pointerdown', outside.current, true);
    if (content.current) moveTo(0, true);
  };
  // Touching anything else closes the row again. Kept across renders so it can be removed.
  const outside = useRef(null);
  outside.current ??= (e) => !row.current?.contains(e.target) && close();
  useEffect(() => () => document.removeEventListener('pointerdown', outside.current, true), []);

  const start = (e) => {
    if (e.pointerType === 'mouse') return;
    touch.current = { x: e.clientX, y: e.clientY, from: offset.current, last: e.clientX, at: e.timeStamp, speed: 0, active: false };
  };
  const move = (e) => {
    const t = touch.current;
    if (!t) return;
    const dx = e.clientX - t.x;
    if (!t.active) {
      if (Math.abs(e.clientY - t.y) > 10) touch.current = null;
      if (Math.abs(dx) < 10 || !touch.current) return;
      t.active = true;
      t.x = e.clientX; // start from here, without a jump
      content.current.setPointerCapture(e.pointerId);
      return;
    }
    const dt = e.timeStamp - t.at;
    if (dt > 0) t.speed = 0.6 * ((e.clientX - t.last) / dt) + 0.4 * t.speed;
    t.last = e.clientX;
    t.at = e.timeStamp;
    const x = t.from + dx;
    moveTo(x > 0 ? x / 6 : x, false);
  };
  const end = (e) => {
    const t = touch.current;
    touch.current = null;
    if (!t?.active) return;
    const x = offset.current;
    const width = content.current.offsetWidth;
    if (e.type === 'pointerup' && (x < -width * 0.55 || (t.speed < -1.1 && x < -ACTION_WIDTH))) {
      moveTo(-width, true);
      setTimeout(onDelete, reducedMotion() ? 0 : 160);
    } else if (e.type === 'pointerup' && (x < -ACTION_WIDTH / 2 || t.speed < -0.4) && t.speed < 0.3) {
      moveTo(-ACTION_WIDTH, true);
      document.addEventListener('pointerdown', outside.current, true);
    } else {
      close();
    }
  };

  return {
    row,
    content,
    handlers: {
      onPointerDown: start,
      onPointerMove: move,
      onPointerUp: end,
      onPointerCancel: end,
      onTransitionEnd: () => {
        if (!offset.current) delete row.current.dataset.swiped;
      },
      // With "Xoá" showing, a tap on the row only closes it.
      onClickCapture: (e) => {
        if (!offset.current) return;
        e.stopPropagation();
        close();
      },
    },
  };
}

/**
 * `checked` is what the round box shows; it runs ahead of the task itself while a tick is saved.
 * `timeOnly`: the heading above already names the day. `actions`: { toggle, edit, remove }.
 */
function Row({ task: t, checked, timeOnly, now, busy, actions }) {
  const swipe = useSwipe(() => actions.remove(t));
  const overdue = isOverdue(t, now);
  const soon = !t.done && !overdue && t.dueAt != null && lateAfter(t) - now < 24 * 3600e3;
  const recurring = !!t.repeatUnit;
  const prio = PRIORITY[t.priority || 0];
  const tags = t.tags || [];
  const ended = t.done && recurring; // for good, so its next period no longer matters
  // With `timeOnly` the heading already says all there is to an all-day deadline.
  const showDue = t.dueAt != null && !ended && !(timeOnly && t.allDay);
  const hasMeta = showDue || recurring || t.streak >= 2 || tags.length > 0 || t._pending;
  return (
    <li class={`row ${checked ? 'done' : ''}`} data-flip={`t${t.id}`} ref={swipe.row}>
      <button class="row-delete" tabIndex={-1} aria-hidden="true" onClick={() => actions.remove(t)} disabled={busy}>
        <span>Xoá</span>
      </button>
      <div class="row-content" ref={swipe.content} {...swipe.handlers}>
        <button
          class="check"
          role="checkbox"
          aria-checked={checked}
          onClick={() => actions.toggle(t)}
          disabled={busy}
          aria-label={`${t.done ? 'Bỏ đánh dấu xong' : 'Đánh dấu xong'}: ${t.title}`}
          title={recurring && !t.done ? 'Xong lần này, chuyển sang kỳ sau' : ''}
        >
          <Tick />
        </button>
        <div
          class="row-body"
          role="button"
          tabIndex={0}
          onClick={() => actions.edit(t)}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), actions.edit(t))}
        >
          <div class="title">
            {prio.mark && !t.done && (
              <span class={`mark p${t.priority}`} role="img" aria-label={prio.label}>
                {prio.mark}
              </span>
            )}
            {t.title}
          </div>
          {t.notes && <div class="notes">{t.notes}</div>}
          {hasMeta && (
            <div class="meta">
              {showDue && (
                <span class={overdue ? 'late' : soon && !timeOnly ? 'soon' : ''}>
                  {overdue && <span class="sr">Quá hạn </span>}
                  {timeOnly ? formatTime(t.dueAt) : formatDue(t.dueAt, t.allDay)}
                </span>
              )}
              {ended && t.doneAt != null && <span>Kết thúc {formatDate(t.doneAt, true)}</span>}
              {recurring && (
                <span>
                  <Repeat size={14} />
                  {describeRepeat(t)}
                </span>
              )}
              {t.streak >= 2 && (
                <span title={`${t.streak} kỳ liên tiếp`}>
                  <Flame size={14} />
                  {t.streak}
                </span>
              )}
              {tags.map((tag) => (
                <span>#{tag}</span>
              ))}
              {t._pending && (
                <span>
                  <Clock size={13} />
                  Chờ đồng bộ
                </span>
              )}
            </div>
          )}
        </div>
        <button class="hover-delete" onClick={() => actions.remove(t)} disabled={busy} aria-label={`Xoá: ${t.title}`} title="Xoá">
          <Trash size={18} />
        </button>
      </div>
    </li>
  );
}

/** A row that only renders again when one of its props changed, so a long list stays quick. */
export class TaskItem extends Component {
  shouldComponentUpdate(next) {
    return Object.keys(next).some((k) => next[k] !== this.props[k]);
  }
  render(props) {
    return <Row {...props} />;
  }
}
