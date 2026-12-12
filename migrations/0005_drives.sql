-- Membership is private to the owner's library. Email is the identity an
-- invitee must verify, so inviting someone never creates a second account.
CREATE TABLE drive_members (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK(email = lower(trim(email))),
  role TEXT NOT NULL CHECK(role IN ('viewer', 'editor')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (owner_id, email)
);
CREATE INDEX idx_drive_members_email ON drive_members(email);

-- Rate limits survive failed deliveries and revocations. A reservation never
-- grants access. Cancellation prevents an in-flight send from adding it back.
CREATE TABLE drive_invite_attempts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  cancelled INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_drive_invites_recipient ON drive_invite_attempts(recipient_hash, created_at);
CREATE INDEX idx_drive_invites_owner ON drive_invite_attempts(owner_id, created_at);
CREATE INDEX idx_drive_invites_expiry ON drive_invite_attempts(created_at);
