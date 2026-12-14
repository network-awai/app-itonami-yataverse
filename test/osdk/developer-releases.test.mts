import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { readDeveloperRelease } from '../../src/osdk/developer-releases.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { app, catalog, checkReleases, website } from '../foundry/developer-releases-fixture.mts';
import { deleteProbe } from './load.mts';

test('developer releases use the authenticated full profile and validated catalog', async t => {
  const token = randomBytes(32).toString('base64url');
  const options = { models: [deleteProbe()], token, seed: false, developerReleases: catalog };
  const server = await startOsdkServer(options);
  t.after(() => server.close());
  const headers = { authorization: 'Bearer ' + token };
  await checkReleases((path, method = 'GET') => fetch(new URL(path, server.url), { method, headers }));
  assert.equal((await fetch(new URL(website, server.url))).status, 401);
  const resident = await startOsdkServer({ ...options, profile: 'resident' });
  t.after(() => resident.close());
  assert.equal((await fetch(new URL(website, resident.url), { headers })).status, 404);
  const [site] = catalog.websites;
  const [set] = catalog.widgetSets;
  for (const developerReleases of [
    { websites: [site, site] }, { websites: [{ ...site, versions: [] }] },
    { widgetSets: [set, set] }, { widgetSets: [{ ...set, releases: [...set.releases, set.releases[0]] }] },
    { widgetSets: [{ ...set, releases: [{ ...set.releases[0], branch: '' }] }] },
  ]) await assert.rejects(startOsdkServer({ ...options, developerReleases }), { errorName: 'DeveloperReleasesUnavailable' });
});

test('developer release grants and cursors are checked against current registrations', async () => {
  const caller = { issuer: 'issuer', subject: 'subject', clientId: 'cli' };
  const readers = [{ ...caller, applicationRids: [app] }];
  const lookup = (raw: string, callerOverride = caller, query = 'pageSize=1') =>
    readDeveloperRelease({ kind: 'versions', rid: app }, new URLSearchParams(query), raw, callerOverride);
  const raw = JSON.stringify({ ...catalog, readers });
  const first = await lookup(raw);
  assert.ok('nextPageToken' in first && first.nextPageToken);
  const next = 'pageToken=' + first.nextPageToken;
  const changed = { websites: [{ ...catalog.websites[0], versions: ['1.2.3', '1.0.0'] }], readers };
  await assert.rejects(lookup(JSON.stringify(changed), caller, next), { errorName: 'InvalidPageToken' });
  assert.throws(() => lookup(raw, { ...caller, issuer: 'other' }), { status: 403 });
  assert.throws(() => lookup(JSON.stringify({ ...catalog, readers: [] }), caller, next), { status: 403 });
  assert.throws(() => lookup('{'), { status: 503 });
});
