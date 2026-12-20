import test from 'node:test';
import assert from 'node:assert/strict';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { PRODUCTION_WEB_ORIGINS } from '../src/osdk/cors.mts';
import { decodeArrowIpcStream } from '../src/ontology-flight-sql.mts';
import { buildOntologySnapshot } from '../src/ontology.mts';
import { rawCid } from '../src/cid.mts';
import { CAR_CONTENT_TYPE } from '../src/car.mts';
import {
  CidLink,
  ExactF64,
  encodeRawBlock,
  encodeUtf8,
  writeSnapshotV2,
} from '../src/snapshot-v2/index.mts';
import { handle as workerHandle } from '../worker/src/index.mts';
import { ENV, NOW, TOKEN, fakeStore } from './worker-fixtures.mts';

test('bare ontology SQL composes verified dataset shards without losing explicit CIDs', async () => {
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const columns = [
    { name: 'mscCode', type: 'string' },
    { name: 'label', type: 'string' },
  ];
  const shard = buildOntologySnapshot({
    id: 'msc-shard',
    objectTypes: [{ id: 'Msc2020Code', name: 'MSC 2020 Code', attributes: { mscCode: 'string', label: 'string' }, key: ['mscCode'] }],
    connectors: [{ id: 'itonami.math.msc2020', name: 'MSC 2020 Codes', objectType: 'Msc2020Code', status: 'implemented' }],
    facts: [{ id: 'msc-code:00A05', connectorId: 'itonami.math.msc2020', mscCode: '00A05', label: 'Mathematics in general' }],
  });
  const root = buildOntologySnapshot({
    id: 'msc-root',
    objectTypes: [],
    connectors: [],
    datasetTables: {
      Msc2020Shard: {
        columns: [{ name: 'shardId', type: 'string' }, { name: 'basisCid', type: 'string' }, { name: 'tableName', type: 'string' }, { name: 'rows', type: 'long' }, { name: 'bytes', type: 'long' }],
        rows: [{ shardId: 'msc-01', basisCid: shard.basisCid, tableName: 'Msc2020Code', rows: 1, bytes: 1 }],
      },
    },
  });
  for (const [cid, bytes] of [...shard.blocks, ...root.blocks]) s.objects.set(`ipld/${cid}`, bytes);
  const env = { ...ENV, MAX_BLOCK_BYTES: '16777216', ONTOLOGY_DEFAULT_BASIS_CID: root.basisCid };

  const bare = await workerHandle(new Request('https://yataverse.com/ontology/sql', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: "SELECT label FROM Msc2020Code WHERE mscCode = '00A05'" }),
  }), env, deps);
  const bareText = await bare.text();
  assert.equal(bare.status, 200, bareText);
  const bareBody = JSON.parse(bareText);
  assert.equal(bareBody.basisCid, root.basisCid);
  assert.deepEqual(bareBody.result.rows, [{ label: 'Mathematics in general' }]);

  const explicit = await workerHandle(new Request('https://yataverse.com/ontology/sql', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cid: root.basisCid, query: "SELECT label FROM Msc2020Code WHERE mscCode = '00A05'" }),
  }), env, deps);
  assert.equal(explicit.status, 200);
  const explicitBody = await explicit.json();
  assert.equal(explicitBody.basisCid, root.basisCid);
  assert.deepEqual(explicitBody.result.rows, [{ label: 'Mathematics in general' }]);
});

const ONTOLOGY_RID = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
const SCHEMA_CID = new CidLink('bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy', ':cid/ontology');
const SOURCE_CID = new CidLink(encodeRawBlock(encodeUtf8('cors-sql-source')).cid, ':cid/source-form');

const { privateKey, publicKey } = await generateKeyPair('ES256');
const PUBLIC_JWKS = JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: 'cors-sql-test' }] });

async function issueReaderToken(scope = 'api:ontologies-read api:sql-queries-execute') {
  return new SignJWT({ scope, client_id: 'cors-sql-reader' })
    .setProtectedHeader({ alg: 'ES256', kid: 'cors-sql-test', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com')
    .setSubject('cors-sql-reader')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
}

const EXPECTED_14_ORIGINS = [
  'https://shinshi.club',
  'https://www.shinshi.club',
  'https://isekai.network',
  'https://x402.nexus',
  'https://awai.network',
  'https://itonami.cloud',
  'https://murakumo.cloud',
  'https://yataverse.com',
  'https://babiniku.net',
  'https://aozora.app',
  'https://ghosthacker.fans',
  'https://www.ghosthacker.fans',
  'https://itonami.app',
  'https://oppai.fans',
] as const;

const DENIED_ORIGINS = [
  'https://evil.example',
  'http://yataverse.com',
  'https://sub.yataverse.com',
  'https://yataverse.com.evil.example',
  'https://yataverse.com:443',
  'null',
  '*',
] as const;

test('PRODUCTION_WEB_ORIGINS matches the exact 14 owned origins and Worker preflights + reads allow them without wildcard', async () => {
  assert.deepEqual([...PRODUCTION_WEB_ORIGINS], [...EXPECTED_14_ORIGINS]);

  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const snap = buildOntologySnapshot({
    id: 'cors-sql-primary',
    objectTypes: [{ id: 'tender', name: 'Tender', attributes: { status: 'string', amount: 'integer' }, key: ['id'] }],
    connectors: [{ id: 'jp.kkj', name: 'KKJ', objectType: 'tender', status: 'implemented' }],
    facts: [{ id: 't-100', connectorId: 'jp.kkj', status: 'open', amount: 420 }],
  });
  for (const [cid, bytes] of snap.blocks) s.objects.set(`ipld/${cid}`, bytes);

  // Also upload a snapshot/v2 CARv2 pack via authenticated PUT so /ontology/v2/sql works.
  const written = writeSnapshotV2({
    oacSchemaCid: SCHEMA_CID,
    entities: [
      {
        eid: 1n,
        entityClass: ':kotoba/Document',
        name: 'alpha.mts',
        domain: 'yataverse',
        relPath: 'src/alpha.mts',
        byteSize: 1024n,
        lineCount: 40n,
        symbolCount: 4n,
        exportCount: 2n,
        commentRatio: ExactF64.fromNumber(0.25),
        isPureForm: true,
        hasExports: true,
        sourceCid: SOURCE_CID,
        txEpoch: 1n,
      },
    ],
    edges: [],
    profile: { includeColumnDag: true, includePagedCsr: false, prollyPageSize: 32, columnPageSize: 32, csrPageSize: 32 },
  });
  const packCid = rawCid(written.carv2.archiveBytes);
  const workerEnv = {
    ...ENV,
    MAX_BLOCK_BYTES: '16777216',
    FOUNDRY_ONTOLOGY_RID: ONTOLOGY_RID,
    FOUNDRY_OAUTH_JWKS: PUBLIC_JWKS,
    FOUNDRY_SNAPSHOT_CID: snap.basisCid,
  };
  const putRes = await workerHandle(
    new Request(`https://yataverse.com/ontology/v2/packs/${packCid}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': CAR_CONTENT_TYPE },
      body: written.carv2.archiveBytes,
    }),
    workerEnv,
    deps,
  );
  assert.equal(putRes.status, 201);

  const bearer = await issueReaderToken();
  const routesToVerify = [
    { path: '/api/v2/sqlQueries/executeOntology?preview=true', method: 'POST', headers: 'accept, authorization, content-type' },
    { path: `/api/v2/ontologies/${ONTOLOGY_RID}/fullMetadata`, method: 'GET', headers: 'authorization, content-type, fetch-user-agent, x-osdk-request-context' },
    { path: '/ontology/sql', method: 'POST', headers: 'content-type' },
    { path: '/ontology/v2/sql', method: 'POST', headers: 'content-type' },
    { path: `/ontology/v2/sql/${packCid}`, method: 'POST', headers: 'content-type' },
  ];

  // Verify preflights across all 14 origins + loopback + Tauri origins.
  for (const origin of [...EXPECTED_14_ORIGINS, 'http://localhost:5173', 'http://127.0.0.1:4173', 'tauri://localhost', 'http://tauri.localhost']) {
    for (const route of routesToVerify) {
      const preflight = await workerHandle(
        new Request(`https://yataverse.com${route.path}`, {
          method: 'OPTIONS',
          headers: {
            origin,
            'access-control-request-method': route.method,
            'access-control-request-headers': route.headers,
          },
        }),
        workerEnv,
        deps,
      );
      assert.equal(preflight.status, 204, `OPTIONS failed for ${origin} ${route.path}`);
      assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
      assert.equal(preflight.headers.get('access-control-allow-credentials'), null);
      assert.match(String(preflight.headers.get('vary')), /\bOrigin\b/);
    }
  }

  // Verify actual CORS responses for representative production origins.
  const execOrigin = 'https://shinshi.club';
  const execRes = await workerHandle(
    new Request('https://yataverse.com/api/v2/sqlQueries/executeOntology?preview=true', {
      method: 'POST',
      headers: {
        origin: execOrigin,
        authorization: `Bearer ${bearer}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        query: 'SELECT id, amount FROM tender',
        ontologyIdentifier: ONTOLOGY_RID,
      }),
    }),
    workerEnv,
    deps,
  );
  assert.equal(execRes.status, 200);
  assert.equal(execRes.headers.get('access-control-allow-origin'), execOrigin);
  const decodedArrow = decodeArrowIpcStream(new Uint8Array(await execRes.arrayBuffer()));
  assert.deepEqual(decodedArrow.rows, [{ id: 't-100', amount: 420 }]);

  // Unauthenticated /api/v2/sqlQueries/executeOntology fails closed with 401.
  const unauthExec = await workerHandle(
    new Request('https://yataverse.com/api/v2/sqlQueries/executeOntology?preview=true', {
      method: 'POST',
      headers: { origin: execOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'SELECT id FROM tender', ontologyIdentifier: ONTOLOGY_RID }),
    }),
    workerEnv,
    deps,
  );
  assert.equal(unauthExec.status, 401);

  const metaOrigin = 'https://itonami.cloud';
  const metaRes = await workerHandle(
    new Request(`https://yataverse.com/api/v2/ontologies/${ONTOLOGY_RID}/fullMetadata`, {
      headers: { origin: metaOrigin, authorization: `Bearer ${bearer}` },
    }),
    workerEnv,
    deps,
  );
  assert.equal(metaRes.status, 200);
  assert.equal(metaRes.headers.get('access-control-allow-origin'), metaOrigin);

  const sqlV1Origin = 'https://awai.network';
  const sqlV1Res = await workerHandle(
    new Request('https://yataverse.com/ontology/sql', {
      method: 'POST',
      headers: { origin: sqlV1Origin, 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'SELECT COUNT(*) AS cnt FROM tender' }),
    }),
    workerEnv,
    deps,
  );
  assert.equal(sqlV1Res.status, 200);
  assert.equal(sqlV1Res.headers.get('access-control-allow-origin'), sqlV1Origin);
  assert.deepEqual((await sqlV1Res.json()).result.rows, [{ cnt: 2 }]);

  const sqlV2Origin = 'https://murakumo.cloud';
  const sqlV2Res = await workerHandle(
    new Request('https://yataverse.com/ontology/v2/sql', {
      method: 'POST',
      headers: { origin: sqlV2Origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        packCids: [packCid],
        sql: 'SELECT eid, name FROM entities',
      }),
    }),
    workerEnv,
    deps,
  );
  assert.equal(sqlV2Res.status, 200);
  assert.equal(sqlV2Res.headers.get('access-control-allow-origin'), sqlV2Origin);
  assert.equal((await sqlV2Res.json()).rows[0].name, 'alpha.mts');

  // Verify negative/unlisted/"null"/* origins fail closed on all 4 routes (403, no ACAO).
  for (const badOrigin of DENIED_ORIGINS) {
    for (const route of routesToVerify) {
      const opt = await workerHandle(
        new Request(`https://yataverse.com${route.path}`, {
          method: 'OPTIONS',
          headers: { origin: badOrigin, 'access-control-request-method': route.method },
        }),
        workerEnv,
        deps,
      );
      assert.equal(opt.status, 403, `Expected 403 OPTIONS for ${badOrigin} ${route.path}`);
      assert.equal(opt.headers.get('access-control-allow-origin'), null);

      const req = await workerHandle(
        new Request(`https://yataverse.com${route.path}`, {
          method: route.method,
          headers: {
            origin: badOrigin,
            authorization: `Bearer ${bearer}`,
            'content-type': 'application/json',
          },
          ...(route.method === 'POST' ? { body: '{}' } : {}),
        }),
        workerEnv,
        deps,
      );
      assert.equal(req.status, 403, `Expected 403 ${route.method} for ${badOrigin} ${route.path}`);
      assert.equal(req.headers.get('access-control-allow-origin'), null);
    }
  }

  // Verify authenticated writes stay fail-closed for browser origins.
  const browserAction = await workerHandle(
    new Request(`https://yataverse.com/api/v2/ontologies/${ONTOLOGY_RID}/actions/importCar/apply`, {
      method: 'POST',
      headers: {
        origin: 'https://yataverse.com',
        authorization: `Bearer ${bearer}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ parameters: { carBase64: '' } }),
    }),
    workerEnv,
    deps,
  );
  assert.equal(browserAction.status, 403);
  assert.equal((await browserAction.json()).errorName, 'BrowserActionNotAllowed');

  const unauthPutPack = await workerHandle(
    new Request(`https://yataverse.com/ontology/v2/packs/${packCid}`, {
      method: 'PUT',
      headers: { 'content-type': CAR_CONTENT_TYPE },
      body: written.carv2.archiveBytes,
    }),
    workerEnv,
    deps,
  );
  assert.equal(unauthPutPack.status, 401);
});

test('Worker serves /ontology/workbench HTML/JS/CSS with strict CSP and preserves existing routes', async () => {
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const wbHtml = await workerHandle(new Request('https://yataverse.com/ontology/workbench'), ENV, deps);
  assert.equal(wbHtml.status, 200);
  assert.match(String(wbHtml.headers.get('content-type')), /text\/html/);
  assert.match(String(wbHtml.headers.get('content-security-policy')), /script-src 'self'/);
  assert.doesNotMatch(String(wbHtml.headers.get('content-security-policy')), /script-src[^;]*unsafe-inline/);
  const html = await wbHtml.text();
  assert.match(html, /\/ontology\/workbench\/app\.js/);
  assert.match(html, /\/ontology\/workbench\/app\.css/);

  const wbJs = await workerHandle(new Request('https://yataverse.com/ontology/workbench/app.js'), ENV, deps);
  assert.equal(wbJs.status, 200);
  assert.match(String(wbJs.headers.get('content-type')), /javascript/);

  const wbCss = await workerHandle(new Request('https://yataverse.com/ontology/workbench/app.css'), ENV, deps);
  assert.equal(wbCss.status, 200);
  assert.match(String(wbCss.headers.get('content-type')), /text\/css/);

  // Malformed READ_DENY_CIDS fails closed (503) even on workbench.
  const deniedWb = await workerHandle(
    new Request('https://yataverse.com/ontology/workbench'),
    { ...ENV, READ_DENY_CIDS: 'bad-cid' },
    deps,
  );
  assert.equal(deniedWb.status, 503);

  // Existing /health and / routes stay intact.
  assert.equal((await workerHandle(new Request('https://yataverse.com/health'), ENV, deps)).status, 200);
  const home = await workerHandle(new Request('https://yataverse.com/'), ENV, deps);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /\/ontology\/workbench/);
});
