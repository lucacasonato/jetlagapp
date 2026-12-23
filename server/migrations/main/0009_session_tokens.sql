-- Session tokens (05 §5.4). Only SHA-256 hashes of token secrets are stored.
-- A session holds its current access token. The refresh token is rotated on
-- every use: the hash it replaces moves to `session_refresh_history`, so a
-- token that is used a second time is recognised as reuse.
--
-- For two minutes after a rotation the history row also holds the answer that
-- was given, sealed with a key derived from the old refresh token's secret, so
-- a retry with the same idempotency key gets the same tokens. The database
-- alone cannot open it. Only a hash of the key is stored.

ALTER TABLE sessions ADD COLUMN access_hash TEXT;
ALTER TABLE sessions ADD COLUMN access_expires_at TEXT
  CHECK (access_expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z');

CREATE TABLE session_refresh_history (
  session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  hash TEXT NOT NULL,
  rotated_at TEXT NOT NULL CHECK (rotated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  replay_key_hash TEXT,
  replay_until TEXT CHECK (replay_until GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  replay_sealed TEXT,
  replay_next_hash TEXT,
  replay_access_expires_at TEXT CHECK (replay_access_expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  replay_refresh_expires_at TEXT CHECK (replay_refresh_expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  PRIMARY KEY (session_id, hash)
) STRICT, WITHOUT ROWID;
CREATE INDEX session_refresh_history_rotated ON session_refresh_history (rotated_at);
CREATE INDEX session_refresh_history_replay ON session_refresh_history (replay_until)
  WHERE replay_until IS NOT NULL;
