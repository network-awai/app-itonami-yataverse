// Multi-ontology registration (src/osdk/registry.json): every registered
// ontology has a committed model, is served under its own apiName and RID,
// starts with an empty store, and takes an official @osdk/client applyAction
// round trip. A data directory that already holds other ontologies keeps them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@osdk/client';
import { loadModels, MODEL_IDS } from '../../src/osdk/models.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { OntologyStore } from '../../src/osdk/store.mts';
import { parseRegistry, REGISTRY, SOURCES } from '../../src/osdk/sources.mts';

type Json = any;
const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const fixtures = path.join(root, 'src', 'osdk', 'fixtures');
const objectDef = (apiName: string) => ({ type: 'object', apiName }) as any;
const actionDef = (apiName: string) => ({ type: 'action', apiName }) as any;

test('registry lists exactly the committed models, each with its own apiName and RID', () => {
  const committed = readdirSync(fixtures).filter((name) => name.endsWith('.model.json')).map((name) => name.replace(/\.model\.json$/, '')).sort();
  assert.deepEqual([...MODEL_IDS].sort(), committed);
  for (const model of loadModels()) {
    assert.equal(model.apiName, model.id);
    assert.equal(model.rid, `ri.ontology.yataverse.ontology.${model.id}`);
    const entry = REGISTRY.find((item) => item.id === model.id)!;
    assert.equal(model.displayName, entry.displayName);
    assert.equal(model.source?.label, entry.source);
    assert.ok(SOURCES.find((item) => item.id === model.id)!.path.endsWith(entry.vendored ? `/${entry.vendored}/${entry.entry ?? 'ontology.mts'}` : `/${entry.source}/ontology.mts`));
  }
  for (const id of ['pc-7735hs-shipment', 'bot-execution', 'storage-worktree', 'flow-needs-you', 'patrol-ontology', 'kanji-itonami-p0-dapps', 'itonami-ui', 'itonami-browser']) assert.ok(MODEL_IDS.includes(id), id);
});

test('vendored ontologies compile from the committed copy, whose sha256 the model and PROVENANCE.json record', () => {
  for (const entry of REGISTRY.filter((item) => item.vendored)) {
    const source = SOURCES.find((item) => item.id === entry.id)!;
    assert.equal(source.path, path.join(root, entry.vendored!, entry.entry ?? 'ontology.mts'), 'no absolute path into another workspace');
    const bytes = readFileSync(source.path);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const provenance = JSON.parse(readFileSync(path.join(root, entry.vendored!, 'PROVENANCE.json'), 'utf8'));
    assert.equal(provenance.sha256, digest);
    if (entry.upstream) assert.deepEqual(provenance.upstream, entry.upstream);
    else assert.equal(provenance.upstream, `${entry.source}/${entry.entry ?? 'ontology.mts'}`);
    for (const [file, sha] of Object.entries<string>(provenance.files ?? {})) {
      assert.equal(createHash('sha256').update(readFileSync(path.join(root, entry.vendored!, file))).digest('hex'), sha, `${entry.id}/${file}`);
    }
    const [model] = loadModels([entry.id]);
    assert.equal(model.source?.sha256, digest, `${entry.id} model is stale; run pnpm osdk:compile ${entry.id}`);
  }
  for (const id of ['kanji-itonami-p0-dapps', 'itonami-ui', 'itonami-browser']) assert.ok(REGISTRY.find((item) => item.id === id)?.vendored, id);
  assert.deepEqual(REGISTRY.find((item) => item.id === 'itonami-browser')?.upstream, { repo: 'cloud-itonami/app-itonami-browser', commit: '54626d9befea9a4921f47d82e15ca89e3f3a8e3c', path: 'ontology/ontology.mts' });
});

test('itonami-agent-core compiles from Kanji\'s IR export with unique link names (Yataverse item 889)', () => {
  const entry = REGISTRY.find((item) => item.id === 'itonami-agent-core')!;
  assert.equal(entry.entry, 'exports/yataverse-model.json');
  const [model] = loadModels(['itonami-agent-core']);
  assert.equal(model.rid, 'ri.ontology.yataverse.ontology.itonami-agent-core');
  assert.equal(model.apiName, 'itonami-agent-core');
  assert.deepEqual(Object.keys(model.objectTypes).sort(), ['AgentSession', 'AgentTurn', 'ContextCompaction', 'ExecutionReceipt', 'FormalInvariantCheck', 'ModelStep', 'PlanStepItem', 'ToolCallAdmission', 'ToolCallEnactment', 'ToolCallProposal']);
  assert.equal(new Set(model.links.map((link) => link.linkTypeId)).size, 10);
  assert.equal(model.links.length, 20);
  assert.equal(Object.keys(model.actionTypes).length, 11);
  const names = model.links.map((link) => `${link.sourceType}.${link.apiName}`);
  assert.equal(new Set(names).size, names.length, 'each (sourceType, link apiName) is unique');
  const provenance = JSON.parse(readFileSync(path.join(root, entry.vendored!, 'PROVENANCE.json'), 'utf8'));
  assert.equal(provenance.ontologyRid, model.rid);
  assert.deepEqual(Object.keys(provenance.sourceBlockCids).sort(), ['agentLoop', 'loopRules', 'ontology']);
  const rows = readFileSync(path.join(root, entry.vendored!, 'exports/yataverse-rows.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert.equal(rows.length, 33);
  for (const { objectType, row } of rows) assert.ok(model.objectTypes[objectType] && row[model.objectTypes[objectType].primaryKey] !== undefined, objectType);
});

test('agent-dijkstra-planner compiles from the vendored maker source and agrees with Kanji\'s model summary (Yataverse item 930)', () => {
  const entry = REGISTRY.find((item) => item.id === 'agent-dijkstra-planner')!;
  assert.equal(entry.entry, undefined);
  const [model] = loadModels(['agent-dijkstra-planner']);
  assert.equal(model.rid, 'ri.ontology.yataverse.ontology.agent-dijkstra-planner');
  const folder = path.join(root, entry.vendored!);
  const summary = JSON.parse(readFileSync(path.join(folder, 'yataverse-model.json'), 'utf8'));
  const provenance = JSON.parse(readFileSync(path.join(folder, 'PROVENANCE.json'), 'utf8'));
  assert.equal(summary.ontologyMtsSha256, model.source?.sha256);
  assert.equal(provenance.files['yataverse-model.json'], 'eb4f5bd8553cd22bea483f24cf97c868dd9dd41e1435437dfbc0db4a19ee6739');
  assert.deepEqual(provenance.counts, { objectTypes: 13, linkTypes: 16, actionTypes: 14 });
  assert.deepEqual(Object.keys(model.objectTypes).sort(), [...summary.objectTypes].sort());
  assert.deepEqual([...new Set(model.links.map((link) => link.linkTypeId))].sort(), [...summary.linkTypes].sort());
  assert.deepEqual(Object.keys(model.actionTypes).sort(), [...summary.actionTypes].sort());
  assert.equal(model.links.length, 32);
  const names = model.links.map((link) => `${link.sourceType}.${link.apiName}`);
  assert.equal(new Set(names).size, names.length, 'each (sourceType, link apiName) is unique');
  assert.ok(model.links.every((link) => link.foreignKeyProperty), 'every link is a one-to-many foreign key link');
});

test('registry rejects duplicate ids, bad slugs and escaping source paths', () => {
  const entry = { id: 'a-b', source: 'x/y', displayName: 'A', description: 'B' };
  assert.equal(parseRegistry({ ontologies: [entry] }).length, 1);
  assert.throws(() => parseRegistry({ ontologies: [] }), /non-empty/);
  assert.throws(() => parseRegistry({ ontologies: [entry, entry] }), /duplicate/);
  assert.throws(() => parseRegistry({ ontologies: [{ ...entry, id: 'A B' }] }), /must match/);
  assert.throws(() => parseRegistry({ ontologies: [{ ...entry, source: '../x' }] }), /relative/);
  assert.throws(() => parseRegistry({ ontologies: [{ ...entry, source: '/abs' }] }), /relative/);
  assert.throws(() => parseRegistry({ ontologies: [{ ...entry, displayName: '' }] }), /displayName/);
  assert.equal(parseRegistry({ ontologies: [{ ...entry, vendored: 'ontology/vendor/a-b' }] })[0].vendored, 'ontology/vendor/a-b');
  assert.throws(() => parseRegistry({ ontologies: [{ ...entry, vendored: '/abs' }] }), /vendored/);
  assert.throws(() => parseRegistry({ ontologies: [{ ...entry, vendored: 'a/../../b' }] }), /vendored/);
  assert.throws(() => parseRegistry({ ontologies: [{ ...entry, vendored: '' }] }), /vendored/);
  const pinned = { ...entry, vendored: 'ontology/vendor/a-b', entry: 'ontology/ontology.mts', upstream: { repo: 'cloud-itonami/app-x', commit: 'a'.repeat(40), path: 'ontology/ontology.mts' } };
  assert.equal(parseRegistry({ ontologies: [pinned] })[0].entry, 'ontology/ontology.mts');
  assert.throws(() => parseRegistry({ ontologies: [{ ...pinned, entry: '../x.mts' }] }), /entry/);
  assert.equal(parseRegistry({ ontologies: [{ ...entry, vendored: 'ontology/vendor/a-b', entry: 'exports/model.json' }] })[0].entry, 'exports/model.json');
  assert.throws(() => parseRegistry({ ontologies: [{ ...entry, vendored: 'ontology/vendor/a-b', entry: 'exports/model.yaml' }] }), /entry/);
  assert.throws(() => parseRegistry({ ontologies: [{ ...pinned, vendored: undefined }] }), /entry|upstream/);
  assert.throws(() => parseRegistry({ ontologies: [{ ...pinned, upstream: { ...pinned.upstream, commit: 'main' } }] }), /commit/);
  assert.throws(() => parseRegistry({ ontologies: [{ ...pinned, upstream: { ...pinned.upstream, repo: 'x' } }] }), /repo/);
  assert.throws(() => loadModels(['not-registered']), /missing/);
});

const roundTrips: Record<string, { create: string; type: string; key: string; params: Json; modify?: { action: string; param: string; set: Json } }> = {
  'flow-needs-you': {
    create: 'sync-needs-you', type: 'PendingDecisionItem', key: 'itemKey',
    params: { botName: 'test-bot', itemNumber: 1, title: 'registry round trip', status: 'needs-you', open: true, ageHours: 1.5, updatedAt: '2026-12-03T00:00:00.000Z' },
    modify: { action: 'route-decision', param: 'objectToModifyParameter', set: { routeId: 'owner', routeReason: 'test' } },
  },
  'patrol-ontology': {
    create: 'detect-stall-incident', type: 'StallIncident', key: 'id',
    params: { kind: 'stalled-chat', status: 'open', targetId: 'bot-1', source: 'test', observedAt: '2026-12-03T00:00:00.000Z' },
    modify: { action: 'resolve-stall-incident', param: 'objectToModifyParameter', set: { status: 'resolved' } },
  },
  'arbitrage-trade': {
    create: 'create-trade-design-draft', type: 'TradeDesign', key: 'tradeDesignId',
    params: {
      signalId: 'sig-registry', marketId: 'BTC-USD@venue-a', venue: 'venue-a', venueId: 'venue-a', asset: 'BTC', side: 'research',
      quantity: 2, limitPrice: 100, maxNotional: 200, feeAssumptionBps: 1.5, slippageAssumptionBps: 0.5,
    },
    modify: { action: 'review-trade-design-draft', param: 'objectToModifyParameter', set: { state: 'reviewed', reviewNote: 'design reviewed' } },
  },
};

test('flow-needs-you and patrol-ontology start empty and take an @osdk/client applyAction round trip; existing ontology data stays', async () => {
  const dataDir = path.join(root, '.agent-output', 'osdk-test-data', `registry-${randomBytes(6).toString('hex')}`);
  mkdirSync(dataDir, { recursive: true });
  try {
    // An existing store from before the new ontologies were registered.
    const [existing] = loadModels(['storage-worktree']);
    const before = new OntologyStore(existing, dataDir);
    before.load();
    const existingType = Object.keys(existing.objectTypes)[0];
    const pk = existing.objectTypes[existingType].primaryKey;
    before.replaceAll({ [existingType]: [{ [pk]: 'kept-row' }] });

    const token = randomBytes(32).toString('base64url');
    const server = await startOsdkServer({ models: loadModels(), token, dataDir, seed: false });
    try {
      const health: Json = await (await fetch(`${server.url}healthz`)).json();
      const objects = Object.fromEntries(health.ontologies.map((entry: Json) => [entry.apiName, entry.objects]));
      assert.equal(objects['storage-worktree'], 1);
      assert.equal(objects['flow-needs-you'], 0);
      assert.equal(objects['patrol-ontology'], 0);
      assert.equal(objects['arbitrage-trade'], 0);

      const list: Json = await (await fetch(`${server.url}api/v2/ontologies`, { headers: { authorization: `Bearer ${token}` } })).json();
      for (const id of Object.keys(roundTrips)) assert.ok(list.data.some((entry: Json) => entry.apiName === id && entry.rid === `ri.ontology.yataverse.ontology.${id}`), id);

      for (const [id, spec] of Object.entries(roundTrips)) {
        const [model] = loadModels([id]);
        const action = model.actionTypes[spec.create];
        const keyParam = Object.entries(action.rules[0].propertyValues).find(([prop]) => prop === spec.key)![1] as Json;
        const client = createClient(server.url, model.rid, async () => token);
        const empty: Json = await client(objectDef(spec.type)).fetchPage({ $pageSize: 10 });
        assert.equal(empty.data.length, 0, `${id} starts empty`);
        const created: Json = await client(actionDef(spec.create)).applyAction({ ...spec.params, [keyParam.parameterId]: `${id}-row-1` }, { $returnEdits: true });
        assert.equal(created.type, 'edits', JSON.stringify(created));
        const page: Json = await client(objectDef(spec.type)).fetchPage({ $pageSize: 10 });
        assert.deepEqual(page.data.map((row: Json) => row.$primaryKey), [`${id}-row-1`]);
        if (id === 'arbitrage-trade') {
          assert.equal(page.data[0].execution, 'none');
          assert.equal(page.data[0].executionEnabled, false);
          assert.equal(page.data[0].requiresOwner, true);
          assert.equal(page.data[0].killSwitch, false);
          assert.equal(page.data[0].quantity, 2);
          assert.equal(page.data[0].limitPrice, 100);
          assert.equal(page.data[0].maxNotional, 200);
        }
        if (spec.modify) {
          const modified: Json = await client(actionDef(spec.modify.action)).applyAction({ [spec.modify.param]: `${id}-row-1`, ...spec.modify.set }, { $returnEdits: true });
          assert.equal(modified.type, 'edits', JSON.stringify(modified));
          assert.equal(modified.modifiedObjectsCount ?? modified.edits?.length ?? 1, 1);
        }
      }
      if (roundTrips['flow-needs-you'].modify) {
        const client = createClient(server.url, 'ri.ontology.yataverse.ontology.flow-needs-you', async () => token);
        const row: Json = (await client(objectDef('PendingDecisionItem')).fetchPage({ $pageSize: 1 })).data[0];
        assert.equal(row.routeId, 'owner');
        assert.equal(row.botName, 'test-bot');
        const patrol = createClient(server.url, 'ri.ontology.yataverse.ontology.patrol-ontology', async () => token);
        const incident: Json = (await patrol(objectDef('StallIncident')).fetchPage({ $pageSize: 1 })).data[0];
        assert.equal(incident.status, 'resolved');
        assert.equal(incident.kind, 'stalled-chat');
      }
    } finally {
      await server.close();
    }
    const after = new OntologyStore(existing, dataDir);
    after.load();
    assert.equal(after.count(), 1, 'the existing ontology keeps its row');
    for (const id of Object.keys(roundTrips)) {
      const reloaded = new OntologyStore(loadModels([id])[0], dataDir);
      reloaded.load();
      assert.equal(reloaded.count(), 1, `${id} persisted its row`);
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
