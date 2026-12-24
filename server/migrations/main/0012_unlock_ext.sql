-- Unlock extensions (05 §6): the two products, attempt kinds (answer or skip),
-- one bank row per position and an index for the per-IP limit.

INSERT INTO products (id) VALUES ('base'), ('exp1');

ALTER TABLE unlock_attempts
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'answer' CHECK (kind IN ('answer', 'skip'));

CREATE UNIQUE INDEX unlock_bank_position
  ON unlock_bank (edition_id, component, page, line, word_index);

CREATE INDEX unlock_attempts_ip ON unlock_attempts (ip_prefix, at);
