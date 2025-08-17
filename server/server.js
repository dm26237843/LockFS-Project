
import express from 'express';
import morgan from 'morgan';
import bodyParser from 'body-parser';
import http from 'http';
import { stmts } from './db.js';
import db from './db.js';
import { setupWS } from './ws.js';
import { nowSec, ok, bad, ensureClientId } from './utils.js';
import { hasChunkFile, writeChunk, readChunk } from './storage.js';

const app = express();
app.use(morgan('dev'));
app.use(bodyParser.json({limit:'50mb'}));
app.use(bodyParser.raw({type: 'application/octet-stream', limit:'100mb'}));

const server = http.createServer(app);
const notifier = setupWS(server);

const PORT = process.env.PORT || 3000;

// helper to purge expired leases
function purgeExpired() {
  const now = nowSec();
  db.exec(`DELETE FROM reader_leases WHERE lease_expiry <= ${now}`);
  // Locks: do not delete row (we keep fencing token), just clear holder if expired
  const expired = db.prepare('SELECT file_id FROM locks WHERE lease_expiry <= ? AND holder_client_id IS NOT NULL').all(now);
  const clear = db.prepare('UPDATE locks SET holder_client_id=NULL WHERE file_id=?');
  for (const r of expired) { clear.run(r.file_id); notifier.notifyLockEvent(r.file_id, 'expired', null); }
}
setInterval(purgeExpired, 5000);

// --------- ROUTES ----------

// List files with counts
app.get('/repos/:repo_id/files', (req,res)=>{
  const repo_id = Number(req.params.repo_id);
  const rows = stmts.listFiles.all(repo_id);
  const out = [];
  const now = nowSec();
  for (const f of rows) {
    const r = stmts.countReaders.get(f.file_id, now).n;
    const L = stmts.getLock.get(f.file_id);
    out.push({
      file_id: f.file_id,
      path: f.path,
      head_rev_id: f.head_rev_id,
      deleted: !!f.deleted_flag,
      reader_count: r,
      writer: L && L.holder_client_id ? {client_id: L.holder_client_id, lease_expiry: L.lease_expiry, fencing_token: L.fencing_token} : null
    });
  }
  ok(res, out);
});

// Resolve file by path
app.get('/repos/:repo_id/fileByPath', (req,res)=>{
  const repo_id = Number(req.params.repo_id);
  const path = req.query.path;
  if (!path) return bad(res, 'path required');
  const f = stmts.getFileByPath.get(repo_id, path);
  if (!f) return bad(res, 'not found', 404);
  ok(res, f);
});

// Add file (initial revision)
app.post('/repos/:repo_id/files', (req,res)=>{
  const repo_id = Number(req.params.repo_id);
  const { path: fpath, chunks, total_size=0, msg='' } = req.body||{};
  if (!fpath || !Array.isArray(chunks)) return bad(res, 'path and chunks[] required');
  const info = db.transaction(()=>{
    const r = stmts.insertFile.run(repo_id, fpath);
    const file_id = r.lastInsertRowid;
    const rev_id = stmts.insertRevision.run(file_id, null, 'system', nowSec(), msg, total_size).lastInsertRowid;
    let i=0; for (const h of chunks) stmts.insertFileChunk.run(rev_id, i++, h);
    stmts.setHead.run(rev_id, file_id);
    return {file_id, rev_id};
  })();
  ok(res, info);
});

// Delete file (tombstone)
app.delete('/files/:file_id', (req,res)=>{
  const file_id = Number(req.params.file_id);
  stmts.markDeleted.run(file_id);
  notifier.notifyFileDeleted(file_id);
  ok(res, {ok:true});
});

// File metadata
app.get('/files/:file_id', (req,res)=>{
  const file_id = Number(req.params.file_id);
  const f = stmts.getFileById.get(file_id);
  if (!f) return bad(res,'not found',404);
  ok(res, f);
});

// Revision metadata
app.get('/revisions/:rev_id', (req,res)=>{
  const rev_id = Number(req.params.rev_id);
  const rev = stmts.getRevision.get(rev_id);
  if (!rev) return bad(res,'not found',404);
  const chunks = stmts.getChunksForRev.all(rev_id).map(r=>r.chunk_hash);
  ok(res, {...rev, chunks});
});

// Read lease
app.post('/files/:file_id/leases/read', (req,res)=>{
  const client = ensureClientId(req, res); if (!client) return;
  const file_id = Number(req.params.file_id);
  const ttl = Number(req.query.ttl||45);
  const exp = nowSec()+ttl;
  stmts.upsertReaderLease.run(file_id, client, exp);
  ok(res, {ok:true, lease_expiry: exp});
});
app.delete('/files/:file_id/leases/read', (req,res)=>{
  const client = ensureClientId(req, res); if (!client) return;
  const file_id = Number(req.params.file_id);
  stmts.deleteReaderLease.run(file_id, client);
  ok(res, {ok:true});
});

// Write lock acquire
app.post('/files/:file_id/lock/write', (req,res)=>{
  const client = ensureClientId(req, res); if (!client) return;
  const file_id = Number(req.params.file_id);
  const ttl = Number(req.query.ttl||30);
  const now = nowSec();
  const L = stmts.getLock.get(file_id);
  if (L && L.holder_client_id && L.lease_expiry > now) {
    return bad(res, 'locked', 409, {retry_after: L.lease_expiry - now});
  }
  // grant: bump fencing token
  let token = 1;
  if (L) {
    db.transaction(()=>{
      const exp = now + ttl;
      db.prepare('UPDATE locks SET fencing_token=fencing_token+1, holder_client_id=?, lease_expiry=? WHERE file_id=?')
        .run(client, exp, file_id);
    })();
    token = stmts.getLock.get(file_id).fencing_token;
  } else {
    const exp = now + ttl;
    stmts.upsertLock.run(file_id, client, exp, 1);
    token = 1;
  }
  notifier.notifyLockEvent(file_id, 'acquired', client);
  ok(res, {ok:true, fencing_token: token, lease_expiry: now+ttl});
});

// Write lock renew
app.patch('/files/:file_id/lock/write', (req,res)=>{
  const client = ensureClientId(req, res); if (!client) return;
  const file_id = Number(req.params.file_id);
  const ttl = Number(req.query.ttl||30);
  const now = nowSec();
  const L = stmts.getLock.get(file_id);
  if (!L || L.holder_client_id !== client) return bad(res,'not lock holder',403);
  stmts.renewLock.run(now+ttl, file_id, client);
  ok(res, {ok:true, lease_expiry: now+ttl, fencing_token: L.fencing_token});
});

// Write lock release
app.delete('/files/:file_id/lock/write', (req,res)=>{
  const client = ensureClientId(req, res); if (!client) return;
  const file_id = Number(req.params.file_id);
  const info = stmts.releaseLock.run(file_id, client);
  if (info.changes) notifier.notifyLockEvent(file_id, 'released', client);
  ok(res, {ok:true});
});

// Chunks
app.head('/chunks/:hash', (req,res)=>{
  const h = req.params.hash;
  if (!stmts.hasChunk.get(h)) return res.status(404).end();
  return res.status(200).end();
});

app.get('/chunks/:hash', (req,res)=>{
  const h = req.params.hash;
  if (!stmts.hasChunk.get(h)) return res.status(404).end();
  try {
    const buf = readChunk(h);
    res.set('Content-Type', 'application/octet-stream');
    res.status(200).send(buf);
  } catch {
    res.status(404).end();
  }
});

app.post('/chunks/:hash', (req,res)=>{
  const h = req.params.hash;
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length===0) return bad(res,'raw chunk bytes required');
  if (!stmts.hasChunk.get(h)) {
    writeChunk(h, buf);
    stmts.insertChunk.run(h, buf.length);
  }
  ok(res, {ok:true, size: buf.length});
});

// Commit
app.post('/files/:file_id/commit', (req,res)=>{
  const client = ensureClientId(req, res); if (!client) return;
  const file_id = Number(req.params.file_id);
  const { parent_rev_id, fencing_token, chunks, msg='' } = req.body||{};
  if (!Number.isInteger(parent_rev_id) || !Number.isInteger(fencing_token) || !Array.isArray(chunks)) {
    return bad(res, 'parent_rev_id, fencing_token, chunks[] required');
  }
  const L = stmts.getLock.get(file_id);
  const now = nowSec();
  if (!L || L.holder_client_id !== client || L.lease_expiry <= now) {
    return bad(res, 'no active write lock', 403);
  }
  if (L.fencing_token !== fencing_token) {
    return bad(res, 'stale fencing token', 409);
  }
  const f = stmts.getFileById.get(file_id);
  if (!f) return bad(res,'file not found',404);
  if (f.head_rev_id !== parent_rev_id) return bad(res,'head moved; pull/rebase',409);
  // validate chunks exist
  for (const h of chunks) {
    if (!stmts.hasChunk.get(h)) return bad(res, 'missing chunk '+h, 400);
  }
  // compute size
  let total = 0;
  for (const h of chunks) {
    // naive: read from disk size
    // but we stored size in chunks table; fetch:
    const r = db.prepare('SELECT size FROM chunks WHERE chunk_hash=?').get(h);
    total += r?.size || 0;
  }

  const result = db.transaction(()=>{
    const rev_id = stmts.insertRevision.run(file_id, parent_rev_id, client, now, msg, total).lastInsertRowid;
    let i=0; for (const h of chunks) stmts.insertFileChunk.run(rev_id, i++, h);
    stmts.setHead.run(rev_id, file_id);
    return {rev_id};
  })();

  notifier.notifyFileUpdated(file_id, result.rev_id, {delta_chunks: chunks.length, total_size: total});
  ok(res, {ok:true, rev_id: result.rev_id});
});

server.listen(PORT, ()=>{
  console.log('LockFS server listening on port', PORT);
});
