import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createClient, createPlatformClient, createScenario, withScenario } from '@osdk/client';
import { OntologyObjectSets } from '@osdk/foundry.ontologies';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { FOUNDRY_SNAPSHOT_LIMITS as foundry } from '../../src/osdk/snapshot-limits.mts';
import { buildOntologySnapshot } from '../../src/ontology.mts';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { privateCarFixture, carReader } from './private-ontology-car-fixture.mts';
import { restrictedReader } from './private-access-view-fixture.mts';
import { child, parent, setLabel, stagedSnapshot } from './worker-staged-fixture.mts';

const origin = 'https://yataverse.com';
const relationRid = 'ri.ontology.main.relation.private-scenario';
const branchRid = 'ri.branch.main.branch.private-scenario';
const marking = 'b0e4806f-e0ef-4c66-a49e-facaf9737600';
export const scenarioScopes = 'api:ontologies-read api:ontologies-write api:sql-queries-execute';
export const scenarioOtherClient = { ...carReader, clientId: 'scenario-mismatched-app' };
export const scenarioOtherSubject = { ...restrictedReader, subject: 'scenario-other-owner' };
const add = { type: 'action', apiName: 'add-lab-link' } as const;
const drop = { type: 'action', apiName: 'drop-lab-link' } as const;

export async function privateScenarioFixture(ontologyRid: string, packed = false) {
  // Force packed blocks on a small fixture without altering reader limits.
  const limits = packed ? { ...foundry, objectPayload: {
    ...foundry.objectPayload, factFrames: { ...foundry.objectPayload.factFrames, thresholdBytes: 1 },
    packed: { ...foundry.objectPayload.packed, maxLegacyQuads: 1 },
  } } : undefined;
  const object = (objectTypeApiName: string) => ({ dataType: { type: 'object', objectTypeApiName }, required: true });
  const params = { parent: object('Parent'), child: object('Child') };
  const action = (apiName: string, type: 'addLink' | 'deleteLink') => ({
    apiName, displayName: apiName, parameters: params, parameterOrdering: ['parent', 'child'], criteria: [],
    rules: [{ type, relationRid, sourceParameter: 'parent', targetParameter: 'child' }],
  });
  const snapshot = buildOntologySnapshot({
    id: 'private-scenario-views',
    objectTypes: [
      { id: 'Parent', key: ['id'], attributes: { id: 'string' } },
      { id: 'Child', key: ['id'], attributes: { id: 'string', label: 'string', secret: 'string' },
        derivedProperties: { publicDerived: { expression: "COALESCE(secret, 'redacted')", type: 'string' } } },
    ],
    connectors: [{ id: 'parents', objectType: 'Parent' }, { id: 'children', objectType: 'Child' }],
    facts: [
      { connectorId: 'parents', id: 'p' },
      { connectorId: 'children', id: 'shared', label: 'main', secret: 'main-secret' },
      { connectorId: 'children', id: 'second', label: 'second', secret: 'second-secret' },
      { connectorId: 'children', id: 'hidden', label: 'hidden', secret: 'hidden-secret' },
    ],
    branches: { lab: { rid: branchRid, modifies: [
      { objectType: 'Child', primaryKey: 'shared', properties: { label: 'lab', secret: 'lab-secret' } },
    ] } },
    relations: [{ apiName: 'family', rid: relationRid, sourceObjectType: 'Parent', targetObjectType: 'Child',
      sourceRelationApiName: 'children', targetRelationApiName: 'parents', links: [{ source: 'p', target: 'shared' }] }],
    actionTypes: {
      [setLabel.apiName]: stagedSnapshot().registry.actionTypes[setLabel.apiName],
      [add.apiName]: action(add.apiName, 'addLink'), [drop.apiName]: action(drop.apiName, 'deleteLink'),
    },
  }, limits ? { limits } : {});
  if (packed) assert.ok(snapshot.packedFacts && snapshot.packedRdf);
  const fixture = await privateCarFixture(ontologyRid, snapshot, undefined, packed ? foundry : undefined);
  const view = { rows: [{ objectType: 'Child', primaryKey: 'shared', properties: ['label'] }] };
  const config = (rid?: string, revision?: string | null) => JSON.stringify({
    [snapshot.basisCid]: [
      carReader, { ...scenarioOtherClient, view }, { ...scenarioOtherSubject, view },
      {
        ...restrictedReader, view,
        ...(rid === undefined ? {} : { scenarios: { [rid]: { revision, view: { rows: [
          { objectType: 'Child', primaryKey: 'shared', properties: ['label'], markings: {
            label: { disjunction: [{ conjunctive: [marking] }] },
          } },
          { objectType: 'Child', primaryKey: 'second', properties: ['label'] },
          { objectType: 'Parent', primaryKey: 'p', properties: [] },
        ] } } } }),
      },
    ],
  });
  return {
    ...fixture, config,
    configuration: { ...fixture.configuration, FOUNDRY_PRIVATE_SNAPSHOTS: config(),
      FOUNDRY_TEMPORARY_OBJECT_SET_KEY: fixture.key, FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url') },
  };
}

function client(fetcher: typeof fetch, ontologyRid: string, bearer: string, branch?: string) {
  return createClient(origin, ontologyRid, async () => bearer,
    branch ? { UNSTABLE_DO_NOT_USE_BRANCH: branch } : undefined, fetcher);
}

export async function createScenarioRevisionFixture(fetcher: typeof fetch, ontologyRid: string, full: string) {
  const scenario = await createScenario(client(fetcher, ontologyRid, full, branchRid));
  const rid = scenario.getScenarioReference();
  assert.equal((await scenario(child).fetchOne('shared')).label, 'lab');
  await scenario(setLabel).applyAction({ id: 'shared', label: 'scenario' });
  await scenario(drop).applyAction({ parent: 'p', child: 'shared' });
  await scenario(add).applyAction({ parent: 'p', child: 'second' });
  await scenario(add).applyAction({ parent: 'p', child: 'hidden' });
  return rid;
}

export async function editScenarioFixture(fetcher: typeof fetch, ontologyRid: string, full: string, scenarioRid: string) {
  await withScenario(client(fetcher, ontologyRid, full), scenarioRid)(setLabel).applyAction({ id: 'shared', label: 'revised' });
}

export async function assertPrivateScenario(fetcher: typeof fetch, ontologyRid: string, scenarioRid: string, tokens: {
  restricted: string; full: string; otherClient: string; otherSubject: string;
}) {
  const main = client(fetcher, ontologyRid, tokens.restricted);
  const scoped = withScenario(main, scenarioRid);
  assert.equal((await main(child).fetchOne('shared')).label, 'main');
  await assert.rejects(client(fetcher, ontologyRid, tokens.restricted, branchRid)(child).fetchOne('shared'),
    { errorName: 'RestrictedOntologySnapshot' });
  const row = await scoped(child).fetchOne('shared', { $select: ['label', 'secret'], $loadPropertySecurityMetadata: true });
  assert.equal(row.label, 'scenario');
  assert.equal(row.secret ?? null, null);
  assert.deepEqual(row.$propertySecurities.label[0].conjunctive, [marking]);
  const full = withScenario(client(fetcher, ontologyRid, tokens.full), scenarioRid);
  assert.equal((await full(child).fetchOne('shared')).secret, 'lab-secret');
  assert.deepEqual((await full(parent).pivotTo('children').fetchPage()).data.map(row => row.$primaryKey).sort(), ['hidden', 'second']);
  assert.deepEqual((await scoped(parent).pivotTo('children').fetchPage()).data.map(row => row.$primaryKey), ['second']);
  assert.equal((await scoped(child).aggregate({ $select: { $count: 'unordered' } })).$count, 2);
  assert.deepEqual((await scoped(child).where({ secret: 'lab-secret' }).fetchPage()).data, []);
  await assert.rejects(withScenario(client(fetcher, ontologyRid, tokens.otherClient), scenarioRid)(child).fetchOne('shared'),
    { errorName: 'RestrictedOntologySnapshot' });
  await assert.rejects(withScenario(client(fetcher, ontologyRid, tokens.otherSubject), scenarioRid)(child).fetchOne('shared'),
    { errorName: 'OntologyScenarioNotFound' });
  await assert.rejects(scoped(setLabel).applyAction({ id: 'shared', label: 'unauthorized' }),
    { errorName: 'RestrictedOntologySnapshot' });
  await assert.rejects(scoped.getEditedEntityTypes(), { errorName: 'RestrictedOntologySnapshot' });

  const platform = createPlatformClient(origin, async () => tokens.restricted, undefined, fetcher);
  const sql = {
    ontologyIdentifier: ontologyRid, scenarioRid, branch: branchRid,
    query: 'SELECT id, label, secret, publicDerived FROM selected ORDER BY id',
    tableProviders: { selected: { type: 'base', objectType: 'Child' as const } },
  };
  const arrow = await SqlQueries.executeOntology(platform, sql, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await arrow.arrayBuffer())).rows, [
    { id: 'second', label: 'second', secret: null, publicDerived: 'redacted' },
    { id: 'shared', label: 'scenario', secret: null, publicDerived: 'redacted' },
  ]);
  const relation = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontologyRid, scenarioRid, query: 'SELECT Parent_children FROM family',
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await relation.arrayBuffer())).rows, [{ Parent_children: 'second' }]);
  await assert.rejects(SqlQueries.executeOntology(platform, { ...sql, branch: 'main' }, { preview: true }),
    { errorName: 'ScenarioBranchMismatch' });

  const body = {
    objectSet: { type: 'base', objectType: 'Child' } as const, select: ['label'], selectV2: [], snapshot: true, pageSize: 1,
    orderBy: { fields: [{ field: 'id', direction: 'desc' as const }] },
  };
  const page = await OntologyObjectSets.load(platform, ontologyRid, body, { scenarioRid });
  assert.ok(page.nextPageToken);
  const next = await OntologyObjectSets.load(platform, ontologyRid, { ...body, pageToken: page.nextPageToken }, { scenarioRid });
  assert.equal(next.data[0].label, 'second');
  return { body, pageToken: page.nextPageToken };
}
