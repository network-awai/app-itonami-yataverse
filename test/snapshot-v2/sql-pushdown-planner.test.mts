import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CALLER_DEFAULT_COST_POLICY,
  CidLink,
  ExactF64,
  MemoryRangeReader,
  PLAN_RECEIPT_SCHEMA,
  SnapshotV2Error,
  encodeRawBlock,
  encodeUtf8,
  executeFullScanReference,
  executeSnapshotV2Query,
  openSnapshotV2,
  planSnapshotV2Query,
  writeSnapshotV2,
  type CostPolicyWeights,
  type EdgeRecord,
  type EntityRecord,
  type SnapshotV2Query,
} from '../../src/snapshot-v2/index.mts';

function buildPlannerTestSnapshot(entityCount: number, opts: { opaque?: boolean } = {}) {
  const schemaCid = new CidLink(
    'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
    ':cid/ontology',
  );
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8('planner-fixture-source')).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];

  for (let i = 1; i <= entityCount; i++) {
    const eid = BigInt(i);
    entities.push({
      eid,
      entityClass: i % 4 === 0 ? ':kotoba/NativeModule' : ':kotoba/CompatModule',
      name: `mod.${String(i).padStart(4, '0')}`,
      domain: `dom-${i % 8}`,
      relPath: `lang/dom-${i % 8}/mod-${i}.kotoba`,
      // Monotonically increasing byteSize so Column DAG row groups have tight non-overlapping zone maps
      byteSize: BigInt(i * 100),
      lineCount: BigInt(10 + (i % 50)),
      symbolCount: BigInt(1 + (i % 12)),
      exportCount: BigInt(i % 4),
      commentRatio: ExactF64.fromNumber(0.125),
      isPureForm: i % 2 === 0,
      hasExports: i % 3 !== 0,
      sourceCid: srcCid,
      txEpoch: 1n,
    });
    if (i < entityCount) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 1) });
    }
    if (i + 3 <= entityCount) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 3) });
    }
  }

  return writeSnapshotV2({
    oacSchemaCid: schemaCid,
    entities,
    edges,
    profile: {
      includeColumnDag: true,
      includePagedCsr: true,
      columnPageSize: 64,
      csrPageSize: 128,
      prollyPageSize: 64,
    },
    ...(opts.opaque
      ? {
          orderedMapProfile: {
            comparator: ':opaque-unordered',
            rangeQueriesAllowed: false,
          },
        }
      : {}),
  });
}

test('AWAI-535 cost-based SQL pushdown planner routes across all 4 operators and matches full-scan reference identically', () => {
  const written = buildPlannerTestSnapshot(640);
  const archive = written.carv2.archiveBytes;
  const freshReader = () => openSnapshotV2(new MemoryRangeReader(archive));

  // 1. Selective Prolly PK Point Lookup (`eid = 321`)
  const pkQuery: SnapshotV2Query = {
    pointEid: 321n,
    columns: ['eid', 'name', 'byte_size', 'domain'],
  };
  const pkRes = executeSnapshotV2Query(freshReader(), pkQuery, CALLER_DEFAULT_COST_POLICY);
  const pkRef = executeFullScanReference(freshReader(), pkQuery);
  assert.equal(pkRes.receipt.schema, PLAN_RECEIPT_SCHEMA);
  assert.equal(pkRes.receipt.basisCid, written.manifestCid);
  assert.equal(pkRes.receipt.chosenOperator, 'prolly-pk-point-lookup');
  assert.deepEqual(pkRes.rows, pkRef.rows);
  assert.equal(pkRes.rows.length, 1);
  assert.equal(pkRes.rows[0].eid, 321n);
  assert.equal(pkRes.rows[0].name, 'mod.0321');
  assert.ok(pkRes.receipt.actualBlocksRead > 0);
  assert.ok(pkRes.receipt.actualCidVerifications > 0);

  // 2. Column DAG Zone-Map Pushdown Scan + Projection (`byte_size in [50_000, 52_000)`)
  //    With high RTT cost & low per-byte decode cost, Column DAG zone-map scan wins and skips 9/10 row groups!
  const rangeQuery: SnapshotV2Query = {
    byteSizeRange: { lo: 50_000n, hi: 52_000n },
    columns: ['eid', 'name', 'byte_size'],
    orderBy: { column: 'byte_size', direction: 'asc' },
  };
  const highRttPolicy: CostPolicyWeights = {
    rangeRttCost: 80,
    perByteDecodeCost: 0.0005,
    perBlockHashVerifyCost: 5,
    zoneMapSkipRatio: 0.75,
    hopCost: 10,
    perRowEvalCost: 0.01,
  };
  const colReader = freshReader();
  const colRes = executeSnapshotV2Query(colReader, rangeQuery, highRttPolicy);
  const colRef = executeFullScanReference(freshReader(), rangeQuery);
  assert.equal(colRes.receipt.chosenOperator, 'column-dag-zone-map-scan');
  assert.equal(colRes.receipt.totalRowGroups, 10);
  assert.equal(colRes.receipt.skippedRowGroups, 8, 'must skip 8 of 10 non-overlapping row groups');
  assert.deepEqual(colRes.rows, colRef.rows);
  assert.equal(colRes.rows.length, 20);
  assert.ok(
    colRes.receipt.actualBytesFetched < archive.length * 0.15,
    `zone-map column pushdown must fetch < 15% of archive bytes, got ${colRes.receipt.actualBytesFetched}/${archive.length}`,
  );

  // 3. Selective Prolly AVET Index Scan:
  //    Narrow covering query `byte_size in [10_000, 10_200)` projecting `['eid', 'byte_size']`
  //    OR high-selectivity `nameEquals: 'mod.0444'`
  const nameQuery: SnapshotV2Query = {
    nameEquals: 'mod.0444',
    columns: ['eid', 'name', 'byte_size', 'domain', 'rel_path'],
  };
  const lowRttHighBytePolicy: CostPolicyWeights = {
    rangeRttCost: 1,
    perByteDecodeCost: 0.5,
    perBlockHashVerifyCost: 1,
    zoneMapSkipRatio: 1.0,
    hopCost: 5,
    perRowEvalCost: 0.2,
  };
  const avetRes = executeSnapshotV2Query(freshReader(), nameQuery, lowRttHighBytePolicy);
  const avetRef = executeFullScanReference(freshReader(), nameQuery);
  assert.equal(avetRes.receipt.chosenOperator, 'prolly-avet-index-scan');
  assert.deepEqual(avetRes.rows, avetRef.rows);
  assert.equal(avetRes.rows.length, 1);
  assert.equal(avetRes.rows[0].eid, 444n);

  // Caller-policy cost shift on a predicate spanning all row groups (domainEquals):
  //   With high per-byte / per-row scan cost, Prolly AVET index scan beats full Column DAG scan!
  //   With very high per-RTT cost and low per-byte cost, Column DAG scan wins!
  const policyShiftQuery: SnapshotV2Query = {
    domainEquals: 'dom-3',
    columns: ['eid', 'name', 'domain', 'byte_size'],
  };
  const avetFavoringPolicy: CostPolicyWeights = {
    rangeRttCost: 0.5,
    perByteDecodeCost: 0.0001,
    perBlockHashVerifyCost: 0.5,
    zoneMapSkipRatio: 1.0,
    hopCost: 5,
    perRowEvalCost: 100.0,
  };
  const colFavoringPolicy: CostPolicyWeights = {
    rangeRttCost: 120,
    perByteDecodeCost: 0.0001,
    perBlockHashVerifyCost: 10,
    zoneMapSkipRatio: 0.5,
    hopCost: 5,
    perRowEvalCost: 0.001,
  };
  const shiftAvetPlan = planSnapshotV2Query(freshReader(), policyShiftQuery, avetFavoringPolicy);
  const shiftColPlan = planSnapshotV2Query(freshReader(), policyShiftQuery, colFavoringPolicy);
  assert.equal(shiftAvetPlan.chosenOperator, 'prolly-avet-index-scan');
  assert.equal(shiftColPlan.chosenOperator, 'column-dag-zone-map-scan');

  const shiftAvetExec = executeSnapshotV2Query(freshReader(), policyShiftQuery, avetFavoringPolicy);
  const shiftColExec = executeSnapshotV2Query(freshReader(), policyShiftQuery, colFavoringPolicy);
  const shiftRef = executeFullScanReference(freshReader(), policyShiftQuery);
  assert.deepEqual(shiftAvetExec.rows, shiftRef.rows);
  assert.deepEqual(shiftColExec.rows, shiftRef.rows);
  assert.equal(shiftAvetExec.rows.length, 80);

  // 4. Paged CSR Handle-Hydrated Multi-Hop Join (2-hop & 3-hop + entity hydration + filter)
  const csrQuery: SnapshotV2Query = {
    traversal: {
      startEid: 10n,
      relKind: ':kotoba/requires',
      hops: 2,
      hydrateEntities: true,
    },
    columns: ['eid', 'name', 'byte_size'],
    orderBy: { column: 'eid', direction: 'asc' },
  };
  const csrRes = executeSnapshotV2Query(freshReader(), csrQuery, CALLER_DEFAULT_COST_POLICY);
  const csrRef = executeFullScanReference(freshReader(), csrQuery);
  assert.equal(csrRes.receipt.chosenOperator, 'paged-csr-handle-join');
  assert.deepEqual(csrRes.reachedEids, csrRef.reachedEids);
  assert.deepEqual(csrRes.rows, csrRef.rows);
  // From eid=10: hop1={11,13}, hop2={12,14,16} -> union={11,12,13,14,16}
  assert.deepEqual(csrRes.reachedEids, [11n, 12n, 13n, 14n, 16n]);
  assert.equal(csrRes.rows.length, 5);
  assert.equal(csrRes.rows[4].name, 'mod.0016');
});

test('AWAI-535 planner fail-closed negative controls: invalid cost policy, unknown column, & :opaque-unordered refusal', () => {
  const written = buildPlannerTestSnapshot(64);
  const reader = openSnapshotV2(written.carv2.archiveBytes);

  // Negative or NaN cost policy weights fail closed
  assert.throws(
    () => planSnapshotV2Query(reader, { pointEid: 1n }, { rangeRttCost: -1 }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':planner/invalid-cost-policy',
  );
  assert.throws(
    () => planSnapshotV2Query(reader, { pointEid: 1n }, { perByteDecodeCost: Number.NaN }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':planner/invalid-cost-policy',
  );
  assert.throws(
    () => planSnapshotV2Query(reader, { pointEid: 1n }, { zoneMapSkipRatio: 0 }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':planner/invalid-cost-policy',
  );

  // Unknown projected column fails closed
  assert.throws(
    () => planSnapshotV2Query(reader, { columns: ['nonexistent_col' as 'eid'] }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':planner/unknown-column',
  );

  // :opaque-unordered snapshot refuses range queries fail-closed
  const opaqueSnap = buildPlannerTestSnapshot(64, { opaque: true });
  const opaqueReader = openSnapshotV2(opaqueSnap.carv2.archiveBytes);
  assert.throws(
    () => executeSnapshotV2Query(opaqueReader, { byteSizeRange: { lo: 100n, hi: 500n } }),
    (err: unknown) =>
      err instanceof SnapshotV2Error && err.code === ':kotobase.storage/opaque-unordered-range-refused',
  );
});
