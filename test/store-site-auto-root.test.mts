import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  APP_STORE_SYNC_SCHEMA,
  STORE_SITE_AUTO_ROOT_DECISION_ID,
  STORE_SITE_AUTO_ROOT_SCOPE,
  storeSiteAutoRootDesignDecision,
  validateAppStoreSyncSnapshot,
  validateStoreSiteRoot,
  type AppStoreSyncSiteRoot,
} from '../ontology/app-store-sync/app-store-sync.mts';
import { SEEDED_APP_STORE_SYNC_SNAPSHOT } from '../ontology/app-store-sync/latest-snapshot.generated.mts';
import { recomputeDesignDecisionFor } from '../ontology/position-map/position-map.mts';
import { rawCid } from '../src/cid.mts';
import { packFiles } from '../src/unixfs.mts';
import {
  HOST,
  READ_ORIGIN,
  clearStoreSiteRootCache,
  handle,
  type Env,
} from '../worker/store-site/index.mts';
import {
  buildAndUploadStoreSiteFromAwaiOs,
  buildStoreSiteCorrespondencePayload,
  extractCandidateCidFromReceipt,
  resolveVerifiedStoreSiteRoot,
  verifyStoreSiteRootOnYataverse,
  writeVerifiedStoreSiteReceipt,
} from '../scripts/store-site-auto-update.mts';

const R118_ROOT_CID = 'bafybeia5x5bu4jqgsrm2h3zqxleyfran7rtnmgouybu2xds6tsitpcv3au';
const SYNC_URL = 'https://yataverse.com/api/v1/app-store-sync?source=b2&face=bot-profiles&relationType=exact-match';
const SHA_REV_118 = 'f928c44dd4176638696ccda05706fcd18e8714fd';
const SHA_REV_119 = '0123456789abcdef0123456789abcdef01234567';

function sha256Hex(bytes: string | Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function buildSitePack(opts: {
  pointerSequence: number;
  catalogRevision: number;
  sourceRevision?: string;
  schema?: string;
  apps?: Array<{ id: string; versionCode: number; sha256: string; url: string }>;
  includeIndex?: boolean;
  includeManifest?: boolean;
  html?: string;
}) {
  const manifestObj = {
    schema: opts.schema ?? 'awai.store-site.v1',
    pointerSequence: opts.pointerSequence,
    catalogRevision: opts.catalogRevision,
    sourceRevision: opts.sourceRevision ?? SHA_REV_119,
    signer: '2507930b6c21b3c1cd0655527227dba75772096eff85e887bfcce2fb25b49b29',
    development: true,
    apps: opts.apps ?? [
      {
        id: 'network.itonami.shirohan',
        versionCode: 2,
        sha256: 'aa'.repeat(32),
        url: 'https://raw.githubusercontent.com/network-awai/awai-os/0123/shirohan.apk',
      },
    ],
  };
  const manifestText = `${JSON.stringify(manifestObj, null, 2)}\n`;
  const files: Record<string, string> = {};
  if (opts.includeIndex !== false) files['index.html'] = opts.html ?? `<h1>r${opts.catalogRevision}</h1>`;
  if (opts.includeManifest !== false) files['site-manifest.json'] = manifestText;
  const packed = packFiles(files, { chunkBytes: 262144 });
  return {
    ...packed,
    manifestObj,
    manifestText,
    manifestSha256: sha256Hex(manifestText),
  };
}

function makeSiteRoot(
  pack: ReturnType<typeof buildSitePack>,
  overrides: Partial<AppStoreSyncSiteRoot> = {},
): AppStoreSyncSiteRoot {
  return {
    cid: pack.root,
    pointerSequence: pack.manifestObj.pointerSequence,
    catalogRevision: pack.manifestObj.catalogRevision,
    sourceRevision: pack.manifestObj.sourceRevision,
    manifestSha256: pack.manifestSha256,
    appCount: pack.manifestObj.apps.length,
    verifiedAt: '2026-12-27T11:00:00.000Z',
    source: 'gad-built-verified',
    ...overrides,
  };
}

function makeWorld(opts: {
  packs: Array<ReturnType<typeof buildSitePack>>;
  syncResponse?: () => Response | Promise<Response>;
  tamperCid?: (cid: string, bytes: Buffer) => Buffer;
}) {
  clearStoreSiteRootCache();
  const blocks = new Map<string, Buffer>();
  for (const p of opts.packs) {
    for (const [cid, bytes] of p.blocks) {
      blocks.set(cid, Buffer.from(bytes));
    }
  }
  const calls: string[] = [];
  const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    if (url.startsWith(`${READ_ORIGIN}/api/v1/app-store-sync`)) {
      if (opts.syncResponse) return await opts.syncResponse();
      return new Response('{}', { status: 404 });
    }
    if (url.startsWith(`${READ_ORIGIN}/ipfs/`)) {
      const cid = url.slice(`${READ_ORIGIN}/ipfs/`.length);
      const raw = blocks.get(cid);
      if (!raw) return new Response('not found', { status: 404 });
      const body = opts.tamperCid ? opts.tamperCid(cid, Buffer.from(raw)) : raw;
      return new Response(new Uint8Array(body), { status: 200 });
    }
    throw new Error(`unexpected-fetch:${url}`);
  };
  return { calls, blocks, fetchImpl };
}

function syncBody(
  storeSiteRoot: unknown,
  overrides: Record<string, unknown> = {},
) {
  return Response.json({
    ok: true,
    schema: APP_STORE_SYNC_SCHEMA,
    snapshotSource: 'b2-latest',
    storeSiteRoot,
    ...overrides,
  });
}

const PINNED = buildSitePack({
  pointerSequence: 9,
  catalogRevision: 118,
  sourceRevision: SHA_REV_118,
  html: '<h1>r118</h1>',
});

const R119 = buildSitePack({
  pointerSequence: 10,
  catalogRevision: 119,
  sourceRevision: SHA_REV_119,
  html: '<h1>r119</h1>',
});

const R117 = buildSitePack({
  pointerSequence: 8,
  catalogRevision: 117,
  sourceRevision: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  html: '<h1>r117</h1>',
});

test('AWAI-4412 DesignDecision recomputes deterministically with unique winner and requiresOwner=false', () => {
  assert.equal(storeSiteAutoRootDesignDecision.decisionId, STORE_SITE_AUTO_ROOT_DECISION_ID);
  assert.equal(storeSiteAutoRootDesignDecision.scope, STORE_SITE_AUTO_ROOT_SCOPE);
  assert.equal(storeSiteAutoRootDesignDecision.chosenOptionId, 'a-b2-sync-dynamic-root-with-pinned-floor');
  assert.equal(storeSiteAutoRootDesignDecision.requiresOwner, false);
  assert.equal(storeSiteAutoRootDesignDecision.outcome, 'agent-executes');
  assert.match(storeSiteAutoRootDesignDecision.inputsDigest, /^[0-9a-f]{64}$/);
  assert.equal(
    new Set(storeSiteAutoRootDesignDecision.totals.map((t) => t.total)).size,
    storeSiteAutoRootDesignDecision.totals.length,
  );
  const recomputed = recomputeDesignDecisionFor(storeSiteAutoRootDesignDecision, {
    decisionId: STORE_SITE_AUTO_ROOT_DECISION_ID,
    scope: STORE_SITE_AUTO_ROOT_SCOPE,
  });
  assert.equal(recomputed.winner, 'a-b2-sync-dynamic-root-with-pinned-floor');
  assert.equal(recomputed.requiresOwner, false);
  assert.equal(recomputed.inputsDigest, storeSiteAutoRootDesignDecision.inputsDigest);
});

test('AWAI-4412 validateStoreSiteRoot and snapshot validation enforce strict CIDv1 dag-pb & schema invariants', () => {
  const valid = makeSiteRoot(R119);
  assert.deepEqual(validateStoreSiteRoot(valid), []);
  assert.deepEqual(validateAppStoreSyncSnapshot({ ...SEEDED_APP_STORE_SYNC_SNAPSHOT, storeSiteRoot: valid }), []);

  const rawLeafCid = rawCid(Buffer.from('not-a-dir'));
  assert.ok(validateStoreSiteRoot({ ...valid, cid: rawLeafCid }).some((e) => e.includes('cid-must-be-canonical')));
  assert.ok(validateStoreSiteRoot({ ...valid, cid: 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG' }).length > 0);
  assert.ok(validateStoreSiteRoot({ ...valid, pointerSequence: -1 }).includes('invalid-pointerSequence'));
  assert.ok(validateStoreSiteRoot({ ...valid, appCount: 0 }).includes('invalid-appCount'));
  assert.ok(validateStoreSiteRoot({ ...valid, manifestSha256: 'bad' }).includes('invalid-manifestSha256'));
  assert.ok(validateStoreSiteRoot({ ...valid, source: 'untrusted' as AppStoreSyncSiteRoot['source'] }).length > 0);
  assert.ok(validateStoreSiteRoot({ ...valid, extra: 1 }).includes('unknown-field:extra'));

  const badSnapErrs = validateAppStoreSyncSnapshot({
    ...SEEDED_APP_STORE_SYNC_SNAPSHOT,
    storeSiteRoot: { ...valid, sourceRevision: 'ghp_0123456789abcdefghijkl' },
  });
  assert.ok(badSnapErrs.some((e) => e.startsWith('storeSiteRoot:invalid-sourceRevision')));
  assert.ok(badSnapErrs.includes('secret-pattern-detected'));
});

test('AWAI-4412 store-site serves verified r119 dynamic root from b2-latest, preserves headers, and caches result', async () => {
  let syncCalls = 0;
  const w = makeWorld({
    packs: [PINNED, R119],
    syncResponse: () => {
      syncCalls += 1;
      return syncBody(makeSiteRoot(R119));
    },
  });
  const env: Env = {
    SITE_ROOT: PINNED.root,
    MIN_POINTER_SEQUENCE: '9',
    SYNC_API_URL: SYNC_URL,
    PINNED_ONLY: '0',
    ROOT_CACHE_TTL_MS: '60000',
  };
  let nowMs = Date.parse('2026-12-27T11:00:00.000Z');
  const now = () => new Date(nowMs);

  for (const host of [HOST, 'store-site.example.workers.dev']) {
    const res = await handle(new Request(`https://${host}/`), env, w.fetchImpl, { now });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '<h1>r119</h1>');
    assert.equal(res.headers.get('x-ipfs-roots'), R119.root);
    assert.equal(res.headers.get('x-store-site-root'), R119.root);
    assert.equal(res.headers.get('x-store-site-root-source'), 'b2-latest');
    assert.equal(res.headers.get('x-store-site-pointer-sequence'), '10');
    assert.equal(res.headers.get('cache-control'), 'public, max-age=300, no-transform');
  }
  assert.equal(syncCalls, 1, 'second request inside TTL must hit plain-object cache');

  const manifestRes = await handle(new Request(`https://${HOST}/site-manifest.json`, { method: 'HEAD' }), env, w.fetchImpl, { now });
  assert.equal(manifestRes.status, 200);
  assert.equal(await manifestRes.text(), '');
  assert.equal(manifestRes.headers.get('x-store-site-root'), R119.root);
  assert.equal(manifestRes.headers.get('x-store-site-root-source'), 'b2-latest');
  assert.equal(syncCalls, 1);

  // Advance past TTL: re-fetches cleanly.
  nowMs += 61_000;
  const refreshed = await handle(new Request(`https://${HOST}/site-manifest.json`), env, w.fetchImpl, { now });
  assert.equal(refreshed.status, 200);
  assert.equal((await refreshed.json()).catalogRevision, 119);
  assert.equal(syncCalls, 2);
});

test('AWAI-4412 store-site anti-downgrade rejects seq < floor and spoofed manifest seq < floor', async () => {
  const env: Env = {
    SITE_ROOT: PINNED.root,
    MIN_POINTER_SEQUENCE: '9',
    SYNC_API_URL: SYNC_URL,
    PINNED_ONLY: '0',
  };

  // Announced seq 8 < floor 9
  const w1 = makeWorld({
    packs: [PINNED, R117],
    syncResponse: () => syncBody(makeSiteRoot(R117)),
  });
  const r1 = await handle(new Request(`https://${HOST}/`), env, w1.fetchImpl);
  assert.equal(r1.status, 200);
  assert.equal(await r1.text(), '<h1>r118</h1>');
  assert.equal(r1.headers.get('x-store-site-root'), PINNED.root);
  assert.equal(r1.headers.get('x-store-site-root-source'), 'pinned');
  assert.equal(r1.headers.get('x-store-site-pointer-sequence'), '9');

  // Spoofed metadata claims seq 10, but actual UnixFS site-manifest.json says seq 8
  const w2 = makeWorld({
    packs: [PINNED, R117],
    syncResponse: () => syncBody(makeSiteRoot(R117, { pointerSequence: 10, catalogRevision: 119 })),
  });
  const r2 = await handle(new Request(`https://${HOST}/`), env, w2.fetchImpl);
  assert.equal(r2.status, 200);
  assert.equal(await r2.text(), '<h1>r118</h1>');
  assert.equal(r2.headers.get('x-store-site-root'), PINNED.root);
  assert.equal(r2.headers.get('x-store-site-root-source'), 'pinned');
});

test('AWAI-4412 store-site fails closed to pinned root on bad source, errors, malformed payloads, and invalid config', async () => {
  const baseEnv: Env = {
    SITE_ROOT: PINNED.root,
    MIN_POINTER_SEQUENCE: '9',
    SYNC_API_URL: SYNC_URL,
    PINNED_ONLY: '0',
  };

  const cases: Array<{ name: string; env?: Partial<Env>; syncResponse: () => Response | Promise<Response> }> = [
    { name: 'non-b2-latest seeded-verified', syncResponse: () => syncBody(makeSiteRoot(R119), { snapshotSource: 'seeded-verified' }) },
    { name: 'non-b2-latest unmeasured', syncResponse: () => syncBody(makeSiteRoot(R119), { snapshotSource: 'unmeasured' }) },
    { name: 'http-500', syncResponse: () => new Response('err', { status: 500 }) },
    { name: 'network-throw', syncResponse: async () => { throw new Error('boom'); } },
    { name: 'malformed-json', syncResponse: () => new Response('{not-json', { status: 200 }) },
    { name: 'missing-storeSiteRoot', syncResponse: () => syncBody(null) },
    { name: 'disallowed-sync-url', env: { SYNC_API_URL: 'https://evil.example/api/v1/app-store-sync' }, syncResponse: () => syncBody(makeSiteRoot(R119)) },
    { name: 'invalid-min-pointer-seq', env: { MIN_POINTER_SEQUENCE: 'not-a-number' }, syncResponse: () => syncBody(makeSiteRoot(R119)) },
  ];

  for (const c of cases) {
    const w = makeWorld({ packs: [PINNED, R119], syncResponse: c.syncResponse });
    const res = await handle(new Request(`https://${HOST}/`), { ...baseEnv, ...c.env }, w.fetchImpl);
    assert.equal(res.status, 200, c.name);
    assert.equal(await res.text(), '<h1>r118</h1>', c.name);
    assert.equal(res.headers.get('x-store-site-root'), PINNED.root, c.name);
    assert.equal(res.headers.get('x-store-site-root-source'), 'pinned', c.name);
    if (c.name === 'disallowed-sync-url' || c.name === 'invalid-min-pointer-seq') {
      assert.ok(w.calls.every((u) => !u.includes('/api/v1/app-store-sync')), `${c.name} must not call sync URL`);
    }
  }
});

test('AWAI-4412 store-site fails closed on missing manifest, missing index, tampered blocks, bad schema, mismatch, or empty apps', async () => {
  const env: Env = {
    SITE_ROOT: PINNED.root,
    MIN_POINTER_SEQUENCE: '9',
    SYNC_API_URL: SYNC_URL,
    PINNED_ONLY: '0',
  };

  const noManifest = buildSitePack({ pointerSequence: 10, catalogRevision: 119, includeManifest: false });
  const noIndex = buildSitePack({ pointerSequence: 10, catalogRevision: 119, includeIndex: false });
  const badSchema = buildSitePack({ pointerSequence: 10, catalogRevision: 119, schema: 'wrong.v1' });
  const emptyApps = buildSitePack({ pointerSequence: 10, catalogRevision: 119, apps: [] });

  const cases: Array<{ name: string; pack: ReturnType<typeof buildSitePack>; rootOverride?: Partial<AppStoreSyncSiteRoot>; tamper?: boolean }> = [
    { name: 'missing-manifest', pack: noManifest },
    { name: 'missing-index', pack: noIndex },
    { name: 'bad-schema', pack: badSchema },
    { name: 'empty-apps', pack: emptyApps, rootOverride: { appCount: 1 } },
    { name: 'catalog-revision-mismatch', pack: R119, rootOverride: { catalogRevision: 120 } },
    { name: 'manifest-sha256-mismatch', pack: R119, rootOverride: { manifestSha256: '0'.repeat(64) } },
    { name: 'tampered-block', pack: R119, tamper: true },
  ];

  for (const c of cases) {
    const w = makeWorld({
      packs: [PINNED, c.pack],
      syncResponse: () => syncBody(makeSiteRoot(c.pack, c.rootOverride)),
      tamperCid: c.tamper
        ? (cid, bytes) => {
            if (cid === c.pack.root) bytes[bytes.length - 1]! ^= 1;
            return bytes;
          }
        : undefined,
    });
    const res = await handle(new Request(`https://${HOST}/`), env, w.fetchImpl);
    assert.equal(res.status, 200, c.name);
    assert.equal(await res.text(), '<h1>r118</h1>', c.name);
    assert.equal(res.headers.get('x-store-site-root'), PINNED.root, c.name);
    assert.equal(res.headers.get('x-store-site-root-source'), 'pinned', c.name);
  }
});

test('AWAI-4412 PINNED_ONLY=1 skips sync API completely and wrangler.jsonc preserves r118 floor and safety invariants', async () => {
  const w = makeWorld({
    packs: [PINNED, R119],
    syncResponse: () => syncBody(makeSiteRoot(R119)),
  });
  const env: Env = {
    SITE_ROOT: PINNED.root,
    MIN_POINTER_SEQUENCE: '9',
    SYNC_API_URL: SYNC_URL,
    PINNED_ONLY: '1',
  };
  const res = await handle(new Request(`https://${HOST}/`), env, w.fetchImpl);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '<h1>r118</h1>');
  assert.equal(res.headers.get('x-store-site-root-source'), 'pinned');
  assert.ok(w.calls.every((u) => !u.includes('/api/v1/app-store-sync')));

  const rawCfg = fs.readFileSync(new URL('../worker/store-site/wrangler.jsonc', import.meta.url), 'utf8');
  const cfg = JSON.parse(rawCfg.replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(cfg.vars.SITE_ROOT, R118_ROOT_CID);
  assert.equal(cfg.vars.MIN_POINTER_SEQUENCE, '9');
  assert.equal(cfg.vars.SYNC_API_URL, SYNC_URL);
  assert.equal(cfg.vars.PINNED_ONLY, '0');
  assert.equal(cfg.workers_dev, true);
  for (const k of ['r2_buckets', 'durable_objects', 'kv_namespaces', 'd1_databases']) {
    assert.equal(cfg[k], undefined);
  }
});

test('AWAI-4412 auto-update verifies live/receipt roots and builds+uploads CARs when repo is ahead', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-site-auto-root-test-'));
  try {
    // 1. Direct verifyStoreSiteRootOnYataverse happy + error cases.
    const w = makeWorld({ packs: [R119] });
    const verified = await verifyStoreSiteRootOnYataverse({
      cid: R119.root,
      expected: { pointerSequence: 10, catalogRevision: 119, sourceRevision: SHA_REV_119 },
      endpoint: READ_ORIGIN,
      source: 'live-verified',
      nowIso: '2026-12-27T11:00:00.000Z',
      fetchImpl: w.fetchImpl,
    });
    assert.equal(verified.ok, true);
    if (verified.ok) {
      assert.equal(verified.siteRoot.cid, R119.root);
      assert.equal(verified.siteRoot.manifestSha256, R119.manifestSha256);
    }
    const wrongRev = await verifyStoreSiteRootOnYataverse({
      cid: R119.root,
      expected: { pointerSequence: 10, catalogRevision: 118, sourceRevision: SHA_REV_119 },
      endpoint: READ_ORIGIN,
      source: 'live-verified',
      fetchImpl: w.fetchImpl,
    });
    assert.equal(wrongRev.ok, false);

    // 2. Receipt verification path.
    const receiptPath = path.join(tmpDir, 'last-receipt.json');
    fs.writeFileSync(receiptPath, JSON.stringify({ publish: { rootCid: R119.root } }));
    const receiptRes = await resolveVerifiedStoreSiteRoot({
      endpoint: READ_ORIGIN,
      liveHeaderRootCid: PINNED.root,
      liveManifest: {
        pointerSequence: 9,
        catalogRevision: 118,
        sourceRevision: SHA_REV_118,
        signer: '2507930b6c21b3c1cd0655527227dba75772096eff85e887bfcce2fb25b49b29',
        development: true,
        apps: [],
      },
      repoPointer: {
        sequence: 10,
        issuedAt: '2026-12-27T10:00:00.000Z',
        expiresAt: '2027-01-26T10:00:00.000Z',
        revision: SHA_REV_119,
        catalogUrl: 'https://raw.githubusercontent.com/network-awai/awai-os/x/catalog.json',
        catalogSha256: '0'.repeat(64),
        catalogMaxBytes: 1000,
        apkUrlsByPackageId: {},
      },
      repoCatalogRevision: 119,
      receiptPath,
      nowIso: '2026-12-27T11:00:00.000Z',
      fetchImpl: w.fetchImpl,
    });
    assert.equal(receiptRes.action, 'receipt-verified');
    assert.equal(receiptRes.siteRoot?.cid, R119.root);
    assert.equal(receiptRes.siteRoot?.source, 'receipt-verified');

    // 3. Synthetic awai-os build + CAR upload + readback verification path.
    const fakeAwaiOs = path.join(tmpDir, 'awai-os');
    fs.mkdirSync(path.join(fakeAwaiOs, 'store/site'), { recursive: true });
    fs.writeFileSync(
      path.join(fakeAwaiOs, 'store/site/build.mjs'),
      `import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
const outIdx = process.argv.indexOf('--out');
const outDir = process.argv[outIdx + 1];
fs.mkdirSync(outDir, { recursive: true });
const html = Buffer.from('<h1>built-r119</h1>', 'utf8');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const manifest = JSON.stringify({
  schema: 'awai.store-site.v1',
  pointerSequence: 10,
  catalogRevision: 119,
  sourceRevision: '${SHA_REV_119}',
  signer: '2507930b6c21b3c1cd0655527227dba75772096eff85e887bfcce2fb25b49b29',
  development: true,
  apps: [{ id: 'network.itonami.shirohan', versionCode: 2, sha256: '${'aa'.repeat(32)}', url: 'https://raw.githubusercontent.com/network-awai/awai-os/x/a.apk' }],
  files: { 'index.html': sha(html) }
}, null, 2) + '\\n';
fs.writeFileSync(path.join(outDir, 'index.html'), html);
fs.writeFileSync(path.join(outDir, 'site-manifest.json'), manifest);
`,
    );

    const builtPack = packFiles({
      'index.html': '<h1>built-r119</h1>',
      'site-manifest.json': JSON.stringify({
        schema: 'awai.store-site.v1',
        pointerSequence: 10,
        catalogRevision: 119,
        sourceRevision: SHA_REV_119,
        signer: '2507930b6c21b3c1cd0655527227dba75772096eff85e887bfcce2fb25b49b29',
        development: true,
        apps: [{ id: 'network.itonami.shirohan', versionCode: 2, sha256: 'aa'.repeat(32), url: 'https://raw.githubusercontent.com/network-awai/awai-os/x/a.apk' }],
        files: { 'index.html': sha256Hex('<h1>built-r119</h1>') },
      }, null, 2) + '\n',
    });

    const uploadedBlocks = new Map<string, Buffer>();
    let carUploads = 0;
    const uploadFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === `${READ_ORIGIN}/ipfs/` && init?.method === 'POST') {
        assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-token-only');
        carUploads += 1;
        for (const [cid, bytes] of builtPack.blocks) uploadedBlocks.set(cid, Buffer.from(bytes));
        return Response.json({ ok: true }, { status: 201 });
      }
      if (url.startsWith(`${READ_ORIGIN}/ipfs/`)) {
        const cid = url.slice(`${READ_ORIGIN}/ipfs/`.length);
        const bytes = uploadedBlocks.get(cid);
        if (!bytes) return new Response('missing', { status: 404 });
        return new Response(new Uint8Array(bytes), { status: 200 });
      }
      throw new Error(`unexpected-upload-fetch:${url}`);
    };

    const builtRes = await resolveVerifiedStoreSiteRoot({
      endpoint: READ_ORIGIN,
      liveHeaderRootCid: PINNED.root,
      liveManifest: {
        pointerSequence: 9,
        catalogRevision: 118,
        sourceRevision: SHA_REV_118,
        signer: '2507930b6c21b3c1cd0655527227dba75772096eff85e887bfcce2fb25b49b29',
        development: true,
        apps: [],
      },
      repoPointer: {
        sequence: 10,
        issuedAt: '2026-12-27T10:00:00.000Z',
        expiresAt: '2027-01-26T10:00:00.000Z',
        revision: SHA_REV_119,
        catalogUrl: 'https://raw.githubusercontent.com/network-awai/awai-os/x/catalog.json',
        catalogSha256: '0'.repeat(64),
        catalogMaxBytes: 1000,
        apkUrlsByPackageId: {},
      },
      repoCatalogRevision: 119,
      allowAutoBuildUpload: true,
      awaiOsDir: fakeAwaiOs,
      writeToken: 'test-token-only',
      workDir: path.join(tmpDir, 'work'),
      nowIso: '2026-12-27T11:00:00.000Z',
      fetchImpl: uploadFetch,
    });
    assert.equal(carUploads, 1);
    assert.equal(builtRes.action, 'built-and-uploaded');
    assert.equal(builtRes.siteRoot?.cid, builtPack.root);
    assert.equal(builtRes.siteRoot?.source, 'gad-built-verified');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AWAI-4412 correspondence projection normalizes AppStoreSyncSnapshot and receipt writer updates atomically (0600)', async () => {
  const payload = buildStoreSiteCorrespondencePayload({
    cloudSiteApps: [
      {
        site_key: 'app/shirohan',
        org: 'app',
        repo: 'shirohan',
        status: 'provisioning',
        repository_url: 'https://itonami.cloud/app/shirohan/',
        app_url: 'https://itonami.cloud/sites/app/shirohan/',
        classification_family: 'isic',
        classification_code: '1313',
        source_face: 'itonami.cloud/sites',
        observed_at: '2026-12-29T10:00:00.000Z',
      },
      {
        site_key: 'cloud-itonami/shirohan',
        org: 'cloud-itonami',
        repo: 'shirohan',
        status: 'live',
        repository_url: 'https://itonami.cloud/cloud-itonami/shirohan/',
        app_url: 'https://cloud-itonami.itonami.cloud/shirohan/',
        classification_family: 'isic',
        classification_code: '1313',
        source_face: 'itonami.cloud/sites',
        observed_at: '2026-12-29T10:00:00.000Z',
      },
      {
        site_key: 'cloud-itonami/cloud-itonami-isic-1313',
        org: 'cloud-itonami',
        repo: 'cloud-itonami-isic-1313',
        status: 'marketplace-indexed',
        repository_url: 'https://github.com/cloud-itonami/cloud-itonami-isic-1313',
        app_url: 'https://cloud-itonami.github.io/cloud-itonami-isic-1313/',
        classification_family: 'isic',
        classification_code: '1313',
        source_face: 'itonami.cloud/marketplace.json',
        observed_at: '2026-12-29T10:00:00.000Z',
      },
      {
        site_key: 'cloud-itonami/cloud-itonami-isic-7810',
        org: 'cloud-itonami',
        repo: 'cloud-itonami-isic-7810',
        status: 'live',
        repository_url: 'https://itonami.cloud/cloud-itonami/cloud-itonami-isic-7810/',
        app_url: 'https://cloud-itonami.itonami.cloud/cloud-itonami-isic-7810/',
        classification_family: 'isic',
        classification_code: '7810',
        source_face: 'itonami.cloud/sites',
        observed_at: '2026-12-29T10:00:00.000Z',
      },
      {
        site_key: 'cloud-itonami/cloud-itonami-isco-2641',
        org: 'cloud-itonami',
        repo: 'cloud-itonami-isco-2641',
        status: 'marketplace-indexed',
        repository_url: 'https://github.com/cloud-itonami/cloud-itonami-isco-2641',
        app_url: 'https://cloud-itonami.github.io/cloud-itonami-isco-2641/',
        classification_family: 'isco',
        classification_code: '2641',
        source_face: 'itonami.cloud/marketplace.json',
        observed_at: '2026-12-29T10:00:00.000Z',
      },
    ],
    correspondences: [
      {
        mapping_id: 'class:shirohan',
        package_id: 'network.itonami.shirohan',
        site_key: 'cloud-itonami/cloud-itonami-isic-1313',
        classification_code: '1313',
        relation_type: 'classification-only',
        confidence: 0.8,
        evidence_ref: 'class',
        updated_at: '2026-12-29T10:00:00.000Z',
      },
      {
        mapping_id: 'exact:shirohan-cloud',
        package_id: 'network.itonami.shirohan',
        site_key: 'cloud-itonami/shirohan',
        classification_code: '1313',
        relation_type: 'exact-match',
        confidence: 1,
        evidence_ref: 'exact-cloud',
        updated_at: '2026-12-29T10:00:00.000Z',
      },
      {
        mapping_id: 'exact:shirohan-app',
        package_id: 'network.itonami.shirohan',
        site_key: 'app/shirohan',
        classification_code: '1313',
        relation_type: 'exact-match',
        confidence: 1,
        evidence_ref: 'exact-app',
        updated_at: '2026-12-29T10:00:00.000Z',
      },
      {
        mapping_id: 'class:hiring',
        package_id: 'network.itonami.hiring',
        site_key: 'cloud-itonami/cloud-itonami-isic-7810',
        classification_code: '7810',
        relation_type: 'classification-only',
        confidence: 0.8,
        evidence_ref: 'class-hiring',
        updated_at: '2026-12-29T10:00:00.000Z',
      },
      {
        mapping_id: 'class:isco2641',
        package_id: 'network.itonami.isco2641',
        site_key: 'cloud-itonami/cloud-itonami-isco-2641',
        classification_code: '2641',
        relation_type: 'classification-only',
        confidence: 0.8,
        evidence_ref: 'github-io-skip',
        updated_at: '2026-12-29T10:00:00.000Z',
      },
      {
        mapping_id: 'allow:soudan',
        package_id: 'network.itonami.soudan',
        site_key: null,
        classification_code: null,
        relation_type: 'allowlist-only',
        confidence: 0.5,
        evidence_ref: 'allowlist',
        updated_at: '2026-12-29T10:00:00.000Z',
      },
      {
        mapping_id: 'store:deai',
        package_id: 'network.itonami.deai',
        site_key: null,
        classification_code: null,
        relation_type: 'store-only',
        confidence: 1,
        evidence_ref: 'store',
        updated_at: '2026-12-29T10:00:00.000Z',
      },
      {
        mapping_id: 'cloud:os',
        package_id: null,
        site_key: 'cloud-itonami/os',
        classification_code: null,
        relation_type: 'cloud-only',
        confidence: 1,
        evidence_ref: 'cloud',
        updated_at: '2026-12-29T10:00:00.000Z',
      },
    ],
  });
  assert.equal(payload.schema, APP_STORE_SYNC_SCHEMA);
  assert.deepEqual(payload.entries, [
    {
      appId: 'network.itonami.hiring',
      url: 'https://itonami.cloud/cloud-itonami/cloud-itonami-isic-7810/',
      relationType: 'classification-only',
      source: 'app-store-sync-snapshot',
    },
    {
      appId: 'network.itonami.shirohan',
      url: 'https://itonami.cloud/app/shirohan/',
      relationType: 'exact-match',
      source: 'app-store-sync-snapshot',
    },
  ]);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-site-norm-receipt-test-'));
  try {
    // 1. Raw AppStoreSyncSnapshot passed to buildAndUploadStoreSiteFromAwaiOs is normalized to entries and temp file cleaned up.
    const rawSnapshotPath = path.join(tmpDir, 'app-store-sync-snapshot.json');
    fs.writeFileSync(rawSnapshotPath, JSON.stringify(SEEDED_APP_STORE_SYNC_SNAPSHOT));
    const observedCorrPath = path.join(tmpDir, 'observed-corr.json');
    const fakeAwaiOs = path.join(tmpDir, 'awai-os');
    const workDir = path.join(tmpDir, 'work');
    fs.mkdirSync(path.join(fakeAwaiOs, 'store/site'), { recursive: true });
    fs.writeFileSync(
      path.join(fakeAwaiOs, 'store/site/build.mjs'),
      `import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
const outDir = process.argv[process.argv.indexOf('--out') + 1];
const corrIdx = process.argv.indexOf('--correspondence-json');
const nowIdx = process.argv.indexOf('--now');
const corrData = corrIdx >= 0 ? JSON.parse(fs.readFileSync(process.argv[corrIdx + 1], 'utf8')) : null;
fs.writeFileSync(${JSON.stringify(observedCorrPath)}, JSON.stringify({ corrData, nowArg: nowIdx >= 0 ? process.argv[nowIdx + 1] : null }));
fs.mkdirSync(outDir, { recursive: true });
const html = Buffer.from('<h1>norm-r119</h1>', 'utf8');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const manifest = JSON.stringify({
  schema: 'awai.store-site.v1',
  pointerSequence: 10,
  catalogRevision: 119,
  sourceRevision: '${SHA_REV_119}',
  signer: '2507930b6c21b3c1cd0655527227dba75772096eff85e887bfcce2fb25b49b29',
  development: true,
  apps: [{ id: 'network.itonami.shirohan', versionCode: 2, sha256: '${'aa'.repeat(32)}', url: 'https://raw.githubusercontent.com/network-awai/awai-os/x/a.apk' }],
  files: { 'index.html': sha(html) }
}, null, 2) + '\\n';
fs.writeFileSync(path.join(outDir, 'index.html'), html);
fs.writeFileSync(path.join(outDir, 'site-manifest.json'), manifest);
`,
    );
    const builtPack = packFiles({
      'index.html': '<h1>norm-r119</h1>',
      'site-manifest.json': JSON.stringify({
        schema: 'awai.store-site.v1',
        pointerSequence: 10,
        catalogRevision: 119,
        sourceRevision: SHA_REV_119,
        signer: '2507930b6c21b3c1cd0655527227dba75772096eff85e887bfcce2fb25b49b29',
        development: true,
        apps: [{ id: 'network.itonami.shirohan', versionCode: 2, sha256: 'aa'.repeat(32), url: 'https://raw.githubusercontent.com/network-awai/awai-os/x/a.apk' }],
        files: { 'index.html': sha256Hex('<h1>norm-r119</h1>') },
      }, null, 2) + '\n',
    });
    const w = makeWorld({ packs: [builtPack] });
    const buildRes = await buildAndUploadStoreSiteFromAwaiOs({
      awaiOsDir: fakeAwaiOs,
      endpoint: READ_ORIGIN,
      expected: { pointerSequence: 10, catalogRevision: 119, sourceRevision: SHA_REV_119 },
      correspondenceSnapshotPath: rawSnapshotPath,
      buildNowEpochSeconds: 1798165785,
      workDir,
      nowIso: '2026-12-29T11:00:00.000Z',
      fetchImpl: w.fetchImpl,
    });
    assert.equal(buildRes.ok, true);
    const observed = JSON.parse(fs.readFileSync(observedCorrPath, 'utf8'));
    assert.equal(observed.nowArg, '1798165785');
    assert.equal(observed.corrData.schema, APP_STORE_SYNC_SCHEMA);
    assert.ok(Array.isArray(observed.corrData.entries));
    assert.ok(observed.corrData.entries.some((e: { appId: string; url: string; relationType: string }) =>
      e.appId === 'network.itonami.shirohan'
      && e.url === 'https://itonami.cloud/app/shirohan/'
      && e.relationType === 'exact-match'));
    assert.ok(fs.readdirSync(workDir).every((f) => !f.startsWith('correspondence-')));

    // 2. Receipt writer atomically overwrites stale receipt with 0600 permissions and extractable rootCid.
    const receiptPath = path.join(tmpDir, 'last-receipt.json');
    fs.writeFileSync(receiptPath, JSON.stringify({ schema: 'awai.store-sync-receipt.v1', dryRun: true, repo: { catalogRevision: 115, pointerSequence: 6 } }));
    const siteRoot = makeSiteRoot(PINNED, { source: 'live-verified', verifiedAt: '2026-12-29T11:00:00.000Z' });
    const receipt = writeVerifiedStoreSiteReceipt({
      receiptPath,
      siteRoot,
      action: 'live-matches-repo',
      reason: 'ok',
      syncStatus: 'in-sync',
      nowIso: '2026-12-29T11:00:00.000Z',
    });
    assert.equal(receipt.schema, 'awai.store-sync-receipt.v1');
    assert.equal(receipt.dryRun, false);
    assert.equal(receipt.catalogRevision, 118);
    assert.equal(receipt.pointerSequence, 9);
    assert.equal(receipt.publish.rootCid, PINNED.root);
    assert.equal(receipt.publish.r2Used, false);
    assert.match(receipt.receiptSha256, /^[0-9a-f]{64}$/);
    const written = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    assert.equal(written.receiptSha256, receipt.receiptSha256);
    assert.equal(extractCandidateCidFromReceipt(receiptPath), PINNED.root);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(receiptPath).mode & 0o777, 0o600);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
