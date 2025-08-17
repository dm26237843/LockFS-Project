
-- Minimal schema for LockFS
PRAGMA journal_mode=WAL;

CREATE TABLE IF NOT EXISTS repos(
  repo_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);

INSERT OR IGNORE INTO repos(repo_id, name) VALUES (1, 'default');

CREATE TABLE IF NOT EXISTS files(
  file_id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_id INTEGER NOT NULL,
  path TEXT NOT NULL,
  head_rev_id INTEGER,
  deleted_flag INTEGER DEFAULT 0,
  UNIQUE(repo_id, path)
);

CREATE TABLE IF NOT EXISTS revisions(
  rev_id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER NOT NULL,
  parent_rev_id INTEGER,
  author TEXT,
  ts INTEGER NOT NULL,
  msg TEXT,
  total_size INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS file_chunks(
  rev_id INTEGER NOT NULL,
  seq_no INTEGER NOT NULL,
  chunk_hash TEXT NOT NULL,
  PRIMARY KEY(rev_id, seq_no)
);

CREATE TABLE IF NOT EXISTS chunks(
  chunk_hash TEXT PRIMARY KEY,
  size INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS locks(
  file_id INTEGER PRIMARY KEY,
  holder_client_id TEXT,
  lease_expiry INTEGER,
  fencing_token INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS reader_leases(
  file_id INTEGER,
  client_id TEXT,
  lease_expiry INTEGER,
  PRIMARY KEY(file_id, client_id)
);
