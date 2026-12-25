# 5. Thông báo đẩy

Code phía server: [`cron.js`](../worker/src/cron.js), [`push-routes.js`](../worker/src/push-routes.js), [`actions.js`](../worker/src/actions.js), [`webpush.js`](../worker/src/webpush.js) trong `worker/src/`. Phía máy: [`web/src/push.js`](../web/src/push.js), [`web/public/sw.js`](../web/public/sw.js).

## Đường đi của một thông báo

```mermaid
sequenceDiagram
  participant C as Cron (5 phút)
  participant W as Worker
  participant D as D1
  participant P as Dịch vụ push
  participant S as Service worker
  participant A as App

  C->>W: runReminders
  W->>D: việc nào đến lúc nhắc?
  D-->>W: tối đa 40 lời nhắc
  W->>P: nội dung đã mã hoá, cho từng máy
  W->>D: đánh dấu đã gửi
  P->>S: sự kiện push
  S->>S: hiện thông báo kèm 2 nút
  Note over S: người dùng bấm "✓ Xong"
  S->>W: POST /api/notify-action (token)
  W->>D: completeTask
  W-->>S: ok
  S->>A: tasks-changed, nếu app đang mở
  A->>W: tải lại danh sách
```

## Bật thông báo trên một máy

Công tắc trong Tài khoản, hoặc link "Bật thông báo" trong form, gọi `enablePush` rồi `testPush`:

1. Xin quyền của trình duyệt.
2. Lấy khoá VAPID công khai từ `GET /api/push/key`. Đây là khoá để dịch vụ push nhận ra đúng server này gửi.
3. Đăng ký với trình duyệt (`pushManager.subscribe`) và nhận về `endpoint`, địa chỉ riêng của máy này trên dịch vụ push.
4. Gửi đăng ký lên `POST /api/push/subscribe`. Mỗi `endpoint` chỉ có một dòng trong `push_subs`; máy đổi người dùng thì dòng đó chuyển sang người mới.
5. Lưu một bản vào cache `todo-push` để service worker dùng về sau.
6. Gửi thử một thông báo. Không gửi được thì báo lý do, ví dụ khoá VAPID sai.

## Cron chọn việc nào để nhắc

`runReminders` chạy mỗi 5 phút. Câu SQL `PENDING` gom ba loại lời nhắc, bỏ qua việc đã xong và đã xoá:

| Loại | Gửi khi | Tiêu đề | Cột ghi nhớ đã gửi |
|---|---|---|---|
| `soon` | đã tới giờ nhắc trước mà chưa tới hạn | ⏰ Sắp hết hạn, hoặc Sắp đến kỳ | `reminded_for` |
| `due` | đã tới hạn, chưa quá 24 giờ; việc phải có bật nhắc hoặc là việc lặp | 📌 Đến hạn, hoặc 🔁 Đến lúc làm việc định kỳ | `notified_for` |
| `snoozed` | đã tới `snoozed_until` | ⏰ Nhắc lại | `snoozed_until` về NULL |

Ví dụ việc hạn 18:00, nhắc trước 1 giờ: có thông báo "Sắp hết hạn" trong khoảng 17:00–17:05 và "Đến hạn" trong khoảng 18:00–18:05.

`reminded_for` và `notified_for` lưu **giá trị hạn** đã nhắc chứ không phải cờ có/không. Hạn đổi, chẳng hạn khi việc lặp sang kỳ mới, thì giá trị không còn khớp và lời nhắc của hạn mới tự được gửi.

Hạn cả ngày không cần xử lý riêng ở đây, vì `due_at` của nó đã là 9:00 sáng.

## Cron gửi thế nào

Với từng lời nhắc, cũ nhất trước:

1. Gửi tới mọi máy của người dùng. Mỗi máy được chờ tối đa 5 giây.
2. Máy nào trả 404 hoặc 410 thì đăng ký đã chết, xoá khỏi `push_subs`.
3. Quyết định có đánh dấu đã gửi hay không:

| Kết quả | Xử lý |
|---|---|
| Ít nhất một máy nhận được | đánh dấu đã gửi |
| Không máy nào nhận, nhưng có lỗi tạm thời (không kết nối được, 429, 5xx) | để lần chạy sau gửi lại, tối đa 30 phút kể từ giờ dự kiến |
| Còn lại, gồm cả khi không có máy nào bật thông báo | đánh dấu đã gửi, không thử nữa |

Việc đánh dấu làm ngay sau từng lời nhắc. Nếu lần chạy bị ngắt giữa chừng, các lời nhắc đã đánh dấu sẽ không bị gửi lần hai.

**Giới hạn mỗi lần chạy**: 40 lời nhắc và 45 lượt gửi, để nằm trong mức 50 truy vấn và 50 request của gói Workers Free. Phần dư để 5 phút sau.

**Thời gian giữ**: máy đang tắt mạng thì dịch vụ push giữ thông báo tối đa 24 giờ. Riêng "Sắp hết hạn" chỉ giữ đến lúc hết hạn.

**Dọn dẹp**: cuối mỗi lần chạy, cron xoá đăng ký chết, việc đã xoá quá 7 ngày và phiên hết hạn.

## Nút trên thông báo

Service worker không đọc được localStorage nên không có token đăng nhập. Thay vào đó, mỗi thông báo mang sẵn một token riêng do `signAction` ký:

- Nội dung: id việc, id người dùng, id đăng ký push của máy, hạn đang nhắc, và thời điểm hết hiệu lực (7 ngày).
- Chữ ký HMAC, khoá sinh ra từ `VAPID_PRIVATE_KEY`.

`notifyActionRoute` kiểm tra chữ ký, rồi kiểm tra máy đó còn trong `push_subs`. Vì vậy, đăng xuất từ xa cũng vô hiệu hoá luôn các thông báo đang nằm trên màn hình máy đó.

| Nút | Kỳ còn mở | Kỳ đã được làm xong | Việc lặp đã đổi hạn |
|---|---|---|---|
| ✓ Xong | `completeTask` | không làm gì, coi như thành công | lỗi 409 |
| ⏰ 10 phút nữa | đặt `snoozed_until` | không làm gì, coi như thành công | vẫn đặt `snoozed_until` |

"10 phút nữa" thực tế là 10–15 phút, vì phải chờ lần cron kế tiếp. Nếu request lỗi, service worker hiện thông báo "Không thực hiện được, hãy mở app để thử lại".

Bấm vào thân thông báo thì mở app, hoặc chuyển sang cửa sổ app đang mở. iPhone không hiện hai nút này nên chỉ có cách đó.

## Giữ đăng ký khớp với server

Đăng ký push có thể lệch: trình duyệt tự thay `endpoint`, hoặc server xoá nó khi người dùng đăng xuất từ xa. Có hai cơ chế sửa:

- **`syncPush`** chạy khi mở app, khi đăng nhập và sau khi đổi mật khẩu. Máy từng bật thông báo cho đúng người dùng này thì đăng ký lại. Nếu người bật là **người dùng khác**, nó huỷ đăng ký để không nhắc nhầm việc của người trước. Máy chưa từng bật thì không làm gì.
- **`pushsubscriptionchange`** chạy trong service worker khi trình duyệt đổi đăng ký lúc app đang đóng. Nó gọi `POST /api/push/renew` kèm `endpoint` và mã `auth` cũ để chứng minh là cùng một máy. Máy đã bị đăng xuất từ xa thì không còn dòng cũ, nhận 404 và không tự đăng ký lại được.

Nếu đổi khoá VAPID, `register` thấy đăng ký đang dùng khoá cũ thì huỷ và tạo lại. Điều đó chỉ xảy ra ở lần mở app kế tiếp, nên cho đến lúc đó máy không nhận được thông báo. Nút trên các thông báo cũ cũng hết tác dụng, vì khoá ký token sinh ra từ khoá VAPID.

## Mã hoá

[`webpush.js`](../worker/src/webpush.js) tự làm phần này bằng WebCrypto, không dùng thư viện:

- `encryptPayload` mã hoá nội dung theo chuẩn RFC 8291, nên dịch vụ push không đọc được tiêu đề việc.
- `vapidJwt` ký một JWT chứng minh server là chủ khoá VAPID (RFC 8292). Mỗi lần cron chạy chỉ ký một lần cho mỗi dịch vụ push.

Bạn hầu như không cần sửa file này. `worker/test/webpush.test.mjs` kiểm tra nó bằng một thư viện giải mã độc lập.
