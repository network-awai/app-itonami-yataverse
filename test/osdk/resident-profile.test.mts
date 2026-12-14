// Resident profile (Yataverse item 757, AWAI-4003): the shared-bearer
// resident server on 8788 serves an ontology with a registry "resident"
// profile only as far as that profile allows. Unlisted object types and
// actions are 404; a validate-only action refuses every apply except
// VALIDATE_ONLY and applyBatch, and the store does not change. Entries
// without a profile, and the full profile used by stage servers, behave as
// before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from 'osdk-client-295';
import { objectTypeRid } from '../../src/osdk/object-wire.mts';
import { operationMapEntries, residentFindings } from '../../src/osdk/acceptance.mts';
import { parseResidentProfile, projectResident, type OntologyModel, type ResidentProfile } from '../../src/osdk/model.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { startOsdkServer, type OsdkServer } from '../../src/osdk/server.mts';
import { parseRegistry, REGISTRY } from '../../src/osdk/sources.mts';

type Json = Record<string, any>;

/** A Torihiki-shaped model: two object types, a preview action and a write action. */
function orders(): OntologyModel {
  const str = { dataType: { type: 'string' } };
  const int = { dataType: { type: 'integer' } };
  return {
    id: 'resident-probe',
    apiName: 'resident-probe',
    rid: 'ri.ontology.yataverse.ontology.resident-probe',
    displayName: 'Resident probe',
    description: 'Synthetic model for the resident profile tests',
    objectTypes: {
      OrderDraft: { apiName: 'OrderDraft', displayName: 'Order Draft', pluralDisplayName: 'Order Drafts', primaryKey: 'draftId', titleProperty: 'draftId', status: 'EXPERIMENTAL', visibility: 'NORMAL', properties: { draftId: str, quantity: int, side: str } },
      Position: { apiName: 'Position', displayName: 'Position', pluralDisplayName: 'Positions', primaryKey: 'positionId', titleProperty: 'positionId', status: 'EXPERIMENTAL', visibility: 'NORMAL', properties: { market: str, positionId: str, quantity: int } },
      Market: { apiName: 'Market', displayName: 'Market', pluralDisplayName: 'Markets', primaryKey: 'marketId', titleProperty: 'marketId', status: 'EXPERIMENTAL', visibility: 'NORMAL', properties: { marketId: str } },
    },
    links: [
      { apiName: 'positions', displayName: 'Positions', linkTypeId: 'market-positions', sourceType: 'Market', targetType: 'Position', cardinality: 'MANY', sourceKey: 'marketId', targetKey: 'market', foreignKeyProperty: 'market' },
      { apiName: 'marketOf', displayName: 'Market', linkTypeId: 'market-positions', sourceType: 'Position', targetType: 'Market', cardinality: 'ONE', sourceKey: 'market', targetKey: 'marketId', foreignKeyProperty: 'market' },
    ],
    actionTypes: {
      'preview-order-draft': {
        apiName: 'preview-order-draft', displayName: 'Preview Order Draft', parameterOrdering: ['draftId', 'side', 'quantity'],
        parameters: { draftId: { dataType: { type: 'string' }, required: true }, quantity: { dataType: { type: 'integer' }, required: true }, side: { dataType: { type: 'string' }, required: true, allowedValues: ['buy', 'sell'] } },
        rules: [{ type: 'addObject', objectType: 'OrderDraft', propertyValues: { draftId: { type: 'parameterId', parameterId: 'draftId' }, side: { type: 'parameterId', parameterId: 'side' }, quantity: { type: 'parameterId', parameterId: 'quantity' } } }],
        criteria: [],
      },
      'create-order-draft': {
        apiName: 'create-order-draft', displayName: 'Create Order Draft', parameterOrdering: ['draftId'],
        parameters: { draftId: { dataType: { type: 'string' }, required: true } },
        rules: [{ type: 'addObject', objectType: 'OrderDraft', propertyValues: { draftId: { type: 'parameterId', parameterId: 'draftId' } } }],
        criteria: [],
      },
    },
  };
}

const PROFILE: ResidentProfile = { objectTypes: ['Market'], actions: { 'preview-order-draft': 'validate-only' } };
const draft = () => ({ draftId: `fixture-${randomBytes(4).toString('hex')}`, side: 'buy', quantity: 3 });

async function withServer(models: OntologyModel[], profile: 'resident' | 'full' | undefined, run: (server: OsdkServer, token: string, dataDir: string) => Promise<void>, dataDir?: string) {
  const token = randomBytes(32).toString('hex');
  const dir = dataDir ?? mkdtempSync(path.join(os.tmpdir(), 'osdk-resident-'));
  const server = await startOsdkServer({ models, token, dataDir: dir, seed: true, port: 0, ...(profile ? { profile } : {}) });
  try {
    await run(server, token, dir);
  } finally {
    await server.close();
    if (!dataDir) rmSync(dir, { recursive: true, force: true });
  }
}

function http(server: OsdkServer, token: string, rid: string) {
  const url = (suffix: string) => new URL(`api/v2/ontologies/${rid}/${suffix}`, server.url);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  return {
    get: async (suffix: string) => { const r = await fetch(url(suffix), { headers }); return { status: r.status, body: await r.json() as Json }; },
    post: async (suffix: string, body: Json) => { const r = await fetch(url(suffix), { method: 'POST', headers, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as Json }; },
  };
}

const snapshot = (server: OsdkServer, id: string) => {
  const store = server.stores.get(id)!;
  return { version: store.version, count: store.count(), rows: JSON.stringify(Object.keys(store.model.objectTypes).map((type) => store.all(type))) };
};

test('resident profiles parse strictly and project only the listed names', () => {
  assert.deepEqual(parseResidentProfile({ objectTypes: [], actions: { a: 'validate-only' } }, 'x'), { objectTypes: [], actions: { a: 'validate-only' } });
  assert.throws(() => parseResidentProfile({ objectTypes: [], actions: { a: 'apply' } }, 'x'), /validate-only/);
  assert.throws(() => parseResidentProfile({ objectTypes: 'OrderDraft', actions: {} }, 'x'), /objectTypes/);
  assert.throws(() => parseResidentProfile({ objectTypes: [], actions: {}, extra: 1 }, 'x'), /unknown keys extra/);
  assert.throws(() => parseResidentProfile({ objectTypes: ['A', 'A'], actions: {} }, 'x'), /duplicates/);
  assert.throws(() => parseRegistry({ ontologies: [{ id: 'a-one', source: 'x/a', displayName: 'A', description: 'A', resident: { objectTypes: [], actions: { b: 'execute' } } }] }), /registry entry a-one: resident.actions.b/);
  const [entry] = parseRegistry({ ontologies: [{ id: 'a-one', source: 'x/a', displayName: 'A', description: 'A', resident: PROFILE }] });
  assert.deepEqual(entry.resident, PROFILE);

  const view = projectResident(orders(), PROFILE);
  assert.deepEqual(Object.keys(view.objectTypes), ['Market']);
  assert.deepEqual(Object.keys(view.actionTypes), ['preview-order-draft']);
  assert.deepEqual(view.links, [], 'a link with a hidden end is dropped');
  assert.deepEqual(projectResident(orders(), { objectTypes: ['Market', 'Position'], actions: {} }).links.map((link) => link.apiName).sort(), ['marketOf', 'positions']);
  assert.throws(() => projectResident(orders(), { objectTypes: ['Nope'], actions: {} }), /unknown object types Nope/);
  assert.throws(() => projectResident(orders(), { objectTypes: [], actions: { 'submit-order': 'validate-only' } }), /unknown actions submit-order/);
  assert.deepEqual(residentFindings(orders(), { objectTypes: [], actions: { nope: 'validate-only' } }).map((item) => item.code), ['resident-profile']);
  assert.deepEqual(residentFindings(orders(), PROFILE), []);
});

test('Conjure metadata keeps resident-hidden types and links out of the response', async () => {
  const model = { ...orders(), resident: PROFILE };
  await withServer([model], 'resident', async (server, token) => {
    const post = async (suffix: string, body: Json) => {
      const response = await fetch(new URL(`ontology-metadata/api/ontology/${suffix}`, server.url), {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 200);
      return response.json();
    };
    const identities = await post('ontology/ontologies/load/all', {});
    const version = identities.ontologies[model.rid].currentOntologyVersion;
    const prefix = `ri.ontology.yataverse.object-type.${model.id}.`;
    const market = prefix + 'Market';
    const position = prefix + 'Position';
    const metadata = await post('ontology/bulkLoadEntities', { objectTypes: [position, market].map(objectTypeRid => ({
      identifier: { type: 'objectTypeRid', objectTypeRid }, versionReference: { type: 'ontologyVersion', ontologyVersion: version },
    })) });
    assert.deepEqual(metadata.objectTypes.map(entry => entry?.objectType.rid ?? null), [null, market]);
    const links = await post('linkTypesForObjectTypes', {
      objectTypeVersions: { [market]: version, [position]: version }, objectTypeBranches: {},
    });
    assert.deepEqual(links.linkTypes, { [market]: [] });
  });
});

test('resident server: validate-only preview is VALID; returnEdits, execute and applyBatch are refused; the store does not change', async () => {
  const model = { ...orders(), resident: PROFILE };
  await withServer([model], 'resident', async (server, token) => {
    const client = createClient(server.url, model.rid, async () => token);
    const api = http(server, token, model.rid);
    const before = snapshot(server, model.id);
    const params = draft();

    const dry: Json = await client({ type: 'action', apiName: 'preview-order-draft' } as any).applyAction(params, { $validateOnly: true });
    assert.equal(dry.result, 'VALID');
    const invalid: Json = await client({ type: 'action', apiName: 'preview-order-draft' } as any).applyAction({ ...params, side: 'hold' }, { $validateOnly: true });
    assert.equal(invalid.result, 'INVALID', 'a closed oneOf is still enforced under the profile');

    await assert.rejects(client({ type: 'action', apiName: 'preview-order-draft' } as any).applyAction(params, { $returnEdits: true }), (error: Json) => error.errorName === 'ActionNotPermitted');
    await assert.rejects(client({ type: 'action', apiName: 'preview-order-draft' } as any).applyAction(params), (error: Json) => error.errorName === 'ActionNotPermitted');
    for (const options of [{ mode: 'VALIDATE_AND_EXECUTE' }, { mode: 'VALIDATE_AND_EXECUTE', returnEdits: 'ALL' }, {}]) {
      const res = await api.post('actions/preview-order-draft/apply', { parameters: params, options });
      assert.equal(res.status, 400, JSON.stringify(options));
      assert.equal(res.body.errorName, 'ActionNotPermitted');
      assert.equal(res.body.parameters.allowed, 'VALIDATE_ONLY');
    }
    const deferred = await api.post('actions/preview-order-draft/applyAsync', { parameters: params });
    assert.equal(deferred.status, 400);
    assert.equal(deferred.body.errorName, 'ActionNotPermitted');
    assert.equal(deferred.body.operationId, undefined);
    const batch = await api.post('actions/preview-order-draft/applyBatch', { requests: [{ parameters: params }] });
    assert.equal(batch.status, 400);
    assert.equal(batch.body.errorName, 'ActionNotPermitted');
    // Refused before validation: an invalid body is refused the same way, and nothing is planned.
    assert.equal((await api.post('actions/preview-order-draft/apply', { parameters: {}, options: { returnEdits: 'ALL' } })).body.errorName, 'ActionNotPermitted');

    assert.deepEqual(snapshot(server, model.id), before, 'count, version and rows are unchanged');
  });
});

test('resident server: object types and actions outside the profile are 404 everywhere', async () => {
  const model = { ...orders(), resident: PROFILE };
  await withServer([model], 'resident', async (server, token) => {
    const api = http(server, token, model.rid);
    const selection = {
      objectTypes: ['Market', 'Position', 'constructor'], linkTypes: ['positions'],
      actionTypes: ['preview-order-draft', 'constructor'], queryTypes: [], interfaceTypes: [],
      includeActionTypeFullMetadata: true,
    };
    const selected = await api.post('metadata', selection);
    assert.equal(selected.status, 200);
    assert.deepEqual(Object.keys(selected.body.objectTypes), ['Market']);
    assert.deepEqual(selected.body.objectTypes.Market.linkTypes, []);
    const visible = selected.body.objectTypes.Market.objectType.rid;
    const hidden = objectTypeRid(model, 'Position');
    const sides = await api.post('outgoingLinkTypes/getByRidBatch?preview=true', {
      requests: [visible, hidden].map(objectTypeRid => ({ objectTypeRid })),
    });
    assert.equal(sides.status, 200);
    assert.deepEqual(sides.body, { data: { [visible]: [] } });
    assert.deepEqual(Object.keys(selected.body.actionTypes), ['preview-order-draft']);
    const action = await api.get('actionTypes/preview-order-draft/fullMetadata');
    assert.equal(action.status, 200);
    assert.deepEqual(action.body, selected.body.actionTypesFullMetadata['preview-order-draft']);
    assert.equal((await api.get('actionTypes/constructor/fullMetadata')).status, 404);
    const fullBatch = await api.post('actionTypes/getFullMetadataBatch', {
      requests: [{ actionType: 'create-order-draft' }, { actionType: 'preview-order-draft' }],
    });
    assert.equal(fullBatch.status, 200);
    assert.deepEqual(fullBatch.body.data, [action.body]);
    const hiddenRid = 'ri.actions.yataverse.action-type.' + model.id + '.create-order-draft';
    const byRid = await api.post('actionTypes/getByRidBatch', {
      requests: [{ actionTypeRid: hiddenRid }, { actionTypeRid: action.body.actionType.rid }],
    });
    assert.equal(byRid.status, 200);
    assert.deepEqual(byRid.body.data, [action.body.actionType]);
    assert.equal((await api.get('actionTypes/byRid/' + hiddenRid)).status, 404);
    const fullList = await api.get('actionTypesFullMetadata');
    assert.equal(fullList.status, 200);
    assert.deepEqual(fullList.body.data, [action.body]);
    const search = await api.post('actionTypes/search', {
      where: { type: 'status', value: 'ACTIVE' }, orderBy: { field: 'actionTypeDisplayName', direction: 'desc' },
    });
    assert.equal(search.status, 200);
    assert.deepEqual(search.body, { data: [action.body.actionType], totalCount: '1' });
    const fullSearch = await api.post('actionTypes/searchFullMetadata', {
      where: { type: 'or', value: [
        { type: 'actionTypeRid', value: hiddenRid }, { type: 'actionTypeRid', value: action.body.actionType.rid },
      ] },
    });
    assert.equal(fullSearch.status, 200);
    assert.deepEqual(fullSearch.body, { data: [action.body], totalCount: '1' });
    const invalidSearch = await api.post('actionTypes/search', { where: { type: 'hasActionLog', value: false } });
    assert.equal(invalidSearch.status, 400);
    assert.equal(invalidSearch.body.errorName, 'UnsupportedActionTypeSearchFilter');
    assert.equal((await api.post('metadata', { ...selection, objectTypes: false })).status, 400);
    const before = snapshot(server, model.id);
    for (const type of ['OrderDraft', 'Position']) {
      assert.equal((await api.get(`objectTypes/${type}`)).status, 404, type);
      assert.equal((await api.get(`objectTypes/${type}/fullMetadata`)).status, 404, type);
      assert.equal((await api.get(`objects/${type}`)).status, 404, type);
      assert.equal((await api.get(`objects/${type}/x-1`)).status, 404, type);
      assert.equal((await api.post(`objects/${type}/search`, {})).status, 404, type);
      assert.equal((await api.post(`objects/${type}/count`, {})).status, 404, type);
      assert.equal((await api.post(`objects/${type}/aggregate`, { aggregation: [{ type: 'count' }] })).status, 404, type);
      for (const op of ['loadObjects', 'aggregate', 'createTemporary', 'loadLinks', 'loadObjectsMultipleObjectTypes']) {
        assert.equal((await api.post(`objectSets/${op}`, { objectSet: { type: 'base', objectType: type }, aggregation: [], links: [] })).status, 404, `${op} ${type}`);
      }
      assert.equal((await api.post('objectSets/loadObjects', { objectSet: { type: 'union', objectSets: [{ type: 'base', objectType: 'Market' }, { type: 'base', objectType: type }] } })).status, 404);
    }
    assert.equal((await api.post('objectSets/loadObjects', { objectSet: { type: 'searchAround', objectSet: { type: 'base', objectType: 'Market' }, link: 'positions' } })).status, 404, 'a link to a hidden type');
    const positionRid = `ri.ontology.yataverse.object-type.${model.id}.Position`;
    const hiddenSql = await fetch(`${server.url}api/v2/sqlQueries/executeOntology?preview=true`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ontologyIdentifier: model.rid, query: `SELECT * FROM ${positionRid}` }),
    });
    assert.equal(hiddenSql.status, 404);
    const error = await hiddenSql.json();
    assert.equal(error.errorName, 'OntologyObjectTypeNotFound');
    assert.deepEqual(error.parameters, { objectTypeRid: positionRid });
    for (const objectSet of [
      { type: 'base', objectType: 'Position' },
      { type: 'searchAround', objectSet: { type: 'base', objectType: 'Market' }, link: 'positions' },
    ]) {
      const provider = await fetch(`${server.url}api/v2/sqlQueries/executeOntology?preview=true`, {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ontologyIdentifier: model.rid, query: 'SELECT * FROM hidden', tableProviders: { hidden: objectSet } }),
      });
      assert.equal(provider.status, 404);
    }
    assert.equal((await api.post('objectSets/loadObjects', { objectSet: { type: 'static', objects: [] } })).status, 404, 'static sets are not served');
    assert.equal((await api.get('actionTypes/create-order-draft')).status, 404);
    assert.equal((await api.post('actions/create-order-draft/apply', { parameters: { draftId: 'fixture-x' }, options: { mode: 'VALIDATE_ONLY' } })).status, 404);
    assert.equal((await api.post('actions/create-order-draft/apply', { parameters: { draftId: 'fixture-x' } })).status, 404);
    assert.equal((await api.post('actions/create-order-draft/applyBatch', { requests: [{ parameters: { draftId: 'fixture-x' } }] })).status, 404);

    const meta = (await api.get('fullMetadata')).body;
    assert.deepEqual(Object.keys(meta.objectTypes), ['Market']);
    assert.deepEqual(Object.keys(meta.actionTypes), ['preview-order-draft']);
    assert.deepEqual((await api.get('objectTypes')).body.data.map((item: Json) => item.apiName), ['Market']);
    assert.deepEqual((await api.get('actionTypes')).body.data.map((item: Json) => item.apiName), ['preview-order-draft']);
    const listed = await api.get('objects/Market');
    assert.equal(listed.status, 200);
    assert.equal(listed.body.data.length, 12, 'a listed type is served');
    assert.equal((await api.get('objectTypes/Market/outgoingLinkTypes')).body.data.length, 0);
    assert.deepEqual(snapshot(server, model.id), before);
  });
});

test('an empty object allowlist still serves the preview action metadata and its dry run', async () => {
  const model = { ...orders(), resident: { objectTypes: [], actions: { 'preview-order-draft': 'validate-only' } } as ResidentProfile };
  await withServer([model], 'resident', async (server, token) => {
    const api = http(server, token, model.rid);
    assert.equal((await api.get('actionTypes/preview-order-draft')).status, 200);
    assert.deepEqual((await api.get('objectTypes')).body.data, []);
    const dry = await api.post('actions/preview-order-draft/apply', { parameters: draft(), options: { mode: 'VALIDATE_ONLY' } });
    assert.equal(dry.status, 200);
    assert.equal(dry.body.validation.result, 'VALID');
  });
});

test('backward compatible: no profile, or the full profile, serves everything and commits as before', async () => {
  for (const [label, models, profile] of [
    ['no resident block, resident server', [orders()], 'resident'],
    ['resident block, full server', [{ ...orders(), resident: PROFILE }], 'full'],
    ['resident block, default server options', [{ ...orders(), resident: PROFILE }], undefined],
  ] as Array<[string, OntologyModel[], 'resident' | 'full' | undefined]>) {
    await withServer(models, profile, async (server, token) => {
      const client = createClient(server.url, models[0].rid, async () => token);
      const api = http(server, token, models[0].rid);
      assert.equal((await api.get('objects/OrderDraft')).status, 200, label);
      assert.equal((await api.get('actionTypes/create-order-draft')).status, 200, label);
      const before = snapshot(server, models[0].id);
      const edits: Json = await client({ type: 'action', apiName: 'preview-order-draft' } as any).applyAction(draft(), { $returnEdits: true });
      assert.equal(edits.type, 'edits', label);
      assert.equal(server.stores.get(models[0].id)!.version, before.version + 1, label);
      const batch = await api.post('actions/create-order-draft/applyBatch', { requests: [{ parameters: { draftId: `fixture-${randomBytes(3).toString('hex')}` } }] });
      assert.equal(batch.status, 200, label);
    });
  }
});

test('rows of hidden object types stay on disk across a resident run', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'osdk-resident-disk-'));
  try {
    // store.version is per process, so compare what is on disk: row count and rows.
    const onDisk = (server: OsdkServer) => { const { count, rows } = snapshot(server, 'resident-probe'); return { count, rows }; };
    let before: ReturnType<typeof onDisk> | undefined;
    await withServer([orders()], 'full', async (server) => { before = onDisk(server); }, dir);
    await withServer([{ ...orders(), resident: PROFILE }], 'resident', async (server, token) => {
      assert.equal((await http(server, token, orders().rid).get('objects/OrderDraft')).status, 404);
    }, dir);
    await withServer([orders()], 'full', async (server) => {
      assert.deepEqual(onDisk(server), before, 'the resident run neither dropped nor changed hidden rows');
    }, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('operation maps are read as text: Torihiki d0775a7 app/osdk/operations.mts', () => {
  const text = `import {previewOp} from "../src/order-validation.ts";

export const operationMapping = {
  version: 1,
  operations: {
    [previewOp]: {actionApiName: "preview-order-draft", effect: "read", mode: "validate-only"},
  },
} as const;
`;
  assert.deepEqual(operationMapEntries(text), [{ operation: 'previewOp', action: 'preview-order-draft', effect: 'read', mode: 'validate-only' }]);
  assert.deepEqual(operationMapEntries(`{"torihiki.order.submit": { actionApiName: 'submit-order' }}`), [{ operation: 'torihiki.order.submit', action: 'submit-order' }]);
});

test('registry: every resident profile projects onto its committed model; new cloud-itonami entries carry one', () => {
  // cloud-itonami entries registered before item 757 are served in full until they get a profile.
  const grandfathered = new Set(['itonami-browser', 'itonami-cloud-itonami-app', 'itonami-kaikei', 'itonami-kaisha', 'itonami-kokyaku', 'itonami-mottai', 'itonami-kumade']);
  for (const entry of REGISTRY) {
    if (entry.upstream?.repo.startsWith('cloud-itonami/') && !entry.resident) assert.ok(grandfathered.has(entry.id), `${entry.id} is a new cloud-itonami entry without a resident profile`);
    if (!entry.resident) continue;
    const [model] = loadModels([entry.id]);
    assert.deepEqual(model.resident, entry.resident, `${entry.id}: loadModels attaches the profile`);
    assert.deepEqual(residentFindings(model, entry.resident).filter((item) => item.level === 'error'), [], entry.id);
  }
});

test('itonami-torihiki (d0775a7) under its resident profile: only the validate-only preview, no OrderDraft or Position', async () => {
  const [model] = loadModels(['itonami-torihiki']);
  assert.deepEqual(model.resident, { objectTypes: [], actions: { 'preview-order-draft': 'validate-only' } });
  await withServer([model], 'resident', async (server, token) => {
    const client = createClient(server.url, model.rid, async () => token);
    const api = http(server, token, model.rid);
    const before = snapshot(server, model.id);
    const params = { draftId: 'fixture-757-test', side: 'sell', quantity: 2 };
    const preview = client({ type: 'action', apiName: 'preview-order-draft' } as any);
    for (const invalid of [{ draftId: 'other' }, { quantity: 0 }, { quantity: 1001 }]) {
      assert.equal(((await preview.applyAction({ ...params, ...invalid }, { $validateOnly: true })) as Json).result, 'INVALID');
    }
    assert.equal(((await client({ type: 'action', apiName: 'preview-order-draft' } as any).applyAction(params, { $validateOnly: true })) as Json).result, 'VALID');
    assert.equal(((await client({ type: 'action', apiName: 'preview-order-draft' } as any).applyAction({ ...params, side: 'hold' }, { $validateOnly: true })) as Json).result, 'INVALID');
    await assert.rejects(client({ type: 'action', apiName: 'preview-order-draft' } as any).applyAction(params, { $returnEdits: true }), (error: Json) => error.errorName === 'ActionNotPermitted');
    assert.equal((await api.post('actions/preview-order-draft/apply', { parameters: params, options: { mode: 'VALIDATE_AND_EXECUTE' } })).status, 400);
    assert.equal((await api.post('actions/preview-order-draft/applyBatch', { requests: [{ parameters: params }] })).status, 400);
    for (const type of ['OrderDraft', 'Position']) {
      assert.equal((await api.get(`objectTypes/${type}`)).status, 404);
      assert.equal((await api.get(`objects/${type}`)).status, 404);
    }
    assert.deepEqual(snapshot(server, model.id), before);
  });
});
