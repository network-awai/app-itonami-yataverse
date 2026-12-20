import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import {
  SnapshotV2OntologyStore,
  parseOacModule,
  projectOacToSnapshotV2,
} from '../../src/snapshot-v2/index.mts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURES_DIR = path.join(REPO_ROOT, 'src/snapshot-v2/oac-fixtures');

function readFixture(name: string): string {
  return readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
}

function readJson<T>(relPath: string): T {
  return JSON.parse(readFileSync(path.join(REPO_ROOT, relPath), 'utf8')) as T;
}

function normalizeLinkSignature(link: {
  apiName: string;
  linkTypeId: string;
  sourceType: string;
  targetType: string;
  cardinality: string;
  sourceKey: string;
  targetKey: string;
  foreignKeyProperty: string;
}): string {
  return [
    link.sourceType,
    link.apiName,
    link.targetType,
    link.linkTypeId,
    link.cardinality,
    link.sourceKey,
    link.targetKey,
    link.foreignKeyProperty,
  ].join('|');
}

test('Real kotoba/oac/v1 Migration Pilot #1: awai-fs.kotoba exact parity with src/osdk/fixtures/awai-fs.model.json + SnapshotV2OntologyStore round-trip', () => {
  const source = readFixture('awai-fs.kotoba');
  const expected = readJson<OntologyModel>('src/osdk/fixtures/awai-fs.model.json');

  // L0/L1 pure S-form parsing + deterministic projection
  const parsed = parseOacModule(source);
  const projA = projectOacToSnapshotV2(source, { id: 'awai-fs', displayName: 'Awai FS' });
  const projB = projectOacToSnapshotV2(source, { id: 'awai-fs', displayName: 'Awai FS' });
  assert.equal(projA.module.ontologyCid, projB.module.ontologyCid);
  assert.equal(parsed.schemaVersion, 'kotoba/oac/v1');
  assert.deepEqual(projA.ontologyModel, projB.ontologyModel);

  // Exact ObjectType, PrimaryKey, TitleProperty, and Property dataType parity
  const actualModel = projA.ontologyModel;
  assert.deepEqual(Object.keys(actualModel.objectTypes).sort(), Object.keys(expected.objectTypes).sort());
  for (const [typeName, expType] of Object.entries(expected.objectTypes)) {
    const actType = actualModel.objectTypes[typeName];
    assert.ok(actType, `missing projected objectType ${typeName}`);
    assert.equal(actType.primaryKey, expType.primaryKey, `${typeName}.primaryKey mismatch`);
    assert.equal(actType.titleProperty, expType.titleProperty, `${typeName}.titleProperty mismatch`);
    assert.deepEqual(
      Object.keys(actType.properties).sort(),
      Object.keys(expType.properties).sort(),
      `${typeName} property keys mismatch`,
    );
    for (const [propName, expProp] of Object.entries(expType.properties)) {
      assert.equal(
        actType.properties[propName].dataType.type,
        expProp.dataType.type,
        `${typeName}.${propName} dataType mismatch`,
      );
    }
  }

  // Exact bidirectional Link parity (all 4 links)
  assert.deepEqual(
    actualModel.links.map(normalizeLinkSignature).sort(),
    expected.links.map(normalizeLinkSignature).sort(),
  );

  // ActionTypes & Data != Authority loss declarations + CID-kind metadata loss declaration
  assert.deepEqual(Object.keys(actualModel.actionTypes).sort(), Object.keys(expected.actionTypes).sort());
  const lossCodes = new Set(projA.lossDeclarations.map((l) => l.code));
  assert.ok(lossCodes.has(':cid-kind-brand-in-metadata'), 'must declare :cid/data-root metadata erasure on rootCid');
  assert.ok(lossCodes.has(':runtime-authority-outside-snapshot'), 'must declare Data != Authority on actions');

  // Kotobase selective index policy & optimization metadata (:index-roles, :key-visibility, :storage-tier, :temporal-mode)
  assert.equal(projA.indexPolicy.eavt, true);
  assert.equal(projA.indexPolicy.aevt, false);
  assert.ok(projA.indexPolicy.avetAttrs.includes(':awai-fs/pack-id'));
  assert.ok(projA.indexPolicy.vaetAttrs.includes(':awai-fs/root-cid'));
  assert.equal(projA.optimizationPlan.recommendedComparator, ':opaque-unordered');
  assert.ok(projA.optimizationPlan.opaqueKeyAttrs.includes(':awai-fs/owner-did'));
  assert.equal(projA.optimizationPlan.storageTierByConstruct[':awai-fs/PrivateForestRoot'], ':hot-ssd');
  assert.equal(projA.optimizationPlan.temporalModeByConstruct[':awai-fs/PrivateForestRoot'], ':bitemporal');

  // Round-trip real Awai FS rows through BOTH legacy OntologyStore and SnapshotV2OntologyStore!
  const v2Store = new SnapshotV2OntologyStore(actualModel);
  const c1 = v2Store.commit([
    {
      type: 'addObject',
      objectType: 'PrivateForestRoot',
      row: {
        rootObjectId: 'root-001',
        ownerDid: 'did:key:z6MkAwaiOwner001',
        wnfsSpecVersion: '0.3.0',
        cidHash: 'sha2-256',
        rootCid: 'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
        nonceBytes: 24,
        blockCount: 128,
        sealedAt: '2026-12-15T00:00:00Z',
      },
    },
    {
      type: 'addObject',
      objectType: 'CiphertextPack',
      row: {
        packId: 'pack-001',
        rootObjectId: 'root-001',
        carVersion: 'carv1',
        cidHash: 'sha2-256',
        blockCount: 64,
        byteLength: 524288,
        maxBlockPlaintextBytes: 65536,
        verified: true,
        recordedAt: '2026-12-15T00:01:00Z',
      },
    },
    {
      type: 'addLink',
      linkType: 'root-ciphertext-packs',
      sourceType: 'CiphertextPack',
      sourcePrimaryKey: 'pack-001',
      targetType: 'PrivateForestRoot',
      targetPrimaryKey: 'root-001',
    },
  ]);
  assert.equal(c1.committed, true);
  assert.ok(c1.commitCid && c1.manifestCid);
  assert.equal(v2Store.get('CiphertextPack', 'pack-001')?.byteLength, 524288);
  assert.equal(v2Store.links('root-ciphertext-packs').length, 1);

  const legacyStore = new OntologyStore(actualModel);
  legacyStore.commit([
    {
      type: 'addObject',
      objectType: 'PrivateForestRoot',
      row: v2Store.get('PrivateForestRoot', 'root-001')!,
    },
  ]);
  assert.equal(legacyStore.get('PrivateForestRoot', 'root-001')?.nonceBytes, 24);
});

test('Real kotoba/oac/v1 Migration Pilot #2: storage-formats.kotoba exact parity with examples/storage-formats/spec.json + SnapshotV2OntologyStore round-trip', () => {
  const source = readFixture('storage-formats.kotoba');
  const spec = readJson<{
    id: string;
    objectTypes: Array<{ id: string; name: string; key: string[]; attributes: Record<string, string> }>;
    joinMappings: Array<{ name: string; leftType: string; leftKey: string; rightType: string; rightKey: string }>;
    facts: Array<Record<string, unknown>>;
    connectors: Array<{ id: string; objectType: string }>;
  }>('examples/storage-formats/spec.json');

  const proj = projectOacToSnapshotV2(source, { id: 'storage-formats' });
  const model = proj.ontologyModel;

  // Exact ObjectType, PrimaryKey, and Attribute parity against spec.json
  const expectedTypeIds = spec.objectTypes.map((t) => t.id).sort();
  assert.deepEqual(Object.keys(model.objectTypes).sort(), expectedTypeIds);

  for (const expType of spec.objectTypes) {
    const actType = model.objectTypes[expType.id];
    assert.ok(actType, `missing objectType ${expType.id}`);
    assert.equal(actType.primaryKey, expType.key[0], `${expType.id}.primaryKey mismatch`);
    assert.deepEqual(
      Object.keys(actType.properties).sort(),
      Object.keys(expType.attributes).sort(),
      `${expType.id} properties mismatch`,
    );
    for (const [attrName, attrType] of Object.entries(expType.attributes)) {
      assert.equal(actType.properties[attrName].dataType.type, attrType);
    }
  }

  // Exact joinMapping -> Link parity + n-ary loss declaration on 3-role `device_filesystem`
  assert.equal(model.links.length, spec.joinMappings.length);
  for (const jm of spec.joinMappings) {
    const link = model.links.find((l) => l.apiName === jm.name);
    assert.ok(link, `missing projected joinMapping link ${jm.name}`);
    assert.equal(link.sourceType, jm.leftType);
    assert.equal(link.targetType, jm.rightType);
    assert.equal(link.sourceKey, jm.leftKey);
    assert.equal(link.targetKey, jm.rightKey);
  }
  assert.ok(
    proj.lossDeclarations.some((l) => l.code === ':n-ary-roles-projected-to-binary'),
    '3-role device_filesystem relation must declare explicit :n-ary-roles-projected-to-binary loss',
  );

  // Round-trip actual facts from examples/storage-formats/spec.json through SnapshotV2OntologyStore!
  const connectorToType = new Map(spec.connectors.map((c) => [c.id, c.objectType]));
  const store = new SnapshotV2OntologyStore(model);
  const edits = spec.facts.map((fact) => {
    const objectType = connectorToType.get(String(fact.connectorId))!;
    const allowed = new Set(Object.keys(model.objectTypes[objectType].properties));
    const row: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fact)) {
      if (allowed.has(k)) row[k] = v;
    }
    return { type: 'addObject' as const, objectType, row };
  });
  const res = store.commit(edits);
  assert.equal(res.committed, true);
  assert.equal(store.all('filesystem').length, 4);
  assert.equal(store.all('storage_device').length, 2);
  assert.equal(store.get('storage_device', 'Extreme SSD')?.fs, 'ExFAT');
  assert.equal(store.get('filesystem', 'APFS')?.mac_rw, 'read-write');
});

test('Real kotoba/oac/v1 Migration Pilot #3: yataverse-architecture.kotoba exact parity with examples/yataverse-architecture/yataverse-architecture.model.json + SnapshotV2OntologyStore round-trip', () => {
  const source = readFixture('yataverse-architecture.kotoba');
  const expected = readJson<OntologyModel>('examples/yataverse-architecture/yataverse-architecture.model.json');

  const proj = projectOacToSnapshotV2(source, { id: 'yataverse-architecture' });
  const actual = proj.ontologyModel;

  // All 5 objectTypes + primaryKey + titleProperty + every property & type
  assert.deepEqual(Object.keys(actual.objectTypes).sort(), Object.keys(expected.objectTypes).sort());
  for (const [typeName, expType] of Object.entries(expected.objectTypes)) {
    const actType = actual.objectTypes[typeName];
    assert.ok(actType);
    assert.equal(actType.primaryKey, expType.primaryKey);
    assert.equal(actType.titleProperty, expType.titleProperty);
    assert.deepEqual(Object.keys(actType.properties).sort(), Object.keys(expType.properties).sort());
    for (const [propName, expProp] of Object.entries(expType.properties)) {
      assert.equal(
        actType.properties[propName].dataType.type,
        expProp.dataType.type,
        `${typeName}.${propName} type mismatch`,
      );
    }
  }

  // Exact parity on all 12 bidirectional links!
  assert.equal(actual.links.length, 12);
  assert.deepEqual(
    actual.links.map(normalizeLinkSignature).sort(),
    expected.links.map(normalizeLinkSignature).sort(),
  );

  // Selective index policy + Arrow column schema verify int32 zone-maps & CSR relations
  assert.ok(proj.indexPolicy.avetAttrs.includes(':yva/sequence'));
  assert.ok(proj.indexPolicy.avetAttrs.includes(':yva/value'));
  assert.equal(proj.optimizationPlan.csrRelationAttrs.length, 6);
  const seqCol = proj.columnSchema.find((c) => c.columnName === 'sequence')!;
  assert.deepEqual(seqCol.arrowType, { kind: 'int32' });
  assert.equal(seqCol.zoneMapEnabled, true);

  // Round-trip through SnapshotV2OntologyStore + historical checkout
  const store = new SnapshotV2OntologyStore(actual);
  const c1 = store.commit([
    {
      type: 'addObject',
      objectType: 'YataverseSource',
      row: {
        sourceId: 'src-k984',
        label: 'KOTOBA-984',
        url: 'https://github.com/network-awai/app-itonami-yataverse',
        revision: 'ca8e52af',
      },
    },
    {
      type: 'addObject',
      objectType: 'YataverseComponent',
      row: {
        componentId: 'cmp-snapshot-v2',
        label: 'Snapshot v2 Engine',
        layer: 'bytes-plane',
        summary: 'CARv2 0x0401 paged multi-view snapshot store',
        sourceId: 'src-k984',
      },
    },
    {
      type: 'addObject',
      objectType: 'YataverseMetric',
      row: {
        metricId: 'met-proj-speedup',
        label: 'Column DAG Projection Speedup',
        value: 23,
        unit: 'x',
        kind: 'benchmark',
        scope: 'snapshot-v2',
        componentId: 'cmp-snapshot-v2',
        sourceId: 'src-k984',
      },
    },
  ]);
  assert.equal(c1.committed, true);
  const checkedOut = store.checkout(c1.commitCid!);
  assert.equal(checkedOut.get('YataverseMetric', 'met-proj-speedup')?.value, 23);
  assert.equal(checkedOut.get('YataverseComponent', 'cmp-snapshot-v2')?.layer, 'bytes-plane');
});
