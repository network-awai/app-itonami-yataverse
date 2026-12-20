import assert from 'node:assert/strict';
import { createClient, createPlatformClient } from '@osdk/client';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { buildOntologySnapshot } from '../../src/ontology.mts';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { carReader, privateCarFixture } from './private-ontology-car-fixture.mts';
import { child, parent } from './worker-staged-fixture.mts';

const origin = 'https://yataverse.com';
export const accessScopes = 'api:ontologies-read api:sql-queries-execute api:sql-queries-read api:mediasets-read';
export const restrictedReader = { ...carReader, clientId: 'restricted-client' };

const mediaSetRid = 'ri.mio.main.media-set.access-test';
const mediaSetViewRid = 'ri.mio.main.view.access-test';
const mediaType = 'application/octet-stream';
const mediaItemRid = (name: string) => 'ri.mio.main.media-item.' + name;
const media = (name: string) => ({ mimeType: mediaType, reference: { type: 'mediaSetViewItem',
  mediaSetViewItem: { mediaSetRid, mediaSetViewRid, mediaItemRid: mediaItemRid(name) } } });

export async function privateAccessFixture(rid: string) {
  const snapshot = buildOntologySnapshot({
    id: 'private-access-view',
    objectTypes: [
      { id: 'Parent', key: ['id'], attributes: { id: 'string', label: 'string' } },
      { id: 'Child', key: ['id'], attributes: { id: 'string', label: 'string', media: 'mediaReference', scores: 'array<integer>' },
        derivedProperties: { visibleLabel: "COALESCE(label, 'redacted')" } },
    ],
    connectors: [{ id: 'parents', objectType: 'Parent' }, { id: 'children', objectType: 'Child' }],
    facts: [
      { connectorId: 'parents', id: 'p', label: 'parent' },
      { connectorId: 'children', id: 'old', label: 'hidden-property', media: media('hidden'), scores: [2, 10] },
      { connectorId: 'children', id: 'other', label: 'hidden-row', media: null, scores: [99] },
      { connectorId: 'children', id: 'second', label: 'visible-property', media: media('visible'), scores: [1] },
    ],
    mediaItems: ['hidden', 'visible'].map((name, index) => ({
      mediaSetRid, mediaSetViewRids: [mediaSetViewRid], mediaItemRid: mediaItemRid(name), mediaType, bytes: Uint8Array.of(index),
    })),
    relations: [{
      sourceObjectType: 'Parent', targetObjectType: 'Child', sourceRelationApiName: 'children', targetRelationApiName: 'parents',
      apiName: 'family', links: [{ source: 'p', target: 'old' }, { source: 'p', target: 'other' }],
    }],
    branches: { lab: { modifies: [{ objectType: 'Child', primaryKey: 'old', properties: { label: 'branch-secret' } }] } },
  });
  const fixture = await privateCarFixture(rid, snapshot);
  const rows = [
    { objectType: 'Parent', primaryKey: 'p', properties: ['label'] },
    { objectType: 'Child', primaryKey: 'old', properties: [] },
    { objectType: 'Child', primaryKey: 'second', properties: ['label', 'media'] },
  ];
  const access = (grants = rows) => JSON.stringify({
    [snapshot.basisCid]: [carReader, { ...restrictedReader, view: { rows: grants } }],
  });
  return {
    ...fixture, access, rows,
    configuration: { ...fixture.configuration, FOUNDRY_PRIVATE_SNAPSHOTS: access(), FOUNDRY_TEMPORARY_OBJECT_SET_KEY: fixture.key },
  };
}

export async function assertPrivateAccessView(fetcher: typeof fetch, rid: string, restricted: string, unrestricted: string) {
  const objectClient = createClient(origin, rid, async () => restricted, undefined, fetcher);
  const fullClient = createClient(origin, rid, async () => unrestricted, undefined, fetcher);
  assert.equal((await fullClient(child).fetchOne('old')).label, 'hidden-property');
  assert.equal((await fullClient(child).fetchOne('other')).label, 'hidden-row');
  assert.equal((await objectClient(child).fetchOne('old')).label ?? null, null);
  assert.equal((await objectClient(child).fetchOne('second')).label, 'visible-property');
  await assert.rejects(objectClient(child).fetchOne('other'), /Expected a single result but got 0/);
  const hidden = await fetcher(origin + '/api/v2/ontologies/' + rid + '/objects/Child/other', {
    headers: { authorization: 'Bearer ' + restricted },
  });
  assert.equal(hidden.status, 404);
  await hidden.body?.cancel();
  const item = (name: string, bearer: string, representation = '/content') => fetcher(origin + '/api/v2/mediasets/' + mediaSetRid
    + '/items/' + mediaItemRid(name) + representation, { headers: { authorization: 'Bearer ' + bearer } });
  const hiddenInfo = await item('hidden', restricted, '');
  assert.equal(hiddenInfo.status, 404);
  await hiddenInfo.body?.cancel();
  const visibleInfo = await item('visible', restricted, '');
  assert.equal(visibleInfo.status, 200);
  assert.equal((await visibleInfo.json()).mimeType, mediaType);
  const hiddenMedia = await item('hidden', restricted);
  assert.equal(hiddenMedia.status, 404);
  await hiddenMedia.body?.cancel();
  for (const [name, bearer, byte] of [['hidden', unrestricted, 0], ['visible', restricted, 1]] as const) {
    const visibleMedia = await item(name, bearer);
    assert.equal(visibleMedia.status, 200);
    assert.deepEqual(new Uint8Array(await visibleMedia.arrayBuffer()), Uint8Array.of(byte));
  }
  assert.deepEqual((await objectClient(child).where({ label: 'hidden-property' }).fetchPage()).data, []);
  const privateTerm = { label: { $containsAllTerms: { term: 'hiddden properti', fuzzySearch: true } } };
  assert.deepEqual((await fullClient(child).where(privateTerm).fetchPage()).data.map(row => row.$primaryKey), ['old']);
  assert.deepEqual((await objectClient(child).where(privateTerm).fetchPage()).data, []);
  const largeScore = { scores: { $contains: { $gte: 10 } } };
  const withoutMask = await fullClient(child).where(largeScore).fetchPage({ $orderBy: { id: 'asc' } });
  assert.deepEqual(withoutMask.data.map(row => row.$primaryKey), ['old', 'other']);
  assert.deepEqual((await objectClient(child).where(largeScore).fetchPage()).data, []);
  const allowed = await objectClient(child).where({ label: { $in: [] } }).fetchPage({ $orderBy: { id: 'asc' } });
  assert.deepEqual(allowed.data.map(row => [row.$primaryKey, row.label ?? null]),
    [['old', null], ['second', 'visible-property']]);
  assert.equal((await objectClient(child).aggregate({ $select: { $count: 'unordered' } })).$count, 2);
  assert.deepEqual((await objectClient(parent).where({ id: 'p' }).pivotTo('children').fetchPage()).data
    .map(row => row.$primaryKey), ['old']);

  const platform = createPlatformClient(origin, async () => restricted, undefined, fetcher);
  const sql = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: rid, query: 'SELECT id, label, visibleLabel FROM Child ORDER BY id',
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await sql.arrayBuffer())).rows, [
    { id: 'old', label: null, visibleLabel: 'redacted' }, { id: 'second', label: 'visible-property', visibleLabel: 'visible-property' },
  ]);
  const links = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: rid, query: 'SELECT Parent_children FROM family ORDER BY Parent_children',
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await links.arrayBuffer())).rows, [{ Parent_children: 'old' }]);
  const query = await SqlQueries.execute(platform, { query: "SELECT id, label FROM Child WHERE label = 'visible-property'" });
  assert.equal(query.type, 'succeeded');
  const result = await SqlQueries.getResults(platform, query.queryId);
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await result.arrayBuffer())).rows, [{ id: 'second', label: 'visible-property' }]);
  const visibleQuads = await SqlQueries.execute(platform, {
    query: "SELECT object FROM ontology_quads WHERE object = 'visible-property'",
  });
  assert.equal(visibleQuads.type, 'succeeded');
  const visibleTerms = await SqlQueries.getResults(platform, visibleQuads.queryId);
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await visibleTerms.arrayBuffer())).rows, [{ object: 'visible-property' }]);
  const quads = await SqlQueries.execute(platform, {
    query: "SELECT COUNT(*) AS n FROM ontology_quads WHERE object IN ('hidden-property', 'hidden-row')",
  });
  assert.equal(quads.type, 'succeeded');
  const quadCount = await SqlQueries.getResults(platform, quads.queryId);
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await quadCount.arrayBuffer())).rows, [{ n: 0 }]);
  await assert.rejects(SqlQueries.executeOntology(platform, {
    ontologyIdentifier: rid, query: 'SELECT * FROM Child', branch: 'lab',
  }, { preview: true }), { statusCode: 403, errorName: 'RestrictedOntologySnapshot' });
  return query.queryId;
}
