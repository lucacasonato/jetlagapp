-- What the push service needs to render and send a row later (05 §7.2, §7.3).
-- Text is rendered at send time, in `locale`, with the room facts in
-- `context_json`, so a retry never sends stale text.

ALTER TABLE push_outbox ADD COLUMN game_id TEXT;
ALTER TABLE push_outbox ADD COLUMN urgency TEXT NOT NULL DEFAULT 'normal'
  CHECK (urgency IN ('normal', 'high'));
ALTER TABLE push_outbox ADD COLUMN channel TEXT NOT NULL DEFAULT 'game'
  CHECK (channel IN ('deadlines', 'game', 'chat'));
-- Room units and time zone: `{ "units": "metric", "timeZone": "Europe/Zurich" }`.
ALTER TABLE push_outbox ADD COLUMN context_json TEXT NOT NULL DEFAULT '{}'
  CHECK (json_valid(context_json));
-- Route and ids for the payload. Never text (03 §7.1).
ALTER TABLE push_outbox ADD COLUMN data_json TEXT NOT NULL DEFAULT '{}'
  CHECK (json_valid(data_json));

CREATE INDEX push_outbox_collapse ON push_outbox (device_id, collapse_key)
  WHERE status = 'pending';
