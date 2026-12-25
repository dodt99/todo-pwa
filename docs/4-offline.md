# 4. Offline và đồng bộ

Code: [`web/src/store.js`](../web/src/store.js), phần cache trong [`web/public/sw.js`](../web/public/sw.js).

Ý chính: khi không gửi được, app ghi thay đổi vào hàng đợi `todo.queue`, sửa luôn danh sách trên máy cho người dùng thấy, và gửi lại **theo đúng thứ tự** khi có mạng.

## Một thay đổi đi qua `perform`

Thêm, sửa, xoá, đánh xong, hoàn tác đều đi qua hàm `perform` trong `useTaskStore`:

```mermaid
flowchart TD
  A["Có thay đổi"] --> B{"Hàng đợi còn mục chờ,<br/>hoặc trình duyệt báo offline?"}
  B -->|không| C["Gửi thẳng lên server"]
  C -->|thành công| D["Thay bằng dữ liệu<br/>server trả về"]
  C -->|server báo lỗi| E["Hiện lỗi,<br/>không đổi gì"]
  C -->|không kết nối được| Q["Ghi vào hàng đợi,<br/>sửa tạm danh sách trên máy"]
  B -->|có| Q
  Q --> G["Gửi lại bằng flush<br/>ở lần đồng bộ kế tiếp"]
```

Hàng đợi chưa trống thì thay đổi mới cũng phải xếp hàng, dù đang có mạng. Nếu không, "đánh xong" có thể đến server trước "thêm việc". Trong trường hợp này app gọi `flush` ngay chứ không chờ.

Việc được sửa tạm có cờ `_pending` và hiện dòng "Chờ đồng bộ".

## Một mục trong hàng đợi

Đây là hàng đợi sau khi thêm một việc lúc offline rồi đánh xong nó (id đã rút gọn):

```json
[
  { "id": "op1", "type": "create", "taskId": "tmp-a", "tempId": "tmp-a",
    "body": { "title": "Mua sữa", "tags": [], "clientId": "c1" } },
  { "id": "op2", "type": "toggle", "taskId": "tmp-a",
    "body": { "done": true, "at": 1798165266622 } }
]
```

Việc chưa có id thật nên dùng id tạm `tmp-…`. Khi server trả về id thật, `applyResult` sửa lại `taskId` của các mục còn chờ phía sau. `idMap` cũng nhớ cặp id này, để nút Hoàn tác đang hiện trên màn hình vẫn tìm đúng việc.

## Gửi lại: `flush`

`flush` lấy từng mục từ đầu hàng, gửi xong mục này mới sang mục kế. Khi hàng đợi trống, nó gọi `refresh` để thay dữ liệu tạm bằng dữ liệu của server.

App thử đồng bộ khi:

- mở app;
- trình duyệt báo có mạng lại (`online`);
- người dùng quay lại app (`visibilitychange`);
- service worker báo vừa có nút thông báo được bấm (`tasks-changed`);
- mỗi 30 giây, nếu hàng đợi còn mục.

Bốn trường hợp đầu gọi `refresh`: gửi hết hàng đợi trước rồi mới tải danh sách. Hàng đợi chưa gửi hết thì không tải, vì dữ liệu server sẽ đè mất thay đổi đang chờ.

## Khi gặp lỗi

| Lỗi | Đang gửi thẳng | Đang gửi từ hàng đợi |
|---|---|---|
| Không kết nối được | chuyển vào hàng đợi | dừng, giữ nguyên hàng đợi, thử lại sau |
| 401 | về màn đăng nhập, xoá dữ liệu trên máy | như bên trái, **mất cả hàng đợi** |
| 429, 5xx | báo lỗi, thay đổi không được lưu | dừng, thử lại sau |
| 409 | báo lỗi và tải lại danh sách | bỏ mục đó và báo lỗi, đi tiếp |
| 404 | báo lỗi | bỏ mục đó, không báo |
| 4xx khác | báo lỗi | bỏ mục đó và báo lỗi, đi tiếp |

Lỗi 4xx có gửi lại cũng vẫn sai, nên mục đó bị bỏ để không chặn các mục sau. Hàng đợi hết thì `refresh` đưa danh sách về đúng với server.

## Vì sao gửi lại không bị trùng

Request có thể đã tới server nhưng câu trả lời bị mất giữa đường, nên app sẽ gửi lần nữa. Từng loại thay đổi chịu được điều đó như sau:

| Thay đổi | Cách tránh trùng |
|---|---|
| Thêm | server thấy `clientId` đã có thì trả lại việc cũ |
| Đánh xong | gửi kèm `dueAt`; kỳ đó đã làm thì server trả `unchanged` |
| Hoàn tác một kỳ | gửi kèm `dueAt`; kỳ mới nhất không khớp thì server trả 409 |
| Sửa | gửi toàn bộ trường, ghi lại lần nữa vẫn ra kết quả đó |
| Xoá, khôi phục | lần thứ hai nhận 404 và được bỏ qua |

Còn một trường hợp nữa: người dùng đánh xong lúc offline rồi hoàn tác, trong khi máy khác cũng đã đánh xong kỳ đó. Mục hoàn tác có trường `undoes` trỏ về mục đánh xong. Nếu lúc đồng bộ, mục đánh xong trả `unchanged` hoặc bị từ chối, `markNoop` gỡ luôn mục hoàn tác. Nhờ vậy, kết quả của máy kia không bị xoá.

## Dòng trạng thái trên màn hình

- "**N thay đổi chờ đồng bộ**" hiện khi hàng đợi có mục.
- "**Đang offline**" chỉ hiện sau khi có một request thật sự thất bại. Khi trình duyệt đã biết là mất mạng, thay đổi vào thẳng hàng đợi mà không thử gửi, nên có lúc chỉ thấy dòng đầu.

## Mở app khi không có mạng

Phần này do service worker lo. Nó chỉ đụng tới file giao diện, không bao giờ cache API:

| Loại file | Cách lấy |
|---|---|
| Trang HTML | mạng trước, mất mạng thì dùng bản đã lưu; nhờ vậy có bản deploy mới là thấy ngay |
| `/assets/…`, `/icons/…` | bản đã lưu trước; tên file trong `assets` có mã băm nên nội dung không đổi |
| File khác | mạng trước, mất mạng thì dùng bản đã lưu nếu có |

Icon không có mã băm trong tên. Đổi icon thì phải đặt tên file mới hoặc tăng số ở `CACHE` (`todo-v3`), nếu không máy cũ vẫn thấy icon cũ.
