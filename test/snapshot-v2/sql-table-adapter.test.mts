import assert from 'node:assert/strict';
import test from 'node:test';
import { executeSql, explainSql } from '../../src/ontology-sql.mts';
import {
  BasisCidSecondaryIndexCache,
  CidLink,
  ExactF64,
  createHttpRangeReader,
  createR2RangeReader,
  encodeRawBlock,
  encodeUtf8,
  openSnapshotV2SqlTables,
  projectOacToSnapshotV2,
  writeSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
  type R2BucketLike,
} from '../../src/snapshot-v2/index.mts';

function buildScaleArchive(entityCount: number, byteSizeOffset = 0n) {
  const schemaCid = new CidLink(
    'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
    ':cid/ontology',
  );
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8('sql-adapter-source')).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  for (let i = 1; i <= entityCount; i++) {
    const eid = BigInt(i);
    entities.push({
      eid,
      entityClass: i % 5 === 0 ? ':kotoba/NativeModule' : ':kotoba/CompatModule',
      name: `mod.${String(i).padStart(4, '0')}`,
      domain: `dom-${i % 4}`,
      relPath: `lang/dom-${i % 4}/mod-${i}.kotoba`,
      byteSize: BigInt(i * 100) + byteSizeOffset,
      lineCount: BigInt(10 + (i % 40)),
      symbolCount: BigInt(1 + (i % 10)),
      exportCount: BigInt(i % 3),
      commentRatio: ExactF64.fromNumber(0.25),
      isPureForm: i % 2 === 0,
      hasExports: true,
      sourceCid: srcCid,
      txEpoch: 1n,
    });
    if (i < entityCount) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 1) });
    }
    if (i + 2 <= entityCount) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 2) });
    }
  }
  return writeSnapshotV2({
    oacSchemaCid: schemaCid,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true, columnPageSize: 64, csrPageSize: 128 },
  });
}

test('SQL adapter: HTTP Range & Cloudflare R2 async range readers + Column DAG zone-map pushdown + exact bytes read', async () => {
  const written = buildScaleArchive(640);
  const archive = written.carv2.archiveBytes;

  // 1. Mock HTTP Range server verifying exact `Range: bytes=start-end` headers
  const rangeHeaders: string[] = [];
  const httpReader = createHttpRangeReader({
    url: 'https://yataverse.example/snapshots/v2.car',
    size: archive.length,
    fetchFn: async (_url, init) => {
      const hdr = init?.headers?.Range ?? '';
      rangeHeaders.push(hdr);
      const m = /^bytes=(\d+)-(\d+)$/.exec(hdr);
      assert.ok(m, `invalid Range header: ${hdr}`);
      const start = Number(m[1]);
      const end = Number(m[2]);
      const slice = archive.slice(start, end + 1);
      return {
        ok: true,
        status: 206,
        async arrayBuffer() {
          return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
        },
      };
    },
  });

  // Open ONLY matching byte_size [50_000, 51_000) and ONLY projected columns [eid, name, byte_size]!
  const sqlSnap = await openSnapshotV2SqlTables(httpReader, {
    byteSizeRange: { lo: 50_000n, hi: 51_000n },
    columns: ['eid', 'name', 'byte_size'],
    includeCsrLinkTables: false,
  });

  const stats = sqlSnap.readStats();
  assert.equal(sqlSnap.basisCid, written.manifestCid);
  assert.ok(rangeHeaders.length > 0 && rangeHeaders.every((h) => h.startsWith('bytes=')));
  assert.equal(stats.groupsTotal, 10); // 640 / 64 = 10 row groups
  assert.equal(stats.groupsPruned, 9, 'zone maps must prune 9 of 10 non-overlapping row groups');
  assert.ok(
    stats.carBytesRead < stats.archiveBytesTotal * 0.25,
    `expected < 25% of archive fetched via HTTP Range, got ${stats.carBytesRead}/${stats.archiveBytesTotal}`,
  );

  // Execute live SQL via src/ontology-sql.mts against the projected snapshot/v2 SqlTables!
  const res = executeSql(
    sqlSnap,
    'SELECT eid, name, byte_size FROM entities WHERE byte_size >= 50200 ORDER BY eid ASC',
    { basisCid: written.manifestCid },
  );
  assert.equal(res.basisCid, written.manifestCid);
  assert.equal(res.rowCount, 8); // eids 502..509
  assert.equal(res.rows[0].name, 'mod.0502');
  assert.equal(res.rows[7].name, 'mod.0509');

  // 2. Cloudflare R2 bucket.get(key, { range: { offset, length } }) adapter + Paged CSR link tables & SQL JOIN!
  let r2GetCalls = 0;
  const mockR2Bucket: R2BucketLike = {
    async get(_key, opts) {
      r2GetCalls += 1;
      const off = opts?.range?.offset ?? 0;
      const len = opts?.range?.length ?? archive.length;
      const slice = archive.slice(off, off + len);
      return {
        async arrayBuffer() {
          return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
        },
      };
    },
  };
  const r2Reader = createR2RangeReader({
    bucket: mockR2Bucket,
    key: `snapshots/${written.manifestCid}.car`,
    size: archive.length,
  });

  const r2Snap = await openSnapshotV2SqlTables(r2Reader, {
    eidRange: { lo: 1n, hi: 25n },
    includeCsrLinkTables: true,
  });
  assert.ok(r2GetCalls > 0);
  assert.ok(r2Snap.tables.has('compatmodule'));
  assert.ok(r2Snap.tables.has('nativemodule'));
  assert.ok(r2Snap.tables.has('edges'));
  assert.ok(r2Snap.tables.has('requires'));

  // Execute a real SQL JOIN between entities and CSR-backed `requires` link table + EXPLAIN!
  const joinRes = executeSql(
    r2Snap,
    `SELECT e.name AS src_name, r.dst_eid
     FROM CompatModule e
     INNER JOIN requires r ON e.eid = r.src_eid
     WHERE e.eid = 1
     ORDER BY r.dst_eid ASC`,
    { basisCid: written.manifestCid },
  );
  assert.equal(joinRes.rowCount, 2);
  assert.equal(joinRes.rows[0].src_name, 'mod.0001');
  assert.equal(Number(joinRes.rows[0].dst_eid), 2);
  assert.equal(Number(joinRes.rows[1].dst_eid), 3);

  const plan = explainSql(r2Snap, 'SELECT name, byte_size FROM NativeModule WHERE byte_size > 1000');
  assert.equal(plan.basisCid, written.manifestCid);
  assert.equal(plan.readOnly, true);

  // Async Paged CSR 2-hop traversal directly over R2 range reader
  const hops = await r2Snap.traverse2Hop(10n, ':kotoba/requires');
  assert.deepEqual(hops, [11n, 12n, 13n, 14n]);
});

test('SQL adapter: basisCid-keyed LRU secondary index cache isolates commits/branches & prevents stale reads', async () => {
  const snapA = buildScaleArchive(64, 0n);
  const snapB = buildScaleArchive(64, 1_000_000n); // different commit -> different manifestCid (basisCid)!
  assert.notEqual(snapA.manifestCid, snapB.manifestCid);

  const sharedCache = new BasisCidSecondaryIndexCache(2); // small capacity = 2 to verify LRU eviction!
  const handleA = await openSnapshotV2SqlTables(snapA.carv2.archiveBytes, { indexCache: sharedCache });
  const handleB = await openSnapshotV2SqlTables(snapB.carv2.archiveBytes, { indexCache: sharedCache });

  const tableA = handleA.tables.get('entities')!;
  const tableB = handleB.tables.get('entities')!;

  // First probe on commit A -> miss + build
  const hitsA1 = sharedCache.probeHash(handleA.basisCid, tableA, 'domain', 'dom-1');
  assert.equal(hitsA1.length, 16);
  assert.equal(sharedCache.stats().misses, 1);
  assert.equal(sharedCache.stats().hits, 0);

  // Second probe on commit A -> cache hit!
  const hitsA2 = sharedCache.probeHash(handleA.basisCid, tableA, 'domain', 'dom-1');
  assert.equal(hitsA2.length, 16);
  assert.equal(sharedCache.stats().hits, 1);

  // Range probe on commit A vs commit B (different basisCid -> strictly isolated, zero stale results!)
  const rangeA = sharedCache.probeRange(handleA.basisCid, tableA, 'byte_size', 500n, 1000n);
  assert.equal(rangeA.length, 5); // byteSize 500..900
  const rangeBEmpty = sharedCache.probeRange(handleB.basisCid, tableB, 'byte_size', 500n, 1000n);
  assert.equal(rangeBEmpty.length, 0, 'commit B has shifted byte_size and MUST NOT reuse commit A index');
  const rangeB = sharedCache.probeRange(handleB.basisCid, tableB, 'byte_size', 1_000_500n, 1_001_000n);
  assert.equal(rangeB.length, 5);

  // Verify bounded LRU eviction triggered (maxEntries = 2, 3 distinct keys built -> 1 eviction)
  const st = sharedCache.stats();
  assert.equal(st.entries, 2);
  assert.ok(st.evictions >= 1, `expected >= 1 LRU eviction, got ${st.evictions}`);
});

test('OaC optimization metadata projection: :index-roles, :key-visibility, :storage-tier, :temporal-mode, Decimal128, Vector', () => {
  const oacWithOptMeta = `
  (ontology yataverse.opt.meta
    (:version 2)
    (:schema-version "kotoba/oac/v1")
    (:iri-base "https://kotoba-lang.org/ns/opt#")
    (:storage-tier :warm-carv2)
    (:temporal-mode :bitemporal)

    (class :opt/LedgerEntry
      (:extends [])
      (:implements [])
      (:identity-kind :kotoba/I64)
      (:required [:opt/account-hash :opt/amount :opt/embedding])
      (:optional [])
      (:storage-tier :hot-ssd)
      (:temporal-mode :bitemporal)
      (:meaning "Encrypted ledger entry with optimization metadata"))

    (property :opt/account-hash
      (:domain :opt/LedgerEntry)
      (:range :kotoba/String)
      (:cardinality :one)
      (:index-roles #{:eavt :avet :column})
      (:key-visibility :opaque-unordered)
      (:storage-tier :hot-ssd)
      (:temporal-mode :bitemporal)
      (:meaning "Blinded account identifier"))

    (property :opt/amount
      (:domain :opt/LedgerEntry)
      (:range :kotoba/Decimal128)
      (:precision 24)
      (:scale 6)
      (:cardinality :one)
      (:index-roles [:eavt :column])
      (:key-visibility :plaintext-ordered)
      (:meaning "Exact scaled ledger amount"))

    (property :opt/embedding
      (:domain :opt/LedgerEntry)
      (:range :kotoba/Vector)
      (:dimension 8)
      (:metric "DOT_PRODUCT")
      (:cardinality :zero-or-one)
      (:index-roles [:column])
      (:storage-tier :cold-r2)
      (:meaning "8-dim float32 embedding"))

    (relation :opt/settles
      (:domain :opt/LedgerEntry)
      (:range :opt/LedgerEntry)
      (:cardinality :many-to-many)
      (:direction :directed)
      (:index-roles #{:vaet :csr})
      (:roles {:source :opt/LedgerEntry :target :opt/LedgerEntry})
      (:meaning "Settlement graph edge"))
  )
  `;

  const projected = projectOacToSnapshotV2(oacWithOptMeta);
  assert.equal(projected.optimizationPlan.defaultStorageTier, ':warm-carv2');
  assert.equal(projected.optimizationPlan.defaultTemporalMode, ':bitemporal');
  assert.equal(projected.optimizationPlan.recommendedComparator, ':opaque-unordered');
  assert.deepEqual(projected.optimizationPlan.opaqueKeyAttrs, [':opt/account-hash']);
  assert.deepEqual(projected.optimizationPlan.columnDagAttrs, [':opt/account-hash', ':opt/amount', ':opt/embedding']);
  assert.deepEqual(projected.optimizationPlan.csrRelationAttrs, [':opt/settles']);
  assert.equal(projected.optimizationPlan.storageTierByConstruct[':opt/embedding'], ':cold-r2');
  assert.equal(projected.optimizationPlan.temporalModeByConstruct[':opt/LedgerEntry'], ':bitemporal');

  // `:index-roles #{:avet}` automatically populates selective AVET policy
  assert.ok(projected.indexPolicy.avetAttrs.includes(':opt/account-hash'));
  assert.ok(projected.indexPolicy.vaetAttrs.includes(':opt/settles'));

  // Decimal128 & Vector projected with exact precision/scale/dimension & opaque zone-map disabled
  const accountCol = projected.columnSchema.find((c) => c.oacAttribute === ':opt/account-hash')!;
  assert.equal(accountCol.keyVisibility, ':opaque-unordered');
  assert.equal(accountCol.zoneMapEnabled, false);

  const amountCol = projected.columnSchema.find((c) => c.oacAttribute === ':opt/amount')!;
  assert.deepEqual(amountCol.arrowType, { kind: 'decimal128', precision: 24, scale: 6 });
  assert.equal(amountCol.zoneMapEnabled, true);

  const vecCol = projected.columnSchema.find((c) => c.oacAttribute === ':opt/embedding')!;
  assert.deepEqual(vecCol.arrowType, { kind: 'fixed_size_list_float32', dimension: 8 });
  assert.equal(vecCol.storageTier, ':cold-r2');
});
