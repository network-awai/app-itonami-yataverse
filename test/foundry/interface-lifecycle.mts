import assert from 'node:assert/strict';
import {
  defineCreateInterfaceObjectAction, defineDeleteInterfaceObjectAction, defineInterface, defineObject, defineOntology,
} from '@osdk/maker';
import { fromMakerIr } from '../../src/osdk/model.mts';

export const creatable = { id: 'ops.test.Creatable', properties: { key: 'string', title: 'string' } };
export const createMappings = {
  ProbeItem: { key: 'itemId', title: 'label' },
  ProbeParent: { key: 'parentId', title: 'extra' },
};

export async function lifecycleIr() {
  return defineOntology('', () => {
    const interfaceType = defineInterface({
      apiName: creatable.id, displayName: 'Creatable', properties: { key: { type: 'string' }, title: { type: 'string' } },
    });
    const implementation = (type: keyof typeof createMappings) => {
      const map = createMappings[type];
      return defineObject({
        apiName: type, displayName: type, pluralDisplayName: type + 's',
        primaryKeyPropertyApiName: map.key, titlePropertyApiName: map.title,
        properties: { [map.key]: { type: 'string' }, [map.title]: { type: 'string' } },
        implementsInterfaces: [{ implements: interfaceType, propertyMapping: [
          { interfaceProperty: 'key', mapsTo: map.key }, { interfaceProperty: 'title', mapsTo: map.title },
        ] }],
      });
    };
    const objectType = implementation('ProbeItem');
    implementation('ProbeParent');
    defineCreateInterfaceObjectAction({ interfaceType, apiName: 'create-component', useNonNamespacedParameters: true });
    defineCreateInterfaceObjectAction({ interfaceType, objectType, apiName: 'create-item', useNonNamespacedParameters: true });
    defineDeleteInterfaceObjectAction({ interfaceType, apiName: 'remove-component' });
  }, undefined);
}

export async function lifecycleModel() {
  return fromMakerIr(await lifecycleIr(), { id: 'creation', displayName: 'Creation', description: '' });
}

export async function assertLifecycle(url: string, rid: string, token: string, fetcher: typeof fetch, bundle: string) {
  const { createComponent, createItem, removeComponent, ProbeItem, ProbeParent } = await import(bundle);
  const check = { $validateOnly: true };
  const badBatch = (error: { errorName?: string; parameters?: { requestIndex?: number } }) =>
    error.errorName === 'ActionValidationFailed' && error.parameters?.requestIndex === 1;
  for (const [i, pkg] of ['osdk-client-295', '@osdk/client', 'osdk-client-2105'].entries()) {
    const { createClient, createScenario, withScenario } = await import(pkg);
    const main = createClient(url, rid, async () => token, {}, fetcher);
    for (const isolated of i ? [false, true] : [false]) {
      const scenario = isolated ? await createScenario(main, { expireAfter: new Date(Date.now() + 120_000) }) : undefined;
      const client = scenario ? withScenario(main, scenario.getScenarioReference()) : main;
      const create = client(createComponent);
      const fixed = client(createItem);
      const remove = client(removeComponent);
      const key = (isolated ? 'sc-' : 'main-') + i;
      const item = { objectTypeParameter: 'ProbeItem', key, title: 'Item title' };
      const parent = { objectTypeParameter: 'ProbeParent', key, title: 'Parent title' };
      const reference = ($objectType: string, $primaryKey = key) => ({ objectToDeleteParameter: { $objectType, $primaryKey } });
      const read = async (c: typeof main) => {
        const items = (await c(ProbeItem).fetchPage()).data.filter((row: { itemId: string }) => row.itemId === key);
        const parents = (await c(ProbeParent).fetchPage()).data.filter((row: { parentId: string }) => row.parentId === key);
        return [items.map((r: { label: string }) => r.label), parents.map((r: { extra: string }) => r.extra)];
      };
      const empty = [[], []];
      const both = [[item.title], [parent.title]];
      assert.equal((await create.applyAction(parent, check)).result, 'VALID');
      assert.equal((await fixed.applyAction(item, check)).result, 'VALID');
      assert.equal((await fixed.applyAction(parent, check)).result, 'INVALID');
      await assert.rejects(fixed.applyAction(parent), { errorName: 'ActionValidationFailed' });
      const unknown = { ...item, objectTypeParameter: 'Unknown' };
      assert.equal((await create.applyAction(unknown, check)).result, 'INVALID');
      await assert.rejects(create.batchApplyAction([item, unknown]), badBatch);
      assert.deepEqual(await read(client), empty);
      const edits = { $returnEdits: true };
      const itemEdit = { objectType: 'ProbeItem', primaryKey: key };
      const parentEdit = { objectType: 'ProbeParent', primaryKey: key };
      assert.deepEqual((await fixed.applyAction(item, edits)).addedObjects, [itemEdit]);
      // Both inputs validate individually. The duplicate key is detected at commit.
      await assert.rejects(create.batchApplyAction([parent, item]), { errorName: 'ObjectAlreadyExists' });
      assert.deepEqual(await read(client), [[item.title], []]);
      assert.deepEqual((await create.applyAction(parent, edits)).addedObjects, [parentEdit]);
      assert.deepEqual(await read(client), both);
      if (isolated) assert.deepEqual(await read(main), empty);

      const first = reference('ProbeItem');
      const second = reference('ProbeParent');
      const missing = reference('ProbeParent', key + '-missing');
      assert.equal((await remove.applyAction(first, check)).result, 'VALID');
      assert.equal((await remove.applyAction(missing, check)).result, 'INVALID');
      await assert.rejects(remove.batchApplyAction([first, missing]), badBatch);
      assert.deepEqual(await read(client), both);
      assert.deepEqual((await remove.applyAction(first, edits)).deletedObjects, [itemEdit]);
      assert.deepEqual(await read(client), [[], [parent.title]]);
      assert.equal((await remove.applyAction(first, check)).result, 'INVALID');
      assert.equal((await remove.applyAction(second, check)).result, 'VALID');
      assert.deepEqual((await remove.applyAction(second, edits)).deletedObjects, [parentEdit]);
      assert.deepEqual(await read(client), empty);
      assert.equal((await create.applyAction(item, check)).result, 'VALID');
      const added = await create.batchApplyAction([item, parent], edits);
      assert.deepEqual(new Set(added.addedObjects), new Set([itemEdit, parentEdit]));
      assert.deepEqual(await read(client), both);
      for (const entry of [first, second]) assert.equal((await remove.applyAction(entry, check)).result, 'VALID');
      const deleted = await remove.batchApplyAction([first, second], edits);
      assert.equal(deleted.deletedObjectsCount, 2);
      assert.deepEqual(new Set(deleted.deletedObjects), new Set([itemEdit, parentEdit]));
      assert.deepEqual(await read(client), empty);
    }
  }
}
