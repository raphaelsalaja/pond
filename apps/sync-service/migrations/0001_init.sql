-- Pond Sync accounts. Libraries are end-to-end encrypted on each device, so nothing here
-- holds a Library key, a password or anything read from a Save.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  trial_ends_at INTEGER NOT NULL,
  quota_bytes INTEGER NOT NULL,
  used_bytes INTEGER NOT NULL DEFAULT 0,
  stripe_customer TEXT UNIQUE,
  subscription_id TEXT,
  subscription_status TEXT,
  renews_at INTEGER,
  -- `created` of the last Stripe event applied, so an older event that arrives late is skipped.
  billing_event_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE INDEX devices_account ON devices (account_id);

CREATE TABLE login_codes (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE libraries (
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  library_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  used_bytes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, library_id)
);

CREATE TABLE billing_events (
  id TEXT PRIMARY KEY,
  received_at INTEGER NOT NULL
);
