-- Live-update bundles and their channels (05 §1.5, §10.6).
--
-- `app_bundles` is the release row: one per signed web bundle, written by the
-- release CI after the zip is in the `app-bundles` bucket. Rows are never
-- changed. `bundle_channels` says which bundles each channel offers, newest
-- first, at which rollout percentage, and whether the rollout is frozen.

-- SRV-02 created `bundle_channels` as one pointer per channel and platform,
-- and nothing has written to it. The manifest needs the whole list of a
-- channel (a shell that cannot run the newest bundle gets the one before), so
-- the table is replaced.
DROP TABLE bundle_channels;

CREATE TABLE app_bundles (
  bundle_id TEXT PRIMARY KEY CHECK (bundle_id GLOB '[A-Za-z0-9._-]*' AND length(bundle_id) <= 64),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  -- base64 RSASSA-PKCS1-v1_5 over SHA-256 of the zip.
  signature TEXT NOT NULL,
  bridge_major INTEGER NOT NULL CHECK (bridge_major >= 0),
  min_bridge_minor INTEGER NOT NULL CHECK (min_bridge_minor >= 0),
  min_build INTEGER NOT NULL CHECK (min_build >= 0),
  min_server_api INTEGER NOT NULL CHECK (min_server_api >= 0),
  tag TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  created_at TEXT NOT NULL CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;

CREATE TABLE bundle_channels (
  channel TEXT NOT NULL CHECK (channel IN ('production', 'beta', 'internal')),
  bundle_id TEXT NOT NULL REFERENCES app_bundles (bundle_id),
  rollout_percent INTEGER NOT NULL CHECK (rollout_percent BETWEEN 0 AND 100),
  added_at TEXT NOT NULL CHECK (added_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  -- A frozen rollout keeps its percentage and cannot be widened until it is
  -- resumed (05 §9.5).
  frozen_at TEXT CHECK (frozen_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  frozen_reason TEXT,
  PRIMARY KEY (channel, bundle_id)
) STRICT;
CREATE INDEX bundle_channels_newest ON bundle_channels (channel, added_at DESC, bundle_id DESC);
