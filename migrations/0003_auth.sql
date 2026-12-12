-- One row reserves a login delivery, including failed deliveries. New rows
-- hold keyed digests of the normalized address, source IP and one-time code.
ALTER TABLE otp_codes ADD COLUMN source_hash TEXT;
CREATE INDEX IF NOT EXISTS idx_otp_email_time ON otp_codes(email, created_at);
CREATE INDEX IF NOT EXISTS idx_otp_source_time ON otp_codes(source_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_otp_created_at ON otp_codes(created_at);

-- Old plaintext challenges must not remain usable after the cutover.
DELETE FROM otp_codes WHERE source_hash IS NULL;
