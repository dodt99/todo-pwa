-- Hạn "cả ngày": due_at là 9:00 của ngày đó (lúc gửi thông báo), nhưng hết ngày mới tính là quá hạn.
ALTER TABLE tasks ADD COLUMN all_day INTEGER NOT NULL DEFAULT 0;
ALTER TABLE completions ADD COLUMN all_day INTEGER NOT NULL DEFAULT 0; -- của kỳ đã làm
