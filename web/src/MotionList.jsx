import { Component, createRef } from 'preact';
import { EASE, reducedMotion } from './motion.js';

const DURATION = 420;

/**
 * Animates its `data-flip="<key>"` descendants whenever a render moves, adds or removes them:
 * rows slide to their new place, new ones fade in, removed ones fade out under their neighbours.
 */
export class MotionList extends Component {
  root = createRef();
  ghosts = createRef();
  running = [];

  positions() {
    const base = this.root.current.getBoundingClientRect();
    const map = new Map();
    for (const el of this.root.current.querySelectorAll('[data-flip]')) {
      const r = el.getBoundingClientRect();
      // Rows far outside the screen are not worth animating.
      const visible = r.bottom > -200 && r.top < innerHeight + 200;
      map.set(el.dataset.flip, { el, visible, top: r.top - base.top, height: r.height });
    }
    return map;
  }

  // Runs after render but before the DOM changes, so rows caught mid-animation are measured where
  // they appear and carry on from there.
  getSnapshotBeforeUpdate() {
    return reducedMotion() ? null : this.positions();
  }

  componentDidUpdate(_props, _state, before) {
    if (!before) return;
    for (const a of this.running) a.cancel();
    this.running = [];
    const after = this.positions();

    for (const [key, now] of after) {
      const old = before.get(key);
      let frames;
      if (!old) frames = now.visible && [{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none' }];
      else if (Math.abs(old.top - now.top) > 0.5 && (old.visible || now.visible))
        frames = [{ transform: `translateY(${old.top - now.top}px)` }, { transform: 'none' }];
      if (frames) this.running.push(now.el.animate(frames, { duration: DURATION, easing: EASE }));
    }

    for (const [key, old] of before) {
      if (after.has(key) || !old.visible) continue;
      const ghost = old.el.cloneNode(true);
      ghost.removeAttribute('data-flip');
      ghost.style.top = `${old.top}px`;
      ghost.style.height = `${old.height}px`;
      this.ghosts.current.append(ghost);
      const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DURATION * 0.6, easing: 'ease-out', fill: 'forwards' });
      fade.onfinish = fade.oncancel = () => ghost.remove();
    }
  }

  render({ children }) {
    return (
      <div class="motion" ref={this.root}>
        <div class="ghosts" ref={this.ghosts} aria-hidden="true" inert />
        {children}
      </div>
    );
  }
}
