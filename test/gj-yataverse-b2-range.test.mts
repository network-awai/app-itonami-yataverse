import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GOLDEN_JOURNEY_ID,
  UNMEASURED,
  buildDeterministicCarV2Epoch,
  runGjYataverseB2Range,
} from '../scripts/gj-yataverse-b2-range.mts';
import { verifyBlock as verifyBlockCid } from '../src/cid.mts';
import { CarV2Reader, SnapshotV2Error, verifyBlock } from '../src/snapshot-v2/index.mts';
import { resolveB2PayloadRetention } from '../worker/src/b2-payload.mts';

test('gj-awai-net-02-yataverse-b2-range succeeds over loopback HTTP Range with strict invariants', async () => {
  const report = await runGjYataverseB2Range();
  assert.equal(report.journeyId, GOLDEN_JOURNEY_ID);
  assert.equal(report.ok, true, report.error);
  assert.deepEqual(report.steps, [
    'build-deterministic-carv2-epoch',
    'verify-header-and-root-cid',
    'loopback-http-single-block-range-read',
    'verify-tamper-fail-closed-and-invariants',
  ]);
  assert.equal(report.metrics.singleBlockRangeRequests, 1);
  assert.equal(report.metrics.fullDownloadRequests, 0);
  assert.equal(report.metrics.r2Used, false);
  assert.equal(report.metrics.durableObjectsUsed, false);
  assert.equal(report.metrics.b2BackedOnly, true);
  assert.equal(report.metrics.fullTextBytesHeld, 0);
  assert.equal(report.metrics.piiExcluded, true);
  assert.equal(report.metrics.liveWanB2LatencyMs, UNMEASURED);
  assert.deepEqual(report.authorityInvariants, {
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
  });
});

test('deterministic CARv2 epoch rejects bit flips and preserves metadata-only retention default', () => {
  const a = buildDeterministicCarV2Epoch();
  const b = buildDeterministicCarV2Epoch();
  assert.deepEqual(a.packed.archiveBytes, b.packed.archiveBytes);
  assert.equal(a.packCid, b.packCid);

  const entry = a.packed.entries[a.targetBlockIndex];
  const tamperedPayload = new Uint8Array(a.targetBlock.bytes);
  tamperedPayload[0] ^= 0x01;
  assert.equal(verifyBlockCid(entry.cid, tamperedPayload), false);
  assert.throws(
    () => verifyBlock(entry.cid, tamperedPayload),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':block/cid-mismatch',
  );

  const tamperedArchive = new Uint8Array(a.packed.archiveBytes);
  tamperedArchive[entry.blockOffset] ^= 0x01;
  assert.throws(
    () => new CarV2Reader(tamperedArchive).getBlock(entry.cid, { verify: true }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':block/cid-mismatch',
  );

  const retention = resolveB2PayloadRetention();
  assert.equal(retention.payloadRetentionMode, 'metadata-only');
  assert.equal(retention.bodyRetained, false);
  assert.equal(retention.fullTextBytesHeld, 0);
  assert.equal(retention.piiExcluded, true);
});
