-- A library file and its published versions may reference the same R2 key.
ALTER TABLE songs ADD COLUMN hardware TEXT CHECK (
  hardware IS NULL OR (json_valid(hardware) AND json_type(hardware) = 'array')
);

CREATE INDEX idx_user_files_storage ON user_files(user_id, r2_key, file_size);
CREATE INDEX idx_songs_storage ON songs(user_id, r2_key, file_size);
CREATE INDEX idx_songs_parent ON songs(parent_song_id);
CREATE INDEX idx_songs_public_recent ON songs(is_public, created_at DESC, id DESC);

CREATE VIEW storage_references AS
  SELECT user_id, r2_key, file_size FROM user_files
  UNION ALL
  SELECT user_id, r2_key, file_size FROM songs;

-- A short reservation counts against the quota while R2 receives the data.
-- Expired records are a durable retry list for abandoned puts or deletes.
CREATE TABLE storage_pending (
  r2_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  file_size INTEGER NOT NULL CHECK (file_size >= 0),
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_storage_expiry ON storage_pending(user_id, expires_at);

-- Queue cleanup in the same transaction that removes the last reference.
-- R2 keys are generated per account. A new reference can only be created by
-- selecting a still-existing user_files row, never from an arbitrary key.
CREATE TRIGGER file_cleanup AFTER DELETE ON user_files
WHEN NOT EXISTS (
  SELECT 1 FROM storage_references
  WHERE user_id = OLD.user_id AND r2_key = OLD.r2_key
)
BEGIN
  INSERT OR IGNORE INTO storage_pending VALUES (OLD.r2_key, OLD.user_id, 0, 0);
END;

CREATE TRIGGER song_dependents BEFORE DELETE ON songs
BEGIN
  DELETE FROM comments WHERE song_id = OLD.id;
  DELETE FROM ratings WHERE song_id = OLD.id;
  DELETE FROM likes WHERE song_id = OLD.id;
  UPDATE songs SET parent_song_id = NULL WHERE parent_song_id = OLD.id;
END;

CREATE TRIGGER song_cleanup AFTER DELETE ON songs
WHEN NOT EXISTS (
  SELECT 1 FROM storage_references
  WHERE user_id = OLD.user_id AND r2_key = OLD.r2_key
)
BEGIN
  INSERT OR IGNORE INTO storage_pending VALUES (OLD.r2_key, OLD.user_id, 0, 0);
END;
