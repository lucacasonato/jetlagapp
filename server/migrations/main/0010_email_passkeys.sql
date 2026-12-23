-- Email codes, magic links, passkey ceremonies and rate counters (05 §5.3, §5.5).
-- Codes and link tokens are stored as keyed hashes (HMAC-SHA-256), never in
-- clear text.

-- A challenge has a code (`expires_at`, 10 minutes) and a link
-- (`link_expires_at`, 15 minutes). Either one consumes the challenge.
ALTER TABLE verification_challenges ADD COLUMN created_at TEXT
  CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z');
ALTER TABLE verification_challenges ADD COLUMN link_expires_at TEXT
  CHECK (link_expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z');
-- Locale of the email and of the user if this sign-in creates one.
ALTER TABLE verification_challenges ADD COLUMN locale TEXT;

-- One row per passkey ceremony in progress. Deleted when used or expired.
-- `user_id` is set for registration and empty for sign-in.
CREATE TABLE passkey_challenges (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'authenticate')),
  user_id TEXT,
  challenge TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK (expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
CREATE INDEX passkey_challenges_expiry ON passkey_challenges (expires_at);

-- Events behind the sliding-window rate limits. `bucket` names the limit and
-- the subject, with the subject hashed.
CREATE TABLE rate_events (
  bucket TEXT NOT NULL,
  at TEXT NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
CREATE INDEX rate_events_bucket ON rate_events (bucket, at);
CREATE INDEX rate_events_at ON rate_events (at);
