// Spec Gap #3: closed allowedValues (oneOf) sets on action parameters are
// enforced by the server. Acceptance (Dev msg_86cd11ff1883, AWAI-4003): for
// each of set-site-permission.decision, revoke-site-permission.kind and
// delete-contribution-candidate.scope, an out-of-set value is
// (a) INVALID under VALIDATE_ONLY, (b) refused with 4xx when executed, and
// neither (a) nor (b) returns edits or changes persisted state (row count,
// rows and the data directory bytes are unchanged). It runs against the
// vendored itonami-browser model itself and against
// test/osdk/fixtures/oneof-probe, a maker ontology with the same value sets
// whose create actions also write the checked parameter into a property.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { oneOfProbe } from './load.mts';

type Json = any;
const root = fileURLToPath(new URL('../..', import.meta.url));

const CASES = [
  { action: 'set-site-permission', parameter: 'decision', allowed: ['allow', 'deny'], outside: 'maybe', base: { requestId: 1, origin: 'https://example.com' } },
  { action: 'revoke-site-permission', parameter: 'kind', allowed: ['camera', 'microphone', 'location'], outside: 'clipboard', base: { origin: 'https://example.com' } },
  { action: 'delete-contribution-candidate', parameter: 'scope', allowed: ['one', 'all'], outside: 'everything', base: {} },
];
const TARGETS = [
  { name: 'itonami-browser', model: () => loadModels(['itonami-browser'])[0] },
  { name: 'oneof-probe', model: oneOfProbe },
];
/** Parameters the action declares; the probe has no requestId. */
const declared = (model: Json, action: string, params: Json) =>
  Object.fromEntries(Object.entries(params).filter(([name]) => name in model.actionTypes[action].parameters));

/** Every file under the data directory with its bytes, so any persisted write shows up. */
function snapshotDir(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string) => {
    for (const name of readdirSync(current)) {
      const full = path.join(current, name);
      if (statSync(full).isDirectory()) walk(full);
      else out[path.relative(dir, full)] = readFileSync(full, 'utf8');
    }
  };
  walk(dir);
  return out;
}

test('fromMakerIr keeps closed oneOf sets and skips open ones', () => {
  const ir = {
    ontology: {
      objectTypes: { T: { objectType: { primaryKeys: ['id'], propertyTypes: { id: { type: { type: 'string' } } } } } },
      linkTypes: {},
      actionTypes: {
        a: {
          actionType: {
            metadata: { parameters: { closed: { type: { type: 'string' } }, open: { type: { type: 'string' } }, text: { type: { type: 'string' } } } },
            actionTypeLogic: {
              logic: { rules: [] },
              validation: {
                parameterValidations: {
                  closed: { defaultValidation: { validation: { allowedValues: { type: 'oneOf', oneOf: { type: 'oneOf', oneOf: { labelledValues: [{ label: 'x', value: { type: 'string', string: 'x' } }], otherValueAllowed: { allowed: false } } } } } } },
                  open: { defaultValidation: { validation: { allowedValues: { type: 'oneOf', oneOf: { type: 'oneOf', oneOf: { labelledValues: [{ label: 'x', value: { type: 'string', string: 'x' } }], otherValueAllowed: { allowed: true } } } } } } },
                  text: { defaultValidation: { validation: { allowedValues: { type: 'text', text: { type: 'text', text: {} } } } } },
                },
              },
            },
          },
        },
      },
    },
  };
  const model = fromMakerIr(ir, { id: 'probe', displayName: 'p', description: 'p' });
  assert.deepEqual(model.actionTypes.a.parameters.closed.allowedValues, ['x']);
  assert.equal(model.actionTypes.a.parameters.open.allowedValues, undefined);
  assert.equal(model.actionTypes.a.parameters.text.allowedValues, undefined);
  // Both compiled models carry the itonami-browser value sets.
  for (const target of TARGETS) {
    const model = target.model();
    for (const c of CASES) assert.deepEqual(model.actionTypes[c.action].parameters[c.parameter].allowedValues, c.allowed, `${target.name} ${c.action}`);
  }
});

for (const target of TARGETS) test(`${target.name}: out-of-set oneOf values are INVALID, refused on execute, and write nothing (Spec Gap #3)`, async () => {
  const model = target.model();
  const dataDir = path.join(root, '.agent-output', 'osdk-test-data', randomBytes(6).toString('hex'));
  mkdirSync(dataDir, { recursive: true });
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, dataDir, seed: false });
  const base = `${server.url}api/v2/ontologies/${model.id}`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const call = async (method: string, route: string, body?: Json) => {
    const response = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => undefined) as Json };
  };
  const objectTypes = [...new Set(CASES.map(c => model.actionTypes[c.action].rules[0].objectType))];
  const rows = async () => (await Promise.all(objectTypes.map(async objectType => (await call('POST', '/objectSets/loadObjects', { objectSet: { type: 'base', objectType }, pageSize: 100 })).body.data))).flat()
    .map((row: Json) => JSON.stringify(Object.fromEntries(Object.entries(row).filter(([key]) => !key.startsWith('__') && !key.startsWith('$'))))).sort();
  try {
    let created = 0;
    for (const c of CASES) {
      // Every allowed value is accepted and creates one object.
      for (const value of c.allowed) {
        const ok = await call('POST', `/actions/${c.action}/apply`, { parameters: declared(model, c.action, { ...c.base, operationId: `${c.action}-${value}`, [c.parameter]: value }), options: { returnEdits: 'ALL' } });
        assert.equal(ok.status, 200, `${c.action} ${value}: ${JSON.stringify(ok.body)}`);
        assert.equal(ok.body.validation.result, 'VALID');
        assert.equal(ok.body.edits?.addedObjectCount, 1);
        created += 1;
      }
      const beforeRows = await rows();
      assert.equal(beforeRows.length, created);
      const beforeDisk = snapshotDir(dataDir);
      const parameters = declared(model, c.action, { ...c.base, operationId: `${c.action}-outside`, [c.parameter]: c.outside });

      // (a) VALIDATE_ONLY: 200 with result INVALID on the parameter, no edits.
      const dry = await call('POST', `/actions/${c.action}/apply`, { parameters, options: { mode: 'VALIDATE_ONLY', returnEdits: 'ALL' } });
      assert.equal(dry.status, 200, c.action);
      assert.equal(dry.body.validation.result, 'INVALID', c.action);
      assert.equal(dry.body.validation.parameters[c.parameter].result, 'INVALID', c.action);
      assert.deepEqual(dry.body.validation.parameters[c.parameter].evaluatedConstraints,
        [{ type: 'oneOf', options: c.allowed.map((value) => ({ displayName: String(value), value })), otherValuesAllowed: false }], c.action);
      assert.equal(dry.body.edits, undefined, c.action);

      // (b) Execute (default mode and explicit VALIDATE_AND_EXECUTE): 4xx, no edits.
      for (const options of [{ returnEdits: 'ALL' }, { mode: 'VALIDATE_AND_EXECUTE', returnEdits: 'ALL' }]) {
        const run = await call('POST', `/actions/${c.action}/apply`, { parameters, options });
        assert.equal(run.status, 400, `${c.action} ${JSON.stringify(options)}`);
        assert.equal(run.body.errorName, 'ActionValidationFailed');
        assert.equal(run.body.parameters.validation.parameters[c.parameter].result, 'INVALID');
        assert.equal(run.body.edits, undefined);
      }
      // applyBatch with one out-of-set request is refused too.
      const batch = await call('POST', `/actions/${c.action}/applyBatch`, { requests: [{ parameters: declared(model, c.action, { ...c.base, operationId: `${c.action}-batch`, [c.parameter]: c.allowed[0] }) }, { parameters }] });
      assert.equal(batch.status, 400, c.action);

      // Nothing changed: same row count, same rows, same bytes on disk.
      assert.deepEqual(await rows(), beforeRows, c.action);
      assert.deepEqual(snapshotDir(dataDir), beforeDisk, c.action);
      const objectType = model.actionTypes[c.action].rules[0].objectType;
      const missing = await call('GET', `/objects/${objectType}/${encodeURIComponent(`${c.action}-outside`)}`);
      assert.equal(missing.status, 404, c.action);
    }
  } finally {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
