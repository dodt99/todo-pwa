import { useEffect, useRef } from 'preact/hooks';
import { EASE, reducedMotion } from './motion.js';

const OPEN_MS = 480;
const CLOSE_MS = 320;

/**
 * An iOS-style sheet on top of the page: slides up, can be dragged down by its header to close.
 * `children` may be a function that gets `close`, which plays the closing animation before `onClose`.
 * `confirmClose` is asked before a swipe, a tap outside or Escape closes the sheet.
 */
export function Sheet({ title, left, right, onClose, onSubmit, confirmClose, closeRef, children }) {
  const dialog = useRef();
  const panel = useRef();
  const drag = useRef(null);
  const closing = useRef(false);

  const centered = () => matchMedia('(min-width: 700px)').matches;
  const hiddenFrame = () => (centered() ? { opacity: 0, transform: 'scale(0.96)' } : { transform: 'translateY(100%)' });

  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    document.documentElement.classList.add('sheet-open');
    if (!reducedMotion()) panel.current.animate([hiddenFrame(), { opacity: 1, transform: 'none' }], { duration: OPEN_MS, easing: EASE });
    return () => {
      document.documentElement.classList.remove('sheet-open');
      if (el.open) el.close();
    };
  }, []);

  const close = () => {
    if (closing.current) return;
    closing.current = true;
    if (reducedMotion()) return onClose();
    dialog.current.classList.add('closing');
    // Starts from wherever the finger left the sheet.
    const from = { opacity: 1, transform: panel.current.style.transform || 'none' };
    const out = panel.current.animate([from, hiddenFrame()], { duration: CLOSE_MS, easing: EASE, fill: 'forwards' });
    out.onfinish = out.oncancel = onClose;
  };
  if (closeRef) closeRef.current = close;

  const dismiss = () => {
    if (confirmClose && !confirmClose()) return false;
    close();
    return true;
  };

  const settle = () => {
    const el = panel.current;
    const from = el.style.transform;
    el.style.transform = '';
    if (from && !reducedMotion()) el.animate([{ transform: from }, { transform: 'none' }], { duration: OPEN_MS, easing: EASE });
  };

  const onPointerDown = (e) => {
    if (e.button || centered() || e.target.closest('button')) return;
    drag.current = { y: e.clientY, last: e.clientY, at: e.timeStamp, speed: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const dt = e.timeStamp - d.at;
    if (dt > 0) d.speed = 0.6 * ((e.clientY - d.last) / dt) + 0.4 * d.speed;
    d.last = e.clientY;
    d.at = e.timeStamp;
    const dy = e.clientY - d.y;
    // Pulling up only gives a little, like the edge of a scroll view.
    panel.current.style.transform = `translateY(${dy > 0 ? dy : dy / 8}px)`;
  };
  const onPointerUp = (e) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    const dy = e.clientY - d.y;
    const wantsClose = e.type === 'pointerup' && dy > 0 && (dy > panel.current.offsetHeight * 0.35 || (d.speed > 0.5 && dy > 20));
    if (!wantsClose || !dismiss()) settle();
  };

  const Panel = onSubmit ? 'form' : 'div';
  return (
    <dialog
      ref={dialog}
      class="sheet"
      aria-label={title}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return; // e.g. a closed date picker inside the sheet
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => e.target === e.currentTarget && dismiss()}
    >
      <Panel class="sheet-panel" ref={panel} onSubmit={onSubmit}>
        <header
          class="sheet-bar"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <span class="side">{left?.(close)}</span>
          <h2>{title}</h2>
          <span class="side end">{right?.(close)}</span>
        </header>
        <div class="sheet-body">{children}</div>
      </Panel>
    </dialog>
  );
}
