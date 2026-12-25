# Todo PWA

Ứng dụng to-do đơn giản, cài được lên điện thoại (PWA), chạy trên Cloudflare:

- **web/**: giao diện Vite + Preact, deploy lên **Cloudflare Pages**
- **worker/**: API trên **Cloudflare Workers**, dữ liệu trong **D1**, nhắc việc bằng **Cron Trigger** + **Web Push**

## Tính năng

**Công việc**
- Thêm, sửa, xoá, đánh dấu xong. Xoá hoặc đánh xong nhầm thì bấm **Hoàn tác** trong vài giây
- Thêm nhanh ở ô **Việc mới** dưới đáy màn hình; bấm **+** bên trái để mở form đầy đủ. Vuốt một việc sang trái để xoá
- Hạn chót, ghi chú, **mức ưu tiên** (bình thường / quan trọng / khẩn cấp), **nhãn** (#nhà, #công việc…)
- **Tìm kiếm** không cần gõ dấu ("dong tien" tìm ra "Đóng tiền"), lọc theo nhãn, sắp xếp theo hạn hoặc ưu tiên
- Màn hình chính chỉ có việc chưa xong; việc đã xong nằm trong menu tài khoản (nút tròn góc phải) → **Việc đã xong**
- Danh sách chia nhóm theo hạn (Quá hạn, Hôm nay, Ngày mai…) hoặc theo mức ưu tiên; việc quá hạn màu đỏ
- Hạn mặc định là **cả ngày**: chỉ chọn ngày, hết ngày mới tính là quá hạn. Bật **Giờ** nếu cần đúng giờ

**Việc định kỳ**
- Lặp theo ngày / tuần / tháng, mỗi N kỳ, hoặc **theo thứ trong tuần** (vd T2, T4, T6)
- Lặp đến khi bạn mở việc và bấm **Xong hẳn, không lặp nữa**; việc sang trang **Việc đã xong**, bỏ đánh dấu thì lặp tiếp
- Form chỉ hỏi **kỳ tới** là ngày nào (chọn thứ thì tự nhảy đến thứ đó gần nhất)
- Đánh xong thì tự chuyển sang kỳ kế tiếp; lặp theo tháng giữ đúng ngày gốc (31/01 → 28/02 → 31/03)
- **Lịch sử** các lần đã làm và **chuỗi** số kỳ liên tiếp không bỏ lỡ; trang **Việc đã xong** có các lần làm gần đây

**Thông báo đẩy** (cron mỗi 5 phút, nên có thể trễ tối đa ~5 phút)
- **Sắp hết hạn** / **Sắp đến kỳ**: mỗi việc chọn nhắc đúng giờ / 5 phút / 15 phút / 1 giờ / 3 giờ / 1 ngày trước
- Hạn cả ngày báo lúc **9:00 sáng**, trong ngày hoặc hôm trước. Đã qua 9:00 lúc tạo thì không báo bù
- **Đến hạn**: việc định kỳ luôn báo; việc thường báo nếu có bật nhắc
- Dịch vụ push lỗi tạm thời thì tự gửi lại, tối đa 30 phút
- Nút **✓ Xong** và **⏰ 10 phút nữa** ngay trên thông báo (Android, máy tính; iPhone chưa hỗ trợ nút)

**Tài khoản**
- Đăng ký / đăng nhập bằng username + mật khẩu (PBKDF2-SHA256, tối đa 10 lần thử mỗi phút)
- Đổi mật khẩu (các máy khác bị đăng xuất và ngừng nhận thông báo), đăng xuất mọi thiết bị, xoá tài khoản
- Múi giờ theo thiết bị của từng người

**Offline**
- Mở app và xem việc khi không có mạng; thêm/sửa/xoá/đánh xong vẫn được, tự đồng bộ khi có mạng lại
- Nhiều máy cùng đánh xong một việc, kể cả lúc offline, chỉ tính một lần
- Dark mode, cài lên màn hình chính như app

## Cấu trúc

Muốn hiểu code xử lý từng luồng ra sao, đọc [docs/](docs/README.md).

```
shared/
  recurrence.js       quy tắc lặp + tính chuỗi, dùng chung cho worker và web
worker/
  src/index.js        router + cron (scheduled)
  src/account.js      đăng ký, đăng nhập, đổi mật khẩu, xoá tài khoản
  src/tasks.js        công việc, hoàn thành, hoàn tác, lịch sử
  src/push-routes.js  đăng ký / gia hạn push, nút trên thông báo
  src/cron.js         gửi nhắc việc
  src/webpush.js      Web Push thuần WebCrypto (VAPID + aes128gcm)
  src/actions.js      token ký HMAC cho nút trên thông báo
  src/auth.js         băm mật khẩu, session
  migrations/         schema D1
  scripts/vapid.mjs   tạo cặp khoá VAPID
web/
  src/store.js        dữ liệu + hàng đợi offline
  src/push.js         bật/tắt thông báo, giữ đăng ký push khớp với server
  src/TodoScreen.jsx  màn hình chính; TaskForm, TaskItem, Composer, Settings…
  src/Sheet.jsx       bảng trượt từ dưới lên, kéo xuống để đóng
  src/MotionList.jsx  chuyển động khi việc được thêm, xoá, đổi chỗ
  src/ui.jsx          các dòng cài đặt kiểu iOS (công tắc, chọn, nhóm)
  src/style.css       màu, cỡ chữ và toàn bộ giao diện
  public/sw.js        service worker (cache, push, nút thông báo)
```

## Tự deploy bằng GitHub Actions

Mỗi lần push lên `main` (hoặc bấm *Run workflow* trong tab Actions), workflow `.github/workflows/deploy.yml` sẽ:
chạy test → tạo Pages project (lần đầu) → áp migration D1 → deploy Worker (chỉ cho phép domain Pages gọi API) → build giao diện với URL của Worker → deploy lên Pages.

Thiết lập một lần:

1. **Tạo API token Cloudflare**: dashboard → My Profile → API Tokens → Create Token → *Custom token* với quyền:
   - Account → **Workers Scripts**: Edit
   - Account → **D1**: Edit
   - Account → **Cloudflare Pages**: Edit
   - Account → **Account Settings**: Read
   - User → **Memberships**: Read (cho Wrangler)
2. **Tạo database D1** (trên máy, đã `npx wrangler login`):
   ```bash
   npx wrangler d1 create todo-pwa
   ```
3. **Tạo khoá VAPID**: `cd worker && npm install && npm run vapid`
4. Trong GitHub repo → **Settings → Secrets and variables → Actions**, thêm:

   | Loại | Tên | Giá trị |
   |---|---|---|
   | Secret | `CLOUDFLARE_API_TOKEN` | token ở bước 1 |
   | Secret | `CLOUDFLARE_ACCOUNT_ID` | Account ID (cột phải trang Workers & Pages) |
   | Secret | `VAPID_PRIVATE_KEY` | khoá riêng ở bước 3 |
   | Variable | `D1_DATABASE_ID` | `database_id` ở bước 2 |
   | Variable | `VAPID_PUBLIC_KEY` | khoá công khai ở bước 3 |
   | Variable | `VAPID_SUBJECT` | `mailto:email-cua-ban@...` |
   | Variable *(tuỳ chọn)* | `ALLOWED_ORIGINS` | mặc định tự lấy domain Pages (vd `https://todo-pwa.pages.dev`); chỉ đặt khi dùng domain riêng |
   | Variable *(tuỳ chọn)* | `ALLOW_REGISTRATION` | `false` để tắt đăng ký |
   | Variable *(tuỳ chọn)* | `PBKDF2_ITERATIONS` | số vòng băm mật khẩu, mặc định `100000`; hạ xuống (vd `50000`) nếu dùng gói Workers Free mà đăng nhập hay lỗi 1102 |
   | Variable *(tuỳ chọn)* | `PAGES_PROJECT` | tên project Pages, mặc định `todo-pwa` |
   | Variable *(tuỳ chọn)* | `API_URL` | URL API nếu dùng domain riêng thay cho `*.workers.dev` |

5. Vào tab **Actions → Deploy to Cloudflare → Run workflow** (hoặc push một commit).

Các giá trị trong bảng được điền vào `wrangler.toml` lúc chạy workflow, nên không cần sửa file đó trong repo.

## Deploy thủ công

Cần Node 20+ và tài khoản Cloudflare. Đăng nhập một lần:

```bash
cd worker && npm install && npx wrangler login
```

### 1. Tạo database D1

```bash
npx wrangler d1 create todo-pwa
```

Chép `database_id` in ra vào `worker/wrangler.toml`, rồi tạo bảng:

```bash
npm run db:migrate
```

### 2. Tạo khoá VAPID cho push

```bash
npm run vapid
```

- Dán `VAPID_PUBLIC_KEY` vào `worker/wrangler.toml` (mục `[vars]`), sửa `VAPID_SUBJECT` thành email của bạn (`mailto:...`).
- Lưu khoá riêng thành secret:

```bash
npx wrangler secret put VAPID_PRIVATE_KEY
```

### 3. Deploy Worker

```bash
npm run deploy
```

Ghi lại URL dạng `https://todo-pwa-api.<subdomain>.workers.dev`.

### 4. Deploy giao diện lên Pages

```bash
cd ../web && npm install
VITE_API_URL=https://todo-pwa-api.<subdomain>.workers.dev npm run build
npx wrangler pages deploy dist --project-name todo-pwa
```

Hoặc nối repo GitHub trong Cloudflare dashboard → Workers & Pages → Create → Pages → Connect to Git:
- Root directory: `web`
- Build command: `npm run build`
- Output: `dist`
- Biến môi trường: `VITE_API_URL` = URL worker ở bước 3

### 5. Khoá CORS (khuyến nghị)

Trong `worker/wrangler.toml`, đặt `ALLOWED_ORIGINS` thành domain Pages của bạn (vd `https://todo-pwa.pages.dev`) rồi `npm run deploy` lại.
Muốn tắt đăng ký công khai sau khi đã tạo tài khoản: `ALLOW_REGISTRATION = "false"`.

## Chạy local

```bash
cd worker && npm install && npm run db:migrate:local && npm run dev   # http://localhost:8787
cd web && npm install && echo "VITE_API_URL=http://localhost:8787" > .env.local && npm run dev
```

Gọi thử cron local: `curl "http://localhost:8787/__scheduled?cron=*/5+*+*+*+*"`.

Test: `cd worker && npm test`.

## Lưu ý về thông báo

- Bấm hình tròn có chữ cái đầu tên bạn ở góc trên → bật **Thông báo trên máy này**; app sẽ gửi một thông báo thử.
- **iPhone/iPad** (iOS 16.4+): phải mở bằng Safari → Chia sẻ → **Thêm vào MH chính**, rồi mở app từ màn hình chính mới bật được thông báo.
- Giờ trong nội dung thông báo theo múi giờ thiết bị của từng người (lấy khi đăng nhập/mở app); `TZ_OFFSET_MINUTES` chỉ là mặc định.
