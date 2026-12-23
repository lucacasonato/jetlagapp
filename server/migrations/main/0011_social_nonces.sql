-- Server-issued nonces for Apple and Google sign-in (05 §5.3, §5.5). The ID
-- token carries SHA-256(nonce) in its `nonce` claim. Only that hash is stored.
-- A nonce works once, within ten minutes.

CREATE TABLE social_nonces (
  nonce_hash TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL CHECK (expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  consumed_at TEXT CHECK (consumed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT, WITHOUT ROWID;
CREATE INDEX social_nonces_expiry ON social_nonces (expires_at);
