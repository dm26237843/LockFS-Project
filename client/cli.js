
#!/usr/bin/env node
import { Command } from 'commander';
import fs from 'fs';
import path from 'path';
import WebSocket from 'ws';
import { nanoid } from 'nanoid';
import {
  listFiles, resolveFile, getFile, getRev,
  headChunk, uploadChunk, addFile, acquireReadLease, releaseReadLease,
  lockWrite, renewWrite, unlockWrite, commit, deleteFile,
  getClientId, setClientId
} from './api.js';
import { fileToChunks, chunksFromHashList } from './chunker.js';

const program = new Command();
program.name('fsclient').description('LockFS CLI').version('0.1.0');

function ensureClientId() {
  let id = getClientId();
  if (!id) { id = 'cli-' + nanoid(8); setClientId(id); }
  return id;
}

function loadIndex() {
  const p = path.join(process.cwd(), '.fsclient', 'index.json');
  try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch { return { files:{} }; }
}
function saveIndex(idx) {
  const dir = path.join(process.cwd(), '.fsclient');
  fs.mkdirSync(dir, {recursive:true});
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(idx, null, 2));
}

program
  .command('whoami')
  .option('--set <id>', 'set client id')
  .action(async (opts)=>{
    if (opts.set) { setClientId(opts.set); console.log('ClientId set'); return; }
    console.log('ClientId:', ensureClientId());
  });

program
  .command('list')
  .action(async ()=>{
    const rows = await listFiles();
    console.table(rows.map(r=>({
      file_id: r.file_id, path: r.path, head: r.head_rev_id, readers: r.reader_count,
      writer: r.writer?.client_id || '-', until: r.writer?.lease_expiry || '-'
    })));
  });

program
  .command('checkout')
  .argument('<repoPath>')
  .action(async (repoPath)=>{
    const id = ensureClientId();
    const meta = await resolveFile(repoPath);
    if (meta.deleted_flag) { console.error('File is deleted'); process.exit(1); }
    const rev = await getRev(meta.head_rev_id);
    // fetch chunks to local cache
    const chunkDir = path.join(process.cwd(), '.fsclient', 'chunks');
    fs.mkdirSync(chunkDir, {recursive:true});
    for (const h of rev.chunks) {
      const ok = await headChunk(h);
      if (!ok) throw new Error('server missing chunk ' + h);
      // download and cache
      const res = await fetch(`${process.env.LOCKFS_URL||'http://localhost:3000'}/chunks/${h}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(path.join(chunkDir, h), buf);
    }
    // assemble file
    chunksFromHashList(repoPath, rev.chunks);
    // update index
    const idx = loadIndex();
    idx.files[repoPath] = { file_id: meta.file_id, head_rev_id: meta.head_rev_id };
    saveIndex(idx);
    // acquire a read lease as "active"
    await acquireReadLease(meta.file_id);
    console.log('Checked out', repoPath, 'rev', meta.head_rev_id);
  });

program
  .command('add')
  .argument('<localFile>')
  .requiredOption('--path <repoPath>', 'destination path in repo')
  .option('-m, --msg <msg>', 'commit message', 'add file')
  .action(async (localFile, opts)=>{
    const id = ensureClientId();
    const {chunks, total} = fileToChunks(localFile);
    // upload missing chunks
    for (const c of chunks) {
      const exists = await headChunk(c.hash);
      if (!exists) await uploadChunk(c.hash, c.data);
    }
    const info = await addFile(opts.path, chunks.map(c=>c.hash), total, opts.msg);
    const idx = loadIndex();
    idx.files[opts.path] = { file_id: info.file_id, head_rev_id: info.rev_id };
    saveIndex(idx);
    console.log('Added', opts.path, 'rev', info.rev_id);
  });

program
  .command('delete')
  .argument('<repoPath>')
  .option('-m, --msg <msg>', 'message', 'delete')
  .action(async (repoPath, opts)=>{
    const f = await resolveFile(repoPath);
    await deleteFile(f.file_id);
    console.log('Deleted', repoPath);
  });

program
  .command('lock')
  .argument('<repoPath>')
  .action(async (repoPath)=>{
    ensureClientId();
    const idx = loadIndex();
    let entry = idx.files[repoPath];
    if (!entry) {
      const f = await resolveFile(repoPath);
      entry = idx.files[repoPath] = {file_id: f.file_id, head_rev_id: f.head_rev_id};
      saveIndex(idx);
    }
    const r = await lockWrite(entry.file_id);
    entry.lock = {fencing_token: r.fencing_token, lease_expiry: r.lease_expiry};
    saveIndex(idx);
    console.log('Lock acquired. fencing_token=', r.fencing_token);
  });

program
  .command('unlock')
  .argument('<repoPath>')
  .action(async (repoPath)=>{
    const idx = loadIndex();
    const entry = idx.files[repoPath];
    if (!entry) return console.error('unknown path');
    await unlockWrite(entry.file_id);
    delete entry.lock;
    saveIndex(idx);
    console.log('Lock released.');
  });

program
  .command('commit')
  .argument('<repoPath>')
  .option('-m, --msg <msg>', 'message', 'update')
  .action(async (repoPath, opts)=>{
    ensureClientId();
    const idx = loadIndex();
    const entry = idx.files[repoPath];
    if (!entry) return console.error('unknown path; checkout/add first');
    if (!entry.lock) return console.error('no lock; run fsclient lock <path> first');
    // compute chunks from working file
    const {chunks, total} = fileToChunks(repoPath);
    // ensure chunks exist on server
    for (const c of chunks) {
      const exists = await headChunk(c.hash);
      if (!exists) await uploadChunk(c.hash, c.data);
    }
    // commit
    const r = await commit(entry.file_id, entry.head_rev_id, entry.lock.fencing_token, chunks.map(c=>c.hash), opts.msg);
    entry.head_rev_id = r.rev_id;
    saveIndex(idx);
    console.log('Committed new revision', r.rev_id);
  });

program
  .command('subscribe')
  .action(async ()=>{
    ensureClientId();
    const url = (process.env.LOCKFS_URL || 'http://localhost:3000').replace('http', 'ws') + '/ws';
    const ws = new WebSocket(url);
    ws.on('open', ()=>{
      // subscribe to repo 1
      ws.send(JSON.stringify({type:'subscribe', repo_id: 1}));
      console.log('Subscribed to repo events. Press Ctrl+C to exit.');
    });
    ws.on('message', (data)=>{
      try {
        const msg = JSON.parse(String(data));
        console.log('[event]', msg);
      } catch { console.log(String(data)); }
    });
  });

program.parseAsync();
