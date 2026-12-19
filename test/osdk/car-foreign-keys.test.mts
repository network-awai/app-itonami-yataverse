import assert from 'node:assert/strict';
import test from 'node:test';
import { carObjectSetSchema, type SnapshotRegistry } from '../../src/osdk/car-object-sets.mts';
import { linkTypeSide } from '../../src/osdk/object-wire.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { stageCarScenarioEdits } from '../../worker/src/foundry-scenario-actions.mts';
import { requireNestedEdit, transactionEdits } from '../../worker/src/foundry-staged-actions.mts';

const relation = {
  rid: 'assignment', sourceObjectType: 'Task', targetObjectType: 'Person',
  sourceRelationApiName: 'owner', targetRelationApiName: 'tasks',
  backingObjectType: 'Task', sourceKeyColumn: 'id', targetKeyColumn: 'ownerId',
};
const task = { id: 'Task', name: 'Task', key: ['id'], attributes: { id: 'string', ownerId: 'string' } };
function schema(relations: SnapshotRegistry['relations'], owner: SnapshotRegistry['objectTypes'][number] = task) {
  return carObjectSetSchema({ apiName: 'test', rid: 'test', displayName: 'Test', description: '' }, {
    objectTypes: [owner, { id: 'Person', name: 'Person', key: ['id'], attributes: { id: 'string' } }], relations,
  }, 100).model;
}
function fixture() {
  const store = new OntologyStore(schema([relation]));
  store.replaceAll({ Task: [{ id: 't', ownerId: 'a' }], Person: [{ id: 'a' }, { id: 'b' }] });
  return { store, temporary: new Map() };
}

test('CAR self links preserve A/B direction without giving either endpoint FK write semantics', () => {
  const model = schema([{
    rid: 'peers', sourceObjectType: 'Task', targetObjectType: 'Task',
    sourceRelationApiName: 'parents', targetRelationApiName: 'children',
  }]);
  const sides = model.links.map(link => linkTypeSide(model, link));
  assert.deepEqual(sides.map(side => [side.apiName, side.forward]), [['parents', true], ['children', false]]);
  assert.equal(sides[0].linkTypeRid, sides[1].linkTypeRid);
  assert.ok(model.links.every(link => !link.pairSide && !link.foreignKeyProperty));
});

test('CAR source-backed FK stages row edits in order without persisting a second edge', () => {
  const context = fixture();
  const { store } = context;
  const [owner, tasks] = store.model.links;
  assert.equal(linkTypeSide(store.model, owner).foreignKeyPropertyApiName, 'ownerId');
  assert.equal(linkTypeSide(store.model, owner).forward, false);
  assert.equal(linkTypeSide(store.model, tasks).forward, true);
  assert.equal(owner.cardinality, 'ONE');
  assert.equal(tasks.cardinality, 'MANY');
  const move = { type: 'addLink', relationRid: relation.rid, sourceKey: 't', targetKey: 'b' } as const;
  const stale = { ...move, type: 'deleteLink', targetKey: 'a' } as const;
  const change = { type: 'modifyObject', objectType: 'Task', primaryKey: 't', values: { ownerId: 'b' } } as const;
  const result = stageCarScenarioEdits(store, [move, move, stale], context, true);
  assert.deepEqual(result.edits, [change]);
  assert.deepEqual(result.linkChanges, [stale, move]);
  assert.deepEqual(result.linkEdits, []);
  const reverse = stageCarScenarioEdits(store, [change, stale, { ...move, type: 'deleteLink' }], context, true);
  assert.deepEqual(reverse.edits, [change, { ...change, values: { ownerId: null } }]);
  assert.throws(() => stageCarScenarioEdits(store, [move, { ...move, targetKey: 'missing' }], context, true),
    { errorName: 'LinkedObjectNotFound' });
  assert.equal(store.get('Task', 't')!.ownerId, 'a');
});

test('CAR direct and nested staged writes require link and backing object grants even for no-ops', () => {
  const context = fixture();
  const binding = { ontology: 'test', actionType: 'assign', execute() {},
    editLinks: [{ objectType: 'Task', linkType: 'owner' }, { objectType: 'Person', linkType: 'tasks' }] };
  const body = { edits: [{ type: 'addLink', objectType: 'Person', linkType: 'tasks', primaryKey: 'a', linkedObjectPrimaryKey: 't' }] };
  const granted = { ...binding, editObjectTypes: ['Task'] };
  const [edge] = transactionEdits(context, granted, body);
  requireNestedEdit(context, granted, edge);
  for (const denied of [binding, { ...granted, editLinks: [] }, { ...binding, editObjectTypes: ['Person'] }]) {
    assert.throws(() => transactionEdits(context, denied, body), { errorName: 'TransactionEditNotPermitted' });
    assert.throws(() => requireNestedEdit(context, denied, edge), { errorName: 'TransactionEditNotPermitted' });
  }
});

test('CAR does not promote implicit, mixed, incompatible, derived or ambiguous fields to writable FKs', () => {
  for (const model of [
    schema([{ ...relation, sourceKeyColumn: undefined }]),
    schema([{ ...relation, targetKeyColumn: 'id' }]),
    schema([{ ...relation, backingObjectType: 'Assignment' }]),
    schema([{ ...relation, links: [{ source: 't', target: 'a' }] }]),
    schema([{ ...relation, targetKeyColumn: 'connectorId' }], { ...task, attributes: { ...task.attributes, connectorId: 'string' } }),
    schema([relation], { ...task, attributes: { id: 'string', ownerId: 'integer' } }),
    schema([relation], { ...task, derivedProperties: { ownerId: { type: 'string' } } }),
    schema([relation, { ...relation, rid: 'duplicate' }]),
    schema([relation, { ...relation, backingObjectType: undefined }]),
  ]) assert.ok(model.links.every(link => !link.foreignKeyProperty && link.cardinality === 'MANY'));
});
