import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import test, { type TestContext } from 'node:test';
import { createClient } from '@osdk/client';
import { generateClientSdkVersionTwoPointZero } from '@osdk/generator';
import { build } from 'esbuild';
import { model, startModuleControl } from '../../examples/android-module-control/server.mts';

const token = randomBytes(32).toString('base64url');
const run = promisify(execFile);

test('Android module policy admits only its isolated validation actions', async (t) => {
  const server = await startModuleControl(token);
  t.after(() => server.close());
  const base = new URL('/api/v2/ontologies/android-module-control', server.url).href;
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const get = (path: string) => fetch(base + path, { headers });
  const apply = (module: string, requestId: string, mode?: string) => fetch(base + '/actions/request-module-validation/apply', {
    method: 'POST', headers,
    body: JSON.stringify({ parameters: { module, requestId }, options: { mode, returnEdits: 'ALL' } }),
  });
  assert.equal((await fetch(base + '/objects/AndroidModulePolicy')).status, 401);
  const policies = (await (await get('/objects/AndroidModulePolicy')).json()).data;
  assert.deepEqual(Object.fromEntries(policies.map((row: any) => [row.moduleId, row.adoption])), {
    'launcher3-quickstep': 'selected-7735hs', setupwizard: 'selected-7735hs',
    'systemui-pin-rro': 'physical-qualification-observed', trebuchet: 'not-selected-7735hs',
  });
  const launcher = await (await get('/objects/AndroidModulePolicy/launcher3-quickstep')).json();
  assert.equal(launcher.name, 'Awai Launcher');
  assert.equal(launcher.moduleTarget, 'Launcher3QuickStep');
  assert.equal(launcher.validationScope, 'isolated');
  const { data: products } = await (await get('/objects/AwaiProduct')).json();
  assert.deepEqual(Object.fromEntries(products.map((row: any) => [row.productId, row.autonomy])), {
    'awai-os': 'non-autonomous', 'awai-launcher': 'non-autonomous', 'awai-store': 'non-autonomous',
    itonami: 'autonomous-bots', 'itonami-store': 'unspecified', murakumo: 'non-autonomous',
    'murakumo-net': 'unspecified', manimani: 'user-authorized-resident-agent',
  });
  assert.equal(products.find((row: any) => row.productId === 'awai-store').androidIdentity, 'network.awai.store');
  assert.equal(products.find((row: any) => row.productId === 'itonami-store').identityStatus, 'not-established');
  const relations = await (await get('/objects/AwaiProductRelationship')).json();
  assert.equal(relations.data.length, 8);
  assert.ok(relations.data.every((row: any) => products.some((product: any) => product.productId === row.subjectId)
    && products.some((product: any) => product.productId === row.objectId)));
  for (const [module, id] of [['trebuchet', 'unsupported'], ['unknown', 'missing'], ['setupwizard', '../bad-id']]) {
    const rejected = await (await apply(module, id)).json();
    assert.equal(rejected.validation.result, 'INVALID', JSON.stringify(rejected));
  }
  assert.equal((await (await apply('setupwizard', 'dry-run', 'VALIDATE_ONLY')).json()).validation.result, 'VALID');
  assert.equal((await get('/objects/AndroidModuleValidationRequest/dry-run')).status, 404);
  const accepted = await (await apply('launcher3-quickstep', 'isolated-qa')).json();
  assert.equal(accepted.validation.result, 'VALID');
  assert.equal(accepted.edits.edits[0].primaryKey, 'isolated-qa');
  const record = await (await get('/objects/AndroidModuleValidationRequest/isolated-qa')).json();
  assert.equal(record.moduleId, 'launcher3-quickstep');
  assert.equal(record.scope, 'isolated');
  assert.equal((await (await get('/objects/AndroidModuleValidationRequest')).json()).data.length, 1);
});

async function generatedSdk(t: TestContext, server: Awaited<ReturnType<typeof startModuleControl>>) {
  const scratch = join(import.meta.dirname, '..', '..', '.agent-output');
  await fs.mkdir(scratch, { recursive: true });
  const directory = await fs.mkdtemp(join(scratch, 'module-control-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const response = await fetch(new URL(`/api/v2/ontologies/${model.rid}/fullMetadata`, server.url),
    { headers: { authorization: 'Bearer ' + token } });
  assert.equal(response.status, 200);
  const metadata = await response.json();
  const sdk = join(directory, 'sdk');
  await generateClientSdkVersionTwoPointZero({ ...metadata, actionTypesFullMetadata: {} },
    model.id, fs, sdk, 'module');
  const bundle = join(directory, 'sdk.mjs');
  await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
  return import(pathToFileURL(bundle).href);
}

test('generated OSDK reads four conceptual product references and their boundaries', async (t) => {
  const server = await startModuleControl(token);
  t.after(() => server.close());
  const { AwaiProduct, AwaiProductReference } = await generatedSdk(t, server);
  const client = createClient(server.url, model.rid, async () => token);

  const mappings = await client(AwaiProductReference).fetchPage({ $pageSize: 20 });
  assert.deepEqual(mappings.data.map(row => [row.productId, row.referenceId]).sort(), [
    ['awai-launcher', 'orca'], ['itonami', 'codex'], ['manimani', 'openai-dots'], ['murakumo', 'ollama'],
  ]);
  for (const mapping of mappings.data) {
    assert.equal(mapping.relationship, 'conceptual-reference');
    assert.ok(mapping.scope && mapping.boundary && mapping.verificationPending);
    assert.match(mapping.decisionUrl, /AWAI-4247$/);
    assert.equal((await mapping.$link.product.fetchOne()).productId, mapping.productId);
    const reference = await mapping.$link.reference.fetchOne();
    assert.equal(reference.referenceId, mapping.referenceId);
    assert.equal(reference.reviewedOn, '2026-12-03');
    assert.ok(reference.evidence);
    if (reference.referenceId === 'openai-dots') {
      assert.equal(reference.name, 'OpenAI Dots');
      assert.match(reference.evidence, /Codex Dots/);
    }
    assert.equal(new URL(reference.sourceUrl).protocol, 'https:');
    assert.equal((await reference.$link.productComparisons.fetchPage()).data[0].mappingId, mapping.mappingId);
  }
  const murakumo = await client(AwaiProduct).fetchOne('murakumo');
  const modelDelivery = (await murakumo.$link.outgoingRelationships.fetchPage()).data[0];
  assert.equal((await modelDelivery.$link.destination.fetchOne()).productId, 'murakumo-net');
  const ollama = (await murakumo.$link.designComparisons.fetchPage()).data[0];
  assert.match(ollama.boundary, /インターネットへ接続しない/);
  assert.equal((await ollama.$link.reference.fetchOne()).supplementalUrl, 'https://docs.ollama.com/api/pull');
  assert.equal((await (await client(AwaiProduct).fetchOne('awai-os')).$link.designComparisons.fetchPage()).data.length, 0);
});

test('generated OSDK links each proposed screen capability to Manimani, Itonami and Awai OS', async (t) => {
  assert.deepEqual(Object.keys(model.actionTypes), ['request-module-validation']);
  const server = await startModuleControl(token);
  t.after(() => server.close());
  const { AwaiProduct, AndroidScreenCapability } = await generatedSdk(t, server);
  const client = createClient(server.url, model.rid, async () => token);
  const result = await client(AndroidScreenCapability).fetchPage({ $pageSize: 10 });
  assert.deepEqual(result.data.map(row => row.capabilityId).sort(), [
    'android-appshot', 'android-computer-history', 'android-computer-use',
  ]);
  const roles = [
    ['awai-os', 'enforce-permissions-and-stop'],
    ['itonami', 'dispatch-and-audit'],
    ['manimani', 'request-and-review'],
  ];
  for (const capability of result.data) {
    assert.equal(capability.status, 'proposed');
    assert.match(capability.implementationEvidenceUrl, /9639d4eda1df27eeba5a49e77ee3ebcca86e4fb5/);
    assert.match(capability.secureWindowSourceUrl, /FLAG_SECURE$/);
    assert.ok(capability.consent && capability.protection && capability.retention && capability.stop);
    const { data: bindings } = await capability.$link.productBindings.fetchPage();
    assert.deepEqual(bindings.map(binding => [binding.productId, binding.role]).sort(), roles);
    for (const binding of bindings) {
      assert.equal(binding.status, 'proposed');
      assert.ok(binding.sourceEvidence);
      assert.equal((await binding.$link.product.fetchOne()).productId, binding.productId);
      assert.equal((await binding.$link.capability.fetchOne()).capabilityId, capability.capabilityId);
    }
  }
  for (const productId of ['manimani', 'itonami', 'awai-os']) {
    const product = await client(AwaiProduct).fetchOne(productId);
    assert.equal((await product.$link.screenCapabilityBindings.fetchPage()).data.length, 3);
  }
  const appshot = await client(AndroidScreenCapability).fetchOne('android-appshot');
  assert.match(appshot.retention, /一時プレビュー/);
  const history = await client(AndroidScreenCapability).fetchOne('android-computer-history');
  assert.equal(history.evidenceStatus, 'not-observed-in-reviewed-source');
  assert.match(history.scope, /常時収集は既定で無効/);
  assert.match(history.retention, /削除/);
  const use = await client(AndroidScreenCapability).fetchOne('android-computer-use');
  assert.match(use.implementationEvidence, /GLOBAL_ACTION_RECENTS/);
  assert.match(use.consent, /操作ごとに別途承認/);
  assert.match(use.stop, /権限撤回/);
});

test('generated OSDK reads Android apps, glossary terms, and four QA items with bounded evidence', async (t) => {
  const server = await startModuleControl(token);
  t.after(() => server.close());
  const { AwaiProduct, AwaiAndroidApp, AwaiTerm, AndroidIntegrationQaItem, AndroidIntegrationQaEvidence } =
    await generatedSdk(t, server);
  const client = createClient(server.url, model.rid, async () => token);

  const itonami = await client(AwaiProduct).fetchOne('itonami');
  assert.equal(itonami.name, 'Itonami');
  const { data: apps } = await itonami.$link.androidApps.fetchPage();
  assert.equal(apps.length, 1);
  assert.equal(apps[0].name, 'Itonami');
  assert.equal(apps[0].packageName, 'network.itonami.app');
  assert.equal((await client(AwaiTerm).fetchOne('itonami')).name, 'Itonami');
  assert.ok((await client(AwaiTerm).fetchOne('app')).definition);
  const manimani = await client(AwaiAndroidApp).fetchOne('manimani-android');
  assert.equal(manimani.packageName, undefined);
  assert.equal(manimani.status, 'proposed-package-unassigned');

  const { data: qaItems } = await client(AndroidIntegrationQaItem).fetchPage();
  assert.deepEqual(Object.fromEntries(qaItems.map(row => [row.qaId, row.status])), {
    '7735hs-launcher-623-inclusion': 'not-in-inspected-build',
    '7735hs-itonami-on-demand-load': 'blocked-in-chat-source',
    '7735hs-murakumo-ipc-signatures': 'product-certificates-unverified',
    '7735hs-manimani-standalone-apk': 'standalone-not-implemented',
  });
  for (const item of qaItems) {
    assert.ok(item.unverified && item.acceptance);
    assert.equal((await item.$link.app.fetchOne()).appId, item.appId);
    assert.equal((await item.$link.term.fetchOne()).termId, item.termId);
    const { data: evidence } = await item.$link.evidence.fetchPage();
    assert.equal(evidence.length, item.qaId === '7735hs-murakumo-ipc-signatures' ? 3 : 2);
    for (const row of evidence) {
      assert.ok(row.reference && row.finding && row.limitation);
      assert.equal(new URL(row.sourceUrl).protocol, 'https:');
      assert.equal((await row.$link.qaItem.fetchOne()).qaId, item.qaId);
    }
  }
  const archive = await client(AndroidIntegrationQaEvidence).fetchOne('launcher-1796262941-target-files');
  assert.equal(archive.scope, 'target-files-inspection');
  assert.equal(archive.artifactSha256, '1574835d8c4f883d9c0144143582c8affa3c5e54bac6878b3f173521d82dbb56');
  const voice = await client(AndroidIntegrationQaEvidence).fetchOne('manimani-old-7735hs-synthetic-voice');
  assert.equal(voice.scope, 'historical-physical-development');
  assert.match(voice.limitation, /人の発話/);
  assert.deepEqual(Object.keys(model.actionTypes), ['request-module-validation']);
});

const classpath = process.env.ANDROID_MODULE_JAVA_CLASSPATH;
test('Java client reads module policy and applies the same Action', { skip: !classpath }, async (t) => {
  const server = await startModuleControl(token);
  t.after(() => server.close());
  const java = (...args: string[]) => run('java', ['-cp', classpath!, 'network.awai.osdk.AndroidModuleControl', server.url, ...args],
    { env: { ...process.env, ANDROID_MODULE_TOKEN: token }, timeout: 20000 });
  const launcher = await java('inspect', 'launcher3-quickstep');
  assert.match(launcher.stdout, /Awai Launcher/);
  assert.match(launcher.stdout, /target=Launcher3QuickStep/);
  assert.match((await java('product', 'awai-launcher')).stdout, /autonomy=non-autonomous/);
  assert.match((await java('product', 'itonami')).stdout, /autonomy=autonomous-bots/);
  assert.match((await java('product', 'itonami-store')).stdout, /identityStatus=not-established/);
  assert.match((await java('inspect', 'setupwizard')).stdout, /target=LineageSetupWizard/);
  assert.match((await java('request', 'setupwizard', 'java-ok')).stdout, /valid=true/);
  assert.match((await java('request', 'trebuchet', 'java-rejected')).stdout, /valid=false/);
  assert.deepEqual(server.stores.get('android-module-control')!.all('AndroidModuleValidationRequest'),
    [{ requestId: 'java-ok', moduleId: 'setupwizard', scope: 'isolated' }]);
});
