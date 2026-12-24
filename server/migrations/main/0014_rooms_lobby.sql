-- Lobby data on rooms, members, invites and games (03 §4.2-4.4, 05 §3.3).
-- No new tables: the columns below are what the lobby needs on top of 0004.

-- The room name for lists and invite previews.
ALTER TABLE rooms ADD COLUMN name TEXT NOT NULL DEFAULT '';

-- The pseudonym of a member in the event log and the stream names (05 §4.4).
-- It is not the user id, so a game archive never shows accounts.
ALTER TABLE room_members ADD COLUMN membership_id TEXT;
CREATE UNIQUE INDEX room_members_membership ON room_members (membership_id);
-- "I'm ready" (03 §4.4). Cleared when the map, size or units change.
ALTER TABLE room_members ADD COLUMN ready_at TEXT CHECK (ready_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z');
-- What the member's client last reported: notifications, location, app
-- version, offline pack and cached bundle. Never trusted for anything but the
-- readiness rows.
ALTER TABLE room_members ADD COLUMN report_json TEXT CHECK (report_json IS NULL OR json_valid(report_json));
-- The host accepted an external tracker for a member whose location is denied.
ALTER TABLE room_members ADD COLUMN tracker_override INTEGER NOT NULL DEFAULT 0 CHECK (tracker_override IN (0, 1));

-- A join code beside the link token, both stored as keyed hashes.
ALTER TABLE invites ADD COLUMN code_hash TEXT;
CREATE UNIQUE INDEX invites_code ON invites (code_hash);
ALTER TABLE invites ADD COLUMN created_at TEXT CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z');
CREATE INDEX invites_creator ON invites (created_by);

-- The room facts the game lifecycle runs on, frozen at start (RULES-04
-- `GameConfig`), and the hiding order. Both are public once the game starts.
ALTER TABLE games ADD COLUMN config_json TEXT CHECK (config_json IS NULL OR json_valid(config_json));
ALTER TABLE games ADD COLUMN hiding_order_json TEXT CHECK (hiding_order_json IS NULL OR json_valid(hiding_order_json));
