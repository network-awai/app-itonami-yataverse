import assert from 'node:assert/strict';
import { createClient, createPlatformClient } from '@osdk/client';
import { OntologyObjectSets } from '@osdk/foundry.ontologies';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { buildOntologySnapshot } from '../../src/ontology.mts';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { carReader, privateCarFixture } from './private-ontology-car-fixture.mts';
import { restrictedReader } from './private-access-view-fixture.mts';
import { child, parent } from './worker-staged-fixture.mts';

const origin = 'https://yataverse.com';
export const branchRid = 'ri.branch.main.branch.private-lab';
const mainMark = 'e0a887c9-dc0b-4a27-b78e-ebe37f12a9df';
const labMark = '10ee875c-24f7-4068-b80e-51e9ee87b4ec';
const marking = (id: string) => ({ label: { disjunction: [{ conjunctive: [id] }] } });
export const branchScopes = 'api:ontologies-read api:sql-queries-execute api:sql-queries-read';

export async function privateBranchesFixture(ontologyRid: string) {
  const snapshot = buildOntologySnapshot({
    id: 'private-branch-views',
    objectTypes: [
      { id: 'Parent', key: ['id'], attributes: { id: 'string' } },
      { id: 'Child', key: ['id'], attributes: { id: 'string', label: 'string', secret: 'string' },
        derivedProperties: { safeDerived: { expression: "COALESCE(secret, 'redacted')", type: 'string' } } },
    ],
    connectors: [{ id: 'children', objectType: 'Child' }, { id: 'parents', objectType: 'Parent' }],
    facts: [
      { connectorId: 'parents', id: 'p' },
      { connectorId: 'children', id: 'shared', label: 'main', secret: 'main-secret' },
      { connectorId: 'children', id: 'main-only', label: 'only on main', secret: 'private main' },
    ],
    branches: {
      lab: {
        rid: branchRid,
        modifies: [{ objectType: 'Child', primaryKey: 'shared', properties: { label: 'lab', secret: 'lab-secret' } }],
        deletes: [{ objectType: 'Child', primaryKey: 'main-only' }],
        creates: [
          { objectType: 'Child', primaryKey: 'lab-only', properties: { label: 'only in lab', secret: 'private lab' } },
          { objectType: 'Child', primaryKey: 'hidden', properties: { label: 'hidden in lab', secret: 'hidden' } },
        ],
        relations: [{
          apiName: 'labFamily', sourceObjectType: 'Parent', targetObjectType: 'Child',
          sourceRelationApiName: 'labChildren', targetRelationApiName: 'labParents',
          links: [{ source: 'p', target: 'shared' }, { source: 'p', target: 'lab-only' }, { source: 'p', target: 'hidden' }],
        }],
      },
      other: { modifies: [{ objectType: 'Child', primaryKey: 'shared', properties: { label: 'other', secret: 'other-secret' } }] },
    },
    sqlFunctions: [{
      apiName: 'readBranchChildren', sql: 'SELECT id, label, secret FROM Child ORDER BY id',
    }],
  });
  const fixture = await privateCarFixture(ontologyRid, snapshot);
  const view = { rows: [
    { objectType: 'Child', primaryKey: 'shared', properties: ['label', 'secret'], markings: marking(mainMark) },
    { objectType: 'Child', primaryKey: 'main-only', properties: ['label'] },
  ] };
  const lab = { rows: [
    { objectType: 'Parent', primaryKey: 'p', properties: [] },
    { objectType: 'Child', primaryKey: 'shared', properties: ['label'], markings: marking(labMark) },
    { objectType: 'Child', primaryKey: 'lab-only', properties: ['label'] },
  ] };
  const config = (branches: Record<string, unknown> = { lab }) => JSON.stringify({
    [snapshot.basisCid]: [carReader, { ...restrictedReader, view, branches }],
  });
  return {
    ...fixture, config,
    configuration: { ...fixture.configuration, FOUNDRY_PRIVATE_SNAPSHOTS: config(), FOUNDRY_TEMPORARY_OBJECT_SET_KEY: fixture.key },
  };
}

export async function assertPrivateBranches(fetcher: typeof fetch, ontologyRid: string, restricted: string, full: string) {
  const sdk = (bearer: string, branch?: string) => createClient(origin, ontologyRid, async () => bearer,
    branch ? { UNSTABLE_DO_NOT_USE_BRANCH: branch } : undefined, fetcher);
  const select = { $select: ['label', 'secret'], $loadPropertySecurityMetadata: true } as const;
  const main = await sdk(restricted)(child).fetchOne('shared', select);
  assert.equal(main.label, 'main');
  assert.equal(main.secret, 'main-secret');
  assert.deepEqual(main.$propertySecurities.label[0].conjunctive, [mainMark]);
  const byName = await sdk(restricted, 'lab')(child).fetchOne('shared', select);
  assert.equal(byName.label, 'lab');
  assert.equal(byName.secret ?? null, null);
  assert.deepEqual(byName.$propertySecurities.label[0].conjunctive, [labMark]);
  assert.equal(Object.hasOwn(byName.$propertySecurities, 'secret'), false);
  const lab = sdk(restricted, branchRid);
  assert.equal((await lab(child).fetchOne('shared')).label, 'lab');
  assert.equal((await sdk(full, branchRid)(child).fetchOne('shared')).secret, 'lab-secret');
  assert.deepEqual((await lab(child).where({ secret: 'lab-secret' }).fetchPage()).data, []);
  assert.equal((await lab(child).aggregate({ $select: { $count: 'unordered' } })).$count, 2);
  assert.deepEqual((await lab(parent).where({ id: 'p' }).pivotTo('labChildren').fetchPage()).data
    .map(row => row.$primaryKey).sort(), ['lab-only', 'shared']);
  for (const branch of ['other', 'absent']) {
    await assert.rejects(sdk(restricted, branch)(child).fetchOne('shared'), { errorName: 'RestrictedOntologySnapshot' });
  }

  const platform = createPlatformClient(origin, async () => restricted, undefined, fetcher);
  const ontologyUrl = origin + '/api/v2/ontologies/' + ontologyRid;
  const authHeaders = { authorization: 'Bearer ' + restricted };
  const metadata = await fetcher(ontologyUrl + '/objectTypes/Parent/fullMetadata?branch=' + branchRid, { headers: authHeaders });
  assert.equal(metadata.status, 200);
  assert.ok((await metadata.json()).linkTypes.some(link => link.apiName === 'labChildren'));
  const queryMetadata = await fetcher(ontologyUrl + '/queryTypes?branch=' + branchRid, { headers: authHeaders });
  assert.equal(queryMetadata.status, 200);
  assert.ok((await queryMetadata.json()).data.some(query => query.apiName === 'readBranchChildren'));
  const publishedQuery = await fetcher(ontologyUrl + '/queries/readBranchChildren/execute?branch=' + branchRid, {
    method: 'POST', headers: { ...authHeaders, 'content-type': 'application/json' }, body: '{"parameters":{}}',
  });
  assert.equal(publishedQuery.status, 200);
  assert.deepEqual((await publishedQuery.json()).value, [
    { id: 'lab-only', label: 'only in lab', secret: null }, { id: 'shared', label: 'lab', secret: null },
  ]);

  const body = {
    objectSet: { type: 'base', objectType: 'Child' } as const, select: ['label'], selectV2: [], pageSize: 1,
    snapshot: true, loadPropertySecurities: true,
    orderBy: { fields: [{ field: 'id', direction: 'desc' as const }] },
  };
  const first = await OntologyObjectSets.load(platform, ontologyRid, body, { branch: branchRid });
  assert.ok(first.nextPageToken);
  assert.match(JSON.stringify(first.propertySecurities), new RegExp(labMark));
  assert.equal(JSON.stringify(first).includes(mainMark), false);
  const next = await OntologyObjectSets.load(platform, ontologyRid, { ...body, pageToken: first.nextPageToken }, { branch: branchRid });
  assert.equal(next.data.length, 1);
  assert.match(JSON.stringify(next.data), /lab-only/);
  await assert.rejects(OntologyObjectSets.load(platform, ontologyRid, { ...body, pageToken: first.nextPageToken }),
    { errorName: 'InvalidPageToken' });

  const sql = {
    ontologyIdentifier: ontologyRid, branch: branchRid, query: 'SELECT id, label, secret, safeDerived FROM Child ORDER BY id',
  };
  const arrow = await SqlQueries.executeOntology(platform, sql, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await arrow.arrayBuffer())).rows, [
    { id: 'lab-only', label: 'only in lab', secret: null, safeDerived: 'redacted' },
    { id: 'shared', label: 'lab', secret: null, safeDerived: 'redacted' },
  ]);
  const providerQuery = await SqlQueries.executeOntology(platform, {
    ...sql, query: 'SELECT id, label FROM Selected ORDER BY id',
    tableProviders: { Selected: { type: 'base', objectType: 'Child' } },
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await providerQuery.arrayBuffer())).rows, [
    { id: 'lab-only', label: 'only in lab' }, { id: 'shared', label: 'lab' },
  ]);
  const relations = await SqlQueries.executeOntology(platform, {
    ...sql, query: 'SELECT Parent_labChildren FROM labFamily ORDER BY Parent_labChildren',
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await relations.arrayBuffer())).rows,
    [{ Parent_labChildren: 'lab-only' }, { Parent_labChildren: 'shared' }]);
  const query = "SELECT label, secret FROM Child WHERE id = 'shared'";
  await assert.rejects(SqlQueries.execute(platform, { query, fallbackBranchIds: ['other', 'lab'] }),
    { errorName: 'RestrictedOntologySnapshot' });
  const fallbackMain = await SqlQueries.execute(platform, { query, fallbackBranchIds: ['missing'] });
  assert.equal(fallbackMain.type, 'succeeded');
  const mainResult = await SqlQueries.getResults(platform, fallbackMain.queryId);
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await mainResult.arrayBuffer())).rows,
    [{ label: 'main', secret: 'main-secret' }]);
  const stored = await SqlQueries.execute(platform, { query, fallbackBranchIds: ['missing', 'lab'] });
  assert.equal(stored.type, 'succeeded');
  const result = await SqlQueries.getResults(platform, stored.queryId);
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await result.arrayBuffer())).rows, [{ label: 'lab', secret: null }]);
  return { queryId: stored.queryId, body, pageToken: first.nextPageToken };
}
