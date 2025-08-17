
import fs from 'fs';
import crypto from 'crypto';

const CHUNK_SIZE = 8*1024; // 8KB fixed

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function fileToChunks(filePath) {
  const buf = fs.readFileSync(filePath);
  const chunks = [];
  for (let i=0;i<buf.length;i+=CHUNK_SIZE) {
    const slice = buf.subarray(i, Math.min(i+CHUNK_SIZE, buf.length));
    chunks.push({hash: sha256(slice), data: slice});
  }
  return {chunks, total: buf.length};
}

export function chunksFromHashList(filePath, hashes) {
  // reconstruct file by concatenating chunk files downloaded to a temp folder
  const out = Buffer.concat(hashes.map(h=>fs.readFileSync(`.fsclient/chunks/${h}`)));
  fs.mkdirSync(require('path').dirname(filePath), {recursive:true});
  fs.writeFileSync(filePath, out);
}
