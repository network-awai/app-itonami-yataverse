import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@osdk/client';
import { generateClientSdkVersionTwoPointZero } from '@osdk/generator';
import { build } from 'esbuild';
import { launcherDemoCatalog } from '../../examples/android-module-control/launcher-demo.mts';
import { androidApps, integrationQaEvidence, integrationQaItems, terms } from '../../examples/android-module-control/integration-qa.mts';

export const androidModuleRid = 'ri.ontology.yataverse.ontology.android-module-control';
const origin = 'https://yataverse.com';

export async function verifyAndroidModuleRead(
  scratch: string, getToken: () => Promise<string>, fetcher: typeof fetch,
) {
  await fs.mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(join(scratch, 'android-module-sdk-'));
  try {
    const metadataUrl = new URL(`/api/v2/ontologies/${androidModuleRid}/fullMetadata`, origin);
    const response = await fetcher(metadataUrl, { headers: { authorization: 'Bearer ' + await getToken() } });
    assert.equal(response.status, 200, 'Android module metadata');
    const metadata = await response.json();
    assert.equal(metadata.ontology.rid, androidModuleRid);
    assert.deepEqual(metadata.actionTypes, {});
    const sdk = join(directory, 'sdk');
    await generateClientSdkVersionTwoPointZero({ ...metadata, actionTypesFullMetadata: {} },
      'android-module-control', fs, sdk, 'module');
    const bundle = join(directory, 'sdk.mjs');
    await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
    const types = await import(pathToFileURL(bundle).href);
    const { AwaiProduct, AwaiAndroidApp, AwaiTerm, AndroidIntegrationQaItem, AndroidIntegrationQaEvidence } = types;
    const client = createClient(origin, androidModuleRid, getToken, undefined, fetcher);
    const matches = (actual: Record<string, unknown>, expected: Record<string, unknown>) => {
      for (const [field, value] of Object.entries(expected)) assert.deepEqual(actual[field], value, field);
    };
    const product = await client(AwaiProduct).fetchOne('itonami');
    assert.equal(product.name, 'Itonami');
    const app = await client(AwaiAndroidApp).fetchOne('itonami-android');
    matches(app, androidApps.find(row => row.appId === 'itonami-android')!);
    const itonami = await client(AwaiTerm).fetchOne('itonami');
    const appTerm = await client(AwaiTerm).fetchOne('app');
    matches(itonami, terms.find(row => row.termId === 'itonami')!);
    matches(appTerm, terms.find(row => row.termId === 'app')!);
    assert.deepEqual((await product.$link.androidApps.fetchPage()).data.map(row => row.appId), ['itonami-android']);

    const qa = await client(AndroidIntegrationQaItem).fetchPage({ $pageSize: 20 });
    assert.equal(qa.data.length, 4);
    const evidence = await client(AndroidIntegrationQaEvidence).fetchPage({ $pageSize: 20 });
    assert.equal(evidence.data.length, 11);
    for (const item of integrationQaItems) {
      const actual = qa.data.find(row => row.qaId === item.qaId);
      assert.ok(actual, item.qaId);
      matches(actual, item);
      assert.equal((await actual.$link.app.fetchOne()).appId, item.appId);
      assert.equal((await actual.$link.term.fetchOne()).termId, item.termId);
      const linked = await actual.$link.evidence.fetchPage({ $pageSize: 20 });
      const expected = integrationQaEvidence.filter(row => row.qaId === item.qaId);
      assert.deepEqual(linked.data.map(row => row.evidenceId).sort(), expected.map(row => row.evidenceId).sort());
    }
    for (const row of integrationQaEvidence) {
      const actual = evidence.data.find(item => item.evidenceId === row.evidenceId);
      assert.ok(actual, row.evidenceId);
      matches(actual, row);
    }
    const keys = {
      AndroidDemoArtifact: 'artifactId',
      AndroidDemoComparison: 'comparisonId',
      AndroidDemoEnvironment: 'environmentId',
      AndroidDemoCase: 'caseId',
      AndroidDemoCaseEvidence: 'observationId',
      AndroidEmulatorSbom: 'sbomId',
      AndroidDemoPerformance: 'metricId',
    } as const;
    const demoCounts: Record<string, number> = {};
    for (const [type, key] of Object.entries(keys)) {
      const expected = launcherDemoCatalog[type as keyof typeof keys];
      const { data: rows } = await client(types[type]).fetchPage({ $pageSize: 30 });
      assert.equal(rows.length, expected.length, type);
      for (const record of expected) {
        const id = (record as Record<string, unknown>)[key];
        const row = rows.find(entry => entry[key] === id);
        assert.ok(row, String(id));
        matches(row, record);
        if (type === 'AndroidDemoPerformance' && row.status === 'not-measured') {
          assert.equal(row.value, undefined, String(id));
        }
      }
      demoCounts[type] = rows.length;
    }

    const comparison = await client(types.AndroidDemoComparison).fetchOne('awai-launcher-623-same-image');
    const demoArtifact = await comparison.$link.artifact.fetchOne();
    assert.equal(comparison.status, 'cancelled-by-owner');
    assert.equal(demoArtifact.status, 'module-built-image-not-assembled');
    assert.equal(demoArtifact.digest, undefined);
    const armComparison = await client(types.AndroidDemoComparison).fetchOne('awai-launcher-mac-arm64');
    assert.equal(armComparison.status, 'arm64-image-built-vm-boot-unverified');
    assert.equal((await armComparison.$link.artifact.fetchOne()).status, 'image-built-vm-boot-unverified');
    const { data: retiredEnvironments } = await comparison.$link.environments.fetchPage({ $pageSize: 10 });
    const { data: armEnvironments } = await armComparison.$link.environments.fetchPage({ $pageSize: 10 });
    assert.deepEqual(retiredEnvironments.map(row => row.accelerator).sort(), ['KVM', 'TCG']);
    assert.equal(retiredEnvironments.find(row => row.accelerator === 'TCG')?.role, 'retired-x86-emulation-control');
    assert.deepEqual(armEnvironments.map(row => row.guestAbi), ['arm64-v8a']);
    for (const env of [...retiredEnvironments, ...armEnvironments]) {
      const { data: sboms } = await env.$link.sboms.fetchPage();
      assert.equal(sboms.length, 1);
      const expected = launcherDemoCatalog.AndroidEmulatorSbom.find(row => row.environmentId === env.environmentId);
      assert.equal(sboms[0].sbomId, expected?.sbomId);
    }
    const macSpdx = await client(types.AndroidEmulatorSbom).fetchOne('mac-qemu-11-1-3-spdx');
    assert.equal(macSpdx.format, 'SPDX-2.3');
    assert.equal(JSON.parse(macSpdx.packageInventory).length, 32);
    const { data: cases } = await comparison.$link.cases.fetchPage({ $pageSize: 10 });
    const { data: armCases } = await armComparison.$link.cases.fetchPage({ $pageSize: 10 });
    assert.equal(armCases.length, 2);
    for (const testCase of [...cases, ...armCases]) {
      const { data: observations } = await testCase.$link.observations.fetchPage({ $pageSize: 10 });
      const expected = launcherDemoCatalog.AndroidDemoCaseEvidence.filter(row => row.caseId === testCase.caseId);
      assert.deepEqual(observations.map(row => row.observationId).sort(), expected.map(row => row.observationId).sort());
      for (const record of observations) {
        assert.equal((await record.$link.artifact.fetchOne()).artifactId, record.artifactId);
      }
    }
    const cfComparison = await client(types.AndroidDemoComparison).fetchOne('awai-launcher-cuttlefish-vm-first');
    assert.equal((await cfComparison.$link.artifact.fetchOne()).digest,
      '520adbf4372a65959268476fd355c32097e545bf0ac6091bce01f3e8e7c9af18');
    const { data: cfEnvironments } = await cfComparison.$link.environments.fetchPage({ $pageSize: 10 });
    assert.deepEqual(cfEnvironments.map(row => [row.guestAbi, row.accelerator]), [['x86_64', 'KVM']]);
    const { data: cfCases } = await cfComparison.$link.cases.fetchPage({ $pageSize: 10 });
    assert.deepEqual(cfCases.map(row => row.phase).sort(), ['distribution', 'image', 'physical', 'source', 'vm', 'vm']);
    for (const testCase of cfCases) {
      const { data: observations } = await testCase.$link.observations.fetchPage({ $pageSize: 10 });
      const expected = launcherDemoCatalog.AndroidDemoCaseEvidence.filter(row => row.caseId === testCase.caseId);
      assert.deepEqual(observations.map(row => row.observationId).sort(), expected.map(row => row.observationId).sort());
      if (testCase.phase === 'distribution' || testCase.phase === 'physical') {
        assert.equal(testCase.status, 'unverified');
        assert.ok(observations.every(row => row.result === 'unverified'), testCase.caseId);
      }
    }
    return { product: product.name, packageName: app.packageName, terms: [itonami.termId, appTerm.termId],
      qaIds: qa.data.map(row => row.qaId), evidenceIds: evidence.data.map(row => row.evidenceId), demoCounts };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
