# 3. Đánh xong, lặp lại, hoàn tác

Code: [`worker/src/tasks.js`](../worker/src/tasks.js) (`completionState`, `completeTask`), [`shared/recurrence.js`](../shared/recurrence.js), [`web/src/TodoScreen.jsx`](../web/src/TodoScreen.jsx) (`toggle`, `finish`).

## Ba kết quả của "xong"

| Loại việc | Thao tác | Kết quả trong database |
|---|---|---|
| Không lặp | bấm ô tròn | `done = 1` |
| Lặp | bấm ô tròn | thêm một dòng vào `completions`, `due_at` nhảy sang kỳ sau, `done` vẫn là 0 |
| Lặp | **Xong hẳn, không lặp nữa** | `done = 1`, không thêm dòng lịch sử, `due_at` giữ nguyên |

Như vậy việc lặp chỉ có `done = 1` khi đã xong hẳn.

## Bấm ô tròn thì chuyện gì xảy ra

App gửi `POST /api/tasks/:id/toggle` với kết quả mong muốn và hạn mà máy đang hiển thị:

```json
{ "done": true, "dueAt": 1798250400000 }
```

Gửi "tôi muốn việc này xong" thay vì "đảo trạng thái" để hai máy cùng bấm không triệt tiêu nhau. `dueAt` cho server biết người dùng đang nói về kỳ nào. `completionState` so với dữ liệu hiện tại:

```mermaid
flowchart TD
  A["Nhận done = true, dueAt"] --> B{"Việc đã done?"}
  B -->|có| X["Trả unchanged: true<br/>không ghi gì"]
  B -->|chưa| C{"Không lặp, hoặc<br/>dueAt trùng hạn hiện tại?"}
  C -->|đúng| D["completeTask"]
  C -->|sai| E{"Kỳ dueAt đã có<br/>trong completions?"}
  E -->|có| X
  E -->|không| F["Lỗi 409: việc đã<br/>đổi hạn trên máy khác"]
  D --> G{"Việc lặp và<br/>không có finish?"}
  G -->|đúng| H["Ghi completions,<br/>chuyển sang kỳ sau"]
  G -->|sai| I["done = 1"]
```

- **`unchanged: true`** nghĩa là máy khác đã làm việc này rồi. App hiện "Việc này đã được đánh xong trên máy khác" và không cho hoàn tác, vì hoàn tác sẽ xoá kết quả của máy kia.
- **409** thì app báo lỗi rồi tải lại danh sách.
- **Việc không lặp** không so hạn: dù máy khác đã đổi hạn, đánh xong vẫn là đánh xong.
- **`finish: true`** (nút Xong hẳn) cũng bỏ qua việc so hạn, vì nó kết thúc cả chuỗi lặp chứ không riêng kỳ nào.
- **`at`** là lúc người dùng bấm, chỉ gửi kèm khi thay đổi đi qua hàng đợi. Server tính kỳ sau từ lúc bấm chứ không phải lúc đồng bộ, và không nhận giờ ở tương lai.

Nút **✓ Xong** trên thông báo dùng chung `completionState` và `completeTask`, nên theo đúng các quy tắc này.

Trên màn hình, dòng vừa bấm đứng yên 600 ms để người dùng kịp thấy dấu tick rồi mới chuyển chỗ. Trong lúc chờ server, dòng đó bị khoá (`withBusy`) để bấm đúp không làm việc lặp nhảy hai kỳ.

## Quy tắc lặp

Một quy tắc là `{ unit, every, days, anchorDay, allDay }`:

- `unit` là `day`, `week` hoặc `month`; `every` là mỗi mấy kỳ.
- `days` là các thứ trong tuần, lưu dạng bitmask: bit 0 là Chủ nhật, bit 1 là thứ hai… Ví dụ T2, T4, T6 là 2 + 8 + 32 = 42.
- `anchorDay` là ngày gốc của việc lặp theo tháng.

`step` tính kỳ ngay sau một kỳ:

| Quy tắc | Các kỳ |
|---|---|
| Mỗi 2 ngày, từ 05/01 | 05/01 → 07/01 → 09/01 → 11/01 |
| T2, T4, T6 mỗi tuần, từ T2 05/01 | T2 05/01 → T4 07/01 → T6 09/01 → T2 12/01 |
| T2, T4, T6 mỗi 2 tuần, từ T2 05/01 | T2 05/01 → T4 07/01 → T6 09/01 → T2 **19/01** |
| Mỗi tháng, ngày gốc 31 | 31/01 → 28/02 → 31/03 → 30/04 → 31/05 |

`nextDue` là hàm được gọi khi đánh xong. Nó đi ít nhất một bước, rồi đi tiếp qua mọi kỳ đã hết hạn. Ví dụ việc hằng ngày có hạn 01/01, đến 10:00 ngày 05/01 mới đánh xong:

- Hạn 8:00 → kỳ sau là 8:00 ngày **06/01**, vì 8:00 ngày 05/01 đã qua.
- Hạn cả ngày → kỳ sau là **05/01**, vì ngày đó chưa hết.

Các kỳ bị bỏ lỡ không được ghi vào lịch sử.

## Chuỗi

`streak` đếm số kỳ liên tiếp đã làm. Nó đi ngược từ kỳ hiện tại: kỳ đã làm gần nhất có phải là kỳ ngay trước không, rồi kỳ trước nữa… Gặp chỗ hở thì dừng. Kỳ hiện tại chỉ mới trễ thì chuỗi còn; khi kỳ kế tiếp cũng đã qua thì chuỗi về 0.

Hệ quả nên biết:

- Đánh xong trễ vẫn giữ chuỗi, miễn là chưa bỏ qua kỳ nào.
- Với hạn có giờ, đổi giờ thì chuỗi về 0 vì các kỳ cũ không còn khớp. Hạn cả ngày so theo ngày nên không bị.
- Server chỉ xét lịch sử 400 ngày gần nhất.

## Hoàn tác

Thanh **Hoàn tác** hiện 6 giây sau khi đánh xong, bỏ đánh dấu hoặc xoá (sửa việc thì không có). Mỗi thao tác có cách đảo ngược riêng:

| Vừa làm | Hoàn tác gửi gì | Server làm gì |
|---|---|---|
| Xong việc không lặp | `toggle { done: false }` | `done = 0` |
| Xong một kỳ của việc lặp | `undo-complete { dueAt }` | xoá dòng `completions` mới nhất, trả lại hạn cũ |
| Xong hẳn | `toggle { done: false }` | `done = 0`, việc lặp tiếp từ hạn cũ |
| Bỏ đánh dấu việc không lặp | `toggle { done: true, dueAt }` | `done = 1` |
| Bỏ đánh dấu việc lặp đã xong hẳn | `toggle { done: true, dueAt, finish: true }` | `done = 1`, hạn giữ nguyên |
| Xoá | `restore` | xoá `deleted_at` |

`undo-complete` chỉ chạy khi dòng `completions` mới nhất đúng là kỳ được yêu cầu; máy khác đã làm thêm kỳ nữa thì trả 409. Lời nhắc nào của hạn cũ đã qua giờ thì được đánh dấu là đã gửi, nên hoàn tác không làm máy kêu một loạt.

## Lịch sử hiện ở đâu

- **Form của việc lặp** gọi `GET /api/tasks/:id/history`: chuỗi, tổng số lần, và 10 lần gần nhất (server trả tối đa 30).
- **Trang Việc đã xong** gọi `GET /api/completions`: 50 lần làm gần nhất của mọi việc lặp.
