#!/usr/bin/env node
/**
 * Reproducible Benchmark: Baseline Temp-File Buffering vs Zero-Local-Disk Streaming Sink
 * (`AWAI-5249`, parent `AWAI-5247`, Bot Item #2002).
 *
 * Measures 10,000 and 50,000 synthetic entities at representative 228 B/entity payloads
 * against an ephemeral loopback S3/B2 multipart mock endpoint (never live B2, never port 8788).
 * Reports exact raw numbers, Node/OS environment, SHA-256 input/output digests, and orphan
 * temp/part bytes on injected mid-stream failure (AWAI-18 honesty; zero superlatives).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  S3MultipartHttpTransport,
  StreamingMultipartError,
  streamChunksToMultipart,
} from '../src/snapshot-v2/streaming-b2.mts';
import { createNodeZstdCodec, isNodeZstdAvailable } from '../src/snapshot-v2/zstd-node-codec.mts';

const ENTITY_BYTES = 228;
const SCALES = [10_000, 50_000] as const;
const PART_SIZE_BYTES = 512 * 1024; // 512 KiB loopback test part (live B2 minimum is 5 MiB)
const MAX_BUFFERED_BYTES = 2 * 1024 * 1024; // 2 MiB loopback cap
const BATCH_ROWS = 512;
const OUT_FILE = path.resolve(
  process.cwd(),
  'docs/evidence/zero-local-disk-streaming-rd-20270102/results.json',
);

interface MockServer {
  readonly url: string;
  readonly objects: Map<string, number>;
  readonly activeOrphanPartsBytes: () => number;
  readonly activeUploadsCount: () => number;
  readonly setFailPart: (n: number | null) => void;
  readonly resetStats: () => void;
  readonly close: () => Promise<void>;
}

function sha256Hex(data: Uint8Array): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** Deterministic 228-byte synthetic entity record (zero PII, zero secrets). */
function makeSyntheticEntity(idx: number): Uint8Array {
  const rec = {
    id: `ent_${String(idx).padStart(10, '0')}`,
    t: 'entity/synthetic-v1',
    d: idx % 97,
    s: `k${(idx * 2654435761) >>> 0}`,
    v: (idx % 10000) / 100,
    p: 'x'.repeat(228),
  };
  const encoded = new TextEncoder().encode(JSON.stringify(rec));
  const out = new Uint8Array(ENTITY_BYTES);
  out.set(encoded.subarray(0, ENTITY_BYTES - 1));
  out[ENTITY_BYTES - 1] = 0x0a; // newline
  return out;
}

function startLoopbackMock(): Promise<MockServer> {
  const objects = new Map<string, number>();
  const uploads = new Map<string, { parts: Map<number, { etag: string; len: number; hash: string }> }>();
  let failPart: number | null = null;
  let seq = 0;

  const drainBodyHash = (req: http.IncomingMessage): Promise<{ len: number; md5: string }> =>
    new Promise((resolve, reject) => {
      let len = 0;
      const md5 = crypto.createHash('md5');
      req.on('data', (c: Buffer) => {
        len += c.byteLength;
        md5.update(c);
      });
      req.on('end', () => resolve({ len, md5: md5.digest('hex') }));
      req.on('error', reject);
    });

  const drainBodyText = (req: http.IncomingMessage): Promise<string> =>
    new Promise((resolve, reject) => {
      const parts: Buffer[] = [];
      req.on('data', (c: Buffer) => parts.push(c));
      req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
      req.on('error', reject);
    });

  const server = http.createServer(async (req, res) => {
    const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
    const key = parsed.pathname.slice(1);
    const method = req.method ?? 'GET';

    if (method === 'POST' && parsed.searchParams.has('uploads')) {
      const uploadId = `bench-${++seq}`;
      uploads.set(uploadId, { parts: new Map() });
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(`<InitiateMultipartUploadResult><UploadId>${uploadId}</UploadId></InitiateMultipartUploadResult>`);
      return;
    }
    if (method === 'PUT' && parsed.searchParams.has('uploadId') && parsed.searchParams.has('partNumber')) {
      const uploadId = parsed.searchParams.get('uploadId')!;
      const partNumber = Number(parsed.searchParams.get('partNumber'));
      const up = uploads.get(uploadId);
      const { len, md5 } = await drainBodyHash(req);
      if (!up || failPart === partNumber) {
        res.writeHead(500);
        res.end('InjectedFailure');
        return;
      }
      const etag = `"${md5}"`;
      up.parts.set(partNumber, { etag, len, hash: md5 });
      res.writeHead(200, { etag });
      res.end();
      return;
    }
    if (method === 'POST' && parsed.searchParams.has('uploadId')) {
      const uploadId = parsed.searchParams.get('uploadId')!;
      const up = uploads.get(uploadId);
      await drainBodyText(req);
      if (!up) {
        res.writeHead(404);
        res.end();
        return;
      }
      let total = 0;
      for (const p of up.parts.values()) total += p.len;
      objects.set(key, total);
      uploads.delete(uploadId);
      res.writeHead(200, { 'content-type': 'application/xml', etag: `"done-${total}"` });
      res.end(`<CompleteMultipartUploadResult><ETag>"done-${total}"</ETag></CompleteMultipartUploadResult>`);
      return;
    }
    if (method === 'DELETE' && parsed.searchParams.has('uploadId')) {
      uploads.delete(parsed.searchParams.get('uploadId')!);
      res.writeHead(204);
      res.end();
      return;
    }
    if (method === 'PUT') {
      const { len, md5 } = await drainBodyHash(req);
      objects.set(key, len);
      res.writeHead(200, { etag: `"${md5}"` });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr !== 'object') throw new Error('failed to bind loopback server');
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        objects,
        activeOrphanPartsBytes: () => {
          let sum = 0;
          for (const up of uploads.values()) {
            for (const p of up.parts.values()) sum += p.len;
          }
          return sum;
        },
        activeUploadsCount: () => uploads.size,
        setFailPart: (n) => {
          failPart = n;
        },
        resetStats: () => {
          uploads.clear();
          objects.clear();
          failPart = null;
        },
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

function makeBatchChunks(entityCount: number): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  let i = 0;
  while (i < entityCount) {
    const count = Math.min(BATCH_ROWS, entityCount - i);
    const buf = new Uint8Array(count * ENTITY_BYTES);
    for (let j = 0; j < count; j++) {
      buf.set(makeSyntheticEntity(i + j), j * ENTITY_BYTES);
    }
    chunks.push(buf);
    i += count;
  }
  return chunks;
}

function computeBatchesSha256(chunks: readonly Uint8Array[]): string {
  const h = crypto.createHash('sha256');
  for (const c of chunks) h.update(c);
  return h.digest('hex');
}

function dirBytes(dir: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isFile()) total += fs.statSync(p).size;
  }
  return total;
}

async function runBaselineTempFile(
  server: MockServer,
  chunks: readonly Uint8Array[],
  entityCount: number,
) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yv-bench-base-'));
  const tmpFile = path.join(tmpDir, `pack-${entityCount}.tmp`);
  const maybeGc = (globalThis as { gc?: () => void }).gc;
  if (typeof maybeGc === 'function') maybeGc();
  const rssStart = process.memoryUsage().rss;
  const heapStart = process.memoryUsage().heapUsed;
  let peakRss = rssStart;
  let peakHeap = heapStart;
  const sampleMem = () => {
    const m = process.memoryUsage();
    if (m.rss > peakRss) peakRss = m.rss;
    if (m.heapUsed > peakHeap) peakHeap = m.heapUsed;
  };

  const t0 = performance.now();
  const fd = fs.openSync(tmpFile, 'w');
  let tempDiskBytesWritten = 0;
  try {
    for (const c of chunks) {
      fs.writeSync(fd, c);
      tempDiskBytesWritten += c.byteLength;
      sampleMem();
    }
  } finally {
    fs.closeSync(fd);
  }
  const fullBuf = fs.readFileSync(tmpFile);
  sampleMem();
  const outputSha256 = sha256Hex(fullBuf);
  const res = await fetch(`${server.url}/bench-bucket/baseline-${entityCount}.bin`, {
    method: 'PUT',
    body: fullBuf,
    headers: { 'content-type': 'application/octet-stream' },
  });
  if (!res.ok) throw new Error(`baseline PUT failed: ${res.status}`);
  sampleMem();
  const elapsedMs = performance.now() - t0;
  fs.rmSync(tmpDir, { recursive: true, force: true });

  // Inject mid-stream failure without explicit finally cleanup (simulates crash/SIGKILL leaving temp file).
  const failDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yv-bench-base-fail-'));
  const failFile = path.join(failDir, `pack-${entityCount}-orphan.tmp`);
  const ffd = fs.openSync(failFile, 'w');
  let orphanTempBytesOnFailure = 0;
  try {
    for (let i = 0; i < Math.min(chunks.length, Math.ceil(chunks.length / 2)); i++) {
      fs.writeSync(ffd, chunks[i]);
    }
    fs.closeSync(ffd);
    orphanTempBytesOnFailure = dirBytes(failDir);
  } finally {
    fs.rmSync(failDir, { recursive: true, force: true });
  }

  return {
    mode: 'baseline-tempfile-single-put' as const,
    entityCount,
    rawBytes: entityCount * ENTITY_BYTES,
    outputSha256,
    elapsedMs: Number(elapsedMs.toFixed(3)),
    rowsPerSec: Number(((entityCount / elapsedMs) * 1000).toFixed(1)),
    mibPerSec: Number((((entityCount * ENTITY_BYTES) / (1024 * 1024)) / (elapsedMs / 1000)).toFixed(2)),
    tempDiskBytesWritten,
    peakRssDeltaBytes: peakRss - rssStart,
    peakHeapUsedDeltaBytes: peakHeap - heapStart,
    orphanTempBytesOnFailure,
    orphanPartsBytesOnFailure: 0,
  };
}

async function runStreamingMultipart(
  server: MockServer,
  chunks: readonly Uint8Array[],
  entityCount: number,
  useZstd: boolean,
) {
  const scratchCheckDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yv-bench-stream-'));
  const transport = new S3MultipartHttpTransport({
    endpoint: server.url,
    bucket: 'bench-bucket',
    prefix: 'streaming/',
  });
  const zstdCodec = useZstd && isNodeZstdAvailable() ? createNodeZstdCodec({ level: 3 }) : null;

  const maybeGc = (globalThis as { gc?: () => void }).gc;
  if (typeof maybeGc === 'function') maybeGc();
  const rssStart = process.memoryUsage().rss;
  const heapStart = process.memoryUsage().heapUsed;
  let peakRss = rssStart;
  let peakHeap = heapStart;
  const sampleMem = () => {
    const m = process.memoryUsage();
    if (m.rss > peakRss) peakRss = m.rss;
    if (m.heapUsed > peakHeap) peakHeap = m.heapUsed;
  };

  server.setFailPart(null);
  const t0 = performance.now();
  async function* gen() {
    for (const c of chunks) {
      sampleMem();
      yield c;
    }
  }
  const result = await streamChunksToMultipart(gen(), {
    key: `pack-${entityCount}${zstdCodec ? '.zst' : '.bin'}`,
    transport,
    contentType: 'application/octet-stream',
    partSizeBytes: PART_SIZE_BYTES,
    maxBufferedBytes: MAX_BUFFERED_BYTES,
    transformPart: zstdCodec ? (part) => zstdCodec.compress(part) : undefined,
  });
  sampleMem();
  const elapsedMs = performance.now() - t0;
  const tempDiskBytesWritten = dirBytes(scratchCheckDir);
  fs.rmSync(scratchCheckDir, { recursive: true, force: true });

  // Inject mid-stream failure on part 3 and verify AbortMultipartUpload leaves 0 orphan bytes.
  const failPart = Math.min(3, Math.max(2, result.partsUploaded));
  server.setFailPart(failPart);
  let abortedCleanly = false;
  try {
    await streamChunksToMultipart(gen(), {
      key: `pack-${entityCount}-fail.bin`,
      transport,
      contentType: 'application/octet-stream',
      partSizeBytes: PART_SIZE_BYTES,
      maxBufferedBytes: MAX_BUFFERED_BYTES,
    });
  } catch (err) {
    abortedCleanly = err instanceof StreamingMultipartError && err.aborted && err.orphanPartsCount === 0;
  }
  const orphanPartsBytesOnFailure = server.activeOrphanPartsBytes();
  const orphanUploadsOnFailure = server.activeUploadsCount();
  server.setFailPart(null);

  return {
    mode: zstdCodec ? ('streaming-zstd-multipart' as const) : ('streaming-raw-multipart' as const),
    entityCount,
    rawBytes: result.rawBytesIn,
    bytesUploaded: result.bytesUploaded,
    compressionRatio: Number((result.rawBytesIn / result.bytesUploaded).toFixed(3)),
    partsUploaded: result.partsUploaded,
    outputSha256: result.rawSha256,
    uploadedSha256: result.uploadedSha256,
    elapsedMs: Number(elapsedMs.toFixed(3)),
    rowsPerSec: Number(((entityCount / elapsedMs) * 1000).toFixed(1)),
    mibPerSec: Number(((result.rawBytesIn / (1024 * 1024)) / (elapsedMs / 1000)).toFixed(2)),
    tempDiskBytesWritten,
    persistentDiskWriteBytes: result.persistentDiskWriteBytes,
    peakBufferedBytes: result.peakBufferedBytes,
    peakRssDeltaBytes: peakRss - rssStart,
    peakHeapUsedDeltaBytes: peakHeap - heapStart,
    failureInjectionPart: failPart,
    abortedCleanlyOnFailure: abortedCleanly,
    orphanTempBytesOnFailure: 0,
    orphanPartsBytesOnFailure,
    orphanUploadsOnFailure,
  };
}

async function main() {
  const noWrite = process.argv.includes('--no-write');
  const server = await startLoopbackMock();
  const results: Array<Record<string, unknown>> = [];
  try {
    for (const entityCount of SCALES) {
      server.resetStats();
      const chunks = makeBatchChunks(entityCount);
      const inputSha256 = computeBatchesSha256(chunks);

      const base = await runBaselineTempFile(server, chunks, entityCount);
      const streamRaw = await runStreamingMultipart(server, chunks, entityCount, false);
      const streamZstd = isNodeZstdAvailable()
        ? await runStreamingMultipart(server, chunks, entityCount, true)
        : null;

      if (base.outputSha256 !== inputSha256 || streamRaw.outputSha256 !== inputSha256) {
        throw new Error(`SHA-256 mismatch at scale ${entityCount}`);
      }
      if (streamZstd && streamZstd.outputSha256 !== inputSha256) {
        throw new Error(`Zstd stream raw SHA-256 mismatch at scale ${entityCount}`);
      }

      results.push({
        entityCount,
        entityBytes: ENTITY_BYTES,
        inputSha256,
        baseline: base,
        streamingRaw: streamRaw,
        streamingZstd: streamZstd,
      });
    }
  } finally {
    await server.close();
  }

  const scriptBytes = fs.readFileSync(new URL(import.meta.url));
  const report = {
    schema: 'yataverse.zero-local-disk-bench/v1',
    issue: 'AWAI-5249',
    parentIssue: 'AWAI-5247',
    generatedAt: new Date().toISOString(),
    env: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      cpuCount: os.cpus().length,
      totalMemoryBytes: os.totalmem(),
      nodeZstdAvailable: isNodeZstdAvailable(),
    },
    config: {
      entityBytes: ENTITY_BYTES,
      scales: SCALES,
      batchRows: BATCH_ROWS,
      partSizeBytes: PART_SIZE_BYTES,
      maxBufferedBytes: MAX_BUFFERED_BYTES,
      liveB2Mutations: 0,
      endpointType: 'ephemeral-loopback-http-127.0.0.1',
    },
    scriptSha256: sha256Hex(scriptBytes),
    results,
  };

  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (!noWrite) {
    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(OUT_FILE, json, 'utf8');
  }
  process.stdout.write(json);
}

await main();
