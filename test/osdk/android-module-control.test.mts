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
import { inspectLauncherHome } from '../../examples/android-module-control/visual-qa.mts';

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
  const initialSurfaces = await (await get('/objects/AndroidInitialAppUxSurface')).json();
  const initialMetrics = await (await get('/objects/AndroidInitialAppUxMetric')).json();
  const initialObservations = await (await get('/objects/AndroidInitialAppUxObservation')).json();
  assert.equal(initialSurfaces.data.length, 11);
  assert.equal(initialMetrics.data.length, 6);
  assert.equal(initialObservations.data.find((row: any) => row.observationId === 'manimani/recovery-visible').status, 'fail');
  assert.equal(initialObservations.data.find((row: any) => row.observationId === 'manimani/recovery-visible/retest').status, 'pass');
  assert.equal(initialObservations.data.find((row: any) => row.observationId === 'itonami/status-locations/retest').value, 1);
  assert.equal(initialObservations.data.find((row: any) => row.observationId === 'murakumo/recovery-visible').status, 'pass');
  assert.ok(initialObservations.data.every((row: any) => row.metricId !== 'content-p95'));

  const { data: generationRuns } = await (await get('/objects/AndroidGenerationDynamic')).json();
  assert.equal(generationRuns.find((row: any) => row.runId === 'murakumo-arithmetic-android-20261204').outcome, 'fail');
  assert.equal(generationRuns.find((row: any) => row.runId === 'gaka-image-vulkan-20261117').outcome, 'historical-pass');
  assert.equal(generationRuns.find((row: any) => row.runId === 'dougaka-video-local-20261204').outcome, 'blocked');
  const { data: apiRoutes } = await (await get('/objects/MurakumoOpenAiApiRoute')).json();
  assert.equal(apiRoutes.length, 7);
  assert.ok(apiRoutes.every((row: any) => row.baseUrl === 'https://api.murakumo.cloud/v1' &&
    row.semantics && row.kinetics && row.dynamic));
  assert.equal(apiRoutes.find((row: any) => row.routeId === 'chat.create').status, 'gateway-source-observed');
  assert.equal(apiRoutes.find((row: any) => row.routeId === 'videos.download').path, '/videos/{video_id}/content');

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
  const catalogUrl = new URL('/api/v2/ontologies', server.url);
  const catalog = await (await fetch(catalogUrl, { headers: { authorization: 'Bearer ' + token } })).json();
  assert.match(metadata.ontology.defaultBranchOntologyVersion, /^[0-9a-f-]{36}$/);
  assert.deepEqual(catalog.data.find(ontology => ontology.rid === model.rid), metadata.ontology);
  assert.deepEqual(metadata.actionTypesFullMetadata, {});
  const sdk = join(directory, 'sdk');
  await generateClientSdkVersionTwoPointZero(metadata,
    model.id, fs, sdk, 'module');
  const bundle = join(directory, 'sdk.mjs');
  await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
  return import(pathToFileURL(bundle).href);
}

test('generated OSDK compares Launcher and SetupWizard with their pinned upstream policies', async (t) => {
  const server = await startModuleControl(token);
  t.after(() => server.close());
  const {
    AndroidModulePolicy, AndroidSurfaceMetrics, AndroidPreviewSetupStep, AndroidThemeChoice,
    AndroidNativeAcceptance, AndroidVisualQaObservation, AwaiAccountPolicy,
  } = await generatedSdk(t, server);
  const client = createClient(server.url, model.rid, async () => token);
  const launcher = await client(AndroidModulePolicy).fetchOne('launcher3-quickstep');
  const wizard = await client(AndroidModulePolicy).fetchOne('setupwizard');

  const { data: visuals } = await client(AndroidVisualQaObservation).fetchPage();
  assert.deepEqual(Object.fromEntries(visuals.map(row => [row.name, row.status])), {
    '左レールの主要色': 'fail', '左レールの面色': 'pass', 'HOME の壁紙': 'needs-review',
  });
  const accent = visuals.find(row => row.tokenId === 'accent');
  assert.equal(accent.expected, '#b5cfff');
  assert.equal(accent.observed, '#ffcfb5');
  assert.equal((await accent.$link.designToken.fetchOne()).tokenId, 'accent');
  assert.equal((await accent.$link.nativeDesignBinding.fetchOne()).bindingId, 'launcher3-quickstep-rail');

  const account = await client(AwaiAccountPolicy).fetchOne('awai-account');
  const { data: methods } = await account.$link.authenticationMethods.fetchPage();
  assert.deepEqual(new Set(methods.map(row => row.authId)), new Set(['wallet-siwe', 'awai-passkey']));
  const { data: [grant] } = await account.$link.grantPolicies.fetchPage();
  assert.equal((await grant.$link.app.fetchOne()).packageName, 'network.itonami.app');
  assert.equal(grant.proofSchema, 'awai.host-account.v1');
  assert.match(grant.lifetime, /30秒/);
  assert.match(grant.freshApproval, /各操作/);
  assert.match(grant.status, /offline-android-emulator-verified/);
  assert.match(grant.status, /acceptance-pending/);
  assert.match(grant.runtimeEvidence, /4\/4/);

  const { data: nativeAcceptance } = await client(AndroidNativeAcceptance).fetchPage();
  assert.deepEqual(new Set(nativeAcceptance.map(row => row.checkId)), new Set([
    'left-taskbar', 'window-move-resize', 'fullscreen-overlap',
    'overview-resume', 'setupwizard-three-button',
  ]));
  assert.deepEqual(Object.fromEntries(nativeAcceptance.map(row => [row.checkId, row.vmStatus])), {
    'left-taskbar': 'pass', 'window-move-resize': 'pass', 'fullscreen-overlap': 'fail',
    'overview-resume': 'partial', 'setupwizard-three-button': 'fail',
  });
  for (const row of nativeAcceptance) {
    assert.equal(row.apkStatus, 'development-apk-verified');
    assert.match(row.apkSha256, /^[a-f0-9]{64}$/);
    assert.equal(row.physicalStatus, 'blocked');
    assert.ok(row.vmRunId && row.vmEnvironment && row.vmEvidence);
    const binding = await row.$link.nativeDesignBinding.fetchOne();
    assert.equal(binding.bindingId, row.nativeDesignBindingId);
    const { data: linked } = await binding.$link.nativeAcceptance.fetchPage();
    assert.ok(linked.some(check => check.checkId === row.checkId));
  }

  const { data: setupSteps } = await client(AndroidPreviewSetupStep).fetchPage();
  const orderedSteps = setupSteps.sort((a, b) => a.position - b.position);
  assert.equal(orderedSteps.length, 16);
  assert.equal(orderedSteps[0].stepId, 'bluetooth_setup');
  assert.equal(orderedSteps.at(-1).stepId, 'finish');
  assert.equal(orderedSteps.filter(step => step.condition).length, 5);
  assert.ok(orderedSteps.every(step => step.nativeGap && step.nativeStatus === 'not-qualified'));
  const navigationStep = orderedSteps.find(step => step.stepId === 'navigation_settings');
  const { data: navigationPolicies } = await navigationStep.$link.navigationPolicies.fetchPage();
  assert.deepEqual(navigationPolicies.map(policy => policy.controls), ['戻る・ホーム・履歴']);
  const { data: manifestComponents } = await wizard.$link.manifestComponents.fetchPage();
  assert.equal(manifestComponents.filter(row => row.componentKind === 'activity').length, 20);
  assert.equal(manifestComponents.filter(row => row.componentKind === 'activity' && row.baselineCanonicalName).length, 18);
  assert.equal(manifestComponents.filter(row => row.componentKind === 'receiver').length, 1);
  assert.equal((await wizard.$link.customizations.fetchPage()).data.length, 18);
  assert.equal((await wizard.$link.deviceRules.fetchPage()).data.length, 19);
  assert.equal((await wizard.$link.setupSources.fetchPage()).data.length, 8);
  const platform = await launcher.$link.platform.fetchOne();
  const { data: layers } = await platform.$link.desktopLayers.fetchPage();
  assert.equal(layers.length, 5);
  const grouped = await Promise.all(layers.map(layer => layer.$link.components.fetchPage()));
  const catalog = grouped.flatMap(page => page.data);
  assert.equal(new Set(catalog.map(row => row.componentId)).size, 51);
  const flags = (await Promise.all(catalog.map(row => row.$link.flags.fetchPage()))).flatMap(page => page.data);
  assert.equal(flags.length, 34);
  assert.equal(flags.filter(row => row.group === 'taskbar').length, 13);
  assert.equal(flags.filter(row => row.declarationUrl).length, 14);
  assert.equal(flags.filter(row => row.publicSourceUrl).length, 32);
  assert.ok(flags.every(row => row.effectiveValue === 'unknown'));
  assert.equal((await platform.$link.desktopConfigurationMethods.fetchPage()).data.length, 10);
  const componentsWithAnchors = (await Promise.all(catalog.map(row => row.$link.sourceAnchors.fetchPage()))).flatMap(page => page.data);
  assert.equal(componentsWithAnchors.length, 17);
  assert.ok(componentsWithAnchors.every(row => row.sourceUrl.includes(row.revision) && row.symbols));
  const motions = (await Promise.all(catalog.map(row => row.$link.prototypeMotions.fetchPage()))).flatMap(page => page.data);
  assert.equal(motions.length, 7);
  assert.ok(motions.every(row => row.figmaFromUrl.includes('node-id=') && row.figmaToUrl.includes('node-id=')));
  assert.deepEqual(motions.filter(row => row.animation === 'instant').map(row => row.durationMs), [0]);


  for (const [i, step] of orderedSteps.entries()) {
    assert.equal(step.previousId, orderedSteps[i - 1]?.stepId ?? '');
    assert.equal(step.nextId, orderedSteps[i + 1]?.stepId ?? '');
    assert.equal((await step.$link.nativeBinding.fetchOne()).pageId, step.stepId);
  }
  const { data: themes } = await client(AndroidThemeChoice).fetchPage();
  assert.deepEqual(new Set(themes.map(row => row.themeId)), new Set(['asa', 'hiru', 'yoru', 'system']));

  const launcherChecks = (await launcher.$link.maturityChecks.fetchPage()).data;
  const wizardChecks = (await wizard.$link.maturityChecks.fetchPage()).data;
  assert.equal(launcherChecks.length, 4);
  assert.equal(wizardChecks.length, 3);
  for (const [policy, checks] of [[launcher, launcherChecks], [wizard, wizardChecks]]) {
    assert.match(policy.upstream, /\/tree\/[0-9a-f]{40}$/);
    for (const check of checks) {
      assert.equal((await check.$link.policy.fetchOne()).moduleId, policy.moduleId);
      assert.equal(check.deviceStatus, 'not-qualified-in-this-run');
      assert.ok(check.upstreamBehavior && check.awaiBehavior && check.nextAcceptance);
    }
  }
  assert.equal(launcherChecks.find(row => row.checkId === 'launcher-navigation').vmStatus, 'observed-in-vm');
  assert.equal(wizardChecks.find(row => row.checkId === 'wizard-japanese').vmStatus, 'candidate-retest-required');
  const totals: Record<string, number> = {};
  for (const check of [...launcherChecks, ...wizardChecks]) {
    const { data: evaluations } = await check.$link.qualityEvaluations.fetchPage();
    assert.ok(evaluations.length > 0);
    for (const evaluation of evaluations) {
      const linkedCheck = await evaluation.$link.maturityCheck.fetchOne();
      assert.equal(linkedCheck.checkId, check.checkId);
      assert.match(evaluation.scope, /ビルドホスト (?:QEMU\/KVM|VM)/);
      assert.ok(evaluation.procedure && evaluation.passCondition && evaluation.finding);
      if (evaluation.verdict === 'pass') assert.match(evaluation.evidence, /sha256:[0-9a-f]{64}/);
      totals[evaluation.verdict] = (totals[evaluation.verdict] ?? 0) + 1;
    }
  }
  assert.deepEqual(totals, { pass: 3, fail: 3, partial: 1, blocked: 2, 'not-run': 3 });
  for (const [policy, expectedPages] of [[launcher, 7], [wizard, 16]]) {
    const metric = await client(AndroidSurfaceMetrics).fetchOne(policy.moduleId);
    const { data: operations } = await policy.$link.surfaceOperations.fetchPage({ $pageSize: 100 });
    assert.equal(metric.operations, operations.length);
    assert.equal(new Set(operations.map(row => row.operationId)).size, operations.length);
    assert.equal(new Set(operations.map(row => row.pageId)).size, expectedPages);
    assert.equal(metric.pages, expectedPages);
    const { data: bindings } = await policy.$link.nativeDesignBindings.fetchPage();
    assert.equal(bindings.length, expectedPages);
    assert.deepEqual(new Set(bindings.map(row => row.pageId)), new Set(operations.map(row => row.pageId)));
    for (const binding of bindings) {
      assert.ok(binding.nativeElement && binding.platformContract && binding.designGap && binding.implementationUrl);
      assert.equal(binding.designStatus, binding.figmaUrl ? 'reference-with-reviewed-gap' : 'frame-needed');
      if (binding.figmaNodeId) assert.ok(binding.figmaUrl.endsWith(binding.figmaNodeId.replace(':', '-')));
      const { data: linked } = await binding.$link.operations.fetchPage();
      assert.deepEqual(linked.map(row => row.operationId).sort(), operations
        .filter(row => row.pageId === binding.pageId).map(row => row.operationId).sort());
    }
    const keyPage = policy.moduleId === 'setupwizard' ? 'welcome' : 'rail';
    const key = operations.find(row => row.pageId === keyPage);
    const bound = await key.$link.nativeDesignBinding.fetchOne();
    assert.match(bound.nativeElement, keyPage === 'welcome' ? /WelcomeActivity.*launch_accessibility/ : /TaskbarActivityContext.*ItonamiTaskbar/);
    assert.equal(bound.figmaNodeId, keyPage === 'welcome' ? '241:3' : '940:1013');
    assert.equal((await bound.$link.policy.fetchOne()).moduleId, policy.moduleId);
    assert.equal((await policy.$link.platform.fetchOne()).platformId, 'android-aosp');
    assert.equal(bound.canonicalName, keyPage === 'welcome' ? 'org.lineageos.setupwizard.WelcomeActivity'
      : 'com.android.launcher3.taskbar.TaskbarActivityContext');

    assert.equal(metric.passCount + metric.failCount + metric.partialCount
      + metric.blockedCount + metric.notRunCount, operations.length);
    assert.equal(metric.exercised, metric.passCount + metric.failCount + metric.partialCount);
    assert.equal(metric.releaseGate, 'blocked');
    assert.ok(metric.requiredOpen > 0 && metric.coveragePercent < 100);
  }
});

test('generated OSDK exposes the desktop design, companion APK entrances and numeric targets', async (t) => {
  const server = await startModuleControl(token);
  t.after(() => server.close());
  const { AwaiProduct, AndroidDesktopAcceptanceTarget, AndroidDesktopReferenceMapping } = await generatedSdk(t, server);
  const client = createClient(server.url, model.rid, async () => token);
  const launcher = await client(AwaiProduct).fetchOne('awai-launcher');
  const itonami = await client(AwaiProduct).fetchOne('itonami');
  const { data: launcherSurfaces } = await launcher.$link.desktopSurfaces.fetchPage();
  const { data: itonamiSurfaces } = await itonami.$link.desktopSurfaces.fetchPage();
  assert.deepEqual(launcherSurfaces.map(row => row.surfaceId).sort(), ['accounts', 'desktop-layout', 'hosts', 'ports']);
  assert.deepEqual(itonamiSurfaces.map(row => row.surfaceId), ['bots']);

  const registrations = [];
  for (const surface of [...launcherSurfaces, ...itonamiSurfaces]) {
    assert.match(surface.designBaseline, /^Codex desktop/);
    assert.equal(surface.implementationStatus, 'proposed');
    const { data: entries } = await surface.$link.launcherEntries.fetchPage();
    for (const entry of entries) {
      assert.equal((await entry.$link.surface.fetchOne()).surfaceId, surface.surfaceId);
      assert.equal(entry.registrationState, 'design-only');
      registrations.push([entry.route, entry.slot, entry.apkRole]);
    }
  }
  assert.deepEqual(registrations.sort(), [
    ['accounts', 'footer-left', 'connection-manager-apk'],
    ['bots', 'left-navigation', 'itonami-bots-apk'],
    ['hosts', 'footer-right', 'connection-manager-apk'],
    ['ports', 'footer-right', 'connection-manager-apk'],
  ]);
  const { data: targets } = await client(AndroidDesktopAcceptanceTarget).fetchPage();
  assert.equal(targets.length, 10);
  assert.ok(targets.every(row => row.measurementStatus === 'not-measured' && Number.isFinite(row.targetValue)));
  assert.equal(targets.find(row => row.targetId === 'layout-occlusion').targetValue, 0);
  assert.equal(targets.find(row => row.targetId === 'accounts-two-connections').targetValue, 2);
  const { data: mappings } = await client(AndroidDesktopReferenceMapping).fetchPage({ $pageSize: 100 });
  assert.equal(mappings.length, 28);
  assert.equal(new Set(mappings.map(row => row.mappingId)).size, mappings.length);
  assert.deepEqual(new Set(mappings.map(row => row.area)), new Set(['画面', '操作', 'エージェント', '開発', '運用', '接続']));
  assert.ok(mappings.every(row => row.codexEvidence && row.orcaEvidence && row.awaiGap && row.androidContract && row.acceptance));
  const terminal = mappings.find(row => row.mappingId === 'terminal');
  assert.equal((await terminal.$link.owner.fetchOne()).productId, 'awai-os');
  const { data: launcherMappings } = await launcher.$link.desktopReferenceMappings.fetchPage();
  assert.ok(launcherMappings.some(row => row.mappingId === 'right-pane'));
  const { data: designTokens } = await launcher.$link.desktopDesignTokens.fetchPage({ $pageSize: 100 });
  assert.ok(designTokens.length >= 50);
  assert.equal(new Set(designTokens.map(row => row.cssVariable)).size, designTokens.length);
  assert.deepEqual(new Set(designTokens.map(row => row.category)), new Set(['color', 'type', 'spacing', 'shape', 'size', 'state']));
  assert.ok(designTokens.every(row => row.androidStatus === 'pending-native-validation' && row.decision && row.appliesTo && Boolean(row.reference) === Boolean(row.figmaToken)));
  const focusRing = designTokens.find(row => row.tokenId === 'focus-ring');
  assert.equal(focusRing.value, '2px');
  assert.equal((await focusRing.$link.owner.fetchOne()).productId, 'awai-launcher');
  const accent = designTokens.find(row => row.tokenId === 'accent');
  assert.deepEqual([accent.value, accent.darkValue], ['#1e50a2', '#b5cfff']);
  assert.match(accent.figmaToken, /Awai Android v2 · semantic \/ android\/primary/);
  const { data: components } = await launcher.$link.desktopDesignComponents.fetchPage();
  assert.deepEqual(components.map(row => row.componentId).sort(), ['chrome', 'composer', 'conversation', 'detail', 'dialog', 'footer', 'lists', 'navigation', 'shell']);
  const ids = new Set(designTokens.map(row => row.tokenId));
  assert.ok(components.every(row => row.behavior && row.acceptance && row.tokenIds.split(' ').every(id => ids.has(id))));
  const uses = await Promise.all(components.map(component => component.$link.tokenUses.fetchPage()));
  assert.deepEqual(new Set(uses.flatMap(page => page.data.map(use => use.tokenId))), ids);
  const composer = components.find(row => row.componentId === 'composer');
  const { data: composerUses } = await composer.$link.tokenUses.fetchPage();
  const primary = composerUses.find(row => row.tokenId === 'accent');
  assert.equal((await primary.$link.token.fetchOne()).tokenId, 'accent');
  const component = await primary.$link.designComponent.fetchOne();
  const experience = await component.$link.experienceReference.fetchOne();
  assert.deepEqual([experience.mappingId, experience.semanticScope], ['composer', 'app-owned']);
  const anchor = await experience.$link.nativeAnchor.fetchOne();
  assert.equal(anchor.canonicalName, 'android.app.ActivityOptions.setLaunchBounds');
  const module = await anchor.$link.policy.fetchOne();
  assert.equal(module.moduleTarget, 'Launcher3QuickStep');
  const platform = await module.$link.platform.fetchOne();
  assert.equal(platform.platformId, 'android-aosp');
  assert.match(platform.experienceRoles, /Codex.*Orca.*Agent OS/);
  assert.ok(mappings.every(row => row.nativeDesignBindingId && row.semanticScope));


});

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
    assert.equal(evidence.length, item.qaId === '7735hs-murakumo-ipc-signatures' ? 5 : 2);
    for (const row of evidence) {
      assert.ok(row.reference && row.finding && row.limitation);
      if (row.scope === 'isolated-buildhost-vm-runtime') {
        assert.match(row.artifactSha256, /^[a-f0-9]{64}$/);
        assert.match(row.reference, /buildhost\//);
      } else {
        assert.equal(new URL(row.sourceUrl).protocol, 'https:');
      }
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


test('visual checkpoint recognizes a matching wallpaper and a mismatched capture', () => {
  const pixels = Buffer.alloc(1920 * 1080 * 3);
  const header = Buffer.from('P6\n1920 1080\n255\n');
  const mark = (x: number, y: number, color: string) => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        Buffer.from(color, 'hex').copy(pixels, ((y + dy) * 1920 + x + dx) * 3);
      }
    }
  };
  mark(110, 113, 'b5cfff');
  mark(25, 370, '272422');
  const approvedReference = Buffer.concat([header, pixels]);
  const input = { capture: approvedReference, captureName: 'correct.ppm', runId: 'test-home',
    buildSha256: 'a'.repeat(64), observedOn: '2026-12-04', theme: 'yoru' as const, approvedReference };
  assert.deepEqual(inspectLauncherHome(input).map(row => row.status), ['pass', 'pass', 'pass']);
  mark(300, 675, 'ffffff');
  const mismatched = inspectLauncherHome({ ...input, capture: Buffer.concat([header, pixels]) });
  assert.equal(mismatched.at(-1)?.status, 'fail');
  assert.throws(() => inspectLauncherHome({ ...input, capture: header }), /1920×1080/);
});
