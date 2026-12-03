import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@osdk/client';
import { generateClientSdkVersionTwoPointZero } from '@osdk/generator';
import { build } from 'esbuild';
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
    const { AwaiProduct, AwaiAndroidApp, AwaiTerm, AndroidIntegrationQaItem, AndroidIntegrationQaEvidence } =
      await import(pathToFileURL(bundle).href);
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
    assert.equal(evidence.data.length, 9);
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
    return { product: product.name, packageName: app.packageName, terms: [itonami.termId, appTerm.termId],
      qaIds: qa.data.map(row => row.qaId), evidenceIds: evidence.data.map(row => row.evidenceId) };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
