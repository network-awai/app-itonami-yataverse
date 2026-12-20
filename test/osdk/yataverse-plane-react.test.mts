import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { installDom, PAGE_ORIGIN } from './react/dom.mts';

const uninstallDom = installDom();
test.after(() => uninstallDom());

const React = (await import('react')).default;
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');

const { startOsdkServer } = await import('../../src/osdk/server.mts');
const { encodeArrowIpcStream } = await import('../../src/ontology-flight-sql.mts');
const { SqlDecimal } = await import('../../src/ontology-sql-decimal.mts');
const { parseSqlTimestamp } = await import('../../src/ontology-sql-datetime.mts');
const { handle: workerHandle } = await import('../../worker/src/index.mts');
const { ENV, NOW, fakeStore } = await import('../worker-fixtures.mts');
const { evaluateConfirmationPolicy, YATAVERSE_ACTION_CONFIRMATION_POLICIES } = await import(
  '../../ontology/yataverse-plane/confirmation-policy.mts'
);

const root = path.resolve(import.meta.dirname, '../..');
const scratchBase = path.join(root, '.agent-output');
mkdirSync(scratchBase, { recursive: true });
const bundleDir = mkdtempSync(path.join(scratchBase, 'yataverse-react-test-'));
test.after(() => rmSync(bundleDir, { recursive: true, force: true }));

await build({
  entryPoints: {
    workbench: path.join(root, 'web/src/components/YataverseWorkbenchApp.tsx'),
    sqlAdapter: path.join(root, 'web/src/osdk/yataverse-ontology-sql.ts'),
    arrowBrowser: path.join(root, 'web/src/osdk/arrow-ipc-browser.ts'),
    sdk: path.join(root, 'osdk/generated/yataverse-plane/index.ts'),
  },
  outdir: bundleDir,
  bundle: true,
  splitting: true,
  platform: 'browser',
  format: 'esm',
  jsx: 'automatic',
  external: [
    'react',
    'react/*',
    'react-dom',
    'react-dom/*',
    '@osdk/api',
    '@osdk/api/*',
    '@osdk/client',
    '@osdk/client/*',
    '@osdk/foundry.sqlqueries',
    '@osdk/foundry.sqlqueries/*',
    '@osdk/react',
    '@osdk/react/*',
    '@osdk/react-components',
    '@osdk/react-components/*',
  ],
  define: {
    'process.env.NODE_ENV': '"test"',
    __VITE_YATAVERSE_BASE_URL__: '""',
  },
});

const workbenchMod = await import(pathToFileURL(path.join(bundleDir, 'workbench.js')).href);
const sqlAdapterMod = await import(pathToFileURL(path.join(bundleDir, 'sqlAdapter.js')).href);
const arrowBrowserMod = await import(pathToFileURL(path.join(bundleDir, 'arrowBrowser.js')).href);
const sdkMod = await import(pathToFileURL(path.join(bundleDir, 'sdk.js')).href);

const { YataverseWorkbenchApp } = workbenchMod;
const {
  YATAVERSE_PLANE_ONTOLOGY_RID,
  YataverseOntologySqlAdapter,
  YataverseSqlError,
  assertReadOnlySql,
  buildAllowlistedSelectQuery,
  resolveYataverseBaseUrl,
} = sqlAdapterMod;
const { decodeArrowIpcStreamBrowser } = arrowBrowserMod;

const h = React.createElement;

function listFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full));
    else out.push(full);
  }
  return out;
}

async function until(predicate: () => boolean, what: string, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  }
  throw new Error(`Timed out waiting for ${what}`);
}

test('yataverse-plane compiled model, folder IR, and generated TypeScript SDK match source', () => {
  const mtsPath = path.join(root, 'ontology/yataverse-plane/ontology.mts');
  const modelPath = path.join(root, 'ontology/yataverse-plane/yataverse-model.json');
  const model = JSON.parse(readFileSync(modelPath, 'utf8'));
  const expectedSha = createHash('sha256').update(readFileSync(mtsPath)).digest('hex');

  assert.equal(model.id, 'yataverse-plane');
  assert.equal(model.rid, 'ri.ontology.yataverse.ontology.yataverse-plane');
  assert.equal(model.source.sha256, expectedSha);
  assert.equal(model.source.matchesFolderIr, true);
  assert.deepEqual(
    Object.keys(model.objectTypes).sort(),
    [
      'AsshukuHoshin',
      'AsshukuJikko',
      'HozenKisei',
      'KakuninHoshin',
      'KensakuBun',
      'KirokuDanmen',
      'KirokuShomei',
      'LeakActor',
      'LeakAlert',
      'LeakAnalysis',
      'LeakDomain',
      'LeakEvent',
      'TenchiSakuinBunkatsu',
      'TorrentPeerSync',
      'WatchProbe',
    ],
  );
  assert.equal(model.links.length, 20);
  assert.deepEqual(
    Object.keys(model.actionTypes).sort(),
    [
      'jikko-asshuku-pack',
      'kakunin-hoshin-kiroku',
      'koushin-asshuku-hoshin',
      'koushin-hozen-kisei',
      'toroku-asshuku-hoshin',
      'toroku-kensaku-bun',
      'toroku-kiroku-danmen',
      'toroku-leak-actor',
      'toroku-leak-alert',
      'toroku-leak-analysis',
      'toroku-leak-domain',
      'toroku-leak-event',
      'toroku-tenchi-sakuin-bunkatsu',
      'toroku-torrent-peer-sync',
      'toroku-watch-probe',
    ],
  );

  assert.equal(sdkMod.$ontologyRid, 'ri.ontology.yataverse.ontology.yataverse-plane');
  assert.equal(sdkMod.KirokuDanmen.apiName, 'KirokuDanmen');
  assert.equal(sdkMod.KirokuShomei.apiName, 'KirokuShomei');
  assert.equal(sdkMod.KensakuBun.apiName, 'KensakuBun');
  assert.equal(sdkMod.HozenKisei.apiName, 'HozenKisei');
  assert.equal(sdkMod.KakuninHoshin.apiName, 'KakuninHoshin');
  assert.equal(sdkMod.TorrentPeerSync.apiName, 'TorrentPeerSync');
  assert.equal(sdkMod.LeakEvent.apiName, 'LeakEvent');
  assert.equal(sdkMod.LeakActor.apiName, 'LeakActor');
  assert.equal(sdkMod.LeakAnalysis.apiName, 'LeakAnalysis');
  assert.equal(sdkMod.torokuLeakAnalysis.unsanitizedApiName, 'toroku-leak-analysis');
  assert.equal(sdkMod.LeakDomain.apiName, 'LeakDomain');
  assert.equal(sdkMod.torokuLeakActor.unsanitizedApiName, 'toroku-leak-actor');
  assert.equal(sdkMod.torokuLeakDomain.unsanitizedApiName, 'toroku-leak-domain');
  assert.equal(sdkMod.WatchProbe.apiName, 'WatchProbe');
  assert.equal(sdkMod.LeakAlert.apiName, 'LeakAlert');
  assert.equal(sdkMod.torokuLeakEvent.unsanitizedApiName, 'toroku-leak-event');
  assert.equal(sdkMod.torokuWatchProbe.unsanitizedApiName, 'toroku-watch-probe');
  assert.equal(sdkMod.torokuLeakAlert.unsanitizedApiName, 'toroku-leak-alert');
  assert.equal(sdkMod.torokuTorrentPeerSync.apiName, 'torokuTorrentPeerSync');
  assert.equal(sdkMod.torokuTorrentPeerSync.unsanitizedApiName, 'toroku-torrent-peer-sync');
  assert.equal(sdkMod.torokuKensakuBun.apiName, 'torokuKensakuBun');
  assert.equal(sdkMod.torokuKensakuBun.unsanitizedApiName, 'toroku-kensaku-bun');
  assert.equal(sdkMod.torokuKirokuDanmen.apiName, 'torokuKirokuDanmen');
  assert.equal(sdkMod.torokuKirokuDanmen.unsanitizedApiName, 'toroku-kiroku-danmen');
  assert.equal(sdkMod.koushinHozenKisei.apiName, 'koushinHozenKisei');
  assert.equal(sdkMod.koushinHozenKisei.unsanitizedApiName, 'koushin-hozen-kisei');
  assert.equal(sdkMod.kakuninHoshinKiroku.apiName, 'kakuninHoshinKiroku');
  assert.equal(sdkMod.kakuninHoshinKiroku.unsanitizedApiName, 'kakunin-hoshin-kiroku');
  assert.equal(YATAVERSE_PLANE_ONTOLOGY_RID, 'ri.ontology.yataverse.ontology.yataverse-plane');
});

test('evaluateConfirmationPolicy is deterministic and fail-closed across all tiers', () => {
  const oneClick = evaluateConfirmationPolicy({
    sosaApiName: 'toroku-kensaku-bun',
    reversibility: 'reversible',
    impactScope: 'single-record',
    externalEgress: false,
    containsPersonalData: false,
  });
  assert.equal(oneClick.tier, '1-click');
  assert.equal(oneClick.allowed, true);
  assert.equal(oneClick.requiresOwner, false);

  const modalWorkspace = evaluateConfirmationPolicy({
    sosaApiName: 'koushin-hozen-kisei',
    reversibility: 'reversible',
    impactScope: 'workspace',
    externalEgress: false,
    containsPersonalData: false,
  });
  assert.equal(modalWorkspace.tier, 'modal');
  assert.equal(modalWorkspace.allowed, true);
  assert.equal(modalWorkspace.requiresOwner, false);

  const modalEgress = evaluateConfirmationPolicy({
    sosaApiName: 'export-egress',
    reversibility: 'reversible',
    impactScope: 'single-record',
    externalEgress: true,
    containsPersonalData: false,
  });
  assert.equal(modalEgress.tier, 'modal');
  assert.equal(modalEgress.allowed, true);
  assert.equal(modalEgress.requiresOwner, false);

  const hostIrreversible = evaluateConfirmationPolicy({
    sosaApiName: 'kakunin-hoshin-kiroku',
    reversibility: 'irreversible',
    impactScope: 'single-record',
    externalEgress: false,
    containsPersonalData: false,
  });
  assert.equal(hostIrreversible.tier, 'host-confirm');
  assert.equal(hostIrreversible.allowed, true);
  assert.equal(hostIrreversible.requiresOwner, true);

  const hostPii = evaluateConfirmationPolicy({
    sosaApiName: 'read-pii',
    reversibility: 'reversible',
    impactScope: 'single-record',
    externalEgress: false,
    containsPersonalData: true,
  });
  assert.equal(hostPii.tier, 'host-confirm');
  assert.equal(hostPii.requiresOwner, true);

  const blockedExternalOrg = evaluateConfirmationPolicy({
    sosaApiName: 'external-op',
    reversibility: 'reversible',
    impactScope: 'external-org',
    externalEgress: false,
    containsPersonalData: false,
  });
  assert.equal(blockedExternalOrg.tier, 'blocked');
  assert.equal(blockedExternalOrg.allowed, false);
  assert.equal(blockedExternalOrg.requiresOwner, true);

  const blockedUntrusted = evaluateConfirmationPolicy({
    sosaApiName: 'untrusted-origin-op',
    reversibility: 'reversible',
    impactScope: 'public-read',
    externalEgress: false,
    containsPersonalData: false,
    originTrusted: false,
  });
  assert.equal(blockedUntrusted.tier, 'blocked');
  assert.equal(blockedUntrusted.allowed, false);

  const blockedInvalid = evaluateConfirmationPolicy({
    sosaApiName: '   ',
    reversibility: 'reversible',
    impactScope: 'single-record',
    externalEgress: false,
    containsPersonalData: false,
  });
  assert.equal(blockedInvalid.tier, 'blocked');
  assert.equal(blockedInvalid.allowed, false);
  assert.ok(YATAVERSE_ACTION_CONFIRMATION_POLICIES['toroku-kensaku-bun']);
});

test('YataverseOntologySqlAdapter enforces URL modes, allowlisted SQL builder, Arrow IPC decode, and zero silent fallback', async () => {
  // 1. Base URL validation: remote mode strictly HTTPS, zero silent loopback fallback.
  assert.equal(resolveYataverseBaseUrl(undefined, 'remote-yataverse'), 'https://yataverse.com');
  assert.throws(() => resolveYataverseBaseUrl('http://127.0.0.1:8788', 'remote-yataverse'), /https:\/\//);
  assert.throws(() => resolveYataverseBaseUrl('http://yataverse.com', 'remote-yataverse'), /https:\/\//);
  assert.equal(resolveYataverseBaseUrl('http://127.0.0.1:18923', 'loopback-explicit'), 'http://127.0.0.1:18923');
  assert.throws(() => resolveYataverseBaseUrl('http://evil.example', 'loopback-explicit'), /Explicit loopback mode/);

  // 2. Allowlisted SQL builder + injection blocking.
  const built = buildAllowlistedSelectQuery({
    table: 'KirokuDanmen',
    columns: ['danmenId', 'hokankoStatus', 'jijitsuSu'],
    filterColumn: 'hokankoStatus',
    filterOperator: '=',
    filterValue: 'verified',
    limit: 10,
  });
  assert.equal(
    built.parameterizedSql,
    'SELECT danmenId, hokankoStatus, jijitsuSu FROM KirokuDanmen WHERE hokankoStatus = :filter_val LIMIT 10',
  );
  assert.equal(
    built.parameterizedV2Sql,
    'SELECT danmenId, hokankoStatus, jijitsuSu FROM KirokuDanmen WHERE hokankoStatus = @filter_val LIMIT 10',
  );
  assert.equal(
    built.literalSql,
    "SELECT danmenId, hokankoStatus, jijitsuSu FROM KirokuDanmen WHERE hokankoStatus = 'verified' LIMIT 10",
  );
  assert.deepEqual(built.foundryParameters, { filter_val: { type: 'string', value: 'verified' } });
  assert.deepEqual(built.v2Params, { filter_val: 'verified' });

  assert.throws(() => buildAllowlistedSelectQuery({ table: 'users; DROP TABLE tender', columns: ['id'] }), YataverseSqlError);
  assert.throws(() => buildAllowlistedSelectQuery({ table: 'tender', columns: ['secret_col'] }), YataverseSqlError);
  assert.throws(
    () => buildAllowlistedSelectQuery({ table: 'tender', columns: ['id'], filterColumn: 'status', filterOperator: 'LIKE' as any, filterValue: 'a' }),
    YataverseSqlError,
  );
  for (const badSql of [
    'SELECT * FROM tender; DROP TABLE tender',
    'SELECT * FROM tender -- comment',
    'SELECT * FROM tender /* block */',
    'SELECT id FROM tender UNION SELECT id FROM agency',
    'DELETE FROM tender',
    'INSERT INTO tender VALUES (1)',
    '   ',
  ]) {
    assert.throws(() => assertReadOnlySql(badSql), YataverseSqlError, badSql);
  }

  // 3. Arrow IPC browser decoder round-trip.
  const arrowBytes = encodeArrowIpcStream({
    columns: ['id', 'count', 'ratio', 'active', 'amount', 'day', 'ts', 'empty'],
    columnTypes: new Map<string, any>([
      ['id', 'Utf8'],
      ['count', 'Int32'],
      ['ratio', 'Float64'],
      ['active', 'Bool'],
      ['amount', { kind: 'Decimal', precision: 18, scale: 2 }],
      ['day', 'Date32'],
      ['ts', 'TimestampMicrosecond'],
      ['empty', 'Null'],
    ]),
    rows: [
      {
        id: 'row-1',
        count: 42,
        ratio: 0.75,
        active: true,
        amount: new SqlDecimal(12345n, { kind: 'Decimal', precision: 18, scale: 2 }),
        day: '2026-12-16',
        ts: parseSqlTimestamp('2026-12-16T00:00:00.123000Z', 'TimestampMicrosecond')!,
        empty: null,
      },
    ],
  });
  const decoded = decodeArrowIpcStreamBrowser(arrowBytes);
  assert.deepEqual(decoded.columns, ['id', 'count', 'ratio', 'active', 'amount', 'day', 'ts', 'empty']);
  assert.equal(decoded.rowCount, 1);
  assert.equal(decoded.rows[0].id, 'row-1');
  assert.equal(decoded.rows[0].count, 42);
  assert.equal(decoded.rows[0].active, true);
  assert.equal(decoded.rows[0].amount, '123.45');
  assert.equal(decoded.rows[0].day, '2026-12-16');
  assert.equal(decoded.rows[0].empty, null);

  // 4. Fail-closed errors (never silent fallback on missing token or HTTP 500).
  const unauthedAdapter = new YataverseOntologySqlAdapter({
    baseUrl: 'https://yataverse.com',
    runtimeMode: 'remote-yataverse',
    fetchImpl: async () => new Response(JSON.stringify({ ok: false, error: 'upstream-down' }), { status: 500 }),
  });
  await assert.rejects(
    () => unauthedAdapter.executeOntologySql({ query: 'SELECT * FROM KirokuDanmen' }),
    (err: any) => err instanceof YataverseSqlError && err.code === 'missing-bearer-token',
  );
  await assert.rejects(
    () => unauthedAdapter.queryOntologySqlV1({ query: 'SELECT * FROM tender' }),
    (err: any) => err instanceof YataverseSqlError && err.status === 500,
  );
});

test('YataverseWorkbenchApp renders live @osdk/react-components, all 6 hooks, ConfirmationPolicy & Ontology SQL cross-origin', async () => {
  const model = JSON.parse(readFileSync(path.join(root, 'ontology/yataverse-plane/yataverse-model.json'), 'utf8'));
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  const store = server.stores.get('yataverse-plane')!;
  store.replaceAll({
    KirokuDanmen: [
      {
        danmenId: 'danmen-1',
        basisCid: 'bafyreid5qi5tiw2kwpj6swqo4ouqbif3ndanmdnv4bqufx5i7hpyyx42vm',
        hyodai: 'Primary Twin Snapshot',
        sobaKind: 'snapshot-v1',
        jijitsuSu: 120,
        quadSu: 48,
        kakoShoyusha: 'network-awai',
        hokankoStatus: 'verified',
        shomeiKensho: true,
        torokuJikoku: '2026-12-16T00:00:00.000Z',
      },
      {
        danmenId: 'danmen-2',
        basisCid: 'bafyreigpvi5nvdkxjomaodfybkkwu4qhrvi4vr2xanwuzspj7a6e2wrj5y',
        hyodai: 'CARv2 Range Pack',
        sobaKind: 'snapshot-v2',
        jijitsuSu: 256,
        quadSu: 64,
        kakoShoyusha: 'cloud-itonami',
        hokankoStatus: 'pinned',
        shomeiKensho: true,
        torokuJikoku: '2026-12-16T01:00:00.000Z',
      },
    ],
    KirokuShomei: [
      {
        shomeiId: 'shomei-1',
        danmenId: 'danmen-1',
        receiptCid: 'bafyreib2receiptcid000000000000000000000000000000000000001',
        kagiEpoch: 1,
        shomeiSha: 'did:web:yataverse.com',
        kenshoKekka: 'valid',
        hakkoJikoku: '2026-12-16T00:01:00.000Z',
      },
    ],
    KensakuBun: [
      {
        bunId: 'bun-1',
        danmenId: 'danmen-1',
        hyodai: 'Count Tenders',
        sqlBun: 'SELECT COUNT(*) AS cnt FROM tender',
        keiroKind: 'ontologySql',
        saigoGyoSu: 1,
        jikkoJikoku: '2026-12-16T00:02:00.000Z',
      },
    ],
    HozenKisei: [
      {
        kiseiId: 'kisei-1',
        danmenId: 'danmen-1',
        kiseiKind: 'compliance-lock',
        kanryoJikoku: '2027-01-01T00:00:00.000Z',
        kagiMode: 'COMPLIANCE',
        kokaStatus: 'active',
      },
    ],
  });

  const workerDeps = { fetchImpl: fakeStore().fetchImpl, now: NOW };
  const pageFetch = globalThis.fetch;
  const hybridFetch: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    // Forward /ontology/* to real Worker handler (cross-origin rules enforced!).
    if (url.pathname === '/ontology/sql' || url.pathname.startsWith('/ontology/v2/')) {
      const forwarded = new Request(`https://yataverse.com${url.pathname}${url.search}`, {
        method: req.method,
        headers: { ...Object.fromEntries(req.headers.entries()), origin: PAGE_ORIGIN },
        body: req.method === 'POST' ? await req.text() : undefined,
      });
      return workerHandle(forwarded, ENV, workerDeps);
    }
    // Forward /api/v2/* to cross-origin loopback OSDK server through happy-dom fetch (real CORS preflight).
    return pageFetch(input, init);
  };

  assert.notEqual(new URL(server.url).origin, PAGE_ORIGIN);

  const container = document.createElement('div');
  document.body.appendChild(container);
  const rootHandle = createRoot(container);

  try {
    await act(async () => {
      rootHandle.render(
        h(YataverseWorkbenchApp, {
          baseUrl: server.url,
          runtimeMode: 'loopback-explicit',
          initialToken: token,
          initialTab: 'daicho',
          fetchImpl: hybridFetch,
        }),
      );
    });

    // 1. Verify Daicho tab: FilterList + ObjectTable + Aggregation + Inspector (useOsdkObject + useLinks).
    await until(() => /Primary Twin Snapshot/.test(container.textContent ?? ''), 'ObjectTable rows', 8000);
    await until(() => /verified/.test(container.textContent ?? '') && /pinned/.test(container.textContent ?? ''), 'FilterList & KPI counts', 8000);
    await until(() => /shomei-1/.test(container.textContent ?? '') && /bun-1/.test(container.textContent ?? ''), 'useLinks receipts & saved queries', 8000);

    // 2. Switch to Ontology SQL Workbench tab & run POST /ontology/sql + POST /api/v2/sqlQueries/executeOntology.
    const sqlTabBtn = [...container.querySelectorAll('[role="tab"]')].find((el) => /Ontology SQL Workbench/.test(el.textContent ?? ''));
    assert.ok(sqlTabBtn, 'SQL tab button');
    await act(async () => {
      sqlTabBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await until(() => /Yataverse Ontology SQL Workbench/.test(container.textContent ?? ''), 'SQL Workbench panel');

    const runBtn = [...container.querySelectorAll('button')].find((el) => /Run Read-Only SQL/.test(el.textContent ?? ''));
    assert.ok(runBtn, 'Run SQL button');
    await act(async () => {
      runBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await until(() => /\/ontology\/sql/.test(container.textContent ?? '') && /Rows:\s*2/.test(container.textContent ?? ''), 'seeded /ontology/sql result', 8000);

    // Run Foundry v2 executeOntology preset (Arrow IPC from startOsdkServer!).
    const foundryPresetBtn = [...container.querySelectorAll('button')].find((el) => /executeOntology/.test(el.textContent ?? ''));
    assert.ok(foundryPresetBtn);
    await act(async () => {
      foundryPresetBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      const btn = [...container.querySelectorAll('button')].find((el) => /Run Read-Only SQL/.test(el.textContent ?? ''));
      btn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await until(() => /Primary Twin Snapshot/.test(container.textContent ?? '') && /CARv2 Range Pack/.test(container.textContent ?? ''), 'executeOntology Arrow IPC rows', 8000);

    // Save current query via useOsdkAction(torokuKensakuBun).
    const saveBunBtn = [...container.querySelectorAll('button')].find((el) => /Save as KensakuBun/.test(el.textContent ?? ''));
    assert.ok(saveBunBtn);
    await act(async () => {
      saveBunBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await until(() => /Saved KensakuBun/.test(container.textContent ?? ''), 'useOsdkAction save confirmation', 8000);
    assert.equal(store.all('KensakuBun').length, 2);

    // 3. Switch to Action & Confirmation Gate tab & verify ConfirmationPolicy + ActionForm.
    const actionsTabBtn = [...container.querySelectorAll('[role="tab"]')].find((el) => /Action & Confirmation Gate/.test(el.textContent ?? ''));
    assert.ok(actionsTabBtn);
    await act(async () => {
      actionsTabBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await until(() => /Tier:\s*1-click/.test(container.textContent ?? ''), '1-click tier badge');
    await until(() => [...container.querySelectorAll('button')].some((b) => /submit/i.test(b.textContent ?? '')), 'ActionForm submit button', 8000);

    // Switch to Schema & Policy tab & verify useOsdkMetadata finishes loading all 5 ObjectTypes.
    const metaTabBtn = [...container.querySelectorAll('[role="tab"]')].find((el) => /Schema & Policy/.test(el.textContent ?? ''));
    assert.ok(metaTabBtn);
    await act(async () => {
      metaTabBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await until(() => /10 properties, 5 links/.test(container.textContent ?? ''), 'useOsdkMetadata properties & links', 8000);
    await until(() => !/Loading\.\.\./.test(container.textContent ?? ''), 'all metadata fetches settled', 8000);
  } finally {
    await act(async () => {
      rootHandle.unmount();
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    container.remove();
    await server.close();
  }
});

test('static hygiene: zero dangerouslySetInnerHTML and zero .sh or .mjs files in new modules', async () => {
  const webFiles = listFilesRecursive(path.join(root, 'web')).filter((p) => !p.includes(`${path.sep}dist${path.sep}`));
  const webAuthoredFiles = [
    ...listFilesRecursive(path.join(root, 'web/src')),
    ...listFilesRecursive(path.join(root, 'web/scripts')),
  ];
  const ontologyFiles = listFilesRecursive(path.join(root, 'ontology/yataverse-plane'));
  const sdkFiles = listFilesRecursive(path.join(root, 'osdk/generated/yataverse-plane'));

  for (const file of [...webFiles, ...ontologyFiles, ...sdkFiles]) {
    assert.ok(!file.endsWith('.sh') && !file.endsWith('.mjs'), `Forbidden .sh/.mjs file: ${file}`);
  }
  for (const file of webAuthoredFiles) {
    if (file.endsWith('.ts') || file.endsWith('.tsx') || file.endsWith('.mts')) {
      const content = readFileSync(file, 'utf8');
      assert.equal(content.includes('dangerouslySetInnerHTML'), false, `dangerouslySetInnerHTML found in ${file}`);
    }
  }
  const generatedAssetsPath = path.join(root, 'web/generated/workbench-assets.generated.mts');
  assert.ok(existsSync(generatedAssetsPath), 'web/generated/workbench-assets.generated.mts must exist');
  const assets = await import('../../web/generated/workbench-assets.generated.mts');
  assert.equal(typeof assets.WORKBENCH_HTML, 'string');
  assert.ok(assets.WORKBENCH_HTML.includes('<div id="yataverse-root"></div>'));
  assert.ok(assets.WORKBENCH_JS.length > 1000);
  assert.ok(assets.WORKBENCH_CSS.length > 1000);
});
