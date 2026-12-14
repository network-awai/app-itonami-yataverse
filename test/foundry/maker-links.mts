import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPlatformClient } from '@osdk/client';
import { OntologiesV2 as Ontologies293, ObjectTypesV2 as ObjectTypes293, OntologyInterfaces as Interfaces293 } from 'osdk-ontologies-293';
import { generateClientSdkVersionTwoPointZero } from '@osdk/generator';
import { build } from 'esbuild';
import { validateIr } from '../../src/osdk/acceptance.mts';

const root = resolve(import.meta.dirname, '../..');
const scratch = join(root, '.agent-output');
const source = `
import { defineInterface, defineInterfaceLinkConstraint, defineLink, defineObject } from '@osdk/maker';
const properties = { title: { type: 'string' } };
const work = defineInterface({ apiName: 'Work', displayName: 'Work', properties });
const person = defineInterface({ apiName: 'Person', displayName: 'Person', properties });
defineInterfaceLinkConstraint({ apiName: 'assignedTasks', from: person, toMany: work });
defineInterfaceLinkConstraint({ apiName: 'assigneePerson', from: work, toOne: person, required: false });
const props = { id: { type: 'string' }, label: { type: 'string' } };
const propertyMapping = [{ interfaceProperty: 'title', mapsTo: 'label' }];
const keys = { primaryKeyPropertyApiName: 'id', titlePropertyApiName: 'label' };
const apiName = 'employeeTasks';
const employee = defineObject({
  apiName: 'Employee', displayName: 'Employee', pluralDisplayName: 'Employees', ...keys, properties: props,
  implementsInterfaces: [{ implements: person, propertyMapping,
    linkImplementations: { assignedTasks: [{ linkTypeApiName: apiName, sideApiName: 'tasks' }] },
  }],
});
const task = defineObject({
  apiName: 'Task', displayName: 'Task', pluralDisplayName: 'Tasks', ...keys,
  properties: { ...props, employeeId: { type: 'string' } },
  implementsInterfaces: [{ implements: work, propertyMapping,
    linkImplementations: { assigneePerson: [{ linkTypeApiName: apiName, sideApiName: 'assignee' }] },
  }],
});
defineLink({
  apiName, one: { object: employee, metadata: { apiName: 'tasks' } },
  toMany: { object: task, metadata: { apiName: 'assignee' } }, manyForeignKeyProperty: 'employeeId',
});
`;

export const employee = 'team.people.Employee', task = 'team.people.Task';
const person = 'team.people.Person', work = 'team.people.Work';
const forward = 'team.people.assignedTasks', reverse = 'team.people.assigneePerson';
export const rows = {
  [employee]: [{ id: 'e1', label: 'Taylor' }, { id: 'e2', label: 'Sam' }],
  [task]: [
    { id: 't1', label: 'First', employeeId: 'e1' },
    { id: 't2', label: 'Second', employeeId: 'e1' },
    { id: 't3', label: 'Third', employeeId: 'e2' },
  ],
};

export function compileLinks(transform = (text: string) => text, namespace = 'team.people.') {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'maker-links-'));
  try {
    const input = join(dir, 'ontology.mts'), output = join(dir, 'ontology.ir.json');
    writeFileSync(input, transform(source));
    execFileSync(process.execPath, [join(root, 'scripts/osdk/compile-ontologies.mts'), '--child', input, output, namespace],
      { stdio: 'pipe' });
    return JSON.parse(readFileSync(output, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function linkModel(ir = compileLinks()) {
  const { findings, model } = validateIr(ir, 'people', 'team.people.');
  assert.deepEqual(findings, []);
  assert.ok(model);
  return model;
}

export function compileLinkActions(transform = (text: string) => text) {
  return compileLinks(text => transform(text + `
import { defineCreateInterfaceLinkAction, defineDeleteInterfaceLinkAction } from '@osdk/maker';
defineCreateInterfaceLinkAction({ apiName: 'create-assignment', from: person, interfaceLink: 'assignedTasks' });
defineDeleteInterfaceLinkAction({ apiName: 'delete-assignment', from: person, interfaceLink: 'assignedTasks' });
defineCreateInterfaceLinkAction({ apiName: 'new-owner', from: work, interfaceLink: 'assigneePerson' });
defineDeleteInterfaceLinkAction({ apiName: 'remove-owner', from: work, interfaceLink: 'assigneePerson' });
`));
}

export const longRows = {
  [employee]: [{ id: '0', label: 'Taylor' }, { id: '9007199254740993', label: 'Sam' }],
  [task]: [
    { id: '1', label: 'First', employeeId: '0' },
    { id: '2', label: 'Second', employeeId: '0' },
    { id: '3', label: 'Third', employeeId: '9007199254740993' },
  ],
};

export async function assertLinkActions(url: string, rid: string, token: string, fetcher: typeof fetch, backed = true, data = rows) {
  const [{ id: e1 }, { id: e2 }] = data[employee];
  const [{ id: t1 }, { id: t2 }, { id: t3 }] = data[task];
  const response = await fetcher(new URL('/api/v2/ontologies/' + rid + '/fullMetadata?includeActionTypeFullMetadata=true', url).href,
    { headers: { authorization: 'Bearer ' + token } });
  assert.equal(response.status, 200);
  const metadata = await response.json();
  for (const name of [employee, task]) assert.equal(metadata.objectTypes[name].objectType.titleProperty, 'label');
  const platform293 = createPlatformClient(url, async () => token, undefined, fetcher);
  const preview = { preview: true };
  const list = await Interfaces293.listObjectsForInterface(platform293, rid, work,
    { ...preview, select: ['title'], orderBy: 'properties.title:asc', pageSize: 2, excludeRid: true });
  assert.equal(list.totalCount, '3');
  assert.ok(list.nextPageToken);
  assert.deepEqual(list.data.map(row => [row.__apiName, row.label, row.__rid, row.employeeId]),
    [[task, 'First', undefined, undefined], [task, 'Second', undefined, undefined]]);
  const next = await Interfaces293.listObjectsForInterface(platform293, rid, work,
    { ...preview, select: ['title'], orderBy: 'properties.title:asc', pageSize: 2, excludeRid: true, pageToken: list.nextPageToken });
  assert.deepEqual(next.data.map(row => row.label), ['Third']);
  await assert.rejects(Interfaces293.listObjectsForInterface(platform293, rid, person,
    { ...preview, select: ['title'], pageSize: 2, excludeRid: true, pageToken: list.nextPageToken }),
  { statusCode: 400, errorName: 'InvalidPageToken' });
  const projection = {
    selectedInterfacePropertyTypes: ['title'], selectedSharedPropertyTypes: [], selectedObjectTypes: [task],
    otherInterfaceTypes: [], augmentedProperties: {}, augmentedSharedPropertyTypes: {}, augmentedInterfacePropertyTypes: {},
  };
  const match = { type: 'eq' as const, field: 'title', value: 'First' };
  const found = await Interfaces293.search(platform293, rid, work, { ...projection, where: match }, preview);
  assert.equal(found.totalCount, '1');
  assert.equal(found.data[0].label, 'First');
  assert.equal(found.data[0].employeeId, undefined);
  assert.ok(found.data[0].__rid);
  const count = await Interfaces293.aggregate(platform293, rid, work, {
    aggregation: [{ type: 'count', name: 'total' }], groupBy: [], where: match,
  }, preview);
  assert.equal(count.accuracy, 'ACCURATE');
  assert.equal(Number(count.data[0].metrics[0].value), 1);
  const linked = await Interfaces293.listInterfaceLinkedObjects(platform293, rid, person, employee, String(e1), forward,
    { ...preview, select: ['title'], orderBy: 'p.title:desc', pageSize: 1 });
  assert.equal(Object.hasOwn(linked, 'totalCount'), false);
  assert.deepEqual(linked.data.map(row => row.label), ['Second']);
  assert.ok(linked.nextPageToken);
  const last = await Interfaces293.listInterfaceLinkedObjects(platform293, rid, person, employee, String(e1), forward,
    { ...preview, select: ['title'], orderBy: 'p.title:desc', pageSize: 1, pageToken: linked.nextPageToken });
  assert.deepEqual(last.data.map(row => row.label), ['First']);
  const reversePage = await Interfaces293.listInterfaceLinkedObjects(platform293, rid, work, task, String(t3), reverse,
    { ...preview, select: ['title'] });
  assert.deepEqual(reversePage.data.map(row => row.label), ['Sam']);
  await assert.rejects(Interfaces293.listInterfaceLinkedObjects(platform293, rid, person, task, String(t1), forward,
    { ...preview, select: [] }), { statusCode: 404, errorName: 'ObjectTypeNotFound' });
  await assert.rejects(Interfaces293.listInterfaceLinkedObjects(platform293, rid, person, employee, String(e1), 'missing',
    { ...preview, select: [] }), { statusCode: 404, errorName: 'InterfaceLinkTypeNotFound' });
  await assert.rejects(Interfaces293.search(platform293, rid, work, { ...projection, selectedObjectTypes: [employee] }, preview),
    { statusCode: 404, errorName: 'ObjectTypeNotFound' });
  await assert.rejects(Interfaces293.listObjectsForInterface(platform293, rid, work, { ...preview, select: ['employeeId'] }),
    { statusCode: 400, errorName: 'PropertiesNotFound' });
  const selected293 = await Ontologies293.loadMetadata(platform293, rid, {
    objectTypes: [employee, task], interfaceTypes: [], linkTypes: ['tasks', 'assignee'], actionTypes: [], queryTypes: [],
  }, { preview: true });
  const sides = await Promise.all([[employee, 'tasks'], [task, 'assignee']].map(async ([type, side]) => {
    const detail = await ObjectTypes293.getOutgoingLinkType(platform293, rid, type, side, {});
    const list = await ObjectTypes293.listOutgoingLinkTypes(platform293, rid, type, {});
    assert.deepEqual(list.data.find(item => item.apiName === side), detail);
    assert.deepEqual(metadata.objectTypes[type].linkTypes.find(item => item.apiName === side), detail);
    assert.deepEqual(selected293.objectTypes[type].linkTypes.find(item => item.apiName === side), detail);
    const full = await ObjectTypes293.getFullMetadata(platform293, rid, type, {});
    assert.deepEqual(full.linkTypes.find(item => item.apiName === side), detail);
    return detail;
  }));
  assert.deepEqual(sides.map(side => side.forward), [true, false]);
  assert.equal(sides[0].linkTypeRid, sides[1].linkTypeRid);
  const rids = [employee, task].map(type => metadata.objectTypes[type].objectType.rid);
  const batch = (ids: string[], filterLinkTypeRids: string[] = []) =>
    ObjectTypes293.getOutgoingLinkTypesByObjectTypeRidBatch(platform293, rid, {
      requests: ids.map(objectTypeRid => ({ objectTypeRid })), filterLinkTypeRids,
    }, { preview: true });
  const absent = 'ri.ontology.main.object-type.00000000-0000-4000-8000-000000000001';
  const byRid = (ids: string[]) => ObjectTypes293.getByRidBatch(platform293, rid,
    { requests: ids.map(objectTypeRid => ({ objectTypeRid })) }, { preview: true });
  const byName = (names: string[], includeLinkTypes?: boolean) => ObjectTypes293.getFullMetadataBatch(platform293, rid,
    { requests: names.map(objectType => ({ objectType })), includeLinkTypes }, { preview: true, includeDatasources: true });
  assert.deepEqual((await byRid([rids[1], absent, rids[0]])).data,
    [metadata.objectTypes[task].objectType, metadata.objectTypes[employee].objectType]);
  assert.deepEqual((await byName([task, 'Missing', employee, task], true)).data,
    [metadata.objectTypes[task], metadata.objectTypes[employee], metadata.objectTypes[task]]);
  assert.deepEqual((await byName([employee])).data, [{ ...metadata.objectTypes[employee], linkTypes: [] }]);
  assert.deepEqual((await byName(['constructor', '__proto__', 'toString'], true)).data, []);
  assert.equal((await byRid(Array(100).fill(rids[0]))).data.length, 100);
  assert.equal((await byName(Array(100).fill(employee))).data.length, 100);
  for (const fail of [() => byRid(Array(101).fill(absent)), () => byName(Array(101).fill('Missing')),
    () => byRid(['']), () => byName(['']), () => byName([employee], 'true' as unknown as boolean)]) {
    await assert.rejects(fail(), { statusCode: 400, errorName: 'InvalidBatchRequest' });
  }
  const both = { data: { [rids[0]]: [sides[0]], [rids[1]]: [sides[1]] } };
  assert.deepEqual(await batch([...rids, absent, ...rids]), both);
  assert.deepEqual(await batch(rids, [sides[0].linkTypeRid]), both);
  assert.deepEqual(await batch(rids, ['ri.ontology.main.link-type.00000000-0000-4000-8000-000000000002']),
    { data: { [rids[0]]: [], [rids[1]]: [] } });
  assert.deepEqual(await batch(Array(100).fill(rids[0])), { data: { [rids[0]]: [sides[0]] } });
  await assert.rejects(batch(Array(101).fill(rids[0])), { statusCode: 400, errorName: 'InvalidBatchRequest' });
  assert.equal(sides[0].foreignKeyPropertyApiName, undefined);
  if (backed) assert.equal(sides[1].foreignKeyPropertyApiName, 'employeeId');
  for (const [name, type] of [['create-assignment', 'createInterfaceLink'], ['delete-assignment', 'deleteInterfaceLink']]) {
    assert.deepEqual(metadata.actionTypesFullMetadata['team.people.' + name].fullLogicRules, [{
      type, interfaceTypeApiName: person, interfaceLinkTypeApiName: forward, sourceObject: 'source', targetObject: 'target',
    }]);
  }
  const dir = mkdtempSync(join(scratch, 'link-actions-'));
  try {
    const sdk = join(dir, 'sdk');
    await generateClientSdkVersionTwoPointZero(metadata, 'links', {
      writeFile, readdir, async mkdir(path, options) { await mkdir(path, options); },
    }, sdk, 'module');
    const bundle = join(dir, 'bundle.js');
    await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
    const { Employee, Person, Work, Task, createAssignment, deleteAssignment, newOwner, removeOwner } = await import(pathToFileURL(bundle).href);
    const initial = [[t1, t2], [t3], [e2]];
    const moved = [[t1, t2, t3], [], [e1]];
    const free = [[t1, t2], [], []];
    for (const pkg of ['osdk-client-295', '@osdk/client', 'osdk-client-2105']) {
      const { createClient } = await import(pkg);
      const client = createClient(url, rid, async () => token, {}, fetcher);
      // An interface Action needs both identifiers. Passing the whole SDK
      // instance here would serialize just the primary key.
      const owners = (await client(Person).fetchPage()).data;
      const jobs = (await client(Work).fetchPage()).data;
      const reference = (items: { $objectType: string; $primaryKey: string | number }[], id: string, apiName: string) => {
        const row = items.find(item => item.$objectType === apiName && item.$primaryKey === id);
        assert.ok(row);
        return { $objectType: apiName, $primaryKey: row.$primaryKey };
      };
      const worker = (id: string) => reference(owners, id, Employee.apiName);
      const job = (id: string) => reference(jobs, id, Task.apiName);
      assert.equal(owners.find((row: any) => row.$primaryKey === e1)?.$title, 'Taylor');
      assert.equal(jobs.find((row: any) => row.$primaryKey === t3)?.$title, 'Third');
      const keys = async (iface: object, title: string, name: string) =>
        (await client(iface).where({ title }).pivotTo(name).fetchPage()).data.map((row: any) => row.$primaryKey).sort();
      async function read() {
        const pivots = await Promise.all([keys(Person, 'Taylor', forward), keys(Person, 'Sam', forward), keys(Work, 'Third', reverse)]);
        const result = await client(Task).where({ id: t3 }).fetchPage();
        assert.equal(result.data.length, 1);
        assert.equal(result.data[0].$primaryKey, t3);
        assert.equal(result.data[0].id, t3);
        assert.equal(result.data[0].$title, 'Third');
        assert.equal(result.data[0].employeeId ?? null, backed ? pivots[2][0] ?? null : e2);
        return pivots;
      }
      const create = client(createAssignment);
      const valid = { source: worker(e1), target: [job(t3)] };
      const invalid = { ...valid, target: [job(t3), { $objectType: task, $primaryKey: '404' }] };
      assert.equal((await create.applyAction(invalid, { $validateOnly: true })).result, 'INVALID');
      await assert.rejects(create.batchApplyAction([valid, invalid]), (e: any) => e.errorName === 'ActionValidationFailed');
      assert.deepEqual(await read(), initial);
      async function apply(action: object, params: object, expected: string[][], added: number, deleted: number) {
        const before = await read();
        const request = client(action);
        assert.equal((await request.applyAction(params, { $validateOnly: true })).result, 'VALID');
        assert.deepEqual(await read(), before);
        const changes = await request.applyAction(params, { $returnEdits: true });
        assert.deepEqual(changes.modifiedObjects, backed && (added || deleted) ? [{ objectType: task, primaryKey: t3 }] : []);
        assert.equal(changes.addedLinks.length, added);
        assert.equal(changes.deletedLinksCount, deleted);
        for (const edge of [...changes.addedLinks, ...changes.deletedLinks]) {
          assert.ok([e1, e2].includes(edge.aSideObject.primaryKey));
          assert.equal(edge.linkTypeApiNameAtoB, 'tasks');
          assert.equal(edge.linkTypeApiNameBtoA, 'assignee');
          assert.equal(edge.bSideObject.primaryKey, t3);
        }
        assert.deepEqual(await read(), expected);
      }
      await apply(createAssignment, valid, moved, 1, 1);
      await apply(deleteAssignment, { source: worker(e2), target: job(t3) }, moved, 0, 0);
      await apply(deleteAssignment, { source: worker(e1), target: job(t3) }, free, 0, 1);
      await apply(newOwner, { source: job(t3), target: worker(e1) }, moved, 1, 0);
      await apply(removeOwner, { source: job(t3), target: worker(e1) }, free, 0, 1);
      await apply(newOwner, { source: job(t3), target: worker(e2) }, initial, 1, 0);
      await create.batchApplyAction([valid, { source: worker(e2), target: [job(t3)] }]);
      assert.deepEqual(await read(), initial);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function assertLinkPivots(url: string, rid: string, token: string, fetcher: typeof fetch) {
  const response = await fetcher(new URL('/api/v2/ontologies/' + rid + '/fullMetadata', url).href,
    { headers: { authorization: 'Bearer ' + token } });
  assert.equal(response.status, 200);
  const metadata = await response.json();
  assert.deepEqual(metadata.objectTypes[employee].implementsInterfaces2[person].links, { [forward]: ['tasks'] });
  assert.deepEqual(metadata.objectTypes[task].implementsInterfaces2[work].links, { [reverse]: ['assignee'] });
  assert.equal(metadata.interfaceTypes[person].links[forward].required, true);
  assert.equal(metadata.interfaceTypes[work].links[reverse].cardinality, 'ONE');
  const dir = mkdtempSync(join(scratch, 'link-sdk-'));
  try {
    const sdk = join(dir, 'sdk');
    await generateClientSdkVersionTwoPointZero(metadata, 'links', {
      writeFile, readdir, async mkdir(path, options) { await mkdir(path, options); },
    }, sdk, 'module');
    const bundle = join(dir, 'bundle.js');
    await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
    const { Person } = await import(pathToFileURL(bundle).href);
    for (const pkg of ['osdk-client-295', '@osdk/client', 'osdk-client-2105']) {
      const { createClient } = await import(pkg);
      const client = createClient(url, rid, async () => token, {}, fetcher);
      const tasks = client(Person).where({ title: 'Taylor' }).pivotTo(forward);
      const page = await tasks.fetchPage({ $select: ['title'] });
      assert.deepEqual(page.data.map((row: any) => [row.$primaryKey, row.title]).sort(), [['t1', 'First'], ['t2', 'Second']]);
      const people = await tasks.pivotTo(reverse).fetchPage();
      assert.deepEqual(people.data.map((row: any) => [row.$primaryKey, row.title]), [['e1', 'Taylor']]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
