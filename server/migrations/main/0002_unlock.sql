-- Unlock and entitlements (05 §3.3, §6).

CREATE TABLE products (
  id TEXT PRIMARY KEY
) STRICT;

CREATE TABLE editions (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id),
  language TEXT NOT NULL,
  print_run_label TEXT,
  isbn TEXT,
  cover_media_ref TEXT,
  line_rules_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(line_rules_json)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  min_active_entries INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE unlock_imports (
  id TEXT PRIMARY KEY,
  edition_id TEXT NOT NULL REFERENCES editions (id),
  imported_by TEXT NOT NULL,
  at TEXT NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  rows_added INTEGER NOT NULL DEFAULT 0,
  rows_changed INTEGER NOT NULL DEFAULT 0,
  rows_retired INTEGER NOT NULL DEFAULT 0,
  report_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(report_json))
) STRICT;

CREATE TABLE unlock_bank (
  id TEXT PRIMARY KEY,
  edition_id TEXT NOT NULL REFERENCES editions (id),
  component TEXT NOT NULL,
  page INTEGER NOT NULL,
  line INTEGER NOT NULL,
  word_index INTEGER NOT NULL,
  answer_hmac TEXT NOT NULL,
  alt_answer_hmacs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(alt_answer_hmacs_json)),
  normalization_profile TEXT NOT NULL,
  profile_version INTEGER NOT NULL,
  pepper_kid TEXT NOT NULL,
  source_row_hash TEXT NOT NULL,
  import_id TEXT NOT NULL REFERENCES unlock_imports (id),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  retired_reason TEXT
) STRICT;
CREATE INDEX unlock_bank_edition ON unlock_bank (edition_id, active);

CREATE TABLE unlock_issued (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  bank_id TEXT NOT NULL REFERENCES unlock_bank (id),
  issued_at TEXT NOT NULL CHECK (issued_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  expires_at TEXT NOT NULL CHECK (expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  answered_at TEXT CHECK (answered_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  result TEXT
) STRICT;
CREATE INDEX unlock_issued_user ON unlock_issued (user_id, issued_at);

CREATE TABLE unlock_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  issued_id TEXT NOT NULL REFERENCES unlock_issued (id),
  at TEXT NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
  ip_prefix TEXT
) STRICT;
CREATE INDEX unlock_attempts_user ON unlock_attempts (user_id, at);

CREATE TABLE entitlements (
  user_id TEXT NOT NULL REFERENCES users (id),
  product_id TEXT NOT NULL REFERENCES products (id),
  source TEXT NOT NULL CHECK (source IN ('challenge', 'admin', 'promo')),
  granted_at TEXT NOT NULL CHECK (granted_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  revoked_at TEXT CHECK (revoked_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  PRIMARY KEY (user_id, product_id)
) STRICT;
