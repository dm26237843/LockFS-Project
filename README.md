
# 🗂️ LockFS — Simple Networked File Sharing with Write Locks & Live Updates

A minimal, educational implementation of a file-sharing service where multiple clients can **browse**, **checkout**, **read**, **writelock**, **commit**, **add**, and **delete** files in a central repository.  
Many readers can read concurrently; at most one writer holds a **writelock** at a time. Clients are notified of updates via WebSockets.

> This is a teaching/prototype project — not production hardened. It shows the full flow end‑to‑end with a small Node.js server (SQLite + local chunk store) and a Node.js CLI client.

## ✨ Features
- **List files** with live **reader counts** and active writer info.
- **Checkout** files locally; **commit** changes back to the server.
- **Exclusive write lock** with **lease + fencing token** to avoid lost updates.
- **Commit precondition**: parent revision must equal current head.
- **Content-addressable storage** with fixed-size chunking for delta-like behavior.
- **Live notifications** (WebSocket): file updates, lock events, deletes.
- Simple **push-assist** (small delta summary) + **pull** (clients fetch changed chunks).

## 🧩 Architecture (mini)
- **Server**: Express + better-sqlite3, local `chunks/` folder for content, `ws` for notifications.
- **Client**: Node CLI (one command `fsclient`) for list/checkout/lock/commit/delete/subscribe.
- **Protocol**: JSON over HTTP; raw chunk upload; WebSocket events.

## 🛠️ Prereqs
- Node 18+
- npm
- (No external DB — the server uses a local SQLite file.)

## 🚀 Quickstart

### 1) Install & run server
```bash
cd server
npm install
npm start
# default: http://localhost:3000
```

### 2) Install client
```bash
cd ../client
npm install
npm link    # or: npx fsclient ...
```

### 3) Try it
```bash
# list files
fsclient list

# add a file
echo "hello world" > hello.txt
fsclient add hello.txt --path docs/hello.txt -m "initial"
fsclient list

# checkout a file
fsclient checkout docs/hello.txt

# subscribe to updates (run in separate terminal)
fsclient subscribe

# get a write lock and commit an edit
fsclient lock docs/hello.txt
echo "line 2" >> docs/hello.txt
fsclient commit docs/hello.txt -m "append line 2"
fsclient unlock docs/hello.txt
```

## 🧪 Commands
```
fsclient list
fsclient checkout <path>
fsclient add <localFile> --path <repoPath> [-m msg]
fsclient delete <path> [-m msg]
fsclient lock <path>
fsclient unlock <path>
fsclient commit <path> [-m msg]
fsclient subscribe
fsclient whoami [--set <clientId>]
```

## 📁 Project Layout
```
server/   -> Node server (Express + SQLite + WS)
client/   -> Node CLI (fsclient)
```

## 🔒 Notes on Locks & Commits
- Write lock: 30s lease, renewed every 10s by the client.
- Commit requires: active write lock **and** parent_rev = current head.
- Fencing token increases at each lock grant; stale clients are rejected on commit.

## ⚠️ Disclaimer
This is an instructional codebase. No auth, no ACLs, minimal error handling. Use on a trusted network.
