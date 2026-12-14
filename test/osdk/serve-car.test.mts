import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test, type TestContext } from 'node:test';
import { createClient, createPlatformClient } from '@osdk/client';
import { checkGeotemporal, observations } from '../foundry/geotemporal.mts';
import { buildOntologySnapshot, DEFAULT_LIMITS } from '../../src/ontology.mts';
import { branchClientArgs } from '../../src/osdk/branch-transport.mts';
import { generateToken } from '../../src/osdk/token.mts';

const time = '2026-10-01T00:00:00.123456789Z';
const position = { time, value: { type: 'Point', coordinates: [139.7, 35.6, 9] } };
const objectType = 'Instrument';
const primaryKey = 'station/42';
const integrationRid = 'ri.geotime.main.integration.stations';
const id = 'SensorLab';
const branch = 'ri.branch..branch.lab';
const point = { time, value: 42 };

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'osdk-car-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'observations.car');
  const snapshot = buildOntologySnapshot({
    id, objectTypes: [{ id: objectType, key: ['id'], attributes: {
      id: 'string', temperature: 'numericTimeseries', status: 'stringTimeseries', sample: 'sensorTimeseries',
      track: 'geotimeSeriesReference', history: 'geotimeSeriesReference',
    } }, { id: 'Zone', key: ['id'], attributes: { id: 'integer' } }],
    connectors: [{ id: 'stations', objectType }, { id: 'zones', objectType: 'Zone' }],
    relations: [{ sourceObjectType: 'Zone', targetObjectType: objectType,
      sourceRelationApiName: 'stations', targetRelationApiName: 'zones', links: [{ source: 1, target: primaryKey }] }],
    facts: [{ connectorId: 'stations', id: primaryKey, temperature: 'reading', status: 'label', sample: 'mixed',
      history: { geotimeSeriesId: 'history', geotimeSeriesIntegrationRid: integrationRid },
      track: { geotimeSeriesId: 'coords', geotimeSeriesIntegrationRid: integrationRid } }, { connectorId: 'zones', id: 1 }],
    branches: { lab: { rid: branch, modifies: [{ objectType, primaryKey, properties: {
      temperature: 'other', status: 'otherLabel', sample: 'otherMixed',
      track: { geotimeSeriesId: 'empty', geotimeSeriesIntegrationRid: integrationRid },
    } }] } },
    timeSeries: [
      { id: 'reading', kind: 'numeric', points: [point] },
      { id: 'other', kind: 'numeric', points: [{ time, value: 77 }] },
      { id: 'label', kind: 'string', points: [{ time, value: 'active' }] },
      { id: 'otherLabel', kind: 'string', points: [{ time, value: 'offline' }] },
      { id: 'otherMixed', kind: 'sensor', points: [{ time, value: 'missing' }] },
      { id: 'mixed', kind: 'sensor', points: [point] },
      { id: 'empty', kind: 'geo', integrationRid, points: [] },
      { id: 'coords', kind: 'geo', integrationRid, points: [position] },
      { id: 'history', kind: 'geo', integrationRid, points: observations },
    ],
  });
  assert.ok('carBytes' in snapshot && snapshot.carBytes instanceof Uint8Array);
  writeFileSync(path, snapshot.carBytes);
  return { dir, path, carBytes: snapshot.carBytes, args: ['--profile', 'full', '--token-stdin', '--port', '0',
    '--snapshot-car', path, '--snapshot-id', id, '--snapshot-basis-cid', snapshot.basisCid] };
}

async function withCli(args: string[], read?: (url: string, rid: string, token: string) => Promise<void>,
  extensions?: string) {
  const token = generateToken();
  const child = spawn(process.execPath, ['scripts/osdk/serve.mts', ...args], {
    env: { ...process.env, FOUNDRY_VALUE_TYPES: 'unrelated', YATAVERSE_SQL_EXTENSIONS: extensions }, timeout: 15000,
  });
  const closed = once(child, 'close');
  let errors = '';
  child.stderr.on('data', chunk => errors += chunk);
  child.stdin.on('error', () => {});
  child.stdin.end(token + '\n');
  const lines = createInterface({ input: child.stdout });
  let started = false;
  try {
    for await (const line of lines) {
      assert.ok(!line.includes(token));
      const event = JSON.parse(line);
      if (event.event !== 'listening') continue;
      started = true;
      assert.ok(read, 'invalid input reached the listener');
      assert.deepEqual(event.ontologies, ['ri.ontology.yataverse.ontology.' + id]);
      assert.equal(event.seed, 'snapshot');
      await read(event.url, event.ontologies[0], token);
      child.kill('SIGTERM');
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await closed;
  }
  assert.ok(!errors.includes(token) && !errors.includes(primaryKey));
  if (read) {
    assert.ok(started, errors);
    assert.equal(child.exitCode, 0, errors);
  } else {
    assert.equal(child.exitCode, 1, errors);
  }
  return errors;
}

test('isolated loopback CLI serves verified CAR series and branch values to the official OSDK', { timeout: 25000 }, async t => {
  const { args } = fixture(t);
  await withCli(args, async (url, rid, token) => {
    const load = (selected?: string) => {
      const client = createClient(url, rid, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: selected });
      return client({ type: 'object', apiName: objectType } as any).fetchOne(primaryKey) as Promise<any>;
    };
    const client = createClient(url, rid, async () => token);
    const items: any = client({ type: 'object', apiName: objectType } as any);
    const zones: any = client({ type: 'object', apiName: 'Zone' } as any);
    assert.equal((await items.pivotTo('zones').fetchPage()).data[0].$primaryKey, 1);
    assert.equal((await zones.pivotTo('stations').fetchPage()).data[0].$primaryKey, primaryKey);
    const row = await load();
    await checkGeotemporal(createPlatformClient(url, async () => token), rid);
    assert.deepEqual(await row.history.getLatestValue(), { time: observations[3].time, value: observations[3].value });
    assert.deepEqual(await row.track.getLatestValue(), position);
    assert.deepEqual(await row.track.getAllValues(), [position]);
    assert.deepEqual(await row.temperature.getFirstPoint(), point);
    assert.deepEqual(await row.temperature.getLastPoint(), point);
    assert.deepEqual(await row.temperature.getAllPoints(), [point]);
    assert.deepEqual(await row.status.getAllPoints(), [{ time, value: 'active' }]);
    assert.deepEqual(await row.sample.getAllPoints(), [point]);
    assert.deepEqual(await (await load(branch)).track.getAllValues(), []);
    assert.deepEqual(await row.temperature.getAllPoints(), [point]);
    const endpoint = new URL(url).origin + '/api/v2/ontologies/' + rid + '/objects/Instrument/station%2F42/timeseries/temperature/lastPoint';
    const authorized = { headers: { Authorization: 'Bearer ' + token } };
    assert.deepEqual(await (await fetch(endpoint + '?branch=lab', authorized)).json(), { time, value: 77 });
    assert.equal((await fetch(endpoint)).status, 401);
    assert.equal((await fetch(endpoint.replace(rid, 'another'), { headers: { Authorization: 'Bearer ' + token } })).status, 404);
  });
});

test('pinned branch works even when the SDK omits branch on firstPoint, lastPoint and streamPoints', async t => {
  const { args } = fixture(t);
  await withCli([...args, '--snapshot-branch', branch], async (url, rid, token) => {
    for (const selected of [undefined, 'lab', branch]) {
      const client = createClient(url, rid, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: selected });
      const station: any = await client({ type: 'object', apiName: objectType } as any).fetchOne(primaryKey);
      const expected = { time, value: 77 };
      assert.deepEqual(await station.temperature.getAllPoints(), [expected]);
      assert.deepEqual(await station.temperature.getFirstPoint(), expected);
      assert.deepEqual(await station.temperature.getLastPoint(), expected);
      assert.deepEqual(await station.track.getAllValues(), []);
    }
    const unknown = new URL(url).origin + '/api/v2/ontologies/' + rid + '/objects/Instrument/station%2F42/timeseries/temperature/lastPoint?branch=unknown';
    assert.equal((await fetch(unknown, { headers: { Authorization: 'Bearer ' + token } })).status, 404);
  });
});

test('CLI refuses unpinned, mismatched, corrupt or mixed CAR inputs before listening', { timeout: 35000 }, async t => {
  const { args, dir, carBytes, path } = fixture(t);
  assert.match(await withCli([...args, '--snapshot-branch', 'wrong']), /unknown snapshot branch/);
  assert.match(await withCli(args.slice(0, -2)), /snapshot-basis-cid/);
  assert.match(await withCli(args.map(s => s === 'full' ? 'resident' : s)), /--profile full/);
  assert.match(await withCli([...args, '--data-dir', dir]), /--data-dir/);
  assert.match(await withCli([...args, '--seed-synthetic']), /--seed-synthetic/);
  assert.match(await withCli(args.map(s => s === id ? 'Other' : s)), /snapshot ID mismatch/);
  assert.match(await withCli([...args.slice(0, -1), 'wrong']), /CAR verification failed/);
  const symlink = join(dir, 'indirect.car');
  symlinkSync(path, symlink);
  assert.match(await withCli(args.map(s => s === path ? symlink : s)), /CAR verification failed/);
  truncateSync(path, DEFAULT_LIMITS.maxBytes + 1);
  assert.match(await withCli(args), /CAR verification failed/);
  const bytes = Uint8Array.from(carBytes);
  bytes[bytes.length - 1] ^= 1;
  writeFileSync(path, bytes);
  assert.match(await withCli(args), /CAR verification failed/);
});

test('one CLI isolates concurrent SDK numeric, category, sensor and position requests by branch', { timeout: 25000 }, async t => {
  const { args } = fixture(t);
  await withCli(args, async (url, rid, token) => {
    async function check(selected: string | null) {
      const client = createClient(...branchClientArgs(url, rid, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: selected }));
      const row: any = await client({ type: 'object', apiName: objectType } as any).fetchOne(primaryKey);
      const result = await Promise.all([
        row.temperature.getFirstPoint(), row.temperature.getLastPoint(), row.temperature.getAllPoints(),
        row.status.getAllPoints(), row.sample.getAllPoints(), row.track.getAllValues(),
      ]);
      const expected = selected ? { time, value: 77 } : point;
      assert.deepEqual(result, [expected, expected, [expected],
        [{ time, value: selected ? 'offline' : 'active' }], selected ? [{ time, value: 'missing' }] : [point],
        selected ? [] : [position]]);
    }
    await Promise.all([check(null), check('lab'), check(branch), check(null)]);
    await assert.rejects(check('unknown'), { statusCode: 404 });
    await check(null);
  });
});

test('executeOntology extensions require an explicit server setting', async t => {
  const { args } = fixture(t);
  for (const setting of [undefined, 'false', 'true']) {
    await withCli(args, async (url, rid, token) => {
      for (const dryRun of [false, true]) {
        const response = await fetch(new URL('/api/v2/sqlQueries/executeOntology?preview=true', url), {
          method: 'POST',
          headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
          body: JSON.stringify({
            ontologyIdentifier: rid, query: 'SELECT POW(2, 3) AS n', dryRun,
            ontologySqlExtensions: true, allowExtensions: true, ontologyFunctions: false,
          }),
        });
        if (setting === 'true') {
          assert.equal(response.status, 200);
          await response.arrayBuffer();
        } else {
          assert.equal(response.status, 500);
          assert.equal((await response.json()).errorName, 'OntologyQueryFailed');
        }
      }
    }, setting);
  }
});
