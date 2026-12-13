import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createPlatformClient } from '@osdk/client';
import { OntologiesV2 } from '@osdk/foundry.ontologies';
import { defineInterface, defineObject, defineOntology, defineSharedPropertyType } from '@osdk/maker';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../../src/ontology.mts';
import { validateIr } from '../../src/osdk/acceptance.mts';
import { carObjectSetSchema } from '../../src/osdk/car-object-sets.mts';
import { interfaceScopes } from '../../src/osdk/interface-sets.mts';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { ontologyFullMetadata } from '../../src/osdk/ontology-metadata.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';

async function source() {
  return defineOntology('', () => {
    const name = defineSharedPropertyType({ apiName: 'name', type: 'string', displayName: 'Name' });
    const email = defineSharedPropertyType({ apiName: 'email', type: 'string', displayName: 'Email' });
    const skills = defineSharedPropertyType({ apiName: 'skills', type: 'string', array: true, displayName: 'Skills' });
    const secret = defineSharedPropertyType({ apiName: 'secret', type: 'string', displayName: 'Hidden' });
    defineInterface({ apiName: 'Future', displayName: 'Future', properties: { secret } });
    const base = defineInterface({ apiName: 'Party', displayName: 'Party', properties: { name } });
    const worker = defineInterface({
      apiName: 'Worker', displayName: 'Worker', extends: [base],
      properties: { email: { sharedPropertyType: email, required: false }, title: { type: 'string' } },
    });
    defineObject({
      apiName: 'Employee', displayName: 'Employee', pluralDisplayName: 'Employees',
      primaryKeyPropertyApiName: 'id', titlePropertyApiName: 'label',
      properties: {
        id: { type: 'string' }, label: { type: 'string' }, role: { type: 'string' },
        abilities: { type: 'string', array: true, sharedPropertyType: skills },
      },
      implementsInterfaces: [{ implements: worker, propertyMapping: [
        { interfaceProperty: 'name', mapsTo: 'label' }, { interfaceProperty: 'title', mapsTo: 'role' },
      ] }],
    });
    defineObject({
      apiName: 'Private', displayName: 'Private', pluralDisplayName: 'Private',
      primaryKeyPropertyApiName: 'id', titlePropertyApiName: 'value',
      properties: { id: { type: 'string' }, value: { type: 'string', sharedPropertyType: secret } },
    });
  }, undefined);
}

const identity = { id: 'people', displayName: 'People', description: '' };
const selection = { objectTypes: [], interfaceTypes: [], actionTypes: [], linkTypes: [], queryTypes: [] };
const preview = { preview: true } as const;

test('shared catalog distinguishes explicit object backing and inherited interface mappings in restricted views', async t => {
  const { model, findings } = validateIr(await source(), identity.id);
  assert.deepEqual(findings, []);
  assert.ok(model);
  model.resident = { objectTypes: ['Employee'], actions: {} };
  for (const profile of ['full', 'resident'] as const) {
    const token = randomBytes(32).toString('base64url');
    const server = await startOsdkServer({ models: [model], token, seed: false, profile });
    t.after(() => server.close());
    const sdk = createPlatformClient(server.url, async () => token);
    const result = await OntologiesV2.getFullMetadata(sdk, model.rid, preview);
    const catalog = result.sharedPropertyTypes;
    assert.deepEqual(Object.keys(catalog).sort(), profile === 'full' ? ['email', 'name', 'secret', 'skills'] : ['email', 'name', 'skills']);
    if (profile === 'resident') assert.doesNotMatch(JSON.stringify(result), /secret|Hidden|Private|Future/);
    else {
      assert.deepEqual(result.interfaceTypes.Future.implementedByObjectTypes, []);
      assert.equal(result.interfaceTypes.Future.propertiesV2.secret.rid, catalog.secret.rid);
    }
    assert.deepEqual(catalog.skills.dataType, { type: 'array', subType: { type: 'string' } });
    assert.deepEqual(result.objectTypes.Employee.sharedPropertyTypeMapping, { skills: 'abilities' });
    assert.deepEqual(result.objectTypes.Employee.implementsInterfaces2.Worker.propertiesV2.name,
      { type: 'localPropertyImplementation', propertyApiName: 'label' });
    const child = result.interfaceTypes.Worker;
    assert.deepEqual(Object.keys(child.properties), ['email']);
    assert.deepEqual(Object.keys(child.allProperties).sort(), ['email', 'name']);
    assert.equal(child.propertiesV2.title.type, 'interfaceDefinedPropertyType');
    assert.equal(child.propertiesV2.email.type, 'interfaceSharedPropertyType');
    assert.equal(child.allPropertiesV2.email.requireImplementation, false);
    assert.equal(child.allPropertiesV2.name.rid, catalog.name.rid);
    assert.equal(child.allProperties.name.required, true);
    const load = async (objectTypes: string[], interfaceTypes: string[]): Promise<typeof catalog> =>
      (await OntologiesV2.loadMetadata(sdk, model.rid, { ...selection, objectTypes, interfaceTypes }, preview)).sharedPropertyTypes;
    assert.deepEqual(await load([], []), {});
    assert.deepEqual(await load(['Employee'], []), { skills: catalog.skills });
    assert.deepEqual(await load([], ['Worker']), { email: catalog.email, name: catalog.name });
    assert.deepEqual(await load(['Private'], []), profile === 'full' ? { secret: catalog.secret } : {});
  }
});

test('Maker fails closed on absent, conflicting and duplicate shared bindings', async () => {
  const ir = await source();
  const convert = () => fromMakerIr(ir, identity);
  const properties = ir.ontology.objectTypes.Employee.objectType.propertyTypes;
  const binding = properties.abilities;
  Object.assign(binding, { sharedPropertyTypeRid: 'secret' });
  assert.throws(convert, /invalid shared property binding/);
  Object.assign(binding, { sharedPropertyTypeRid: 'skills' });
  properties.duplicate = { ...binding, apiName: 'duplicate' };
  assert.throws(convert, /invalid shared property binding/);
  Reflect.deleteProperty(properties, 'duplicate');
  Reflect.deleteProperty(ir.ontology.sharedPropertyTypes, 'name');
  assert.throws(convert, /unknown shared property/);
});

const car = {
  id: 'shared', objectTypes: [{
    id: 'Employee', name: 'Employee', key: ['id'], attributes: { id: 'string', label: 'string' },
    implements: ['Party'], propertyMapping: { Party: { name: 'label' } }, sharedPropertyTypeMapping: { name: 'label' },
  }],
  interfaces: [{ id: 'Party', properties: { name: 'string' }, sharedProperties: { name: true } }],
  sharedPropertyTypes: { name: {
    type: 'string', displayName: 'Name', description: 'Preferred name', rid: 'ri.ontology.test.shared-property-type.name',
    typeClasses: [{ kind: 'render_hint', name: 'SORTABLE' }],
  } },
};

test('CAR round-trip keeps catalog identity, type classes, implementation requirement and concrete column', () => {
  const bytes = Reflect.get(buildOntologySnapshot(car), 'carBytes');
  assert.ok(bytes instanceof Uint8Array);
  const { registry } = verifyOntologySnapshot(bytes);
  const { model, interfaces } = carObjectSetSchema({ ...identity, apiName: 'people', rid: 'ri.ontology.test.ontology.people' }, registry, 100);
  const metadata = ontologyFullMetadata({}, model, interfaces, { actions: false, datasources: false });
  const name = metadata.sharedPropertyTypes.name;
  assert.equal(name.rid, car.sharedPropertyTypes.name.rid);
  assert.deepEqual(name.typeClasses, car.sharedPropertyTypes.name.typeClasses);
  assert.deepEqual(metadata.interfaceTypes.Party.properties.name, { ...name, required: true });
  assert.deepEqual(metadata.objectTypes.Employee.sharedPropertyTypeMapping, { name: 'label' });
  assert.deepEqual(interfaceScopes(model, [{ id: 'Other', properties: ['name'] }])[0].shared?.size, 0);
});

test('CAR rejects dangling references, inconsistent types and invalid shared declarations', () => {
  for (const invalid of [
    { sharedPropertyTypes: {} }, { sharedPropertyTypes: { name: { type: 'integer' } } },
    { objectTypes: [{ ...car.objectTypes[0], sharedPropertyTypeMapping: { name: 'missing' } }] },
    { interfaces: [{ ...car.interfaces[0], sharedProperties: { name: 'required' } }] },
    { objectTypes: [{ ...car.objectTypes[0], propertyMapping: { Party: {} } }] },
    { objectTypes: [{ ...car.objectTypes[0], propertyMapping: { Party: { name: 'missing' } } }] },
    { sharedPropertyTypes: { name: { type: 'string', typeClasses: ['wrong'] } } },
  ]) assert.throws(() => buildOntologySnapshot({ ...car, ...invalid }), /shared|implementation requirement/);
});

test('explicit legacy shared bindings and V2 implementations agree on a single backing column', async () => {
  const ir = await source();
  const employee = ir.ontology.objectTypes.Employee.objectType;
  const impl = employee.implementsInterfaces2[0];
  const legacy = { propertyTypeRid: 'label' };
  Object.assign(impl.properties, { name: legacy });
  const convert = () => fromMakerIr(ir, identity);
  const model = convert();
  const interfaces = interfaceScopes(model, model.interfaces!);
  const metadata = ontologyFullMetadata({}, model, interfaces, { actions: false, datasources: false });
  const item = metadata.objectTypes.Employee;
  assert.deepEqual(item.sharedPropertyTypeMapping, { name: 'label', skills: 'abilities' });
  assert.deepEqual(item.implementsInterfaces2.Worker.properties, { name: 'label' });
  legacy.propertyTypeRid = 'role';
  assert.throws(convert, /invalid legacy shared mapping/);
});
