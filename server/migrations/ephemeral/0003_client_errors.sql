-- Client error fingerprints (05 §9.4). One row per fingerprint, kept 30 days
-- after the last report. Reports are scrubbed before they get here.

CREATE TABLE client_errors (
  fingerprint TEXT PRIMARY KEY CHECK (length(fingerprint) = 16),
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  message TEXT NOT NULL,
  first_seen TEXT NOT NULL CHECK (first_seen GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  last_seen TEXT NOT NULL CHECK (last_seen GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z'),
  count INTEGER NOT NULL CHECK (count >= 1),
  releases_json TEXT NOT NULL CHECK (json_valid(releases_json)),
  sample_report_json TEXT NOT NULL CHECK (json_valid(sample_report_json)),
  -- Set when the sample stack has been resolved through the source maps.
  resolved_stack_json TEXT CHECK (resolved_stack_json IS NULL OR json_valid(resolved_stack_json)),
  symbolication TEXT CHECK (symbolication IS NULL OR symbolication IN ('resolved', 'partial', 'missing_maps', 'unsupported'))
) STRICT;
CREATE INDEX client_errors_last_seen ON client_errors (last_seen DESC, fingerprint DESC);
