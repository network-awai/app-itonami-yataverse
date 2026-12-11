import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOntologySnapshot,
  verifyOntologySnapshot,
  createRegistry,
  conforms,
  tagFact,
  taggedConforms,
  ingestJsonLd,
  scanQuads,
  dagCborLinks,
  ONTOLOGY_BRANCHES_SCHEMA,
  OntologyError,
  DEFAULT_BASE_IRI,
} from '../src/ontology.mts';
import { cidFor, cidToBytes, CODEC_DAG_CBOR } from '../src/cid.mts';
import { decodeDagCbor, encodeDagCbor } from '../src/dag-cbor.mts';
import { encodeCarV1 } from '../src/car.mts';
import { executeSql } from '../src/ontology-sql.mts';

function sampleSpec() {
  return {
    id: 'jp-procurement-demo',
    createdAt: '2026-11-27T00:00:00Z',
    objectTypes: [
      {
        id: 'agency',
        name: 'Procurement Agency',
        attributes: { name: 'string', jurisdiction: 'keyword' },
        key: ['name'],
      },
    ],
    connectors: [
      {
        id: 'jp.agencies',
        name: 'Japan Government Agency Directory',
        objectType: 'agency',
        status: 'implemented',
      },
    ],
    facts: [
      {
        id: 't-100',
        connectorId: 'jp.kkj',
        status: 'open',
        title: 'Cloud Storage Modernization',
        agency_id: 'ag-digital',
        jurisdiction: 'jp-national',
        amount: 12500000,
        'ontology/fetched-at': '2026-11-27T00:00:00Z',
        'ontology/confidence': 0.95,
      },
      {
        id: 't-101',
        connectorId: 'jp.geps',
        status: 'awarded',
        title: 'Municipal GIS Portal',
        agency_id: 'ag-tokyo',
        jurisdiction: 'jp-tokyo',
        amount: 8400000.5,
        'ontology/confidence': 0.88,
      },
      {
        id: 'ag-digital',
        connectorId: 'jp.agencies',
        name: 'Digital Agency',
        jurisdiction: 'jp-national',
      },
      {
        id: 'ag-tokyo',
        connectorId: 'jp.agencies',
        name: 'Tokyo Metropolitan Government',
        jurisdiction: 'jp-tokyo',
      },
    ],
    joinMappings: [
      {
        name: 'tender_with_agency',
        leftType: 'tender',
        rightType: 'agency',
        leftKey: 'agency_id',
        rightKey: 'id',
        kind: 'inner',
      },
    ],
  };
}

test('ontology registry: default :tender + :jp.kkj/:jp.geps provenance & conformance', () => {
  const reg = createRegistry();
  assert.equal(conforms(reg, ':tender', { status: 'open', title: 'Test' }), true);
  assert.equal(conforms(reg, 'tender', { title: 'Missing status' }), false);

  const tagged = tagFact(':jp.kkj', { id: 't-1', status: 'open', jurisdiction: 'jp-national' }, {
    registry: reg,
    fetchedAt: '2026-11-27T00:00:00Z',
    confidence: 0.9,
  });
  assert.equal(tagged['ontology/type'], 'tender');
  assert.equal(tagged['ontology/source'], 'jp.kkj');
  assert.equal(tagged['ontology/confidence'], 0.9);
  assert.equal(taggedConforms(reg, 'jp.kkj', tagged), true);
  assert.equal(taggedConforms(reg, 'jp.geps', tagged), false);

  // Fail closed on unregistered connector
  assert.throws(
    () => tagFact('jp.unknown', { id: 't-2', status: 'open' }, { registry: reg }),
    (e) => e instanceof OntologyError && e.code === 'unregistered-connector',
  );
});

test('IPLD DAG-CBOR snapshot: canonical CIDv1, tag-42 links, deterministic CAR round-trip', () => {
  const snap1 = buildOntologySnapshot(sampleSpec());
  const snap2 = buildOntologySnapshot(sampleSpec());

  assert.equal(snap1.basisCid, snap2.basisCid);
  assert.equal(snap1.basisCid, 'bafyreieja3dumnatogfdd5hziy6glbxzmsppxvvqjravs6mqgadd67mgha');
  assert.equal(buildOntologySnapshot({ ...sampleSpec(), branches: {} }).basisCid, snap1.basisCid);
  assert.equal(snap1.blocks.size, 5); // root + registry + facts + quads + joins

  // Root block links via DAG-CBOR tag-42 to all 4 child blocks
  const rootLinks = dagCborLinks(snap1.blocks.get(snap1.basisCid));
  assert.equal(rootLinks.length, 4);
  for (const childCid of [snap1.blockCids.registry, snap1.blockCids.facts, snap1.blockCids.quads, snap1.blockCids.joins]) {
    assert.ok(rootLinks.includes(childCid), `root missing tag-42 link to ${childCid}`);
  }

  // CAR round-trip verification (including decimal preservation via $awaiType wrapper)
  const verified = verifyOntologySnapshot(snap1.carBytes, { expectedBasisCid: snap1.basisCid });
  assert.equal(verified.basisCid, snap1.basisCid);
  assert.equal(verified.facts.length, 4);
  const t101 = verified.facts.find((f) => f.id === 't-101');
  assert.equal(t101.amount, 8400000.5);
  assert.equal(t101['ontology/confidence'], 0.88);
  assert.ok(verified.tables.has('tender'));
  assert.ok(verified.tables.has('agency'));
  assert.ok(verified.tables.has('tender_with_agency'));
  assert.equal(verified.tables.get('tender_with_agency').rows.length, 2);
});

test('named branch edits round-trip in a verified child block and preserve the base facts', () => {
  const rid = 'ri.branch..branch.fff461d0-29eb-4413-a4cd-0c6b2d6a8ef9';
  const overlay = {
    rid,
    creates: [{ objectType: 'agency', properties: { name: 'New Office', jurisdiction: 'jp-national' } }],
    modifies: [{ objectType: 'tender', id: 't-101', properties: { amount: 10000000.25 } }],
    deletes: [{ objectType: 'tender', id: 't-100' }],
  };
  const base = buildOntologySnapshot(sampleSpec());
  const snap = buildOntologySnapshot({ ...sampleSpec(), branches: { revisions: overlay, empty: {} } });
  const reordered = buildOntologySnapshot({ ...sampleSpec(), branches: { empty: {}, revisions: overlay } });
  assert.equal(snap.basisCid, reordered.basisCid);
  assert.notEqual(snap.basisCid, base.basisCid);
  assert.equal(snap.blockCids.facts, base.blockCids.facts);
  assert.equal(snap.blocks.size, 6);
  assert.ok(dagCborLinks(snap.blocks.get(snap.basisCid)).includes(snap.blockCids.branches));
  const loaded = verifyOntologySnapshot(snap.carBytes, { expectedBasisCid: snap.basisCid });
  assert.deepEqual(loaded.branches, snap.branches);
  assert.deepEqual(loaded.facts, base.facts);
  assert.deepEqual(executeSql(loaded, 'SELECT id, amount FROM tender WHERE amount IS NOT NULL', { branch: rid }).rows,
    [{ id: 't-101', amount: 10000000.25 }]);
  assert.deepEqual(executeSql(loaded, "SELECT name FROM agency WHERE name = 'New Office'", { branch: 'revisions' }).rows,
    [{ name: 'New Office' }]);
  assert.equal(executeSql(loaded, 'SELECT id FROM tender WHERE amount IS NOT NULL').rows.length, 2);

  const missing = new Map(snap.blocks);
  missing.delete(snap.blockCids.branches);
  assert.throws(() => verifyOntologySnapshot(missing, { rootCid: snap.basisCid }),
    { code: 'closure-incomplete' });
  assert.throws(() => verifyOntologySnapshot(snap.carBytes, { limits: { maxBranchEdits: 2 } }),
    { code: 'limit-exceeded' });
  assert.throws(() => buildOntologySnapshot({ ...sampleSpec(), branches: { revisions: overlay, other: { rid } } }),
    { code: 'duplicate-branch-identifier' });

  const unsafe = new Map(snap.blocks);
  const root = decodeDagCbor(unsafe.get(snap.basisCid)).value;
  unsafe.delete(snap.basisCid);
  unsafe.delete(snap.blockCids.branches);
  const badBranch = encodeDagCbor({
    schema: ONTOLOGY_BRANCHES_SCHEMA, version: 1, branches: { revisions: { modifies: [
      { objectType: 'tender', id: 't-101', properties: { 'ontology/source': 'jp.kkj' } },
    ] } },
  });
  const badBranchCid = cidFor(badBranch, CODEC_DAG_CBOR);
  root.set('branches', { cid: cidToBytes(badBranchCid) });
  const badRoot = encodeDagCbor(root);
  const badRootCid = cidFor(badRoot, CODEC_DAG_CBOR);
  unsafe.set(badBranchCid, badBranch);
  unsafe.set(badRootCid, badRoot);
  assert.throws(() => verifyOntologySnapshot(unsafe, { rootCid: badRootCid }),
    { code: 'invalid-branch-edit-property' });
});

test('JSON-LD ingestion: accepts inline & CID-pinned contexts; refuses unpinned remote @context', () => {
  const pinnedCtxObj = {
    ex: 'https://example.org/ns#',
    label: 'ex:label',
    related: { '@id': 'ex:related', '@type': '@id' },
  };
  const pinnedCtxCid = cidFor(encodeDagCbor(pinnedCtxObj), CODEC_DAG_CBOR);

  const quads = ingestJsonLd(
    {
      '@context': 'https://example.org/contexts/demo.jsonld',
      '@id': 'https://example.org/item/1',
      '@type': 'ex:Item',
      label: 'Pinned Context Item',
      related: 'https://example.org/item/2',
    },
    {
      pinnedContexts: {
        'https://example.org/contexts/demo.jsonld': { cid: pinnedCtxCid, context: pinnedCtxObj },
      },
    },
  );
  assert.equal(quads.length, 3);
  assert.ok(quads.some((q) => q.predicate.value === 'https://example.org/ns#label' && q.object.value === 'Pinned Context Item'));
  assert.ok(quads.some((q) => q.predicate.value === 'https://example.org/ns#related' && q.object.rdfType === 'iri'));

  // Negative: remote @context without pinnedContexts MUST fail closed
  assert.throws(
    () => ingestJsonLd({ '@context': 'https://schema.org/', '@id': 'https://example.org/x', name: 'bad' }),
    (e) => e instanceof OntologyError && e.code === 'remote-context-refused',
  );

  // Negative: remote @import inside inline @context MUST fail closed
  assert.throws(
    () => ingestJsonLd({ '@context': { '@import': 'https://schema.org/ext.jsonld' }, '@id': 'https://example.org/x' }),
    (e) => e instanceof OntologyError && e.code === 'remote-context-refused',
  );

  // Negative: pinned context with wrong CID MUST fail closed
  assert.throws(
    () => ingestJsonLd(
      { '@context': 'https://example.org/contexts/demo.jsonld', '@id': 'https://example.org/x' },
      {
        pinnedContexts: {
          'https://example.org/contexts/demo.jsonld': {
            cid: cidFor(encodeDagCbor({ other: 'ctx' }), CODEC_DAG_CBOR),
            context: pinnedCtxObj,
          },
        },
      },
    ),
    (e) => e instanceof OntologyError && e.code === 'pinned-context-cid-mismatch',
  );
});

test('negative: invalid CID, tampered block, missing closure, stray block, bad provenance rejected', () => {
  const snap = buildOntologySnapshot(sampleSpec());

  // Wrong expectedBasisCid
  const fakeCid = cidFor(encodeDagCbor({ fake: true }), CODEC_DAG_CBOR);
  assert.throws(
    () => verifyOntologySnapshot(snap.carBytes, { expectedBasisCid: fakeCid }),
    (e) => e instanceof OntologyError && e.code === 'basis-cid-mismatch',
  );

  // Tampered bytes inside a block map
  const tampered = new Map(snap.blocks);
  const origFactsBytes = tampered.get(snap.blockCids.facts);
  const flipped = new Uint8Array(origFactsBytes);
  flipped[flipped.length - 1] ^= 0xff;
  tampered.set(snap.blockCids.facts, flipped);
  assert.throws(
    () => verifyOntologySnapshot(tampered, { rootCid: snap.basisCid }),
    (e) => e instanceof OntologyError && e.code === 'invalid-block',
  );

  // Incomplete closure (missing quads block)
  const incomplete = new Map(snap.blocks);
  incomplete.delete(snap.blockCids.quads);
  assert.throws(
    () => verifyOntologySnapshot(incomplete, { rootCid: snap.basisCid }),
    (e) => e instanceof OntologyError && e.code === 'closure-incomplete',
  );

  // Unreachable extra block in CAR
  const extraBytes = encodeDagCbor({ stray: 1 });
  const extraCid = cidFor(extraBytes, CODEC_DAG_CBOR);
  const carWithStray = encodeCarV1([snap.basisCid], [...snap.blockList, { cid: extraCid, bytes: extraBytes }]);
  assert.throws(
    () => verifyOntologySnapshot(carWithStray),
    (e) => e instanceof OntologyError && e.code === 'block-not-reachable',
  );

  // Unregistered connector in buildOntologySnapshot
  assert.throws(
    () => buildOntologySnapshot({ facts: [{ id: 'x', connectorId: 'unregistered.src', status: 'open' }] }),
    (e) => e instanceof OntologyError && e.code === 'unregistered-connector',
  );

  // Missing required attribute (`status`) for :tender
  assert.throws(
    () => buildOntologySnapshot({ facts: [{ id: 'x', connectorId: 'jp.kkj', title: 'No status field' }] }),
    (e) => e instanceof OntologyError && e.code === 'fact-does-not-conform',
  );
});

test('scanQuads enforces required visibility predicate and maxScanned bound', () => {
  const snap = buildOntologySnapshot(sampleSpec());

  // Missing visible predicate -> fail-closed (datalog.query contract)
  assert.throws(
    () => scanQuads(snap, [null, null, null]),
    (e) => e instanceof OntologyError && e.code === 'visibility-predicate-required',
  );

  // Explicit visible predicate works
  const statusPred = `${DEFAULT_BASE_IRI}status`;
  const allStatus = scanQuads(snap, [null, statusPred, null], () => true);
  assert.equal(allStatus.length, 2);

  const openOnly = scanQuads(snap, [null, statusPred, null], (q) => q.object.value === 'open');
  assert.equal(openOnly.length, 1);

  // Exceeding maxScanned fails closed
  assert.throws(
    () => scanQuads(snap, [null, null, null], () => true, { maxScanned: 2 }),
    (e) => e instanceof OntologyError && e.code === 'scan-limit-exceeded',
  );
});

test('Ontology CAR binds SQL Function definitions and versions without changing legacy snapshots', () => {
  const spec = { id: 'car-sql-roundtrip-oracle', includeDefaults: false,
    objectTypes: [{ id: 'Reading', key: ['id'], attributes: { id: 'string' } }] };
  const legacy = buildOntologySnapshot(spec);
  assert.equal(legacy.basisCid, 'bafyreiccscwx554amrsq7iz6vltwewu4dusy7zjpilbwc4show3radbh2q');
  assert.equal(buildOntologySnapshot({ ...spec, sqlFunctions: {} }).basisCid, legacy.basisCid);
  assert.equal(verifyOntologySnapshot(legacy.carBytes).sqlFunctions, undefined);

  const first = { apiName: 'readReading', version: '1.0.0', sql: 'SELECT id FROM Reading' };
  const latest = { ...first, version: '2.0.0', description: 'latest publication',
    output: { type: 'array', subType: { type: 'typeReference', typeId: 'Row' } },
    typeReferences: { Row: { type: 'struct', fields: [{ name: 'id', fieldType: { type: 'string' } }] } } };
  const lower = buildOntologySnapshot({ ...spec, sqlFunctions: [first] });
  const higher = buildOntologySnapshot({ ...spec, sqlFunctions: [{ ...first, version: latest.version }] });
  assert.notEqual(lower.basisCid, higher.basisCid);
  const definitions = { previous: first, current: latest };
  const snapshot = buildOntologySnapshot({ ...spec, sqlFunctions: definitions });
  const read = verifyOntologySnapshot(snapshot.carBytes, { expectedBasisCid: snapshot.basisCid });
  assert.equal(read.blockCids.sqlFunctions, snapshot.blockCids.sqlFunctions);
  assert.deepEqual(read.sqlFunctions, definitions);
  assert.deepEqual(verifyOntologySnapshot(lower.carBytes).sqlFunctions, [first]);

  const incomplete = new Map(snapshot.blocks);
  incomplete.delete(snapshot.blockCids.sqlFunctions);
  assert.throws(() => verifyOntologySnapshot(incomplete, { rootCid: snapshot.basisCid }), { code: 'closure-incomplete' });
  assert.throws(() => buildOntologySnapshot({ ...spec, sqlFunctions: [{ ...first, version: undefined }, first] }),
    { code: 'duplicate-sql-function-version' });
  assert.throws(() => buildOntologySnapshot({ ...spec, sqlFunctions: [{ ...first, version: 1 }] }), { code: 'invalid-sql-function' });
});

test('typed Dataset tables are CID-bound and keep their empty schema without joining the Ontology catalog', () => {
  const dataset = (quantity: number | undefined) => buildOntologySnapshot({
    id: 'same-dataset-snapshot',
    datasetTables: {
      items: {
        columns: [{ name: 'id', type: 'string' }, { name: 'quantity', type: 'integer' }],
        rows: quantity === undefined ? [] : [{ id: 'a', quantity }],
      },
    },
  });
  const first = dataset(1);
  const updated = dataset(2);
  const empty = dataset(undefined);
  assert.notEqual(first.blockCids.datasetTables, updated.blockCids.datasetTables);
  assert.notEqual(first.basisCid, updated.basisCid);
  const verified = verifyOntologySnapshot(empty.carBytes);
  assert.deepEqual(verified.datasetTables.items, { columns: [{ name: 'id', type: 'string' }, { name: 'quantity', type: 'integer' }], rows: [] });
  assert.equal(verified.tables.has('items'), false);
  const incomplete = new Map(first.blocks);
  incomplete.delete(first.blockCids.datasetTables);
  assert.throws(() => verifyOntologySnapshot(incomplete, { rootCid: first.basisCid }), { code: 'closure-incomplete' });
  assert.throws(() => dataset(1.5), { code: 'invalid-dataset-cell' });
});
