import assert from 'node:assert/strict';
import { defineInterface, defineObject, defineOntology, defineModifyInterfaceObjectAction, defineSharedPropertyType } from '@osdk/maker';
import { createPlatformClient } from '@osdk/client';
import { OntologiesV2 } from '@osdk/foundry.ontologies';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { fromMakerIr } from '../../src/osdk/model.mts';

export const captioned = {
  id: 'ops.test.Captioned', properties: { caption: 'string' }, sharedProperties: { caption: true },
};
export const tagged = { id: 'ops.test.Tagged', extendsInterfaces: [captioned.id], properties: { tagCode: 'string' } };
export const detailed = { id: 'ops.test.Detailed', extendsInterfaces: [tagged.id], properties: { detail: 'string' } };
export const inheritedItem = { caption: 'label', tagCode: 'parentId', detail: 'itemId' };
export const captionParent = { caption: 'extra' };

export async function inheritedIr() {
  return defineOntology('', () => {
    const caption = defineSharedPropertyType({ apiName: 'caption', type: 'string', displayName: 'Caption' });
    const base = defineInterface({ apiName: captioned.id, displayName: 'Captioned', properties: { caption } });
    const mid = defineInterface({
      apiName: tagged.id, displayName: 'Tagged', extends: base, properties: { tagCode: { type: 'string' } },
    });
    const leaf = defineInterface({
      apiName: detailed.id, displayName: 'Detailed', extends: mid, properties: { detail: { type: 'string' } },
    });
    defineObject({
      apiName: 'ProbeItem', displayName: 'Item', pluralDisplayName: 'Items',
      primaryKeyPropertyApiName: 'itemId', titlePropertyApiName: 'label',
      properties: { itemId: { type: 'string' }, label: { type: 'string', sharedPropertyType: caption }, parentId: { type: 'string' } },
      implementsInterfaces: [{ implements: leaf, propertyMapping: [
        { interfaceProperty: 'caption', mapsTo: 'label' }, { interfaceProperty: 'tagCode', mapsTo: 'parentId' },
        { interfaceProperty: 'detail', mapsTo: 'itemId' },
      ] }],
    });
    defineObject({
      apiName: 'ProbeParent', displayName: 'Parent', pluralDisplayName: 'Parents',
      primaryKeyPropertyApiName: 'parentId', titlePropertyApiName: 'extra',
      properties: { parentId: { type: 'string' }, extra: { type: 'string' } },
      implementsInterfaces: [{ implements: base, propertyMapping: [{ interfaceProperty: 'caption', mapsTo: 'extra' }] }],
    });
    defineModifyInterfaceObjectAction({ apiName: 'set-caption', interfaceType: base, useNonNamespacedParameters: true });
    defineModifyInterfaceObjectAction({ apiName: 'set-tag', interfaceType: mid, useNonNamespacedParameters: true });
  }, undefined);
}

export async function inheritedModel() {
  return fromMakerIr(await inheritedIr(), { id: 'inherit', displayName: 'Inheritance', description: '' });
}

export const inheritanceTypes = `
import { Captioned, Tagged, Detailed, setCaption, setTag } from './sdk/index.js';
const detailed = (await c(Detailed).where({ caption: 'Item' }).fetchPage()).data[0];
void detailed.caption;
void detailed.tagCode;
void detailed.detail;
const base = (await c(Captioned).fetchPage()).data[0];
void base.caption;
// @ts-expect-error child properties are not visible on the parent
void base.detail;
void c(Tagged).where({ caption: 'Item', tagCode: 'x' });
const inheritedRef = { $objectType: 'ProbeItem', $primaryKey: detailed.$as(ProbeItem).$primaryKey } as const;
void c(setCaption).applyAction({ interfaceObjectToModifyParameter: inheritedRef, caption: 'Updated' });
void c(setTag).applyAction({ interfaceObjectToModifyParameter: inheritedRef, caption: 'Updated', tagCode: 'x' });
`;

export function checkInheritedMetadata(metadata: Record<string, any>) {
  const parent = metadata.interfaceTypes[captioned.id];
  const mid = metadata.interfaceTypes[tagged.id];
  const leaf = metadata.interfaceTypes[detailed.id];
  const shared = metadata.sharedPropertyTypes.caption;
  assert.equal(shared.displayName, 'Caption');
  assert.equal(shared.dataType.type, 'string');
  assert.deepEqual(parent.properties.caption, { ...shared, required: true });
  assert.deepEqual(parent.propertiesV2.caption, { ...shared, required: true, type: 'interfaceSharedPropertyType' });
  assert.deepEqual(leaf.properties, {});
  assert.deepEqual(leaf.allProperties.caption, parent.properties.caption);
  assert.equal(leaf.allPropertiesV2.caption.rid, shared.rid);
  assert.deepEqual(metadata.objectTypes.ProbeItem.sharedPropertyTypeMapping, { caption: 'label' });
  assert.deepEqual(metadata.objectTypes.ProbeParent.sharedPropertyTypeMapping, {});
  assert.deepEqual(leaf.extendsInterfaces, [tagged.id]);
  assert.deepEqual(leaf.allExtendsInterfaces, [tagged.id, captioned.id]);
  assert.deepEqual(mid.extendsInterfaces, [captioned.id]);
  assert.deepEqual(Object.keys(leaf.propertiesV2), ['detail']);
  assert.deepEqual(Object.keys(leaf.allPropertiesV2).sort(), ['caption', 'detail', 'tagCode']);
  assert.deepEqual(leaf.allPropertiesV2.caption, parent.allPropertiesV2.caption);
  assert.deepEqual(leaf.allPropertiesV2.tagCode, mid.allPropertiesV2.tagCode);
  assert.deepEqual(Object.keys(parent.allPropertiesV2), ['caption']);
  assert.deepEqual([...parent.implementedByObjectTypes].sort(), ['ProbeItem', 'ProbeParent']);
  assert.deepEqual(leaf.implementedByObjectTypes, ['ProbeItem']);
  const item = metadata.objectTypes.ProbeItem.implementsInterfaces2;
  assert.deepEqual(Object.keys(item[captioned.id].propertiesV2), ['caption']);
  assert.equal(item[captioned.id].propertiesV2.caption.propertyApiName, 'label');
  assert.equal(item[detailed.id].propertiesV2.tagCode.propertyApiName, 'parentId');
  assert.equal(metadata.objectTypes.ProbeParent.implementsInterfaces2[detailed.id], undefined);
}

export async function checkInheritance(url: string, rid: string, token: string, fetcher: typeof fetch, bundle: string) {
  const platform = createPlatformClient(url, async () => token, undefined, fetcher);
  const selection = { objectTypes: [], interfaceTypes: [], linkTypes: [], actionTypes: [], queryTypes: [] };
  const parentMetadata = await OntologiesV2.loadMetadata(platform, rid, {
    ...selection, interfaceTypes: [detailed.id],
  }, { preview: true });
  const catalog = parentMetadata.sharedPropertyTypes;
  assert.deepEqual(Object.keys(catalog), ['caption']);
  assert.equal(parentMetadata.interfaceTypes[detailed.id].allPropertiesV2.caption.rid, catalog.caption.rid);
  for (const type of ['ProbeItem', 'ProbeParent']) {
    const selected = await OntologiesV2.loadMetadata(platform, rid, {
      ...selection, objectTypes: [type],
    }, { preview: true });
    assert.deepEqual(selected.sharedPropertyTypes, type === 'ProbeItem' ? catalog : {});
  }
  async function sql(query: string, interfaceType: string, branch?: string) {
    const result = await SqlQueries.executeOntology(platform, {
      query, ontologyIdentifier: rid, branch,
      tableProviders: { nodes: { type: 'interfaceBase', interfaceType } },
    }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await result.arrayBuffer())).rows;
  }
  assert.deepEqual(await sql('SELECT caption FROM nodes ORDER BY caption', captioned.id),
    [{ caption: 'Item' }, { caption: 'more' }]);
  assert.deepEqual(await sql('SELECT caption, tagCode, detail FROM nodes', detailed.id, 'lab'),
    [{ caption: 'Branch', tagCode: 'x', detail: 'a' }]);
  const { Captioned, Tagged, Detailed, ProbeItem, ProbeParent, setCaption, setTag } = await import(bundle);
  for (const [index, pkg] of ['osdk-client-295', '@osdk/client', 'osdk-client-2105'].entries()) {
    const { createClient, createScenario, withScenario } = await import(pkg);
    const main = createClient(url, rid, async () => token, {}, fetcher);
    for (const isolated of index ? [false, true] : [false]) {
      const scenario = isolated ? await createScenario(main, { expireAfter: new Date(Date.now() + 120_000) }) : undefined;
      const client = scenario ? withScenario(main, scenario.getScenarioReference()) : main;
      const parent = (await client(Captioned).where({ caption: 'more' }).fetchPage()).data;
      assert.deepEqual(parent.map((r: any) => r.$objectType), ['ProbeParent']);
      const items = (await client(Detailed).where({ caption: 'Item', tagCode: 'x' }).fetchPage()).data;
      assert.equal(items.length, 1);
      const entry = items[0];
      assert.deepEqual([entry.$objectType, entry.caption, entry.tagCode, entry.detail], ['ProbeItem', 'Item', 'x', 'a']);
      assert.equal(entry.$as(ProbeItem).label, 'Item');
      const one = client(setCaption);
      const both = client(setTag);
      // Passing a fetched instance directly can serialize just its key.
      // A key alone does not distinguish these two implementations.
      const ref = ({ $objectType, $primaryKey }: { $objectType: string; $primaryKey: string }) => ({ $objectType, $primaryKey });
      const change = { interfaceObjectToModifyParameter: ref(entry), caption: 'Edited' };
      const update = { ...change, tagCode: 'updated', caption: 'Tagged' };
      const validate = { $validateOnly: true };
      const denied = { ...update, interfaceObjectToModifyParameter: ref(parent[0]) };
      assert.equal((await both.applyAction(denied, validate)).result, 'INVALID');
      await assert.rejects(both.batchApplyAction([update, denied]),
        (e: { errorName?: string; parameters?: { requestIndex?: number } }) =>
          e.errorName === 'ActionValidationFailed' && e.parameters?.requestIndex === 1);
      const read = async (c: typeof client) => {
        const rows = (await c(Tagged).fetchPage()).data;
        assert.equal(rows.length, 1);
        return [rows[0].caption, rows[0].tagCode, (await c(ProbeParent).fetchOne('a')).extra];
      };
      const original = ['Item', 'x', 'more'];
      assert.deepEqual(await read(client), original);
      assert.equal((await one.applyAction(change, validate)).result, 'VALID');
      await one.applyAction(change);
      assert.deepEqual(await read(client), ['Edited', 'x', 'more']);
      assert.equal((await both.applyAction(update, validate)).result, 'VALID');
      await both.applyAction(update);
      assert.deepEqual(await read(client), ['Tagged', 'updated', 'more']);
      if (scenario) assert.deepEqual(await read(main), original);
      const restore = { ...change, tagCode: 'x', caption: 'Item' };
      assert.equal((await both.applyAction(restore, validate)).result, 'VALID');
      await both.applyAction(restore);
      assert.deepEqual(await read(client), original);
    }
  }
}
