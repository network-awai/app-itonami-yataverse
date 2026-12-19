import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { generateCheckedSdk, interfaceKeyConflicts } from '../../src/osdk/generate-sdk.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';

const root = join(import.meta.dirname, '../..');
const local = 'ops.test.Component';
async function metadata(apiName: string, fields: string[]) {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({
    models: [model], token, seed: false,
    interfaces: [{ id: apiName, implementingTypes: ['ProbeItem'], properties: fields,
      propertyMapping: { ProbeItem: Object.fromEntries(fields.map((key, i) => [key, ['label', 'itemId', 'parentId'][i]])) } }],
  });
  try {
    const response = await fetch(new URL('/api/v2/ontologies/' + model.rid + '/fullMetadata', server.url),
      { headers: { authorization: 'Bearer ' + token } });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(Object.keys(result.interfaceTypes[apiName].allPropertiesV2).sort(), [...fields].sort());
    return result;
  } finally {
    await server.close();
  }
}

test('SDK generation stops before writing ambiguous keys, preserving the Platform schema and any prior output', async t => {
  const scratch = join(root, '.agent-output');
  await fs.mkdir(scratch, { recursive: true });
  const dir = await fs.mkdtemp(join(scratch, 'interface-key-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const out = join(dir, 'sdk');
  const cases = [
    ['quantity', 'ops.test.quantity', 'duplicate-generated-key', 'quantity'],
    ['ops.test.child.quantity', 'child.quantity', 'duplicate-generated-key', 'child.quantity'],
    ['ops.test.ops.test.child.quantity', 'ops.test.child.quantity', 'shadows-declaration', 'ops.test.child.quantity'],
    ['ops.test.ops.test.quantity', 'foreign.quantity', 'runtime-strips-namespace', 'ops.test.quantity'],
  ];
  for (const [a, b, reason, key] of cases) {
    for (const fields of [[a, b], [b, a]]) {
      const schema = await metadata(local, fields);
      const keys = schema.objectTypes.ProbeItem.implementsInterfaces2[local].propertiesV2;
      assert.equal(keys[fields[0]].propertyApiName, 'label');
      assert.equal(keys[fields[1]].propertyApiName, 'itemId');
      const conflicts = interfaceKeyConflicts(schema);
      assert.equal(conflicts.length, 1);
      assert.equal(conflicts[0].reason, reason);
      assert.equal(conflicts[0].interfaceType, local);
      assert.equal(conflicts[0].key, key);
      assert.ok(conflicts[0].properties.includes(a));
      await assert.rejects(generateCheckedSdk(schema, 'fixture', out), /ambiguous interface keys/);
      assert.deepEqual(await fs.readdir(dir), []);
    }
  }
  const valid = await metadata(local, ['ops.test.quantity', 'ops.test.child.quantity', 'other.quantity']);
  await generateCheckedSdk(valid, 'fixture', out);
  const path = join(out, 'ontology/interfaces/Component.ts');
  const original = await fs.readFile(path, 'utf8');
  assert.match(original, /'child\.quantity'/);
  const invalid = await metadata(local, ['quantity', 'ops.test.quantity']);
  await assert.rejects(generateCheckedSdk(invalid, 'fixture', out), /duplicate-generated-key/);
  assert.equal(await fs.readFile(path, 'utf8'), original);
});

test('interface preflight preserves other namespaces, legacy and inherited metadata, and reports malformed CLI input', async () => {
  const valid = await metadata('Component', ['quantity', 'ops.test.quantity']);
  const nested = await metadata(local, ['ops.test.ops.test.child.quantity', 'ops.testing.quantity']);
  assert.deepEqual(interfaceKeyConflicts(nested), []);
  const invalid = await metadata(local, ['ops.test.quantity', 'quantity']);
  const def = invalid.interfaceTypes[local];
  def.allProperties = def.allPropertiesV2;
  def.allPropertiesV2 = {};
  def.properties = {};
  assert.equal(interfaceKeyConflicts(invalid)[0].reason, 'duplicate-generated-key');
  const check = (input: string) => spawnSync(process.execPath, [join(root, 'scripts/osdk/check-interface-keys.mts')],
    { encoding: 'utf8', input });
  assert.equal(check(JSON.stringify(valid)).status, 0);
  const failure = check(JSON.stringify(invalid));
  assert.equal(failure.status, 1);
  assert.deepEqual(JSON.parse(failure.stdout).conflicts, interfaceKeyConflicts(invalid));
  assert.equal(check('{"interfaceTypes":{"Broken":{"apiName":"Broken","properties":[]}}}').status, 2);
  const malformed = check('not-json-private-input');
  assert.equal(malformed.status, 2);
  assert.doesNotMatch(malformed.stderr, /private-input/);
});

test('SDK casts map legacy implementations once and reject conflicting implementation keys before any writes', async t => {
  const scratch = join(root, '.agent-output');
  await fs.mkdir(scratch, { recursive: true });
  const dir = await fs.mkdtemp(join(scratch, 'cast-mappings-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const schema = await metadata(local, ['ops.test.name', 'ops.test.child.key', 'other.key']);
  const impl = schema.objectTypes.ProbeItem.implementsInterfaces2[local];
  const fields = impl.propertiesV2;
  assert.deepEqual(fields.name, fields['ops.test.name']);
  assert.deepEqual(fields['child.key'], fields['ops.test.child.key']);
  assert.equal(fields.key, undefined);
  assert.equal(fields['other.key'].propertyApiName, 'parentId');
  fields.name = { ...fields['ops.test.name'], propertyApiName: 'weight' };
  await assert.rejects(generateCheckedSdk(schema, 'fixture', dir), /Unsafe interface implementation key/);
  assert.deepEqual(await fs.readdir(dir), []);
  fields.name = { ...fields['ops.test.name'], extra: true };
  await assert.rejects(generateCheckedSdk(schema, 'fixture', dir), /Unsafe interface implementation key/);
  impl.propertiesV2 = {};
  impl.properties = { 'ops.test.name': 'label', 'ops.test.child.key': 'itemId', 'other.key': 'parentId' };
  const original = structuredClone(schema);
  await generateCheckedSdk(schema, 'fixture', dir);
  assert.deepEqual(schema, original);
  const generated = await fs.readFile(join(dir, 'ontology/objects/ProbeItem.ts'), 'utf8');
  assert.match(generated, /name: 'label'/);
  assert.match(generated, /'child\.key': 'itemId'/);
  assert.match(generated, /'other\.key': 'parentId'/);
});
