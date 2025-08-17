
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const chunkDir = path.join(__dirname, 'chunks');
if (!fs.existsSync(chunkDir)) fs.mkdirSync(chunkDir);

export function chunkPath(hash) {
  return path.join(chunkDir, hash);
}

export function hasChunkFile(hash) {
  try {
    fs.accessSync(chunkPath(hash), fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export function writeChunk(hash, buffer) {
  const p = chunkPath(hash);
  if (!fs.existsSync(p)) {
    fs.writeFileSync(p, buffer);
  }
}

export function readChunk(hash) {
  return fs.readFileSync(chunkPath(hash));
}
