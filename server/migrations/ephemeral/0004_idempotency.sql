-- Results of mutations by `Idempotency-Key` (05 §4.3). A retry with the same
-- key gets the first answer. Rows go 24 hours after the request (`expires_at`),
-- game intents have no expiry. A reservation whose request never finished is
-- free again after `pending_until`. `scope` is the user id, or `anonymous`.

CREATE TABLE idempotency_keys (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  expires_at TEXT CHECK (expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  pending_until TEXT NOT NULL CHECK (pending_until GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  -- Null while the first request runs.
  result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json)),
  PRIMARY KEY (scope, key)
) STRICT, WITHOUT ROWID;
CREATE INDEX idempotency_keys_expiry ON idempotency_keys (expires_at)
  WHERE expires_at IS NOT NULL;
CREATE INDEX idempotency_keys_pending ON idempotency_keys (pending_until)
  WHERE result_json IS NULL;
