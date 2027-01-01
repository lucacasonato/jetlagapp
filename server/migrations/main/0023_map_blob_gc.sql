-- Map files that no version needs any more (02 §1.12). A build's files are in
-- the `maps` bucket under `pm/{versionId}/`. When a map is deleted, or a
-- version is collected, that prefix is queued here and the sweep deletes the
-- files once `due_at` has passed and nothing uses the prefix. The wait covers
-- the pipeline, which keeps a finished job for its inputs in memory and would
-- hand out files that are gone if they were deleted at once.
CREATE TABLE map_blob_gc (
  prefix TEXT PRIMARY KEY,
  version_id TEXT NOT NULL,
  due_at TEXT NOT NULL CHECK (due_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-6][0-9].[0-9][0-9][0-9]Z')
) STRICT;
CREATE INDEX map_blob_gc_due ON map_blob_gc (due_at);
