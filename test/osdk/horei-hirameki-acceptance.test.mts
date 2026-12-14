// AWAI-4440 Wave 3 acceptance verification for `itonami-horei` and `itonami-hirameki`:
// - Smoke (a) `full`: list every object type, `$validateOnly` VALID without mutation,
//   missing required parameter INVALID without mutation, `$returnEdits` commits once.
// - Smoke (b) `resident`: allowed public read-only metadata types readable, hidden user/queue
//   types & hidden actions return 404, validate-only actions dry-run VALID and refuse
//   `$returnEdits`, `VALIDATE_AND_EXECUTE`, and `applyBatch` with `400 ActionNotPermitted`
//   leaving the store unchanged.
// - Read-only Ontology SQL (`SqlQueries.executeOntology` + `executeSql`): `SELECT` passes
//   against both accepted models; `INSERT` / `UPDATE` / `DELETE` / `DROP` / stacked writes
//   fail closed, and hidden resident tables cannot be queried via SQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPlatformClient } from '@osdk/client';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { ActionValidationError, createClient } from 'osdk-client-295';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { residentFindings } from '../../src/osdk/acceptance.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { startOsdkServer, type OsdkServer } from '../../src/osdk/server.mts';
import { REGISTRY } from '../../src/osdk/sources.mts';

type Json = Record<string, any>;
const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

const SPECS = {
  'itonami-horei': {
    commit: '6e9172c699c70dbec3cbe3a73650c78cb861b94a',
    repo: 'cloud-itonami/app-itonami-horei',
    sourceSha256: '7ea1d54e6e32f7e63ce4422349727b2d2285a53e448847af0b703653247f8e38',
    types: 17,
    links: 21,
    actions: 21,
    residentTypes: [
      'HoreiAmendmentWatch',
      'HoreiBotProfile',
      'HoreiCourtRuling',
      'HoreiHarassmentRuleProfile',
      'HoreiInstitutionPack',
      'HoreiInstrument',
      'HoreiJudgmentBenchmark',
      'HoreiJurisdiction',
      'HoreiJurisdictionConstraintGate',
      'HoreiPrimarySource',
      'HoreiProhibitedVendor',
      'HoreiRegulatoryObligation',
      'HoreiRelationEdge',
      'HoreiYataverseReceipt',
    ],
    hiddenTypes: ['HoreiAuditRecord', 'HoreiHarassmentAssessment', 'HoreiSoudanHandoffPackage'],
    residentActions: [
      'register-jurisdiction',
      'register-primary-source',
      'upsert-legal-instrument',
      'upsert-regulatory-obligation',
      'verify-yataverse-cid-receipt',
    ],
    hiddenActions: [
      'prepare-soudan-handoff',
      'record-harassment-assessment',
      'record-audit',
      'update-instrument-yataverse-status',
    ],
    sqlTable: 'HoreiJurisdiction',
    sqlPk: 'jurisdictionCode',
    hiddenSqlTable: 'HoreiHarassmentAssessment',
  },
  'itonami-hirameki': {
    commit: '5ab154589ee3d789c8396ecf6a6c71f099984c3a',
    repo: 'cloud-itonami/app-itonami-hirameki',
    sourceSha256: '5fe85c74c637adb78a5d02be8514ef2aa9c8f5226d7badf283e82503ba23ef16',
    types: 7,
    links: 7,
    actions: 9,
    residentTypes: [
      'TokkyoGensen',
      'TokkyoInyoHen',
      'TokkyoKaihoTokei',
      'TokkyoKankatsu',
      'TokkyoKenshoReceipt',
      'TokkyoShutsugan',
    ],
    hiddenTypes: ['TokkyoShushuJob'],
    residentActions: [
      'register-tokkyo-kankatsu',
      'register-tokkyo-gensen',
      'upsert-tokkyo-shutsugan',
      'record-tokkyo-inyo-hen',
      'record-tokkyo-kaiho-tokei',
      'record-tokkyo-kensho-receipt',
    ],
    hiddenActions: [
      'enqueue-tokkyo-shushu-job',
      'update-tokkyo-shushu-job-status',
      'update-tokkyo-gensen-gate',
    ],
    sqlTable: 'TokkyoShutsugan',
    sqlPk: 'shutsuganId',
    hiddenSqlTable: 'TokkyoShushuJob',
  },
} as const;

function sample(dataType: Json, rows: (type: string) => Json[], model: Json, key: string): unknown {
  switch (dataType.type) {
    case 'string': return key;
    case 'integer': case 'long': return 1;
    case 'double': case 'float': return 0.5;
    case 'boolean': return false;
    case 'timestamp': return '2026-12-15T00:00:00.000Z';
    case 'date': return '2026-12-15';
    case 'array': return [sample(dataType.subType, rows, model, key)];
    case 'object': return rows(dataType.objectTypeApiName)[0][model.objectTypes[dataType.objectTypeApiName].primaryKey];
    default: throw new Error(`no sample for ${dataType.type}`);
  }
}

function buildParams(action: Json, store: { all(type: string): Json[] }, model: Json, seedPrefix: string): Json {
  return Object.fromEntries(
    Object.entries(action.parameters).map(([param, def]: [string, any]) => [
      param,
      def.allowedValues?.[0] ?? sample(def.dataType as Json, (type) => store.all(type), model, `${seedPrefix}-${param}`),
    ]),
  );
}

function http(server: OsdkServer, token: string, rid: string) {
  const url = (suffix: string) => new URL(`api/v2/ontologies/${rid}/${suffix}`, server.url);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  return {
    get: async (suffix: string) => {
      const response = await fetch(url(suffix), { headers });
      return { status: response.status, body: await response.json() as Json };
    },
    post: async (suffix: string, body: Json) => {
      const response = await fetch(url(suffix), { method: 'POST', headers, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() as Json };
    },
  };
}

function storeSnapshot(server: OsdkServer, id: string) {
  const store = server.stores.get(id)!;
  return {
    version: store.version,
    count: store.count(),
    rows: JSON.stringify(Object.keys(store.model.objectTypes).map((type) => store.all(type))),
  };
}

for (const [id, spec] of Object.entries(SPECS)) {
  test(`provenance & resident profile: ${id} is pinned at exact 40-char SHA with zero findings`, () => {
    const entry = REGISTRY.find((item) => item.id === id);
    assert.ok(entry, `${id} must be registered in src/osdk/registry.json`);
    assert.ok(entry.resident, `${id} must define an explicit resident profile`);
    assert.deepEqual([...entry.resident.objectTypes].sort(), [...spec.residentTypes].sort());
    assert.deepEqual(Object.keys(entry.resident.actions).sort(), [...spec.residentActions].sort());
    for (const mode of Object.values(entry.resident.actions)) {
      assert.equal(mode, 'validate-only');
    }

    const provenance = JSON.parse(readFileSync(path.join(root, 'ontology', 'vendor', id, 'PROVENANCE.json'), 'utf8')) as Json;
    assert.equal(provenance.upstream.repo, spec.repo);
    assert.equal(provenance.upstream.commit, spec.commit);
    assert.equal(provenance.sha256, spec.sourceSha256);

    const [model] = loadModels([id]);
    assert.equal(model.rid, `ri.ontology.yataverse.ontology.${id}`);
    assert.equal(Object.keys(model.objectTypes).length, spec.types);
    assert.equal(model.links.length, spec.links * 2);
    assert.equal(Object.keys(model.actionTypes).length, spec.actions);
    assert.deepEqual(residentFindings(model, entry.resident), []);
  });

  test(`Smoke (a) full: ${id} lists all types, dry-runs VALID without writing, and commits with $returnEdits`, async () => {
    const [model] = loadModels([id]);
    const dataDir = mkdtempSync(path.join(os.tmpdir(), `osdk-full-${id}-`));
    const token = randomBytes(32).toString('hex');
    const server = await startOsdkServer({ models: [model], token, dataDir, seed: true, port: 0, profile: 'full' });
    try {
      const store = server.stores.get(id)!;
      const client = createClient(server.url, model.rid, async () => token);

      for (const type of Object.keys(model.objectTypes)) {
        const page: Json = await client({ type: 'object', apiName: type } as any).fetchPage({ $pageSize: 5 });
        assert.equal(page.data.length, 5, `${id}.${type}`);
      }

      const unique = randomBytes(4).toString('hex');
      for (const [name, action] of Object.entries(model.actionTypes)) {
        const params = buildParams(action, store, model, `${unique}-${name}`);
        const version = store.version;

        const dry: Json = await client({ type: 'action', apiName: name } as any).applyAction(params, { $validateOnly: true });
        assert.equal(dry.result, 'VALID', `${id}.${name} $validateOnly`);
        assert.equal(store.version, version, `${id}.${name} $validateOnly must not write`);

        const edits: Json = await client({ type: 'action', apiName: name } as any).applyAction(params, { $returnEdits: true });
        assert.equal(edits.type, 'edits', `${id}.${name} $returnEdits`);
        assert.equal(edits.addedObjects.length + edits.modifiedObjects.length, 1, `${id}.${name} edits count`);
        assert.equal(store.version, version + 1, `${id}.${name} commits once`);
      }

      // Missing required parameter must fail validation without mutating the store.
      const firstAction = Object.keys(model.actionTypes)[0];
      const beforeInvalid = store.version;
      const invalid: Json = await client({ type: 'action', apiName: firstAction } as any).applyAction({}, { $validateOnly: true });
      assert.equal(invalid.result, 'INVALID', `${id}.${firstAction} empty params`);
      await assert.rejects(client({ type: 'action', apiName: firstAction } as any).applyAction({}), ActionValidationError);
      assert.equal(store.version, beforeInvalid);
    } finally {
      await server.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test(`Smoke (b) resident: ${id} serves cleared metadata, hides restricted types/actions (404), and enforces validate-only (400 ActionNotPermitted)`, async () => {
    const [model] = loadModels([id]);
    const dataDir = mkdtempSync(path.join(os.tmpdir(), `osdk-resident-${id}-`));
    const token = randomBytes(32).toString('hex');
    const server = await startOsdkServer({ models: [model], token, dataDir, seed: true, port: 0, profile: 'resident' });
    try {
      const store = server.stores.get(id)!;
      const client = createClient(server.url, model.rid, async () => token);
      const api = http(server, token, model.rid);
      const before = storeSnapshot(server, id);

      for (const type of spec.residentTypes) {
        const page: Json = await client({ type: 'object', apiName: type } as any).fetchPage({ $pageSize: 5 });
        assert.equal(page.data.length, 5, `resident allowed ${id}.${type}`);
      }

      for (const hiddenType of spec.hiddenTypes) {
        const meta = await api.get(`objectTypes/${hiddenType}`);
        assert.equal(meta.status, 404, `resident hidden metadata ${id}.${hiddenType}`);
        const list = await api.get(`objects/${hiddenType}`);
        assert.equal(list.status, 404, `resident hidden list ${id}.${hiddenType}`);
        const load = await api.post('objectSets/loadObjects', { objectSet: { type: 'base', objectType: hiddenType } });
        assert.equal(load.status, 404, `resident hidden loadObjects ${id}.${hiddenType}`);
      }

      for (const hiddenAction of spec.hiddenActions) {
        const meta = await api.get(`actionTypes/${hiddenAction}`);
        assert.equal(meta.status, 404, `resident hidden action meta ${id}.${hiddenAction}`);
        const apply = await api.post(`actions/${hiddenAction}/apply`, { parameters: {}, options: { mode: 'VALIDATE_ONLY' } });
        assert.equal(apply.status, 404, `resident hidden action apply ${id}.${hiddenAction}`);
      }

      const unique = randomBytes(4).toString('hex');
      for (const actionName of spec.residentActions) {
        const action = model.actionTypes[actionName];
        const params = buildParams(action, store, model, `${unique}-res-${actionName}`);

        const dry: Json = await client({ type: 'action', apiName: actionName } as any).applyAction(params, { $validateOnly: true });
        assert.equal(dry.result, 'VALID', `resident validateOnly ${id}.${actionName}`);

        await assert.rejects(
          client({ type: 'action', apiName: actionName } as any).applyAction(params, { $returnEdits: true }),
          (error: Json) => error.errorName === 'ActionNotPermitted',
          `resident $returnEdits refused ${id}.${actionName}`,
        );
        await assert.rejects(
          client({ type: 'action', apiName: actionName } as any).applyAction(params),
          (error: Json) => error.errorName === 'ActionNotPermitted',
          `resident execute refused ${id}.${actionName}`,
        );

        const execRes = await api.post(`actions/${actionName}/apply`, {
          parameters: params,
          options: { mode: 'VALIDATE_AND_EXECUTE' },
        });
        assert.equal(execRes.status, 400);
        assert.equal(execRes.body.errorName, 'ActionNotPermitted');

        const batchRes = await api.post(`actions/${actionName}/applyBatch`, {
          requests: [{ parameters: params }],
        });
        assert.equal(batchRes.status, 400);
        assert.equal(batchRes.body.errorName, 'ActionNotPermitted');
      }

      assert.deepEqual(storeSnapshot(server, id), before, `resident store for ${id} must remain unchanged`);
    } finally {
      await server.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test(`Read-only Ontology SQL: ${id} allows SELECT and fails closed on INSERT/UPDATE/DELETE/DDL and hidden resident tables`, async () => {
    const [model] = loadModels([id]);
    const dataDir = mkdtempSync(path.join(os.tmpdir(), `osdk-sql-${id}-`));
    const token = randomBytes(32).toString('hex');
    const server = await startOsdkServer({ models: [model], token, dataDir, seed: true, port: 0, profile: 'resident' });
    try {
      const before = storeSnapshot(server, id);
      const platform = createPlatformClient(server.url, async () => token);

      const selectRes = await SqlQueries.executeOntology(
        platform,
        {
          query: `SELECT ${spec.sqlPk} FROM ${spec.sqlTable} ORDER BY ${spec.sqlPk} ASC LIMIT 5`,
          ontologyIdentifier: model.rid,
        },
        { preview: true },
      );
      const decoded = decodeArrowIpcStream(new Uint8Array(await selectRes.arrayBuffer()));
      assert.equal(decoded.rowCount, 5, `SELECT on ${id}.${spec.sqlTable}`);
      assert.ok(decoded.rows.every((row: Json) => typeof row[spec.sqlPk] === 'string' && row[spec.sqlPk].length > 0));

      const countRes = await SqlQueries.executeOntology(
        platform,
        {
          query: `SELECT COUNT(*) AS total FROM ${spec.sqlTable}`,
          ontologyIdentifier: model.rid,
        },
        { preview: true },
      );
      const countDecoded = decodeArrowIpcStream(new Uint8Array(await countRes.arrayBuffer()));
      assert.equal(countDecoded.rowCount, 1);
      assert.equal(Number(countDecoded.rows[0].total), 12);

      // Write / DDL / stacked SQL must fail closed with HTTP 400 QueryParseError.
      const forbiddenSql = [
        `INSERT INTO ${spec.sqlTable} (${spec.sqlPk}) VALUES ('illegal-insert')`,
        `UPDATE ${spec.sqlTable} SET ${spec.sqlPk} = 'mutated'`,
        `DELETE FROM ${spec.sqlTable}`,
        `DROP TABLE ${spec.sqlTable}`,
        `CREATE TABLE evil_${id.replace(/-/g, '_')} (id STRING)`,
        `SELECT ${spec.sqlPk} FROM ${spec.sqlTable}; DELETE FROM ${spec.sqlTable}`,
      ];
      for (const query of forbiddenSql) {
        const res = await fetch(new URL('api/v2/sqlQueries/executeOntology?preview=true', server.url), {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ query, ontologyIdentifier: model.rid }),
        });
        assert.equal(res.status, 400, `SQL write/DDL refused for ${id}: ${query}`);
        const body = await res.json() as Json;
        assert.equal(body.errorName, 'QueryParseError', `QueryParseError expected for: ${query}`);
      }

      // Hidden object types under resident profile must not be readable via SQL either.
      const hiddenSqlRes = await fetch(new URL('api/v2/sqlQueries/executeOntology?preview=true', server.url), {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          query: `SELECT * FROM ${spec.hiddenSqlTable} LIMIT 1`,
          ontologyIdentifier: model.rid,
        }),
      });
      assert.ok(hiddenSqlRes.status === 400 || hiddenSqlRes.status === 404 || hiddenSqlRes.status === 500, `hidden table ${spec.hiddenSqlTable} refused`);
      assert.notEqual(hiddenSqlRes.status, 200, `hidden table ${spec.hiddenSqlTable} must not return 200`);

      assert.deepEqual(storeSnapshot(server, id), before, `SQL queries must never mutate ${id} store`);
    } finally {
      await server.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
}
