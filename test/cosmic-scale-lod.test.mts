// AWAI-4749: Cosmic-scale hierarchical twin (L0 Earth → L4 Cosmos), scale-gated lazy LOD,
// terminator quantization cache, DesignDecision, and Worker API route tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  BASE_COSMIC_AGE_GYR,
  COSMIC_REFERENCE_FRAMES,
  COSMIC_SCALES,
  COSMIC_SCALE_MODULES,
  J2000_EPOCH_MS,
  MS_PER_GYR,
  MS_PER_MYR,
  clearCosmicEphemerisCaches,
  computeCosmosFrame,
  computeEarthMoonFrame,
  computeEarthSurfaceFrame,
  computeGmstDegrees,
  computeMilkyWayFrame,
  computeSolarSystemFrame,
  epochMsToJulianDate,
  evaluateCosmicScaleFrame,
  formatCosmicTime,
  parseCosmicScaleParam,
  parseCosmicTimeParam,
  parseStrictCosmicTime,
  shouldComputeScale,
  type CosmicScaleEvaluatorMap,
  type CosmicScaleId,
} from '../ontology/cosmic-frame/cosmic-ephemeris.mts';
import {
  COSMIC_SCALE_LOD_DECISION_ID,
  COSMIC_SCALE_LOD_OPTION_A,
  cosmicScaleLodDesignDecision,
  recomputeCosmicScaleLodDesignDecision,
} from '../ontology/app-architecture/cosmic-scale-lod-decision.mts';
import {
  POSITION_MAP_CRITERIA_POLICY_BLOB,
  POSITION_MAP_CRITERIA_POLICY_SHA256,
} from '../ontology/position-map/position-map.mts';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mts';

test('LOD spy proof: evaluateCosmicScaleFrame invokes ONLY the active scale evaluator (1 active, 0 for all 4 others)', () => {
  const epochMs = Date.parse('2026-12-29T00:00:00.000Z');
  for (const activeScale of COSMIC_SCALES) {
    const counts: Record<CosmicScaleId, number> = {
      earth: 0,
      'earth-moon': 0,
      'solar-system': 0,
      'milky-way': 0,
      cosmos: 0,
    };
    const evaluators: CosmicScaleEvaluatorMap = {
      earth: (t) => { counts.earth += 1; return computeEarthSurfaceFrame(t); },
      'earth-moon': (t) => { counts['earth-moon'] += 1; return computeEarthMoonFrame(t); },
      'solar-system': (t) => { counts['solar-system'] += 1; return computeSolarSystemFrame(t); },
      'milky-way': (t) => { counts['milky-way'] += 1; return computeMilkyWayFrame(t); },
      cosmos: (t) => { counts.cosmos += 1; return computeCosmosFrame(t); },
    };

    const result = evaluateCosmicScaleFrame(activeScale, epochMs, { evaluators });
    assert.equal(result.scale, activeScale);
    assert.equal(result.data.kind, activeScale);
    assert.equal(counts[activeScale], 1, `${activeScale} must be called exactly once`);
    for (const other of COSMIC_SCALES) {
      if (other !== activeScale) {
        assert.equal(counts[other], 0, `${other} must NOT be called when activeScale=${activeScale}`);
      }
    }

    const receipt = result.computeBudgetReceipt;
    assert.equal(receipt.activeScale, activeScale);
    assert.equal(receipt.skippedScalesCount, 4);
    assert.deepEqual(receipt.computedModules, COSMIC_SCALE_MODULES[activeScale]);
    const expectedSkipped = COSMIC_SCALES
      .filter((s) => s !== activeScale)
      .flatMap((s) => COSMIC_SCALE_MODULES[s]);
    assert.deepEqual(receipt.skippedModules, expectedSkipped);
    assert.ok(receipt.computeDurationMs >= 0 && Number.isFinite(receipt.computeDurationMs));
  }
});

test('astronomical sanity: equinox/solstice subsolar latitude, lunar distance, planets, Milky Way, Cosmos', () => {
  clearCosmicEphemerisCaches();

  const vernal = computeEarthSurfaceFrame(Date.parse('2026-03-20T14:46:00Z'));
  assert.ok(Math.abs(vernal.subsolar.lat) <= 1.5, 'Vernal equinox lat=' + vernal.subsolar.lat);

  const summer = computeEarthSurfaceFrame(Date.parse('2026-06-21T08:24:00Z'));
  assert.ok(Math.abs(summer.subsolar.lat - 23.44) <= 1.5, 'Summer solstice lat=' + summer.subsolar.lat);

  const winter = computeEarthSurfaceFrame(Date.parse('2026-12-21T20:50:00Z'));
  assert.ok(Math.abs(winter.subsolar.lat + 23.44) <= 1.5, 'Winter solstice lat=' + winter.subsolar.lat);

  // Moon distance across 10 epochs stays strictly within [350_000, 415_000] km
  const baseMs = Date.parse('2026-01-01T00:00:00Z');
  for (let i = 0; i < 10; i += 1) {
    const em = computeEarthMoonFrame(baseMs + i * 3.1 * 86_400_000);
    assert.ok(
      em.moon.distanceKm >= 350_000 && em.moon.distanceKm <= 415_000,
      'Moon distance out of bounds: ' + em.moon.distanceKm,
    );
    assert.equal(em.lunarOrbitPathKm.length, 65);
    assert.equal(em.orbitalShells.length, 3);
    assert.equal(em.earth.axialTiltDeg, 23.4393);
  }

  // Solar System: 8 planets, realistic AU bounds, seasonal labels
  const ssWinter = computeSolarSystemFrame(Date.parse('2026-12-21T20:50:00Z'));
  assert.equal(ssWinter.planets.length, 8);
  assert.equal(ssWinter.earthSeasonLabel, 'Winter Solstice');
  const byId = new Map(ssWinter.planets.map((p) => [p.id, p] as const));
  const earthAu = byId.get('earth')!.distanceAu;
  const saturnAu = byId.get('saturn')!.distanceAu;
  const neptuneAu = byId.get('neptune')!.distanceAu;
  assert.ok(earthAu >= 0.97 && earthAu <= 1.03, 'Earth AU=' + earthAu);
  assert.ok(saturnAu >= 9.0 && saturnAu <= 10.2, 'Saturn AU=' + saturnAu);
  assert.ok(neptuneAu >= 29.5 && neptuneAu <= 30.6, 'Neptune AU=' + neptuneAu);
  assert.equal(byId.get('earth')!.epistemicStatus, 'analytical-kepler');
  assert.equal(byId.get('earth')!.childScale, 'earth-moon');

  const ssSummer = computeSolarSystemFrame(Date.parse('2026-06-21T08:24:00Z'));
  assert.equal(ssSummer.earthSeasonLabel, 'Summer Solstice');

  // Milky Way: lazy spiral-arm cache + 225 Myr orbit progression
  const mw0 = computeMilkyWayFrame(J2000_EPOCH_MS);
  assert.equal(mw0.spiralArmsCacheHit, false);
  assert.equal(mw0.spiralArms.length, 5);
  assert.ok(Math.abs(Math.hypot(mw0.solarPositionKpc[0], mw0.solarPositionKpc[1]) - 8.178) <= 0.05);
  const mwHalf = computeMilkyWayFrame(J2000_EPOCH_MS + 112.5 * MS_PER_MYR);
  assert.equal(mwHalf.spiralArmsCacheHit, true);
  assert.ok(Math.abs(mwHalf.solarPositionKpc[0] + mw0.solarPositionKpc[0]) < 0.05, 'Solar position rotates ~180 deg after 112.5 Myr');
  assert.ok(mw0.landmarks.some((l) => l.id === 'sgr-a' && l.epistemicStatus === 'observed-catalog'));
  assert.ok(mw0.landmarks.some((l) => l.id === 'solar-system' && l.epistemicStatus === 'model-derived'));

  // Cosmos: Planck 2018 cosmic age, Andromeda 0.778 Mpc, Virgo 16.5 Mpc, Shapley 200 Mpc, CMB dipole
  const cos0 = computeCosmosFrame(J2000_EPOCH_MS);
  assert.ok(Math.abs(cos0.cosmicAgeGyr - BASE_COSMIC_AGE_GYR) < 0.001);
  assert.equal(cos0.cmbDipole.speedKmS, 369.82);
  assert.equal(cos0.nodes.length, 10);
  const cosById = new Map(cos0.nodes.map((n) => [n.id, n] as const));
  assert.equal(cosById.get('andromeda-m31')!.distanceMpc, 0.778);
  assert.equal(cosById.get('virgo-cluster')!.distanceMpc, 16.5);
  assert.equal(cosById.get('shapley-supercluster')!.distanceMpc, 200);
  assert.equal(cosById.get('great-attractor')!.epistemicStatus, 'model-derived');
  assert.equal(cosById.get('milky-way')!.childScale, 'milky-way');
  assert.ok(cos0.nodes.every((n) => ['observed-catalog', 'analytical-kepler', 'model-derived'].includes(n.epistemicStatus)));
});

test('terminator quantization cache: hits within 60s bucket and recomputes on next bucket', () => {
  clearCosmicEphemerisCaches();
  const t0 = Date.parse('2026-12-29T00:00:10.000Z');
  const f1 = computeEarthSurfaceFrame(t0);
  const f2 = computeEarthSurfaceFrame(t0 + 45_000); // same 60s bucket
  const f3 = computeEarthSurfaceFrame(t0 + 60_000); // next 60s bucket

  assert.equal(f1.terminatorCacheHit, false);
  assert.equal(f2.terminatorCacheHit, true);
  assert.equal(f1.terminatorBucket, f2.terminatorBucket);
  assert.equal(f1.nightHemispherePolygon, f2.nightHemispherePolygon);
  assert.ok(f1.nightHemispherePatches.length >= 36, 'Terminator must subdivide into fine spherical quads');

  assert.equal(f3.terminatorCacheHit, false);
  assert.notEqual(f3.terminatorBucket, f1.terminatorBucket);
});

test('time helpers & parsers: deep Myr/Gyr formatting never throws Invalid Date and GMST stays finite', () => {
  assert.equal(shouldComputeScale('earth', 'earth'), true);
  assert.equal(shouldComputeScale('earth', 'solar-system'), false);

  assert.equal(parseCosmicScaleParam(''), 'earth');
  assert.equal(parseCosmicScaleParam('?scale=solar-system'), 'solar-system');
  assert.equal(parseCosmicScaleParam('https://yataverse.com/ontology/map?scale=L3'), 'milky-way');
  assert.equal(parseCosmicScaleParam('', '#/ontology/map?scale=cosmos'), 'cosmos');
  assert.equal(parseCosmicScaleParam('?scale=moon'), 'earth-moon');
  assert.equal(parseCosmicScaleParam('?scale=bogus'), 'earth');

  assert.equal(parseStrictCosmicTime('2026-12-29T00:00:00Z'), Date.parse('2026-12-29T00:00:00Z'));
  assert.equal(parseStrictCosmicTime('1700000000000'), 1_700_000_000_000);
  assert.equal(parseStrictCosmicTime('not-a-date'), null);
  assert.equal(parseCosmicTimeParam('?t=2026-06-21T08:24:00Z', 0), Date.parse('2026-06-21T08:24:00Z'));

  const jdJ2000 = epochMsToJulianDate(J2000_EPOCH_MS);
  assert.ok(Math.abs(jdJ2000 - 2_451_545.0) < 1e-9);
  assert.ok(Number.isFinite(computeGmstDegrees(epochMsToJulianDate(J2000_EPOCH_MS + 250 * MS_PER_MYR))));
  assert.ok(Number.isFinite(computeGmstDegrees(epochMsToJulianDate(J2000_EPOCH_MS + 5 * MS_PER_GYR))));

  assert.match(formatCosmicTime(J2000_EPOCH_MS, 'earth'), /2000-01-01 12:00Z · JD 2451545\.00/);
  assert.match(formatCosmicTime(J2000_EPOCH_MS + 225 * MS_PER_MYR, 'milky-way'), /\+225\.0 Myr \(\+1\.00 Gal\.yr\)/);
  assert.match(formatCosmicTime(J2000_EPOCH_MS - 250 * MS_PER_MYR, 'milky-way'), /-250\.0 Myr/);
  assert.match(formatCosmicTime(J2000_EPOCH_MS + 2 * MS_PER_GYR, 'cosmos'), /Age 15\.787 Gyr \(\+2\.000 Gyr\)/);
  assert.match(formatCosmicTime(J2000_EPOCH_MS - 5 * MS_PER_GYR, 'solar-system'), /J2000 -5000\.00 Myr/);

  assert.equal(COSMIC_REFERENCE_FRAMES.earth.parentScale, 'earth-moon');
  assert.equal(COSMIC_REFERENCE_FRAMES.cosmos.childScale, 'milky-way');
});

test('DesignDecision: cosmic-scale-lod decision matches pinned policy SHA-256 and deterministic digest', () => {
  const d = cosmicScaleLodDesignDecision;
  assert.equal(d.decisionId, COSMIC_SCALE_LOD_DECISION_ID);
  assert.equal(d.scope, 'codex:AWAI-4749');
  assert.equal(d.chosenOptionId, COSMIC_SCALE_LOD_OPTION_A);
  assert.equal(d.requiresOwner, false);
  assert.equal(d.outcome, 'agent-executes');
  assert.equal(d.policyRef.blobSha, POSITION_MAP_CRITERIA_POLICY_BLOB);
  assert.equal(d.policyRef.sha256, POSITION_MAP_CRITERIA_POLICY_SHA256);
  assert.match(d.inputsDigest, /^[0-9a-f]{64}$/);
  const rec = recomputeCosmicScaleLodDesignDecision(d);
  assert.equal(rec.winner, COSMIC_SCALE_LOD_OPTION_A);
  assert.equal(rec.requiresOwner, false);
  assert.equal(rec.inputsDigest, d.inputsDigest);
  assert.ok(d.totals[0]!.total > d.totals[1]!.total);
  assert.ok(d.totals[0]!.total > d.totals[2]!.total);
});

test('Worker route: GET /ontology/v1/cosmic/frame serves single active scale with skippedModules and strict validation', async () => {
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };

  const ssRes = await handle(
    new Request('https://yataverse.com/ontology/v1/cosmic/frame?scale=solar-system&t=2026-12-29T00:00:00Z'),
    env,
    deps,
  );
  assert.equal(ssRes.status, 200);
  const ss = await ssRes.json() as {
    ok: boolean;
    scale: string;
    externalHosts: string[];
    data: { planets: Array<{ id: string }> };
    computeBudgetReceipt: { activeScale: string; skippedScalesCount: number; skippedModules: string[] };
  };
  assert.equal(ss.ok, true);
  assert.equal(ss.scale, 'solar-system');
  assert.deepEqual(ss.externalHosts, []);
  assert.equal(ss.data.planets.length, 8);
  assert.equal(ss.computeBudgetReceipt.activeScale, 'solar-system');
  assert.equal(ss.computeBudgetReceipt.skippedScalesCount, 4);
  for (const inactive of ['earth', 'earth-moon', 'milky-way', 'cosmos'] as const) {
    for (const mod of COSMIC_SCALE_MODULES[inactive]) {
      assert.ok(ss.computeBudgetReceipt.skippedModules.includes(mod), 'Missing skipped module ' + mod);
    }
  }

  const earthRes = await handle(new Request('https://yataverse.com/ontology/v1/cosmic/frame?scale=earth'), env, deps);
  assert.equal(earthRes.status, 200);

  const badScale = await handle(new Request('https://yataverse.com/ontology/v1/cosmic/frame?scale=pluto'), env, deps);
  assert.equal(badScale.status, 400);

  const badTime = await handle(new Request('https://yataverse.com/ontology/v1/cosmic/frame?scale=earth&t=garbage'), env, deps);
  assert.equal(badTime.status, 400);

  const badMethod = await handle(
    new Request('https://yataverse.com/ontology/v1/cosmic/frame?scale=earth', { method: 'POST' }),
    env,
    deps,
  );
  assert.equal(badMethod.status, 405);

  const homeJson = await (
    await handle(new Request('https://yataverse.com/', { headers: { accept: 'application/json' } }), env, deps)
  ).json() as { routes: Record<string, string> };
  assert.equal(homeJson.routes.cosmicFrame, '/ontology/v1/cosmic/frame');
});

test('source hygiene: zero node:*, zero dangerouslySetInnerHTML, zero literal unicode escapes, zero external hosts in cosmic modules', () => {
  const files = [
    'ontology/cosmic-frame/cosmic-ephemeris.mts',
    'web/src/earth-map/TimelineBar.tsx',
    'web/src/earth-map/CosmicScaleScene.tsx',
    'web/src/earth-map/EarthMapView.tsx',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
    assert.ok(
      !/ssd\.jpl\.nasa\.gov|api\.nasa\.gov|tile\.openstreetmap\.org|unpkg\.com|cdn\.jsdelivr\.net/.test(content),
      rel + ' must not reference external API/CDN hosts',
    );
  }
});
