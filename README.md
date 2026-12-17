# Todo PWA

Ứng dụng to-do đơn giản, cài được lên điện thoại (PWA), chạy trên Cloudflare:

- **web/**: giao diện Vite + Preact, deploy lên **Cloudflare Pages**
- **worker/**: API trên **Cloudflare Workers**, dữ liệu trong **D1**, nhắc việc bằng **Cron Trigger** + **Web Push**

## Tính năng

- Đăng ký / đăng nhập bằng username + mật khẩu (mật khẩu băm PBKDF2-SHA256, phiên đăng nhập 30 ngày, tối đa 10 lần thử mỗi phút)
- Thêm, sửa, xoá việc; đánh dấu xong / bỏ đánh dấu
- Hạn chót, ghi chú; việc quá hạn hiện màu đỏ, sắp đến hạn (< 24h) màu vàng
- Việc định kỳ: lặp theo ngày / tuần / tháng, mỗi N kỳ. Đánh xong thì hạn tự chuyển sang kỳ kế tiếp
  (lặp theo tháng giữ đúng ngày gốc: 31/01 → 28/02 → 31/03)
- Thông báo đẩy:
  - **Sắp hết hạn**: mỗi việc chọn nhắc trước 5 phút / 15 phút / 1 giờ / 3 giờ / 1 ngày
  - **Việc định kỳ đến hạn**: báo khi tới lúc làm
- Chạy offline phần giao diện (service worker), hỗ trợ dark mode

Cron chạy mỗi 5 phút, nên thông báo có thể trễ tối đa ~5 phút.

## Cấu trúc

```
worker/
  src/index.js        API + cron (scheduled)
  src/auth.js         băm mật khẩu, session token
  src/webpush.js      Web Push thuần WebCrypto (VAPID + aes128gcm)
  src/recurrence.js   tính hạn kế tiếp cho việc định kỳ
  migrations/         schema D1
  scripts/vapid.mjs   tạo cặp khoá VAPID
web/
  src/App.jsx         giao diện
  public/sw.js        service worker (cache + nhận push)
  public/manifest.webmanifest
```

## Tự deploy bằng GitHub Actions

Mỗi lần push lên `main` (hoặc bấm *Run workflow* trong tab Actions), workflow `.github/workflows/deploy.yml` sẽ:
chạy test → áp migration D1 → deploy Worker → build giao diện với URL của Worker → deploy lên Pages.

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
   | Variable *(tuỳ chọn)* | `ALLOWED_ORIGINS` | vd `https://todo-pwa.pages.dev` |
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

- Bấm biểu tượng 🔕 ở góc trên để bật thông báo; app sẽ gửi một thông báo thử.
- **iPhone/iPad** (iOS 16.4+): phải mở bằng Safari → Chia sẻ → **Thêm vào MH chính**, rồi mở app từ màn hình chính mới bật được thông báo.
- Giờ trong nội dung thông báo theo múi giờ thiết bị của từng người (lấy khi đăng nhập/mở app); `TZ_OFFSET_MINUTES` chỉ là mặc định.
