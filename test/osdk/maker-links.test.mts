import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { validateIr } from '../../src/osdk/acceptance.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { assertLinkPivots, compileLinks, employee, linkModel, rows, task } from '../foundry/maker-links.mts';

test('Maker CLI preserves explicit link sides in the IR and generated SDK on loopback', async t => {
  const ir = compileLinks();
  const model = linkModel(ir);
  const bindings = (type: string) => ir.ontology.objectTypes[type].objectType.implementsInterfaces2[0].linksV2;
  assert.deepEqual(bindings(employee).assignedTasks, [{
    linkTypeRid: 'employee-tasks', startingFromLinkTypeSide: { type: 'oneToManyLinkTypeSide', oneToManyLinkTypeSide: 'ONE_SIDE' },
  }]);
  assert.equal(bindings(task).assigneePerson[0].startingFromLinkTypeSide.oneToManyLinkTypeSide, 'MANY_SIDE');
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll(rows);
  await assertLinkPivots(server.url, model.rid, token, fetch);
});

test('link declarations reject unknown, missing, ambiguous, reversed or incompatible implementations', () => {
  const original = compileLinks();
  function reject(change: (binding: any, link: any) => void, error: RegExp) {
    const ir = structuredClone(original);
    const binding = ir.ontology.objectTypes[employee].objectType.implementsInterfaces2[0].linksV2;
    change(binding, ir.ontology.interfaceTypes['team.people.Person'].interfaceType.links[0]);
    const { findings, model } = validateIr(ir, 'people', 'team.people.');
    assert.equal(model, undefined);
    assert.ok(findings.some(issue => issue.code === 'ir-convert' && error.test(issue.message)), JSON.stringify(findings));
  }
  reject(b => delete b.assignedTasks, /missing required interface link/);
  reject(b => b.extra = b.assignedTasks, /invalid interface link mapping/);
  reject(b => b['team.people.assignedTasks'] = b.assignedTasks, /invalid interface link mapping/);
  reject(b => b.assignedTasks.push(b.assignedTasks[0]), /duplicate implementing side/);
  reject(b => b.assignedTasks[0].linkTypeRid = 'other', /invalid implementing side/);
  reject(b => b.assignedTasks[0].startingFromLinkTypeSide.oneToManyLinkTypeSide = 'MANY_SIDE', /invalid implementing side/);
  reject((_, l) => l.linkedEntityTypeId.interfaceType = 'team.people.Person', /invalid interface link target/);
  reject((_, l) => l.linkedEntityTypeId.interfaceType = 'unknown', /unknown interface link target/);
  reject((_, l) => l.cardinality = 'SINGLE', /invalid interface link cardinality/);
  assert.throws(() => compileLinks(s => s.replace("sideApiName: 'tasks'", "sideApiName: 'assignee'")), /invalid implementing side/);
  const ir = structuredClone(original);
  ir.ontology.objectTypes[task].objectType.implementsInterfaces2[0].linksV2 = {};
  const optional = linkModel(ir).interfaces!.find(i => i.id === 'team.people.Work')!;
  assert.ok(optional.links?.['team.people.assigneePerson']);
  assert.equal(optional.linkMapping, undefined);
});

test('Maker link sides also survive unqualified pairs, inheritance and one-to-one hints', () => {
  const pairs = compileLinks(text => text.replace('toOne: person', 'toMany: person')
    .replace('one: { object: employee', 'many: { object: employee')
    .replace("manyForeignKeyProperty: 'employeeId',", ''), '');
  const pair = validateIr(pairs, 'people');
  assert.deepEqual(pair.findings, []);
  assert.deepEqual(pair.model?.interfaces?.find(i => i.id === 'Person')?.linkMapping, { Employee: { assignedTasks: ['tasks'] } });
  assert.deepEqual(pair.model?.interfaces?.find(i => i.id === 'Work')?.linkMapping, { Task: { assigneePerson: ['assignee'] } });
  const one = compileLinks(text => text.replace('toMany: work', 'toOne: work')
    .replace('apiName, one:', "apiName, cardinality: 'OneToOne', one:"));
  const person = linkModel(one).interfaces!.find(i => i.id === 'team.people.Person')!;
  assert.equal(person.links!['team.people.assignedTasks'].cardinality, 'ONE');
  const inherited = compileLinks(text => text.replace('const employee =', `
const member = defineInterface({ apiName: 'Member', displayName: 'Member', extends: person, properties: {} });
const employee =`).replace('implements: person', 'implements: member'));
  const interfaces = linkModel(inherited).interfaces!;
  const parent = interfaces.find(i => i.id === 'team.people.Person')!;
  const member = interfaces.find(i => i.id === 'team.people.Member')!;
  assert.deepEqual(parent.linkMapping, { [employee]: { 'team.people.assignedTasks': ['tasks'] } });
  assert.deepEqual(member.linkMapping, parent.linkMapping);
});
