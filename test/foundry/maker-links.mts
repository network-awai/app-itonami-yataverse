import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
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
