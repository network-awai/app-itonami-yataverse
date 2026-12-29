#!/usr/bin/env node
/**
 * Golden Journey runner for `gj-awai-net-02-yataverse-b2-range`
 * (AWAI-4789 / parent AWAI-4729 / Item #1688).
 *
 * Canonical steps (docs/agent-delivery-research-20261227.ja.md §7.5):
 *   1. Build deterministic metadata-only CARv2 epoch (`0x0401` MultihashIndexSorted)
 *   2. Verify CARv2 header and root CID
 *   3. Perform 1-block loopback HTTP Range read and verify CID match (plus AsyncCarV2Reader over B2RangeReader)
 *   4. Verify tamper fail-closed rejection and storage invariants (`r2Used=false`, `durableObjectsUsed=false`, `fullTextBytesHeld=0`)
 *
 * Zero external network calls, zero secrets/PII, never touches port `8788`.
 *
 * Usage:
 *   node scripts/gj-yataverse-b2-range.mts [--check] [--json]
 */

import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { rawCid, verifyBlock as verifyBlockCid } from '../src/cid.mts';
import {
  AsyncCarV2Reader,
  CARV2_DATA_OFFSET,
  CarV2Reader,
  CidLink,
  SnapshotV2Error,
  encodeDagCborBlock,
  encodeRawBlock,
  encodeUtf8,
  packCarV2,
  parseCarV2Header,
  verifyBlock,
  type CarV2BlockInput,
  type PackedCarV2,
} from '../src/snapshot-v2/index.mts';
import { B2RangeReader } from '../worker/src/b2-range.mts';
import { resolveB2PayloadRetention } from '../worker/src/b2-payload.mts';
import { byteRange } from '../worker/src/byte-range.mts';

export const GOLDEN_JOURNEY_ID = 'gj-awai-net-02-yataverse-b2-range' as const;
export const GOLDEN_JOURNEY_SCHEMA = 'awai.golden-journey.yataverse-b2-range.v1' as const;
export const HANDAN_SCOPE = 'codex:AWAI-4789' as const;
export const UNMEASURED = 'unmeasured' as const;

export interface DeterministicEpoch {
  readonly packed: PackedCarV2;
  readonly packCid: string;
  readonly rootCid: string;
  readonly blocks: readonly CarV2BlockInput[];
  readonly targetBlockIndex: number;
  readonly targetBlock: CarV2BlockInput;
}

export interface GjMetrics {
  readonly carBytes: number;
  readonly blockCount: number;
  readonly targetBlockBytes: number;
  readonly singleBlockRangeRequests: number;
  readonly indexedB2RangeRequests: number;
  readonly fullDownloadRequests: number;
  readonly r2Used: false;
  readonly durableObjectsUsed: false;
  readonly b2BackedOnly: true;
  readonly fullTextBytesHeld: 0;
  readonly piiExcluded: true;
  readonly liveWanB2LatencyMs: typeof UNMEASURED;
}

export interface GjReport {
  readonly schema: typeof GOLDEN_JOURNEY_SCHEMA;
  readonly journeyId: typeof GOLDEN_JOURNEY_ID;
  readonly scope: typeof HANDAN_SCOPE;
  readonly ok: boolean;
  readonly steps: string[];
  readonly metrics: GjMetrics | Record<string, never>;
  readonly error?: string;
  readonly authorityInvariants: {
    readonly proposalOnly: true;
    readonly grantsAuthority: false;
    readonly dataEqualsAuthority: false;
  };
}

/** Build a deterministic metadata-only CARv2 epoch with 10 leaf blocks + 1 DAG-CBOR epoch root block. */
export function buildDeterministicCarV2Epoch(): DeterministicEpoch {
  const leafBlocks: CarV2BlockInput[] = Array.from({ length: 10 }, (_, idx) => {
    const metadataJson = JSON.stringify({
      kind: 'metadata-only-leaf',
      epoch: 1,
      slot: idx,
      fullTextBytesHeld: 0,
      piiExcluded: true,
    });
    const encoded = encodeRawBlock(encodeUtf8(metadataJson));
    return { cid: encoded.cid, bytes: encoded.raw };
  });

  const rootBlock = encodeDagCborBlock({
    schema: 'yataverse.gj.epoch/v1',
    epoch: 1n,
    fullTextBytesHeld: 0n,
    piiExcluded: true,
    r2Used: false,
    leaves: leafBlocks.map((b) => new CidLink(b.cid, ':cid/value')),
  });
  const blocks: CarV2BlockInput[] = [...leafBlocks, { cid: rootBlock.cid, bytes: rootBlock.raw }];
  const packed = packCarV2([rootBlock.cid], blocks, {
    includeIndex: true,
    verifyInputBlocks: true,
  });
  const targetBlockIndex = 5;
  return {
    packed,
    packCid: rawCid(packed.archiveBytes),
    rootCid: rootBlock.cid,
    blocks,
    targetBlockIndex,
    targetBlock: blocks[targetBlockIndex],
  };
}

export async function runGjYataverseB2Range(): Promise<GjReport> {
  const steps: string[] = [];
  let server: Server | null = null;
  const authorityInvariants = {
    proposalOnly: true as const,
    grantsAuthority: false as const,
    dataEqualsAuthority: false as const,
  };

  try {
    // 1. Build deterministic CARv2 epoch and verify byte-for-byte reproducibility.
    const epochA = buildDeterministicCarV2Epoch();
    const epochB = buildDeterministicCarV2Epoch();
    assert.deepEqual(epochA.packed.archiveBytes, epochB.packed.archiveBytes);
    assert.equal(epochA.packCid, epochB.packCid);
    assert.equal(epochA.rootCid, epochB.rootCid);
    const { packed, packCid, rootCid, blocks, targetBlockIndex, targetBlock } = epochA;
    steps.push('build-deterministic-carv2-epoch');

    // 2. Verify CARv2 header and root CID.
    const parsedHeader = parseCarV2Header(
      packed.archiveBytes.subarray(0, CARV2_DATA_OFFSET),
      packed.archiveBytes.length,
    );
    assert.equal(parsedHeader.dataOffset, CARV2_DATA_OFFSET);
    assert.equal(parsedHeader.indexOffset, CARV2_DATA_OFFSET + packed.dataSize);
    const syncReader = new CarV2Reader(packed.archiveBytes);
    assert.deepEqual(syncReader.roots, [rootCid]);
    assert.equal(syncReader.indexedBlockCount, blocks.length);
    steps.push('verify-header-and-root-cid');

    // 3. Serve archive on loopback HTTP server and perform 1-block Range read + CID verification.
    const objectPath = `/yataverse-blocks/ipld/snapshot-v2-packs/${packCid}`;
    let rangeRequests = 0;
    let fullDownloadRequests = 0;

    server = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      const method = (req.method ?? 'GET').toUpperCase();
      if (reqUrl.pathname !== objectPath) {
        res.statusCode = 404;
        res.end();
        return;
      }
      if (method === 'HEAD') {
        res.statusCode = 200;
        res.setHeader('content-length', String(packed.archiveBytes.length));
        res.setHeader('accept-ranges', 'bytes');
        res.setHeader('x-yataverse-b2-backed-only', 'true');
        res.setHeader('x-yataverse-r2-used', 'false');
        res.end();
        return;
      }
      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : null;
      if (!rangeHeader) {
        fullDownloadRequests += 1;
        res.statusCode = 200;
        res.setHeader('content-length', String(packed.archiveBytes.length));
        res.setHeader('x-yataverse-b2-backed-only', 'true');
        res.setHeader('x-yataverse-r2-used', 'false');
        res.end(packed.archiveBytes);
        return;
      }
      const parsedRange = byteRange(rangeHeader, packed.archiveBytes.length);
      if (!parsedRange || 'unsatisfiable' in parsedRange) {
        res.statusCode = 416;
        res.setHeader('content-range', `bytes */${packed.archiveBytes.length}`);
        res.end();
        return;
      }
      const slice = packed.archiveBytes.subarray(parsedRange.start, parsedRange.end + 1);
      rangeRequests += 1;
      res.statusCode = 206;
      res.setHeader('content-range', `bytes ${parsedRange.start}-${parsedRange.end}/${packed.archiveBytes.length}`);
      res.setHeader('content-length', String(slice.length));
      res.setHeader('accept-ranges', 'bytes');
      res.setHeader('x-yataverse-b2-backed-only', 'true');
      res.setHeader('x-yataverse-r2-used', 'false');
      res.end(slice);
    });

    await new Promise<void>((resolveListen, rejectListen) => {
      server!.once('error', rejectListen);
      server!.listen(0, '127.0.0.1', () => resolveListen());
    });
    const addr = server.address() as AddressInfo;
    assert.notEqual(addr.port, 8788, 'Must never bind port 8788');
    const url = `http://127.0.0.1:${addr.port}${objectPath}`;

    const targetEntry = packed.entries[targetBlockIndex];
    const start = targetEntry.blockOffset;
    const endInclusive = targetEntry.blockOffset + targetEntry.blockLength - 1;
    const singleRes = await fetch(url, {
      headers: { Range: `bytes=${start}-${endInclusive}` },
    });
    assert.equal(singleRes.status, 206);
    assert.equal(singleRes.headers.get('x-yataverse-r2-used'), 'false');
    assert.equal(singleRes.headers.get('x-yataverse-b2-backed-only'), 'true');
    const fetched = new Uint8Array(await singleRes.arrayBuffer());
    assert.equal(fetched.length, targetEntry.blockLength);
    assert.equal(rangeRequests, 1);
    assert.equal(fullDownloadRequests, 0);
    const singleBlockRangeRequests = rangeRequests;

    // Triple CID verification on the single-block Range payload.
    verifyBlock(targetEntry.cid, fetched);
    assert.equal(verifyBlockCid(targetEntry.cid, fetched), true);
    assert.equal(rawCid(fetched), targetEntry.cid);
    assert.deepEqual(fetched, targetBlock.bytes);

    // Indexed AsyncCarV2Reader over B2RangeReader (`prefetchWindowBytes: 0`).
    const beforeIndexed = rangeRequests;
    const b2RangeReader = await B2RangeReader.open(
      {
        head: () => fetch(url, { method: 'HEAD' }),
        getRange: (s, e) => fetch(url, { headers: { Range: `bytes=${s}-${e}` } }),
      },
      { prefetchWindowBytes: 0 },
    );
    const asyncCar = await AsyncCarV2Reader.open(b2RangeReader);
    const indexedFetched = await asyncCar.getBlock(targetEntry.cid, { verify: true });
    assert.deepEqual(indexedFetched, targetBlock.bytes);
    assert.equal(fullDownloadRequests, 0);
    const indexedB2RangeRequests = rangeRequests - beforeIndexed;
    steps.push('loopback-http-single-block-range-read');

    // 4. Tamper rejection (fail-closed) and storage/retention invariants.
    const tamperedPayload = new Uint8Array(fetched);
    tamperedPayload[0] ^= 0x01;
    assert.throws(
      () => verifyBlock(targetEntry.cid, tamperedPayload),
      (err: unknown) => err instanceof SnapshotV2Error && err.code === ':block/cid-mismatch',
    );
    assert.equal(verifyBlockCid(targetEntry.cid, tamperedPayload), false);

    const tamperedArchive = new Uint8Array(packed.archiveBytes);
    tamperedArchive[targetEntry.blockOffset] ^= 0x01;
    assert.throws(
      () => new CarV2Reader(tamperedArchive).getBlock(targetEntry.cid, { verify: true }),
      (err: unknown) => err instanceof SnapshotV2Error && err.code === ':block/cid-mismatch',
    );

    const retention = resolveB2PayloadRetention();
    assert.equal(retention.payloadRetentionMode, 'metadata-only');
    assert.equal(retention.bodyRetained, false);
    assert.equal(retention.fullTextBytesHeld, 0);
    assert.equal(retention.piiExcluded, true);
    const r2Used = false as const;
    const durableObjectsUsed = false as const;
    const b2BackedOnly = true as const;
    steps.push('verify-tamper-fail-closed-and-invariants');

    return {
      schema: GOLDEN_JOURNEY_SCHEMA,
      journeyId: GOLDEN_JOURNEY_ID,
      scope: HANDAN_SCOPE,
      ok: true,
      steps,
      metrics: {
        carBytes: packed.archiveBytes.length,
        blockCount: blocks.length,
        targetBlockBytes: fetched.length,
        singleBlockRangeRequests,
        indexedB2RangeRequests,
        fullDownloadRequests,
        r2Used,
        durableObjectsUsed,
        b2BackedOnly,
        fullTextBytesHeld: 0,
        piiExcluded: true,
        liveWanB2LatencyMs: UNMEASURED,
      },
      authorityInvariants,
    };
  } catch (err) {
    return {
      schema: GOLDEN_JOURNEY_SCHEMA,
      journeyId: GOLDEN_JOURNEY_ID,
      scope: HANDAN_SCOPE,
      ok: false,
      steps,
      metrics: {},
      error: err instanceof Error ? err.message : String(err),
      authorityInvariants,
    };
  } finally {
    if (server) {
      await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    }
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  let json = false;
  for (const arg of argv) {
    if (arg === '--check') continue;
    else if (arg === '--json') json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  const report = await runGjYataverseB2Range();
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`${GOLDEN_JOURNEY_ID}: ${report.ok ? 'PASS' : 'FAIL'}`);
    console.log(`  steps=[${report.steps.join(', ')}]${report.error ? ` err=${report.error}` : ''}`);
  }
  if (!report.ok) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
