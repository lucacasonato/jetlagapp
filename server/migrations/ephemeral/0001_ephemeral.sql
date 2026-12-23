-- ephemeral.db (05 §3.1, §3.3): location, outboxes and the heartbeat.
-- Ids from main.db (game, user, device, contact) are plain TEXT: SQLite can't
-- enforce foreign keys across files.

CREATE TABLE location_samples (
  game_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  captured_at TEXT NOT NULL CHECK (captured_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  received_at TEXT NOT NULL CHECK (received_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  acc_m REAL,
  speed REAL,
  heading REAL,
  alt REAL,
  alt_acc REAL,
  source TEXT NOT NULL CHECK (source IN ('fg', 'bg', 'sig')),
  PRIMARY KEY (game_id, user_id, captured_at)
) STRICT, WITHOUT ROWID;
CREATE INDEX location_samples_received ON location_samples (received_at);

CREATE TABLE location_latest (
  game_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  captured_at TEXT NOT NULL CHECK (captured_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  received_at TEXT NOT NULL CHECK (received_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  acc_m REAL,
  speed REAL,
  heading REAL,
  alt REAL,
  alt_acc REAL,
  source TEXT NOT NULL CHECK (source IN ('fg', 'bg', 'sig')),
  PRIMARY KEY (game_id, user_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE push_outbox (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  message_key TEXT NOT NULL,
  args_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(args_json)),
  locale TEXT NOT NULL,
  collapse_key TEXT,
  not_after TEXT CHECK (not_after GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed', 'expired')),
  attempts INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX push_outbox_status ON push_outbox (status);

CREATE TABLE email_outbox (
  id TEXT PRIMARY KEY,
  to_contact_id TEXT NOT NULL,
  template_key TEXT NOT NULL,
  args_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(args_json)),
  locale TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX email_outbox_status ON email_outbox (status);

-- One row, written every 5 s. The outage window on boot is
-- [at, boot time] (05 §2.3).
CREATE TABLE heartbeat (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  at TEXT NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
