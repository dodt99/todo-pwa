# 6. Giao diện

Code: [`web/src/`](../web/src). Dùng Preact, không có router và không có thư viện quản lý state.

## Các phần ghép lại

```mermaid
flowchart TD
  main["main.jsx<br/>khởi động, đăng ký service worker"] --> App["App.jsx<br/>đã đăng nhập chưa?"]
  App -->|chưa| Auth["AuthScreen"]
  App -->|rồi| Todo["TodoScreen.jsx<br/>màn hình chính"]
  Todo --> Store["useTaskStore (store.js)<br/>dữ liệu + hàng đợi"]
  Todo --> List["MotionList → TaskItem<br/>danh sách"]
  Todo --> Composer["Composer<br/>ô Việc mới"]
  Todo --> Form["TaskForm<br/>form chi tiết"]
  Todo --> Settings["Settings<br/>tài khoản"]
  Form --> Sheet["Sheet<br/>bảng trượt từ dưới lên"]
  Settings --> Sheet
```

`TodoScreen` giữ gần như toàn bộ state của màn hình: từ khoá tìm kiếm, nhãn đang lọc, cách sắp xếp, việc đang mở form, thanh hoàn tác. Dữ liệu việc nằm trong `useTaskStore` ([phần 4](4-offline.md)).

Các file phụ trợ:

| File | Vai trò |
|---|---|
| `api.js` | gọi API, gắn token; mất mạng thì ném lỗi có `status = 0` |
| `format.js` | hiển thị ngày giờ, chia nhóm, bỏ dấu để tìm kiếm |
| `ui.jsx` | các dòng trong form: công tắc, ô chọn, nhóm |
| `motion.js` | đường cong chuyển động dùng chung, theo dõi bàn phím ảo |
| `usePush.js` | trạng thái công tắc thông báo |

## Từ dữ liệu đến danh sách trên màn hình

Mỗi lần render, `TodoScreen` tính lại từ đầu:

1. Lấy `tasks` từ store. Việc vừa được tick thì tạm dùng bản cũ trong 600 ms để dòng đó chưa nhảy chỗ.
2. Bỏ việc đang được xoá, giữ việc đúng trang đang xem (chưa xong hoặc đã xong).
3. Lọc theo nhãn và từ khoá. `fold` bỏ dấu cả hai phía, nên gõ "dong tien" tìm ra "Đóng tiền". Tìm trong tiêu đề, ghi chú và nhãn.
4. Sắp xếp theo hạn hoặc theo ưu tiên. Trang Việc đã xong luôn xếp cái mới xong lên đầu.
5. `groupTasks` chia nhóm: Quá hạn, Hôm nay, Ngày mai, 7 ngày tới, Sau đó, Không có hạn. Sắp theo ưu tiên thì chia theo ba mức ưu tiên.

Màn hình tự render lại mỗi phút để việc vừa quá hạn được chuyển nhóm.

Để danh sách dài vẫn nhanh, `TaskItem` chỉ render lại khi props của nó đổi. Vì vậy `actions` phải là cùng một object qua mọi lần render; nếu bạn thêm prop mới, tránh truyền hàm hay object tạo ngay trong JSX.

## Hai trang

Trang chính và trang **Việc đã xong** là cùng một `TodoScreen` với state `view` khác nhau. Mở trang đã xong thì thêm một mục vào lịch sử trình duyệt (`history.pushState`), nhờ vậy nút Back của điện thoại quay về trang chính. Vị trí cuộn của trang chính được giữ lại.

## Form và bảng trượt

`Sheet` là khung chung cho form và trang tài khoản, dựng trên thẻ `<dialog>`. Đóng bằng cách kéo thanh tiêu đề xuống (màn hình hẹp), bấm ra ngoài hoặc phím Escape.

- `TaskForm` so nội dung hiện tại với lúc mở. Có thay đổi thì ba cách đóng trên sẽ hỏi "Bỏ những thay đổi chưa lưu?". Riêng nút **Huỷ** đóng luôn, không hỏi.
- Bấm **Lưu** mà server báo lỗi thì form vẫn mở và hiện lỗi. Lúc mất mạng, thay đổi vào hàng đợi và form đóng như bình thường.

## Vuốt và chuyển động

- **Vuốt trái** (`useSwipe` trong `TaskItem.jsx`): vuốt ngắn thì hiện nút Xoá, vuốt dài hoặc nhanh thì xoá luôn. Chỉ dùng cho cảm ứng và bút; dùng chuột thì có nút thùng rác khi rê vào.
- **Danh sách** (`MotionList`): đo vị trí từng dòng trước và sau mỗi lần cập nhật rồi cho dòng trượt từ chỗ cũ sang chỗ mới. Mỗi phần tử cần chuyển động phải có thuộc tính `data-flip` với giá trị không trùng.
- Máy bật chế độ giảm chuyển động thì danh sách và bảng trượt đổi ngay, không chạy hiệu ứng.
- `trackKeyboard` ghi chiều cao bàn phím ảo vào biến CSS `--kb`, để ô "Việc mới" nằm ngay trên bàn phím.
