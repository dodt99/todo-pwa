# 2. Công việc: thêm, sửa, xoá, tải danh sách

Code phía server: [`worker/src/tasks.js`](../worker/src/tasks.js). Phía app: [`web/src/store.js`](../web/src/store.js), [`web/src/TaskForm.jsx`](../web/src/TaskForm.jsx), [`web/src/Composer.jsx`](../web/src/Composer.jsx).

Trang này mô tả lúc có mạng. Lúc mất mạng xem [phần 4](4-offline.md).

## Một việc gồm những gì

Tên bên trái là tên trong JSON mà app dùng; `rowToTask` đổi từ cột database sang.

| Trường | Ý nghĩa |
|---|---|
| `title`, `notes`, `priority`, `tags` | nội dung; ưu tiên 0 bình thường, 1 quan trọng, 2 khẩn cấp |
| `dueAt`, `allDay` | hạn, và hạn đó có phải cả ngày không |
| `repeatUnit`, `repeatEvery`, `repeatDays`, `anchorDay` | quy tắc lặp ([phần 3](3-danh-xong-va-lap.md#quy-tắc-lặp)) |
| `remindBefore` | nhắc trước bao nhiêu phút; `null` là không nhắc, `0` là nhắc đúng giờ hạn |
| `done`, `doneAt` | đã xong chưa, xong lúc nào |
| `snoozedUntil` | nhắc lại lúc nào, sau khi bấm "10 phút nữa" |
| `clientId` | id do app tạo, để gửi lại lệnh thêm mà không bị trùng |
| `streak` | số kỳ liên tiếp; server tính mỗi lần trả về, không lưu |

Ba cột chỉ có trong database: `reminded_for` và `notified_for` ghi lại lời nhắc nào đã gửi ([phần 5](5-thong-bao.md#cron-chọn-việc-nào-để-nhắc)), còn `deleted_at` đánh dấu việc đã xoá.

### Hạn cả ngày

Với hạn cả ngày, `due_at` lưu **9:00 sáng** của ngày đó, vì đó là lúc gửi thông báo. Nhưng việc chỉ bị coi là quá hạn khi hết ngày.

Hàm `deadline` trong `shared/recurrence.js` xử lý khác biệt này: hạn có giờ thì trả đúng giờ đó, hạn cả ngày thì trả nửa đêm cuối ngày. Mọi chỗ cần biết "trễ hay chưa" đều gọi hàm này, đừng so thẳng với `due_at`.

## Thêm việc

Có hai cách:

- **Ô "Việc mới"** (`Composer`): chỉ có tiêu đề, kèm nhãn đang lọc nếu có.
- **Form đầy đủ** (`TaskForm`), mở bằng nút **+**. Chữ đang gõ dở được mang sang form.

Cả hai gọi `store.create`. Hàm này gắn thêm `clientId` rồi gửi `POST /api/tasks`. Server làm lần lượt:

1. `taskInput` kiểm tra và làm sạch dữ liệu. Tiêu đề trống hoặc quá 200 ký tự, hạn hay kiểu lặp không hợp lệ, việc lặp không có hạn: trả 400. Giá trị vượt giới hạn ở các trường khác thì được cắt bớt chứ không báo lỗi, ví dụ ghi chú còn 2.000 ký tự, nhãn còn 10 cái.
2. Đã có việc cùng `clientId` thì trả luôn việc đó, không tạo thêm.
3. `anchorFor` ghi lại ngày gốc nếu việc lặp theo tháng.
4. `skipPassed` xử lý trường hợp tạo việc cả ngày khi đã qua 9:00: đánh dấu lời nhắc là đã gửi, để máy không kêu ngay lúc vừa tạo.
5. Thêm vào database và trả về việc vừa tạo.

App chỉ thêm việc vào danh sách khi server trả lời. Ô nhập thì được xoá ngay để gõ tiếp việc khác; nếu gửi thất bại, tiêu đề được đặt lại vào ô.

## Sửa việc

Bấm vào một việc để mở `TaskForm`, bấm **Lưu** thì gửi `PUT /api/tasks/:id` với **toàn bộ** các trường. Server có thêm hai quy tắc:

- **Lời nhắc**: đổi hạn, đổi kiểu cả ngày hoặc đổi mức nhắc thì các dấu "đã gửi" và giờ nhắc lại bị xoá, để lời nhắc được gửi theo hạn mới. Chỉ sửa tiêu đề hay ghi chú thì không bị nhắc lần nữa.
- **Ngày gốc của việc lặp theo tháng**: giữ nguyên nếu hạn vẫn trong ngày cũ và kiểu lặp không đổi. Nhờ vậy, sửa tiêu đề lúc việc "ngày 31" đang ở 28/02 không làm nó thành "ngày 28".

Vài điều form tự làm trước khi gửi:

- Đã chọn lặp thì luôn có hạn, công tắc **Hạn** được thay bằng dòng **Kỳ tới**.
- Đã chọn thứ trong tuần thì ngày được dời đến thứ gần nhất trong các thứ đã chọn (`firstOnWeekdays`).
- Hạn cả ngày chỉ có ba mức nhắc: không nhắc, 9:00 trong ngày, 9:00 hôm trước. Mức không hợp với kiểu hạn này được đổi thành 9:00 trong ngày.
- Việc mới có hạn thì mặc định bật nhắc: 9:00 trong ngày nếu là cả ngày, 1 giờ trước nếu có giờ.

## Xoá và hoàn tác xoá

1. Bấm xoá hoặc vuốt trái: việc được ẩn khỏi màn hình ngay.
2. `DELETE /api/tasks/:id` ghi `deleted_at`, dữ liệu vẫn còn nguyên.
3. Thanh **Hoàn tác** hiện 6 giây. Bấm vào thì gọi `POST /api/tasks/:id/restore` để xoá `deleted_at`.
4. Sau 7 ngày, cron xoá hẳn việc cùng lịch sử của nó.

Server cho khôi phục trong cả 7 ngày đó, nhưng giao diện chỉ có nút trong 6 giây.

## Tải danh sách

`GET /api/tasks` lấy mọi việc chưa xoá (cả đã xong lẫn chưa xong) và lịch sử 400 ngày gần nhất trong cùng một batch, rồi tính chuỗi cho từng việc lặp. Không phân trang.

App thay toàn bộ bản sao trên máy bằng kết quả này. Lọc, sắp xếp và chia nhóm đều làm ở phía app ([phần 6](6-giao-dien.md#từ-dữ-liệu-đến-danh-sách-trên-màn-hình)).
