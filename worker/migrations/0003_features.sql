-- Xoá mềm để có thể Hoàn tác; cron xoá hẳn sau 7 ngày.
ALTER TABLE tasks ADD COLUMN deleted_at INTEGER;
-- 0 = thường, 1 = quan trọng, 2 = khẩn cấp
ALTER TABLE tasks ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;
-- Mảng JSON các nhãn, vd ["nhà","công việc"]
ALTER TABLE tasks ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
-- Lặp theo thứ trong tuần: bit d bật = thứ d theo JS (0 = CN … 6 = T7)
ALTER TABLE tasks ADD COLUMN repeat_days INTEGER;
-- "Nhắc lại sau 10 phút" từ thông báo
ALTER TABLE tasks ADD COLUMN snoozed_until INTEGER;
-- Id do máy khách tạo khi thêm việc offline, để đồng bộ lại không bị trùng
ALTER TABLE tasks ADD COLUMN client_id TEXT;
CREATE UNIQUE INDEX idx_tasks_client ON tasks(user_id, client_id);
CREATE INDEX idx_tasks_deleted ON tasks(deleted_at);

-- Mỗi lần hoàn thành một việc định kỳ
CREATE TABLE completions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  due_at INTEGER NOT NULL,        -- hạn của kỳ đã làm
  completed_at INTEGER NOT NULL,
  prev_done_at INTEGER            -- done_at trước đó, để Hoàn tác
);
CREATE INDEX idx_completions_task ON completions(task_id, id);
CREATE INDEX idx_completions_user ON completions(user_id, completed_at);
