CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  tz_offset INTEGER,             -- phút lệch so với UTC (VN = 420), NULL = dùng TZ_OFFSET_MINUTES
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT,                -- id do máy khách tạo khi thêm việc offline, để đồng bộ lại không bị trùng
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 0, -- 0 = thường, 1 = quan trọng, 2 = khẩn cấp
  tags TEXT NOT NULL DEFAULT '[]',     -- mảng JSON các nhãn, vd ["nhà","công việc"]
  due_at INTEGER,                -- epoch ms, NULL = no deadline
  done INTEGER NOT NULL DEFAULT 0,
  done_at INTEGER,
  repeat_unit TEXT,              -- 'day' | 'week' | 'month' | NULL
  repeat_every INTEGER NOT NULL DEFAULT 1,
  repeat_days INTEGER,           -- lặp theo thứ: bit d bật = thứ d theo JS (0 = CN … 6 = T7)
  anchor_day INTEGER,            -- ngày gốc của việc lặp theo tháng, để 31 -> 28/2 -> 31/3 không bị trôi thành 28
  remind_before INTEGER,         -- minutes before due_at, NULL = no reminder
  reminded_for INTEGER,          -- due_at value the "due soon" push was sent for
  notified_for INTEGER,          -- due_at value the "due now" push was sent for
  snoozed_until INTEGER,         -- "Nhắc lại sau 10 phút" từ thông báo
  deleted_at INTEGER,            -- xoá mềm để có thể Hoàn tác; cron xoá hẳn sau 7 ngày
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_tasks_user ON tasks(user_id, done);
CREATE INDEX idx_tasks_due ON tasks(done, due_at);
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

CREATE TABLE push_subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_push_user ON push_subs(user_id);
