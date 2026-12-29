// Re-seal job variant: seal PVC plaintext to a recipient public key.
//
// Env overrides (epoch5 agent-provisioned custody; defaults preserve the v2
// evidence run exactly):
//   RESEAL_PUBKEY_FILE  public-key hex on staging (default recipient-public-v2.hex)
//   RESEAL_OUT_DIR      output dir on staging (default sealed-v2/)
// Reads the public key and writes sealed chunks + manifest so earlier sealed
// states stay intact as evidence. B2 credentials come from the init-rendered
// gateway-key.json. Plaintext stays on the PVC only. Resumable via
// seal-state.json in the output dir (per-file skip of finished files).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import { parseTorrent, sealChunkWrapped, encodeTorrentManifest, putBlockToB2Direct } from './src/torrent-peer-sync.mts';
const ROOT = process.env.LEAK_STAGING_DIR ?? '/work';
const OUT = path.join(ROOT, process.env.RESEAL_OUT_DIR ?? 'sealed-v2');
await fsp.mkdir(OUT, { recursive: true });
const meta = parseTorrent(new Uint8Array(await fsp.readFile(path.join(ROOT, 'collection1.torrent'))));
const pubHex = (await fsp.readFile(path.join(ROOT, process.env.RESEAL_PUBKEY_FILE ?? 'recipient-public-v2.hex'), 'utf8')).trim();
if (!/^[0-9a-f]{64}$/i.test(pubHex)) throw new Error('bad recipient public key');
const pub = new Uint8Array(Buffer.from(pubHex, 'hex'));
process.env.YATAVERSE_CONFIG_DIR = process.env.YATAVERSE_CONFIG_DIR ?? path.join(ROOT, 'config', 'yataverse');
const CHUNK = 4 * 1024 * 1024;
const statePath = path.join(OUT, 'seal-state.json');
let state: any = { done: {}, manifestCid: null };
try { state = JSON.parse(await fsp.readFile(statePath, 'utf8')); } catch {}
const filesOut: any[] = [];
let chunkIndex = 0;
for (const f of meta.files) { if (state.done[f.path]) chunkIndex += state.done[f.path].chunks.length; }
for (const file of meta.files) {
  const prev = state.done[file.path];
  if (prev) { filesOut.push(prev); console.log('skip-done', file.path); continue; }
  const full = path.join(ROOT, file.path);
  const st = await fsp.stat(full).catch(() => null);
  if (!st || st.size !== file.length) throw new Error('missing-or-size-mismatch ' + file.path);
  console.log('sealing', file.path, file.length);
  const chunks: any[] = [];
  const hash = crypto.createHash('sha256');
  const rs = createReadStream(full, { highWaterMark: CHUNK });
  let buf: Buffer = Buffer.alloc(0);
  for await (const part of rs) {
    buf = Buffer.concat([buf, part as Buffer]);
    while (buf.length >= CHUNK) {
      const plain = new Uint8Array(buf.subarray(0, CHUNK));
      buf = buf.subarray(CHUNK);
      hash.update(plain);
      const sealed = await sealChunkWrapped(pub, meta, chunkIndex++, plain);
      await putBlockToB2Direct(sealed.blockCid, sealed.bytes);
      chunks.push({ cid: sealed.blockCid, plainBytes: plain.length });
    }
  }
  if (buf.length) {
    const plain = new Uint8Array(buf);
    hash.update(plain);
    const sealed = await sealChunkWrapped(pub, meta, chunkIndex++, plain);
    await putBlockToB2Direct(sealed.blockCid, sealed.bytes);
    chunks.push({ cid: sealed.blockCid, plainBytes: plain.length });
  }
  const rec = { path: file.path, length: file.length, plainSha256: hash.digest('hex'), chunks };
  state.done[file.path] = rec;
  filesOut.push(rec);
  await fsp.writeFile(statePath, JSON.stringify(state, null, 2), { mode: 0o600 });
  console.log('done', file.path, 'chunks', chunks.length);
}
const manifest = { v: 1 as const, kind: 'yataverse-torrent-peer-manifest' as const, infoHash: meta.infoHashHex, magnet: meta.magnet, name: meta.name, totalBytes: meta.totalLength, pieceLength: meta.pieceLength, chunkBytes: CHUNK, files: filesOut, createdAt: new Date().toISOString() };
const enc = encodeTorrentManifest(manifest);
await putBlockToB2Direct(enc.cid, enc.bytes);
state.manifestCid = enc.cid;
state.manifest = manifest;
await fsp.writeFile(statePath, JSON.stringify(state, null, 2), { mode: 0o600 });
await fsp.writeFile(path.join(OUT, 'manifest.json'), JSON.stringify({ manifestCid: enc.cid, manifest }, null, 2), { mode: 0o600 });
console.log('MANIFEST-V2', enc.cid, 'files', filesOut.length, 'chunks', chunkIndex);
