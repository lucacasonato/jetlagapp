-- CI credentials from GitHub Actions OIDC tokens (SEC-07).
--
-- A CI run trades its OIDC token for a short-lived bearer that holds one scope
-- (`deploy` or `release`). The bearer is stored as a hash. `jti` is the OIDC
-- token's id: its unique index is what refuses a second exchange of the same
-- token. Rows are kept a day past their expiry, which is longer than any OIDC
-- token lives.
CREATE TABLE ci_tokens (
  id TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  jti TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL CHECK (scope IN ('deploy', 'release')),
  repository TEXT NOT NULL,
  workflow TEXT NOT NULL,
  environment TEXT NOT NULL,
  ref TEXT NOT NULL,
  run_id TEXT NOT NULL,
  issued_at TEXT NOT NULL CHECK (issued_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  expires_at TEXT NOT NULL CHECK (expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
CREATE INDEX ci_tokens_expires ON ci_tokens (expires_at);

-- `admin_audit` also records the calls of CI runs, which have no admin row.
-- `principal` says which it is: an admin names `admin_user_id`, a CI run
-- names itself in `details_json` (scope, repository, workflow, environment,
-- ref, run id).
CREATE TABLE admin_audit_new (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  principal TEXT NOT NULL DEFAULT 'admin' CHECK (principal IN ('admin', 'ci')),
  admin_user_id TEXT REFERENCES admin_users (id),
  kind TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  CHECK ((principal = 'admin') = (admin_user_id IS NOT NULL))
) STRICT;
INSERT INTO admin_audit_new (id, at, admin_user_id, kind, details_json)
  SELECT id, at, admin_user_id, kind, details_json FROM admin_audit;
DROP TABLE admin_audit;
ALTER TABLE admin_audit_new RENAME TO admin_audit;
CREATE INDEX admin_audit_at ON admin_audit (at);
