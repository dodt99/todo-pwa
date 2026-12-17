-- Múi giờ của từng user (phút lệch so với UTC, VN = 420). NULL = dùng TZ_OFFSET_MINUTES.
ALTER TABLE users ADD COLUMN tz_offset INTEGER;
-- Ngày trong tháng gốc của việc lặp theo tháng, để 31 -> 28/2 -> 31/3 không bị trôi thành 28.
ALTER TABLE tasks ADD COLUMN anchor_day INTEGER;
