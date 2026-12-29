// AWAI-4751: Cosmic-Scale Digital Twin Phase 2 tests:
// - DesignDecision (design-default@2026-12-18.2)
// - Self-hosted /ipfs catalog manifest fail-closed validation & determinism (<40 KiB L3 gz)
// - Strict scale-gated lazy loader fetch spy (L0=0, L1=0, L2=L2 only, L3=L3 only, L4=L4 only)
// - Two-pin SHA-256 tamper rejection (compressed & raw)
// - Temporal datasets (intellectual-lineage, world-twin-forecast, geotime) & client SQL (0 server SQL)
// - Worker route GET /ontology/v1/cosmic/catalog-manifest
// - Source hygiene (zero node:*, zero dangerouslySetInnerHTML, zero literal unicode escapes, zero external hosts)
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  COSMIC_PHASE2_DECISION_ID,
  COSMIC_PHASE2_OPTION_A,
  cosmicPhase2DesignDecision,
  recomputeCosmicPhase2DesignDecision,
} from '../ontology/app-architecture/cosmic-phase2-catalog-temporal-decision.mts';
import {
  POSITION_MAP_CRITERIA_POLICY_BLOB,
  POSITION_MAP_CRITERIA_POLICY_SHA256,
} from '../ontology/position-map/position-map.mts';
import {
  COSMIC_CATALOG_MANIFEST,
  COSMIC_CATALOG_MANIFEST_SCHEMA,
  resolveSameOriginCatalogUrl,
  selectCatalogsForActiveScale,
  validateCosmicCatalogManifest,
  verifyCosmicCatalogTwoPin,
} from '../ontology/cosmic-frame/cosmic-catalog-manifest.mts';
import { parseStrictCosmicTime, formatCosmicTime } from '../ontology/cosmic-frame/cosmic-ephemeris.mts';
import { computeDeterministicCosmicCatalogs } from '../scripts/cosmic-catalog-ingest.mts';
import {
  clearCosmicCatalogLoaderCache,
  evaluateMinorBodiesAtEpoch,
  loadCosmicCatalogForScale,
  type L2MinorBodyItem,
} from '../web/src/earth-map/cosmic-catalog-loader.mts';
import {
  evaluateForecastsAtEpoch,
  filterLineageAtEpoch,
  interpolateGeotimeTracksAtEpoch,
  materializeTemporalDatasets,
  parseTemporalLayerParam,
} from '../web/src/sql-worker/temporal-datasets.mts';
import { openGeoDatasetSnapshot, runClientSqlOnCatalogDatasets } from '../web/src/sql-worker/client-sql-engine.mts';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mts';

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

test('DesignDecision: cosmic-phase2 matches pinned policy SHA-256 and selects Option A', () => {
  const d = cosmicPhase2DesignDecision;
  assert.equal(d.decisionId, COSMIC_PHASE2_DECISION_ID);
  assert.equal(d.scope, 'codex:AWAI-4751');
  assert.equal(d.chosenOptionId, COSMIC_PHASE2_OPTION_A);
  assert.equal(d.requiresOwner, false);
  assert.equal(d.outcome, 'agent-executes');
  assert.equal(d.policyRef.blobSha, POSITION_MAP_CRITERIA_POLICY_BLOB);
  assert.equal(d.policyRef.sha256, POSITION_MAP_CRITERIA_POLICY_SHA256);
  assert.match(d.inputsDigest, /^[0-9a-f]{64}$/);
  const rec = recomputeCosmicPhase2DesignDecision(d);
  assert.equal(rec.winner, COSMIC_PHASE2_OPTION_A);
  assert.equal(rec.requiresOwner, false);
  assert.equal(rec.inputsDigest, d.inputsDigest);
  assert.ok(d.totals[0]!.total > d.totals[1]!.total);
  assert.ok(d.totals[0]!.total > d.totals[2]!.total);
});

test('catalog manifest: valid pinned manifest and fail-closed rejection on tampered inputs', () => {
  const m = validateCosmicCatalogManifest(COSMIC_CATALOG_MANIFEST);
  assert.equal(m.schemaVersion, COSMIC_CATALOG_MANIFEST_SCHEMA);
  assert.deepEqual(m.externalCatalogHostsAllowed, []);
  assert.equal(m.runtimeExternalRequestsAllowed, false);
  assert.equal(m.r2Used, false);
  assert.equal(m.catalogs.length, 3);

  const l2 = m.catalogs[0]!;
  assert.equal(resolveSameOriginCatalogUrl(l2.url, ''), l2.url);
  assert.equal(resolveSameOriginCatalogUrl(l2.url, 'https://yataverse.com'), 'https://yataverse.com' + l2.url);

  // Fail closed on external hosts, non-/ipfs/, commercialOk=false, licenseVerified=false, bad SHA-256
  assert.throws(() => validateCosmicCatalogManifest({ ...m, externalCatalogHostsAllowed: ['ssd.jpl.nasa.gov'] }));
  assert.throws(() => validateCosmicCatalogManifest({ ...m, runtimeExternalRequestsAllowed: true }));
  assert.throws(() => validateCosmicCatalogManifest({ ...m, r2Used: true }));
  assert.throws(() => validateCosmicCatalogManifest({
    ...m,
    catalogs: [{ ...l2, url: 'https://ssd.jpl.nasa.gov/api/horizons.api' }],
  }));
  assert.throws(() => validateCosmicCatalogManifest({
    ...m,
    catalogs: [{ ...l2, commercialOk: false }],
  }));
  assert.throws(() => validateCosmicCatalogManifest({
    ...m,
    catalogs: [{ ...l2, licenseVerified: false }],
  }));
  assert.throws(() => validateCosmicCatalogManifest({
    ...m,
    catalogs: [{ ...l2, compressedSha256: 'badsha' }],
  }));
  assert.throws(() => validateCosmicCatalogManifest({
    ...m,
    catalogs: [{ ...l2, rawSha256: '0'.repeat(12) }],
  }));
  assert.throws(() => resolveSameOriginCatalogUrl('https://vizier.u-strasbg.fr/viz-bin/asu-txt'));
  assert.throws(() => resolveSameOriginCatalogUrl(l2.url, 'https://api.nasa.gov'));
  assert.throws(() => resolveSameOriginCatalogUrl(l2.url, 'http://yataverse.com'));
  assert.throws(() => resolveSameOriginCatalogUrl(l2.url, 'https://127.0.0.1'));

  assert.equal(selectCatalogsForActiveScale(m, 'L0').length, 0);
  assert.equal(selectCatalogsForActiveScale(m, 'L1').length, 0);
  assert.equal(selectCatalogsForActiveScale(m, 'L2')[0]!.id, 'cosmic-l2-minor-bodies');
  assert.equal(selectCatalogsForActiveScale(m, 'L3')[0]!.id, 'cosmic-l3-stars-messier');
  assert.equal(selectCatalogsForActiveScale(m, 'L4')[0]!.id, 'cosmic-l4-galaxies-clusters');
});

test('deterministic catalog builder matches pinned manifest CIDs, byte lengths, and two-pin SHA-256 (L3 < 40 KiB)', () => {
  const built = computeDeterministicCosmicCatalogs();
  assert.equal(built.length, 3);
  for (const cat of built) {
    const pinned = COSMIC_CATALOG_MANIFEST.catalogs.find((c) => c.id === cat.id);
    assert.ok(pinned, 'Missing pinned manifest entry for ' + cat.id);
    assert.equal(cat.cid, pinned.cid, 'CID drift for ' + cat.id);
    assert.equal(cat.url, pinned.url);
    assert.equal(cat.compressedBytes, pinned.compressedBytes);
    assert.equal(cat.compressedSha256, pinned.compressedSha256);
    assert.equal(cat.rawBytes, pinned.rawBytes);
    assert.equal(cat.rawSha256, pinned.rawSha256);
    assert.equal(cat.featureCount, pinned.featureCount);
    assert.equal(cat.gzipBytes[4], 0, 'RFC 1952 MTIME must be 0');
    assert.equal(cat.gzipBytes[9], 3, 'RFC 1952 OS must be 3 (Unix)');
    if (cat.id === 'cosmic-l3-stars-messier') {
      assert.ok(cat.compressedBytes < 40 * 1024, 'L3 gzipped catalog must stay < 40 KiB, got ' + cat.compressedBytes);
    }
    if (cat.id === 'cosmic-l2-minor-bodies') {
      assert.ok(cat.featureCount >= 16, 'L2 must include >= 16 minor bodies');
    }
  }
});

test('scale-gated lazy fetch spy: L0=0, L1=0, L2=only L2, L3=only L3, L4=only L4 + fail-closed SHA tamper', async () => {
  clearCosmicCatalogLoaderCache();
  const builtByUrl = new Map(computeDeterministicCosmicCatalogs().map((c) => [c.url, c] as const));

  const cases: Array<{
    scale: 'earth' | 'earth-moon' | 'solar-system' | 'milky-way' | 'cosmos';
    expectedCount: number;
    expectedId: string | null;
  }> = [
    { scale: 'earth', expectedCount: 0, expectedId: null },
    { scale: 'earth-moon', expectedCount: 0, expectedId: null },
    { scale: 'solar-system', expectedCount: 1, expectedId: 'cosmic-l2-minor-bodies' },
    { scale: 'milky-way', expectedCount: 1, expectedId: 'cosmic-l3-stars-messier' },
    { scale: 'cosmos', expectedCount: 1, expectedId: 'cosmic-l4-galaxies-clusters' },
  ];

  for (const tc of cases) {
    const requestedUrls: string[] = [];
    const fetchSpy = (async (url: string) => {
      requestedUrls.push(String(url));
      const cat = builtByUrl.get(String(url));
      assert.ok(cat, 'Unexpected catalog URL fetched: ' + String(url));
      return new Response(Buffer.from(cat.gzipBytes), { status: 200 });
    }) as unknown as typeof fetch;

    const result = await loadCosmicCatalogForScale(tc.scale, {
      fetchImpl: fetchSpy,
      decompressGzip: async (b) => new Uint8Array(zlib.gunzipSync(b)),
      sha256Hex: async (b) => sha256Hex(b),
    });

    assert.equal(requestedUrls.length, tc.expectedCount, `fetch count mismatch on ${tc.scale}`);
    assert.equal(result.fetchedUrls.length, tc.expectedCount);
    if (tc.expectedId === null) {
      assert.equal(result.catalog, null);
      assert.equal(result.skippedCatalogCount, 3);
    } else {
      assert.ok(result.catalog);
      assert.equal(result.catalog.id, tc.expectedId);
      assert.equal(result.catalog.verified, true);
      assert.equal(result.skippedCatalogCount, 2);
      if (result.catalog.data.kind === 'l2') {
        const propagated = evaluateMinorBodiesAtEpoch(
          result.catalog.data.items as readonly L2MinorBodyItem[],
          Date.parse('2026-12-29T00:00:00Z'),
        );
        const pluto = propagated.find((b) => b.id === 'pluto')!;
        assert.ok(pluto.distanceAu > 28 && pluto.distanceAu < 52, 'Pluto AU out of range: ' + pluto.distanceAu);
        const halley = propagated.find((b) => b.id === 'halley')!;
        assert.ok(halley.distanceAu > 0.5 && halley.distanceAu < 36, 'Halley AU out of range: ' + halley.distanceAu);
      }
    }
  }

  // Tampered compressed SHA-256 fails closed
  const l2 = COSMIC_CATALOG_MANIFEST.catalogs[0]!;
  const l2Cat = builtByUrl.get(l2.url)!;
  await assert.rejects(
    () => loadCosmicCatalogForScale('solar-system', {
      fetchImpl: (async () => new Response(Buffer.from(l2Cat.gzipBytes), { status: 200 })) as unknown as typeof fetch,
      decompressGzip: async (b) => new Uint8Array(zlib.gunzipSync(b)),
      sha256Hex: async () => 'f'.repeat(64),
    }),
    /cosmic-catalog-compressed-sha256-mismatch/,
  );

  // Tampered raw bytes fails closed in verifyCosmicCatalogTwoPin
  assert.throws(
    () => verifyCosmicCatalogTwoPin(
      l2Cat.gzipBytes,
      new Uint8Array(l2.rawBytes),
      l2,
      l2.compressedSha256,
      '0'.repeat(64),
    ),
    /cosmic-catalog-raw-sha256-mismatch/,
  );
});

test('temporal datasets & client Web Worker SQL: lineage epochs, forecast separation, geotime tracks, 0 server SQL', () => {
  assert.equal(parseTemporalLayerParam('?scale=L0&layer=lineage&t=1687-07-05T00:00:00Z'), 'lineage');
  assert.equal(parseTemporalLayerParam('?layer=forecast'), 'forecast');
  assert.equal(parseTemporalLayerParam('?layer=geotime'), 'geotime');
  assert.equal(parseTemporalLayerParam(''), 'aviation');

  const tNeg = parseStrictCosmicTime('-000400-01-01T00:00:00Z');
  assert.ok(tNeg !== null && Number.isFinite(tNeg));
  assert.match(formatCosmicTime(tNeg!, 'earth'), /401 BCE|400 BCE/);

  const td = materializeTemporalDatasets();
  assert.ok(td.temporal_lineage_thinkers.length >= 40);
  assert.ok(td.temporal_lineage_links.length >= 20);
  assert.ok(td.temporal_world_twin_forecasts.length >= 10);
  assert.ok(td.temporal_geotime_tracks.length >= 6);

  const lNeg400 = filterLineageAtEpoch(td.temporal_lineage_thinkers, td.temporal_lineage_links, Date.parse('-000400-01-01T00:00:00Z'));
  const l1687 = filterLineageAtEpoch(td.temporal_lineage_thinkers, td.temporal_lineage_links, Date.parse('1687-07-05T00:00:00Z'));
  const l1950 = filterLineageAtEpoch(td.temporal_lineage_thinkers, td.temporal_lineage_links, Date.parse('1950-01-01T00:00:00Z'));
  const l2026 = filterLineageAtEpoch(td.temporal_lineage_thinkers, td.temporal_lineage_links, Date.parse('2026-12-29T00:00:00Z'));

  assert.ok(lNeg400.activeThinkers.length >= 2 && lNeg400.activeThinkers.length < l1687.activeThinkers.length);
  assert.ok(l1687.activeThinkers.some((t) => t.shisouka_id === 'isaac-newton' && t.isContemporaneous));
  assert.ok(l1687.activeThinkers.some((t) => t.shisouka_id === 'gottfried-wilhelm-leibniz' && t.isContemporaneous));
  assert.ok(l1687.activeThinkers.length < l1950.activeThinkers.length);
  assert.ok(l1950.activeThinkers.length < l2026.activeThinkers.length);
  assert.equal(l2026.activeThinkers.length, td.temporal_lineage_thinkers.length);

  // World-twin forecast separation: before observations => all hypotheses and brierMean === null (never 0!)
  const fBefore = evaluateForecastsAtEpoch(td.temporal_world_twin_forecasts, Date.parse('2026-12-01T00:00:00Z'));
  assert.equal(fBefore.observedCount, 0);
  assert.equal(fBefore.hypothesisCount, td.temporal_world_twin_forecasts.length);
  assert.equal(fBefore.brierMean, null);

  const fMid = evaluateForecastsAtEpoch(td.temporal_world_twin_forecasts, Date.parse('2028-06-01T00:00:00Z'));
  assert.ok(fMid.observedCount >= 8, 'Expected observed outcomes by 2028-06');
  assert.ok(fMid.hypothesisCount >= 4, 'Expected open forecast hypotheses in 2028-06');
  assert.ok(fMid.brierMean !== null && fMid.brierMean > 0 && fMid.brierMean < 1);
  assert.ok(fMid.items.every((i) => i.proposal_only === true && i.grants_authority === false));

  // GeoTime interpolation
  const gt0 = interpolateGeotimeTracksAtEpoch(td.temporal_geotime_tracks, Date.parse('2026-12-29T00:00:00Z'));
  const gt1 = interpolateGeotimeTracksAtEpoch(td.temporal_geotime_tracks, Date.parse('2026-12-29T03:00:00Z'));
  assert.equal(gt0[0]!.provenance_kind, 'analytical-track');
  assert.notEqual(gt0[0]!.phase, gt1[0]!.phase);

  // Client Web Worker SQL across all 4 temporal tables (0 server SQL calls)
  const opened = openGeoDatasetSnapshot();
  for (const [sql, minRows] of [
    ['SELECT shisouka_id, birth_year FROM temporal_lineage_thinkers WHERE birth_year <= 1687', 10],
    ['SELECT skankei_id FROM temporal_lineage_links LIMIT 10', 10],
    ['SELECT forecast_id, outcome_result FROM temporal_world_twin_forecasts LIMIT 20', 10],
    ['SELECT track_id, provenance_kind FROM temporal_geotime_tracks LIMIT 20', 6],
  ] as const) {
    const res = runClientSqlOnCatalogDatasets({ tables: opened.tables, basisCid: opened.basisCid }, sql);
    assert.equal(res.telemetry.serverSqlCalls, 0);
    assert.ok(res.rowCount >= minRows, `Expected >= ${minRows} rows for ${sql}, got ${res.rowCount}`);
  }
});

test('Worker route: GET /ontology/v1/cosmic/catalog-manifest returns manifest and filters by ?scale=', async () => {
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };

  const allRes = await handle(new Request('https://yataverse.com/ontology/v1/cosmic/catalog-manifest'), env, deps);
  assert.equal(allRes.status, 200);
  const all = await allRes.json() as {
    ok: boolean;
    externalCatalogHostsAllowed: string[];
    catalogs: Array<{ id: string }>;
    selectedCatalogs: Array<{ id: string }>;
  };
  assert.equal(all.ok, true);
  assert.deepEqual(all.externalCatalogHostsAllowed, []);
  assert.equal(all.catalogs.length, 3);
  assert.equal(all.selectedCatalogs.length, 3);

  const l0Res = await handle(new Request('https://yataverse.com/ontology/v1/cosmic/catalog-manifest?scale=L0'), env, deps);
  assert.equal(l0Res.status, 200);
  const l0 = await l0Res.json() as { selectedCatalogs: unknown[]; activeScale: string };
  assert.equal(l0.activeScale, 'earth');
  assert.equal(l0.selectedCatalogs.length, 0);

  const l3Res = await handle(new Request('https://yataverse.com/ontology/v1/cosmic/catalog-manifest?scale=L3'), env, deps);
  assert.equal(l3Res.status, 200);
  const l3 = await l3Res.json() as { selectedCatalogs: Array<{ id: string }>; activeScale: string };
  assert.equal(l3.activeScale, 'milky-way');
  assert.equal(l3.selectedCatalogs.length, 1);
  assert.equal(l3.selectedCatalogs[0]!.id, 'cosmic-l3-stars-messier');

  const badScale = await handle(new Request('https://yataverse.com/ontology/v1/cosmic/catalog-manifest?scale=pluto'), env, deps);
  assert.equal(badScale.status, 400);

  const badMethod = await handle(
    new Request('https://yataverse.com/ontology/v1/cosmic/catalog-manifest', { method: 'POST' }),
    env,
    deps,
  );
  assert.equal(badMethod.status, 405);

  const homeJson = await (
    await handle(new Request('https://yataverse.com/', { headers: { accept: 'application/json' } }), env, deps)
  ).json() as { routes: Record<string, string> };
  assert.equal(homeJson.routes.cosmicCatalogManifest, '/ontology/v1/cosmic/catalog-manifest');
});

test('source hygiene: zero node:*, zero dangerouslySetInnerHTML, zero literal unicode escapes, zero external hosts in Phase 2 browser modules', () => {
  const files = [
    'ontology/cosmic-frame/cosmic-catalog-manifest.mts',
    'ontology/cosmic-frame/cosmic-ephemeris.mts',
    'web/src/earth-map/cosmic-catalog-loader.mts',
    'web/src/earth-map/CosmicScaleScene.tsx',
    'web/src/earth-map/EarthMapView.tsx',
    'web/src/earth-map/TimelineBar.tsx',
    'web/src/sql-worker/temporal-datasets.mts',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
    assert.ok(
      !/ssd\.jpl\.nasa\.gov|api\.nasa\.gov|vizier\.u-strasbg\.fr|ned\.ipac\.caltech\.edu|tile\.openstreetmap\.org|unpkg\.com|cdn\.jsdelivr\.net/.test(content),
      rel + ' must not reference external API/CDN hosts',
    );
  }
});
