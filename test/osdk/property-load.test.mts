import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import type { ObjectMetadata, PropertyDef } from '@osdk/api';
import { createClient, createPlatformClient } from '@osdk/client';
import { OntologyObjectSets } from '@osdk/foundry.ontologies';
import { buildOntologySnapshot } from '../../src/ontology.mts';
import { parseOntologyType } from '../../src/ontology-sql-types.mts';
import { loadObjectsPage } from '../../src/osdk/object-set-reads.mts';
import { withModifiers } from '../../src/osdk/property-modifiers.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';

function fixture() {
  const model = deleteProbe();
  const properties = model.objectTypes.ProbeItem.properties;
  properties.history = { dataType: withModifiers(parseOntologyType('array<struct<rank:integer,at:timestamp,label:string>>'), {
    reducers: [{ field: 'rank', direction: 'DESCENDING_NULLS_LAST' }, { field: 'at', direction: 'ASCENDING_NULLS_LAST' }],
    mainValue: { fields: ['label', 'rank'] },
  }) };
  const history = [
    { rank: 2, at: '2025-01-01T00:00:00.000002Z', label: 'later' },
    { rank: 2, at: '2025-01-01T00:00:00.000001Z', label: 'first' },
    { rank: 2, at: '2025-01-01T00:00:00.000001Z', label: 'tied' },
    { rank: 1, at: '2024-01-01T00:00:00.000Z', label: 'lower' },
  ];
  const row = { itemId: 'i', label: 'Item', history };
  return { model, row };
}

test('OSDK fetchPage applies configured modifiers and leaves stored values intact', async t => {
  const { model, row } = fixture();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({ ProbeItem: [row] });
  const client = createClient(server.url, model.rid, async () => token);
  const platform = createPlatformClient(server.url, async () => token);
  const item: { type: 'object'; apiName: 'ProbeItem'; __DefinitionMetadata?: Omit<ObjectMetadata, 'properties'> & {
    properties: { itemId: PropertyDef<'string'>; label: PropertyDef<'string'>;
      history: PropertyDef<{ rank: 'integer'; at: 'timestamp'; label: 'string' }, 'nullable', 'array', ['label', 'rank'], true> };
  } } = { type: 'object', apiName: 'ProbeItem' };
  const items = client(item);
  const modified = await items.fetchPage({ $select: ['history'], $applyModifiers: { history: 'applyReducersAndExtractMainValue' } });
  assert.deepEqual(modified.data[0].history, { label: 'first', rank: 2 });
  const body = { objectSet: { type: 'base' as const, objectType: 'ProbeItem' }, select: [], selectV2: [] };
  const raw = await OntologyObjectSets.load(platform, model.rid, body);
  assert.deepEqual(raw.data[0].history, row.history);
  const key = await OntologyObjectSets.load(platform, model.rid, { ...body, selectV2: [{ type: 'primaryKeyProperty' }] });
  assert.equal(key.data[0].itemId, 'i');
  assert.ok(!('history' in key.data[0]) && !('label' in key.data[0]));
});

test('reduced values retain source element markings and empty arrays have no winning element', () => {
  const { model, row } = fixture();
  const hit = { type: 'ProbeItem', row };
  const result = { types: new Set(['ProbeItem']), hits: [hit, { ...hit, row: { itemId: 'j', label: 'Empty', history: [] } }] };
  const body = { objectSet: { type: 'base', objectType: 'ProbeItem' }, select: ['history'],
    defaultLoadLevel: { type: 'applyReducersAndExtractMainValue' } };
  const page = loadObjectsPage(model, result, body, 'test', 'loadObjects');
  assert.equal(page.data[1].history, null);
  const secured = loadObjectsPage(model, result, { ...body, loadPropertySecurities: true }, 'test', 'loadObjects',
    false, (_, name, i) => [{ conjunctive: [name + '-' + i] }]);
  const { value, propertySecurityIndex } = secured.data[0].history;
  assert.deepEqual(value, { label: 'first', rank: 2 });
  assert.deepEqual(secured.propertySecurities[propertySecurityIndex].disjunction[0].conjunctive, ['history-1']);
  assert.ok(!('history' in secured.data[1]));
});

test('CAR publication rejects modifiers on invalid fields or incompatible types', () => {
  for (const propertyModifiers of [
    { missing: { mainValue: { fields: ['name'] } } },
    { info: { mainValue: { fields: ['missing'] } } },
    { info: { reducers: [{ direction: 'ASCENDING_NULLS_LAST' }] } },
    { scores: { reducers: [{ direction: 'invalid' }] } },
    { scores: { reducers: [{ field: 'name', direction: 'DESCENDING_NULLS_LAST' }] } },
  ]) {
    assert.throws(() => buildOntologySnapshot({ id: 'invalid-modifiers', objectTypes: [
      { id: 'Thing', key: ['id'], attributes: { id: 'string', info: 'struct<name:string>', scores: 'array<long>' }, propertyModifiers },
    ] }), { code: 'invalid-property-modifiers' });
  }
});
