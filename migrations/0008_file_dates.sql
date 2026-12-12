-- UTC ISO for browser uploads. Verified disk clocks have no timezone suffix.
-- Leave unknown dates empty, separate from cloud creation and revision times.
ALTER TABLE user_files ADD COLUMN source_modified_at TEXT;
