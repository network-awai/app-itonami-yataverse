// Acceptance of incoming cloud-itonami ontologies (Yataverse item 543):
// import closure, namespace and IR checks, and the @osdk/client 2.95.0
// $validateOnly / $returnEdits contract for every action of the two accepted
// ontologies, against an in-process server with a synthetic store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ActionValidationError, createClient } from 'osdk-client-295';
import { checkNamespace, crossOntologyOverlaps, expectedNamespace, importClosure, moduleSpecifiers, validateIr } from '../../src/osdk/acceptance.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { parseRegistry, REGISTRY } from '../../src/osdk/sources.mts';

type Json = Record<string, any>;
const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

test('import closure follows relative imports, maps .js to .ts and refuses bare, escaping and dynamic imports', () => {
  const tree: Record<string, string> = {
    'ontology/ontology.mts': 'import { defineObject } from "@osdk/maker";\nimport { a } from "../src/a.ts";\n// import "./commented.ts";',
    'src/a.ts': 'export { b } from "./b.js";\nimport type { T } from "./types.js";',
    'src/b.js': 'export const b = 1;',
    'src/types.ts': 'export type T = 1;',
  };
  const ok = importClosure('ontology/ontology.mts', (file) => tree[file]);
  assert.deepEqual(ok.findings, []);
  assert.deepEqual(ok.files, ['ontology/ontology.mts', 'src/a.ts', 'src/b.js', 'src/types.ts']);

  const bad = importClosure('o.mts', (file) => ({
    'o.mts': 'import fs from "node:fs";\nimport x from "../outside.ts";\nimport y from "./missing.ts";\nconst z = await import(name);',
  } as Record<string, string>)[file]);
  assert.deepEqual(bad.findings.map((item) => item.code).sort(), ['import-bare', 'import-dynamic', 'import-escapes', 'import-missing']);
  assert.deepEqual(moduleSpecifiers('export * from "./x.mts"; import "./side.ts";').specifiers.sort(), ['./side.ts', './x.mts']);
  // String data that contains the word import is not an import (app-itonami-browser@54626d9 action table).
  const data = moduleSpecifiers('import { defineAction } from "@osdk/maker";\nconst rows = [["browser.plugin.import", "import-browser-plugin"], [`import "x"`, \'require("y")\']];\nplugin.import("z");');
  assert.deepEqual(data, { specifiers: ['@osdk/maker'], dynamicNonLiteral: false });
  assert.deepEqual(moduleSpecifiers("const m = await import('./m.ts'); const r = require(\"./r.js\");").specifiers.sort(), ['./m.ts', './r.js']);
  assert.equal(moduleSpecifiers('const m = await import(`./${name}.ts`);').dynamicNonLiteral, true);
});

test('namespace: cloud-itonami repos map to itonami-<name>, ids and sources never collide', () => {
  const registry = REGISTRY;
  assert.equal(expectedNamespace('cloud-itonami/app-itonami-browser'), 'itonami-browser');
  assert.equal(expectedNamespace('cloud-itonami/itonami-lib'), 'itonami-lib');
  assert.equal(expectedNamespace('network-awai/app-itonami-torihiki'), undefined);
  const browser = { repo: 'cloud-itonami/app-itonami-browser', path: 'ontology/ontology.mts' };
  const codes = (input: Parameters<typeof checkNamespace>[0]) => checkNamespace(input).map((item) => item.code).sort();
  assert.deepEqual(codes({ id: 'itonami-browser', upstream: browser, registry, update: true }), []);
  assert.deepEqual(codes({ id: 'itonami-browser', upstream: browser, registry }), ['id-collision']);
  assert.deepEqual(codes({ id: 'browser', upstream: browser, registry: [] }), ['namespace-mismatch', 'namespace-prefix']);
  assert.deepEqual(codes({ id: 'itonami-web', upstream: browser, registry }), ['namespace-mismatch', 'source-collision']);
  assert.deepEqual(codes({ id: 'itonami-lib', upstream: { repo: 'cloud-itonami/itonami-lib', path: 'ontology/ontology.mts' }, registry }), []);
  assert.deepEqual(codes({ id: 'Bad_Id', upstream: { workspace: 'x/y' }, registry: [] }), ['id-format']);
  assert.deepEqual(codes({ id: 'itonami-p0', upstream: { workspace: 'kanji/itonami-p0-dapp-ontology' }, registry }), ['source-collision']);
  assert.deepEqual(codes({ id: 'other', upstream: { workspace: 'x/y' }, registry: [], prefix: 'itonami-' }), ['namespace-prefix']);
});

test('IR validation accepts both accepted ontologies and refuses what the server cannot serve', () => {
  for (const id of ['kanji-itonami-p0-dapps', 'itonami-browser']) {
    const irPath = path.join(root, '.agent-output', 'osdk-src', id, 'ontology.ir.json');
    let ir: Json;
    try { ir = JSON.parse(readFileSync(irPath, 'utf8')); } catch { continue; } // compile scratch absent (CI): covered by compile:check
    const { findings, model } = validateIr(ir, id);
    assert.deepEqual(findings.filter((item) => item.level === 'error'), [], id);
    assert.ok(model, id);
  }
  const property = (type: string) => ({ type: { type, [type]: {} } });
  const ir = {
    ontology: {
      objectTypes: {
        thing: { objectType: { apiName: 'thing', primaryKeys: [], propertyTypes: { Geo: property('geopoint') } } },
      },
      actionTypes: {
        Do_It: { actionType: { metadata: { parameters: { p: property('attachment') } }, actionTypeLogic: { logic: { rules: [] } } } },
      },
    },
  };
  const codes = validateIr(ir, 'x').findings.map((item) => item.code);
  for (const code of ['object-api-name', 'primary-key', 'property-api-name', 'property-type', 'action-api-name', 'parameter-type']) assert.ok(codes.includes(code), code);
  assert.deepEqual(validateIr({}, 'x').findings.map((item) => item.code), ['ir-shape']);
});

test('an alias apiName and RID reach the same store; aliases cannot collide with ids', async () => {
  const [model] = loadModels(['kanji-itonami-p0-dapps']);
  assert.deepEqual(model.aliases, ['itonami-p0-dapp']);
  assert.throws(() => parseRegistry({ ontologies: [
    { id: 'a-one', source: 'x/a', displayName: 'A', description: 'A', aliases: ['b-two'] },
    { id: 'b-two', source: 'x/b', displayName: 'B', description: 'B' },
  ] }), /duplicate id b-two/);
  assert.throws(() => parseRegistry({ ontologies: [{ id: 'a-one', source: 'x/a', displayName: 'A', description: 'A', aliases: ['Bad'] }] }), /aliases/);
  assert.deepEqual(checkNamespace({ id: 'itonami-p0-dapp', upstream: { workspace: 'other/folder' }, registry: REGISTRY }).map((item) => item.code), ['id-collision']);
  const token = randomBytes(32).toString('hex');
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'osdk-acceptance-alias-'));
  const server = await startOsdkServer({ models: [model], token, dataDir, seed: true, port: 0 });
  try {
    const canonical = createClient(server.url, model.rid, async () => token);
    const legacy = createClient(server.url, 'ri.ontology.yataverse.ontology.itonami-p0-dapp', async () => token);
    const pk = `alias-${randomBytes(4).toString('hex')}`;
    const params = Object.fromEntries(Object.entries(model.actionTypes['record-p0-evidence'].parameters).map(([param, def]) => [param, sample(def.dataType as Json, (type) => server.stores.get(model.id)!.all(type), model, `${pk}-${param}`)]));
    params.evidenceId = pk;
    await legacy({ type: 'action', apiName: 'record-p0-evidence' } as any).applyAction(params);
    const row: Json = await canonical({ type: 'object', apiName: 'P0DappEvidence' } as any).fetchOne(pk);
    assert.equal(row.$primaryKey, pk);
    const list: Json = await (await fetch(new URL('api/v2/ontologies', server.url), { headers: { authorization: `Bearer ${token}` } })).json();
    assert.deepEqual(list.data.map((item: Json) => item.apiName), ['kanji-itonami-p0-dapps'], 'the list shows only the canonical apiName');
  } finally {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('cross-ontology apiName overlaps are reported as warnings', () => {
  const [p0, shipment] = loadModels(['kanji-itonami-p0-dapps', 'pc-7735hs-shipment']);
  const overlaps = crossOntologyOverlaps(p0, [shipment]);
  assert.ok(overlaps.every((item) => item.level === 'warning'));
  assert.ok(overlaps.some((item) => item.message.includes('KanjiWorkPlan')));
});

// ---------------------------------------------------------------- client 2.95.0

const EXPECTED = {
  'kanji-itonami-p0-dapps': { types: 16, links: 21, actions: ['record-osdk-maturity-assessment', 'record-p0-evidence', 'record-p0-inference-action', 'register-semantic-operation', 'register-semantic-screen', 'update-app-track-maturity'] },
  'itonami-browser': { types: 9, links: 4, actions: ['attach-cdp-session', 'clear-navigation-history', 'close-browser-tab', 'decide-browser-download', 'delete-contribution-candidate', 'detach-cdp-session', 'enable-browser-plugin', 'import-browser-plugin', 'navigate-browser-tab', 'open-browser-tab', 'queue-contribution-candidate', 'revoke-browser-plugin', 'revoke-site-permission', 'search-kumade', 'select-browser-tab', 'set-site-permission', 'toggle-browser-bookmark'] },
  syachi: { types: 9, links: 10, actions: ['create-automation', 'create-bot', 'create-work-item', 'create-worktree', 'modify-automation', 'modify-session', 'modify-work-item', 'modify-worktree', 'post-message', 'record-audit', 'start-session'] },
} as const;

function sample(dataType: Json, rows: (type: string) => Json[], model: Json, key: string): unknown {
  switch (dataType.type) {
    case 'string': return key;
    case 'integer': case 'long': return 1;
    case 'double': return 0.5;
    case 'boolean': return false;
    case 'timestamp': return '2026-12-03T00:00:00.000Z';
    case 'date': return '2026-12-03';
    case 'array': return [sample(dataType.subType, rows, model, key)];
    case 'object': return rows(dataType.objectTypeApiName)[0][model.objectTypes[dataType.objectTypeApiName].primaryKey];
    default: throw new Error(`no sample for ${dataType.type}`);
  }
}

for (const [id, expected] of Object.entries(EXPECTED)) {
  test(`@osdk/client 2.95.0: ${id} lists every type, and each action dry-runs without writing and applies with $returnEdits`, async () => {
    const [model] = loadModels([id]);
    assert.equal(model.rid, `ri.ontology.yataverse.ontology.${id}`);
    assert.equal(Object.keys(model.objectTypes).length, expected.types);
    assert.equal(model.links.length, expected.links * 2);
    assert.deepEqual(Object.keys(model.actionTypes), [...expected.actions]);
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'osdk-acceptance-test-'));
    const token = randomBytes(32).toString('hex');
    const server = await startOsdkServer({ models: [model], token, dataDir, seed: true, port: 0 });
    try {
      const store = server.stores.get(id)!;
      const client = createClient(server.url, model.rid, async () => token);
      const ontology: Json = await (await fetch(new URL(`api/v2/ontologies/${model.rid}`, server.url), { headers: { authorization: `Bearer ${token}` } })).json();
      assert.equal(ontology.apiName, id);
      assert.equal(ontology.rid, model.rid);
      for (const type of Object.keys(model.objectTypes)) {
        const page: Json = await client({ type: 'object', apiName: type } as any).fetchPage({ $pageSize: 5 });
        assert.equal(page.data.length, 5, type);
      }
      const unique = randomBytes(4).toString('hex');
      for (const name of expected.actions) {
        const action = model.actionTypes[name];
        const params = Object.fromEntries(Object.entries(action.parameters).map(([param, def]) => [param, def.allowedValues?.[0] ?? sample(def.dataType as Json, (type) => store.all(type), model, `${unique}-${name}-${param}`)]));
        const meta: Json = await (await fetch(new URL(`api/v2/ontologies/${model.rid}/actionTypes/${name}`, server.url), { headers: { authorization: `Bearer ${token}` } })).json();
        assert.equal(meta.rid, `ri.actions.yataverse.action-type.${id}.${name}`);
        const version = store.version;
        const dry: Json = await client({ type: 'action', apiName: name } as any).applyAction(params, { $validateOnly: true });
        assert.equal(dry.result, 'VALID', name);
        assert.equal(store.version, version, `${name}: $validateOnly must not persist`);
        const edits: Json = await client({ type: 'action', apiName: name } as any).applyAction(params, { $returnEdits: true });
        assert.equal(edits.type, 'edits', name);
        assert.equal(edits.addedObjects.length + edits.modifiedObjects.length, 1, name);
        assert.equal(store.version, version + 1, `${name}: $returnEdits commits once`);
      }
      // A dry run with a missing required parameter is INVALID and still writes nothing.
      const [first] = expected.actions;
      const version = store.version;
      const invalid: Json = await client({ type: 'action', apiName: first } as any).applyAction({}, { $validateOnly: true });
      assert.equal(invalid.result, 'INVALID');
      await assert.rejects(client({ type: 'action', apiName: first } as any).applyAction({}), ActionValidationError);
      assert.equal(store.version, version);
      // A closed oneOf list is enforced: a value outside it is INVALID and writes nothing.
      for (const [name, action] of Object.entries(model.actionTypes)) {
        for (const [param, def] of Object.entries(action.parameters)) {
          if (!def.allowedValues) continue;
          const params = Object.fromEntries(Object.entries(action.parameters).map(([key, other]) => [key, other.allowedValues?.[0] ?? sample(other.dataType as Json, (type) => store.all(type), model, `${unique}-oneof-${name}-${key}`)]));
          const before = store.version;
          const out: Json = await client({ type: 'action', apiName: name } as any).applyAction({ ...params, [param]: 'outside-the-list' }, { $validateOnly: true });
          assert.equal(out.result, 'INVALID', `${name}.${param}`);
          assert.equal(out.parameters[param].evaluatedConstraints[0].type, 'oneOf', `${name}.${param}`);
          // Execute refuses a closed-set violation with HTTP 400, which OSDK 2.95 surfaces as an API error.
          await assert.rejects(client({ type: 'action', apiName: name } as any).applyAction({ ...params, [param]: 'outside-the-list' }),
            { name: 'PalantirApiError', message: /400 Bad Request/ });
          assert.equal(store.version, before, `${name}.${param}`);
        }
      }
    } finally {
      await server.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
}
