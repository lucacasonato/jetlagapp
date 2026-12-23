-- Rooms, teams, invites and the game row (05 §3.3). `games.id` is the room id.

CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users (id),
  map_version_id TEXT NOT NULL REFERENCES player_map_versions (id),
  -- IANA zone id (`Europe/Zurich`).
  time_zone TEXT NOT NULL,
  -- Schedule fields inside are RFC 9557 strings.
  settings_json TEXT NOT NULL CHECK (json_valid(settings_json)),
  status TEXT NOT NULL CHECK (status IN ('lobby', 'started', 'archived')),
  created_at TEXT NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
CREATE INDEX rooms_owner ON rooms (owner_user_id);

CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms (id),
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  order_hint INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX teams_room ON teams (room_id);

CREATE TABLE room_members (
  room_id TEXT NOT NULL REFERENCES rooms (id),
  user_id TEXT NOT NULL REFERENCES users (id),
  team_id TEXT REFERENCES teams (id),
  role TEXT NOT NULL,
  joined_at TEXT NOT NULL CHECK (joined_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  left_at TEXT CHECK (left_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  PRIMARY KEY (room_id, user_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX room_members_user ON room_members (user_id);

CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms (id),
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES users (id),
  expires_at TEXT NOT NULL CHECK (expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  max_uses INTEGER NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT CHECK (revoked_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
CREATE INDEX invites_room ON invites (room_id);

CREATE TABLE games (
  id TEXT PRIMARY KEY REFERENCES rooms (id),
  rules_version TEXT NOT NULL,
  geo_engine_version TEXT NOT NULL,
  content_version TEXT NOT NULL,
  seed_commitment TEXT NOT NULL,
  -- Encrypted until the game ends.
  seed BLOB,
  started_at TEXT NOT NULL CHECK (started_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  ended_at TEXT CHECK (ended_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  -- Sequence of the latest snapshot in game_snapshots, 0 if none.
  last_snapshot_seq INTEGER NOT NULL DEFAULT 0
) STRICT;
