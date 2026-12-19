import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { applyOverlayToTables, buildOntologySnapshot, projectTables } from '../../src/ontology.mts';
import { carObjectSetSchema } from '../../src/osdk/car-object-sets.mts';
import { SCENARIO_RID_PREFIX } from '../../src/osdk/scenario-wire.mts';
import { restoreSavedLinks, restoreScenarioLinks } from '../../worker/src/foundry-saved-links.mts';
import { WorkerStagedTransaction } from '../../worker/src/foundry-staged-actions.mts';
import { readPrivateOntologySnapshot } from '../../worker/src/foundry-private-snapshots.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../../worker/src/ontology.mts';
import { carReader, privateCarFixture } from '../foundry/private-ontology-car-fixture.mts';

const types = ['Job', 'Person'];
const snapshot = buildOntologySnapshot({
  id: 'saved-fks', connectors: types.map(id => ({ id, objectType: id })),
  objectTypes: [
    { id: 'Job', key: ['id'], attributes: { id: 'string', owner: 'string', title: 'string' } },
    { id: 'Person', key: ['id'], attributes: { id: 'string' } },
  ],
  relations: [
    { rid: 'assignment', sourceObjectType: 'Job', sourceRelationApiName: 'assignedTo', targetObjectType: 'Person',
      targetRelationApiName: 'jobs', backingObjectType: 'Job', sourceKeyColumn: 'id', targetKeyColumn: 'owner' },
    { rid: 'watch', sourceObjectType: 'Job', sourceRelationApiName: 'watchers', targetObjectType: 'Person',
      targetRelationApiName: 'watched', links: [] },
  ],
  facts: [{ connectorId: 'Job', id: 'j', owner: 'a', title: 'first' }, { connectorId: 'Job', id: 'k', owner: 'a', title: 'other' },
    { connectorId: 'Person', id: 'a' }, { connectorId: 'Person', id: 'b' }],
});
const schema = carObjectSetSchema({ apiName: 'test', rid: 'test', displayName: '', description: '' }, snapshot.registry, 500);
const { model } = schema;
const { store } = schema.view(projectTables(snapshot)).context;
const add = { type: 'addLink', relationRid: 'assignment', sourceKey: 'j', targetKey: 'b' } as const;
const old = { ...add, targetKey: 'a' };
const remove = { ...old, type: 'deleteLink' } as const;
const watch = { ...add, relationRid: 'watch' };
const other = { ...add, sourceKey: 'k' };
const row = { type: 'modifyObject', objectType: 'Job', primaryKey: 'j', values: { owner: 'b' } } as const;
const layer = { basisCid: snapshot.basisCid, expiresAt: Date.now() + 120000, baseLinkEdits: [remove, add] };

test('old unordered assignments resolve once per owner and never guess between competing additions', () => {
  for (const move of [[add, remove], [remove, add]]) {
    assert.deepEqual(restoreSavedLinks(model, move, () => store).edits, [row]);
  }
  for (const ambiguous of [[add, old], [old, add]]) {
    assert.throws(() => restoreSavedLinks(model, ambiguous, () => store),
      { status: 409, errorName: 'OntologyLinkAssignmentConflict' });
  }
  assert.deepEqual(restoreSavedLinks(model, [{ ...add, targetKey: 'missing' }], () => store).edits, []);
  assert.deepEqual(restoreSavedLinks(model, [{ ...remove, targetKey: 'b' }], () => store).edits, []);
  const saved = [remove, add, other, watch];
  const result = restoreSavedLinks(model, saved, () => store);
  assert.deepEqual(result.links, [watch]);
  assert.deepEqual(result.retainedAfter([{ ...row, values: { title: 'next' } }]), saved);
  assert.deepEqual(result.retainedAfter([row]), [other, watch]);
  assert.deepEqual(result.retainedAfter([{ type: 'deleteObject', objectType: 'Job', primaryKey: 'j' }]), [other, watch]);
  assert.equal(store.get('Job', 'j')!.owner, 'a');
});

test('scenario base, scenario delta and staged edits use distinct layers', async () => {
  const basis = restoreScenarioLinks(snapshot, undefined, { ...layer, linkEdits: [old, watch] });
  assert.deepEqual(basis.baseEdits, [row]);
  assert.deepEqual(basis.edits, [{ ...row, values: { owner: 'a' } }]);
  assert.deepEqual(basis.linkEdits, [watch]);
  const { context } = schema.view(applyOverlayToTables(snapshot, { edits: basis.baseEdits }));
  const tx = new WorkerStagedTransaction();
  const saved = { revision: 'pinned', linkEdits: layer.baseLinkEdits, edits: [] };
  await tx.stage(async () => ({ context: tx.observe(context, saved), saved }), () => [old], async () => {}, () => true);
  const result = tx.prepareCommit(context, saved);
  assert.deepEqual(result.edits, basis.edits);
  assert.deepEqual(result.linkEdits, []);
  assert.deepEqual(restoreSavedLinks(model, saved.linkEdits, () => store).retainedAfter(result.edits), []);
});

test('a private scenario restores old edges before applying row and property grants', async () => {
  const ontologyRid = 'ri.ontology.main.ontology.' + randomUUID();
  const fixture = await privateCarFixture(ontologyRid, snapshot);
  const rid = SCENARIO_RID_PREFIX + randomUUID();
  const state = { ...layer, revision: randomUUID() };
  for (const [showField, showPeer] of [[true, true], [true, false], [false, true]]) {
    const rows = [{ objectType: 'Job', primaryKey: 'j', properties: showField ? ['owner'] : [] }];
    if (showPeer) rows.push({ objectType: 'Person', primaryKey: 'b', properties: [] });
    const reader = { ...carReader, view: { rows: [] }, scenarios: { [rid]: { revision: state.revision, view: { rows } } } };
    const env = { ...fixture.configuration, FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [snapshot.basisCid]: [reader] }) };
    const scoped = await readPrivateOntologySnapshot(env, snapshot.basisCid, { ...carReader, ontologyRid },
      () => ({ getPrivateOntologyCar: async () => new Response(fixture.encrypted) }),
      async response => new Uint8Array(await response.arrayBuffer()), WORKER_SNAPSHOT_LIMITS, undefined, { rid, state });
    assert.ok(scoped && 'accessViewLinkEdits' in scoped);
    assert.deepEqual(scoped.accessViewLinkEdits, []);
    const { context } = schema.view(scoped.tables);
    const job = context.store.get('Job', 'j')!;
    assert.equal(job.owner, showField ? 'b' : undefined);
    assert.deepEqual(context.followLink!(model.links[0], job).map(person => person.id), showField && showPeer ? ['b'] : []);
  }
});
