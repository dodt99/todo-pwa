import { api } from './api.js';

// Who turned notifications on in this browser, and the subscription the server has for it.
// Kept in Cache Storage under the same names as in sw.js, which cannot read localStorage.
const STATE_CACHE = 'todo-push';
const STATE_URL = '/push-state';

export const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyToBytes(b64) {
  const s = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function readState() {
  const res = await (await caches.open(STATE_CACHE)).match(STATE_URL);
  return res ? res.json() : null;
}
const saveState = async (state) =>
  (await caches.open(STATE_CACHE)).put(STATE_URL, new Response(JSON.stringify(state)));
const clearState = () => caches.delete(STATE_CACHE);

// One change at a time, so a sync still in flight cannot turn notifications back on after a sign-out.
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

/** Calls fn whenever notifications were turned on or off on this device. */
export function onPushChange(fn) {
  window.addEventListener('push-changed', fn);
  return () => window.removeEventListener('push-changed', fn);
}
const changed = () => window.dispatchEvent(new Event('push-changed'));

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

/** True when the subscription was made for another VAPID key, so the push service rejects our messages. */
function wrongKey(sub, key) {
  const used = sub.options?.applicationServerKey;
  if (!used) return false; // not exposed by this browser
  const bytes = new Uint8Array(used);
  return bytes.length !== key.length || bytes.some((b, i) => b !== key[i]);
}

/** Subscribes if needed and makes sure the server has this device under userId. */
async function register(userId) {
  const { publicKey } = await api('/push/key');
  if (!publicKey || publicKey.startsWith('REPLACE')) throw new Error('Máy chủ chưa cấu hình VAPID key');
  const key = keyToBytes(publicKey);
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && wrongKey(sub, key)) {
    await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const body = sub.toJSON();
  await api('/push/subscribe', { method: 'POST', body });
  await saveState({ userId, endpoint: body.endpoint, auth: body.keys.auth });
}

export async function enablePush(userId) {
  if (!pushSupported()) throw new Error('Trình duyệt không hỗ trợ thông báo đẩy. Trên iPhone, hãy "Thêm vào MH chính" trước.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Bạn chưa cho phép thông báo');
  await serial(() => register(userId));
  changed();
}

/** Sends a test notification to this device. Throws an explanation when it did not go through. */
export async function testPush() {
  const { endpoint } = await currentSubscription();
  const { sent, status } = await api('/push/test', { method: 'POST', body: { endpoint } });
  if (sent) return;
  let why = 'dịch vụ push của trình duyệt đang lỗi, thông báo có thể đến trễ';
  if (status === null || [400, 401, 403].includes(status)) why = 'máy chủ cấu hình khoá VAPID chưa đúng';
  else if ([404, 410].includes(status)) why = 'đăng ký trên máy này đã hết hiệu lực, hãy tắt rồi bật lại';
  throw new Error(`Đã bật thông báo, nhưng gửi thử không được: ${why}${status ? ` (mã ${status})` : ''}.`);
}

/**
 * Brings the server back in line with this device after sign-in or app start: the subscription may
 * have been replaced by the browser, or removed on the server by a sign-out from another device.
 * Does nothing when notifications were never turned on here.
 */
export async function syncPush(userId) {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  await serial(async () => {
    const state = await readState();
    const sub = await currentSubscription();
    if (!state && !sub) return;
    if (state && state.userId !== userId) {
      // Turned on by the previous user of this browser: stop their reminders, ask this user anew.
      await clearState();
      await sub?.unsubscribe();
    } else {
      await register(userId);
    }
  });
  changed();
}

export async function disablePush() {
  if (!pushSupported()) return;
  await serial(async () => {
    const sub = await currentSubscription();
    await clearState(); // first, so the service worker does not renew what we are about to drop
    if (!sub) return;
    await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe();
  });
  changed();
}
