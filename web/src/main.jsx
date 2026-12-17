import { render } from 'preact';
import { App } from './App.jsx';
import { BASE } from './api.js';
import './style.css';

render(<App />, document.getElementById('app'));

if ('serviceWorker' in navigator) {
  // The service worker calls the API for notification buttons; tell it where the API lives.
  const api = BASE || location.origin;
  navigator.serviceWorker.register(`/sw.js?api=${encodeURIComponent(api)}`);
}
