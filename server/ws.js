
import { WebSocketServer } from 'ws';

// in-memory subscriptions: file_id -> Set(ws)
const fileSubs = new Map();
// repo subs: repo_id -> Set(ws)
const repoSubs = new Map();

export function setupWS(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    ws.isAlive = true;
    ws.subs = { files: new Set(), repos: new Set() };
    ws.on('pong', () => ws.isAlive = true);

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data));
        if (msg.type === 'subscribe') {
          if (msg.file_id) {
            subscribeFile(ws, msg.file_id);
            ws.send(JSON.stringify({type:'subscribed', file_id: msg.file_id}));
          }
          if (msg.repo_id) {
            subscribeRepo(ws, msg.repo_id);
            ws.send(JSON.stringify({type:'subscribed', repo_id: msg.repo_id}));
          }
        }
        if (msg.type === 'unsubscribe') {
          if (msg.file_id) unsubscribeFile(ws, msg.file_id);
          if (msg.repo_id) unsubscribeRepo(ws, msg.repo_id);
        }
      } catch (e) {
        ws.send(JSON.stringify({type:'error', error: e.message}));
      }
    });

    ws.on('close', () => {
      for (const f of ws.subs.files) unsubscribeFile(ws, f);
      for (const r of ws.subs.repos) unsubscribeRepo(ws, r);
    });
  });

  // heartbeat
  const interval = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);

  wss.on('close', () => clearInterval(interval));

  return {
    notifyFileUpdated(file_id, rev_id, summary={}) {
      const payload = JSON.stringify({type:'FileUpdated', file_id, rev_id, summary});
      // file subs
      for (const ws of (fileSubs.get(file_id) || [])) safeSend(ws, payload);
      // repo subs
      // naive: broadcast to all repos (single repo = 1)
      for (const [repo, set] of repoSubs.entries()) for (const ws of set) safeSend(ws, payload);
    },
    notifyFileDeleted(file_id) {
      const payload = JSON.stringify({type:'FileDeleted', file_id});
      for (const ws of (fileSubs.get(file_id) || [])) safeSend(ws, payload);
      for (const [repo, set] of repoSubs.entries()) for (const ws of set) safeSend(ws, payload);
    },
    notifyLockEvent(file_id, event, holder) {
      const payload = JSON.stringify({type:'LockEvent', file_id, event, holder});
      for (const ws of (fileSubs.get(file_id) || [])) safeSend(ws, payload);
      for (const [repo, set] of repoSubs.entries()) for (const ws of set) safeSend(ws, payload);
    }
  };
}

function safeSend(ws, payload) {
  try { ws.send(payload); } catch {}
}

function subscribeFile(ws, file_id) {
  if (!fileSubs.has(file_id)) fileSubs.set(file_id, new Set());
  fileSubs.get(file_id).add(ws);
  ws.subs.files.add(file_id);
}
function unsubscribeFile(ws, file_id) {
  if (fileSubs.has(file_id)) fileSubs.get(file_id).delete(ws);
  ws.subs.files.delete(file_id);
}

function subscribeRepo(ws, repo_id) {
  if (!repoSubs.has(repo_id)) repoSubs.set(repo_id, new Set());
  repoSubs.get(repo_id).add(ws);
  ws.subs.repos.add(repo_id);
}
function unsubscribeRepo(ws, repo_id) {
  if (repoSubs.has(repo_id)) repoSubs.get(repo_id).delete(ws);
  ws.subs.repos.delete(repo_id);
}
