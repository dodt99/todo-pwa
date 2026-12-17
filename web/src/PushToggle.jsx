import { useEffect, useState } from 'preact/hooks';
import { api } from './api.js';
import { pushSupported, currentSubscription, enablePush, disablePush } from './push.js';

export function PushToggle({ onError, withLabel = false }) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const supported = pushSupported();

  useEffect(() => {
    if (supported) currentSubscription().then((s) => setOn(!!s && Notification.permission === 'granted'));
  }, []);

  const click = async () => {
    if (!supported) {
      onError('Trình duyệt không hỗ trợ thông báo đẩy. Trên iPhone, hãy "Thêm vào MH chính" rồi mở từ đó.');
      return;
    }
    setBusy(true);
    try {
      if (on) {
        await disablePush();
        setOn(false);
      } else {
        await enablePush();
        setOn(true);
        await api('/push/test', { method: 'POST' }).catch(() => {});
      }
    } catch (e) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      class={withLabel ? 'secondary' : `ghost icon bell ${on ? 'on' : ''}`}
      onClick={click}
      disabled={busy}
      title={on ? 'Tắt thông báo' : 'Bật thông báo'}
    >
      {on ? '🔔' : '🔕'}
      {withLabel && (on ? ' Tắt thông báo trên máy này' : ' Bật thông báo trên máy này')}
    </button>
  );
}
