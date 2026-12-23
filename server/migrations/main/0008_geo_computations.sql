-- Geo replay log (05 §2.5.3, §2.5.4). One row per computed answer or curse
-- condition check, with the inputs and the result, so the computation can be
-- recomputed on the pinned map version and compared. Server only: nothing in
-- this table is projected to a viewer stream. Append-only.

CREATE TABLE geo_computations (
  id INTEGER PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games (id),
  kind TEXT NOT NULL CHECK (kind IN ('answer', 'conditions')),
  -- The question id or the card id.
  subject TEXT NOT NULL,
  -- The instant the computation was judged at (the Send tap, the ask, the cast).
  at TEXT NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  map_version_id TEXT NOT NULL,
  geo_algo_version TEXT NOT NULL,
  geo_engine_version TEXT NOT NULL,
  inputs_json TEXT NOT NULL CHECK (json_valid(inputs_json)),
  outputs_json TEXT NOT NULL CHECK (json_valid(outputs_json))
) STRICT;
CREATE INDEX geo_computations_game ON geo_computations (game_id, id);

CREATE TRIGGER geo_computations_no_update
BEFORE UPDATE ON geo_computations
BEGIN
  SELECT RAISE(ABORT, 'geo_computations is append-only');
END;

CREATE TRIGGER geo_computations_no_delete
BEFORE DELETE ON geo_computations
BEGIN
  SELECT RAISE(ABORT, 'geo_computations is append-only');
END;
