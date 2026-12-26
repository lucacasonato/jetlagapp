-- Every stored result has an expiry (05 §4.3). Game routes kept theirs with
-- no expiry; they answer replays from the game's own record now. Rows that
-- were stored that way are kept for 24 hours more, then purged.

CREATE TABLE idempotency_keys_new (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK (expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  pending_until TEXT NOT NULL CHECK (pending_until GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  -- Null while the first request runs.
  result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json)),
  PRIMARY KEY (scope, key)
) STRICT, WITHOUT ROWID;

INSERT INTO idempotency_keys_new
  (scope, key, fingerprint, expires_at, pending_until, result_json)
SELECT scope, key, fingerprint,
       COALESCE(expires_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+24 hours')),
       pending_until, result_json
FROM idempotency_keys;

DROP TABLE idempotency_keys;
ALTER TABLE idempotency_keys_new RENAME TO idempotency_keys;

CREATE INDEX idempotency_keys_expiry ON idempotency_keys (expires_at);
CREATE INDEX idempotency_keys_pending ON idempotency_keys (pending_until)
  WHERE result_json IS NULL;
