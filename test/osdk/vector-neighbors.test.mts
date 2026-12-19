import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createClient, createPlatformClient } from '@osdk/client';
import { OntologyObjectSets } from '@osdk/foundry.ontologies';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';

test('official SDK ranks and pages Maker vector properties using the configured metrics', async t => {
  const metric = (value: string) => ({ type: { type: 'vector', vector: { dimension: 2, supportsSearchWith: [{ value }] } } });
  const model = fromMakerIr({
    objectTypes: {
      Place: { objectType: {
        primaryKeys: ['id'],
        propertyTypes: {
          id: { type: { type: 'string' } }, group: { type: { type: 'string' } },
          cosine: metric('COSINE_SIMILARITY'), dot: metric('DOT_PRODUCT'), distance: metric('EUCLIDEAN_DISTANCE'),
        },
      } },
    },
  }, { id: 'vector-probe', displayName: 'Vector Probe', description: '' });
  assert.deepEqual(model.objectTypes.Place.properties.dot.dataType, {
    type: 'vector', dimension: 2, supportsSearchWith: [{ value: 'DOT_PRODUCT' }],
  });
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  const place = (id: string, group: string, vector: number[]) => ({ id, group, cosine: vector, dot: vector, distance: vector });
  store.replaceAll({ Place: [
    place('a', 'near', [1, 0]), place('b', 'near', [1, 0.25]), place('c', 'near', [8, 4]),
    place('d', 'far', [-1, 0]), place('z', 'far', [0, 0]), { id: 'missing', group: 'near' },
  ] });
  assert.throws(() => store.commit([{ type: 'addObject', objectType: 'Place', row: {
    id: 'bad', cosine: [1], group: 'near',
  } }]), { errorName: 'InvalidPropertyValue' });

  const client = createClient(server.url, model.rid, async () => token);
  const platform = createPlatformClient(server.url, async () => token);
  const objects = client({ type: 'object', apiName: 'Place' } as const);
  const ranked = objects.where({ group: 'near' }).nearestNeighbors([1, 0], 2, 'cosine');
  const first = await ranked.fetchPage({ $pageSize: 1, $orderBy: 'relevance', $snapshot: true });
  assert.ok(first.nextPageToken);
  const second = await ranked.fetchPage({ $pageSize: 1, $orderBy: 'relevance', $snapshot: true, $nextPageToken: first.nextPageToken });
  assert.deepEqual([...first.data, ...second.data].map(row => row.$primaryKey), ['a', 'b']);
  assert.equal(first.data[0].$score, 1);
  assert.ok(second.data[0].$score > 0 && second.data[0].$score < first.data[0].$score);
  assert.equal(first.data[0].cosine, undefined);
  const unordered = await ranked.fetchPage({ $select: ['cosine'] });
  assert.deepEqual(unordered.data[0].cosine, [1, 0]);
  assert.equal(unordered.data[0].$score, undefined);

  const dot = await objects.nearestNeighbors([1, 0], 1, 'dot').fetchPage({ $orderBy: 'relevance' });
  assert.deepEqual(dot.data.map(row => [row.$primaryKey, row.$score]), [['c', 9]]);
  const distance = await objects.nearestNeighbors([1, 0], 2, 'distance').fetchPage({ $orderBy: 'relevance' });
  assert.deepEqual(distance.data.map(row => row.$primaryKey), ['a', 'b']);
  const composed = await ranked.union(objects.where({ group: 'far' })).fetchPage({ $orderBy: 'relevance' });
  assert.deepEqual(composed.data.map(row => row.$score), [undefined, undefined, undefined, undefined]);
  const objectSet = { type: 'nearestNeighbors', objectSet: { type: 'base', objectType: 'Place' },
    propertyIdentifier: { type: 'property', apiName: 'cosine' }, query: { type: 'vector', value: [1, 0] },
    numNeighbors: 10, similarityThreshold: 0.98 } as const;
  const raw = await OntologyObjectSets.load(platform, model.rid, {
    objectSet,
    orderBy: { orderType: 'relevance', fields: [] }, select: [], selectV2: [],
  });
  assert.deepEqual(raw.data.map(row => row.__primaryKey), ['a', 'b']);
  const sqlBody = { ontologyIdentifier: model.rid, query: 'SELECT id, cosine FROM candidates ORDER BY id',
    tableProviders: { candidates: objectSet } };
  const arrow = await SqlQueries.executeOntology(platform, sqlBody, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await arrow.arrayBuffer())).rows, [
    { id: 'a', cosine: [1, 0] }, { id: 'b', cosine: [1, 0.25] },
  ]);
  const dry = await SqlQueries.executeOntology(platform, { ...sqlBody, dryRun: true }, { preview: true });
  assert.equal(decodeArrowIpcStream(new Uint8Array(await dry.arrayBuffer())).rowCount, 0);
  await assert.rejects(objects.withProperties({ embedding: base => base.selectProperty('cosine') }).fetchPage(),
    { statusCode: 400, errorName: 'UnsupportedDerivedVectorProperty' });
  await assert.rejects(objects.nearestNeighbors([1], 2, 'cosine').fetchPage(), {
    statusCode: 400, errorName: 'InvalidNearestNeighborsVectorDimension',
  });
  await assert.rejects(objects.nearestNeighbors([1, 0], 501, 'cosine').fetchPage(), {
    statusCode: 400, errorName: 'InvalidNearestNeighborsRequest',
  });
  await assert.rejects(objects.nearestNeighbors('coffee', 2, 'cosine').fetchPage(), {
    statusCode: 503, errorName: 'EmbeddingModelUnavailable',
  });
});
