import assert from 'node:assert/strict';
import { createClient, createPlatformClient } from '@osdk/client';
import { OntologyObjectSets } from '@osdk/foundry.ontologies';
import { buildOntologySnapshot } from '../../src/ontology.mts';
import { privateCarFixture, carReader } from './private-ontology-car-fixture.mts';
import { restrictedReader } from './private-access-view-fixture.mts';
import { child } from './worker-staged-fixture.mts';

const origin = 'https://yataverse.com';
const firstMark = '3de20e64-3737-4290-962a-245f151f063e';
const secondMark = 'f8fed4e8-d6dc-4d62-9706-30aa5d461fd0';
const containerMark = '9a13d876-8996-4b95-9157-44b79a793adc';
const arrayMark = 'a1aff5ab-c18a-46df-8d42-4bf398041ef2';
const labelMarkings = {
  conjunctive: [secondMark], disjunctive: [[containerMark, arrayMark]],
  containerConjunctive: [containerMark], containerDisjunctive: [[arrayMark]],
};
const unknown = [{ type: 'errorComputingSecurity' }];

export async function privateMarkingsFixture(ontologyRid: string) {
  const snapshot = buildOntologySnapshot({
    id: 'private-property-markings',
    objectTypes: [{
      id: 'Child', key: ['id'], titleProperty: 'label',
      attributes: { id: 'string', label: 'string', note: 'string', tags: 'array<string>', details: 'struct<text:string>' },
      derivedProperties: { labelDescription: { expression: "COALESCE(label, 'redacted')", type: 'string' } },
      implements: ['ReadableChild'], propertyMapping: { ReadableChild: { text: 'label' } },
    }],
    interfaces: [{ id: 'ReadableChild', properties: { text: 'string' } }],
    connectors: [{ id: 'children', objectType: 'Child' }],
    facts: [
      { connectorId: 'children', id: 'first', label: 'denied', note: 'first note', tags: ['a'], details: { text: 'first' } },
      { connectorId: 'children', id: 'second', label: 'readable', note: 'second note', tags: ['b', 'c', 'd'], details: { text: 'second' } },
      { connectorId: 'children', id: 'unlisted', label: 'invisible', note: 'third note', tags: [], details: { text: 'third' } },
    ],
  });
  const fixture = await privateCarFixture(ontologyRid, snapshot);
  const rows = [
    { objectType: 'Child', primaryKey: 'first', properties: ['note', 'tags'], markings: {
      id: { disjunction: [{ conjunctive: [firstMark] }] },
      tags: { disjunction: [{ conjunctive: [firstMark] }] },
    } },
    { objectType: 'Child', primaryKey: 'second', properties: ['label', 'note', 'tags', 'details'], markings: {
      label: { disjunction: [labelMarkings, { conjunctive: [arrayMark] }] },
      tags: { elements: [{ disjunction: [{ conjunctive: [arrayMark] }] }, null, { disjunction: [{}] }] },
      details: { disjunction: [{ conjunctive: [arrayMark] }] },
    } },
  ];
  const config = (grants: unknown[] = rows) => JSON.stringify({
    [snapshot.basisCid]: [carReader, { ...restrictedReader, view: { rows: grants } }],
  });
  return {
    ...fixture, rows, config,
    configuration: { ...fixture.configuration, FOUNDRY_PRIVATE_SNAPSHOTS: config(), FOUNDRY_TEMPORARY_OBJECT_SET_KEY: fixture.key },
  };
}

export async function assertPrivateMarkings(fetcher: typeof fetch, ontologyRid: string, restricted: string, full: string) {
  const sdk = createClient(origin, ontologyRid, async () => restricted, undefined, fetcher);
  const unrestricted = createClient(origin, ontologyRid, async () => full, undefined, fetcher);
  const options = { $loadPropertySecurityMetadata: true, $select: ['label', 'tags', 'note', 'details'] } as const;
  const first = await sdk(child).fetchOne('first', options);
  assert.equal(first.label ?? null, null);
  assert.equal(first.$title ?? null, null);
  assert.equal((await unrestricted(child).fetchOne('first')).$title, 'denied');
  assert.deepEqual(first.tags, ['a']);
  assert.deepEqual(first.$propertySecurities.id.map(({ type, conjunctive }) => ({ type, conjunctive })),
    [{ type: 'propertyMarkings', conjunctive: [firstMark] }]);
  assert.deepEqual(first.$propertySecurities.tags[0][0].conjunctive, [firstMark]);
  assert.equal(Object.hasOwn(first.$propertySecurities, 'label'), false);

  const second = await sdk(child).fetchOne('second', options);
  assert.equal(second.label, 'readable');
  assert.equal(second.$title, 'readable');
  assert.deepEqual(second.$propertySecurities.label[0], { type: 'propertyMarkings', ...labelMarkings });
  assert.deepEqual(second.$propertySecurities.label[1].conjunctive, [arrayMark]);
  assert.deepEqual(second.tags, ['b', 'c', 'd']);
  assert.deepEqual(second.$propertySecurities.tags[0][0].conjunctive, [arrayMark]);
  assert.deepEqual(second.$propertySecurities.tags[1], unknown);
  assert.equal(second.$propertySecurities.tags[2][0].type, 'propertyMarkings');
  assert.deepEqual(second.details, { text: 'second' });
  assert.deepEqual(second.$propertySecurities.details[0].conjunctive, [arrayMark]);
  assert.deepEqual(second.$propertySecurities.note, unknown);
  const selectedDerived = await sdk(child).fetchOne('second', {
    $loadPropertySecurityMetadata: true, $select: ['labelDescription'],
  });
  assert.equal(selectedDerived.labelDescription, 'readable');
  assert.deepEqual(selectedDerived.$propertySecurities.labelDescription, unknown);
  const interfaceSet = sdk({ type: 'interface', apiName: 'ReadableChild' } as const);
  const interfaceRows = await interfaceSet.fetchPage({ $loadPropertySecurityMetadata: true, $select: ['text'] });
  const markedInterface = interfaceRows.data.find(row => row.$primaryKey === 'second');
  assert.equal(markedInterface?.text, 'readable');
  assert.equal(markedInterface?.$title, 'readable');
  assert.equal(interfaceRows.data.find(row => row.$primaryKey === 'first')?.$title ?? null, null);
  assert.deepEqual(markedInterface?.$propertySecurities.text?.[0], { type: 'propertyMarkings', ...labelMarkings });
  assert.deepEqual((await unrestricted(child).fetchOne('second', options)).$propertySecurities.label, unknown);
  assert.equal((await sdk(child).fetchOne('second')).$propertySecurities, undefined);

  const platform = createPlatformClient(origin, async () => restricted, undefined, fetcher);
  const derived = await OntologyObjectSets.load(platform, ontologyRid, {
    objectSet: { type: 'base', objectType: 'Child' }, select: ['labelDescription'], selectV2: [],
    loadOntologyDefinedDerivedProperties: true, loadPropertySecurities: true,
  });
  const derivedValue = derived.data[1].labelDescription as unknown as { value: string; propertySecurityIndex: number };
  assert.equal(derivedValue.value, 'readable');
  assert.deepEqual(derived.propertySecurities[derivedValue.propertySecurityIndex].disjunction, unknown);

  const body = {
    objectSet: { type: 'base', objectType: 'Child' } as const,
    select: ['label'], selectV2: [], loadPropertySecurities: true, pageSize: 1,
    orderBy: { fields: [{ field: 'id', direction: 'asc' as const }] },
  };
  let materializedCursor: string | undefined;
  for (const snapshot of [false, true]) {
    const page = await OntologyObjectSets.load(platform, ontologyRid, { ...body, snapshot });
    assert.equal(page.data.length, 1);
    assert.equal(Object.hasOwn(page.data[0], '__title'), false);
    assert.ok(page.nextPageToken);
    assert.match(JSON.stringify(page.propertySecurities), new RegExp(firstMark));
    assert.equal(JSON.stringify(page).includes(secondMark), false);
    assert.equal(JSON.stringify(page).includes(arrayMark), false);
    const continuation = await OntologyObjectSets.load(platform, ontologyRid, { ...body, snapshot, pageToken: page.nextPageToken });
    assert.equal(continuation.data.length, 1);
    assert.deepEqual(continuation.data[0].__title, continuation.data[0].label);
    assert.match(JSON.stringify(continuation.propertySecurities), new RegExp(secondMark));
    assert.equal(JSON.stringify(continuation).includes(firstMark), false);
    assert.equal(Object.hasOwn(continuation.data[0], 'tags'), false);
    if (snapshot) materializedCursor = page.nextPageToken;
  }

  const multi = await OntologyObjectSets.loadMultipleObjectTypes(platform, ontologyRid, { ...body, pageSize: 2 }, { preview: true });
  assert.equal(multi.data.length, 2);
  const marked = multi.data[1].label as unknown as { value: string; propertySecurityIndex: number };
  assert.equal(marked.value, 'readable');
  assert.deepEqual(multi.propertySecurities[marked.propertySecurityIndex].disjunction[0],
    { type: 'propertyMarkingSummary', ...labelMarkings });
  return { body, materializedCursor };
}
