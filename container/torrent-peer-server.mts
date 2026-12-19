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
    // Streaming seal: pieces are fetched, verified, and sealed one at a time.
    // Plaintext is held only for the current chunk window, never for a whole
    // file, so large selections fit the Container memory envelope. Chunk
    // indexes stay global and deterministic (file order, then offset order),
    // matching the non-streaming manifest layout.
    const offsets = new Map<string, number>();
    let accOff = 0;
    for (const f of meta.files) { offsets.set(f.path, accOff); accOff += f.length; }
    const wantedPaths = new Set(wantedFiles.map((f) => f.path));
    // Per-file streaming state: pending plaintext not yet sealed, plus hashes.
    const pending = new Map<string, Uint8Array>();
    const fileSha = new Map<string, import('node:crypto').Hash>();
    const fileChunks = new Map<string, Array<{ cid: string; plainBytes: number }>>();
    for (const f of wantedFiles) { pending.set(f.path, new Uint8Array(0)); fileSha.set(f.path, crypto.createHash('sha256')); fileChunks.set(f.path, []); }
    res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
    const emit = (obj: unknown) => res.write(JSON.stringify(obj) + '\n');
    let doneBytes = 0;
    let chunkIndex = 0;
    let sealedCount = 0;
    let sealedBytes = 0;
    const sealInto = async (path: string, data: Uint8Array) => {
      const sealedTry = await sealChunkWrapped(recipientPublic, meta, chunkIndex++, data);
      fileChunks.get(path)!.push({ cid: sealedTry.blockCid, plainBytes: data.length });
      sealedCount++;
      sealedBytes += sealedTry.bytes.length;
      emit({ type: 'block', cid: sealedTry.blockCid, bytesBase64: Buffer.from(sealedTry.bytes).toString('base64') });
    };
    const appendForFile = async (path: string, bytes: Uint8Array) => {
      fileSha.get(path)!.update(bytes);
      let buf = Buffer.concat([Buffer.from(pending.get(path)!), Buffer.from(bytes)]);
      while (buf.length >= chunkBytes) {
        const head = new Uint8Array(buf.subarray(0, chunkBytes));
        buf = Buffer.from(buf.subarray(chunkBytes));
        await sealInto(path, head);
      }
      pending.set(path, new Uint8Array(buf));
    };
    for (const index of needed) {
      const piece = await fetchPieceFromWebSeeds(meta, index);
      if (!piece) throw new Error(`torrent-webseed-piece-failed:${index}`);
      if (!verifyPiece(meta, index, piece)) throw new Error(`torrent-piece-hash-mismatch:${index}`);
      const pieceStart = index * meta.pieceLength;
      const pieceEnd = Math.min(pieceStart + meta.pieceLength, meta.totalLength);
      for (const f of wantedFiles) {
        if (!wantedPaths.has(f.path)) continue;
        const fs0 = offsets.get(f.path)!;
        const fe0 = fs0 + f.length;
        const os = Math.max(pieceStart, fs0);
        const oe = Math.min(pieceEnd, fe0);
        if (oe > os) await appendForFile(f.path, piece.subarray(os - pieceStart, oe - pieceStart));
      }
      doneBytes += piece.length;
      emit({ type: 'progress', piecesDone: index + 1, piecesTotal: needed.length, bytesDone: doneBytes });
    }
    const fileManifests = [];
    for (const file of wantedFiles) {
      const tail = pending.get(file.path)!;
      if (tail.length) { await sealInto(file.path, tail); pending.set(file.path, new Uint8Array(0)); }
      const plainSha256 = fileSha.get(file.path)!.digest('hex');
      fileManifests.push({ path: file.path, length: file.length, plainSha256, chunks: fileChunks.get(file.path)! });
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
    emit({ type: 'done', infoHash: meta.infoHashHex, manifestCid: encoded.cid, blocks: sealedCount + 1, bytes: sealedBytes + encoded.bytes.length, files: wantedFiles.map((f) => f.path) });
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
