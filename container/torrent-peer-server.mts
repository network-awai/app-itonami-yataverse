// Cloudflare Container entrypoint for the Yataverse torrent peer.
//
// The Container runs inside Cloudflare's network, so its outbound HTTPS and
// HTTP connections originate from a Cloudflare egress address, never from the
// owner's home IP. It only serves HTTP to the colocated Worker through the
// Durable Object container proxy; it is not directly reachable from the Internet.
//
//   GET  /health                    liveness probe for the DO readiness check
//   POST /sync  { torrentBase64, selectPaths?, chunkBytes?, recipientPublicKeyHex }
//        -> streams NDJSON lines: {type:"progress",...}
//             {type:"block", cid, bytesBase64}   (ciphertext only)
//             {type:"done", infoHash, manifestCid, blocks, bytes, files}
//             {type:"error", code}
//
// The torrent file is supplied as base64 in the request body (owner-only,
// authenticated at the Worker). Plaintext exists only in this process memory
// while pieces are verified and sealed; it is never written to disk, never
// returned, and never logged. The Mac peer key never enters the Container:
// chunks are sealed with a per-chunk data key wrapped to the Mac X25519
// public key supplied in the request.
//
// Mode is webseed-only. Torrents without a url-list are rejected instead of
// falling back to swarm peer connections, because inbound peer connections
// cannot reach a Container and outbound non-HTTP TCP is not the supported
// shape for this deployment.
import http from 'node:http';
import crypto from 'node:crypto';
import {
  parseTorrent,
  neededPieceIndexes,
  fetchPieceFromWebSeeds,
  verifyPiece,
  verifyFile,
  sealChunkWrapped,
  encodeTorrentManifest,
  type TorrentMeta,
} from '../src/torrent-peer-sync.mts';

const PORT = Number(process.env.PORT || 8080);
const MAX_TORRENT_BYTES = 16 * 1024 * 1024;

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

async function readBody(req: http.IncomingMessage): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_TORRENT_BYTES + 8 * 1024 * 1024) throw new Error('torrent-request-too-large');
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function handleSync(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  let meta: TorrentMeta | null = null;
  try {
    const raw = await readBody(req);
    const payload = JSON.parse(new TextDecoder().decode(raw));
    const torrentBytes = Buffer.from(String(payload?.torrentBase64 ?? ''), 'base64');
    if (!torrentBytes.length || torrentBytes.length > MAX_TORRENT_BYTES) throw new Error('torrent-input-invalid');
    const recipientHex = String(payload?.recipientPublicKeyHex ?? '');
    if (!/^[0-9a-f]{64}$/i.test(recipientHex)) throw new Error('torrent-recipient-key-invalid');
    const recipientPublic = new Uint8Array(Buffer.from(recipientHex, 'hex'));
    const selectPaths: string[] | undefined = Array.isArray(payload?.selectPaths) && payload.selectPaths.length ? payload.selectPaths.map(String) : undefined;
    const chunkBytes = Number(payload?.chunkBytes ?? 1024 * 1024);
    if (!Number.isInteger(chunkBytes) || chunkBytes < 64 * 1024 || chunkBytes > 16 * 1024 * 1024) throw new Error('torrent-invalid-chunk-bytes');
    meta = parseTorrent(new Uint8Array(torrentBytes));
    if (!meta.webSeeds.length) throw new Error('torrent-webseed-required');
    const needed = neededPieceIndexes(meta, selectPaths);
    const selectedSet = selectPaths?.length ? new Set(selectPaths) : null;
    const wantedFiles = meta.files.filter((f) => !selectedSet || selectedSet.has(f.path));
    if (!wantedFiles.length) throw new Error('torrent-no-selected-files');
    // Stream selected file bytes through pieces without holding the whole
    // torrent in memory: assemble per-file buffers only for wanted files.
    const offsets = new Map<string, number>();
    let acc = 0;
    for (const f of meta.files) { offsets.set(f.path, acc); acc += f.length; }
    const fileBufs = new Map<string, Uint8Array>();
    for (const f of wantedFiles) fileBufs.set(f.path, new Uint8Array(f.length));
    res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
    const emit = (obj: unknown) => res.write(JSON.stringify(obj) + '\n');
    let doneBytes = 0;
    for (const index of needed) {
      const piece = await fetchPieceFromWebSeeds(meta, index);
      if (!piece) throw new Error(`torrent-webseed-piece-failed:${index}`);
      if (!verifyPiece(meta, index, piece)) throw new Error(`torrent-piece-hash-mismatch:${index}`);
      const pieceStart = index * meta.pieceLength;
      const pieceEnd = Math.min(pieceStart + meta.pieceLength, meta.totalLength);
      for (const f of wantedFiles) {
        const fs0 = offsets.get(f.path)!;
        const fe0 = fs0 + f.length;
        const os = Math.max(pieceStart, fs0);
        const oe = Math.min(pieceEnd, fe0);
        if (oe > os) fileBufs.get(f.path)!.set(piece.subarray(os - pieceStart, oe - pieceStart), os - fs0);
      }
      doneBytes += piece.length;
      emit({ type: 'progress', piecesDone: index + 1, piecesTotal: needed.length, bytesDone: doneBytes });
    }
    const sealedBlocks: Array<{ cid: string; bytes: Uint8Array }> = [];
    const fileManifests = [];
    let chunkIndex = 0;
    for (const file of wantedFiles) {
      const data = fileBufs.get(file.path)!;
      if (!verifyFile(file, data)) throw new Error(`torrent-file-verify-failed:${file.path}`);
      const chunks = [];
      for (let off = 0; off < data.length; off += chunkBytes) {
        const plain = data.subarray(off, Math.min(off + chunkBytes, data.length));
        const sealed = await sealChunkWrapped(recipientPublic, meta, chunkIndex++, plain);
        sealedBlocks.push({ cid: sealed.blockCid, bytes: sealed.bytes });
        chunks.push({ cid: sealed.blockCid, plainBytes: plain.length });
        emit({ type: 'block', cid: sealed.blockCid, bytesBase64: Buffer.from(sealed.bytes).toString('base64') });
      }
      fileManifests.push({ path: file.path, length: file.length, plainSha256: crypto.createHash('sha256').update(data).digest('hex'), chunks });
      fileBufs.set(file.path, new Uint8Array(0));
    }
    const manifest = {
      v: 1 as const,
      kind: 'yataverse-torrent-peer-manifest' as const,
      infoHash: meta.infoHashHex,
      magnet: meta.magnet,
      name: meta.name,
      totalBytes: meta.totalLength,
      pieceLength: meta.pieceLength,
      chunkBytes,
      files: fileManifests,
      createdAt: new Date().toISOString(),
    };
    const encoded = encodeTorrentManifest(manifest);
    emit({ type: 'block', cid: encoded.cid, bytesBase64: Buffer.from(encoded.bytes).toString('base64') });
    emit({ type: 'done', infoHash: meta.infoHashHex, manifestCid: encoded.cid, blocks: sealedBlocks.length + 1, bytes: sealedBlocks.reduce((n, b) => n + b.bytes.length, 0) + encoded.bytes.length, files: wantedFiles.map((f) => f.path) });
    res.end();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!res.headersSent) sendJson(res, 400, { error: msg });
    else { res.write(JSON.stringify({ type: 'error', code: msg }) + '\n'); res.end(); }
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/health') { sendJson(res, 200, { ok: true }); return; }
  if (req.method === 'POST' && url.pathname === '/sync') { void handleSync(req, res); return; }
  sendJson(res, 404, { error: 'not-found' });
});

server.listen(PORT, '0.0.0.0', () => {
  process.stdout.write(`yataverse torrent peer container listening on :${PORT}\n`);
});
