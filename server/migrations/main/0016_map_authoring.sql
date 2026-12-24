-- Map authoring (02 §1.12): drafts with their op log, builds of a draft,
-- publication into immutable versions, sandbox rooms.

-- `player_maps` gains the `public` visibility, a description, the fork source
-- and a tombstone. A CHECK cannot change in place, so the table is rebuilt.
-- `player_map_versions` points at it, so the check of its foreign key waits
-- for the end of the migration, and the rows go back under the same name.
PRAGMA defer_foreign_keys = ON;

CREATE TEMP TABLE player_maps_old AS SELECT * FROM player_maps;
DROP TABLE player_maps;
CREATE TABLE player_maps (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users (id),
  title TEXT NOT NULL,
  description TEXT,
  visibility TEXT NOT NULL CHECK (visibility IN ('private', 'unlisted', 'public')),
  recommended_size TEXT,
  -- Provenance only: the source version may be collected later.
  forked_from_version_id TEXT,
  created_at TEXT NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  -- Null for a row inserted by code that does not set it: read as `created_at`.
  updated_at TEXT CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  -- A deleted map is hidden from its owner. Versions that rooms use stay.
  deleted_at TEXT CHECK (deleted_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
INSERT INTO player_maps
  (id, owner_user_id, title, visibility, recommended_size, created_at, updated_at)
  SELECT id, owner_user_id, title, visibility, recommended_size, created_at, created_at
  FROM player_maps_old;
DROP TABLE player_maps_old;
CREATE INDEX player_maps_owner ON player_maps (owner_user_id);
CREATE INDEX player_maps_public ON player_maps (visibility) WHERE visibility = 'public' AND deleted_at IS NULL;

-- A version is the content-addressed result of a build (`id` is `mv_` plus
-- the hash). `version` is its number in the map. A preview has a negative
-- number, so a map can keep the old one while a sandbox room moves to the
-- next. The build state in `status` is `ready` for every row.
ALTER TABLE player_map_versions ADD COLUMN lifecycle TEXT NOT NULL DEFAULT 'current'
  CHECK (lifecycle IN ('preview', 'current', 'superseded', 'deprecated'));
ALTER TABLE player_map_versions ADD COLUMN changelog TEXT NOT NULL DEFAULT '';
ALTER TABLE player_map_versions ADD COLUMN published_at TEXT
  CHECK (published_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z');
ALTER TABLE player_map_versions ADD COLUMN published_by TEXT REFERENCES users (id);
ALTER TABLE player_map_versions ADD COLUMN deprecated_at TEXT
  CHECK (deprecated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z');
-- Previews expire; published versions do not.
ALTER TABLE player_map_versions ADD COLUMN expires_at TEXT
  CHECK (expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z');
ALTER TABLE player_map_versions ADD COLUMN previous_version_id TEXT;
ALTER TABLE player_map_versions ADD COLUMN manifest_path TEXT;
ALTER TABLE player_map_versions ADD COLUMN manifest_sha256 TEXT;
-- The pipeline's `BuildSummary`.
ALTER TABLE player_map_versions ADD COLUMN summary_json TEXT
  CHECK (json_valid(summary_json));
-- Validation report, question availability, stats and attribution, read from
-- the bundle when the build ended.
ALTER TABLE player_map_versions ADD COLUMN facts_json TEXT
  CHECK (json_valid(facts_json));
-- What changed against `previous_version_id`, for the banner of a lobby.
ALTER TABLE player_map_versions ADD COLUMN diff_json TEXT
  CHECK (json_valid(diff_json));
CREATE INDEX player_map_versions_map ON player_map_versions (map_id, lifecycle);

-- One draft per map. `document_json` is the working copy of the build inputs.
CREATE TABLE map_drafts (
  map_id TEXT PRIMARY KEY REFERENCES player_maps (id),
  revision INTEGER NOT NULL DEFAULT 0,
  document_json TEXT NOT NULL CHECK (json_valid(document_json)),
  -- Null for a row inserted by code that does not set it: read as `created_at`.
  updated_at TEXT CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  -- The soft lock of the editing session (02 §1.12).
  lock_session_id TEXT,
  lock_user_id TEXT REFERENCES users (id),
  lock_expires_at TEXT CHECK (lock_expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;

-- The persisted op log behind undo and redo. Rows with `undone = 1` are the
-- redo stack, always the highest `seq` values.
CREATE TABLE map_draft_ops (
  map_id TEXT NOT NULL REFERENCES player_maps (id),
  seq INTEGER NOT NULL,
  label TEXT,
  forward_json TEXT NOT NULL CHECK (json_valid(forward_json)),
  inverse_json TEXT NOT NULL CHECK (json_valid(inverse_json)),
  undone INTEGER NOT NULL DEFAULT 0 CHECK (undone IN (0, 1)),
  actor_user_id TEXT NOT NULL REFERENCES users (id),
  at TEXT NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  PRIMARY KEY (map_id, seq)
) STRICT, WITHOUT ROWID;

-- A pipeline build of one draft state. The pipeline's own progress is in
-- memory; this row is what survives a restart.
CREATE TABLE map_builds (
  id TEXT PRIMARY KEY,
  -- The id of the build in the pipeline. It can be shared by two maps with the same inputs.
  pipeline_build_id TEXT NOT NULL,
  map_id TEXT NOT NULL REFERENCES player_maps (id),
  draft_revision INTEGER NOT NULL,
  input_hash TEXT NOT NULL,
  inputs_json TEXT NOT NULL CHECK (json_valid(inputs_json)),
  previous_version_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('running', 'succeeded', 'failed', 'lost')),
  -- `BuildSummary` when it succeeded, the failure code and params when not.
  summary_json TEXT CHECK (json_valid(summary_json)),
  failure_json TEXT CHECK (json_valid(failure_json)),
  -- Read from the bundle once, when the build succeeded: the report, stats
  -- and availability, and the diff against `previous_version_id`.
  facts_json TEXT CHECK (json_valid(facts_json)),
  diff_json TEXT CHECK (json_valid(diff_json)),
  requested_by TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  finished_at TEXT CHECK (finished_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
CREATE INDEX map_builds_map ON map_builds (map_id, created_at);

-- A sandbox room is a room with a row here. It pins the preview version of
-- its map and is deleted after `expires_at`.
CREATE TABLE map_sandboxes (
  room_id TEXT PRIMARY KEY REFERENCES rooms (id),
  map_id TEXT NOT NULL REFERENCES player_maps (id),
  owner_user_id TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  expires_at TEXT NOT NULL CHECK (expires_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
CREATE INDEX map_sandboxes_map ON map_sandboxes (map_id);
CREATE INDEX map_sandboxes_expiry ON map_sandboxes (expires_at);
