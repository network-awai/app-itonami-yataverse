import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { OntologyModel } from '../../src/osdk/model.mts';
import {
  LOGICAL_COMMIT_V1_SCHEMA,
  LOGICAL_COMMIT_V2_SCHEMA,
  SnapshotV2Error,
  SnapshotV2OntologyStore,
  projectOacToSnapshotV2,
  type LegacyObjectsSnapshot,
} from '../../src/snapshot-v2/index.mts';
import {
  loadSnapshotV2StoreFromDir,
  saveSnapshotV2StoreToDir,
} from '../../src/snapshot-v2/fs-persistence.mts';

const OAC_STORE_MODULE = `
(ontology yataverse.store.demo
  (:version 1)
  (:schema-version "kotoba/oac/v1")
  (:iri-base "https://kotoba-lang.org/ns/demo#")

  (class :demo/Service
    (:extends [])
    (:implements [])
    (:identity-kind :kotoba/I64)
    (:required [:demo/name :demo/byte-size])
    (:optional [:demo/tags :demo/active])
    (:meaning "Managed service entity"))

  (property :demo/name
    (:domain :demo/Service)
    (:range :kotoba/String)
    (:cardinality :one)
    (:index true)
    (:meaning "Service name"))

  (property :demo/byte-size
    (:domain :demo/Service)
    (:range :kotoba/I64)
    (:cardinality :one)
    (:index true)
    (:meaning "Artifact size in bytes"))

  (property :demo/tags
    (:domain :demo/Service)
    (:range :kotoba/String)
    (:cardinality :many)
    (:meaning "Service labels"))

  (property :demo/active
    (:domain :demo/Service)
    (:range :kotoba/Bool)
    (:cardinality :one)
    (:meaning "Active flag"))

  (relation :demo/calls
    (:domain :demo/Service)
    (:range :demo/Service)
    (:cardinality :many-to-many)
    (:direction :directed)
    (:roles {:caller :demo/Service :callee :demo/Service})
    (:meaning "Service call edge"))
)
`;

test('SnapshotV2OntologyStore: CRUD, validateOnly dry-run, links, & time-travel checkout with CID verification', () => {
  const projected = projectOacToSnapshotV2(OAC_STORE_MODULE);
  const store = new SnapshotV2OntologyStore(projected.ontologyModel, {
    lossDeclarations: projected.lossDeclarations,
  });

  // 1. validateOnly dry-run validates edits without mutating store or creating commits
  const dryRun = store.commit(
    [
      {
        type: 'addObject',
        objectType: 'Service',
        row: { eid: 1, name: 'gateway', byteSize: 1024, tags: ['edge'], active: true },
      },
    ],
    { validateOnly: true },
  );
  assert.equal(dryRun.committed, false);
  assert.equal(dryRun.validateOnly, true);
  assert.equal(dryRun.changes.length, 1);
  assert.equal(store.count(), 0);
  assert.equal(store.getBranchHead('main'), null);

  // 2. Commit 1: add two services + link
  const c1 = store.commit([
    {
      type: 'addObject',
      objectType: 'Service',
      row: { eid: 1, name: 'gateway', byteSize: 1024, tags: ['edge'], active: true },
    },
    {
      type: 'addObject',
      objectType: 'Service',
      row: { eid: 2, name: 'ledger', byteSize: 4096, tags: ['core'], active: true },
    },
    {
      type: 'addLink',
      linkType: 'calls',
      sourceType: 'Service',
      sourcePrimaryKey: 1,
      targetType: 'Service',
      targetPrimaryKey: 2,
    },
  ]);
  assert.equal(c1.committed, true);
  assert.ok(c1.commitCid);
  assert.ok(c1.manifestCid);
  assert.equal(store.commitDag.commits.get(c1.commitCid!)?.schema, LOGICAL_COMMIT_V1_SCHEMA);
  assert.equal(store.get('Service', 1)?.name, 'gateway');
  assert.equal(store.links('calls').length, 1);

  // 3. Commit 2: modify object & delete link
  const c2 = store.commit([
    {
      type: 'modifyObject',
      objectType: 'Service',
      primaryKey: 1,
      values: { name: 'gateway-v2', byteSize: 2048 },
    },
    {
      type: 'deleteLink',
      linkType: 'calls',
      sourceType: 'Service',
      sourcePrimaryKey: 1,
      targetType: 'Service',
      targetPrimaryKey: 2,
    },
  ]);
  assert.equal(store.get('Service', 1)?.name, 'gateway-v2');
  assert.equal(store.links('calls').length, 0);

  // 4. Commit 3: delete object 2
  const c3 = store.commit([{ type: 'deleteObject', objectType: 'Service', primaryKey: 2 }]);
  assert.equal(store.count(), 1);
  assert.equal(store.get('Service', 2), undefined);

  // 5. Time-travel checkout(c1) & checkout(c2) open exact verified historical CARv2 packs
  const hist1 = store.checkout(c1.commitCid!);
  assert.equal(hist1.manifestCid, c1.manifestCid);
  assert.equal(hist1.get('Service', 1)?.name, 'gateway');
  assert.equal(hist1.get('Service', 2)?.name, 'ledger');
  assert.equal(hist1.links('calls').length, 1);
  assert.equal(hist1.snapshotReader.manifestCid, c1.manifestCid);
  assert.equal(hist1.snapshotReader.pointLookup(1n)?.entity.name, 'gateway');

  const hist2 = store.checkout(c2.commitCid!);
  assert.equal(hist2.get('Service', 1)?.name, 'gateway-v2');
  assert.equal(hist2.get('Service', 2)?.name, 'ledger');
  assert.equal(hist2.links('calls').length, 0);

  const hist3 = store.checkout(c3.commitCid!);
  assert.equal(hist3.all('Service').length, 1);
});

test('SnapshotV2OntologyStore: branches, additive schema evolution, and deterministic logical-commit/v2 merge', () => {
  const projected = projectOacToSnapshotV2(OAC_STORE_MODULE);
  const store = new SnapshotV2OntologyStore(projected.ontologyModel);

  store.commit([
    {
      type: 'addObject',
      objectType: 'Service',
      row: { eid: 1, name: 'alpha', byteSize: 512, tags: ['base'], active: true },
    },
  ]);

  // Create two concurrent scenario branches from main
  store.createBranch('scenario-a');
  store.createBranch('scenario-b');

  // Branch A evolves schema additively (adds `region` property) & updates Service(1)
  const modelA: OntologyModel = structuredClone(store.getBranchModel('scenario-a'));
  modelA.objectTypes.Service.properties.region = {
    dataType: { type: 'string' },
    displayName: 'region',
  };
  store.evolveSchemaOnBranch('scenario-a', modelA, { evolutionKind: 'additive' });
  store.commitOnBranch('scenario-a', [
    {
      type: 'modifyObject',
      objectType: 'Service',
      primaryKey: 1,
      values: { region: 'ap-northeast-1', tags: ['base', 'tokyo'] },
    },
  ]);

  // Branch B evolves schema additively (adds `Deployment` class) & adds a Deployment + tag on Service(1)
  const modelB: OntologyModel = structuredClone(store.getBranchModel('scenario-b'));
  modelB.objectTypes.Deployment = {
    apiName: 'Deployment',
    displayName: 'Deployment',
    pluralDisplayName: 'Deployments',
    primaryKey: 'deployId',
    titleProperty: 'deployId',
    status: 'ACTIVE',
    visibility: 'NORMAL',
    properties: {
      deployId: { dataType: { type: 'string' }, displayName: 'deployId' },
      replicas: { dataType: { type: 'integer' }, displayName: 'replicas' },
    },
  };
  store.evolveSchemaOnBranch('scenario-b', modelB, { evolutionKind: 'additive' });
  store.commitOnBranch('scenario-b', [
    {
      type: 'modifyObject',
      objectType: 'Service',
      primaryKey: 1,
      values: { tags: ['base', 'canary'] },
    },
    {
      type: 'addObject',
      objectType: 'Deployment',
      row: { deployId: 'dep-01', replicas: 3 },
    },
  ]);

  // Merge scenario-b into scenario-a via logical-commit/v2!
  const merged = store.mergeBranches('scenario-a', 'scenario-b');
  const mergeCommit = store.commitDag.commits.get(merged.commitCid);
  assert.equal(mergeCommit?.schema, LOGICAL_COMMIT_V2_SCHEMA);
  assert.equal(mergeCommit?.parents.length, 2);

  // Merged model has BOTH `Service.region` and `Deployment` class!
  assert.ok(merged.mergedModel.objectTypes.Service.properties.region);
  assert.ok(merged.mergedModel.objectTypes.Deployment);

  // Merged data has BOTH branch A `region`, branch B `Deployment`, AND set-union of `tags`!
  const svc1 = store.get('Service', 1, 'scenario-a');
  assert.equal(svc1?.region, 'ap-northeast-1');
  assert.deepEqual([...(svc1?.tags as string[])].sort(), ['base', 'canary', 'tokyo']);
  assert.equal(store.get('Deployment', 'dep-01', 'scenario-a')?.replicas, 3);
});

test('SnapshotV2OntologyStore: lossless legacy objects.json import/export & atomic immutable CARv2 disk persistence', () => {
  const makerStyleModel: OntologyModel = {
    id: 'maker-demo',
    apiName: 'maker-demo',
    rid: 'ri.ontology.yataverse.ontology.maker-demo',
    displayName: 'Maker Demo',
    description: 'Maker-compatible ontology model',
    source: {
      label: 'demo',
      path: 'demo/ontology.ts',
      sha256: 'abc123',
      makerVersion: '0.94.0',
      irSha256: 'def456',
      matchesFolderIr: true,
    },
    objectTypes: {
      Task: {
        apiName: 'Task',
        displayName: 'Task',
        pluralDisplayName: 'Tasks',
        primaryKey: 'taskId',
        titleProperty: 'title',
        status: 'ACTIVE',
        visibility: 'NORMAL',
        properties: {
          taskId: { dataType: { type: 'string' } },
          title: { dataType: { type: 'string' } },
          priority: { dataType: { type: 'integer' } },
          done: { dataType: { type: 'boolean' } },
          budget: { dataType: { type: 'decimal', precision: 10, scale: 2 } },
        },
      },
    },
    links: [],
    actionTypes: {},
  };

  const legacyInput: LegacyObjectsSnapshot = {
    ontology: 'maker-demo',
    source: 'abc123',
    seq: 17,
    objects: {
      Task: [
        { taskId: 't-1', title: 'Ship Phase 4', priority: 1, done: false, budget: '1250.50' },
        { taskId: 't-2', title: 'Verify CARv2', priority: 2, done: true, budget: '500.00' },
      ],
    },
  };

  const store = new SnapshotV2OntologyStore(makerStyleModel);
  // Mismatched ontology id fails closed
  assert.throws(
    () => store.importLegacyObjectsSnapshot({ ...legacyInput, ontology: 'wrong-id' }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':store/ontology-mismatch',
  );

  const imported = store.importLegacyObjectsSnapshot(legacyInput);
  assert.equal(imported.committed, true);
  assert.equal(imported.seq, 17);
  const exported = store.exportLegacyObjectsSnapshot();
  assert.deepEqual(exported, legacyInput);

  // Atomic disk persistence: write-once immutable CARv2 packs + atomic heads.json + full reload verification
  const tempDir = mkdtempSync(path.join(tmpdir(), 'yataverse-snapv2-store-'));
  try {
    const save1 = saveSnapshotV2StoreToDir(store, tempDir);
    assert.equal(save1.packsWritten, 1);
    assert.equal(save1.commitsWritten, 1);

    const firstPackPath = path.join(tempDir, 'packs', `${imported.manifestCid!}.car`);
    const packBytesBefore = readFileSync(firstPackPath);
    const statBefore = statSync(firstPackPath);

    // Add another commit and save again: sealed first CARv2 pack MUST NOT be rewritten!
    store.commit([
      {
        type: 'modifyObject',
        objectType: 'Task',
        primaryKey: 't-1',
        values: { done: true },
      },
    ]);
    const save2 = saveSnapshotV2StoreToDir(store, tempDir);
    assert.equal(save2.packsWritten, 1, 'only the new pack is written; prior pack stays untouched');
    assert.deepEqual(readFileSync(firstPackPath), packBytesBefore);
    assert.equal(statSync(firstPackPath).ino, statBefore.ino);

    // Reload from disk and verify current + historical state
    const reloaded = loadSnapshotV2StoreFromDir(makerStyleModel, tempDir);
    assert.equal(reloaded.get('Task', 't-1')?.done, true);
    assert.equal(reloaded.get('Task', 't-2')?.title, 'Verify CARv2');
    const histReload = reloaded.checkout(imported.commitCid!);
    assert.equal(histReload.get('Task', 't-1')?.done, false);

    // 1-bit tamper on a persisted CARv2 pack data block on disk MUST fail closed on reload!
    const tampered = packBytesBefore.slice();
    tampered[Math.floor(tampered.length / 2)] ^= 0x01;
    writeFileSync(firstPackPath, tampered);
    assert.throws(
      () => loadSnapshotV2StoreFromDir(makerStyleModel, tempDir),
      (err: unknown) => err instanceof SnapshotV2Error,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('SnapshotV2OntologyStore: cold disk reload & checkout roundtrip for BigInt :many links and I64 PKs (AWAI-4482 regression)', () => {
  const projected = projectOacToSnapshotV2(OAC_STORE_MODULE);
  const store = new SnapshotV2OntologyStore(projected.ontologyModel, {
    lossDeclarations: projected.lossDeclarations,
  });

  // Commit 1: add I64-keyed Service objects + :many link datoms (encoded as CBOR integers -> decoded as BigInt on reload)
  const c1 = store.commit([
    {
      type: 'addObject',
      objectType: 'Service',
      row: { eid: 1, name: 'edge-gateway', byteSize: 2048, tags: ['edge', 'b2'], active: true },
    },
    {
      type: 'addObject',
      objectType: 'Service',
      row: { eid: 2, name: 'compactor', byteSize: 4096, tags: ['core'], active: true },
    },
    {
      type: 'addObject',
      objectType: 'Service',
      row: { eid: 3, name: 'ledger', byteSize: 8192, tags: ['audit'], active: true },
    },
    {
      type: 'addLink',
      linkType: 'calls',
      sourceType: 'Service',
      sourcePrimaryKey: 1,
      targetType: 'Service',
      targetPrimaryKey: 2,
    },
    {
      type: 'addLink',
      linkType: 'calls',
      sourceType: 'Service',
      sourcePrimaryKey: 2,
      targetType: 'Service',
      targetPrimaryKey: 3,
    },
  ]);

  // Commit 2: add another link and verify both commits survive DAG-CBOR BigInt replay on cold disk reload
  const c2 = store.commit([
    {
      type: 'addLink',
      linkType: 'calls',
      sourceType: 'Service',
      sourcePrimaryKey: 1,
      targetType: 'Service',
      targetPrimaryKey: 3,
    },
  ]);

  const tempDir = mkdtempSync(path.join(tmpdir(), 'yataverse-snapv2-bigint-links-'));
  try {
    saveSnapshotV2StoreToDir(store, tempDir);

    // Cold reload triggers reconstructStateAtCommit() on CBOR-decoded BigInt link datoms (:many)
    const reloaded = loadSnapshotV2StoreFromDir(projected.ontologyModel, tempDir);
    assert.equal(reloaded.links('calls').length, 3);
    assert.deepEqual(
      reloaded
        .links('calls')
        .map((l) => `${String(l.sourcePrimaryKey)}->${String(l.targetPrimaryKey)}`)
        .sort(),
      ['1->2', '1->3', '2->3'],
    );

    // Historical checkout on commit 1 also replays BigInt :many link datoms cleanly without TypeError
    const atC1 = reloaded.checkout(c1.commitCid!);
    assert.equal(atC1.links('calls').length, 2);

    // Branch creation from reloaded commit & link retraction against BigInt-restored link must match keys
    reloaded.createBranch('after-reload', c2.commitCid!);
    reloaded.commitOnBranch('after-reload', [
      {
        type: 'deleteLink',
        linkType: 'calls',
        sourceType: 'Service',
        sourcePrimaryKey: 1,
        targetType: 'Service',
        targetPrimaryKey: 3,
      },
    ]);
    assert.equal(reloaded.links('calls', 'after-reload').length, 2);

    // Save retracted branch & reload a second time to verify BigInt add+retract canonical key parity
    saveSnapshotV2StoreToDir(reloaded, tempDir);
    const reloaded2 = loadSnapshotV2StoreFromDir(projected.ontologyModel, tempDir);
    assert.deepEqual(
      reloaded2
        .links('calls', 'after-reload')
        .map((l) => `${String(l.sourcePrimaryKey)}->${String(l.targetPrimaryKey)}`)
        .sort(),
      ['1->2', '2->3'],
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
