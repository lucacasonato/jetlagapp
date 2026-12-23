-- Media index, job queue, bundle channels and admin (05 §3.3).
-- The push and email outboxes live in ephemeral.db (05 §3.1).

CREATE TABLE media_objects (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users (id),
  game_id TEXT REFERENCES games (id),
  purpose TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'pending', 'uploading', 'uploaded', 'processing', 'ready', 'rejected', 'deleted'
  )),
  declared_sha256 TEXT,
  mime TEXT,
  bytes INTEGER,
  width INTEGER,
  height INTEGER,
  -- ISO 8601 duration, e.g. `PT12S`.
  duration TEXT CHECK (duration GLOB 'PT*'),
  bucket_key TEXT,
  multipart_upload_id TEXT,
  part_size INTEGER,
  derived_keys_json TEXT CHECK (json_valid(derived_keys_json)),
  -- Receipt time of the intent that committed this media.
  committed_at TEXT CHECK (committed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  created_at TEXT NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  delete_after TEXT CHECK (delete_after GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
CREATE INDEX media_objects_owner ON media_objects (owner_user_id);
CREATE INDEX media_objects_game ON media_objects (game_id);
CREATE INDEX media_objects_delete_after ON media_objects (delete_after);

-- SQLite-backed job queue (05 §2.3).
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  run_at TEXT NOT NULL CHECK (run_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_until TEXT CHECK (lease_until GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  last_error TEXT
) STRICT;
CREATE INDEX jobs_run_at ON jobs (run_at);

CREATE TABLE bundle_channels (
  channel TEXT NOT NULL,
  platform TEXT NOT NULL,
  bundle_id TEXT NOT NULL,
  requires_native TEXT,
  rollout_percent INTEGER NOT NULL DEFAULT 100 CHECK (rollout_percent BETWEEN 0 AND 100),
  updated_at TEXT NOT NULL CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  PRIMARY KEY (channel, platform)
) STRICT, WITHOUT ROWID;

CREATE TABLE admin_users (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users (id),
  created_at TEXT NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  disabled_at TEXT CHECK (disabled_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;

CREATE TABLE admin_audit (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  admin_user_id TEXT NOT NULL REFERENCES admin_users (id),
  kind TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json))
) STRICT;
CREATE INDEX admin_audit_at ON admin_audit (at);
