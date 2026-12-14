import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CidLink,
  CommitDagStore,
  KOTOBASE_MERGE_POLICY_V1,
  LOGICAL_COMMIT_V1_SCHEMA,
  LOGICAL_COMMIT_V2_SCHEMA,
  SCHEMA_DESCRIPTOR_V1,
  SnapshotV2Error,
  classifySchemaEvolution,
  encodeDagCborBlock,
  encodeRawBlock,
  encodeUtf8,
  mergeCommits,
  type SchemaDescriptor,
} from '../../src/snapshot-v2/index.mts';

function baseSchema(): SchemaDescriptor {
  return {
    schema: SCHEMA_DESCRIPTOR_V1,
    id: 'kotoba.demo',
    classes: {
      Module: {
        primaryKey: 'eid',
        properties: {
          eid: { type: 'long', cardinality: ':one', optional: false },
          name: { type: 'string', cardinality: ':one', optional: false, indexed: true },
          tags: { type: 'array<string>', cardinality: ':many', optional: true },
        },
      },
    },
    relations: {
      'Module.dependsOn': { sourceType: 'Module', targetType: 'Module', cardinality: 'MANY' },
    },
  };
}

function assertCode(fn: () => unknown, code: string): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof SnapshotV2Error, `expected SnapshotV2Error(${code}), got ${String(err)}`);
    assert.equal(err.code, code);
    return true;
  });
}

test('Commit DAG: kotobase.logical-commit/v1 preserves identity without optional view roots & accepts typed view roots', () => {
  const dagA = new CommitDagStore();
  const dagB = new CommitDagStore();

  const cA = dagA.createCommitV1({
    epoch: 1n,
    author: 'agent-a',
    message: 'root commit',
    datoms: [{ e: 'Module:1', a: 'name', v: 'alpha', cardinality: ':one', added: true }],
  });
  const cB = dagB.createCommitV1({
    epoch: 1n,
    author: 'agent-a',
    message: 'root commit',
    datoms: [{ e: 'Module:1', a: 'name', v: 'alpha', cardinality: ':one', added: true }],
  });
  assert.equal(cA.commit.schema, LOGICAL_COMMIT_V1_SCHEMA);
  assert.equal(cA.commitCid, cB.commitCid, 'identical v1 commits must hash identically');
  assert.equal(cA.commit.prolly_root, undefined);

  // Child v1 commit attaching optional additive view roots
  const sReg = dagA.registerSchema(baseSchema());
  const fakeRoot = new CidLink(encodeRawBlock(encodeUtf8('view-root')).cid, ':cid/data-root');
  const child = dagA.createCommitV1({
    parentCid: cA.commitCid,
    message: 'attach snapshot/v2 roots',
    viewRoots: {
      oac_schema_cid: sReg.link,
      prolly_root: fakeRoot,
      column_root: fakeRoot,
      csr_root: fakeRoot,
      snapshot_v2_manifest_cid: fakeRoot,
    },
  });
  assert.equal(child.commit.epoch, 2n);
  assert.equal(child.commit.parents.length, 1);
  assert.equal(child.commit.oac_schema_cid?.cid, sReg.cid);
  assert.equal(child.commit.snapshot_v2_manifest_cid?.cid, fakeRoot.cid);
});

test('Commit DAG: kotobase.logical-commit/v2 deterministic merge with :one LWW (epoch, commitCid) & :many set-union', () => {
  const dag = new CommitDagStore();
  const s0 = dag.registerSchema(baseSchema());

  const root = dag.createCommitV1({
    viewRoots: { oac_schema_cid: s0.link },
    datoms: [
      { e: 'Module:1', a: 'name', v: 'v0', cardinality: ':one', added: true },
      { e: 'Module:1', a: 'tags', v: 'base', cardinality: ':many', added: true },
    ],
  });

  // Branch A advances to epoch 2, then epoch 3 (higher epoch for `owner` wins over branch B epoch 2!)
  const a1 = dag.createCommitV1({
    parentCid: root.commitCid,
    viewRoots: { oac_schema_cid: s0.link },
    datoms: [
      { e: 'Module:1', a: 'name', v: 'branch-a-e2', cardinality: ':one', added: true },
      { e: 'Module:1', a: 'tags', v: 'tag-a', cardinality: ':many', added: true },
    ],
  });
  const a2 = dag.createCommitV1({
    parentCid: a1.commitCid,
    viewRoots: { oac_schema_cid: s0.link },
    datoms: [
      { e: 'Module:1', a: 'owner', v: 'alice-epoch-3', cardinality: ':one', added: true },
    ],
  });

  // Branch B advances to epoch 2 with competing `name` (same epoch 2 -> commitCid tie-breaker!) and `owner` (epoch 2 < 3)
  const b1 = dag.createCommitV1({
    parentCid: root.commitCid,
    viewRoots: { oac_schema_cid: s0.link },
    datoms: [
      { e: 'Module:1', a: 'name', v: 'branch-b-e2', cardinality: ':one', added: true },
      { e: 'Module:1', a: 'owner', v: 'bob-epoch-2', cardinality: ':one', added: true },
      { e: 'Module:1', a: 'tags', v: 'tag-b', cardinality: ':many', added: true },
    ],
  });

  // Merge in BOTH argument orders with autoSortParents -> must produce identical commitCid & merged datoms!
  const mergeAB = mergeCommits(dag, [a2.commitCid, b1.commitCid], { autoSortParents: true, message: 'merge' });
  const mergeBA = mergeCommits(dag, [b1.commitCid, a2.commitCid], { autoSortParents: true, message: 'merge' });

  assert.equal(mergeAB.commit.schema, LOGICAL_COMMIT_V2_SCHEMA);
  assert.equal(mergeAB.commit.merge_policy, KOTOBASE_MERGE_POLICY_V1);
  assert.equal(mergeAB.commit.epoch, 4n); // 1 + max(3, 2)
  assert.equal(mergeAB.commitCid, mergeBA.commitCid, 'v2 merge must be commutative and deterministic');

  const ownerDatom = mergeAB.mergedDatoms.find((d) => d.e === 'Module:1' && d.a === 'owner');
  assert.equal(ownerDatom?.v, 'alice-epoch-3', 'higher epoch must win :one LWW');

  // Equal epoch 2 tie-breaker: higher commitCid wins deterministically
  const expectedNameWinner = a1.commitCid > b1.commitCid ? 'branch-a-e2' : 'branch-b-e2';
  const nameDatom = mergeAB.mergedDatoms.find((d) => d.e === 'Module:1' && d.a === 'name');
  assert.equal(nameDatom?.v, expectedNameWinner, 'equal-epoch :one tie must be broken by higher commitCid');

  // :many cardinality must perform deterministic set-union!
  const tags = mergeAB.mergedDatoms
    .filter((d) => d.e === 'Module:1' && d.a === 'tags')
    .map((d) => d.v)
    .sort();
  assert.deepEqual(tags, ['base', 'tag-a', 'tag-b']);
  assert.ok(mergeAB.conflicts.length >= 2);
});

test('Commit DAG: monotonic additive schema evolution across concurrent branches merges deterministically', () => {
  const dag = new CommitDagStore();
  const s0Desc = baseSchema();
  const s0 = dag.registerSchema(s0Desc);

  // Branch A evolves schema additively: adds optional `description` property and index on `tags`
  const sADesc: SchemaDescriptor = {
    ...s0Desc,
    classes: {
      ...s0Desc.classes,
      Module: {
        primaryKey: 'eid',
        properties: {
          ...s0Desc.classes.Module.properties,
          description: { type: 'string', cardinality: ':one', optional: true },
          tags: { ...s0Desc.classes.Module.properties.tags, indexed: true },
        },
      },
    },
  };
  const sA = dag.registerSchema(sADesc);
  assert.equal(classifySchemaEvolution(s0Desc, sADesc).kind, 'additive');
  dag.registerSchemaEvolution(s0.cid, sA.cid, 'additive');

  // Branch B evolves schema additively: relaxes `name` optionality + adds brand-new `Artifact` class
  const sBDesc: SchemaDescriptor = {
    ...s0Desc,
    classes: {
      ...s0Desc.classes,
      Module: {
        primaryKey: 'eid',
        properties: {
          ...s0Desc.classes.Module.properties,
          name: { ...s0Desc.classes.Module.properties.name, optional: true },
        },
      },
      Artifact: {
        primaryKey: 'id',
        properties: {
          id: { type: 'string', cardinality: ':one', optional: false },
          sha256: { type: 'string', cardinality: ':one', optional: false },
        },
      },
    },
  };
  const sB = dag.registerSchema(sBDesc);
  assert.equal(classifySchemaEvolution(s0Desc, sBDesc).kind, 'additive');
  dag.registerSchemaEvolution(s0.cid, sB.cid, 'additive');

  const c0 = dag.createCommitV1({ viewRoots: { oac_schema_cid: s0.link } });
  const cA = dag.createCommitV1({
    parentCid: c0.commitCid,
    viewRoots: { oac_schema_cid: sA.link },
    datoms: [{ e: 'Module:1', a: 'description', v: 'added on branch A', cardinality: ':one', added: true }],
  });
  const cB = dag.createCommitV1({
    parentCid: c0.commitCid,
    viewRoots: { oac_schema_cid: sB.link },
    datoms: [{ e: 'Artifact:a1', a: 'sha256', v: 'deadbeef', cardinality: ':one', added: true }],
  });

  const merged = mergeCommits(dag, [cA.commitCid, cB.commitCid], { autoSortParents: true });
  assert.ok(merged.mergedSchema);
  assert.ok(merged.mergedSchemaCid);
  assert.ok(merged.mergedSchema!.classes.Module.properties.description, 'merged schema keeps branch A new property');
  assert.equal(merged.mergedSchema!.classes.Module.properties.tags.indexed, true, 'merged schema keeps branch A index role');
  assert.equal(merged.mergedSchema!.classes.Module.properties.name.optional, true, 'merged schema keeps branch B relaxed optionality');
  assert.ok(merged.mergedSchema!.classes.Artifact, 'merged schema keeps branch B new class');
  assert.equal(merged.commit.oac_schema_cid?.cid, merged.mergedSchemaCid);
  assert.ok(merged.commit.schema_evolution_chain, 'merged commit links :schema-evolution-chain');
});

test('Commit DAG negative controls: breaking schema, forged epoch, unsorted parents, fan-in > 16, unrelated histories, cycle', () => {
  const dag = new CommitDagStore();
  const s0Desc = baseSchema();
  const s0 = dag.registerSchema(s0Desc);

  // 1. Breaking schema change (changing existing property type string -> long) refused fail-closed
  const sBreakType: SchemaDescriptor = {
    ...s0Desc,
    classes: {
      Module: {
        primaryKey: 'eid',
        properties: {
          ...s0Desc.classes.Module.properties,
          name: { type: 'long', cardinality: ':one', optional: false },
        },
      },
    },
  };
  const sBreak = dag.registerSchema(sBreakType);
  assert.equal(classifySchemaEvolution(s0Desc, sBreakType).kind, 'breaking');
  assertCode(
    () => dag.registerSchemaEvolution(s0.cid, sBreak.cid, 'additive'),
    ':commit/incompatible-schema-evolution',
  );

  // Even if recorded as breaking, merging a breaking branch fails closed!
  dag.registerSchemaEvolution(s0.cid, sBreak.cid, 'breaking');
  const root = dag.createCommitV1({ viewRoots: { oac_schema_cid: s0.link } });
  const cGood = dag.createCommitV1({ parentCid: root.commitCid, viewRoots: { oac_schema_cid: s0.link } });
  const cBadSchema = dag.createCommitV1({ parentCid: root.commitCid, viewRoots: { oac_schema_cid: sBreak.link } });
  assertCode(
    () => mergeCommits(dag, [cGood.commitCid, cBadSchema.commitCid], { autoSortParents: true }),
    ':commit/incompatible-schema-evolution',
  );

  // 2. Conflicting concurrent additive properties (same new property name with different types) -> fail-closed
  const sConflictA = dag.registerSchema({
    ...s0Desc,
    classes: {
      Module: {
        primaryKey: 'eid',
        properties: { ...s0Desc.classes.Module.properties, weight: { type: 'long', cardinality: ':one', optional: true } },
      },
    },
  });
  const sConflictB = dag.registerSchema({
    ...s0Desc,
    classes: {
      Module: {
        primaryKey: 'eid',
        properties: { ...s0Desc.classes.Module.properties, weight: { type: 'string', cardinality: ':one', optional: true } },
      },
    },
  });
  dag.registerSchemaEvolution(s0.cid, sConflictA.cid, 'additive');
  dag.registerSchemaEvolution(s0.cid, sConflictB.cid, 'additive');
  const cCA = dag.createCommitV1({ parentCid: root.commitCid, viewRoots: { oac_schema_cid: sConflictA.link } });
  const cCB = dag.createCommitV1({ parentCid: root.commitCid, viewRoots: { oac_schema_cid: sConflictB.link } });
  assertCode(
    () => mergeCommits(dag, [cCA.commitCid, cCB.commitCid], { autoSortParents: true }),
    ':commit/incompatible-schema-evolution',
  );

  // 3. Unsorted parents refused fail-closed when autoSortParents is false
  const sortedTwo = [cGood.commitCid, cCA.commitCid].sort();
  assertCode(
    () => mergeCommits(dag, [sortedTwo[1], sortedTwo[0]]),
    ':commit/unsorted-parents',
  );

  // 4. Fan-in > 16 parents refused fail-closed
  const branches17: string[] = [];
  for (let i = 0; i < 17; i++) {
    const c = dag.createCommitV1({
      parentCid: root.commitCid,
      message: `b-${i}`,
      viewRoots: { oac_schema_cid: s0.link },
    });
    branches17.push(c.commitCid);
  }
  assertCode(
    () => mergeCommits(dag, branches17, { autoSortParents: true }),
    ':commit/fan-in-exceeded',
  );

  // 5. Unrelated histories (no common ancestor) refused fail-closed
  const disjointRoot = dag.createCommitV1({ message: 'disjoint-root', viewRoots: { oac_schema_cid: s0.link } });
  assertCode(
    () => mergeCommits(dag, [cGood.commitCid, disjointRoot.commitCid], { autoSortParents: true }),
    ':commit/unrelated-histories',
  );

  // 6. Forged epoch (epoch != 1 + max(parent epochs)) refused fail-closed
  assertCode(
    () => dag.createCommitV1({ parentCid: root.commitCid, epoch: 99n }),
    ':commit/invalid-epoch',
  );
  const forgedBlock = encodeDagCborBlock({
    schema: LOGICAL_COMMIT_V2_SCHEMA,
    parents: sortedTwo.map((cid) => new CidLink(cid, ':cid/data-root')),
    epoch: 10n, // parents are epoch 2, so valid epoch is 3n!
    merge_policy: KOTOBASE_MERGE_POLICY_V1,
  });
  assertCode(
    () => dag.ingestVerifiedCommitBlock(forgedBlock.cid, forgedBlock.raw),
    ':commit/invalid-epoch',
  );

  // 7. Missing parent refused fail-closed
  const missingCid = encodeRawBlock(encodeUtf8('nonexistent-parent')).cid;
  assertCode(
    () => dag.createCommitV1({ parentCid: missingCid }),
    ':commit/missing-parent',
  );

  // 8. Cycle detection (synthetic corrupted DAG edge) refused fail-closed
  const cyclicDag = new CommitDagStore();
  const r1 = cyclicDag.createCommitV1({ message: 'r1' });
  const r2 = cyclicDag.createCommitV1({ parentCid: r1.commitCid, message: 'r2' });
  // Artificially inject cycle into in-memory map to verify assertAcyclic fails closed
  cyclicDag.commits.set(r1.commitCid, {
    ...r1.commit,
    parents: [new CidLink(r2.commitCid, ':cid/data-root')],
  });
  assertCode(() => cyclicDag.assertAcyclic(r2.commitCid), ':commit/cycle-detected');
});
