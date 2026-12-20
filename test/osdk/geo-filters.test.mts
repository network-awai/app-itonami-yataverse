import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createClient, createPlatformClient } from '@osdk/client';
import { OntologyObjectSets } from '@osdk/foundry.ontologies';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';

test('official OSDK filters WGS 84 points and shapes with distance, bbox, polygons and edges', async t => {
  const model = fromMakerIr({
    objectTypes: { Location: { objectType: {
      primaryKeys: ['id'],
      propertyTypes: { id: { type: { type: 'string' } }, point: { type: { type: 'geohash' } }, shape: { type: { type: 'geoshape' } } },
    } } },
  }, { id: 'geo-probe', displayName: 'Geo probe', description: '' });
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  const marker = (coordinates: number[]) => ({ type: 'Point', coordinates });
  const polygon = [[[-3, -3], [3, -3], [3, 3], [-3, 3], [-3, -3]],
    [[-1, -1], [-1, 1], [1, 1], [1, -1], [-1, -1]]];
  const shape = { type: 'Polygon', coordinates: polygon };
  store.replaceAll({ Location: [
    { id: 'east', point: marker([179.95, 0]) }, { id: 'west', point: marker([-179.95, 0]) },
    { id: 'middle', point: marker([0, 0]) }, { id: 'inside', point: '2,2' },
    { id: 'edge', point: marker([3, 0]) }, { id: 'hash', point: 'u4pruydqqvj' },
    { id: 'line', shape: JSON.stringify({ type: 'LineString', coordinates: [[-4, 2], [4, 2]] }) },
    { id: 'area', shape }, { id: 'absent' },
  ] });
  assert.throws(() => store.commit([{ type: 'addObject', objectType: 'Location', row: {
    id: 'bad-point', point: marker([181, 0]),
  } }]), { errorName: 'InvalidPropertyValue' });
  assert.throws(() => store.commit([{ type: 'addObject', objectType: 'Location', row: {
    id: 'bad-shape', shape: { type: 'Polygon', coordinates: [[[0, 0], [2, 2], [0, 2], [2, 0], [0, 0]]] },
  } }]), { errorName: 'InvalidPropertyValue' });
  const client = createClient(server.url, model.rid, async () => token);
  const locations = client({ type: 'object', apiName: 'Location' } as const);
  const ids = (page: { data: { $primaryKey: string }[] }) => page.data.map(row => row.$primaryKey);
  assert.deepEqual(ids(await locations.where({ point: { $within: { $distance: [12, 'km'], $of: [179.95, 0] } } }).fetchPage()), ['east', 'west']);
  const dateLine = locations.where({ point: { $within: [170, -10, -170, 10] } });
  const first = await dateLine.fetchPage({ $pageSize: 1, $snapshot: true });
  assert.ok(first.nextPageToken);
  const second = await dateLine.fetchPage({ $pageSize: 1, $nextPageToken: first.nextPageToken, $snapshot: true });
  assert.deepEqual([...ids(first), ...ids(second)], ['east', 'west']);
  assert.deepEqual(ids(await locations.where({ point: { $within: { $polygon: polygon } } }).fetchPage()), ['edge', 'inside']);
  assert.deepEqual(ids(await locations.where({ shape: { $intersects: { $bbox: [-0.5, -0.5, 0.5, 0.5] } } }).fetchPage()), []);
  assert.deepEqual(ids(await locations.where({ shape: { $intersects: { $bbox: [-0.5, 1.5, 0.5, 2.5] } } }).fetchPage()), ['area', 'line']);
  assert.deepEqual(ids(await locations.where({ shape: { $within: shape } }).fetchPage()), ['area']);
  assert.deepEqual((await locations.fetchOne('inside')).point, marker([2, 2]));
  const hash = (await locations.fetchOne('hash')).point;
  assert.ok(Math.abs(hash.coordinates[0] - 10.40744) < 0.0001 && Math.abs(hash.coordinates[1] - 57.64911) < 0.0001);

  const platform = createPlatformClient(server.url, async () => token);
  const raw = (where) => OntologyObjectSets.load(platform, model.rid, {
    objectSet: { type: 'filter', objectSet: { type: 'base', objectType: 'Location' }, where },
    select: [], selectV2: [],
  });
  const geoShapeV2 = { type: 'geoShapeV2', propertyIdentifier: { type: 'property', apiName: 'shape' },
    geometry: { type: 'geoJson', geoJson: JSON.stringify(marker([2, 2])) }, spatialFilterMode: 'CONTAINS' } as const;
  assert.deepEqual((await raw(geoShapeV2)).data.map(row => row.__primaryKey), ['area', 'line']);
  const disjoint = { type: 'doesNotIntersectPolygon', field: 'shape',
    value: { type: 'Polygon', coordinates: [[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5]]] } };
  assert.deepEqual((await raw(disjoint)).data.map(row => row.__primaryKey), ['area', 'line']);
  const provider = {
    ontologyIdentifier: model.rid, query: 'SELECT id FROM selected ORDER BY id',
    tableProviders: { selected: {
      type: 'filter', objectSet: { type: 'base', objectType: 'Location' }, where: geoShapeV2,
    } },
  } as const;
  const sql = await SqlQueries.executeOntology(platform, provider, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await sql.arrayBuffer())).rows, [{ id: 'area' }, { id: 'line' }]);
  await assert.rejects(raw({ ...disjoint, field: 'id' }), { statusCode: 400, errorName: 'InvalidGeospatialProperty' });
  await assert.rejects(locations.where({ id: 'missing' }).where({ point: { $within: { $bbox: [-181, 0, 1, 1] } } }).fetchPage(),
    { statusCode: 400, errorName: 'InvalidGeoFilter' });
});
