# 1. Tài khoản

Code: [`worker/src/account.js`](../worker/src/account.js), [`worker/src/auth.js`](../worker/src/auth.js), [`web/src/App.jsx`](../web/src/App.jsx), [`web/src/Settings.jsx`](../web/src/Settings.jsx).

## Đăng ký

`POST /api/register`, xử lý trong `publicAccountRoutes`:

1. `ALLOW_REGISTRATION` là `"false"` thì trả 403.
2. Giới hạn số lần thử theo IP (xem [bên dưới](#giới-hạn-số-lần-thử)).
3. Kiểm tra username (3–32 ký tự gồm chữ, số, `_ . -`) và mật khẩu (từ 6 ký tự).
4. Username đã có thì trả 409. So sánh không phân biệt hoa thường vì cột `username` dùng `COLLATE NOCASE`.
5. Băm mật khẩu, thêm dòng vào `users` kèm múi giờ của máy.
6. Tạo phiên và trả về `{ token, user }`.

## Đăng nhập

`POST /api/login`:

1. Giới hạn số lần thử theo IP và theo username.
2. Tìm user rồi so mật khẩu bằng `verifyPassword`. Sai username hay sai mật khẩu đều trả cùng một câu, để người lạ không dò được username nào tồn tại.
3. Nếu mật khẩu đang băm với số vòng khác cấu hình `PBKDF2_ITERATIONS` hiện tại thì băm lại và lưu.
4. Cập nhật múi giờ nếu máy này ở múi giờ khác.
5. Tạo phiên và trả về `{ token, user }`.

Phía app, `AuthScreen` nhận kết quả, lưu token, xoá dữ liệu cũ trên máy rồi gọi `signIn`. `signIn` lưu thông tin user và gọi `syncPush` để khớp lại thông báo của máy này ([phần 5](5-thong-bao.md#giữ-đăng-ký-khớp-với-server)).

## Mật khẩu và phiên được lưu thế nào

- **Mật khẩu**: cột `pw_hash` có dạng `<số vòng>$<mã băm>`, dùng PBKDF2-SHA256 với salt riêng cho từng user. Số vòng nằm ngay trong chuỗi nên đổi cấu hình không làm hỏng mật khẩu cũ.
- **Phiên**: token là 32 byte ngẫu nhiên và chỉ máy khách giữ. Database chỉ lưu mã SHA-256 của token, nên lộ database cũng không lấy được token để đăng nhập.
- **Thời hạn**: 30 ngày kể từ lúc đăng nhập, không gia hạn thêm khi dùng. Cron dọn các phiên đã hết hạn.

## Mở app khi đã đăng nhập

`App` đọc `todo.user` trong localStorage và hiện danh sách ngay, không chờ mạng. Cùng lúc đó nó gọi `GET /api/me`:

| Kết quả | App làm gì |
|---|---|
| Thành công | Cập nhật thông tin user, gọi `syncPush`. Múi giờ của máy khác với server thì gửi `PUT /api/me` |
| 401 | `signOutLocal`: về màn đăng nhập |
| Lỗi khác, gồm mất mạng | Giữ nguyên, dùng tiếp với dữ liệu trên máy |

Server cần múi giờ để biết "ngày" của người dùng bắt đầu lúc nào, và để viết giờ trong thông báo.

## Các kiểu đăng xuất

| Thao tác | Phiên bị xoá | Thông báo bị tắt | Dữ liệu trên máy này |
|---|---|---|---|
| Đăng xuất | máy này | máy này | xoá |
| Hết phiên (401) | (đã hết hạn) | không tắt | xoá |
| Đăng xuất mọi thiết bị | tất cả | tất cả | xoá |
| Đổi mật khẩu | mọi máy khác | tất cả, rồi máy này tự đăng ký lại | giữ |
| Xoá tài khoản | tất cả | tất cả | xoá |

- **Hết phiên không tắt thông báo** là chủ ý: người dùng vẫn được nhắc việc dù chưa đăng nhập lại.
- **Máy khác bị đăng xuất từ xa** chỉ biết điều đó ở request tiếp theo, khi nhận 401.
- **Đăng xuất khi còn thay đổi chưa đồng bộ**: `Settings` hỏi lại trước, vì các thay đổi đó sẽ mất.
- **Xoá tài khoản** xoá dữ liệu ở cả năm bảng trong một batch, không khôi phục được.

Đổi mật khẩu và xoá tài khoản đều phải nhập mật khẩu hiện tại (`requirePassword`). Nhập sai thì trả 403 chứ không phải 401, vì 401 sẽ khiến app tưởng phiên đã hết và tự đăng xuất.

## Giới hạn số lần thử

`rateLimit` trong [`http.js`](../worker/src/http.js) dùng binding `AUTH_LIMITER` của Cloudflare: 10 lần mỗi phút cho mỗi khoá, quá thì trả 429.

| Thao tác | Tính theo |
|---|---|
| Đăng ký | IP |
| Đăng nhập | IP và username |
| Đổi mật khẩu, xoá tài khoản | username, đếm chung với đăng nhập |

Không cấu hình `AUTH_LIMITER` thì không có giới hạn nào.
