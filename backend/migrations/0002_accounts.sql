-- Accounts, encrypted sync, caretaker links and alerts (plans/accounts/contract.md, section 6).
-- Every sealed or wrapped column was encrypted on a phone: the server can't open any of them.

CREATE TABLE accounts (
  id                   TEXT PRIMARY KEY,
  username             TEXT NOT NULL UNIQUE,      -- normalized
  auth_hash            TEXT NOT NULL,             -- hex SHA-256 of authKey
  recovery_hash        TEXT NOT NULL,
  public_key           TEXT NOT NULL,
  wrapped_key          TEXT NOT NULL,
  recovery_wrapped_key TEXT NOT NULL,
  sealed_private_key   TEXT NOT NULL,
  sealed_keyring       TEXT NOT NULL,
  keyring_version      INTEGER NOT NULL DEFAULT 1,
  seq                  INTEGER NOT NULL DEFAULT 0,
  created_at           INTEGER NOT NULL,
  last_sync_at         INTEGER
);
CREATE TABLE sessions (
  token_hash   TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id    TEXT REFERENCES devices(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX sessions_account ON sessions(account_id);
CREATE INDEX sessions_device ON sessions(device_id) WHERE device_id IS NOT NULL;
CREATE TABLE pieces (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  version    INTEGER NOT NULL,
  seq        INTEGER NOT NULL,
  sealed     TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, id)
) WITHOUT ROWID;
CREATE INDEX pieces_seq ON pieces(account_id, seq, id);
CREATE TABLE links (
  id             TEXT PRIMARY KEY,
  owner_id       TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,   -- the person being watched
  caretaker_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  started_by     TEXT NOT NULL CHECK (started_by IN ('owner','caretaker')),
  status         TEXT NOT NULL CHECK (status IN ('pending','active')),
  sealed_keyring TEXT,
  alerts         INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL,
  UNIQUE (owner_id, caretaker_id),
  CHECK (owner_id <> caretaker_id)
);
CREATE INDEX links_caretaker ON links(caretaker_id);
CREATE TABLE alert_state (
  account_id    TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  revision      INTEGER NOT NULL,          -- the server's own counter, +1 per PUT
  time_zone     TEXT NOT NULL,
  rules_json    TEXT NOT NULL,
  slots_json    TEXT NOT NULL,
  next_slot_at  INTEGER,
  next_check_at INTEGER
);
CREATE INDEX alert_state_check ON alert_state(next_check_at) WHERE next_check_at IS NOT NULL;
CREATE TABLE alert_inbox (
  device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  link_id    TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  slot_at    INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (device_id, link_id, slot_at)
) WITHOUT ROWID;
