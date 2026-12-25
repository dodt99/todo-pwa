# Code chạy như thế nào

Bộ tài liệu này đi theo từng luồng: thao tác bắt đầu ở đâu, qua những hàm nào, ghi gì vào database. Danh sách tính năng và cách cài đặt nằm ở [README gốc](../README.md).

Nội dung viết theo code ở commit `1c5f975` (12/2026). Tài liệu nhắc đến tên file và tên hàm, không ghi số dòng, nên bạn tìm theo tên hàm là ra.

## Đọc file nào

| File | Trả lời câu hỏi |
|---|---|
| [1. Tài khoản](1-tai-khoan.md) | Đăng ký, đăng nhập, giữ phiên, đăng xuất, đổi mật khẩu |
| [2. Công việc](2-cong-viec.md) | Một việc gồm những gì; thêm, sửa, xoá, tải danh sách |
| [3. Đánh xong và lặp lại](3-danh-xong-va-lap.md) | Bấm vào ô tròn thì chuyện gì xảy ra, kỳ tiếp theo tính ra sao, hoàn tác |
| [4. Offline và đồng bộ](4-offline.md) | Mất mạng thì thay đổi nằm ở đâu, gửi lại thế nào mà không trùng |
| [5. Thông báo](5-thong-bao.md) | Bật thông báo, cron gửi nhắc việc, nút trên thông báo |
| [6. Giao diện](6-giao-dien.md) | Màn hình ghép từ những phần nào, danh sách được lọc và chia nhóm ra sao |
| [7. Deploy](7-deploy.md) | GitHub Actions làm gì sau mỗi lần push lên `main` |

Nếu chỉ có ít thời gian, đọc trang này rồi đọc phần 3 và 4. Hai phần đó có nhiều quy tắc khó đoán nhất.

## Bức tranh chung

```mermaid
flowchart LR
  subgraph may["Trên máy người dùng"]
    app["App Preact<br/>web/src"]
    ls[("localStorage<br/>bản sao việc + hàng đợi")]
    sw["Service worker<br/>web/public/sw.js"]
  end
  subgraph cf["Cloudflare"]
    pages["Pages<br/>file giao diện"]
    worker["Worker<br/>worker/src"]
    d1[("D1<br/>database")]
    cron["Cron mỗi 5 phút"]
  end
  push["Dịch vụ push<br/>của trình duyệt"]

  pages -->|HTML, JS, CSS| app
  app <--> ls
  app -->|"/api/…"| worker
  worker <--> d1
  cron --> worker
  worker -->|nhắc việc| push
  push --> sw
  sw -->|"nút Xong, 10 phút nữa"| worker
```

- **Worker quyết định dữ liệu đúng.** Kỳ tiếp theo, chuỗi, việc nào cần nhắc đều do Worker tính. App chỉ tính tạm khi offline, bằng đúng file `shared/recurrence.js` mà Worker dùng.
- **App giữ một bản sao trong localStorage.** Mở app là thấy danh sách ngay, sau đó app mới tải bản mới về.
- **Service worker chạy tách khỏi app.** Nó giúp app mở được khi mất mạng, và nhận thông báo cả khi app đang đóng.

## Một request đi qua Worker

Mọi request vào `fetch` trong [`worker/src/index.js`](../worker/src/index.js), rồi `handle` thử lần lượt:

1. `GET /api/push/key`: trả khoá công khai, không cần đăng nhập.
2. Các route không cần phiên đăng nhập: `publicAccountRoutes`, `notifyActionRoute`, `pushRenewRoute`.
3. `getUser` đọc token ở header `Authorization: Bearer …`. Token sai hoặc hết hạn thì trả 401.
4. Các route cần đăng nhập: `accountRoutes`, `taskRoutes`, `pushRoutes`.
5. Không route nào nhận thì trả 404.

Mỗi hàm route trả `null` khi đường dẫn không phải của nó, nhờ vậy `handle` biết để thử hàm tiếp theo.

Code báo lỗi bằng `throw new HttpError(status, message)`. App nhận được `{ error: message }` và hiện nguyên câu đó cho người dùng. Lỗi ngoài dự kiến được ghi log và trả 500 "Lỗi máy chủ".

### Danh sách API

| Đường dẫn | Method | Làm gì | Xem |
|---|---|---|---|
| `/api/register`, `/api/login` | POST | Tạo tài khoản, đăng nhập | [1](1-tai-khoan.md) |
| `/api/me` | GET, PUT, DELETE | Xem tài khoản, đổi múi giờ, xoá tài khoản | [1](1-tai-khoan.md) |
| `/api/me/password` | PUT | Đổi mật khẩu | [1](1-tai-khoan.md) |
| `/api/logout`, `/api/logout-all` | POST | Đăng xuất máy này, mọi máy | [1](1-tai-khoan.md) |
| `/api/tasks` | GET, POST | Tải danh sách, thêm việc | [2](2-cong-viec.md) |
| `/api/tasks/:id` | GET, PUT, DELETE | Xem, sửa, xoá một việc (app hiện không gọi GET này) | [2](2-cong-viec.md) |
| `/api/tasks/:id/restore` | POST | Hoàn tác xoá | [2](2-cong-viec.md) |
| `/api/tasks/:id/toggle` | POST | Đánh xong, bỏ đánh dấu, xong hẳn | [3](3-danh-xong-va-lap.md) |
| `/api/tasks/:id/undo-complete` | POST | Hoàn tác một kỳ của việc lặp | [3](3-danh-xong-va-lap.md) |
| `/api/tasks/:id/history` | GET | Lịch sử và chuỗi của một việc | [3](3-danh-xong-va-lap.md) |
| `/api/completions` | GET | 50 lần làm việc lặp gần nhất | [3](3-danh-xong-va-lap.md) |
| `/api/push/key` | GET | Khoá công khai để đăng ký push | [5](5-thong-bao.md) |
| `/api/push/subscribe`, `/unsubscribe`, `/test` | POST | Đăng ký, huỷ, gửi thử | [5](5-thong-bao.md) |
| `/api/push/renew` | POST | Service worker báo đăng ký push đã đổi | [5](5-thong-bao.md) |
| `/api/notify-action` | POST | Nút bấm trên thông báo | [5](5-thong-bao.md) |

## Dữ liệu nằm ở đâu

**Database D1** (schema trong [`worker/migrations/`](../worker/migrations)):

| Bảng | Mỗi dòng là | Ghi chú |
|---|---|---|
| `users` | một tài khoản | `tz_offset` là múi giờ, tính bằng phút lệch so với UTC (Việt Nam = 420) |
| `sessions` | một lần đăng nhập | chỉ lưu mã băm của token |
| `tasks` | một việc | xoá thì ghi `deleted_at`, 7 ngày sau mới xoá thật |
| `completions` | một kỳ đã làm của việc lặp | việc không lặp thì không có dòng nào ở đây |
| `push_subs` | một máy đang bật thông báo | |

Mọi mốc thời gian lưu dạng epoch mili giây.

**Trên máy người dùng**:

| Nơi lưu | Khoá | Nội dung |
|---|---|---|
| localStorage | `todo.token`, `todo.user` | token đăng nhập, thông tin tài khoản |
| localStorage | `todo.tasks` | bản sao danh sách việc |
| localStorage | `todo.queue` | thay đổi chưa gửi được lên server |
| localStorage | `todo.sort` | cách sắp xếp đã chọn |
| Cache Storage | `todo-v3` | file giao diện, để mở app khi mất mạng |
| Cache Storage | `todo-push` | đăng ký push hiện tại; service worker cần đọc mà nó không đọc được localStorage |

## Lỗi và giới hạn đã biết

Những điểm dưới đây rút ra khi đọc code. Bốn mục đầu đã được chạy thử để xác nhận.

1. **Lỗi: hoàn tác sau khi mở lại một việc đã "Xong hẳn" cho kết quả sai.** Trong trang Việc đã xong, bỏ đánh dấu một việc lặp đã kết thúc rồi bấm **Hoàn tác**: việc không trở lại trạng thái đã kết thúc mà bị tính là làm xong một kỳ và nhảy sang kỳ sau. Lý do: `undoToggle` trong `store.js` gửi `{ done: true }` mà thiếu `finish: true`.
2. **Hết phiên thì mất thay đổi chưa đồng bộ.** Phiên hết hạn đúng 30 ngày sau khi đăng nhập, dùng app hằng ngày cũng không được gia hạn. Khi server trả 401, app xoá dữ liệu trên máy, gồm cả hàng đợi chưa gửi.
3. **Sửa việc thì ai gửi sau thắng.** Form gửi lại toàn bộ các trường, kể cả hạn. Một máy offline đang giữ dữ liệu cũ, chỉ sửa tiêu đề của một việc lặp, vẫn có thể kéo hạn về kỳ đã làm xong.
4. **Lời nhắc không chờ máy nào.** Nếu lúc cron chạy tài khoản chưa bật thông báo trên máy nào, lời nhắc đó vẫn bị đánh dấu là đã gửi.
5. **Hai request đánh xong gần như cùng lúc.** Server kiểm tra trạng thái rồi mới ghi, hai bước không khoá với nhau. Theo code, việc vẫn chỉ nhảy một kỳ nhưng có thể có hai dòng lịch sử. Bắn 3 request song song, lặp lại 30 lần trên Worker chạy local, chưa lần nào gặp.

## Từ dùng trong tài liệu

| Từ | Nghĩa |
|---|---|
| Hạn | `due_at`, thời điểm việc cần xong |
| Việc lặp | việc có `repeat_unit`; giao diện gọi là "định kỳ" |
| Kỳ | một lần của việc lặp, nhận ra bằng hạn của lần đó |
| Máy | một trình duyệt hoặc app đã cài, có localStorage riêng |
| Hàng đợi | `todo.queue`, các thay đổi chờ gửi lên server |
