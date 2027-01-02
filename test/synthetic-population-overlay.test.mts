// AWAI-5056 Wave 4: synthetic-population GlobeView overlay — lazy LOD, selectable
// indicator/year, deterministic apex rids, browser-safe module constraints.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SYNTH_POP_COUNTRY_TUPLES,
  SYNTH_POP_SELECTABLE_INDICATORS,
  SYNTH_POP_YEARS,
} from '../ontology/geo-domains/synthetic-population-l0-dataset.generated.mts';
import {
  SYNTH_POP_OVERLAY_ACTIVE_SCALE,
  buildSyntheticPopulationGlobeOverlay,
  parseSyntheticPopulationOverlayParams,
} from '../web/src/earth-map/synthetic-population-overlay.mts';

const here = path.dirname(fileURLToPath(import.meta.url));

test('overlay is lazy: inactive off-scale or disabled computes zero points', () => {
  const off = buildSyntheticPopulationGlobeOverlay({ activeScale: 'solar-system', enabled: true });
  assert.equal(off.active, false);
  assert.equal(off.computedPoints, 0);
  assert.equal(off.layers.length, 0);
  const disabled = buildSyntheticPopulationGlobeOverlay({ activeScale: SYNTH_POP_OVERLAY_ACTIVE_SCALE, enabled: false });
  assert.equal(disabled.active, false);
  assert.equal(disabled.computedPoints, 0);
});

test('population 2024 overlay: graded country points with apex rids', () => {
  const result = buildSyntheticPopulationGlobeOverlay({
    activeScale: SYNTH_POP_OVERLAY_ACTIVE_SCALE,
    enabled: true,
    indicatorId: 'demo.population-total',
    year: '2024',
  });
  assert.equal(result.active, true);
  assert.ok(result.computedPoints >= 200, `points=${result.computedPoints}`);
  assert.equal(result.layers.length, 1);
  assert.equal(result.layers[0]!.layerType, 'ScatterplotLayer');
  assert.equal(result.deckView, '_GlobeView');
  for (const p of result.points) {
    assert.ok(/^sp-agg-[0-9a-f]{32}$/.test(p.aggregateRid), p.aggregateRid);
    assert.ok(p.normalized >= 0 && p.normalized <= 1);
    assert.equal(p.epistemicStatus, 'observed');
    assert.equal(p.unit, 'persons');
  }
  const jp = result.points.find((p) => p.iso2 === 'JP');
  assert.equal(jp?.value, 123975371);
  assert.ok(result.maxValue !== null && result.maxValue > 1_400_000_000);
});

test('selectable indicators and years; unknown combos stay empty but active', () => {
  for (const sel of SYNTH_POP_SELECTABLE_INDICATORS) {
    for (const year of SYNTH_POP_YEARS) {
      const r = buildSyntheticPopulationGlobeOverlay({
        activeScale: SYNTH_POP_OVERLAY_ACTIVE_SCALE, enabled: true, indicatorId: sel.indicatorId, year,
      });
      assert.ok(r.computedPoints > 0, `${sel.indicatorId} ${year}`);
      assert.equal(r.unit, sel.unit);
    }
  }
  const future = buildSyntheticPopulationGlobeOverlay({
    activeScale: SYNTH_POP_OVERLAY_ACTIVE_SCALE, enabled: true, indicatorId: 'demo.population-total', year: '2050',
  });
  assert.equal(future.computedPoints, 0, 'no fabricated future buckets');
  assert.equal(future.layers.length, 0);
});

test('dataset tuples and URL param parsing', () => {
  assert.ok(SYNTH_POP_COUNTRY_TUPLES.length >= 900, `tuples=${SYNTH_POP_COUNTRY_TUPLES.length}`);
  for (const t of SYNTH_POP_COUNTRY_TUPLES) {
    assert.ok(typeof t[3] === 'number' && typeof t[4] === 'number');
    assert.ok(/^sp-agg-/.test(t[6]));
  }
  const parsed = parseSyntheticPopulationOverlayParams('?overlay=synthpop&synthpop-indicator=econ.gdp-per-capita&synthpop-year=2020');
  assert.deepEqual({ ...parsed }, { enabled: true, indicatorId: 'econ.gdp-per-capita', year: '2020', geoTier: 'country' });
  const off = parseSyntheticPopulationOverlayParams('?overlay=hojin');
  assert.equal(off.enabled, false);
});

test('overlay module is browser-safe (no node imports)', () => {
  const src = fs.readFileSync(path.join(here, '../web/src/earth-map/synthetic-population-overlay.mts'), 'utf8');
  assert.ok(!src.includes("from 'node:"), 'overlay must not import node builtins');
  assert.ok(!src.includes('process.'), 'overlay must not touch process globals');
});

test('Wave 5 tiers: prefecture points 2024/2020 and building-grid points 2020', () => {
  const pref2024 = buildSyntheticPopulationGlobeOverlay({
    activeScale: SYNTH_POP_OVERLAY_ACTIVE_SCALE, enabled: true,
    indicatorId: 'demo.population-total', year: '2024', geoTier: 'prefecture',
  });
  assert.equal(pref2024.computedPoints, 47);
  const tokyo = pref2024.points.find((p) => p.iso2 === 'JP-13');
  assert.equal(tokyo?.value, 14178000);
  const pref2020 = buildSyntheticPopulationGlobeOverlay({
    activeScale: SYNTH_POP_OVERLAY_ACTIVE_SCALE, enabled: true,
    indicatorId: 'demo.population-total', year: '2020', geoTier: 'prefecture',
  });
  assert.equal(pref2020.computedPoints, 47);
  assert.equal(pref2020.points.find((p) => p.iso2 === 'JP-13')?.value, 14047594);
  const grid = buildSyntheticPopulationGlobeOverlay({
    activeScale: SYNTH_POP_OVERLAY_ACTIVE_SCALE, enabled: true,
    indicatorId: 'demo.population-total', year: '2020', geoTier: 'grid',
  });
  assert.equal(grid.computedPoints, 420);
  for (const p of grid.points) {
    assert.ok(/^JP-13-G\d+-\d+-\d{5}$/.test(p.iso2), p.iso2);
    assert.ok(p.lat > 35.5 && p.lat < 35.85 && p.lon > 139.5 && p.lon < 139.9, `${p.lat},${p.lon}`);
  }
  const gridWrongYear = buildSyntheticPopulationGlobeOverlay({
    activeScale: SYNTH_POP_OVERLAY_ACTIVE_SCALE, enabled: true,
    indicatorId: 'demo.population-total', year: '2024', geoTier: 'grid',
  });
  assert.equal(gridWrongYear.computedPoints, 0);
});

test('Wave 5 params: synthpop-geo tier parsing with country default', () => {
  assert.equal(parseSyntheticPopulationOverlayParams('?overlay=synthpop&synthpop-geo=prefecture').geoTier, 'prefecture');
  assert.equal(parseSyntheticPopulationOverlayParams('?overlay=synthpop&synthpop-geo=grid').geoTier, 'grid');
  assert.equal(parseSyntheticPopulationOverlayParams('?overlay=synthpop').geoTier, 'country');
  assert.equal(parseSyntheticPopulationOverlayParams('?overlay=synthpop&synthpop-geo=bogus').geoTier, 'country');
});
