import { defineInterface, defineObject, defineOntology, defineSharedPropertyType } from '@osdk/maker';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createPlatformClient } from '@osdk/client';
import { Actions } from '@osdk/foundry.ontologies';
import * as OntologyInterface from '@osdk/foundry.ontologies/OntologyInterface';
import { buildOntologySnapshot, projectTables, verifyOntologySnapshot } from '../../src/ontology.mts';
import { validateIr } from '../../src/osdk/acceptance.mts';
import { interfaceMetadata, interfaceScopes } from '../../src/osdk/interface-sets.mts';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';
import { captioned, detailed, inheritedIr, inheritedItem, inheritedModel, tagged } from '../foundry/inheritance.mts';

test('Maker derives ancestor mappings from the leaf and keeps the declaring property RID', async () => {
  const { model, findings } = validateIr(await inheritedIr(), 'inherit');
  assert.deepEqual(findings, []);
  assert.ok(model?.interfaces);
  const entries = interfaceScopes(model, model.interfaces);
  const [base, mid, leaf] = [captioned, tagged, detailed].map(iface => entries.find(s => s.type.apiName === iface.id)!);
  assert.deepEqual(base.mappings.get('ProbeItem'), { caption: 'label' });
  assert.deepEqual(mid.mappings.get('ProbeItem'), { caption: 'label', tagCode: 'parentId' });
  assert.deepEqual(leaf.mappings.get('ProbeItem'), inheritedItem);
  assert.equal(leaf.mappings.has('ProbeParent'), false);
  assert.deepEqual(interfaceMetadata(leaf).allPropertiesV2.caption, interfaceMetadata(base).allPropertiesV2.caption);
});

test('a resident that can see only the base implementation cannot discover or edit the leaf', async t => {
  const model = await inheritedModel();
  model.resident = { objectTypes: ['ProbeParent'], actions: { 'set-caption': 'validate-only' } };
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false, profile: 'resident' });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ProbeItem: [{ itemId: 'a', label: 'hidden', parentId: 'x' }], ProbeParent: [{ parentId: 'a', extra: 'shown' }] });
  const sdk = createPlatformClient(server.url, async () => token);
  const base = await OntologyInterface.get(sdk, model.rid, captioned.id, { preview: true });
  assert.deepEqual(base.implementedByObjectTypes, ['ProbeParent']);
  for (const item of [tagged, detailed]) {
    await assert.rejects(OntologyInterface.get(sdk, model.rid, item.id, { preview: true }), { errorName: 'InterfaceTypeNotFound' });
  }
  const refs = [{ objectTypeApiName: 'ProbeParent', primaryKeyValue: 'a' }, { objectTypeApiName: 'ProbeItem', primaryKeyValue: 'a' }, 'a'];
  for (const [i, ref] of refs.entries()) {
    const response = await Actions.apply(sdk, model.rid, 'set-caption', {
      parameters: { caption: 'edit', interfaceObjectToModifyParameter: ref }, options: { mode: 'VALIDATE_ONLY' },
    });
    assert.equal(response.validation?.result, i ? 'INVALID' : 'VALID');
  }
  assert.equal(store.get('ProbeItem', 'a')?.label, 'hidden');
});

test('Maker rejects invalid ancestors and type mismatches in a property declared by a grandparent', async () => {
  const ir = await inheritedIr();
  const defs = ir.ontology.interfaceTypes;
  const convert = () => fromMakerIr(ir, { id: 'probe', displayName: 'Probe', description: '' });
  const base = defs[captioned.id].interfaceType;
  base.extendsInterfaces = [detailed.id];
  assert.throws(convert, /cyclic interface/);
  base.extendsInterfaces = ['Absent'];
  assert.throws(convert, /unknown parent/);
  base.extendsInterfaces = [];
  const field = base.propertiesV3.caption;
  if (field.type !== 'sharedPropertyBasedPropertyType') throw new Error('unexpected property type');
  const original = field.sharedPropertyBasedPropertyType.sharedPropertyType.type;
  field.sharedPropertyBasedPropertyType.sharedPropertyType.type = { type: 'integer', integer: {} };
  assert.throws(convert, /incompatible shared property/);
  field.sharedPropertyBasedPropertyType.sharedPropertyType.type = original;
  const property = ir.ontology.objectTypes.ProbeParent.objectType.propertyTypes.extra;
  property.type = { type: 'integer', integer: {} };
  assert.throws(convert, /invalid interface field type/);
});

const parent = { id: 'Named', properties: { title: 'string' } };
const left = { id: 'Left', properties: { code: 'string' }, extendsInterfaces: ['Named'] };
const right = { id: 'Right', properties: { reference: 'string' }, extendsInterfaces: ['Named'] };
const both = { id: 'Both', properties: {}, extendsInterfaces: ['Left', 'Right'] };
const object = {
  id: 'Example', name: 'Example', key: ['id'],
  attributes: { id: 'string', label: 'string', extra: 'string', code: 'string' },
  implements: ['Both'], propertyMapping: { Both: { title: 'label', reference: 'extra' } },
};
test('verified CAR projects one row for a diamond and each SQL table exposes only its own and inherited properties', () => {
  const snapshot = buildOntologySnapshot({
    id: 'diamond', interfaces: [both, left, right, parent], objectTypes: [object],
    connectors: [{ id: 'source', objectType: object.id }],
    facts: [{ connectorId: 'source', id: 'a', label: 'Title', code: 'X', extra: 'Y' }],
  });
  const bytes = Reflect.get(snapshot, 'carBytes');
  assert.ok(bytes instanceof Uint8Array);
  const tables = projectTables(verifyOntologySnapshot(bytes));
  for (const [name, expected] of Object.entries({
    named: { title: 'Title' }, left: { title: 'Title', code: 'X' },
    right: { title: 'Title', reference: 'Y' }, both: { title: 'Title', code: 'X', reference: 'Y' },
  })) {
    const { rows } = tables.get(name);
    assert.equal(rows.length, 1);
    assert.deepEqual(Object.fromEntries(Object.entries(rows[0]).filter(([k]) => !k.startsWith('ontology_'))), expected);
  }
});

test('CAR rejects cycles, missing or repeated parents and ambiguous properties or ancestor mappings', () => {
  const compile = (interfaces: object[], type: object = object) => buildOntologySnapshot({ id: 'invalid', interfaces, objectTypes: [type] });
  assert.throws(() => compile([left]), /unknown parent/);
  assert.throws(() => compile([left, { ...parent, extendsInterfaces: ['Left'] }]), /cyclic/);
  assert.throws(() => compile([parent, { ...left, extendsInterfaces: ['Named', 'Named'] }]), /invalid parent/);
  assert.throws(() => compile([parent, left, { ...right, properties: left.properties }, both]), /ambiguous/);
  assert.throws(() => compile([parent, left, right], {
    ...object, implements: ['Left', 'Right'], propertyMapping: { Left: { title: 'label' }, Right: { title: 'extra' } },
  }), /conflicting implementation/);
});


test('inherited links retain the parent RID and map only to a visible target', () => {
  const model = deleteProbe();
  const declarations = [{
    id: 'Parent', properties: [],
    links: { owner: { linkedEntityApiName: { type: 'objectTypeApiName' as const, apiName: 'ProbeParent' }, cardinality: 'ONE' as const } },
  }, {
    id: 'Child', properties: [], extendsInterfaces: ['Parent'], implementingTypes: ['ProbeItem'],
    linkMapping: { ProbeItem: { owner: ['parent'] } },
  }];
  const [parent, child] = interfaceScopes(model, declarations);
  assert.deepEqual(interfaceMetadata(child).links, {});
  assert.deepEqual(interfaceMetadata(child).allLinks.owner, interfaceMetadata(parent).links.owner);
  for (const scope of [parent, child]) {
    assert.equal(scope.linkMappings.get('owner')?.get('ProbeItem')?.[0].apiName, 'parent');
  }
  const scoped = { ...model, objectTypes: { ProbeItem: model.objectTypes.ProbeItem } };
  for (const scope of interfaceScopes(scoped, declarations)) assert.deepEqual(interfaceMetadata(scope).allLinks, {});
});

test('shared parent properties stay required and an unmapped optional child field retains its declared type', async () => {
  const ir = await defineOntology('', () => {
    const name = defineSharedPropertyType({ apiName: 'name', type: 'string', displayName: 'Name' });
    const base = defineInterface({ apiName: 'Party', displayName: 'Party', properties: { name } });
    const worker = defineInterface({
      apiName: 'Worker', displayName: 'Worker', extends: [base],
      properties: { jobTitle: { type: 'string' }, hourlyRate: { type: 'double', required: false } },
    });
    defineObject({
      apiName: 'Employee', displayName: 'Employee', pluralDisplayName: 'Employees',
      primaryKeyPropertyApiName: 'id', titlePropertyApiName: 'name',
      properties: { id: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' } },
      implementsInterfaces: [{ implements: worker, propertyMapping: [
        { interfaceProperty: 'name', mapsTo: 'name' }, { interfaceProperty: 'jobTitle', mapsTo: 'role' },
      ] }],
    });
  }, undefined);
  const convert = () => fromMakerIr(ir, { id: 'party', displayName: 'Party', description: '' });
  const model = convert();
  const child = interfaceScopes(model, model.interfaces!).find(scope => scope.type.apiName === 'Worker')!;
  const { allPropertiesV2: props } = interfaceMetadata(child);
  assert.equal(props.name.requireImplementation, true);
  assert.equal(props.jobTitle.requireImplementation, true);
  assert.equal(props.hourlyRate.requireImplementation, false);
  assert.equal(props.hourlyRate.dataType.type, 'double');
  assert.equal(child.mappings.get('Employee')?.hourlyRate, undefined);
  const impl = ir.ontology.objectTypes.Employee.objectType.implementsInterfaces2[0];
  Reflect.deleteProperty(impl.propertiesV2, 'name');
  assert.throws(convert, /missing required interface mapping Employee.name/);
});
