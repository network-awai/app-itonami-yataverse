import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PERF_BOUNDS,
  PERF_CONTRACT_ID,
  UNMEASURED,
  evaluatePerfContract,
  measureYataverseSqlScale,
  runPerfYataverseSql,
} from '../scripts/perf-yataverse-sql.mts';

test('perf-awai-network-yataverse-sql passes N=20 and 10N=200 deterministic count bounds', async () => {
  const report = await runPerfYataverseSql();
  assert.equal(report.contractId, PERF_CONTRACT_ID);
  assert.equal(report.ok, true, JSON.stringify(report.evaluation.violations));
  assert.equal(report.evaluation.violations.length, 0);

  // N=20 bounds
  assert.equal(report.scaleN.objectCount, PERF_BOUNDS.N.objectCount);
  assert.ok(report.scaleN.sqlQueries <= PERF_BOUNDS.N.maxSqlQueries);
  assert.ok(report.scaleN.b2RangeRequests <= PERF_BOUNDS.N.maxB2RangeRequests);
  assert.ok(report.scaleN.carv2BlockReads <= PERF_BOUNDS.N.maxCarv2BlockReads);
  assert.ok(report.scaleN.carv2ReadCalls <= PERF_BOUNDS.N.maxCarv2BlockReads);
  assert.equal(report.scaleN.fullBucketScans, 0);
  assert.equal(report.scaleN.r2Used, false);
  assert.equal(report.scaleN.durableObjectsUsed, false);
  assert.equal(report.scaleN.b2BackedOnly, true);
  assert.equal(report.scaleN.fullTextBytesHeld, 0);
  assert.equal(report.scaleN.wallClockMs, UNMEASURED);
  assert.equal(report.scaleN.liveWanB2LatencyMs, UNMEASURED);

  // 10N=200 bounds
  assert.equal(report.scale10N.objectCount, PERF_BOUNDS.tenN.objectCount);
  assert.ok(report.scale10N.sqlQueries <= PERF_BOUNDS.tenN.maxSqlQueries);
  assert.ok(report.scale10N.b2RangeRequests <= PERF_BOUNDS.tenN.maxB2RangeRequests);
  assert.equal(report.scale10N.fullBucketScans, 0);
  assert.equal(report.scale10N.r2Used, false);
  assert.equal(report.scale10N.durableObjectsUsed, false);
  assert.equal(report.scale10N.b2BackedOnly, true);
  assert.equal(report.scale10N.fullTextBytesHeld, 0);
  assert.ok(report.scale10N.groupsPrunedTotal >= 1);
  assert.equal(report.scale10N.wallClockMs, UNMEASURED);
  assert.equal(report.scale10N.liveWanB2LatencyMs, UNMEASURED);

  // Authority invariants
  assert.deepEqual(report.authorityInvariants, {
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
  });
});

test('perf-awai-network-yataverse-sql catches synthetic N+1 regression deterministically', async () => {
  const baseline = await runPerfYataverseSql();
  const nPlusOne = await measureYataverseSqlScale(PERF_BOUNDS.N.objectCount, 'synthetic-n-plus-one');
  assert.equal(nPlusOne.sqlQueries, PERF_BOUNDS.N.objectCount + 1);
  const evaluation = evaluatePerfContract(nPlusOne, baseline.scale10N);
  assert.equal(evaluation.ok, false);
  assert.ok(evaluation.violations.some((v) => v.scale === 'N' && v.metric === 'sqlQueries'));
});

test('evaluatePerfContract fails closed on R2, DO, full bucket scan, over-limit counts, and coerced unmeasured', async () => {
  const baseline = await runPerfYataverseSql();

  const cases = [
    {
      name: 'r2Used=true',
      n: { ...baseline.scaleN, r2Used: true },
      tenN: baseline.scale10N,
      expectMetric: 'r2Used',
    },
    {
      name: 'durableObjectsUsed=true',
      n: { ...baseline.scaleN, durableObjectsUsed: true },
      tenN: baseline.scale10N,
      expectMetric: 'durableObjectsUsed',
    },
    {
      name: 'fullBucketScans=1',
      n: baseline.scaleN,
      tenN: { ...baseline.scale10N, fullBucketScans: 1 },
      expectMetric: 'fullBucketScans',
    },
    {
      name: '10N b2RangeRequests=7',
      n: baseline.scaleN,
      tenN: { ...baseline.scale10N, b2RangeRequests: 7 },
      expectMetric: 'b2RangeRequests',
    },
    {
      name: 'N carv2BlockReads=26',
      n: { ...baseline.scaleN, carv2BlockReads: 26 },
      tenN: baseline.scale10N,
      expectMetric: 'carv2BlockReads',
    },
    {
      name: 'coerced wallClockMs=0',
      n: { ...baseline.scaleN, wallClockMs: 0 as unknown as typeof UNMEASURED },
      tenN: baseline.scale10N,
      expectMetric: 'wallClockMs',
    },
  ];

  for (const tc of cases) {
    const res = evaluatePerfContract(tc.n, tc.tenN);
    assert.equal(res.ok, false, tc.name);
    assert.ok(res.violations.some((v) => v.metric === tc.expectMetric), `${tc.name} missing ${tc.expectMetric}`);
  }
});
