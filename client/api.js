
import fetch from 'node-fetch';
import fs from 'fs';
import path from 'path';

const BASE = process.env.LOCKFS_URL || 'http://localhost:3000';
const REPO_ID = 1;

export function getClientId() {
  const configPath = path.join(process.cwd(), '.fsclient', 'config.json');
  try {
    const cfg = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    return cfg.clientId;
  } catch {
    return null;
  }
}
export function setClientId(id) {
  const dir = path.join(process.cwd(), '.fsclient');
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({clientId:id}, null, 2));
}

function hdrs() {
  const id = getClientId();
  return id ? {'X-Client-Id': id} : {};
}

export async function listFiles() {
  const r = await fetch(`${BASE}/repos/${REPO_ID}/files`);
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}

export async function resolveFile(pathInRepo) {
  const u = new URL(`${BASE}/repos/${REPO_ID}/fileByPath`);
  u.searchParams.set('path', pathInRepo);
  const r = await fetch(u);
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}

export async function getFile(file_id) {
  const r = await fetch(`${BASE}/files/${file_id}`);
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}

export async function getRev(rev_id) {
  const r = await fetch(`${BASE}/revisions/${rev_id}`);
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}

export async function headChunk(hash) {
  const r = await fetch(`${BASE}/chunks/${hash}`, {method:'HEAD'});
  return r.ok;
}
export async function uploadChunk(hash, buf) {
  const r = await fetch(`${BASE}/chunks/${hash}`, {method:'POST', headers:{'Content-Type':'application/octet-stream'}, body: buf});
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}
export async function addFile(pathInRepo, chunks, total, msg='') {
  const r = await fetch(`${BASE}/repos/${REPO_ID}/files`, {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({path: pathInRepo, chunks, total_size: total, msg})
  });
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}

export async function acquireReadLease(file_id, ttl=45) {
  const r = await fetch(`${BASE}/files/${file_id}/leases/read?ttl=${ttl}`, {method:'POST', headers: hdrs()});
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}
export async function releaseReadLease(file_id) {
  const r = await fetch(`${BASE}/files/${file_id}/leases/read`, {method:'DELETE', headers: hdrs()});
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}

export async function lockWrite(file_id, ttl=30) {
  const r = await fetch(`${BASE}/files/${file_id}/lock/write?ttl=${ttl}`, {method:'POST', headers: hdrs()});
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}
export async function renewWrite(file_id, ttl=30) {
  const r = await fetch(`${BASE}/files/${file_id}/lock/write?ttl=${ttl}`, {method:'PATCH', headers: hdrs()});
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}
export async function unlockWrite(file_id) {
  const r = await fetch(`${BASE}/files/${file_id}/lock/write`, {method:'DELETE', headers: hdrs()});
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}

export async function commit(file_id, parent_rev_id, fencing_token, chunks, msg='') {
  const r = await fetch(`${BASE}/files/${file_id}/commit`, {
    method:'POST', headers: {'Content-Type':'application/json', ...hdrs()},
    body: JSON.stringify({parent_rev_id, fencing_token, chunks, msg})
  });
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}

export async function deleteFile(file_id) {
  const r = await fetch(`${BASE}/files/${file_id}`, {method:'DELETE', headers: hdrs()});
  if (!r.ok) throw new Error(await r.text());
  return await r.json();
}
