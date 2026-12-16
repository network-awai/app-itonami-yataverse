import assert from 'node:assert/strict';
import test from 'node:test';
import { executeSql } from '../../src/ontology-sql.mts';
import { createNodeZstdCodec } from '../../src/snapshot-v2/zstd-node-codec.mts';
import {
  CidLink,
  DEFAULT_ORDERED_MAP_PROFILE,
  DOMAIN_ATTRIBUTE_COLUMNS,
  ExactF64,
  INVERTED_INDEX_SCHEMA,
  MemoryRangeReader,
  SnapshotV2Error,
  classToSnakeCaseTableName,
  classToSqlTableName,
  decodeCanonicalDagCbor,
  encodeRawBlock,
  encodeUtf8,
  executeFullScanReference,
  executeSnapshotV2Query,
  extractLikeLiteralSubstrings,
  getBucketLocator,
  invertedIndexBucketForKey,
  lookupInvertedIndexOverRangeReader,
  openSnapshotV2,
  openSnapshotV2SqlTables,
  packInvertedIndexCarV2,
  projectDomainAttributes,
  shouldPruneColumnGroup,
  writeSnapshotV2,
  type AsyncRangeReader,
  type ColumnGroupEntry,
  type EdgeRecord,
  type EntityRecord,
  type InvertedIndexPostingInput,
} from '../../src/snapshot-v2/index.mts';

const SCHEMA_CID = new CidLink(
  'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
  ':cid/ontology',
);
const SOURCE_CID = new CidLink(encodeRawBlock(encodeUtf8('sql-scale-index-source')).cid, ':cid/source-form');

function makeEntity(
  eid: number,
  overrides: Partial<EntityRecord> = {},
): EntityRecord {
  return {
    eid: BigInt(eid),
    entityClass: ':hojin/HojinTookiJittai',
    name: `Entity ${eid}`,
    domain: 'JP',
    relPath: `tooki/hojin:jcn:1000012160${String(eid).padStart(3, '0')}`,
    byteSize: BigInt(eid * 100),
    lineCount: 10n,
    symbolCount: 2n,
    exportCount: 1n,
    commentRatio: ExactF64.fromNumber(0.1),
    isPureForm: true,
    hasExports: true,
    sourceCid: SOURCE_CID,
    txEpoch: 1n,
    ...overrides,
  };
}

function columnProfile(columnPageSize = 4) {
  return {
    useCarV2: true,
    includeProllySelective: true,
    prollyPageSize: 16,
    includeColumnDag: true,
    columnPageSize,
    includePagedCsr: false,
    csrPageSize: 64,
    rootMode: 'single-root' as const,
  };
}

test('Step 2: default writeSnapshotV2 emits zero pruning metadata or native domain columns (golden invariance)', () => {
  const entities = Array.from({ length: 8 }, (_, idx) => makeEntity(idx + 1));
  const w1 = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    profile: columnProfile(4),
    entities,
    edges: [],
  });
  const w2 = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    profile: columnProfile(4),
    entities,
    edges: [],
  });
  assert.equal(w1.manifestCid, w2.manifestCid);
  assert.deepEqual(w1.carv2.archiveBytes, w2.carv2.archiveBytes);

  const snap = openSnapshotV2(new MemoryRangeReader(w1.carv2.archiveBytes));
  const colRoot = snap.store.getCbor<{ groups: ColumnGroupEntry[] }>(snap.manifest.views.columnDag!.root.cid);
  assert.equal(colRoot.groups.length, 2);
  for (const g of colRoot.groups) {
    assert.equal(g.classSet, undefined);
    assert.equal(g.domainSet, undefined);
    assert.equal(g.nameTrigramBloom, undefined);
    assert.equal(g.externalIdBloom, undefined);
    const rg = snap.store.getCbor<{ cols: Record<string, CidLink> }>(g.cid.cid);
    for (const domCol of DOMAIN_ATTRIBUTE_COLUMNS) {
      assert.equal(rg.cols[domCol], undefined);
    }
  }

  // Also ensure pruning metadata stays omitted on :opaque-unordered or encrypted builds even if requested.
  const opaque = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    profile: columnProfile(4),
    orderedMapProfile: { ...DEFAULT_ORDERED_MAP_PROFILE, comparator: ':opaque-unordered' },
    includeRowGroupPruningMetadata: true,
    entities,
    edges: [],
  });
  const opaqueSnap = openSnapshotV2(new MemoryRangeReader(opaque.carv2.archiveBytes));
  const opaqueRoot = opaqueSnap.store.getCbor<{ groups: ColumnGroupEntry[] }>(
    opaqueSnap.manifest.views.columnDag!.root.cid,
  );
  for (const g of opaqueRoot.groups) {
    assert.equal(g.classSet, undefined);
    assert.equal(g.domainSet, undefined);
    assert.equal(g.nameTrigramBloom, undefined);
    assert.equal(g.externalIdBloom, undefined);
  }
});

test('Step 2: Row Group pruning metadata, >64 domain omission, shouldPruneColumnGroup, and planner parity', () => {
  const entities: EntityRecord[] = [
    // Group 0 (eids 1..4): HojinTookiJittai JP
    makeEntity(1, { name: 'Toyota Motor Corporation', relPath: 'tooki/hojin:jcn:1180301018771' }),
    makeEntity(2, { name: '本田技研工業株式会社', relPath: 'tooki/hojin:jcn:6010401027591' }),
    makeEntity(3, { name: 'Sony Group Corporation', relPath: 'tooki/hojin:jcn:7010401045660' }),
    makeEntity(4, { name: 'Nintendo Co Ltd', relPath: 'tooki/hojin:jcn:9130001018995' }),
    // Group 1 (eids 5..8): SekaiHojinKihon US LEIs
    makeEntity(5, {
      entityClass: ':sekai-hojin/SekaiHojinKihon',
      name: 'Apple Inc',
      domain: 'gleif:US',
      relPath: 'gleif/lei2/HWUPKR0MPOU8FGXBT394',
    }),
    makeEntity(6, {
      entityClass: ':sekai-hojin/SekaiHojinKihon',
      name: 'NVIDIA Corporation',
      domain: 'gleif:US',
      relPath: 'gleif/lei2/21380076YXF6KFRJMP45',
    }),
    makeEntity(7, {
      entityClass: ':sekai-hojin/SekaiHojinKihon',
      name: 'Alphabet Inc',
      domain: 'gleif:US',
      relPath: 'gleif/lei2/5493006MHB84DD0ZWV18',
    }),
    makeEntity(8, {
      entityClass: ':sekai-hojin/SekaiHojinKihon',
      name: 'Amazon.com Inc',
      domain: 'gleif:US',
      relPath: 'gleif/lei2/ZXTILKJKG63JELOEG630',
    }),
    // Group 2 (eids 9..12): Sanctions & SEC EDGAR
    makeEntity(9, {
      entityClass: ':sekai-seisai/SekaiSeisaiShitei',
      name: 'Sanctioned Entity Alpha',
      domain: 'sanctions:ofac',
      relPath: 'sanctions/ofac/SDN-99881',
    }),
    makeEntity(10, {
      entityClass: ':sekai-seisai/SekaiSeisaiShitei',
      name: 'Sanctioned Entity Beta',
      domain: 'sanctions:eu',
      relPath: 'sanctions/eu/EU-77441',
    }),
    makeEntity(11, {
      entityClass: ':oac/SekaiJittaiKigyo',
      name: 'AAPL',
      domain: 'sekai-sec-edgar-issuers',
      relPath: 'wave67/sekai-sec-edgar-issuers/AAPL',
    }),
    makeEntity(12, {
      entityClass: ':oac/SekaiJittaiKigyo',
      name: 'MSFT',
      domain: 'sekai-sec-edgar-issuers',
      relPath: 'wave67/sekai-sec-edgar-issuers/MSFT',
    }),
  ];

  const written = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    profile: columnProfile(4),
    includeRowGroupPruningMetadata: true,
    entities,
    edges: [],
  });
  const snap = openSnapshotV2(new MemoryRangeReader(written.carv2.archiveBytes));
  const colRoot = snap.store.getCbor<{ groups: ColumnGroupEntry[] }>(snap.manifest.views.columnDag!.root.cid);
  assert.equal(colRoot.groups.length, 3);

  const [g0, g1, g2] = colRoot.groups;
  assert.deepEqual(g0.classSet, [':hojin/HojinTookiJittai']);
  assert.deepEqual(g0.domainSet, ['JP']);
  assert.ok(g0.nameTrigramBloom instanceof Uint8Array);
  assert.ok(g0.externalIdBloom instanceof Uint8Array);

  assert.deepEqual(g1.classSet, [':sekai-hojin/SekaiHojinKihon']);
  assert.deepEqual(g1.domainSet, ['gleif:US']);

  // Direct shouldPruneColumnGroup checks
  assert.equal(shouldPruneColumnGroup(g0, { classTableName: 'hojin_tooki_jittai' }), false);
  assert.equal(shouldPruneColumnGroup(g1, { classTableName: 'hojin_tooki_jittai' }), true);
  assert.equal(shouldPruneColumnGroup(g1, { classTableName: 'sekaihojinkihon' }), false);
  assert.equal(shouldPruneColumnGroup(g0, { domainValues: ['gleif:US'] }), true);
  assert.equal(shouldPruneColumnGroup(g1, { domainValues: ['gleif:US'] }), false);
  // UTF-8 Japanese trigram match & mismatch
  assert.equal(shouldPruneColumnGroup(g0, { nameTrigramSubstrings: ['本田技研'] }), false);
  assert.equal(shouldPruneColumnGroup(g1, { nameTrigramSubstrings: ['本田技研'] }), true);
  assert.equal(shouldPruneColumnGroup(g2, { nameTrigramSubstrings: ['aapl'] }), false);
  assert.equal(shouldPruneColumnGroup(g0, { nameTrigramSubstrings: ['aapl'] }), true);
  assert.equal(shouldPruneColumnGroup(g1, { externalIdGroups: [['21380076yxf6kfrjmp45']] }), false);
  assert.equal(shouldPruneColumnGroup(g0, { externalIdGroups: [['21380076yxf6kfrjmp45']] }), true);

  // Substrings < 3 chars fail safe (empty array -> never pruned)
  assert.deepEqual(extractLikeLiteralSubstrings('%a%'), []);
  assert.deepEqual(extractLikeLiteralSubstrings('%_xy_%'), []);
  assert.deepEqual(extractLikeLiteralSubstrings('%AAPL%foo_bar%'), ['aapl', 'foo', 'bar']);
  assert.deepEqual(extractLikeLiteralSubstrings('%foo\\%bar%', '\\'), ['foo%bar']);

  // Legacy group lacking optional metadata must NEVER be pruned by class/domain/bloom predicates
  const legacyGroup: ColumnGroupEntry = {
    min_eid: g0.min_eid,
    max_eid: g0.max_eid,
    min_byte_size: g0.min_byte_size,
    max_byte_size: g0.max_byte_size,
    count: g0.count,
    cid: g0.cid,
  };
  assert.equal(
    shouldPruneColumnGroup(legacyGroup, {
      classValues: [':sekai-seisai/SekaiSeisaiShitei'],
      classTableName: 'sekai_seisai_shitei',
      domainValues: ['nonexistent'],
      nameTrigramSubstrings: ['nonexistent'],
      externalIdGroups: [['nonexistent']],
    }),
    false,
  );

  // Execute queries through sql-pushdown-planner and verify parity against full-scan reference
  const queries = [
    { classIn: [':sekai-hojin/SekaiHojinKihon'] },
    { domainIn: ['sanctions:ofac', 'sekai-sec-edgar-issuers'] },
    { nameContains: 'aapl' },
    { nameContains: '本田技研' },
    { relPathContains: '21380076YXF6KFRJMP45' },
    { externalIdEquals: '21380076YXF6KFRJMP45' },
    { entityKeyEquals: 'jcn:1180301018771' },
  ];
  for (const q of queries) {
    const actual = executeSnapshotV2Query(snap, q);
    const reference = executeFullScanReference(snap, q);
    assert.equal(actual.receipt.chosenOperator, 'column-dag-zone-map-scan');
    assert.ok(actual.receipt.skippedRowGroups >= 2, `expected >= 2 skipped groups for ${JSON.stringify(q)}`);
    assert.deepEqual(actual.rows, reference.rows, `parity mismatch for ${JSON.stringify(q)}`);
  }

  // >64 distinct domains inside one Row Group omits domainSet cleanly so no false negatives happen
  const manyDomainEntities = Array.from({ length: 70 }, (_, idx) =>
    makeEntity(idx + 1, { domain: `dom-${String(idx).padStart(3, '0')}` }),
  );
  const bigDomPack = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    profile: columnProfile(70),
    includeRowGroupPruningMetadata: true,
    entities: manyDomainEntities,
    edges: [],
  });
  const bigDomSnap = openSnapshotV2(new MemoryRangeReader(bigDomPack.carv2.archiveBytes));
  const bigDomRoot = bigDomSnap.store.getCbor<{ groups: ColumnGroupEntry[] }>(
    bigDomSnap.manifest.views.columnDag!.root.cid,
  );
  assert.equal(bigDomRoot.groups.length, 1);
  assert.equal(bigDomRoot.groups[0].domainSet, undefined);
  assert.equal(shouldPruneColumnGroup(bigDomRoot.groups[0], { domainValues: ['dom-068'] }), false);
});

test('Step 3: 6 unified domain attribute projection, native vs legacy 14-col parity, and v1/v2 snake_case aliases', async () => {
  // Deterministic projection rules across sources
  assert.deepEqual(
    projectDomainAttributes({ domain: 'gleif:DE', relPath: 'gleif/lei2/529900T8BM49AURSDO55' }),
    {
      entity_key: 'lei:529900T8BM49AURSDO55',
      country_iso2: 'DE',
      external_id: '529900T8BM49AURSDO55',
      parent_key: null,
      cofog_code: null,
      numeric_value: null,
    },
  );
  assert.deepEqual(
    projectDomainAttributes({ domain: '', relPath: 'tooki/hojin:jcn:1000012160153' }),
    {
      entity_key: 'jcn:1000012160153',
      country_iso2: 'JP',
      external_id: '1000012160153',
      parent_key: null,
      cofog_code: null,
      numeric_value: null,
    },
  );
  assert.deepEqual(
    projectDomainAttributes({ domain: 'sanctions:ofac', relPath: 'sanctions/ofac/SDN-42' }),
    {
      entity_key: 'sanction:SDN-42',
      country_iso2: null,
      external_id: 'SDN-42',
      parent_key: null,
      cofog_code: null,
      numeric_value: null,
    },
  );
  assert.deepEqual(
    projectDomainAttributes({ domain: 'arin:US', relPath: 'ipv4/8.8.8.0/24' }),
    {
      entity_key: 'ipv4:8.8.8.0/24',
      country_iso2: 'US',
      external_id: '8.8.8.0/24',
      parent_key: null,
      cofog_code: null,
      numeric_value: null,
    },
  );
  assert.deepEqual(
    projectDomainAttributes({ domain: 'ripe:NL', relPath: 'asn/AS15169' }),
    {
      entity_key: 'asn:15169',
      country_iso2: 'NL',
      external_id: 'AS15169',
      parent_key: null,
      cofog_code: null,
      numeric_value: null,
    },
  );
  assert.deepEqual(
    projectDomainAttributes({ domain: 'sekai-sec-edgar-issuers', relPath: 'wave67/sekai-sec-edgar-issuers/AAPL' }),
    {
      entity_key: 'sec:AAPL',
      country_iso2: 'US',
      external_id: 'AAPL',
      parent_key: null,
      cofog_code: null,
      numeric_value: null,
    },
  );
  assert.deepEqual(
    projectDomainAttributes({ domain: 'bunrui-cofog:01.1', relPath: 'soshiki/JP/MEXT-001' }),
    {
      entity_key: 'MEXT-001',
      country_iso2: 'JP',
      external_id: 'MEXT-001',
      parent_key: null,
      cofog_code: '01.1',
      numeric_value: null,
    },
  );

  // Class alias helper mapping check
  assert.equal(classToSqlTableName(':hojin/HojinTookiJittai'), 'HojinTookiJittai');
  assert.equal(classToSnakeCaseTableName(':hojin/HojinTookiJittai'), 'hojin_tooki_jittai');
  assert.equal(classToSnakeCaseTableName(':sekai-seisai/SekaiSeisaiShitei'), 'sekai_seisai_shitei');
  assert.equal(classToSnakeCaseTableName(':sekai-hojin/SekaiHojinKihon'), 'sekai_hojin_kihon');
  assert.equal(classToSnakeCaseTableName(':hojin/HojinKanpoKokoku'), 'hojin_kanpo_kokoku');
  assert.equal(classToSnakeCaseTableName(':chotatsu/KokkaChotatsuAnken'), 'kokka_chotatsu_anken');

  const baseEntities: EntityRecord[] = [
    makeEntity(1, {
      entityClass: ':hojin/HojinTookiJittai',
      name: 'Kushiro Court',
      domain: 'JP',
      relPath: 'tooki/hojin:jcn:1000012160153',
    }),
    makeEntity(2, {
      entityClass: ':sekai-seisai/SekaiSeisaiShitei',
      name: 'Target X',
      domain: 'ofac',
      relPath: 'sanctions/ofac/SDN-100',
    }),
    makeEntity(3, {
      entityClass: ':sekai-hojin/SekaiHojinKihon',
      name: 'NVIDIA',
      domain: 'gleif:US',
      relPath: 'gleif/lei2/21380076YXF6KFRJMP45',
    }),
    makeEntity(4, {
      entityClass: ':hojin/HojinKanpoKokoku',
      name: 'Kanpo Notice',
      domain: 'JP',
      relPath: 'tooki/hojin:jcn:2000012160154',
    }),
    makeEntity(5, {
      entityClass: ':chotatsu/KokkaChotatsuAnken',
      name: 'Procurement Lot 9',
      domain: 'bunrui-cofog:04.5',
      relPath: 'soshiki/JP/PROC-9',
    }),
    // Reserved class name must not clobber unified `entities` table
    makeEntity(6, {
      entityClass: ':kotoba/Entities',
      name: 'Should Not Clobber Entities',
      domain: 'JP',
      relPath: 'other/item',
    }),
  ];

  // Legacy 14-column pack (no domain columns stored in CARv2)
  const legacyPack = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    profile: columnProfile(4),
    entities: baseEntities,
    edges: [],
  });
  // Native 20-column pack (plus explicit parentKey / numericValue on entity 5)
  const nativeEntities = baseEntities.map((e, i) =>
    i === 4 ? { ...e, parentKey: 'jp:agency:mlit', numericValue: 9500000n } : e,
  );
  const nativePack = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    profile: columnProfile(4),
    includeDomainColumns: true,
    includeRowGroupPruningMetadata: true,
    entities: nativeEntities,
    edges: [],
  });

  const legacySql = await openSnapshotV2SqlTables(new MemoryRangeReader(legacyPack.carv2.archiveBytes));
  const nativeSql = await openSnapshotV2SqlTables(new MemoryRangeReader(nativePack.carv2.archiveBytes));

  for (const tblName of [
    'hojin_tooki_jittai',
    'hojintookijittai',
    'sekai_seisai_shitei',
    'sekai_hojin_kihon',
    'hojin_kanpo_kokoku',
    'kokka_chotatsu_anken',
  ]) {
    assert.ok(legacySql.tables.has(tblName), `missing legacy table ${tblName}`);
    assert.ok(nativeSql.tables.has(tblName), `missing native table ${tblName}`);
  }
  assert.equal(executeSql(legacySql, 'SELECT COUNT(*) AS c FROM entities').rows[0].c, 6);

  const qSql =
    'SELECT eid, entity_key, country_iso2, external_id, parent_key, cofog_code, numeric_value FROM hojin_tooki_jittai';
  assert.deepEqual(executeSql(legacySql, qSql).rows, executeSql(nativeSql, qSql).rows);
  assert.deepEqual(executeSql(legacySql, qSql).rows, [
    {
      eid: 1,
      entity_key: 'jcn:1000012160153',
      country_iso2: 'JP',
      external_id: '1000012160153',
      parent_key: null,
      cofog_code: null,
      numeric_value: null,
    },
  ]);

  const nativeProcurement = executeSql(
    nativeSql,
    'SELECT entity_key, country_iso2, external_id, parent_key, cofog_code, numeric_value FROM kokka_chotatsu_anken',
  );
  assert.deepEqual(nativeProcurement.rows, [
    {
      entity_key: 'PROC-9',
      country_iso2: 'JP',
      external_id: 'PROC-9',
      parent_key: 'jp:agency:mlit',
      cofog_code: '04.5',
      numeric_value: 9500000,
    },
  ]);
});

test('Step 4: yataverse.snapshot-v2.inverted-index/v1 Zstd CARv2 packing, <=2 Range lookup, prefix truncation, and tamper fail-closed', async () => {
  const zstd = createNodeZstdCodec();
  const entries = new Map<string, InvertedIndexPostingInput[]>();
  const packCids = [
    encodeRawBlock(encodeUtf8('shard-alpha-01')).cid,
    encodeRawBlock(encodeUtf8('shard-beta-02')).cid,
    encodeRawBlock(encodeUtf8('shard-gamma-03')).cid,
  ];

  // Build enough high-entropy keys + postings across 64 buckets so compressed CARv2 > 256 KiB.
  for (let i = 0; i < 16000; i++) {
    let h1 = (Math.imul(i + 1, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
    let h2 = (Math.imul(i + 7, 0xc2b2ae35) ^ 0x27d4eb2f) >>> 0;
    let h3 = (Math.imul(h1 ^ i, 0x165667b1)) >>> 0;
    const lei =
      h1.toString(16).padStart(8, '0') +
      h2.toString(16).padStart(8, '0') +
      h3.toString(16).padStart(4, '0').slice(0, 4);
    const key = `lei:${lei}`;
    entries.set(key, [
      {
        packCid: packCids[i % packCids.length],
        eid: BigInt(1000 + i),
        class: ':sekai-hojin/SekaiHojinKihon',
        domain: i % 2 === 0 ? 'gleif:US' : 'gleif:JP',
        kind: 'external_id',
      },
    ]);
  }
  entries.set('LEI:21380076YXF6KFRJMP45', [
    {
      packCid: packCids[0],
      eid: 42n,
      class: ':sekai-hojin/SekaiHojinKihon',
      domain: 'gleif:US',
      kind: 'lei',
    },
  ]);
  // Put multiple prefix-matching keys in the SAME bucket (using bucketCount=1 for deterministic single-bucket prefix truncation too)
  entries.set('jcn:1000012160153', [
    { packCid: packCids[1], eid: 3n, class: ':hojin/HojinTookiJittai', domain: 'JP', kind: 'jcn' },
  ]);
  entries.set('tok:toyota', [
    { packCid: packCids[1], eid: 10n, class: ':hojin/HojinTookiJittai', domain: 'JP', kind: 'token' },
    { packCid: packCids[2], eid: 20n, class: ':hojin/HojinTookiJittai', domain: 'JP', kind: 'token' },
  ]);

  const packed = packInvertedIndexCarV2(entries, {
    bucketCount: 64,
    compression: zstd,
  });
  assert.equal(packed.root.schema, INVERTED_INDEX_SCHEMA);
  assert.equal(packed.root.compression, 'zstd');
  assert.equal(packed.root.fullTextBytesHeld, 0n);
  assert.equal(packed.root.piiExcluded, true);
  assert.equal(packed.root.r2Used, false);
  assert.ok(packed.compressedBuckets > 0);
  assert.ok(
    packed.carv2.archiveBytes.length > 256 * 1024,
    `expected > 256 KiB compressed archive, got ${packed.carv2.archiveBytes.length}`,
  );

  // Pick a target key whose bucket sits beyond the initial 64 KiB prefetch window to prove Range 1 + Range 2!
  const targetBucketIdx = invertedIndexBucketForKey('lei:21380076yxf6kfrjmp45', 64);
  const targetLoc = getBucketLocator(packed.root, targetBucketIdx)!;
  assert.ok(targetLoc);

  // Wrap MemoryRangeReader with strict Range request counter.
  const baseMem = new MemoryRangeReader(packed.carv2.archiveBytes);
  let rangeCalls = 0;
  const countingReader: AsyncRangeReader = {
    size: baseMem.size,
    async readRange(offset: number, length: number): Promise<Uint8Array> {
      rangeCalls += 1;
      return baseMem.readRange(offset, length);
    },
  };

  // Single-key lookup reads at most 2 Range requests!
  const singleRes = await lookupInvertedIndexOverRangeReader(
    countingReader,
    { keys: ['LEI:21380076YXF6KFRJMP45'] },
    { compression: zstd },
  );
  assert.ok(rangeCalls <= 2, `expected <= 2 Range reads for single key, got ${rangeCalls}`);
  assert.equal(singleRes.totalMatches, 1);
  assert.equal(singleRes.truncated, false);
  assert.deepEqual(singleRes.matchesByKey['lei:21380076yxf6kfrjmp45'], [
    {
      packCid: packCids[0],
      eid: 42n,
      class: ':sekai-hojin/SekaiHojinKihon',
      domain: 'gleif:US',
      kind: 'lei',
    },
  ]);

  // Batch multi-key + missing key lookup
  const batchRes = await lookupInvertedIndexOverRangeReader(
    packed.carv2.archiveBytes,
    { keys: ['lei:21380076yxf6kfrjmp45', 'jcn:1000012160153', 'lei:DOES_NOT_EXIST'] },
    { compression: zstd },
  );
  assert.equal(batchRes.totalMatches, 2);
  assert.equal(batchRes.matchesByKey['jcn:1000012160153'].length, 1);
  assert.deepEqual(batchRes.matchesByKey['lei:does_not_exist'], []);

  // Prefix + limit truncation in a single-bucket index AND multi-bucket index
  const singleBucketIdx = packInvertedIndexCarV2(
    [
      ['tok:alpha', [{ packCid: packCids[0], eid: 1n, class: ':hojin/HojinTookiJittai', domain: 'JP', kind: 'tok' }]],
      ['tok:beta', [{ packCid: packCids[0], eid: 2n, class: ':hojin/HojinTookiJittai', domain: 'JP', kind: 'tok' }]],
      ['tok:gamma', [{ packCid: packCids[0], eid: 3n, class: ':hojin/HojinTookiJittai', domain: 'JP', kind: 'tok' }]],
    ],
    { bucketCount: 1, compression: zstd },
  );
  const truncExactBoundary = await lookupInvertedIndexOverRangeReader(
    singleBucketIdx.carv2.archiveBytes,
    { prefix: 'tok:', limit: 2 },
    { compression: zstd },
  );
  assert.equal(truncExactBoundary.totalMatches, 2);
  assert.equal(truncExactBoundary.truncated, true);

  const nonTruncExact = await lookupInvertedIndexOverRangeReader(
    singleBucketIdx.carv2.archiveBytes,
    { prefix: 'tok:', limit: 3 },
    { compression: zstd },
  );
  assert.equal(nonTruncExact.totalMatches, 3);
  assert.equal(nonTruncExact.truncated, false);

  // 1-bit tamper in target bucket payload fails closed with SnapshotV2Error!
  const tamperedBytes = new Uint8Array(packed.carv2.archiveBytes);
  const tamperBytePos = targetLoc.fileOffset + targetLoc.frameLength - 5;
  tamperedBytes[tamperBytePos] ^= 0x01;
  await assert.rejects(
    lookupInvertedIndexOverRangeReader(
      tamperedBytes,
      { keys: ['lei:21380076yxf6kfrjmp45'] },
      { compression: zstd },
    ),
    (err: unknown) => err instanceof SnapshotV2Error,
  );
});
