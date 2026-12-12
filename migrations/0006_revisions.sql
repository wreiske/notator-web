-- Existing private files are revision 1. The active version remains in
-- user_files so that links, publishing and the library see one atomic change.
ALTER TABLE user_files ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE user_files ADD COLUMN revised_at TEXT;
ALTER TABLE user_files ADD COLUMN revised_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE user_files ADD COLUMN restored_from INTEGER;

CREATE TABLE file_revisions (
  file_id TEXT NOT NULL REFERENCES user_files(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  r2_key TEXT NOT NULL,
  file_size INTEGER,
  created_at TEXT NOT NULL,
  author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  restored_from INTEGER,
  PRIMARY KEY (file_id, revision)
);
CREATE INDEX idx_revision_storage ON file_revisions(user_id, r2_key, file_size);

-- Restoring creates another reference to immutable data. Published songs
-- remain pinned to exactly the version the owner published.
DROP VIEW storage_references;
CREATE VIEW storage_references AS
  SELECT user_id, r2_key, file_size FROM user_files
  UNION ALL
  SELECT user_id, r2_key, file_size FROM songs
  UNION ALL
  SELECT user_id, r2_key, file_size FROM file_revisions;

CREATE TRIGGER revision_cleanup AFTER DELETE ON file_revisions
WHEN NOT EXISTS (
  SELECT 1 FROM storage_references
  WHERE user_id = OLD.user_id AND r2_key = OLD.r2_key
)
BEGIN
  INSERT OR IGNORE INTO storage_pending VALUES (OLD.r2_key, OLD.user_id, 0, 0);
END;

-- Archive the previous head only if the revision check succeeded. Keep
-- revision 1 and the ten most recent revisions, including the current one.
CREATE TRIGGER archive_revision AFTER UPDATE OF revision ON user_files
WHEN NEW.revision = OLD.revision + 1
BEGIN
  INSERT INTO file_revisions
    (file_id, revision, user_id, r2_key, file_size, created_at, author_id, restored_from)
  VALUES (OLD.id, OLD.revision, OLD.user_id, OLD.r2_key, OLD.file_size,
    COALESCE(OLD.revised_at, OLD.created_at, datetime('now')),
    CASE WHEN OLD.revision = 1 THEN OLD.user_id ELSE OLD.revised_by END,
    OLD.restored_from);

  DELETE FROM file_revisions WHERE file_id = NEW.id
    AND revision > 1 AND revision <= NEW.revision - 10;
END;
