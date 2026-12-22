import { useEffect, useState } from 'preact/hooks';
import { pushSupported, currentSubscription, enablePush, disablePush, testPush, onPushChange } from './push.js';

/** Notifications on this device: `on` is null until known, `toggle` switches them on or off. */
export function usePush(userId, onError) {
  const supported = pushSupported();
  const [on, setOn] = useState(supported ? null : false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supported) return;
    const read = () => currentSubscription().then((s) => setOn(!!s && Notification.permission === 'granted'));
    read();
    return onPushChange(read);
  }, []);

  const toggle = async () => {
    if (!supported) {
      onError('Trình duyệt không hỗ trợ thông báo đẩy. Trên iPhone, hãy "Thêm vào MH chính" rồi mở từ đó.');
      return;
    }
    setBusy(true);
    try {
      if (on) {
        await disablePush();
      } else {
        await enablePush(userId);
        await testPush();
      }
    } catch (e) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return { on, busy, toggle };
}
