-- Release health of live-update bundles (05 §9.2, §9.5). The counts that decide
-- whether a rollout freezes, kept here so an api restart does not forget them.
-- They name bundles and error fingerprints only, never a device or a user.

-- One row per bundle that reported a new fingerprint or started a session.
-- `first_at` is the first report of a new fingerprint. `first_window` is the
-- number of reports in the hour after it: the baseline the next bundle on the
-- channel is compared with.
CREATE TABLE bundle_health (
  bundle_id TEXT PRIMARY KEY,
  first_at TEXT CHECK (first_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  first_window INTEGER NOT NULL DEFAULT 0 CHECK (first_window >= 0)
) STRICT, WITHOUT ROWID;

-- Fingerprints that were new while this bundle ran.
CREATE TABLE bundle_health_fingerprints (
  bundle_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY (bundle_id, fingerprint)
) STRICT, WITHOUT ROWID;

-- Reports of those fingerprints, summed per second.
CREATE TABLE bundle_health_events (
  bundle_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  at TEXT NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].000Z'),
  count INTEGER NOT NULL CHECK (count > 0),
  PRIMARY KEY (bundle_id, fingerprint, at)
) STRICT, WITHOUT ROWID;
CREATE INDEX bundle_health_events_at ON bundle_health_events (at);

-- Sessions of a bundle (manifest requests that name it), summed per second.
CREATE TABLE bundle_health_sessions (
  bundle_id TEXT NOT NULL,
  at TEXT NOT NULL CHECK (at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].000Z'),
  count INTEGER NOT NULL CHECK (count > 0),
  PRIMARY KEY (bundle_id, at)
) STRICT, WITHOUT ROWID;
CREATE INDEX bundle_health_sessions_at ON bundle_health_sessions (at);
