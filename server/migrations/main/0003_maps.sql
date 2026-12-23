-- Player maps and their versions (05 §3.3, §3.5).

CREATE TABLE player_maps (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users (id),
  title TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK (visibility IN ('private', 'unlisted')),
  recommended_size TEXT,
  created_at TEXT NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
CREATE INDEX player_maps_owner ON player_maps (owner_user_id);

CREATE TABLE player_map_versions (
  id TEXT PRIMARY KEY,
  map_id TEXT NOT NULL REFERENCES player_maps (id),
  version INTEGER NOT NULL,
  definition_json TEXT NOT NULL CHECK (json_valid(definition_json)),
  status TEXT NOT NULL CHECK (status IN ('draft', 'building', 'ready', 'failed')),
  artifact_manifest_json TEXT CHECK (json_valid(artifact_manifest_json)),
  geo_index_key TEXT,
  source_snapshot_json TEXT CHECK (json_valid(source_snapshot_json)),
  built_at TEXT CHECK (built_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  UNIQUE (map_id, version)
) STRICT;
