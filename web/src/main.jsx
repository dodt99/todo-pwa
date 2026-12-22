import { render } from 'preact';
import { App } from './App.jsx';
import { BASE } from './api.js';
import { trackKeyboard } from './motion.js';
import './style.css';

trackKeyboard();
// Safari only applies :active styles on pages that listen for touches.
document.addEventListener('touchstart', () => {}, { passive: true });

render(<App />, document.getElementById('app'));

if ('serviceWorker' in navigator) {
  // The service worker calls the API for notification buttons; tell it where the API lives.
  const api = BASE || location.origin;
  navigator.serviceWorker.register(`/sw.js?api=${encodeURIComponent(api)}`);
}
