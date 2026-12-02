import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { generateYataverseSdk } from '../ontology/generate-sdk.mts';
import { buildOntologySnapshot } from '../src/ontology.mjs';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mjs';
import { ENV, NOW, fakeStore } from './worker-fixtures.mjs';
import { createClient, createPlatformClient } from '@osdk/client';
import { OntologiesV2 } from '@osdk/foundry.ontologies';
import { handle } from '../worker/src/index.mjs';

const base = 'https://yataverse.com/api/v2/ontologies';
const rid = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
const { privateKey, publicKey } = await generateKeyPair('ES256');
const env = {
  FOUNDRY_ONTOLOGY_RID: rid,
  FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'test' }] }),
};

async function token({
  scope = 'api:ontologies-read',
  audience = 'https://yataverse.com',
  issuer = 'https://auth.awai.network',
  typ = 'at+jwt',
  expiry = '5m',
  key = privateKey,
} = {}) {
  return new SignJWT({ scope })
    .setProtectedHeader({ alg: 'ES256', kid: 'test', typ })
    .setIssuer(issuer).setAudience(audience).setSubject('test-user')
    .setIssuedAt().setExpirationTime(expiry).sign(key);
}

function get(path = '', bearer, bindings = env) {
  const headers = bearer ? { authorization: `Bearer ${bearer}` } : {};
  return handle(new Request(base + path, { headers }), bindings);
}

test('Foundry v2 lists and resolves the configured ontology by name and RID', async () => {
  const bearer = await token();
  const listed = await get('?pageSize=1', bearer);
  assert.equal(listed.status, 200);
  assert.equal(listed.headers.get('cache-control'), 'no-store');
  const { data } = await listed.json();
  assert.equal(data.length, 1);
  assert.equal(data[0].rid, rid);
  for (const selector of ['yataverse', rid]) {
    const response = await get('/' + selector, bearer);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), data[0]);
  }
  assert.equal((await get('/unknown', bearer)).status, 404);
  assert.equal((await get('?pageToken=unrecognized', bearer)).status, 400);
});

test('Foundry v2 challenges unauthenticated clients and rejects invalid OAuth access tokens', async () => {
  const response = await get();
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('www-authenticate'), 'Bearer');
  const body = await response.json();
  assert.equal(body.errorCode, 'UNAUTHORIZED');
  assert.ok(body.errorInstanceId);
  const { privateKey: untrustedKey } = await generateKeyPair('ES256');
  for (const invalid of [
    { audience: 'https://other.example' }, { issuer: 'https://other.example' },
    { typ: 'JWT' }, { expiry: '0s' }, { key: untrustedKey },
  ]) {
    assert.equal((await get('', await token(invalid))).status, 401);
  }
  assert.equal((await get('', await token({ scope: 'other' }))).status, 403);
  assert.equal((await get('', await token(), {})).status, 503);
});


test('Palantir Platform SDK reads ontology discovery through the Worker', async () => {
  const bearer = await token();
  const requests = [];
  const client = createPlatformClient('https://yataverse.com', async () => bearer, undefined,
    async (input, init) => {
      const request = new Request(input, init);
      requests.push(new URL(request.url).pathname);
      return handle(request, env);
    });
  const listed = await OntologiesV2.list(client);
  assert.equal(listed.data?.length, 1);
  const ontology = await OntologiesV2.get(client, rid);
  assert.equal(ontology.rid, rid);
  assert.deepEqual(ontology, listed.data?.[0]);
  assert.deepEqual(requests, ['/api/v2/ontologies', '/api/v2/ontologies/' + rid]);
});


test('generated OSDK lists and fetches the verified published snapshot', async (t) => {
  const parent = createDefaultOntologySnapshot();
  const snapshot = buildOntologySnapshot({ id: 'published-child', basisCid: parent.basisCid });
  const store = fakeStore();
  for (const [cid, bytes] of [...parent.blocks, ...snapshot.blocks]) store.objects.set('ipld/' + cid, bytes);
  const bindings = {
    ...ENV, ...env, MAX_BLOCK_BYTES: '16777216',
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid, FOUNDRY_PARENT_SNAPSHOT_CID: parent.basisCid,
  };
  const deps = { fetchImpl: store.fetchImpl, now: NOW };
  const bearer = await token();
  const output = join(import.meta.dirname, '..', '.agent-output');
  await mkdir(output, { recursive: true });
  const generated = await mkdtemp(join(output, 'yataverse-osdk-'));
  t.after(() => rm(generated, { recursive: true, force: true }));
  await generateYataverseSdk(generated, rid);
  const bundle = join(generated, 'snapshot.mjs');
  await build({
    entryPoints: [join(generated, 'index.ts')],
    outfile: bundle,
    format: 'esm',
    platform: 'node',
    bundle: true,
  });
  const { OntologySnapshot, countSnapshotQuads } = await import(pathToFileURL(bundle).href);
  const client = createClient('https://yataverse.com', rid, async () => bearer, undefined,
    (input, init) => handle(new Request(input, init), bindings, deps));
  const page = await client(OntologySnapshot).fetchPage({ $pageSize: 1 });
  assert.equal(page.data.length, 1);
  assert.equal(page.data[0].basisCid, snapshot.basisCid);
  assert.equal(page.data[0].factCount, snapshot.stats.facts);
  const child = await client(OntologySnapshot).fetchOne(snapshot.basisCid);
  assert.equal(child.basisCid, snapshot.basisCid);
  const linked = await child.$link.parentSnapshot.fetchOne();
  assert.equal(linked.basisCid, parent.basisCid);
  assert.equal(linked.factCount, parent.stats.facts);

  assert.equal(await client(countSnapshotQuads).executeFunction({ basisCid: child.basisCid }), snapshot.stats.quads);
  const executeCount = (basisCid, configuration = bindings) => handle(new Request(base + '/yataverse/queries/countSnapshotQuads/execute', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
    body: JSON.stringify({ parameters: { basisCid } }),
  }), configuration, deps);
  assert.equal((await executeCount(parent.basisCid)).status, 404);
  assert.equal((await executeCount(child.basisCid, { ...bindings, READ_DENY_CIDS: snapshot.blockCids.quads })).status, 451);

  const linkRequest = () => new Request(base + '/yataverse/objects/OntologySnapshot/' + child.basisCid + '/links/parentSnapshot', {
    headers: { authorization: 'Bearer ' + bearer },
  });
  const link = await handle(linkRequest(), bindings, deps);
  assert.equal(link.status, 200);
  assert.equal((await link.json()).data[0].basisCid, parent.basisCid);
  const hidden = await handle(linkRequest(), { ...bindings, FOUNDRY_PARENT_SNAPSHOT_CID: snapshot.basisCid }, deps);
  assert.deepEqual(await hidden.json(), { data: [], totalCount: '0' });
  const parentDenied = await handle(linkRequest(), { ...bindings, READ_DENY_CIDS: parent.blockCids.facts }, deps);
  assert.equal(parentDenied.status, 451);

  const blocked = await handle(new Request(base + '/yataverse/objects/OntologySnapshot', {
    headers: { authorization: 'Bearer ' + bearer },
  }), { ...bindings, READ_DENY_CIDS: snapshot.blockCids.facts }, deps);
  assert.equal(blocked.status, 451);
});
