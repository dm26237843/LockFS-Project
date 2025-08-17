
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = path.join(__dirname, 'lockfs.db');
const schemaPath = path.join(__dirname, 'schema.sql');

const db = new Database(dbPath);
const schema = fs.readFileSync(schemaPath, 'utf-8');
db.exec(schema);

// helper prepared statements
export const stmts = {
  getFileByPath: db.prepare('SELECT * FROM files WHERE repo_id=? AND path=?'),
  insertFile: db.prepare('INSERT INTO files(repo_id, path, head_rev_id, deleted_flag) VALUES(?, ?, NULL, 0)'),
  markDeleted: db.prepare('UPDATE files SET deleted_flag=1 WHERE file_id=?'),
  getFileById: db.prepare('SELECT * FROM files WHERE file_id=?'),
  listFiles: db.prepare('SELECT * FROM files WHERE repo_id=? ORDER BY path'),
  insertRevision: db.prepare('INSERT INTO revisions(file_id, parent_rev_id, author, ts, msg, total_size) VALUES (?, ?, ?, ?, ?, ?)'),
  getRevision: db.prepare('SELECT * FROM revisions WHERE rev_id=?'),
  setHead: db.prepare('UPDATE files SET head_rev_id=? WHERE file_id=?'),
  insertFileChunk: db.prepare('INSERT INTO file_chunks(rev_id, seq_no, chunk_hash) VALUES (?, ?, ?)'),
  getChunksForRev: db.prepare('SELECT * FROM file_chunks WHERE rev_id=? ORDER BY seq_no'),
  hasChunk: db.prepare('SELECT 1 FROM chunks WHERE chunk_hash=?'),
  insertChunk: db.prepare('INSERT OR IGNORE INTO chunks(chunk_hash, size) VALUES (?, ?)'),
  getLock: db.prepare('SELECT * FROM locks WHERE file_id=?'),
  upsertLock: db.prepare('INSERT INTO locks(file_id, holder_client_id, lease_expiry, fencing_token) VALUES(?, ?, ?, ?) ON CONFLICT(file_id) DO UPDATE SET holder_client_id=excluded.holder_client_id, lease_expiry=excluded.lease_expiry, fencing_token=excluded.fencing_token'),
  releaseLock: db.prepare('DELETE FROM locks WHERE file_id=? AND holder_client_id=?'),
  renewLock: db.prepare('UPDATE locks SET lease_expiry=? WHERE file_id=? AND holder_client_id=?'),
  bumpFencing: db.prepare('UPDATE locks SET fencing_token=fencing_token+1, holder_client_id=?, lease_expiry=? WHERE file_id=?'),
  getReaderLease: db.prepare('SELECT * FROM reader_leases WHERE file_id=? AND client_id=?'),
  upsertReaderLease: db.prepare('INSERT INTO reader_leases(file_id, client_id, lease_expiry) VALUES(?, ?, ?) ON CONFLICT(file_id, client_id) DO UPDATE SET lease_expiry=excluded.lease_expiry'),
  deleteReaderLease: db.prepare('DELETE FROM reader_leases WHERE file_id=? AND client_id=?'),
  countReaders: db.prepare('SELECT COUNT(*) AS n FROM reader_leases WHERE file_id=? AND lease_expiry > ?'),
};

export default db;
