-- The client commits the hash of the 320 px preview next to the file's hash.
ALTER TABLE media_objects ADD COLUMN declared_thumb_sha256 TEXT;
