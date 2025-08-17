
import crypto from 'crypto';

export function nowSec() { return Math.floor(Date.now()/1000); }
export function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

export function ok(res, body) {
  res.set('Content-Type', 'application/json');
  res.status(200).send(JSON.stringify(body));
}

export function bad(res, msg, code=400, extra={}) {
  res.set('Content-Type', 'application/json');
  res.status(code).send(JSON.stringify({error: msg, ...extra}));
}

export function ensureClientId(req, res) {
  const id = req.get('X-Client-Id');
  if (!id) { bad(res, 'X-Client-Id header required', 400); return null; }
  return id;
}
