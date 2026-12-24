// AWAI-4323: the action criteria of awai-toc-tps and mac-resource-control are
// pinned in PROVENANCE.json, and a changed condition is refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { criteriaOfModel, pinCriteria } from '../../src/osdk/criteria-digest.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { REGISTRY } from '../../src/osdk/sources.mts';

const root = path.resolve(import.meta.dirname, '../..');
const pinned = (id: string) => JSON.parse(readFileSync(path.join(root, REGISTRY.find((entry) => entry.id === id)!.vendored!, 'PROVENANCE.json'), 'utf8')).actionCriteria;

test('both ontologies carry a pin, and every pin equals the committed model', () => {
  const withPin = REGISTRY.filter((entry) => entry.vendored && pinned(entry.id)).map((entry) => entry.id);
  for (const id of ['awai-toc-tps', 'mac-resource-control']) assert.ok(withPin.includes(id), id);
  for (const id of withPin) assert.deepEqual(pinCriteria(criteriaOfModel(loadModels([id])[0]!)), pinned(id), id);
});

test('another operator, value, message or a missing criterion changes the digest; key order does not', () => {
  const read = () => structuredClone(criteriaOfModel(loadModels(['awai-toc-tps'])[0]!)) as any;
  const good = pinCriteria(read()).sha256, first = (c: any) => c['create-bowtie-stage'][0];
  const edits: Record<string, (c: any) => void> = {
    operator: (c) => { first(c).condition.comparison.operator = 'EQUALS'; },
    value: (c) => { first(c).condition.comparison.right.staticValue.stringList.strings.push('other'); },
    message: (c) => { first(c).failureMessage = 'changed'; },
    missing: (c) => { c['create-bowtie-stage'].pop(); },
  };
  for (const [name, edit] of Object.entries(edits)) { const c = read(); edit(c); assert.notEqual(pinCriteria(c).sha256, good, name); }
  const turned = Object.fromEntries(Object.entries(read()).reverse()) as any;
  first(turned).condition = Object.fromEntries(Object.entries(first(turned).condition).reverse());
  assert.equal(pinCriteria(turned).sha256, good);
});
