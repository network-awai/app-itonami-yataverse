import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../../src/ontology.mts';
import { carObjectSetSchema, type SnapshotRegistry } from '../../src/osdk/car-object-sets.mts';
import { loadObjectsPage } from '../../src/osdk/object-set-reads.mts';
import { wireObject } from '../../src/osdk/object-wire.mts';
import { matches } from '../../src/osdk/query.mts';

const identity = { apiName: 'test', rid: 'test', displayName: 'Test', description: '' };
const item = { id: 'Item', name: 'Item', key: ['id'], attributes: { id: 'string', name: 'string', label: 'string' } };
const row = { id: 'i', name: 'default', label: 'Selected' };
function schema(type: SnapshotRegistry['objectTypes'][number]) {
  return carObjectSetSchema(identity, { objectTypes: [type], relations: [] }, 100).model;
}

test('verified CAR retains its declared title for selection and filtering even when name exists', () => {
  const snapshot = buildOntologySnapshot({
    id: 'titles', objectTypes: [{ ...item, titleProperty: ':label' }],
    connectors: [{ id: 'items', objectType: item.id }], facts: [{ connectorId: 'items', ...row }],
  });
  assert.ok('carBytes' in snapshot && snapshot.carBytes instanceof Uint8Array);
  const verified = verifyOntologySnapshot(snapshot.carBytes);
  assert.equal(verified.basisCid, snapshot.basisCid);
  const type = verified.registry.objectTypes.find(t => t.id === item.id);
  assert.ok(type);
  const model = schema(type);
  assert.equal(model.objectTypes.Item.titleProperty, 'label');
  const title = { type: 'titleProperty' };
  const result = loadObjectsPage(model, { types: new Set([item.id]), hits: [{ type: item.id, row }] },
    { selectV2: [title], excludeRid: true }, 'titles', 'loadObjects');
  assert.deepEqual(result.data, [{ __apiName: item.id, __primaryKey: 'i', __title: 'Selected', id: 'i', label: 'Selected' }]);
  const match = (value: string) => matches({ type: 'eq', propertyIdentifier: title, value }, row, model.objectTypes.Item);
  assert.equal(match('Selected'), true);
  assert.equal(match('default'), false);
  assert.equal(match('i'), false);
});

test('legacy title fallbacks apply only to undeclared titles, not null or unavailable cells', () => {
  assert.equal(schema(item).objectTypes.Item.titleProperty, 'name');
  assert.equal(schema({ ...item, attributes: {} }).objectTypes.Item.titleProperty, 'id');
  assert.equal(schema({ ...item, titleProperty: 'id' }).objectTypes.Item.titleProperty, 'id');
  const model = schema({ ...item, titleProperty: 'label' });
  for (const label of [undefined, null, '', 'Visible']) {
    const value = wireObject(model, item.id, { ...row, label }, ['id'], true);
    assert.equal(value.__title, label ?? undefined);
    assert.equal(Object.hasOwn(value, '__title'), label != null);
    assert.equal(Object.hasOwn(value, 'label'), false);
  }
});

test('unknown or inherited title fields fail at normalization and direct CAR projection', () => {
  for (const titleProperty of ['missing', 'constructor', '__proto__', 'toString', '']) {
    const type = { ...item, titleProperty };
    assert.throws(() => buildOntologySnapshot({ id: 'invalid-title', objectTypes: [type] }), { code: 'invalid-title-property' });
    assert.throws(() => schema(type), /Invalid title property/);
  }
});
