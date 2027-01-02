import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  APP_STORE_SYNC_SCHEMA,
  APP_STORE_SYNC_SQL_QUERIES,
  appStoreSyncDesignDecision,
  assertSafeUpstreamUrl,
  buildAppStoreSyncOntologySnapshot,
  buildAppStoreSyncSnapshot,
  buildUnmeasuredSnapshot,
  executeAppStoreSyncSql,
  parseCatalogEnvelope,
  parseCatalogJavaAllowlist,
  parseItonamiSitesHtml,
  parseMarketplaceJson,
  parseOpenBusinessJson,
  parsePointerEnvelope,
  parsePublicBotAppProfilesJson,
  parseStoreSiteHtml,
  parseStoreSiteManifest,
  validateAppStoreSyncSnapshot,
  validateAppStoreSyncSql,
} from '../ontology/app-store-sync/app-store-sync.mts';
import {
  SEEDED_APP_STORE_SYNC_BASIS_CID,
  SEEDED_APP_STORE_SYNC_SNAPSHOT,
} from '../ontology/app-store-sync/latest-snapshot.generated.mts';
import { recomputeDesignDecisionFor } from '../ontology/position-map/position-map.mts';
import { emitTriggerSpec } from '../scripts/app-store-sync.mts';
import { rawCid } from '../src/cid.mts';
import { handle } from '../worker/src/index.mts';
import { ENV, NOW, TOKEN, fakeStore } from './worker-fixtures.mts';

function sha256Hex(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

const SAMPLE_SITES_HTML = `
<section class="org-card">
  <h2>app</h2><span class="status">provisioning</span>
  <ul class="repo-list">
    <li><a href="https://itonami.cloud/app/shirohan/"><span class="repo-name">shirohan</span><span class="repo-title">shirohan</span></a><div class="routes"><a href="https://itonami.cloud/sites/app/shirohan/"><span class="repo-title">Copy</span></a></div></li>
    <li><a href="https://itonami.cloud/app/inkan/"><span class="repo-name">inkan</span><span class="repo-title">inkan</span></a></li>
  </ul>
</section>
<section class="org-card">
  <h2>cloud-itonami</h2><span class="status">live</span>
  <ul class="repo-list">
    <li><a href="https://itonami.cloud/cloud-itonami/shirohan/"><span class="repo-name">shirohan</span><span class="repo-title">shirohan</span></a><div class="routes"><a href="https://cloud-itonami.itonami.cloud/shirohan/">app</a></div></li>
    <li><a href="https://itonami.cloud/cloud-itonami/cloud-itonami-isic-7810/"><span class="repo-name">cloud-itonami-isic-7810</span><span class="repo-title">Hiring</span></a><div class="routes"><a href="https://cloud-itonami.itonami.cloud/cloud-itonami-isic-7810/">app</a></div></li>
    <li><a href="https://itonami.cloud/cloud-itonami/os/"><span class="repo-name">os</span><span class="repo-title">os</span></a></li>
  </ul>
</section>
<section class="org-card">
  <h2>kotoba-lang</h2><span class="status">provisioning</span>
  <ul class="repo-list">
    <li><a href="https://itonami.cloud/kotoba-lang/kami-app-daw/"><span class="repo-name">kami-app-daw</span><span class="repo-title">KAMI DAW</span></a></li>
  </ul>
</section>`;

const SAMPLE_MARKETPLACE = {
  ok: true,
  entries: [
    { id: '1313', name: 'Finishing of textiles', repo: 'https://github.com/cloud-itonami/cloud-itonami-isic-1313', demo: 'https://cloud-itonami.github.io/cloud-itonami-isic-1313/', family: 'isic' },
    { id: '6611', name: 'Administration of financial markets', repo: 'https://github.com/cloud-itonami/cloud-itonami-isic-6611', demo: 'https://cloud-itonami.github.io/cloud-itonami-isic-6611/', family: 'isic' },
    { id: '7810', name: 'Community Employment Agency', repo: 'https://github.com/cloud-itonami/cloud-itonami-isic-7810', demo: 'https://cloud-itonami.github.io/cloud-itonami-isic-7810/', family: 'isic' },
    { id: '2641', name: 'Authors and Related Writers', repo: 'https://github.com/cloud-itonami/cloud-itonami-isco-2641', demo: 'https://cloud-itonami.github.io/cloud-itonami-isco-2641/', family: 'isco' },
    { id: '2143', name: 'Environmental Engineers', repo: 'cloud-itonami-isco-2143', demo: 'https://cloud-itonami.github.io/cloud-itonami-isco-2143/', family: 'isco' },
  ],
};

const SAMPLE_OPEN_BUSINESS = {
  ok: true,
  blueprints: [
    { id: 'cloud-itonami-3512', isicRev5: '3512', repo: 'https://github.com/gftdcojp/cloud-itonami-3512', path: '/gftdcojp/cloud-itonami-3512' },
    { id: 'cloud-itonami-isic-7810', isicRev5: '7810', repo: 'https://github.com/cloud-itonami/cloud-itonami-isic-7810', console: 'https://cloud-itonami.github.io/cloud-itonami-isic-7810/' },
  ],
};

const SAMPLE_BOT_PROFILES = {
  profiles: [
    { id: 'honne', accessUrl: 'https://honne.pds.yataverse.com/', verificationAndSlo: { state: 'observed' } },
    { id: 'manimani-bots', accessUrl: '/bots/', verificationAndSlo: { state: 'unmeasured' } },
  ],
};

const SAMPLE_CATALOG_RAW = JSON.stringify({
  schema: 'itonami.store.bundled.v1',
  revision: 115,
  expiresAt: Math.floor(Date.parse('2027-01-15T16:34:45.000Z') / 1000),
  apps: [
    { id: 'network.itonami.shirohan', name: 'Shirohan', description: 'Plate separation', versionName: '0.1.0', versionCode: 1, artifacts: [{ platform: 'android', kind: 'apk', sha256: 'aa'.repeat(32), signerSha256: 'bb'.repeat(32) }] },
    { id: 'network.itonami.hiring', name: 'Hiring', description: 'Draft hiring', versionName: '0.1.1', versionCode: 1001, artifacts: [{ platform: 'android', kind: 'apk', sha256: 'cc'.repeat(32), signerSha256: 'bb'.repeat(32) }] },
    { id: 'network.itonami.torihiki', name: 'Torihiki', description: 'Exchange', versionName: '0.1.0', versionCode: 1, artifacts: [{ platform: 'android', kind: 'apk', sha256: 'dd'.repeat(32), signerSha256: 'bb'.repeat(32) }] },
    { id: 'network.itonami.torihiki.bot', name: 'Torihiki Bot', description: '市場運営 bot（ISIC 6611）', versionName: '0.1.0', versionCode: 1000, artifacts: [{ platform: 'android', kind: 'apk', sha256: 'ee'.repeat(32), signerSha256: 'bb'.repeat(32) }] },
    { id: 'network.itonami.isco2641', name: 'Writing', description: 'Writing practice', versionName: '0.1.0', versionCode: 1000, artifacts: [{ platform: 'android', kind: 'apk', sha256: 'ff'.repeat(32), signerSha256: '11'.repeat(32) }] },
    { id: 'network.itonami.yotei', name: 'Yotei（引き継ぎ）', description: '新しい Yotei（network.awai.yotei）に引き継ぎ', versionName: '0.3.0', versionCode: 3000, artifacts: [{ platform: 'android', kind: 'apk', sha256: '12'.repeat(32), signerSha256: 'bb'.repeat(32) }] },
    { id: 'network.awai.yotei', name: 'Yotei', description: 'Calendar', versionName: '0.3.0', versionCode: 3000, artifacts: [{ platform: 'android', kind: 'apk', sha256: '34'.repeat(32), signerSha256: 'bb'.repeat(32) }] },
    { id: 'network.awai.drive', name: 'Hozon（引き継ぎ）', description: '旧アプリ ID（network.awai.drive）を新しい Hozon（network.awai.hozon）に引き継ぎ', versionName: '0.2.0', versionCode: 2000, artifacts: [{ platform: 'android', kind: 'apk', sha256: '56'.repeat(32), signerSha256: 'bb'.repeat(32) }] },
    { id: 'network.awai.hozon', name: 'Hozon', description: 'Files', versionName: '0.2.0', versionCode: 2000, artifacts: [{ platform: 'android', kind: 'apk', sha256: '78'.repeat(32), signerSha256: 'bb'.repeat(32) }] },
    { id: 'network.itonami.deai', name: 'Deai', description: 'Local only', versionName: '0.1.0', versionCode: 1000, artifacts: [{ platform: 'android', kind: 'apk', sha256: '9a'.repeat(32), signerSha256: 'bb'.repeat(32) }] },
  ],
});

const SAMPLE_CATALOG_ENVELOPE_TEXT = JSON.stringify({ raw: SAMPLE_CATALOG_RAW, signature: 'sig' });
const SAMPLE_CATALOG_SHA256 = sha256Hex(SAMPLE_CATALOG_ENVELOPE_TEXT);

const SAMPLE_POINTER_ENVELOPE = {
  raw: JSON.stringify({
    schema: 'itonami.store.latest.v1',
    sequence: 6,
    issuedAt: Math.floor(Date.parse('2026-12-16T16:34:45.000Z') / 1000),
    expiresAt: Math.floor(Date.parse('2027-01-15T16:34:45.000Z') / 1000),
    pins: {
      revision: '2590326abdb850a4b2764c9825126afe0a8061a1',
      catalog: {
        url: 'https://raw.githubusercontent.com/network-awai/awai-os/2590326abdb850a4b2764c9825126afe0a8061a1/store/distribution/dev-20261217-r115/catalog-envelope.json',
        sha256: SAMPLE_CATALOG_SHA256,
        maxBytes: 15318,
      },
      apks: {},
    },
  }),
  signature: 'sig',
};

const SAMPLE_LIVE_MANIFEST = {
  schema: 'awai.store-site.v1',
  pointerSequence: 3,
  catalogRevision: 109,
  sourceRevision: '5095b5c2b3cbe20f46315dd5f03780b8088844c9',
  signer: '2507930b6c21b3c1cd0655527227dba75772096eff85e887bfcce2fb25b49b29',
  development: true,
  apps: [
    { id: 'network.itonami.shirohan', versionCode: 1, sha256: 'aa'.repeat(32), url: 'https://raw.githubusercontent.com/network-awai/awai-os/5095/shirohan.apk' },
    { id: 'network.itonami.yotei', versionCode: 2001, sha256: '00'.repeat(32), url: 'https://raw.githubusercontent.com/network-awai/awai-os/5095/yotei.apk' },
  ],
};

const SAMPLE_STORE_HTML = '<dt>署名つきの最新 pointer</dt><dd>sequence 3、2026-12-21 まで有効</dd>';

const SAMPLE_CATALOG_JAVA = `
public final class Catalog {
    public static final java.util.List<String> LOCAL_APPS = java.util.Collections.unmodifiableList(java.util.Arrays.asList(
            "ki", "shirohan"));
    public static String assetFor(String id) throws SecurityException {
        if (STORE_PACKAGE.equals(id)) return "packages/itonami-store.apk";
        if ("network.itonami.soudan".equals(id)) return "packages/soudan.apk";
        if ("network.itonami.bengoshi".equals(id)) return "packages/bengoshi.apk";
        if ("network.itonami.shirohan".equals(id)) return "packages/shirohan.apk";
        return "";
    }
    public static String onlineFileFor(String id) { return ""; }
}`;

test('AWAI-3758 SSRF guard enforces HTTPS-only allowlisted hosts and blocks private/metadata/gftd targets', () => {
  assert.equal(assertSafeUpstreamUrl('https://itonami.cloud/sites/').hostname, 'itonami.cloud');
  assert.equal(assertSafeUpstreamUrl('https://store.itonami.app/site-manifest.json').hostname, 'store.itonami.app');
  assert.equal(assertSafeUpstreamUrl('https://raw.githubusercontent.com/network-awai/awai-os/main/store/latest/pointer-envelope.json').hostname, 'raw.githubusercontent.com');
  for (const bad of [
    'http://itonami.cloud/sites/',
    'file:///etc/passwd',
    'https://127.0.0.1/',
    'https://169.254.169.254/latest/meta-data/',
    'https://localhost/api',
    'https://user:pass@itonami.cloud/sites/',
    'https://evil.example/data.json',
    'https://api.gftd.jp/write',
    'https://[::1]/',
  ]) {
    assert.throws(() => assertSafeUpstreamUrl(bad), bad);
  }
});

test('AWAI-3758 parsers handle HTML/JSON/Catalog.java and fail closed on catalog SHA-256 mismatch', () => {
  const nowIso = '2026-12-24T12:00:00.000Z';
  const sites = parseItonamiSitesHtml(SAMPLE_SITES_HTML, nowIso);
  assert.equal(sites.length, 6);
  assert.ok(sites.some((s) => s.site_key === 'app/shirohan' && s.classification_code === '1313'));
  assert.ok(sites.some((s) => s.site_key === 'cloud-itonami/shirohan' && s.classification_code === '1313'));
  assert.ok(sites.some((s) => s.site_key === 'cloud-itonami/cloud-itonami-isic-7810' && s.classification_code === '7810'));

  const market = parseMarketplaceJson(SAMPLE_MARKETPLACE, nowIso);
  assert.equal(market.length, 5);
  assert.ok(market.some((m) => m.site_key === 'cloud-itonami/cloud-itonami-isco-2143' && m.classification_code === '2143'));

  const openBiz = parseOpenBusinessJson(SAMPLE_OPEN_BUSINESS, nowIso);
  assert.equal(openBiz.length, 2);
  assert.equal(openBiz[0]!.status, 'blueprint-readonly');

  const bots = parsePublicBotAppProfilesJson(SAMPLE_BOT_PROFILES, nowIso);
  assert.equal(bots.length, 2);
  assert.equal(bots[1]!.app_url, 'https://itonami.cloud/bots/');

  const expiry = parseStoreSiteHtml(SAMPLE_STORE_HTML);
  assert.deepEqual(expiry, { pointerSequence: 3, expiresDate: '2026-12-21', expiresAt: '2026-12-21T23:59:59.000Z' });

  const catalog = parseCatalogEnvelope(SAMPLE_CATALOG_ENVELOPE_TEXT, SAMPLE_CATALOG_SHA256);
  assert.equal(catalog.revision, 115);
  assert.equal(catalog.apps.find((a) => a.id === 'network.itonami.yotei')?.handoverTargetId, 'network.awai.yotei');
  assert.equal(catalog.apps.find((a) => a.id === 'network.awai.drive')?.handoverTargetId, 'network.awai.hozon');
  assert.throws(() => parseCatalogEnvelope(SAMPLE_CATALOG_ENVELOPE_TEXT, '0'.repeat(64)), /catalog-sha256-mismatch/);

  const allowlist = parseCatalogJavaAllowlist(SAMPLE_CATALOG_JAVA);
  const pkgs = allowlist.map((a) => a.packageId);
  assert.ok(pkgs.includes('network.itonami.soudan'));
  assert.ok(pkgs.includes('network.itonami.bengoshi'));
  assert.ok(pkgs.includes('network.itonami.ki'));
});

test('AWAI-3758 deterministic correspondence, drift detection, in-sync, and fail-closed unmeasured mode', () => {
  const nowIso = '2026-12-24T12:00:00.000Z';
  const snap = buildAppStoreSyncSnapshot(
    {
      sitesEntries: parseItonamiSitesHtml(SAMPLE_SITES_HTML, nowIso),
      marketplaceEntries: parseMarketplaceJson(SAMPLE_MARKETPLACE, nowIso),
      openBusinessEntries: parseOpenBusinessJson(SAMPLE_OPEN_BUSINESS, nowIso),
      botProfileEntries: parsePublicBotAppProfilesJson(SAMPLE_BOT_PROFILES, nowIso),
      storeSiteManifest: parseStoreSiteManifest(SAMPLE_LIVE_MANIFEST),
      storeSiteExpiry: parseStoreSiteHtml(SAMPLE_STORE_HTML),
      repoPointerEnvelope: parsePointerEnvelope(SAMPLE_POINTER_ENVELOPE),
      repoCatalogEnvelope: parseCatalogEnvelope(SAMPLE_CATALOG_ENVELOPE_TEXT, SAMPLE_CATALOG_SHA256),
      repoCatalogSha256Verified: true,
      allowlistEntries: parseCatalogJavaAllowlist(SAMPLE_CATALOG_JAVA),
    },
    nowIso,
  );
  assert.deepEqual(validateAppStoreSyncSnapshot(snap), []);
  assert.equal(snap.schema, APP_STORE_SYNC_SCHEMA);
  assert.equal(snap.syncStatus, 'drift-detected');
  assert.equal(snap.storePointer.liveSiteRev, 109);
  assert.equal(snap.storePointer.repoCatalogRev, 115);
  assert.equal(snap.storePointer.catalogRevDelta, 6);
  assert.equal(snap.storePointer.pointerSeqDelta, 3);
  assert.equal(snap.storePointer.liveSiteExpired, true);
  assert.equal(snap.storePointer.repoPointerExpired, false);
  assert.ok((snap.storePointer.daysUntilExpiry ?? 0) > 0);
  assert.ok(snap.summary.staleStoreApps.includes('network.itonami.yotei'));
  assert.ok(snap.summary.staleStoreApps.includes('network.itonami.hiring'));

  const exact = snap.correspondences.filter((c) => c.relation_type === 'exact-match');
  assert.deepEqual(exact.map((c) => c.site_key).sort(), ['app/shirohan', 'cloud-itonami/shirohan']);
  assert.ok(exact.every((c) => c.package_id === 'network.itonami.shirohan' && c.classification_code === '1313'));

  const clsOnly = snap.correspondences.filter((c) => c.relation_type === 'classification-only');
  assert.ok(clsOnly.some((c) => c.package_id === 'network.itonami.hiring' && c.classification_code === '7810'));
  assert.ok(clsOnly.some((c) => c.package_id === 'network.itonami.torihiki' && c.classification_code === '6611'));
  assert.ok(clsOnly.some((c) => c.package_id === 'network.itonami.torihiki.bot' && c.classification_code === '6611'));
  assert.ok(clsOnly.some((c) => c.package_id === 'network.itonami.isco2641' && c.classification_code === '2641'));

  const handovers = snap.correspondences.filter((c) => c.relation_type === 'handover-pair');
  assert.deepEqual(handovers.map((c) => c.package_id).sort(), ['network.awai.drive', 'network.itonami.yotei']);

  const allowOnly = snap.correspondences.filter((c) => c.relation_type === 'allowlist-only');
  assert.ok(allowOnly.some((c) => c.package_id === 'network.itonami.soudan'));
  assert.ok(allowOnly.some((c) => c.package_id === 'network.itonami.bengoshi'));
  assert.ok(snap.storeCatalogApps.find((a) => a.package_id === 'network.itonami.soudan')?.is_allowlist_only);
  assert.ok(snap.storeCatalogApps.find((a) => a.package_id === 'network.itonami.bengoshi')?.is_allowlist_only);

  // In-sync synthetic case.
  const catalogParsed = parseCatalogEnvelope(SAMPLE_CATALOG_ENVELOPE_TEXT, SAMPLE_CATALOG_SHA256);
  const inSync = buildAppStoreSyncSnapshot(
    {
      storeSiteManifest: {
        pointerSequence: 6,
        catalogRevision: 115,
        sourceRevision: '2590326abdb850a4b2764c9825126afe0a8061a1',
        signer: 'bb'.repeat(32),
        development: false,
        apps: catalogParsed.apps.map((a) => ({ id: a.id, versionCode: a.versionCode, sha256: a.sha256 ?? '', url: 'https://raw.githubusercontent.com/x' })),
      },
      storeSiteExpiry: { pointerSequence: 6, expiresDate: '2027-01-15', expiresAt: '2027-01-15T16:34:45.000Z' },
      repoPointerEnvelope: parsePointerEnvelope(SAMPLE_POINTER_ENVELOPE),
      repoCatalogEnvelope: catalogParsed,
      repoCatalogSha256Verified: true,
    },
    nowIso,
  );
  assert.equal(inSync.syncStatus, 'in-sync');
  assert.equal(inSync.summary.staleStoreApps.length, 0);

  // Fail-closed unmeasured mode when required upstreams are absent.
  const unmeasured = buildUnmeasuredSnapshot('upstream-timeout', nowIso);
  assert.equal(unmeasured.syncStatus, 'unmeasured');
  assert.equal(unmeasured.driftView.live_site_rev, null);
  assert.equal(unmeasured.driftView.repo_catalog_rev, null);
  assert.equal(unmeasured.driftView.live_site_expired, null);
  assert.equal(unmeasured.driftView.days_until_expiry, null);
  assert.equal(unmeasured.unmeasuredReason, 'upstream-timeout');
});

test('AWAI-3758 real seeded snapshot invariants and Ontology SQL queries', async () => {
  assert.deepEqual(validateAppStoreSyncSnapshot(SEEDED_APP_STORE_SYNC_SNAPSHOT), []);
  assert.equal(SEEDED_APP_STORE_SYNC_SNAPSHOT.syncStatus, 'in-sync');
  assert.equal(SEEDED_APP_STORE_SYNC_SNAPSHOT.summary.cloudSitesFaceCount, 70);
  assert.equal(SEEDED_APP_STORE_SYNC_SNAPSHOT.summary.cloudSitesUniqueRepoCount, 67);
  assert.equal(SEEDED_APP_STORE_SYNC_SNAPSHOT.summary.marketplaceEntryCount, 800);
  assert.equal(SEEDED_APP_STORE_SYNC_SNAPSHOT.summary.openBusinessBlueprintCount, 28);
  assert.equal(SEEDED_APP_STORE_SYNC_SNAPSHOT.summary.publicBotProfileCount, 12);
  assert.equal(SEEDED_APP_STORE_SYNC_SNAPSHOT.summary.storeShippedAppCount, 20);
  assert.equal(SEEDED_APP_STORE_SYNC_SNAPSHOT.summary.storeLiveSiteAppCount, 20);
  assert.equal(SEEDED_APP_STORE_SYNC_SNAPSHOT.r2Used, false);
  assert.equal(SEEDED_APP_STORE_SYNC_SNAPSHOT.fullTextBytesHeld, 0);
  assert.equal(SEEDED_APP_STORE_SYNC_SNAPSHOT.piiExcluded, true);

  const ontSnap = buildAppStoreSyncOntologySnapshot(SEEDED_APP_STORE_SYNC_SNAPSHOT);
  assert.equal(ontSnap.basisCid, SEEDED_APP_STORE_SYNC_BASIS_CID);

  const driftRes = executeAppStoreSyncSql(SEEDED_APP_STORE_SYNC_SNAPSHOT, APP_STORE_SYNC_SQL_QUERIES.driftSummary);
  assert.equal(driftRes.rowCount, 1);
  assert.equal(driftRes.rows[0].live_site_rev, 118);
  assert.equal(driftRes.rows[0].repo_catalog_rev, 118);
  assert.equal(driftRes.rows[0].live_site_expired, false);
  assert.equal(driftRes.rows[0].repo_pointer_expired, false);
  assert.equal(driftRes.rows[0].exact_match_count, 3);

  const aliasRes = executeAppStoreSyncSql(SEEDED_APP_STORE_SYNC_SNAPSHOT, 'SELECT package_id FROM StoreCatalogApp WHERE is_allowlist_only = TRUE ORDER BY package_id');
  assert.ok(aliasRes.rows.some((r) => r.package_id === 'network.itonami.soudan'));
  assert.ok(aliasRes.rows.some((r) => r.package_id === 'network.itonami.bengoshi'));

  const joinRes = executeAppStoreSyncSql(SEEDED_APP_STORE_SYNC_SNAPSHOT, APP_STORE_SYNC_SQL_QUERIES.exactAndClassificationMatches);
  assert.equal(joinRes.rowCount, 8);

  const leakRe = /\b(?:AWAI|JUN|KOTOBA)-\d+\b|\b(?:gad|21mbp|7735hs)\b/i;
  const gijirokuSiteRes = executeAppStoreSyncSql(
    SEEDED_APP_STORE_SYNC_SNAPSHOT,
    "SELECT site_key, org, repo, repository_url, app_url, source_face FROM CloudSiteApp WHERE site_key = 'app/gijiroku'",
  );
  assert.equal(gijirokuSiteRes.rowCount, 1);
  assert.deepEqual(gijirokuSiteRes.rows[0], {
    site_key: 'app/gijiroku',
    org: 'app',
    repo: 'gijiroku',
    repository_url: 'https://itonami.cloud/app/gijiroku/',
    app_url: 'https://itonami.cloud/sites/app/gijiroku/',
    source_face: 'itonami.cloud/sites',
  });
  assert.equal(leakRe.test(JSON.stringify(gijirokuSiteRes.rows[0])), false);

  const gijirokuCorrRes = executeAppStoreSyncSql(
    SEEDED_APP_STORE_SYNC_SNAPSHOT,
    "SELECT mapping_id, relation_type, package_id, site_key, evidence_ref FROM AppCorrespondence WHERE mapping_id = 'cloud-only:app/gijiroku'",
  );
  assert.equal(gijirokuCorrRes.rowCount, 1);
  assert.deepEqual(gijirokuCorrRes.rows[0], {
    mapping_id: 'cloud-only:app/gijiroku',
    relation_type: 'cloud-only',
    package_id: null,
    site_key: 'app/gijiroku',
    evidence_ref: 'source=itonami.cloud/sites;no-store-match',
  });
  assert.equal(leakRe.test(JSON.stringify(gijirokuCorrRes.rows[0])), false);

  for (const badSql of [
    'DROP TABLE v_app_sync_drift',
    'DELETE FROM store_catalog_apps',
    'INSERT INTO cloud_site_apps VALUES (1)',
    'SELECT * FROM v_app_sync_drift; DROP TABLE store_catalog_apps',
    'SELECT * FROM secrets',
  ]) {
    assert.throws(() => validateAppStoreSyncSql(badSql), badSql);
  }

  // Verify direct POST /ontology/sql works against the DAG-CBOR snapshot stored in fakeStore.
  const s = fakeStore();
  for (const [cid, bytes] of ontSnap.blocks) s.objects.set(`ipld/${cid}`, bytes);
  const env = { ...ENV, MAX_BLOCK_BYTES: '16777216' };
  const directSql = await handle(
    new Request('https://yataverse.com/ontology/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cid: ontSnap.basisCid, query: 'SELECT live_site_rev, repo_catalog_rev FROM v_app_sync_drift' }),
    }),
    env,
    { fetchImpl: s.fetchImpl, now: NOW },
  );
  assert.equal(directSql.status, 200);
  const directBody = await directSql.json();
  assert.deepEqual(directBody.result.rows, [{ live_site_rev: 118, repo_catalog_rev: 118 }]);
});

test('AWAI-3758 Worker routes, CORS (store.itonami.app + itonami.cloud), B2 pointer round-trip, and DesignDecision', async () => {
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  // GET & HEAD /api/v1/app-store-sync with both allowed origins.
  for (const origin of ['https://store.itonami.app', 'https://itonami.cloud']) {
    const opt = await handle(
      new Request('https://yataverse.com/api/v1/app-store-sync', {
        method: 'OPTIONS',
        headers: { origin, 'access-control-request-method': 'GET' },
      }),
      ENV,
      deps,
    );
    assert.equal(opt.status, 204, origin);
    assert.equal(opt.headers.get('access-control-allow-origin'), origin);
    assert.equal(opt.headers.get('access-control-allow-credentials'), null);

    const res = await handle(new Request('https://yataverse.com/api/v1/app-store-sync', { headers: { origin } }), ENV, deps);
    assert.equal(res.status, 200, origin);
    assert.equal(res.headers.get('access-control-allow-origin'), origin);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.schema, APP_STORE_SYNC_SCHEMA);
    assert.equal(body.syncStatus, 'in-sync');
    assert.equal(body.snapshotSource, 'seeded-verified');
    assert.equal(body.r2Used, false);

    const head = await handle(new Request('https://yataverse.com/api/v1/app-store-sync', { method: 'HEAD', headers: { origin } }), ENV, deps);
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  }

  // Unlisted / null origins fail closed with 403.
  for (const badOrigin of ['https://evil.example', 'null']) {
    const res = await handle(new Request('https://yataverse.com/api/v1/app-store-sync', { headers: { origin: badOrigin } }), ENV, deps);
    assert.equal(res.status, 403, badOrigin);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  }

  // ?source=b2 with empty B2 returns fail-closed unmeasured.
  const emptyB2 = await handle(new Request('https://yataverse.com/api/v1/app-store-sync?source=b2'), ENV, deps);
  assert.equal(emptyB2.status, 200);
  const emptyBody = await emptyB2.json();
  assert.equal(emptyBody.syncStatus, 'unmeasured');
  assert.equal(emptyBody.snapshotSource, 'unmeasured');
  assert.equal(emptyBody.driftView.live_site_rev, null);

  // Domain objects, detail, and SQL endpoints.
  const listRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/app-store-sync/objects?type=AppCorrespondence&relationType=exact-match&limit=10'), ENV, deps);
  assert.equal(listRes.status, 200);
  assert.equal((await listRes.json()).total, 3);

  // Bare /ontology/v1/domains/app-store-sync/objects matches cloud-itonami PR #903 consumer contract.
  const bareObjectsRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/app-store-sync/objects'), ENV, deps);
  assert.equal(bareObjectsRes.status, 200);
  const bareObjectsText = await bareObjectsRes.text();
  assert.ok(Buffer.byteLength(bareObjectsText, 'utf8') < 256 * 1024, 'must stay under cloud-itonami 256 KiB cap');
  const bareObjects = JSON.parse(bareObjectsText);
  assert.equal(bareObjects.schema, APP_STORE_SYNC_SCHEMA);
  assert.equal(bareObjects.objectType, 'AppCorrespondence');
  assert.equal(bareObjects.correspondences.length, 142);
  assert.equal(bareObjects.rows.length, 142);
  assert.equal(bareObjects.objects.length, 142);
  assert.equal(bareObjects.total, 142);
  const piiKeyRe = /email|phone|address|principal|did|wallet|token|secret|password|cookie|session/i;
  const counts: Record<string, number> = {};
  for (const row of bareObjects.correspondences) {
    for (const k of Object.keys(row)) {
      assert.ok(!piiKeyRe.test(k), `unexpected PII-shaped key: ${k}`);
    }
    assert.equal(typeof row.id, 'string');
    assert.equal(typeof row.matchKind, 'string');
    assert.equal(typeof row.note, 'string');
    assert.ok(row.packageId || (row.cloudOrg && row.cloudRepo), `row missing identity: ${row.id}`);
    if (row.classificationCode !== null) {
      assert.match(row.classificationCode, /^[A-Za-z0-9._:-]{1,40}$/);
    }
    counts[row.matchKind] = (counts[row.matchKind] ?? 0) + 1;
  }
  assert.deepEqual(counts, {
    'exact-match': 3,
    'classification-only': 5,
    'handover-pair': 2,
    'store-only': 12,
    'cloud-only': 66,
    'allowlist-only': 54,
  });
  const shirohanCorr = bareObjects.correspondences.find((r: { id: string }) => r.id === 'exact:network.itonami.shirohan->app/shirohan');
  assert.ok(shirohanCorr);
  assert.equal(shirohanCorr.cloudOrg, 'app');
  assert.equal(shirohanCorr.cloudRepo, 'shirohan');
  assert.equal(shirohanCorr.classificationCode, 'ISIC-1313');

  const leakRe = /\b(?:AWAI|JUN|KOTOBA)-\d+\b|\b(?:gad|21mbp|7735hs)\b/i;
  const gijirokuCorr = bareObjects.correspondences.find((r: { id: string }) => r.id === 'cloud-only:app/gijiroku');
  assert.ok(gijirokuCorr);
  assert.equal(gijirokuCorr.matchKind, 'cloud-only');
  assert.equal(gijirokuCorr.packageId, null);
  assert.equal(gijirokuCorr.storeName, null);
  assert.equal(gijirokuCorr.cloudOrg, 'app');
  assert.equal(gijirokuCorr.cloudRepo, 'gijiroku');
  assert.equal(gijirokuCorr.handoverTargetPackageId, null);
  assert.equal(gijirokuCorr.classificationCode, null);
  assert.equal(leakRe.test(JSON.stringify(gijirokuCorr)), false);

  const gijirokuDetailRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/app-store-sync/objects/CloudSiteApp/app%2Fgijiroku'), ENV, deps);
  assert.equal(gijirokuDetailRes.status, 200);
  const gijirokuDetailBody = await gijirokuDetailRes.json();
  assert.equal(gijirokuDetailBody.object.site_key, 'app/gijiroku');
  assert.ok(gijirokuDetailBody.outboundLinks.some((l: { mapping_id: string }) => l.mapping_id === 'cloud-only:app/gijiroku'));

  const detailRes = await handle(new Request('https://yataverse.com/ontology/v1/domains/app-store-sync/objects/StoreCatalogApp/network.itonami.shirohan'), ENV, deps);
  assert.equal(detailRes.status, 200);
  const detailBody = await detailRes.json();
  assert.equal(detailBody.object.package_id, 'network.itonami.shirohan');
  assert.ok(detailBody.outboundLinks.some((l: { relation_type: string }) => l.relation_type === 'exact-match'));

  const sqlRes = await handle(
    new Request('https://yataverse.com/ontology/v1/domains/app-store-sync/sql', {
      method: 'POST',
      headers: { origin: 'https://store.itonami.app', 'content-type': 'application/json' },
      body: JSON.stringify({ sql: APP_STORE_SYNC_SQL_QUERIES.relationCounts }),
    }),
    ENV,
    deps,
  );
  assert.equal(sqlRes.status, 200);
  assert.equal(sqlRes.headers.get('access-control-allow-origin'), 'https://store.itonami.app');
  const sqlBody = await sqlRes.json();
  assert.equal(sqlBody.ok, true);
  assert.ok(sqlBody.rows.some((r: { relation_type: string; mapping_count: number }) => r.relation_type === 'exact-match' && r.mapping_count === 3));

  const badSqlRes = await handle(
    new Request('https://yataverse.com/ontology/v1/domains/app-store-sync/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sql: 'DROP TABLE store_catalog_apps' }),
    }),
    ENV,
    deps,
  );
  assert.equal(badSqlRes.status, 400);

  // Unauthenticated PUT latest fails closed with 401.
  const snapBytes = new TextEncoder().encode(JSON.stringify(SEEDED_APP_STORE_SYNC_SNAPSHOT));
  const snapCid = rawCid(snapBytes);
  const unauthPut = await handle(
    new Request('https://yataverse.com/api/v1/app-store-sync/latest', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        schemaVersion: 'awai.app-store-sync-latest/v1',
        snapshotCid: snapCid,
        basisCid: SEEDED_APP_STORE_SYNC_BASIS_CID,
        snapshotSha256: sha256Hex(JSON.stringify(SEEDED_APP_STORE_SYNC_SNAPSHOT)),
        syncStatus: 'in-sync',
        publishedAt: '2027-01-02T12:15:00.000Z',
        storageBackend: 'backblaze-b2',
        r2Used: false,
      }),
    }),
    ENV,
    deps,
  );
  assert.equal(unauthPut.status, 401);

  // Authenticated PUT block + latest pointer round-trips via ?source=b2.
  const b2Env = { ...ENV, MAX_BLOCK_BYTES: '16777216' };
  const putBlock = await handle(
    new Request(`https://yataverse.com/ipfs/${snapCid}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/vnd.ipld.raw' },
      body: snapBytes,
    }),
    b2Env,
    { fetchImpl: s.fetchImpl, now: NOW },
  );
  assert.equal(putBlock.status, 201);

  const putLatest = await handle(
    new Request('https://yataverse.com/api/v1/app-store-sync/latest', {
      method: 'PUT',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        schemaVersion: 'awai.app-store-sync-latest/v1',
        snapshotCid: snapCid,
        basisCid: SEEDED_APP_STORE_SYNC_BASIS_CID,
        snapshotSha256: sha256Hex(JSON.stringify(SEEDED_APP_STORE_SYNC_SNAPSHOT)),
        syncStatus: 'in-sync',
        publishedAt: '2027-01-02T12:15:00.000Z',
        storageBackend: 'backblaze-b2',
        r2Used: false,
      }),
    }),
    b2Env,
    { fetchImpl: s.fetchImpl, now: NOW },
  );
  assert.equal(putLatest.status, 201);

  const readB2 = await handle(new Request('https://yataverse.com/api/v1/app-store-sync?source=b2'), b2Env, { fetchImpl: s.fetchImpl, now: NOW });
  assert.equal(readB2.status, 200);
  const readB2Body = await readB2.json();
  assert.equal(readB2Body.snapshotSource, 'b2-latest');
  assert.equal(readB2Body.basisCid, SEEDED_APP_STORE_SYNC_BASIS_CID);

  // env.YATAVERSE_WRITE_TOKEN works alongside (or without) WRITE_TOKEN_SHA256; wrong token 401, neither 503.
  const altToken = 'yv_alt_0123456789abcdef0123456789abcdef';
  const altEnv = { ...b2Env, WRITE_TOKEN_SHA256: sha256Hex('other-unrelated-token-1234567890'), YATAVERSE_WRITE_TOKEN: altToken };
  const altOnlyEnv = { ...b2Env, WRITE_TOKEN_SHA256: '', YATAVERSE_WRITE_TOKEN: altToken };
  const noAuthEnv = { ...b2Env, WRITE_TOKEN_SHA256: '', YATAVERSE_WRITE_TOKEN: '' };
  const altSnapObj = { ...SEEDED_APP_STORE_SYNC_SNAPSHOT, generatedAt: '2027-01-02T12:16:00.000Z' };
  const altSnapBytes = new TextEncoder().encode(JSON.stringify(altSnapObj));
  const altSnapCid = rawCid(altSnapBytes);
  const latestPayload = JSON.stringify({
    schemaVersion: 'awai.app-store-sync-latest/v1',
    snapshotCid: altSnapCid,
    basisCid: SEEDED_APP_STORE_SYNC_BASIS_CID,
    snapshotSha256: sha256Hex(JSON.stringify(altSnapObj)),
    syncStatus: 'in-sync',
    publishedAt: '2027-01-02T12:16:00.000Z',
    storageBackend: 'backblaze-b2',
    r2Used: false,
  });
  const altPutBlock = await handle(
    new Request(`https://yataverse.com/ipfs/${altSnapCid}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${altToken}`, 'content-type': 'application/vnd.ipld.raw' },
      body: altSnapBytes,
    }),
    altEnv,
    { fetchImpl: s.fetchImpl, now: NOW },
  );
  assert.equal(altPutBlock.status, 201);
  const altPutLatest = await handle(
    new Request('https://yataverse.com/api/v1/app-store-sync/latest', {
      method: 'PUT',
      headers: { authorization: `Bearer ${altToken}`, 'content-type': 'application/json' },
      body: latestPayload,
    }),
    altOnlyEnv,
    { fetchImpl: s.fetchImpl, now: NOW },
  );
  assert.equal(altPutLatest.status, 200);
  const wrongTokenPut = await handle(
    new Request('https://yataverse.com/api/v1/app-store-sync/latest', {
      method: 'PUT',
      headers: { authorization: 'Bearer wrong_token_0123456789abcdef', 'content-type': 'application/json' },
      body: latestPayload,
    }),
    altEnv,
    { fetchImpl: s.fetchImpl, now: NOW },
  );
  assert.equal(wrongTokenPut.status, 401);
  const unconfiguredPut = await handle(
    new Request('https://yataverse.com/api/v1/app-store-sync/latest', {
      method: 'PUT',
      headers: { authorization: `Bearer ${altToken}`, 'content-type': 'application/json' },
      body: latestPayload,
    }),
    noAuthEnv,
    { fetchImpl: s.fetchImpl, now: NOW },
  );
  assert.equal(unconfiguredPut.status, 503);

  // Design decision recomputes cleanly.
  assert.equal(appStoreSyncDesignDecision.chosenOptionId, 'a-yataverse-ontology-sql-single-source-of-truth');
  assert.equal(appStoreSyncDesignDecision.requiresOwner, false);
  assert.match(appStoreSyncDesignDecision.inputsDigest, /^[0-9a-f]{64}$/);
  const recomputed = recomputeDesignDecisionFor(appStoreSyncDesignDecision, {
    decisionId: 'yataverse.app-store-sync.ontology-sql',
    scope: 'codex:app-store-sync',
  });
  assert.equal(recomputed.winner, appStoreSyncDesignDecision.chosenOptionId);
  assert.equal(recomputed.inputsDigest, appStoreSyncDesignDecision.inputsDigest);
});

test('AWAI-4412 trigger-spec systemd timer emits OnCalendar=*:0/15 with Persistent=true and omits OnBootSec/OnUnitActiveSec', () => {
  const systemd = emitTriggerSpec('systemd');
  assert.ok(systemd.includes('Unit=awai-app-store-sync.service'));
  assert.ok(systemd.includes('OnCalendar=*:0/15'));
  assert.ok(systemd.includes('RandomizedDelaySec=60'));
  assert.ok(systemd.includes('Persistent=true'));
  assert.ok(!systemd.includes('OnUnitActiveSec='));
  assert.ok(!systemd.includes('OnBootSec='));

  const orca = JSON.parse(emitTriggerSpec('orca'));
  assert.equal(orca.schedule, '*/15 * * * *');
  assert.equal(orca.zeroShellScripts, true);

  assert.throws(() => emitTriggerSpec('unknown'), /unsupported trigger-spec format/);
});
