import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createClient } from '@osdk/client';
import {
  AOSP_ATTRIBUTION_EN,
  AOSP_ATTRIBUTION_JA,
  assertCleanPageAttributionCompliant,
  assertPackIntegrity,
  assertPermittedUse,
  assertRecrawlThrottleCompliant,
  catalog,
  DATALAD_PR_REF,
  DATALAD_REPO_URL,
  EXPECTED_APACHE_2_SHA256,
  MAX_RECRAWL_CONCURRENCY,
  MAX_RECRAWL_REQUESTS_PER_SEC,
  PACK_ARTIFACTS,
  PACK_CARS,
  PROHIBITED_USES,
  REQUIRED_LICENSE_ID,
  SOURCE_ANDROID_DATASET_ID,
  SOURCE_ANDROID_ONTOLOGY_RID,
  SOURCE_ANDROID_REDISTRIBUTABLE_ROOT_CID,
} from '../../examples/source-android-ja/catalog.mts';
import {
  model,
  startSourceAndroidCatalog,
  verifiedSourceAndroidCatalog,
  writeSourceAndroidCatalog,
} from '../../examples/source-android-ja/build.mts';
import { verifyOntologySnapshot } from '../../src/ontology.mjs';
import { executeSql } from '../../src/ontology-sql.mjs';

const exampleDir = new URL('../../examples/source-android-ja/', import.meta.url);
const scratch = join(import.meta.dirname, '..', '..', '.agent-output');

type Json = any;

async function applyAction(
  server: { url: string; token: string },
  actionApiName: string,
  parameters: Record<string, unknown>,
): Promise<{ status: number; json: Json }> {
  const response = await fetch(
    new URL(`/api/v2/ontologies/${model.id}/actions/${actionApiName}/apply`, server.url),
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${server.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ parameters, options: { returnEdits: 'ALL' } }),
    },
  );
  return { status: response.status, json: await response.json() };
}

function failedCriteriaCodes(result: { json: Json }): string[] {
  return (result.json.validation?.submissionCriteria ?? [])
    .filter((criterion: Json) => criterion.result === 'INVALID')
    .map((criterion: Json) => String(criterion.configuredFailureMessage).split(':')[0]);
}

test('source-android-ja redistributable pack compiles into a verified Ontology SQL snapshot', async () => {
  const source = await readFile(new URL('ontology.mts', exampleDir));
  assert.equal(createHash('sha256').update(source).digest('hex'), model.source?.sha256);

  const apacheLicense = await readFile(new URL('licenses/LICENSE-APACHE-2.0.txt', exampleDir));
  assert.equal(createHash('sha256').update(apacheLicense).digest('hex'), EXPECTED_APACHE_2_SHA256);

  const snapshot = verifiedSourceAndroidCatalog();
  const opts = { basisCid: snapshot.basisCid };
  assert.equal(verifiedSourceAndroidCatalog().basisCid, opts.basisCid);
  assert.equal(snapshot.stats.facts, Object.values(catalog).flat().length);

  const packs = executeSql(
    snapshot,
    'SELECT dataset_id, source_ontology_rid, root_cid, root_bytes, artifact_count, car_count, verified_block_count, included_page_count, excluded_page_count, yataverse_pin_status, datalad_repo_url, datalad_pr_ref FROM source_android_redistributable_pack',
    opts,
  ).rows;
  assert.equal(packs.length, 1);
  assert.equal(packs[0].dataset_id, SOURCE_ANDROID_DATASET_ID);
  assert.equal(packs[0].source_ontology_rid, SOURCE_ANDROID_ONTOLOGY_RID);
  assert.equal(packs[0].root_cid, SOURCE_ANDROID_REDISTRIBUTABLE_ROOT_CID);
  assert.equal(packs[0].root_bytes, 4706);
  assert.equal(packs[0].artifact_count, 9);
  assert.equal(packs[0].car_count, 2);
  assert.equal(packs[0].verified_block_count, 10);
  assert.equal(packs[0].included_page_count, 4763);
  assert.equal(packs[0].excluded_page_count, 58);
  assert.equal(packs[0].yataverse_pin_status, 'pinned-and-verified');
  assert.equal(packs[0].datalad_repo_url, DATALAD_REPO_URL);
  assert.equal(packs[0].datalad_pr_ref, DATALAD_PR_REF);

  const artifacts = executeSql(
    snapshot,
    'SELECT artifact_id, name, cid, bytes, yataverse_url FROM source_android_pack_artifact ORDER BY artifact_id',
    opts,
  ).rows;
  assert.equal(artifacts.length, 9);
  assert.ok(artifacts.every((row: Json) => row.yataverse_url === `https://yataverse.com/ipfs/${row.cid}`));

  const cars = executeSql(
    snapshot,
    'SELECT filename, bytes, block_count, yataverse_receipt_cid, pin_status FROM source_android_pack_car ORDER BY chunk_index',
    opts,
  ).rows;
  assert.deepEqual(
    cars.map((row: Json) => [row.filename, row.block_count, row.yataverse_receipt_cid, row.pin_status]),
    [
      ['part-001.car', 9, 'bafyreihtp65xzqmvhp3e4v6rqujrxeikpnrxpoqcy23qbxbkkolrnz6z5m', 'pinned-and-verified'],
      ['part-002.car', 1, 'bafyreiegkmrzpi2z2loqrkmhfmgk3as466yrnezp5vkrbjiwui5d2totpy', 'pinned-and-verified'],
    ],
  );

  const policies = executeSql(
    snapshot,
    'SELECT license_id, apache2_sha256, authuser_url_count, recrawl_max_requests_per_sec, recrawl_max_concurrency, permitted_uses, prohibited_uses, trademark_notice, non_endorsement_notice FROM source_android_compliance_policy',
    opts,
  ).rows;
  assert.equal(policies.length, 1);
  assert.equal(policies[0].license_id, REQUIRED_LICENSE_ID);
  assert.equal(policies[0].apache2_sha256, EXPECTED_APACHE_2_SHA256);
  assert.equal(policies[0].authuser_url_count, 0);
  assert.equal(policies[0].recrawl_max_requests_per_sec, MAX_RECRAWL_REQUESTS_PER_SEC);
  assert.equal(policies[0].recrawl_max_concurrency, MAX_RECRAWL_CONCURRENCY);
  assert.equal(policies[0].permitted_uses, 'ontology-indexing,technical-search');
  assert.equal(policies[0].prohibited_uses, PROHIBITED_USES.join(','));
  assert.match(policies[0].trademark_notice, /Google LLC/);
  assert.match(policies[0].trademark_notice, /Oracle/);
  assert.match(policies[0].non_endorsement_notice, /not endorsed by/);

  assert.throws(() => executeSql(snapshot, 'SELECT dataset_id FROM source_android_redistributable_pack', { basisCid: 'wrong-basis' }), /basis-cid-mismatch/);
});

test('generated source-android-ja OSDK traverses pack links and enforces compliance action guards', async (t) => {
  await mkdir(scratch, { recursive: true });
  const output = await writeSourceAndroidCatalog(scratch);
  t.after(() => rm(output.output, { recursive: true, force: true }));

  const snapshot = verifyOntologySnapshot(await readFile(output.carPath), { expectedBasisCid: output.basisCid });
  assert.deepEqual(JSON.parse(await readFile(output.rowsPath, 'utf8')), catalog);
  assert.equal(snapshot.tables.get('source_android_pack_artifact').rows.length, PACK_ARTIFACTS.length);

  const bundle = join(output.output, 'sdk.mjs');
  await build({
    entryPoints: [join(output.sdkDirectory, 'index.ts')],
    outfile: bundle,
    bundle: true,
    format: 'esm',
    platform: 'node',
  });
  const { SourceAndroidRedistributablePack } = await import(pathToFileURL(bundle).href);

  const server = await startSourceAndroidCatalog(join(output.output, 'readback-store'));
  t.after(() => server.close());

  const client = createClient(server.url, model.rid, async () => server.token);
  const pack = await client(SourceAndroidRedistributablePack).fetchOne(SOURCE_ANDROID_DATASET_ID);
  assert.equal(pack.rootCid, SOURCE_ANDROID_REDISTRIBUTABLE_ROOT_CID);
  assert.equal(pack.includedPageCount, 4763);
  assert.equal(pack.excludedPageCount, 58);

  const policy = await pack.$link.compliancePolicy.fetchOne();
  assert.equal(policy.licenseId, REQUIRED_LICENSE_ID);
  assert.equal(policy.recrawlMaxRequestsPerSec, 2);
  assert.equal(policy.recrawlMaxConcurrency, 4);
  assert.equal(policy.authuserUrlCount, 0);

  const artifacts = await pack.$link.artifacts.fetchPage({ $pageSize: 20 });
  assert.equal(artifacts.data.length, 9);
  assert.deepEqual(
    artifacts.data.map((item: Json) => item.cid).sort(),
    PACK_ARTIFACTS.map((item) => item.cid).sort(),
  );

  const cars = await pack.$link.cars.fetchPage({ $pageSize: 10 });
  assert.equal(cars.data.length, 2);
  assert.deepEqual(
    cars.data.map((item: Json) => item.yataverseReceiptCid).sort(),
    PACK_CARS.map((item) => item.yataverseReceiptCid).sort(),
  );

  const crawlRuns = await pack.$link.crawlRuns.fetchPage({ $pageSize: 10 });
  assert.equal(crawlRuns.data.length, 2);

  // Guarded Action 1: schedule-source-android-recrawl enforces <= 2 req/s, concurrency <= 4, robots.txt, ontology/search only.
  const validPlan = await applyAction(server, 'schedule-source-android-recrawl', {
    planId: 'recrawl-2026-12-10',
    pack: SOURCE_ANDROID_DATASET_ID,
    mode: 'incremental',
    maxRequestsPerSec: 2,
    maxConcurrency: 4,
    respectRobotsTxt: true,
    intendedUse: 'ontology-indexing',
    requestedBy: 'kanji-scheduler',
    requestedAt: '2026-12-10T00:00:00.000Z',
  });
  assert.equal(validPlan.status, 200, JSON.stringify(validPlan.json));
  assert.equal(validPlan.json.validation?.result, 'VALID');

  const highRps = await applyAction(server, 'schedule-source-android-recrawl', {
    planId: 'recrawl-too-fast',
    pack: SOURCE_ANDROID_DATASET_ID,
    mode: 'incremental',
    maxRequestsPerSec: 2.5,
    maxConcurrency: 4,
    respectRobotsTxt: true,
    intendedUse: 'technical-search',
    requestedBy: 'kanji-scheduler',
    requestedAt: '2026-12-10T00:00:00.000Z',
  });
  assert.equal(highRps.json.validation?.result, 'INVALID');
  assert.ok(failedCriteriaCodes(highRps).includes('recrawl-rps-cap'));

  const highConcurrency = await applyAction(server, 'schedule-source-android-recrawl', {
    planId: 'recrawl-too-wide',
    pack: SOURCE_ANDROID_DATASET_ID,
    mode: 'incremental',
    maxRequestsPerSec: 1.5,
    maxConcurrency: 5,
    respectRobotsTxt: true,
    intendedUse: 'technical-search',
    requestedBy: 'kanji-scheduler',
    requestedAt: '2026-12-10T00:00:00.000Z',
  });
  assert.equal(highConcurrency.json.validation?.result, 'INVALID');
  assert.ok(failedCriteriaCodes(highConcurrency).includes('recrawl-concurrency-cap'));

  const noRobots = await applyAction(server, 'schedule-source-android-recrawl', {
    planId: 'recrawl-no-robots',
    pack: SOURCE_ANDROID_DATASET_ID,
    mode: 'incremental',
    maxRequestsPerSec: 1,
    maxConcurrency: 2,
    respectRobotsTxt: false,
    intendedUse: 'ontology-indexing',
    requestedBy: 'kanji-scheduler',
    requestedAt: '2026-12-10T00:00:00.000Z',
  });
  assert.equal(noRobots.json.validation?.result, 'INVALID');
  assert.ok(failedCriteriaCodes(noRobots).includes('robots-txt-required'));

  for (const forbiddenUse of PROHIBITED_USES) {
    const mlAttempt = await applyAction(server, 'schedule-source-android-recrawl', {
      planId: `recrawl-${forbiddenUse}`,
      pack: SOURCE_ANDROID_DATASET_ID,
      mode: 'incremental',
      maxRequestsPerSec: 1,
      maxConcurrency: 2,
      respectRobotsTxt: true,
      intendedUse: forbiddenUse,
      requestedBy: 'kanji-scheduler',
      requestedAt: '2026-12-10T00:00:00.000Z',
    });
    assert.equal(mlAttempt.json.validation?.result, 'INVALID');
    assert.ok(failedCriteriaCodes(mlAttempt).includes('permitted-use-only'), forbiddenUse);
  }

  const storedPlans = await pack.$link.recrawlPlans.fetchPage({ $pageSize: 10 });
  assert.deepEqual(storedPlans.data.map((item: Json) => item.planId), ['recrawl-2026-12-10']);

  // Guarded Action 2: register-clean-aosp-page enforces per-page attribution, source.android.com URL without authuser, and dual license.
  const validPage = await applyAction(server, 'register-clean-aosp-page', {
    pageId: '/docs/core/ota',
    pack: SOURCE_ANDROID_DATASET_ID,
    originalUrl: 'https://source.android.com/docs/core/ota?hl=ja',
    title: 'OTA アップデート',
    locale: 'ja',
    topSection: 'core',
    licenseId: REQUIRED_LICENSE_ID,
    attributionEn: AOSP_ATTRIBUTION_EN,
    attributionJa: AOSP_ATTRIBUTION_JA,
    contentSha256: 'a'.repeat(64),
    recordedAt: '2026-12-03T01:30:00.000Z',
  });
  assert.equal(validPage.status, 200, JSON.stringify(validPage.json));
  assert.equal(validPage.json.validation?.result, 'VALID');

  const missingAttributionEn = await applyAction(server, 'register-clean-aosp-page', {
    pageId: '/docs/core/ota/unattributed-en',
    pack: SOURCE_ANDROID_DATASET_ID,
    originalUrl: 'https://source.android.com/docs/core/ota?hl=ja',
    title: 'Missing EN attribution',
    locale: 'ja',
    topSection: 'core',
    licenseId: REQUIRED_LICENSE_ID,
    attributionEn: 'Copied from Android docs',
    attributionJa: AOSP_ATTRIBUTION_JA,
    contentSha256: 'b'.repeat(64),
    recordedAt: '2026-12-03T01:30:00.000Z',
  });
  assert.equal(missingAttributionEn.json.validation?.result, 'INVALID');
  assert.ok(failedCriteriaCodes(missingAttributionEn).includes('aosp-attribution-en-required'));

  const missingAttributionJa = await applyAction(server, 'register-clean-aosp-page', {
    pageId: '/docs/core/ota/unattributed-ja',
    pack: SOURCE_ANDROID_DATASET_ID,
    originalUrl: 'https://source.android.com/docs/core/ota?hl=ja',
    title: 'Missing JA attribution',
    locale: 'ja',
    topSection: 'core',
    licenseId: REQUIRED_LICENSE_ID,
    attributionEn: AOSP_ATTRIBUTION_EN,
    attributionJa: 'コピー',
    contentSha256: 'd'.repeat(64),
    recordedAt: '2026-12-03T01:30:00.000Z',
  });
  assert.equal(missingAttributionJa.json.validation?.result, 'INVALID');
  assert.ok(failedCriteriaCodes(missingAttributionJa).includes('aosp-attribution-ja-required'));

  const wrongHostPage = await applyAction(server, 'register-clean-aosp-page', {
    pageId: '/docs/core/ota/wrong-host',
    pack: SOURCE_ANDROID_DATASET_ID,
    originalUrl: 'https://example.com/docs/core/ota?hl=ja',
    title: 'Wrong host URL',
    locale: 'ja',
    topSection: 'core',
    licenseId: REQUIRED_LICENSE_ID,
    attributionEn: AOSP_ATTRIBUTION_EN,
    attributionJa: AOSP_ATTRIBUTION_JA,
    contentSha256: 'e'.repeat(64),
    recordedAt: '2026-12-03T01:30:00.000Z',
  });
  assert.equal(wrongHostPage.json.validation?.result, 'INVALID');
  assert.ok(failedCriteriaCodes(wrongHostPage).includes('aosp-source-url-required'));

  const wrongLicensePage = await applyAction(server, 'register-clean-aosp-page', {
    pageId: '/docs/core/ota/wrong-license',
    pack: SOURCE_ANDROID_DATASET_ID,
    originalUrl: 'https://source.android.com/docs/core/ota?hl=ja',
    title: 'Wrong license',
    locale: 'ja',
    topSection: 'core',
    licenseId: 'MIT',
    attributionEn: AOSP_ATTRIBUTION_EN,
    attributionJa: AOSP_ATTRIBUTION_JA,
    contentSha256: 'f'.repeat(64),
    recordedAt: '2026-12-03T01:30:00.000Z',
  });
  assert.equal(wrongLicensePage.json.validation?.result, 'INVALID');
  assert.ok(failedCriteriaCodes(wrongLicensePage).includes('dual-license-required'));

  const authuserPage = await applyAction(server, 'register-clean-aosp-page', {
    pageId: '/docs/core/ota/authuser',
    pack: SOURCE_ANDROID_DATASET_ID,
    originalUrl: 'https://source.android.com/docs/core/ota?hl=ja&authuser=0',
    title: 'Authuser URL',
    locale: 'ja',
    topSection: 'core',
    licenseId: REQUIRED_LICENSE_ID,
    attributionEn: AOSP_ATTRIBUTION_EN,
    attributionJa: AOSP_ATTRIBUTION_JA,
    contentSha256: 'c'.repeat(64),
    recordedAt: '2026-12-03T01:30:00.000Z',
  });
  assert.equal(authuserPage.json.validation?.result, 'INVALID');
  assert.ok(failedCriteriaCodes(authuserPage).includes('no-authuser-url'));

  const storedPages = await pack.$link.cleanPages.fetchPage({ $pageSize: 10 });
  assert.deepEqual(storedPages.data.map((item: Json) => item.pageId), ['/docs/core/ota']);
});

test('TypeScript compliance validators enforce throttle, attribution, usage, and pack integrity rules', () => {
  assert.doesNotThrow(() => assertPackIntegrity(catalog));
  assert.doesNotThrow(() => assertPermittedUse('ontology-indexing'));
  assert.doesNotThrow(() => assertPermittedUse('technical-search'));
  for (const use of PROHIBITED_USES) {
    assert.throws(() => assertPermittedUse(use), /prohibited/i);
  }

  assert.doesNotThrow(() =>
    assertRecrawlThrottleCompliant({
      maxRequestsPerSec: 2,
      maxConcurrency: 4,
      respectRobotsTxt: true,
      intendedUse: 'ontology-indexing',
    }),
  );
  assert.throws(
    () =>
      assertRecrawlThrottleCompliant({
        maxRequestsPerSec: 2.1,
        maxConcurrency: 4,
        respectRobotsTxt: true,
        intendedUse: 'ontology-indexing',
      }),
    /msg_f49be0e5487a/,
  );
  assert.throws(
    () =>
      assertRecrawlThrottleCompliant({
        maxRequestsPerSec: 2,
        maxConcurrency: 5,
        respectRobotsTxt: true,
        intendedUse: 'ontology-indexing',
      }),
    /msg_f49be0e5487a/,
  );

  assert.doesNotThrow(() =>
    assertCleanPageAttributionCompliant({
      pageId: '/docs/core/runtime/rros',
      originalUrl: 'https://source.android.com/docs/core/runtime/rros?hl=ja',
      attributionEn: AOSP_ATTRIBUTION_EN,
      attributionJa: AOSP_ATTRIBUTION_JA,
      licenseId: REQUIRED_LICENSE_ID,
    }),
  );
  assert.throws(
    () =>
      assertCleanPageAttributionCompliant({
        pageId: '/docs/core/runtime/rros',
        originalUrl: 'https://example.com/docs',
        attributionEn: AOSP_ATTRIBUTION_EN,
        attributionJa: AOSP_ATTRIBUTION_JA,
        licenseId: REQUIRED_LICENSE_ID,
      }),
    /source\.android\.com/,
  );
  assert.throws(
    () =>
      assertCleanPageAttributionCompliant({
        pageId: '/docs/core/runtime/rros',
        originalUrl: 'https://source.android.com/docs/core/runtime/rros?hl=ja&authuser=1',
        attributionEn: AOSP_ATTRIBUTION_EN,
        attributionJa: AOSP_ATTRIBUTION_JA,
        licenseId: REQUIRED_LICENSE_ID,
      }),
    /authuser=/,
  );
});
