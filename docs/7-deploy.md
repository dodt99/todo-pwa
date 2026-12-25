# 7. Deploy

Code: [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml). Cách tạo token, database và khoá lần đầu nằm ở [README gốc](../README.md#tự-deploy-bằng-github-actions).

Workflow chạy khi push lên `main` hoặc bấm **Run workflow**. Nó không chạy cho nhánh khác hay pull request, nên trước khi merge hãy tự chạy test: `cd worker && npm test`.

```mermaid
flowchart LR
  subgraph test["Job test"]
    t1["npm test (worker)"] --> t2["build thử web"]
  end
  subgraph worker["Job worker"]
    w1["Kiểm tra cấu hình"] --> w2["Tạo/đọc project Pages"]
    w2 --> w3["Điền wrangler.toml"] --> w4["Migration D1"]
    w4 --> w5["Deploy Worker"] --> w6["Đặt VAPID_PRIVATE_KEY"] --> w7["Lấy URL Worker"]
  end
  subgraph web["Job web"]
    b1["Build với URL Worker"] --> b2["Deploy lên Pages"]
  end
  test --> worker --> web
```

## Vì sao theo thứ tự này

- **Project Pages được tạo trong job `worker`**, trước khi deploy Worker. Worker cần biết domain Pages để chỉ cho domain đó gọi API (`ALLOWED_ORIGINS`). Cloudflare có thể thêm hậu tố khi tên đã bị dùng, nên workflow đọc domain thật thay vì tự đoán.
- **Migration chạy trước khi deploy Worker.** Trong khoảng giữa hai bước, Worker cũ chạy với schema mới. Vì vậy migration nên chỉ thêm cột hoặc bảng; xoá hay đổi tên cột sẽ làm bản cũ lỗi trong lúc đó.
- **`VAPID_PRIVATE_KEY` được đặt sau khi deploy**, vì phải có Worker rồi mới gắn secret được.
- **Web build cuối cùng**, vì URL của Worker được ghi cứng vào file JS lúc build qua `VITE_API_URL`. Đổi URL API thì phải build lại.

Hai lần deploy không chạy chồng nhau: lần sau chờ lần trước xong.

## Cấu hình đi từ đâu tới đâu

`wrangler.toml` trong repo chỉ chứa giá trị mặc định và giá trị giữ chỗ. Bước "Fill wrangler.toml" thay chúng bằng biến của GitHub ngay trên máy chạy workflow, không commit lại. Biến nào không đặt thì giữ mặc định.

Riêng `ALLOWED_ORIGINS` mặc định trong file là `"*"`, nhưng khi deploy bằng workflow thì luôn được thay bằng domain Pages, trừ khi bạn tự đặt biến này.

## Người dùng nhận bản mới khi nào

Trang HTML được tải từ mạng trước ([phần 4](4-offline.md#mở-app-khi-không-có-mạng)), nên bản mới có hiệu lực ở lần mở hoặc tải lại app kế tiếp. App đang mở sẵn vẫn chạy code cũ.

Vì vậy API phải chịu được app cũ. Trong `tasks.js` có vài chỗ làm việc này, được ghi chú là "older clients": ví dụ `toggle` không có nội dung thì đảo trạng thái như trước, và sửa việc mà không gửi `allDay` thì giữ giá trị đang có.
