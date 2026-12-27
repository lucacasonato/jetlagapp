-- Seekers' map annotations (SRV-22, 02 §4.6). Seeker-private data of one run:
-- only the seeker side of that run reads or writes it, while the run is being
-- played. Rows are never removed: a delete clears the shape and leaves a
-- tombstone, so a device that was offline learns about it. Members are
-- membership ids, never user ids.
CREATE TABLE game_annotations (
  game_id TEXT NOT NULL REFERENCES games (id),
  -- `ann_<Idempotency-Key of the create>`.
  id TEXT NOT NULL CHECK (id GLOB 'ann_*'),
  run_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pin', 'line', 'area', 'label', 'station')),
  -- The shape as the contract has it. NULL once deleted.
  shape_json TEXT CHECK (shape_json IS NULL OR json_valid(shape_json)),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  updated_by TEXT NOT NULL,
  -- Last-writer-wins time of the last applied write (device time, capped at receipt).
  edited_at TEXT NOT NULL CHECK (edited_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  deleted_at TEXT CHECK (deleted_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  -- Grows with every applied write in the game. Clients sync on it.
  rev INTEGER NOT NULL CHECK (rev >= 1),
  CHECK ((deleted_at IS NULL) = (shape_json IS NOT NULL)),
  PRIMARY KEY (game_id, id)
) STRICT, WITHOUT ROWID;

CREATE UNIQUE INDEX game_annotations_rev ON game_annotations (game_id, rev);
CREATE INDEX game_annotations_run ON game_annotations (game_id, run_id, rev);
