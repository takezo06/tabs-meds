CREATE TABLE devices (
  id               TEXT PRIMARY KEY,      -- random UUID
  token_hash       TEXT NOT NULL,         -- hex SHA-256 of the bearer token
  endpoint         TEXT NOT NULL UNIQUE,
  p256dh           TEXT NOT NULL,
  auth             TEXT NOT NULL,
  time_zone        TEXT NOT NULL,         -- IANA, validated
  rules_json       TEXT NOT NULL DEFAULT '[]',
  rules_revision   INTEGER NOT NULL DEFAULT 0,
  next_fire_at     INTEGER,               -- unix ms, NULL = nothing scheduled
  failure_count    INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  last_seen_at     INTEGER NOT NULL
);
CREATE INDEX devices_next_fire ON devices(next_fire_at) WHERE next_fire_at IS NOT NULL;

CREATE TABLE snoozes (
  id         TEXT PRIMARY KEY,            -- client snoozeId
  device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  fire_at    INTEGER NOT NULL
);
CREATE INDEX snoozes_fire ON snoozes(fire_at);
