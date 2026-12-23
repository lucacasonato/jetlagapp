-- Event store (05 §2.3, §3.3). The event log is append-only: the triggers
-- below refuse UPDATE and DELETE, and force `seq` to be contiguous per game
-- starting at 1. Events are upcast on read, never rewritten.

CREATE TABLE game_events (
  game_id TEXT NOT NULL REFERENCES games (id),
  seq INTEGER NOT NULL CHECK (seq >= 1),
  type TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  -- The event time; for ticks it is the scheduled time, not the wall clock.
  at TEXT NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  -- Server receipt time for intents.
  received_at TEXT CHECK (received_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  -- No foreign key: the log outlives account changes.
  actor_user_id TEXT,
  request_id TEXT,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  PRIMARY KEY (game_id, seq)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER game_events_contiguous
BEFORE INSERT ON game_events
WHEN NEW.seq <> COALESCE(
  (SELECT MAX(seq) FROM game_events WHERE game_id = NEW.game_id), 0
) + 1
BEGIN
  SELECT RAISE(ABORT, 'game_events: seq must be last seq + 1');
END;

CREATE TRIGGER game_events_no_update
BEFORE UPDATE ON game_events
BEGIN
  SELECT RAISE(ABORT, 'game_events is append-only');
END;

CREATE TRIGGER game_events_no_delete
BEFORE DELETE ON game_events
BEGIN
  SELECT RAISE(ABORT, 'game_events is append-only');
END;

CREATE TABLE game_snapshots (
  game_id TEXT NOT NULL REFERENCES games (id),
  -- The snapshot is the state after the event with this seq.
  seq INTEGER NOT NULL CHECK (seq >= 1),
  schema_version INTEGER NOT NULL,
  -- JSON, zstd-compressed.
  state_json BLOB NOT NULL,
  PRIMARY KEY (game_id, seq)
) STRICT, WITHOUT ROWID;

CREATE TABLE game_stream_events (
  game_id TEXT NOT NULL REFERENCES games (id),
  viewer_class TEXT NOT NULL,
  seq INTEGER NOT NULL CHECK (seq >= 1),
  source_seq INTEGER NOT NULL CHECK (source_seq >= 1),
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  PRIMARY KEY (game_id, viewer_class, seq)
) STRICT, WITHOUT ROWID;

CREATE TABLE intent_results (
  game_id TEXT NOT NULL REFERENCES games (id),
  user_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  received_at TEXT NOT NULL CHECK (received_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  PRIMARY KEY (game_id, user_id, request_id)
) STRICT, WITHOUT ROWID;

-- Scheduled local times with the instant derived from them. The instant is
-- recomputed on write and on boot, because the tz database can change.
CREATE TABLE schedule_index (
  id INTEGER PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games (id),
  kind TEXT NOT NULL,
  at_instant TEXT NOT NULL CHECK (at_instant GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  -- RFC 9557, e.g. `2026-12-23T09:00:00+01:00[Europe/Zurich]`.
  source_zoned TEXT NOT NULL,
  UNIQUE (game_id, kind, source_zoned)
) STRICT;
CREATE INDEX schedule_index_at ON schedule_index (at_instant);
