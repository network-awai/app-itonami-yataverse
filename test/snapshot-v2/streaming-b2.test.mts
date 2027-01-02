import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BUILD_PROFILE_MIN_FREE_DISK_BYTES,
  BoundedLruRangeCache,
  HARD_MAX_LRU_CACHE_BYTES,
  HeadRangeCachedReader,
  S3MultipartHttpTransport,
  StreamingMultipartError,
  StreamingMultipartSink,
  advanceStatelessCasFence,
  createDiskBudgetTracker,
  evaluateDiskAdmissionProfile,
  streamChunksToMultipart,
  type StatelessCasStorePort,
  type StatelessCursorRecord,
} from '../../src/snapshot-v2/streaming-b2.mts';

interface MockMultipartUpload {
  readonly key: string;
  readonly parts: Map<number, { readonly etag: string; readonly bytes: Uint8Array }>;
  aborted: boolean;
  completed: boolean;
}

interface MockS3State {
  readonly objects: Map<string, Uint8Array>;
  readonly uploads: Map<string, MockMultipartUpload>;
  failPartNumber: number | null;
  forceRangeStatus: number | null;
  headCalls: number;
  rangeCalls: number;
  abortCalls: number;
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function startMockB2LoopbackServer(): Promise<{
  readonly url: string;
  readonly state: MockS3State;
  readonly close: () => Promise<void>;
}> {
  const state: MockS3State = {
    objects: new Map(),
    uploads: new Map(),
    failPartNumber: null,
    forceRangeStatus: null,
    headCalls: 0,
    rangeCalls: 0,
    abortCalls: 0,
  };
  let uploadSeq = 0;

  const readBody = (req: http.IncomingMessage): Promise<Uint8Array> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
      req.on('error', reject);
    });

  const server = http.createServer(async (req, res) => {
    try {
      const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
      const key = parsed.pathname.slice(1); // strip leading /
      const method = req.method ?? 'GET';

      // CreateMultipartUpload: POST /bucket/key?uploads
      if (method === 'POST' && parsed.searchParams.has('uploads')) {
        const uploadId = `up-${++uploadSeq}`;
        state.uploads.set(uploadId, { key, parts: new Map(), aborted: false, completed: false });
        res.writeHead(200, { 'content-type': 'application/xml' });
        res.end(`<InitiateMultipartUploadResult><UploadId>${uploadId}</UploadId></InitiateMultipartUploadResult>`);
        return;
      }

      // UploadPart: PUT /bucket/key?partNumber=N&uploadId=ID
      if (method === 'PUT' && parsed.searchParams.has('uploadId') && parsed.searchParams.has('partNumber')) {
        const uploadId = parsed.searchParams.get('uploadId')!;
        const partNumber = Number(parsed.searchParams.get('partNumber'));
        const up = state.uploads.get(uploadId);
        if (!up || up.aborted || up.completed) {
          res.writeHead(404);
          res.end('NoSuchUpload');
          return;
        }
        const body = await readBody(req);
        if (state.failPartNumber === partNumber) {
          res.writeHead(500);
          res.end('InjectedPartFailure');
          return;
        }
        const etag = `"${crypto.createHash('md5').update(body).digest('hex')}"`;
        up.parts.set(partNumber, { etag, bytes: body });
        res.writeHead(200, { etag });
        res.end();
        return;
      }

      // CompleteMultipartUpload: POST /bucket/key?uploadId=ID
      if (method === 'POST' && parsed.searchParams.has('uploadId')) {
        const uploadId = parsed.searchParams.get('uploadId')!;
        const up = state.uploads.get(uploadId);
        if (!up || up.aborted || up.completed) {
          res.writeHead(404);
          res.end('NoSuchUpload');
          return;
        }
        const xml = new TextDecoder().decode(await readBody(req));
        const partMatches = [...xml.matchAll(/<Part><PartNumber>(\d+)<\/PartNumber><ETag>([^<]+)<\/ETag><\/Part>/g)];
        const sorted = partMatches
          .map((m) => ({ partNumber: Number(m[1]), etag: m[2].replaceAll('&quot;', '"') }))
          .sort((a, b) => a.partNumber - b.partNumber);
        const buffers: Uint8Array[] = [];
        let total = 0;
        for (const p of sorted) {
          const saved = up.parts.get(p.partNumber);
          if (!saved || saved.etag !== p.etag) {
            res.writeHead(400);
            res.end('InvalidPart');
            return;
          }
          buffers.push(saved.bytes);
          total += saved.bytes.byteLength;
        }
        const assembled = new Uint8Array(total);
        let pos = 0;
        for (const b of buffers) {
          assembled.set(b, pos);
          pos += b.byteLength;
        }
        state.objects.set(key, assembled);
        up.completed = true;
        up.parts.clear();
        const finalEtag = `"${sha256Hex(assembled).slice(0, 32)}"`;
        res.writeHead(200, { 'content-type': 'application/xml', etag: finalEtag });
        res.end(`<CompleteMultipartUploadResult><ETag>${finalEtag}</ETag></CompleteMultipartUploadResult>`);
        return;
      }

      // AbortMultipartUpload: DELETE /bucket/key?uploadId=ID
      if (method === 'DELETE' && parsed.searchParams.has('uploadId')) {
        const uploadId = parsed.searchParams.get('uploadId')!;
        state.abortCalls += 1;
        const up = state.uploads.get(uploadId);
        if (!up) {
          res.writeHead(404);
          res.end();
          return;
        }
        up.aborted = true;
        up.parts.clear();
        res.writeHead(204);
        res.end();
        return;
      }

      // HEAD object
      if (method === 'HEAD') {
        state.headCalls += 1;
        const obj = state.objects.get(key);
        if (!obj) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { 'content-length': String(obj.byteLength), 'accept-ranges': 'bytes' });
        res.end();
        return;
      }

      // GET Range object
      if (method === 'GET') {
        state.rangeCalls += 1;
        const obj = state.objects.get(key);
        if (!obj) {
          res.writeHead(404);
          res.end();
          return;
        }
        const range = req.headers.range;
        if (state.forceRangeStatus !== null) {
          res.writeHead(state.forceRangeStatus, { 'content-length': String(obj.byteLength) });
          res.end(obj);
          return;
        }
        if (typeof range === 'string') {
          const m = /^bytes=(\d+)-(\d+)$/.exec(range);
          if (!m) {
            res.writeHead(416);
            res.end();
            return;
          }
          const start = Number(m[1]);
          const end = Math.min(obj.byteLength - 1, Number(m[2]));
          const slice = obj.subarray(start, end + 1);
          res.writeHead(206, {
            'content-length': String(slice.byteLength),
            'content-range': `bytes ${start}-${end}/${obj.byteLength}`,
          });
          res.end(slice);
          return;
        }
        res.writeHead(200, { 'content-length': String(obj.byteLength) });
        res.end(obj);
        return;
      }

      res.writeHead(405);
      res.end();
    } catch (err) {
      res.writeHead(500);
      res.end(err instanceof Error ? err.message : String(err));
    }
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        state,
        close: () => new Promise<void>((resClose) => server.close(() => resClose())),
      });
    });
  });
}

function makeMemoryCasStore(options: { readonly simulate501?: boolean } = {}): StatelessCasStorePort {
  const map = new Map<string, { record: StatelessCursorRecord; etag: string }>();
  let seq = 0;
  return {
    async getCursor(key) {
      return map.get(key) ?? null;
    },
    async putCursorIfAbsent(key, record) {
      if (options.simulate501) return { ok: false, reason: 'unsupported-501' };
      if (map.has(key)) return { ok: false, reason: 'conflict' };
      const etag = `"etag-${++seq}"`;
      map.set(key, { record, etag });
      return { ok: true, etag, casStrength: 'strong-conditional-etag' };
    },
    async putCursorIfMatch(key, expectedEtag, record) {
      if (options.simulate501) return { ok: false, reason: 'unsupported-501' };
      const cur = map.get(key);
      if (!cur || cur.etag !== expectedEtag) return { ok: false, reason: 'conflict' };
      const etag = `"etag-${++seq}"`;
      map.set(key, { record, etag });
      return { ok: true, etag, casStrength: 'strong-conditional-etag' };
    },
    async putCursorUnconditional(key, record) {
      const etag = `"etag-${++seq}"`;
      map.set(key, { record, etag });
      return { etag };
    },
  };
}

test('BoundedLruRangeCache enforces strict maxBytes, LRU eviction, oversize bypass, and hard cap', () => {
  assert.throws(
    () => new BoundedLruRangeCache({ maxBytes: HARD_MAX_LRU_CACHE_BYTES + 1 }),
    /:cache\/invalid-max-bytes/,
  );

  const cache = new BoundedLruRangeCache({ maxBytes: 100 });
  assert.equal(cache.set('k1', new Uint8Array(40).fill(1), { countAsOriginFetch: true }), true);
  assert.equal(cache.set('k2', new Uint8Array(40).fill(2), { countAsOriginFetch: true }), true);
  assert.equal(cache.currentBytes, 80);

  // Touch k1 so k2 becomes LRU.
  assert.equal(cache.get('k1')?.[0], 1);
  // Insert k3 (40 B) -> must evict k2 (40 B), keeping k1 + k3 = 80 B <= 100 B.
  assert.equal(cache.set('k3', new Uint8Array(40).fill(3), { countAsOriginFetch: true }), true);
  assert.equal(cache.currentBytes, 80);
  assert.equal(cache.get('k2'), null);
  assert.equal(cache.get('k1')?.[0], 1);
  assert.equal(cache.get('k3')?.[0], 3);

  // Oversize entry bypassed without evicting existing entries.
  assert.equal(cache.set('huge', new Uint8Array(120).fill(9), { countAsOriginFetch: true }), false);
  assert.equal(cache.currentBytes, 80);
  assert.equal(cache.entryCount, 2);

  const stats = cache.stats();
  assert.equal(stats.hits, 3);
  assert.equal(stats.misses, 1);
  assert.equal(stats.evictions, 1);
  assert.equal(stats.bytesFetched, 240);
  assert.equal(stats.oversizedBypassed, 1);
  assert.ok(stats.currentBytes <= stats.maxBytes);
  assert.equal(stats.hitRatio, 0.75);
});

test('StreamingMultipartSink streams to loopback S3/B2 endpoint with zero fs writes and Head+Range readback', async () => {
  const server = await startMockB2LoopbackServer();
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yv-stream-zero-fs-'));
  try {
    const transport = new S3MultipartHttpTransport({
      endpoint: server.url,
      bucket: 'test-bucket',
      prefix: 'ipld/',
    });
    const partSizeBytes = 16 * 1024;
    const maxBufferedBytes = 32 * 1024;
    const totalBytes = 100 * 1024 + 777;
    const payload = new Uint8Array(crypto.randomBytes(totalBytes));
    const expectedSha = sha256Hex(payload);

    async function* sourceChunks(): AsyncGenerator<Uint8Array> {
      let off = 0;
      const step = 4096;
      while (off < payload.byteLength) {
        yield payload.subarray(off, Math.min(payload.byteLength, off + step));
        off += step;
      }
    }

    const res = await streamChunksToMultipart(sourceChunks(), {
      key: 'packs/stream-test.bin',
      transport,
      contentType: 'application/octet-stream',
      partSizeBytes,
      maxBufferedBytes,
    });

    assert.equal(res.ok, true);
    assert.equal(res.rawBytesIn, totalBytes);
    assert.equal(res.bytesUploaded, totalBytes);
    assert.equal(res.rawSha256, expectedSha);
    assert.equal(res.uploadedSha256, expectedSha);
    assert.equal(res.persistentDiskWriteBytes, 0);
    assert.equal(res.aborted, false);
    assert.equal(res.orphanPartsCount, 0);
    assert.equal(res.partsUploaded, Math.ceil(totalBytes / partSizeBytes));
    assert.ok(res.peakBufferedBytes <= maxBufferedBytes);
    assert.deepEqual(fs.readdirSync(emptyDir), []);

    // Verify assembled object via HEAD + Range with bounded LRU cache.
    const cache = new BoundedLruRangeCache({ maxBytes: 48 * 1024 });
    const reader = await HeadRangeCachedReader.open({
      url: `${server.url}/test-bucket/ipld/packs/stream-test.bin`,
      cache,
      segmentBytes: 16 * 1024,
    });
    assert.equal(reader.size, totalBytes);
    assert.equal(reader.headRequests, 1);

    const first = await reader.readRange(0, 20_000);
    assert.deepEqual(first, payload.subarray(0, 20_000));
    const hitsBefore = cache.stats().hits;
    const second = await reader.readRange(100, 1000);
    assert.deepEqual(second, payload.subarray(100, 1100));
    assert.ok(cache.stats().hits > hitsBefore);

    // Full sweep exceeds cache maxBytes -> strict eviction keeps currentBytes <= maxBytes.
    const fullChunks: Uint8Array[] = [];
    for (let off = 0; off < totalBytes; off += 16 * 1024) {
      const slice = await reader.readRange(off, 16 * 1024);
      fullChunks.push(slice);
      assert.ok(cache.currentBytes <= cache.maxBytes);
    }
    assert.equal(sha256Hex(Buffer.concat(fullChunks)), expectedSha);
    assert.ok(cache.stats().evictions > 0);

    // Non-206 response must fail closed.
    server.state.forceRangeStatus = 200;
    const coldReader = await HeadRangeCachedReader.open({
      url: `${server.url}/test-bucket/ipld/packs/stream-test.bin`,
      cache: new BoundedLruRangeCache({ maxBytes: 32 * 1024 }),
      segmentBytes: 16 * 1024,
    });
    await assert.rejects(() => coldReader.readRange(0, 128), /:range\/not-partial/);
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
    await server.close();
  }
});

test('StreamingMultipartSink aborts cleanly with zero orphan parts on mid-stream server or source error', async () => {
  const server = await startMockB2LoopbackServer();
  try {
    const transport = new S3MultipartHttpTransport({
      endpoint: server.url,
      bucket: 'test-bucket',
      prefix: 'ipld/',
    });

    // Case 1: server returns HTTP 500 on part 3.
    server.state.failPartNumber = 3;
    const sink = new StreamingMultipartSink({
      key: 'packs/fail-part3.bin',
      transport,
      partSizeBytes: 8192,
      maxBufferedBytes: 16384,
    });

    let caught1: unknown = null;
    try {
      for (let i = 0; i < 4; i++) {
        await sink.write(new Uint8Array(8192).fill(i + 1));
      }
      await sink.finish();
    } catch (err) {
      caught1 = err;
    }

    assert.ok(caught1 instanceof StreamingMultipartError);
    assert.equal(caught1.aborted, true);
    assert.equal(caught1.orphanPartsCount, 0);
    assert.equal(caught1.persistentDiskWriteBytes, 0);
    assert.equal(server.state.abortCalls, 1);
    for (const up of server.state.uploads.values()) {
      assert.equal(up.aborted, true);
      assert.equal(up.parts.size, 0);
    }
    assert.equal(server.state.objects.size, 0);

    // Case 2: source iterator throws mid-stream after part 1 uploaded.
    server.state.failPartNumber = null;
    async function* failingSource(): AsyncGenerator<Uint8Array> {
      yield new Uint8Array(8192).fill(42);
      yield new Uint8Array(1024).fill(43);
      throw new Error('simulated upstream socket reset');
    }

    let caught2: unknown = null;
    try {
      await streamChunksToMultipart(failingSource(), {
        key: 'packs/fail-source.bin',
        transport,
        partSizeBytes: 8192,
        maxBufferedBytes: 16384,
      });
    } catch (err) {
      caught2 = err;
    }
    assert.ok(caught2 instanceof StreamingMultipartError);
    assert.equal(caught2.aborted, true);
    assert.equal(caught2.orphanPartsCount, 0);
    assert.equal(server.state.abortCalls, 2);
    assert.equal(server.state.objects.size, 0);
  } finally {
    await server.close();
  }
});

test('StatelessCasFence enforces fencing tokens, lease ownership, and honest HTTP 501 degradation', async () => {
  const strongStore = makeMemoryCasStore({ simulate501: false });
  const r1 = await advanceStatelessCasFence({
    store: strongStore,
    scopeKey: 'dataset:main',
    headCid: 'bafkreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    expectedHeadCid: null,
    leaseHolder: 'worker-a',
    leaseTtlMs: 10_000,
    nowMs: 1_000,
  });
  assert.equal(r1.casStrength, 'strong-conditional-etag');
  assert.equal(r1.requiresSingleWriter, false);
  assert.equal(r1.record.fencingToken, 1);

  // Unexpired lease held by worker-a blocks worker-b.
  await assert.rejects(
    () =>
      advanceStatelessCasFence({
        store: strongStore,
        scopeKey: 'dataset:main',
        headCid: 'bafkreibbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        expectedHeadCid: r1.record.headCid,
        leaseHolder: 'worker-b',
        leaseTtlMs: 10_000,
        nowMs: 5_000,
      }),
    /:cas\/lease-held/,
  );

  // After expiry, worker-b takes over with incremented fencing token.
  const r2 = await advanceStatelessCasFence({
    store: strongStore,
    scopeKey: 'dataset:main',
    headCid: 'bafkreicccccccccccccccccccccccccccccccccccccccccccccccccccc',
    expectedHeadCid: r1.record.headCid,
    leaseHolder: 'worker-b',
    leaseTtlMs: 10_000,
    nowMs: 12_000,
  });
  assert.equal(r2.record.fencingToken, 2);
  assert.equal(r2.record.leaseHolder, 'worker-b');

  // HTTP 501 fails closed unless fallback is explicitly enabled, and reports degraded strength.
  const b2Store = makeMemoryCasStore({ simulate501: true });
  await assert.rejects(
    () =>
      advanceStatelessCasFence({
        store: b2Store,
        scopeKey: 'dataset:b2',
        headCid: 'bafkreidddddddddddddddddddddddddddddddddddddddddddddddddddd',
        expectedHeadCid: null,
        leaseHolder: 'gad-1',
        leaseTtlMs: 10_000,
        nowMs: 1_000,
        allowB2Http501Fallback: false,
      }),
    /:cas\/conditional-unsupported-501/,
  );
  const degraded = await advanceStatelessCasFence({
    store: b2Store,
    scopeKey: 'dataset:b2',
    headCid: 'bafkreidddddddddddddddddddddddddddddddddddddddddddddddddddd',
    expectedHeadCid: null,
    leaseHolder: 'gad-1',
    leaseTtlMs: 10_000,
    nowMs: 1_000,
    allowB2Http501Fallback: true,
  });
  assert.equal(degraded.casStrength, 'check-then-write-degraded');
  assert.equal(degraded.requiresSingleWriter, true);
});

test('evaluateDiskAdmissionProfile separates build (>= 30 GiB) and streaming-b2-only fail-closed', () => {
  assert.equal(
    evaluateDiskAdmissionProfile({ profile: 'build', freeDiskBytes: BUILD_PROFILE_MIN_FREE_DISK_BYTES }).admitted,
    true,
  );
  assert.equal(
    evaluateDiskAdmissionProfile({ profile: 'build', freeDiskBytes: BUILD_PROFILE_MIN_FREE_DISK_BYTES - 1 })
      .reasonCode,
    ':admission/disk-below-floor',
  );
  assert.equal(
    evaluateDiskAdmissionProfile({ profile: 'build', freeDiskBytes: null }).reasonCode,
    ':admission/disk-unmeasured',
  );

  assert.equal(
    evaluateDiskAdmissionProfile({
      profile: 'streaming-b2-only',
      diskDeltaBytes: 0,
      maxScratchBytes: 0,
      persistentDiskWriteBytes: 0,
    }).admitted,
    true,
  );
  assert.equal(
    evaluateDiskAdmissionProfile({
      profile: 'streaming-b2-only',
      diskDeltaBytes: 1,
      maxScratchBytes: 0,
      persistentDiskWriteBytes: 0,
    }).reasonCode,
    ':admission/scratch-budget-exceeded',
  );
  assert.equal(
    evaluateDiskAdmissionProfile({
      profile: 'streaming-b2-only',
      diskDeltaBytes: 0,
      maxScratchBytes: 0,
      persistentDiskWriteBytes: 16,
    }).reasonCode,
    ':admission/persistent-write-forbidden',
  );

  let used = 1_000_000;
  const tracker = createDiskBudgetTracker({ readUsedBytes: () => used, maxScratchBytes: 0 });
  assert.equal(tracker.verify().admitted, true);
  used += 4096;
  assert.equal(tracker.verify().reasonCode, ':admission/scratch-budget-exceeded');
});
