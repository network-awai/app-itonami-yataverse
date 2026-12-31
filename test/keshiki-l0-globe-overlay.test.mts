// Keshiki Wave 2C tests: L0 3D GlobeView projection, browser-safe deck.gl overlay,
// lazy PLATEAU L-1..L-3 spatial join descriptors, strict scale-gated LOD,
// fail-closed PII/epistemic/storage guardrails, null preservation, and CARv2 export parity
// (codex:AWAI-5027 / parent AWAI-5022 / item:1754).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { CarV2Reader } from '../src/snapshot-v2/carv2.mts';
import { decodeDagCbor } from '../src/dag-cbor.mts';
import {
  KESHIKI_ALLOWED_SCALE_LEVEL,
  canonicalJsonStringify,
  keshikiConnectorId,
  sha256Prefixed,
  type ImagerySceneObservation,
  type KeshikiBundle,
} from '../src/ontology/keshiki-schema.mts';
import { buildKeshikiFixtureBundle } from '../src/keshiki/fixture.mts';
import { TOKYO_STATION_SUB_EARTH_MANIFEST } from '../ontology/sub-earth/tokyo-station-manifest.mts';
import {
  KESHIKI_L0_BASEMAP_MODE,
  KESHIKI_L0_DEFAULT_DECK_VIEW,
  KESHIKI_L0_DEFAULT_PROJECTION,
  KESHIKI_L0_SCALE_LEVEL,
  assertKeshikiL0ScaleLevel,
  projectKeshikiFixtureL0Globe,
  projectKeshikiL0Globe,
  validateKeshikiL0GlobeProjection,
} from '../ontology/geo-domains/keshiki-l0-globe-projection.mts';
import {
  KESHIKI_AUTHORITY_NOTICE,
  KESHIKI_INK_WASHI_PALETTE,
  KESHIKI_OVERLAY_ACTIVE_SCALE,
  KESHIKI_OVERLAY_BASEMAP_MODE,
  KESHIKI_OVERLAY_DEFAULT_PROJECTION,
  buildKeshikiImageryOverlay,
  requestPlateauScaleTransition,
  unifiedScaleToKeshikiScaleLevel,
} from '../web/src/earth-map/keshiki-imagery-overlay.mts';
import {
  DEFAULT_README_PATH,
  DEFAULT_RECEIPT_PATH,
  KESHIKI_L0_OPTION_A,
  KESHIKI_L0_OPTION_B,
  KESHIKI_L0_OPTION_C,
  buildKeshikiL0GlobeDesignDecision,
  buildKeshikiL0GlobeExportArtifacts,
  recomputeKeshikiL0GlobeDesignDecision,
} from '../scripts/keshiki-l0-globe-export.mts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

function makeScene(overrides: Partial<ImagerySceneObservation> & { sceneId: string }): ImagerySceneObservation {
  return {
    modality: 'satellite-optical',
    sourceId: 'sentinel-2-l2a-stac',
    sourceLicense: 'synthetic-contract-check-cc0',
    commercialOk: true,
    licenseVerified: true,
    scaleLevel: KESHIKI_ALLOWED_SCALE_LEVEL,
    lat: 35.6812,
    lon: 139.7671,
    bboxJson: JSON.stringify([139.758, 35.676, 139.774, 35.686]),
    capturedAt: '2026-12-20T00:00:00.000Z',
    recordedAt: '2026-12-29T00:00:00.000Z',
    cloudCoverPct: null,
    gsdMeters: null,
    piiGateStatus: 'not-applicable-orbital',
    b2PackCid: null,
    sha256Digest: sha256Prefixed(overrides.sceneId),
    dataOrigin: 'synthetic-contract-check',
    source: keshikiConnectorId('ImagerySceneObservation'),
    ...overrides,
  };
}

test('keshiki-overlay: strict L0-earth-surface lazy LOD returns [] and zero compute off L0', () => {
  assert.equal(unifiedScaleToKeshikiScaleLevel('tokyo-street'), 'L-3');
  assert.equal(unifiedScaleToKeshikiScaleLevel('tokyo-district'), 'L-2');
  assert.equal(unifiedScaleToKeshikiScaleLevel('tokyo-city'), 'L-1');
  assert.equal(unifiedScaleToKeshikiScaleLevel('earth'), 'L0-earth-surface');
  assert.equal(unifiedScaleToKeshikiScaleLevel('earth-moon'), 'L1-earth-moon');
  assert.equal(unifiedScaleToKeshikiScaleLevel('solar-system'), 'L2-solar-system');
  assert.equal(unifiedScaleToKeshikiScaleLevel('milky-way'), 'L3-milky-way');
  assert.equal(unifiedScaleToKeshikiScaleLevel('cosmos'), 'L4-cosmos');

  const inactiveScales = [
    'L-1',
    'L-2',
    'L-3',
    'L-4',
    'tokyo-city',
    'tokyo-district',
    'tokyo-street',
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
    const res = buildKeshikiImageryOverlay({
      activeScale,
      getBundle: () => {
        getBundleCalls += 1;
        throw new Error(`getBundle must NEVER run at scale ${activeScale}`);
      },
    });
    assert.equal(res.active, false, activeScale);
    assert.deepEqual(res.loadedScaleLevels, [], activeScale);
    assert.equal(res.eagerLoadSubEarth, false, activeScale);
    assert.deepEqual(res.layers, [], activeScale);
    assert.equal(res.computedScenes, 0, activeScale);
    assert.equal(res.computedObjects, 0, activeScale);
    assert.equal(res.computedDeltas, 0, activeScale);
    assert.equal(res.computedReconstructions, 0, activeScale);
    assert.equal(res.computedPlateauLinks, 0, activeScale);
    assert.deepEqual(res.scenes, [], activeScale);
    assert.deepEqual(res.objects, [], activeScale);
    assert.deepEqual(res.changeDeltas, [], activeScale);
    assert.deepEqual(res.reconstructions, [], activeScale);
    assert.deepEqual(res.plateauLinks, [], activeScale);
    assert.equal(res.objectViewCard, null, activeScale);
    assert.equal(getBundleCalls, 0, activeScale);
    assert.deepEqual(res.guardrails.externalHosts, []);
  }
});

test('keshiki-projection: rejects non-L0-earth-surface scaleLevel inputs and records', () => {
  const bundle = buildKeshikiFixtureBundle();

  for (const badScale of [
    'L-1',
    'L-2',
    'L-3',
    'L-4',
    'L1',
    'L2',
    'L3',
    'L4',
    'L1-earth-moon',
    'L2-solar-system',
    'L3-milky-way',
    'L4-cosmos',
    'tokyo-district',
    'earth',
    '',
  ]) {
    assert.throws(() => assertKeshikiL0ScaleLevel(badScale), /keshiki-l0-scale-rejected/, badScale);
    assert.throws(
      () => projectKeshikiL0Globe({ scaleLevel: badScale, bundle }),
      /keshiki-l0-scale-rejected/,
      badScale,
    );
  }

  for (const badRecordScale of ['L-2', 'L1-earth-moon', 'L2-solar-system', 'L3-milky-way', 'L4-cosmos']) {
    const tamperedScene = {
      ...bundle.scenes[0]!,
      scaleLevel: badRecordScale as unknown as typeof KESHIKI_L0_SCALE_LEVEL,
    };
    const tamperedObj = {
      ...bundle.detectedObjects[0]!,
      scaleLevel: badRecordScale as unknown as typeof KESHIKI_L0_SCALE_LEVEL,
    };
    assert.throws(
      () => projectKeshikiL0Globe({
        scaleLevel: KESHIKI_L0_SCALE_LEVEL,
        bundle: { ...bundle, scenes: [tamperedScene, ...bundle.scenes.slice(1)] },
      }),
      /keshiki-l0-scale-rejected/,
      `scene:${badRecordScale}`,
    );
    assert.throws(
      () => projectKeshikiL0Globe({
        scaleLevel: KESHIKI_L0_SCALE_LEVEL,
        bundle: { ...bundle, detectedObjects: [tamperedObj, ...bundle.detectedObjects.slice(1)] },
      }),
      /keshiki-l0-scale-rejected/,
      `object:${badRecordScale}`,
    );
  }
});

test('browser safety, globe-3d default, zero external tile APIs, and Ink & Washi 5-layer output', () => {
  const overlayRel = 'web/src/earth-map/keshiki-imagery-overlay.mts';
  const projectionRel = 'ontology/geo-domains/keshiki-l0-globe-projection.mts';
  const scriptRel = 'scripts/keshiki-l0-globe-export.mts';
  const externalHostRe = /ssd\.jpl\.nasa\.gov|api\.nasa\.gov|tile\.openstreetmap\.org|api\.mapbox\.com|maps\.googleapis\.com|unpkg\.com|cdn\.jsdelivr\.net|https?:\/\//i;

  const overlaySource = readFileSync(path.join(REPO_ROOT, overlayRel), 'utf8');
  assert.ok(!/from\s+['"]node:/.test(overlaySource), 'browser overlay must not import node:*');
  assert.ok(!overlaySource.includes('keshiki-schema.mts'), 'browser overlay must not import node-crypto schema');
  assert.ok(!overlaySource.includes('keshiki-l0-globe-projection.mts'), 'browser overlay must not import projection module');
  assert.ok(!/\bfetch\s*\(/.test(overlaySource), 'browser overlay must not call fetch()');
  assert.ok(!externalHostRe.test(overlaySource), 'browser overlay must not contain external host URLs');

  const importMatches = [...overlaySource.matchAll(/from\s+['"](\.[^'"]+)['"]/g)];
  assert.ok(importMatches.length >= 6);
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

  // Verify default globe-3d / _GlobeView, self-hosted /ipfs basemap, and 5 layers.
  const bundle = deepFreeze(buildKeshikiFixtureBundle());
  const beforeCanonical = canonicalJsonStringify(bundle);
  const globeRes = buildKeshikiImageryOverlay({
    activeScale: KESHIKI_OVERLAY_ACTIVE_SCALE,
    bundle,
    theme: 'paper',
  });
  const map2dRes = buildKeshikiImageryOverlay({
    activeScale: KESHIKI_OVERLAY_ACTIVE_SCALE,
    bundle,
    projectionMode: '2d',
    theme: 'night',
  });
  assert.equal(canonicalJsonStringify(bundle), beforeCanonical);

  assert.equal(globeRes.active, true);
  assert.equal(globeRes.defaultProjection, KESHIKI_OVERLAY_DEFAULT_PROJECTION);
  assert.equal(globeRes.deckView, '_GlobeView');
  assert.equal(globeRes.basemapMode, KESHIKI_OVERLAY_BASEMAP_MODE);
  assert.deepEqual(globeRes.loadedScaleLevels, ['L0-earth-surface']);
  assert.equal(globeRes.eagerLoadSubEarth, false);
  assert.ok(globeRes.basemapIpfsPaths.length >= 1);
  assert.ok(globeRes.basemapIpfsPaths.every((p) => /^\/ipfs\/bafkrei[a-z2-7]{52}$/.test(p)));
  assert.deepEqual(
    globeRes.layers.map((l) => l.id),
    [
      'keshiki-l0-scene-footprints',
      'keshiki-l0-detected-objects',
      'keshiki-l0-change-deltas',
      'keshiki-l0-3dgs-reconstructions',
      'keshiki-l0-plateau-cross-scale-markers',
    ],
  );
  assert.deepEqual(
    globeRes.layers.map((l) => l.layerType),
    ['PolygonLayer', 'ScatterplotLayer', 'ArcLayer', 'ScatterplotLayer', 'ScatterplotLayer'],
  );
  assert.equal(globeRes.layers.every((l) => l.deckView === '_GlobeView'), true);
  const globeArc = globeRes.layers.find((l) => l.layerType === 'ArcLayer')!;
  const map2dArc = map2dRes.layers.find((l) => l.layerType === 'ArcLayer')!;
  assert.equal(globeArc.props.greatCircle, true);
  assert.equal(map2dArc.props.greatCircle, false);
  assert.equal(map2dRes.deckView, 'MapView');
  assert.equal(map2dRes.defaultProjection, 'globe-3d');
  assert.equal(KESHIKI_INK_WASHI_PALETTE.paper.vermilionHex, '#b93815');
  assert.equal(KESHIKI_INK_WASHI_PALETTE.night.vermilionHex, '#f97316');

  assert.ok(globeRes.objectViewCard !== null);
  assert.equal(globeRes.objectViewCard!.epistemicBanner.badge, 'HYPOTHESIS');
  assert.equal(globeRes.objectViewCard!.epistemicBanner.status, 'hypothesis');
  assert.equal(globeRes.objectViewCard!.epistemicBanner.observedPromotion, 'forbidden');
  assert.equal(globeRes.objectViewCard!.epistemicBanner.dataEqualsAuthority, false);
  assert.equal(globeRes.objectViewCard!.epistemicBanner.authorityNotice, KESHIKI_AUTHORITY_NOTICE);
  assert.ok(globeRes.objectViewCard!.falsifiers.length >= 1);
  assert.ok(globeRes.objectViewCard!.plateauCrossScaleLinks.length >= 1);
});

test('PLATEAU L-1..L-3 lazy spatial join descriptors reference real pinned tiles with eagerLoadSubEarth=false', () => {
  const proj = projectKeshikiFixtureL0Globe();
  assert.equal(proj.defaultProjection, KESHIKI_L0_DEFAULT_PROJECTION);
  assert.equal(proj.defaultDeckView, KESHIKI_L0_DEFAULT_DECK_VIEW);
  assert.equal(proj.basemapMode, KESHIKI_L0_BASEMAP_MODE);
  assert.deepEqual(proj.loadedScaleLevels, ['L0-earth-surface']);
  assert.equal(proj.eagerLoadSubEarth, false);
  assert.equal(validateKeshikiL0GlobeProjection(proj).ok, true);

  assert.equal(proj.plateauLinks.length, 8);
  assert.deepEqual(proj.summary.plateauLinksByScale, { 'L-1': 3, 'L-2': 4, 'L-3': 1 });
  assert.deepEqual(proj.summary.plateauTileIds, [
    'tokyo-l1-city-corridors',
    'tokyo-l2-plateau-buildings',
    'tokyo-l3-street-objects',
  ]);

  const tileById = new Map(TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.map((t) => [t.id, t]));
  for (const link of proj.plateauLinks) {
    assert.notEqual(link.targetTileId, 'tokyo-l4-semantic-graph');
    const pinned = tileById.get(link.targetTileId);
    assert.ok(pinned, `expected pinned tile ${link.targetTileId}`);
    assert.equal(link.requiresScaleTransitionTo, pinned!.scaleId);
    assert.equal(link.targetTileCid, pinned!.cid);
    assert.equal(link.targetTileIpfsPath, pinned!.url);
    assert.equal(link.targetTileCompressedSha256, pinned!.compressedSha256);
    assert.equal(link.targetTileRawSha256, pinned!.rawSha256);
    assert.equal(link.targetTileReceiptCid, pinned!.receiptCid);
    assert.equal(link.targetTileH3Index, pinned!.h3Index);
    assert.equal(link.targetTileH3Resolution, pinned!.h3Resolution);
    assert.equal(link.sourceScaleLevel, 'L0-earth-surface');
    assert.equal(link.eagerLoadSubEarth, false);
    assert.equal(link.payloadLoaded, false);
    assert.equal(link.epistemicStatus, 'hypothesis');
    assert.equal(link.observedPromotion, 'forbidden');
    assert.equal(link.verdictProhibited, true);
    assert.equal(link.proposalOnly, true);
    assert.equal(link.grantsAuthority, false);
    assert.equal(link.dataEqualsAuthority, false);
    assert.equal(link.r2Used, false);
    assert.equal(link.fullTextBytesHeld, 0);
    assert.ok(link.falsifiers.length >= 1);
    assert.ok(link.targetFeaturedAnchorRids.length >= 1);
  }

  // Direct Tokyo Station bbox overlap sets spatialJoinKind === 'direct-bbox-intersection'.
  const fixture = buildKeshikiFixtureBundle();
  const directBundle: KeshikiBundle = {
    sourceAudits: fixture.sourceAudits,
    scenes: [makeScene({ sceneId: 'scn-tokyo-station-direct' })],
    detectedObjects: [],
    changeDeltas: [],
    reconstructions: [],
    entityLinks: [],
  };
  const directProj = projectKeshikiL0Globe({ scaleLevel: KESHIKI_L0_SCALE_LEVEL, bundle: directBundle });
  assert.equal(directProj.plateauLinks.length, 2);
  assert.equal(directProj.plateauLinks.every((l) => (
    l.spatialJoinKind === 'direct-bbox-intersection'
    && l.directBboxOverlap === true
    && l.corridorBufferApplied === false
  )), true);

  // Distant Osaka scene yields 0 PLATEAU links.
  const osakaBundle: KeshikiBundle = {
    sourceAudits: fixture.sourceAudits,
    scenes: [makeScene({
      sceneId: 'scn-osaka-far',
      lat: 34.69,
      lon: 135.5,
      bboxJson: JSON.stringify([135.45, 34.65, 135.55, 34.73]),
    })],
    detectedObjects: [],
    changeDeltas: [],
    reconstructions: [],
    entityLinks: [],
  };
  const osakaProj = projectKeshikiL0Globe({ scaleLevel: KESHIKI_L0_SCALE_LEVEL, bundle: osakaBundle });
  assert.equal(osakaProj.plateauLinks.length, 0);

  // Pure proposal-only transition descriptor performs zero I/O.
  const overlay = buildKeshikiImageryOverlay({ activeScale: KESHIKI_OVERLAY_ACTIVE_SCALE, bundle: fixture });
  assert.equal(overlay.active, true);
  const transition = requestPlateauScaleTransition(overlay.plateauLinks[0]!);
  assert.equal(transition.twoPinVerificationRequired, true);
  assert.equal(transition.eagerLoadSubEarth, false);
  assert.equal(transition.payloadLoaded, false);
  assert.equal(transition.proposalOnly, true);
  assert.equal(transition.grantsAuthority, false);
  assert.equal(transition.dataEqualsAuthority, false);
});

test('fail-closed negative controls: rejects observed promotion, empty falsifiers, unblurred street-view, PII/verdict, r2Used, and tampered projection', () => {
  const bundle = buildKeshikiFixtureBundle();

  // Observed promotion and empty falsifiers across objects, deltas, reconstructions, entityLinks.
  for (const patch of [
    { epistemicStatus: 'observed' },
    { observedPromotion: 'allowed' },
    { falsifiersJson: '[]' },
    { falsifiersJson: '' },
    { falsifiersJson: 'not-json' },
  ]) {
    const badObj = { ...bundle, detectedObjects: [{ ...bundle.detectedObjects[0]!, ...patch } as unknown as typeof bundle.detectedObjects[0], ...bundle.detectedObjects.slice(1)] };
    const badDelta = { ...bundle, changeDeltas: [{ ...bundle.changeDeltas[0]!, ...patch } as unknown as typeof bundle.changeDeltas[0], ...bundle.changeDeltas.slice(1)] };
    const badRecon = { ...bundle, reconstructions: [{ ...bundle.reconstructions[0]!, ...patch } as unknown as typeof bundle.reconstructions[0], ...bundle.reconstructions.slice(1)] };
    const badLink = { ...bundle, entityLinks: [{ ...bundle.entityLinks[0]!, ...patch } as unknown as typeof bundle.entityLinks[0], ...bundle.entityLinks.slice(1)] };
    for (const candidate of [badObj, badDelta, badRecon, badLink]) {
      assert.throws(() => projectKeshikiL0Globe({ scaleLevel: KESHIKI_L0_SCALE_LEVEL, bundle: candidate }), JSON.stringify(patch));
      assert.throws(() => buildKeshikiImageryOverlay({ activeScale: KESHIKI_OVERLAY_ACTIVE_SCALE, bundle: candidate }), JSON.stringify(patch));
    }
  }

  // Unblurred street-view / missing piiGateStatus / orbital tag on street-view rejected.
  const svIndex = bundle.scenes.findIndex((s) => s.modality === 'streetview-panorama');
  assert.ok(svIndex >= 0);
  const svBase = bundle.scenes[svIndex]!;
  for (const badPii of ['unblurred-rejected', 'not-applicable-orbital', '', undefined, null]) {
    const scenes = [...bundle.scenes];
    scenes[svIndex] = { ...svBase, piiGateStatus: badPii } as unknown as ImagerySceneObservation;
    const tampered = { ...bundle, scenes };
    assert.throws(() => projectKeshikiL0Globe({ scaleLevel: KESHIKI_L0_SCALE_LEVEL, bundle: tampered }), String(badPii));
    assert.throws(() => buildKeshikiImageryOverlay({ activeScale: KESHIKI_OVERLAY_ACTIVE_SCALE, bundle: tampered }), String(badPii));
  }

  // Forbidden raw face/plate/PII/verdict fields and storage/authority escalations rejected.
  const baseObj = bundle.detectedObjects[0]!;
  for (const patch of [
    { rawFace: true },
    { licensePlate: 'TYO-0001' },
    { unblurredFaces: true },
    { email: 'person@example.invalid' },
    { verdict: 'guilty' },
    { guiltScore: 0.9 },
    { r2Used: true },
    { durableObjectsUsed: true },
    { fullTextBytesHeld: 8 },
    { dataEqualsAuthority: true },
    { grantsAuthority: true },
    { proposalOnly: false },
    { verdictProhibited: false },
  ]) {
    const tampered = {
      ...bundle,
      detectedObjects: [{ ...baseObj, ...patch } as unknown as typeof baseObj, ...bundle.detectedObjects.slice(1)],
    };
    assert.throws(() => projectKeshikiL0Globe({ scaleLevel: KESHIKI_L0_SCALE_LEVEL, bundle: tampered }), JSON.stringify(patch));
    assert.throws(() => buildKeshikiImageryOverlay({ activeScale: KESHIKI_OVERLAY_ACTIVE_SCALE, bundle: tampered }), JSON.stringify(patch));
  }

  // validateKeshikiL0GlobeProjection rejects tampered digests, eager sub-earth, non-globe default, r2Used, externalHosts, and unpinned PLATEAU refs.
  const proj = projectKeshikiFixtureL0Globe();
  assert.equal(validateKeshikiL0GlobeProjection({ ...proj, projectionDigest: sha256Prefixed('tampered') }).ok, false);
  assert.equal(validateKeshikiL0GlobeProjection({ ...proj, eagerLoadSubEarth: true }).ok, false);
  assert.equal(validateKeshikiL0GlobeProjection({ ...proj, loadedScaleLevels: ['L0-earth-surface', 'L-2'] }).ok, false);
  assert.equal(validateKeshikiL0GlobeProjection({ ...proj, defaultProjection: '2d' }).ok, false);
  assert.equal(validateKeshikiL0GlobeProjection({ ...proj, guardrails: { ...proj.guardrails, r2Used: true } }).ok, false);
  assert.equal(validateKeshikiL0GlobeProjection({ ...proj, guardrails: { ...proj.guardrails, externalHosts: ['example.invalid'] } }).ok, false);
  assert.equal(validateKeshikiL0GlobeProjection({
    ...proj,
    plateauLinks: [{ ...proj.plateauLinks[0]!, targetTileId: 'invented-tile' }, ...proj.plateauLinks.slice(1)],
  }).ok, false);
  assert.equal(validateKeshikiL0GlobeProjection({
    ...proj,
    plateauLinks: [{ ...proj.plateauLinks[0]!, targetTileCid: 'bafkreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }, ...proj.plateauLinks.slice(1)],
  }).ok, false);
  assert.equal(validateKeshikiL0GlobeProjection({
    ...proj,
    plateauLinks: [{ ...proj.plateauLinks[0]!, eagerLoadSubEarth: true }, ...proj.plateauLinks.slice(1)],
  }).ok, false);
});

test('unmeasured nulls preserved strictly as null across projection, GeoJSON, and overlay', () => {
  const base = buildKeshikiFixtureBundle();
  const modified: KeshikiBundle = {
    ...base,
    reconstructions: [{ ...base.reconstructions[0]!, splatCount: null }],
    changeDeltas: [{ ...base.changeDeltas[0]!, magnitudeScore: null }, ...base.changeDeltas.slice(1)],
  };
  const proj = projectKeshikiL0Globe({ scaleLevel: KESHIKI_L0_SCALE_LEVEL, bundle: modified });
  assert.equal(proj.scenes.find((s) => s.sceneId === 'scn-tokyobay-s1-sar-t2')!.cloudCoverPct, null);
  assert.equal(proj.scenes.find((s) => s.sceneId === 'scn-haneda-sv-pano-t2')!.gsdMeters, null);
  assert.equal(proj.objects.find((o) => o.objectId === 'obj-oi-vessel-02')!.confidence, null);
  assert.equal(proj.changeDeltas.find((d) => d.deltaId === 'chg-oi-vessel-arrival-01')!.spectralDeltaNdvi, null);
  assert.equal(proj.changeDeltas.find((d) => d.deltaId === 'chg-oi-vessel-arrival-01')!.magnitudeScore, null);
  assert.equal(proj.reconstructions[0]!.splatCount, null);

  const geoObj = proj.geojson.features.find((f) => f.id === 'keshiki-object:obj-oi-vessel-02')!;
  assert.equal(geoObj.properties.confidence, null);
  const geoRecon = proj.geojson.features.find((f) => f.id === 'keshiki-recon:rec-tokyobay-waterfront-01')!;
  assert.equal(geoRecon.properties.splatCount, null);

  const overlay = buildKeshikiImageryOverlay({
    activeScale: KESHIKI_OVERLAY_ACTIVE_SCALE,
    bundle: modified,
    selectedObjectId: 'obj-oi-vessel-02',
  });
  assert.equal(overlay.active, true);
  assert.equal(overlay.objects.find((o) => o.objectId === 'obj-oi-vessel-02')!.confidence, null);
  assert.equal(overlay.objectViewCard!.detectionMeta.confidence, null);
  assert.equal(overlay.objectViewCard!.detectionMeta.confidenceLabel, 'unmeasured');
  assert.equal(overlay.reconstructions[0]!.splatCount, null);
  assert.equal(overlay.changeDeltas.find((d) => d.deltaId === 'chg-oi-vessel-arrival-01')!.magnitudeScore, null);
});

test('keshiki-l0-globe-export: double-run byte-identity, CARv2 0x0401 readback, DesignDecision, and evidence parity', () => {
  const a1 = buildKeshikiL0GlobeExportArtifacts();
  const a2 = buildKeshikiL0GlobeExportArtifacts();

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
  assert.equal(decodedManifest.get('defaultProjection'), 'globe-3d');
  assert.equal(decodedManifest.get('scaleLevel'), 'L0-earth-surface');
  assert.deepEqual(decodedManifest.get('loadedScaleLevels'), ['L0-earth-surface']);
  assert.equal(decodedManifest.get('eagerLoadSubEarth'), false);
  assert.equal(decodedManifest.get('basemapMode'), 'yataverse-ipfs-self-hosted');
  assert.equal(decodedManifest.get('b2Compatible'), true);
  assert.equal(decodedManifest.get('b2BackedOnly'), true);
  assert.equal(decodedManifest.get('r2Used'), false);
  assert.equal(decodedManifest.get('durableObjectsUsed'), false);
  assert.equal(decodedManifest.get('fullTextBytesHeld'), 0n);
  assert.equal(decodedManifest.get('piiExcluded'), true);
  assert.deepEqual(decodedManifest.get('externalHosts'), []);
  assert.deepEqual(decodedManifest.get('plateauTileIds'), [
    'tokyo-l1-city-corridors',
    'tokyo-l2-plateau-buildings',
    'tokyo-l3-street-objects',
  ]);

  const gzBlock = reader.getBlock(a1.overlayCid, { verify: true });
  const unpackedJson = gunzipSync(gzBlock).toString('utf8');
  assert.equal(unpackedJson, a1.overlayBundleJson);

  // DesignDecision parity.
  const decision = buildKeshikiL0GlobeDesignDecision();
  assert.equal(decision.chosenOptionId, KESHIKI_L0_OPTION_A);
  assert.equal(decision.requiresOwner, false);
  assert.equal(decision.outcome, 'agent-executes');
  const totals = new Map(decision.totals.map((t) => [t.optionId, t.total]));
  assert.ok((totals.get(KESHIKI_L0_OPTION_A) ?? 0) > (totals.get(KESHIKI_L0_OPTION_B) ?? 0));
  assert.ok((totals.get(KESHIKI_L0_OPTION_B) ?? 0) > (totals.get(KESHIKI_L0_OPTION_C) ?? 0));
  const recomputed = recomputeKeshikiL0GlobeDesignDecision(decision);
  assert.equal(recomputed.winner, KESHIKI_L0_OPTION_A);
  assert.equal(recomputed.inputsDigest, decision.inputsDigest);

  // Committed evidence matches deterministically regenerated output byte-for-byte.
  const committedReceipt = readFileSync(DEFAULT_RECEIPT_PATH, 'utf8');
  const committedReadme = readFileSync(DEFAULT_README_PATH, 'utf8');
  assert.equal(committedReceipt, a1.receiptJson);
  assert.equal(committedReadme, a1.readmeMarkdown);
});
