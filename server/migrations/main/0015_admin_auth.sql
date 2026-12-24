-- Admin roles and step-up sign-in (05 §5.4, §6.6).
--
-- `strong_auth_at` is the last time the session proved who it is with a
-- passkey assertion or an email code. Sensitive actions need it to be less
-- than 5 minutes old. Social sign-in does not set it.
--
-- `scope = 'admin'` marks the session of the admin CLI. It only reaches admin
-- routes, has no device and no usable refresh token, and lives for hours.
ALTER TABLE sessions ADD COLUMN scope TEXT NOT NULL DEFAULT 'user'
  CHECK (scope IN ('user', 'admin'));
ALTER TABLE sessions ADD COLUMN strong_auth_at TEXT
  CHECK (strong_auth_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z');
ALTER TABLE sessions ADD COLUMN strong_auth_method TEXT
  CHECK (strong_auth_method IN ('passkey', 'email'));

-- The admin scopes of the row, a JSON array of `unlock`, `entitlements` or
-- `deploy`. Only rows with `disabled_at IS NULL` count.
ALTER TABLE admin_users ADD COLUMN scopes_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(scopes_json));

-- Device codes of the admin CLI (RFC 8628 style). Both codes are stored as
-- hashes. The row is single use: the poll that finds it approved takes it.
CREATE TABLE admin_device_codes (
  id TEXT PRIMARY KEY,
  device_hash TEXT NOT NULL UNIQUE,
  user_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  expires_at TEXT NOT NULL CHECK (expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  last_polled_at TEXT CHECK (last_polled_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  approved_at TEXT CHECK (approved_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  approved_by TEXT REFERENCES admin_users (id),
  consumed_at TEXT CHECK (consumed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
CREATE INDEX admin_device_codes_expires ON admin_device_codes (expires_at);
