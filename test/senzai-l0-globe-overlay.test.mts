// Senzai Wave 2C tests: L0 3D GlobeView projection, browser-safe deck.gl overlay,
// scale-gated lazy LOD, Object View & Vertex What-if immutability, and CARv2 export parity
// (codex:AWAI-4821 / parent AWAI-4756 / item:1718).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { CarV2Reader } from '../src/snapshot-v2/carv2.mts';
import { decodeDagCbor } from '../src/dag-cbor.mts';
import { canonicalJsonStringify, sha256Prefixed } from '../src/ontology/latent-entity-schema.mts';
import { buildLatentEntityFixtureBundle } from '../src/latent-entity/fixture.mts';
import {
  SENZAI_L0_SCALE_LEVEL,
  assertSenzaiL0ScaleLevel,
  projectSenzaiFixtureL0Globe,
  projectSenzaiL0Globe,
  validateSenzaiL0GlobeProjection,
} from '../ontology/geo-domains/senzai-l0-globe-projection.mts';
import {
  SENZAI_AUTHORITY_NOTICE,
  SENZAI_INK_WASHI_PALETTE,
  SENZAI_OVERLAY_ACTIVE_SCALE,
  buildSenzaiGlobeOverlay,
  cosmicScaleToSenzaiScaleLevel,
} from '../web/src/earth-map/senzai-latent-overlay.mts';
import {
  DEFAULT_README_PATH,
  DEFAULT_RECEIPT_PATH,
  SENZAI_L0_OPTION_A,
  SENZAI_L0_OPTION_B,
  SENZAI_L0_OPTION_C,
  buildSenzaiL0GlobeDesignDecision,
  buildSenzaiL0GlobeExportArtifacts,
  recomputeSenzaiL0GlobeDesignDecision,
} from '../scripts/senzai-l0-globe-export.mts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

test('senzai-overlay: strict L0-earth-surface lazy LOD returns [] and zero compute on L1-L4', () => {
  assert.equal(cosmicScaleToSenzaiScaleLevel('earth'), 'L0-earth-surface');
  assert.equal(cosmicScaleToSenzaiScaleLevel('earth-moon'), 'L1-earth-moon');
  assert.equal(cosmicScaleToSenzaiScaleLevel('solar-system'), 'L2-solar-system');
  assert.equal(cosmicScaleToSenzaiScaleLevel('milky-way'), 'L3-milky-way');
  assert.equal(cosmicScaleToSenzaiScaleLevel('cosmos'), 'L4-cosmos');

  const inactiveScales = [
    'L1',
    'L2',
    'L3',
    'L4',
    'L1-earth-moon',
    'L2-solar-system',
    'L3-milky-way',
    'L4-cosmos',
    'earth-moon',
    'solar-system',
    'milky-way',
    'cosmos',
    'earth',
    '',
  ];
  for (const activeScale of inactiveScales) {
    let getBundleCalls = 0;
    const res = buildSenzaiGlobeOverlay({
      activeScale,
      getBundle: () => {
        getBundleCalls += 1;
        throw new Error(`getBundle must NEVER run at scale ${activeScale}`);
      },
      whatIfPerturbation: {
        indicatorWeightMultipliers: { 'vehicle-production': 1.5 },
      },
    });
    assert.equal(res.active, false, activeScale);
    assert.deepEqual(res.layers, [], activeScale);
    assert.equal(res.computedNodes, 0, activeScale);
    assert.equal(res.computedArcs, 0, activeScale);
    assert.deepEqual(res.nodes, [], activeScale);
    assert.deepEqual(res.arcs, [], activeScale);
    assert.equal(res.objectViewCard, null, activeScale);
    assert.equal(res.whatIfResult, null, activeScale);
    assert.equal(getBundleCalls, 0, activeScale);
    assert.deepEqual(res.guardrails.externalHosts, []);
  }
});

test('senzai-projection: rejects non-L0-earth-surface scaleLevel inputs and records', () => {
  const bundle = buildLatentEntityFixtureBundle();

  for (const badScale of ['L1', 'L2', 'L3', 'L4', 'L1-earth-moon', 'L2-solar-system', 'L3-milky-way', 'L4-cosmos', 'earth-moon', 'solar-system', 'milky-way', 'cosmos', '']) {
    assert.throws(() => assertSenzaiL0ScaleLevel(badScale), /senzai-l0-scale-rejected/, badScale);
    assert.throws(
      () => projectSenzaiL0Globe({ scaleLevel: badScale, bundle }),
      /senzai-l0-scale-rejected/,
      badScale,
    );
  }

  for (const badRecordScale of ['L1-earth-moon', 'L2-solar-system', 'L3-milky-way', 'L4-cosmos']) {
    const mutatedHyp = { ...bundle.hypotheses[0]!, scaleLevel: badRecordScale as unknown as typeof SENZAI_L0_SCALE_LEVEL };
    assert.throws(
      () => projectSenzaiL0Globe({
        scaleLevel: SENZAI_L0_SCALE_LEVEL,
        bundle: {
          ...bundle,
          hypotheses: [mutatedHyp, ...bundle.hypotheses.slice(1)],
        },
      }),
      /senzai-l0-scale-rejected/,
      badRecordScale,
    );
  }
});

test('browser safety & zero external hosts: no node:* imports, fetch(), or external hosts in overlay', () => {
  const overlayRel = 'web/src/earth-map/senzai-latent-overlay.mts';
  const projectionRel = 'ontology/geo-domains/senzai-l0-globe-projection.mts';
  const scriptRel = 'scripts/senzai-l0-globe-export.mts';
  const externalHostRe = /ssd\.jpl\.nasa\.gov|api\.nasa\.gov|tile\.openstreetmap\.org|api\.mapbox\.com|maps\.googleapis\.com|unpkg\.com|cdn\.jsdelivr\.net|https?:\/\//i;

  const overlaySource = readFileSync(path.join(REPO_ROOT, overlayRel), 'utf8');
  assert.ok(!/from\s+['"]node:/.test(overlaySource), 'browser overlay must not import node:*');
  assert.ok(!overlaySource.includes('latent-entity-schema.mts'), 'browser overlay must not import node-crypto schema');
  assert.ok(!overlaySource.includes('senzai-l0-globe-projection.mts'), 'browser overlay must not import projection module');
  assert.ok(!/\bfetch\s*\(/.test(overlaySource), 'browser overlay must not call fetch()');
  assert.ok(!externalHostRe.test(overlaySource), 'browser overlay must not contain external host URLs');

  // Verify relative imports of browser overlay are also free of node:* imports.
  const importMatches = [...overlaySource.matchAll(/from\s+['"](\.[^'"]+)['"]/g)];
  assert.ok(importMatches.length >= 2);
  for (const m of importMatches) {
    const targetPath = path.resolve(path.dirname(path.join(REPO_ROOT, overlayRel)), m[1]!);
    const targetSrc = readFileSync(targetPath, 'utf8');
    assert.ok(!/from\s+['"]node:/.test(targetSrc), `transitive import ${m[1]} must not import node:*`);
  }

  for (const rel of [overlayRel, projectionRel, scriptRel]) {
    const src = readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.ok(!src.includes('dangerouslySetInnerHTML'), `${rel} must not use dangerouslySetInnerHTML`);
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(src), `${rel} must not contain literal unicode escapes`);
  }
  const projectionSource = readFileSync(path.join(REPO_ROOT, projectionRel), 'utf8');
  assert.ok(!/\bfetch\s*\(/.test(projectionSource), 'projection must not call fetch()');
  assert.ok(!externalHostRe.test(projectionSource), 'projection must not reference external hosts');
});

test('senzai guardrails: enforces hypothesis, non-empty falsifiers, dataEqualsAuthority=false, and rejects verdict/PII', () => {
  const proj = projectSenzaiFixtureL0Globe();
  assert.equal(validateSenzaiL0GlobeProjection(proj).ok, true);
  assert.equal(proj.guardrails.externalApisUsed, false);
  assert.deepEqual(proj.guardrails.externalHosts, []);
  assert.equal(proj.guardrails.b2Compatible, true);
  assert.equal(proj.guardrails.r2Used, false);
  assert.equal(proj.guardrails.durableObjectsUsed, false);
  assert.equal(proj.guardrails.fullTextBytesHeld, 0);
  assert.equal(proj.guardrails.piiExcluded, true);
  assert.equal(proj.guardrails.proposalOnly, true);
  assert.equal(proj.guardrails.grantsAuthority, false);
  assert.equal(proj.guardrails.dataEqualsAuthority, false);
  assert.equal(proj.guardrails.epistemicStatus, 'hypothesis');
  assert.equal(proj.guardrails.observedPromotion, 'forbidden');
  assert.equal(proj.guardrails.verdictProhibited, true);
  assert.equal(proj.guardrails.singlePrimaryKeyForced, false);

  for (const node of proj.nodes) {
    assert.equal(node.epistemicStatus, 'hypothesis');
    assert.equal(node.observedPromotion, 'forbidden');
    assert.equal(node.dataEqualsAuthority, false);
    assert.ok(node.falsifiers.length >= 1);
    assert.equal(node.dataOrigin, 'synthetic-contract-check');
    const norm = Math.hypot(node.ecefUnit[0], node.ecefUnit[1], node.ecefUnit[2]);
    assert.ok(Math.abs(norm - 1) < 1e-4, `ecefUnit norm=${norm}`);
  }
  assert.equal(proj.summary.unmeasuredConfidenceCount, 1);

  // Tampered projection digest and guardrail violations fail closed.
  assert.equal(validateSenzaiL0GlobeProjection({ ...proj, projectionDigest: sha256Prefixed('tampered') }).ok, false);
  assert.equal(validateSenzaiL0GlobeProjection({
    ...proj,
    guardrails: { ...proj.guardrails, dataEqualsAuthority: true },
  }).ok, false);
  assert.equal(validateSenzaiL0GlobeProjection({
    ...proj,
    guardrails: { ...proj.guardrails, externalHosts: ['https://example.invalid'] },
  }).ok, false);

  const bundle = buildLatentEntityFixtureBundle();
  const baseHyp = bundle.hypotheses[0]!;
  const badVariants = [
    { epistemicStatus: 'observed' },
    { observedPromotion: 'allowed' },
    { falsifiersJson: '[]' },
    { falsifiersJson: '' },
    { dataEqualsAuthority: true },
    { proposalOnly: false },
    { grantsAuthority: true },
    { verdictProhibited: false },
    { piiExcluded: false },
    { fullTextBytesHeld: 8 },
    { verdict: 'guilty' },
    { guiltScore: 0.9 },
    { email: 'person@example.invalid' },
    { myNumber: '000000000000' },
  ];
  for (const patch of badVariants) {
    const tampered = {
      ...bundle,
      hypotheses: [{ ...baseHyp, ...patch } as unknown as typeof baseHyp, ...bundle.hypotheses.slice(1)],
    };
    assert.throws(() => projectSenzaiL0Globe({ scaleLevel: SENZAI_L0_SCALE_LEVEL, bundle: tampered }), JSON.stringify(patch));
    assert.throws(() => buildSenzaiGlobeOverlay({ activeScale: SENZAI_OVERLAY_ACTIVE_SCALE, bundle: tampered }), JSON.stringify(patch));
  }
});

test('senzai-overlay: split/merge lineage preserved (singlePrimaryKeyForced=false) and Ink & Washi _GlobeView/2D layers', () => {
  const bundle = buildLatentEntityFixtureBundle();
  const globeRes = buildSenzaiGlobeOverlay({
    activeScale: SENZAI_OVERLAY_ACTIVE_SCALE,
    bundle,
    projectionMode: 'globe',
    theme: 'paper',
  });
  const map2dRes = buildSenzaiGlobeOverlay({
    activeScale: SENZAI_OVERLAY_ACTIVE_SCALE,
    bundle,
    projectionMode: '2d',
    theme: 'night',
  });

  assert.equal(globeRes.active, true);
  assert.equal(globeRes.deckView, '_GlobeView');
  assert.equal(globeRes.layers.length, 3);
  assert.equal(globeRes.computedNodes, 6);
  assert.equal(globeRes.computedArcs, 5);
  assert.equal(SENZAI_INK_WASHI_PALETTE.paper.vermilionHex, '#b93815');
  assert.equal(SENZAI_INK_WASHI_PALETTE.night.vermilionHex, '#f97316');

  assert.equal(map2dRes.active, true);
  assert.equal(map2dRes.deckView, 'MapView');
  assert.equal(map2dRes.layers.length, 3);

  const globeArcLayer = globeRes.layers.find((l) => l.layerType === 'ArcLayer')!;
  const map2dArcLayer = map2dRes.layers.find((l) => l.layerType === 'ArcLayer')!;
  assert.equal(globeArcLayer.props.greatCircle, true);
  assert.equal(map2dArcLayer.props.greatCircle, false);

  const splits = globeRes.arcs.filter((a) => a.transitionKind === 'split');
  const merges = globeRes.arcs.filter((a) => a.transitionKind === 'merge');
  const persists = globeRes.arcs.filter((a) => a.transitionKind === 'persist');
  assert.equal(splits.length, 2);
  assert.equal(splits.every((a) => a.fromBranchCount === 2 && a.singlePrimaryKeyForced === false), true);
  assert.equal(merges.length, 2);
  assert.equal(merges.every((a) => a.toBranchCount === 2 && a.singlePrimaryKeyForced === false), true);
  assert.equal(persists.length, 1);
  assert.equal(persists[0]!.coassignmentScore, null);

  // Reject forced single primary key on lineage assertions.
  const badLineage = {
    ...bundle,
    lineageAssertions: [
      { ...bundle.lineageAssertions[0]!, singlePrimaryKeyForced: true as unknown as false },
      ...bundle.lineageAssertions.slice(1),
    ],
  };
  assert.throws(() => projectSenzaiL0Globe({ scaleLevel: SENZAI_L0_SCALE_LEVEL, bundle: badLineage }));
  assert.throws(() => buildSenzaiGlobeOverlay({ activeScale: SENZAI_OVERLAY_ACTIVE_SCALE, bundle: badLineage }));
});

test('senzai-overlay: Object View card and Vertex What-if perturbation immutability + proposalOnly', () => {
  const frozenBundle = deepFreeze(buildLatentEntityFixtureBundle());
  const beforeCanonical = canonicalJsonStringify(frozenBundle);

  const res = buildSenzaiGlobeOverlay({
    activeScale: SENZAI_OVERLAY_ACTIVE_SCALE,
    bundle: frozenBundle,
    projectionMode: 'globe',
    theme: 'paper',
    selectedLatentId: 'lat-jp-q1-alpha',
    whatIfPerturbation: {
      scenarioLabel: 'veh-boost-and-drop-disease',
      indicatorWeightMultipliers: { 'vehicle-production': 1.25 },
      confidenceDelta: -0.05,
      excludeIndicatorKinds: ['disease-incidence'],
    },
  });

  assert.equal(res.active, true);
  assert.equal(canonicalJsonStringify(frozenBundle), beforeCanonical);

  const whatIf = res.whatIfResult!;
  assert.equal(whatIf.proposalOnly, true);
  assert.equal(whatIf.grantsAuthority, false);
  assert.equal(whatIf.dataEqualsAuthority, false);
  assert.equal(whatIf.epistemicStatus, 'hypothesis');
  assert.equal(whatIf.observedPromotion, 'forbidden');
  assert.equal(whatIf.verdictProhibited, true);
  assert.equal(whatIf.mutatesSourceSnapshot, false);
  assert.equal(whatIf.perturbedConfidenceByLatentId['lat-jp-q1-alpha'], 0.67);
  // Unmeasured null confidence MUST stay null under perturbation.
  assert.equal(whatIf.perturbedConfidenceByLatentId['lat-jp-q3-west'], null);

  const card = res.objectViewCard!;
  assert.equal(card.objectType, 'LatentEntityHypothesis');
  assert.equal(card.latentId, 'lat-jp-q1-alpha');
  assert.equal(card.epistemicBanner.status, 'hypothesis');
  assert.equal(card.epistemicBanner.observedPromotion, 'forbidden');
  assert.equal(card.epistemicBanner.dataEqualsAuthority, false);
  assert.equal(card.epistemicBanner.authorityNotice, SENZAI_AUTHORITY_NOTICE);
  assert.ok(card.falsifiers.length >= 1);
  assert.equal(card.lineageTransitions.singlePrimaryKeyForced, false);
  assert.equal(card.lineageTransitions.hasSplit, true);
  const vehLoading = card.indicatorLoadings.find((l) => l.indicatorKind === 'vehicle-production')!;
  const disLoading = card.indicatorLoadings.find((l) => l.indicatorKind === 'disease-incidence')!;
  assert.equal(vehLoading.weight, 0.78);
  assert.equal(vehLoading.perturbedWeight, 0.975);
  assert.equal(disLoading.excludedByWhatIf, true);
  assert.equal(disLoading.perturbedWeight, 0);

  // Reject NaN/Infinity/negative multipliers fail-closed.
  for (const badMult of [Number.NaN, Number.POSITIVE_INFINITY, -0.5]) {
    assert.throws(
      () => buildSenzaiGlobeOverlay({
        activeScale: SENZAI_OVERLAY_ACTIVE_SCALE,
        bundle: frozenBundle,
        whatIfPerturbation: { indicatorWeightMultipliers: { 'vehicle-production': badMult } },
      }),
      /senzai-whatif-invalid-perturbation/,
      String(badMult),
    );
  }
});

test('senzai-l0-globe-export: double-run byte-identity, CARv2 0x0401 readback, DesignDecision, and evidence parity', () => {
  const a1 = buildSenzaiL0GlobeExportArtifacts();
  const a2 = buildSenzaiL0GlobeExportArtifacts();

  assert.equal(a1.receiptJson, a2.receiptJson);
  assert.equal(a1.readmeMarkdown, a2.readmeMarkdown);
  assert.equal(a1.overlayBundleJson, a2.overlayBundleJson);
  assert.equal(a1.overlayCid, a2.overlayCid);
  assert.equal(a1.manifestCid, a2.manifestCid);
  assert.equal(a1.carv2Sha256, a2.carv2Sha256);
  assert.equal(a1.receipt.receiptSha256, a2.receipt.receiptSha256);
  assert.equal(Buffer.compare(Buffer.from(a1.carv2Bytes), Buffer.from(a2.carv2Bytes)), 0);

  // Independent CARv2 0x0401 readback & gzip overlay decode verification.
  const reader = new CarV2Reader(a1.carv2Bytes);
  assert.equal(reader.roots[0], a1.manifestCid);
  assert.equal(reader.indexedBlockCount, 2);
  const manifestRaw = reader.getBlock(a1.manifestCid, { verify: true });
  const decodedManifest = decodeDagCbor(manifestRaw).value as Map<string, unknown>;
  assert.equal(decodedManifest.get('scaleLevel'), 'L0-earth-surface');
  assert.equal(decodedManifest.get('b2Compatible'), true);
  assert.equal(decodedManifest.get('r2Used'), false);
  assert.equal(decodedManifest.get('durableObjectsUsed'), false);
  assert.equal(decodedManifest.get('fullTextBytesHeld'), 0n);
  assert.equal(decodedManifest.get('piiExcluded'), true);
  assert.deepEqual(decodedManifest.get('externalHosts'), []);

  const gzBlock = reader.getBlock(a1.overlayCid, { verify: true });
  const unpackedJson = gunzipSync(gzBlock).toString('utf8');
  assert.equal(unpackedJson, a1.overlayBundleJson);

  // DesignDecision parity.
  const decision = buildSenzaiL0GlobeDesignDecision();
  assert.equal(decision.chosenOptionId, SENZAI_L0_OPTION_A);
  assert.equal(decision.requiresOwner, false);
  assert.equal(decision.outcome, 'agent-executes');
  const totals = new Map(decision.totals.map((t) => [t.optionId, t.total]));
  assert.ok((totals.get(SENZAI_L0_OPTION_A) ?? 0) > (totals.get(SENZAI_L0_OPTION_B) ?? 0));
  assert.ok((totals.get(SENZAI_L0_OPTION_B) ?? 0) > (totals.get(SENZAI_L0_OPTION_C) ?? 0));
  const recomputed = recomputeSenzaiL0GlobeDesignDecision(decision);
  assert.equal(recomputed.winner, SENZAI_L0_OPTION_A);
  assert.equal(recomputed.inputsDigest, decision.inputsDigest);

  // Committed evidence matches deterministically regenerated output byte-for-byte.
  const committedReceipt = readFileSync(DEFAULT_RECEIPT_PATH, 'utf8');
  const committedReadme = readFileSync(DEFAULT_README_PATH, 'utf8');
  assert.equal(committedReceipt, a1.receiptJson);
  assert.equal(committedReadme, a1.readmeMarkdown);
});
