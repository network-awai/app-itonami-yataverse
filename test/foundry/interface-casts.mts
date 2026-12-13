import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { generateClientSdkVersionTwoPointZero } from '@osdk/generator';
import { build } from 'esbuild';
import { actionTypeTest, assertInterfaceActions } from './interface-actions.mts';
import { checkInheritance, checkInheritedMetadata, inheritanceTypes } from './inheritance.mts';
import { generateCheckedSdk } from '../../src/osdk/generate-sdk.mts';

const root = join(import.meta.dirname, '../..');
export const branch = 'ri.branch..branch.lab';
export const branches = { lab: { rid: branch, modifies: [
  { objectType: 'ProbeItem', primaryKey: 'a', properties: { weight: 8, label: 'Branch' } },
] } };
export const component = {
  id: 'ops.test.Component',
  properties: { 'ops.test.name': 'string', 'ops.test.child.key': 'string' },
};
export const mappings = {
  ProbeItem: { 'ops.test.name': 'label', 'ops.test.child.key': 'parentId' },
  ProbeParent: { 'ops.test.name': 'label', 'ops.test.child.key': 'aux' },
};
export const itemRow = { itemId: 'a', label: 'Item', weight: 5, parentId: 'x' };
export const parentRow = { parentId: 'a', label: 'Parent', aux: 'y', extra: 'more' };

// Compile against generated declarations. JavaScript alone cannot catch an
// implementation map whose keys disagree with the generated property names.
const typeTest = `
import { createClient } from '@osdk/client';
import { Component, ProbeItem } from './sdk/index.js';
const c = createClient('https://example.invalid', 'ontology', async () => 'unused');
const parts = c(Component);
const partial = (await parts.fetchPage({ $select: ['name'] })).data[0];
const item = partial.$as(ProbeItem);
void item.label;
// @ts-expect-error mapped but not selected
void item.parentId;
// @ts-expect-error not part of the interface
void item.weight;
const normal = (await parts.fetchPage()).data[0].$as(ProbeItem);
void normal.parentId;
// @ts-expect-error default projection does not load unmapped properties
void normal.weight;
const full = (await parts.fetchPage({ $includeAllBaseObjectProperties: true })).data[0].$as(ProbeItem);
void full.weight;
const direct = (await c(ProbeItem).fetchPage({ $select: ['parentId'] })).data[0].$as(Component);
void direct['child.key'];
// @ts-expect-error only the nested key was loaded
void direct.name;
void parts.where({ name: 'Item' }).narrowToType(ProbeItem).where({ weight: 5 });
`;

export async function assertInterfaceCasts(url: string, rid: string, token: string, fetcher: typeof fetch) {
  const response = await fetcher(new URL('/api/v2/ontologies/' + rid + '/fullMetadata?includeActionTypeFullMetadata=true', url).href,
    { headers: { authorization: 'Bearer ' + token } });
  assert.equal(response.status, 200);
  const metadata = await response.json();
  for (const name of ['rename-component', 'rename-components', 'rename-item']) {
    assert.deepEqual(metadata.actionTypes[name].operations, [
      { type: 'modifyInterfaceObject', interfaceTypeApiName: 'ops.test.Editable' },
    ]);
    assert.deepEqual(metadata.actionTypesFullMetadata[name].fullLogicRules, [{
      type: 'modifyInterface', interfaceObjectToModify: 'interfaceObjectToModifyParameter',
      sharedPropertyArguments: { name: { type: 'parameterId', parameterId: 'name' } }, structPropertyArguments: {},
    }]);
  }
  for (const name of ['create-component', 'create-item']) {
    const entry = metadata.actionTypes[name];
    assert.deepEqual(entry.parameters.objectTypeParameter.dataType, { type: 'objectType' });
    assert.deepEqual(entry.operations, [{ type: 'createInterfaceObject', interfaceTypeApiName: 'ops.test.Creatable' }]);
    assert.deepEqual(metadata.actionTypesFullMetadata[name].fullLogicRules, [{
      type: 'createInterface', interfaceTypeApiName: 'ops.test.Creatable', objectType: 'objectTypeParameter',
      sharedPropertyArguments: { key: { type: 'parameterId', parameterId: 'key' }, title: { type: 'parameterId', parameterId: 'title' } },
      structPropertyArguments: {},
    }]);
  }
  assert.deepEqual(metadata.actionTypes['remove-component'].operations,
    [{ type: 'deleteInterfaceObject', interfaceTypeApiName: 'ops.test.Creatable' }]);
  assert.deepEqual(metadata.actionTypesFullMetadata['remove-component'].fullLogicRules,
    [{ type: 'deleteObject', objectToDelete: 'objectToDeleteParameter' }]);
  checkInheritedMetadata(metadata);
  const implementation = metadata.objectTypes.ProbeItem.implementsInterfaces2[component.id].propertiesV2;
  assert.equal(implementation.name.propertyApiName, 'label');
  assert.deepEqual(implementation.name, implementation['ops.test.name']);
  assert.equal(implementation['child.key'].propertyApiName, 'parentId');
  assert.deepEqual(implementation['child.key'], implementation['ops.test.child.key']);
  const selected = await fetcher(new URL('/api/v2/ontologies/' + rid + '/metadata', url).href, {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ objectTypes: ['ProbeItem'], interfaceTypes: [component.id], actionTypes: [], linkTypes: [], queryTypes: [] }),
  });
  assert.equal(selected.status, 200);
  const subset = await selected.json();
  assert.deepEqual(Object.keys(subset.objectTypes), ['ProbeItem']);
  assert.deepEqual(Object.keys(subset.interfaceTypes), [component.id]);
  assert.deepEqual(subset.objectTypes.ProbeItem.implementsInterfaces2[component.id].propertiesV2, implementation);
  assert.deepEqual(Object.keys(subset.interfaceTypes[component.id].allPropertiesV2).sort(), Object.keys(component.properties).sort());
  const original = structuredClone(metadata);
  const scratch = join(root, '.agent-output');
  await mkdir(scratch, { recursive: true });
  const dir = await mkdtemp(join(scratch, 'cast-'));
  try {
    const sdk = join(dir, 'sdk');
    await generateCheckedSdk(metadata, 'casts', sdk);
    assert.deepEqual(metadata, original);
    // Compile the same projections using the unmodified official generator.
    // The checked path alone can mask a missing wire mapping.
    const stock = join(dir, 'stock');
    await generateClientSdkVersionTwoPointZero(metadata, 'stock', {
      writeFile, readdir, async mkdir(path, options) { await mkdir(path, options); },
    }, stock, 'module');
    const plain = join(dir, 'stock.mts');
    await writeFile(plain, typeTest.replace('./sdk/', './stock/'));
    const source = join(dir, 'types.mts');
    await writeFile(source, typeTest + actionTypeTest + inheritanceTypes);
    await promisify(execFile)(join(root, 'node_modules/.bin/tsc'), [
      '--noEmit', '--pretty', 'false', '--module', 'nodenext', '--target', 'esnext', '--strict', '--skipLibCheck', source, plain,
    ]).catch(error => { throw new Error(error.stdout || error.message); });

    const bundle = join(dir, 'bundle.js');
    await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
    const direct = join(dir, 'stock.js');
    await build({ entryPoints: [join(stock, 'index.ts')], outfile: direct, bundle: true, format: 'esm', platform: 'node' });
    const raw = await import(pathToFileURL(direct).href);
    const { Component, ProbeItem, ProbeParent } = await import(pathToFileURL(bundle).href);
    for (const pkg of ['osdk-client-295', '@osdk/client', 'osdk-client-2105']) {
      const { createClient } = await import(pkg);
      let requests = 0;
      const client = createClient(url, rid, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: branch },
        (...args: Parameters<typeof fetch>) => { requests++; return fetcher(...args); });
      const stockRows = await client(raw.Component).fetchPage({ $select: ['name'] });
      assert.equal(stockRows.data.length, 2);
      for (const row of stockRows.data) {
        const item = row.$objectType === 'ProbeItem';
        const value = row.$as(item ? raw.ProbeItem : raw.ProbeParent);
        assert.equal(value.label, item ? 'Branch' : 'Parent');
        assert.equal(value[item ? 'parentId' : 'aux'], undefined);
      }
      const parts = client(Component);
      const partial = await parts.fetchPage({ $select: ['name'] });
      assert.equal(partial.data.length, 2);
      const before = requests;
      for (const row of partial.data) {
        const isItem = row.$objectType === 'ProbeItem';
        const value = row.$as(isItem ? ProbeItem : ProbeParent);
        assert.equal(value.label, isItem ? 'Branch' : 'Parent');
        assert.equal(value[isItem ? 'parentId' : 'aux'], undefined);
        assert.equal(value[isItem ? 'weight' : 'extra'], undefined);
        assert.equal(value.$as(Component)['child.key'], undefined);
        assert.throws(() => row.$as(isItem ? ProbeParent : ProbeItem));
      }
      assert.equal(requests, before);
      const filtered = parts.where({ 'child.key': 'x' }).narrowToType(ProbeItem).where({ weight: 8 });
      const narrowed = await filtered.fetchPage({ $select: ['weight'] });
      assert.equal(narrowed.data.length, 1);
      assert.equal(narrowed.data[0].weight, 8);
      assert.equal(narrowed.data[0].$as(Component).name, undefined);
      const reversed = client(ProbeItem).narrowToType(Component);
      const normal = (await reversed.fetchPage()).data;
      assert.equal(normal.length, 1);
      assert.equal(normal[0]['child.key'], 'x');
      assert.equal(normal[0].$as(ProbeItem).weight, undefined);
      const all = { $includeAllBaseObjectProperties: true };
      const combined = reversed.union(client(ProbeParent).narrowToType(Component));
      const full = await combined.fetchPage({ ...all, $pageSize: 1 });
      assert.ok(full.nextPageToken);
      const next = await combined.fetchPage({ ...all, $pageSize: 1, $nextPageToken: full.nextPageToken });
      const values = [...full.data, ...next.data].map(row => row.$objectType === 'ProbeItem'
        ? row.$as(ProbeItem).weight : row.$as(ProbeParent).extra);
      assert.deepEqual(values.sort(), [8, 'more']);
      await assert.rejects(filtered.fetchPage({ $select: ['name'] }), { errorName: 'PropertiesNotFound' });
    }
    await checkInheritance(url, rid, token, fetcher, pathToFileURL(bundle).href);
    await assertInterfaceActions(url, rid, token, fetcher, pathToFileURL(bundle).href);
    const { assertLifecycle } = await import('./interface-lifecycle.mts');
    await assertLifecycle(url, rid, token, fetcher, pathToFileURL(bundle).href);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
