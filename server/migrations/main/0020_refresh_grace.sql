-- Grace for a rotated refresh token (SRV-18). A refresh that the client never
-- saw the answer to (a navigation cancelled it, the response was lost) leaves
-- the client holding a token the server has already rotated. For a few
-- seconds after a rotation the old token may be presented once more and gets
-- the same new tokens. The answer is sealed with a key derived from the old
-- refresh token's secret, so the database alone cannot open it. The first
-- repeat uses the grace up. Any later use of the old token is reuse.
ALTER TABLE session_refresh_history ADD COLUMN grace_until TEXT
  CHECK (grace_until GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z');
ALTER TABLE session_refresh_history ADD COLUMN grace_sealed TEXT;
ALTER TABLE session_refresh_history ADD COLUMN grace_next_hash TEXT;
CREATE INDEX session_refresh_history_grace ON session_refresh_history (grace_until)
  WHERE grace_until IS NOT NULL;
