-- Private analysis of the original floppy entry. Keep the source classification
-- separate from public song metadata and from subsequent revisions.
CREATE TABLE file_catalog (
  file_id TEXT PRIMARY KEY REFERENCES user_files(id) ON DELETE CASCADE,
  source_path TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  metadata TEXT NOT NULL CHECK(json_valid(metadata))
);
CREATE INDEX idx_catalog_original ON file_catalog(sha256);
