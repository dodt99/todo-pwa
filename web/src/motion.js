// Shared motion settings. EASE is the curve iOS uses for sheets: quick start, long soft landing.
export const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Keeps --kb on <html> equal to the height the on-screen keyboard covers, so bars and sheets pinned
 * to the bottom can sit on top of it (browsers do not move fixed elements for the keyboard).
 */
export function trackKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const update = () => {
    const covered = vv.scale > 1.01 ? 0 : Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    document.documentElement.style.setProperty('--kb', `${covered}px`);
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
}
