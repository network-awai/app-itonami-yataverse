// codex:JUN-1893 (parent JUN-1843, Bot item 1701) — Pure L0 3D _GlobeView projection tests
// for kokusai-cyber-sousa (30 jurisdictions, ALL approximate-centroid) and keishicho-sosa-twin
// (1 verified-public-hq + 10 Homen approximate-centroid summaries totaling 102 stations + 2 prosecutors).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  KEISHICHO_L0_LINKS,
  KEISHICHO_SOSA_TWIN_L0_DESCRIPTORS,
  KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS,
  KOKUSAI_NETWORK_LINKS,
  projectInvestigationL0Globe,
} from '../ontology/geo-domains/investigation-l0-globe-projection.mts';

test('JUN-1893 L0 globe: kokusai-cyber-sousa has 30 jurisdictions all tagged approximate-centroid', () => {
  assert.equal(KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS.length, 30);
  const codes = new Set(KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS.map((d) => d.kokkaId));
  assert.equal(codes.size, 30);
  assert.equal(KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS.filter((d) => d.coordinatePrecision === 'approximate-centroid').length, 30);
  assert.equal(KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS.reduce((s, d) => s + d.portalCount, 0), 58);
  assert.equal(KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS.reduce((s, d) => s + d.centralAuthCount, 0), 22);
  assert.ok(KOKUSAI_NETWORK_LINKS.length >= 15);
  for (const d of KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS) {
    assert.ok(Number.isFinite(d.lat) && Math.abs(d.lat) <= 90, d.kokkaId);
    assert.ok(Number.isFinite(d.lon) && Math.abs(d.lon) <= 180, d.kokkaId);
    assert.equal(d.coordinatePrecision, 'approximate-centroid', d.kokkaId);
  }
});

test('JUN-1893 L0 globe: keishicho-sosa-twin has 1 verified HQ, 10 Homen (102 stations), 2 prosecutors', () => {
  const hq = KEISHICHO_SOSA_TWIN_L0_DESCRIPTORS.filter((a) => a.anchorKind === 'mpd-hq');
  const homen = KEISHICHO_SOSA_TWIN_L0_DESCRIPTORS.filter((a) => a.anchorKind === 'homen-summary');
  const pros = KEISHICHO_SOSA_TWIN_L0_DESCRIPTORS.filter((a) => a.anchorKind === 'prosecutor-summary');
  assert.equal(hq.length, 1);
  assert.equal(hq[0]!.coordinatePrecision, 'verified-public-hq');
  assert.equal(homen.length, 10);
  assert.ok(homen.every((h) => h.coordinatePrecision === 'approximate-centroid'));
  assert.equal(homen.reduce((s, h) => s + (h.stationCount ?? 0), 0), 102);
  assert.equal(pros.length, 2);
  assert.ok(pros.every((p) => p.coordinatePrecision === 'approximate-centroid'));
  assert.equal(KEISHICHO_L0_LINKS.length, 20);
});

test('JUN-1893 L0 globe projector: _GlobeView default, L1-L4 lazy-LOD skipped, zero external hosts', () => {
  const l0 = projectInvestigationL0Globe({ scale: 'L0' });
  assert.equal(l0.status, 'projected');
  if (l0.status !== 'projected') return;
  assert.equal(l0.computed, true);
  assert.equal(l0.deckView, '_GlobeView');
  assert.equal(l0.projectionMode, 'globe');
  assert.equal(l0.frameId, 'ITRF-WGS84');
  assert.equal(l0.summary.totalPoints, 43);
  assert.equal(l0.summary.totalArcs, KOKUSAI_NETWORK_LINKS.length + KEISHICHO_L0_LINKS.length);
  assert.equal(l0.summary.verifiedPublicHqCount, 1);
  assert.equal(l0.summary.approximateCentroidCount, 42);
  assert.equal(l0.summary.keishichoStationTotal, 102);
  assert.equal(l0.summary.kokusaiMikakuninCount, 40);
  assert.equal(l0.summary.keishichoMikakuninCount, 11);
  assert.equal(l0.guardrails.externalApisUsed, false);
  assert.deepEqual(l0.guardrails.externalHosts, []);
  assert.equal(l0.guardrails.piiExcluded, true);
  assert.equal(l0.guardrails.r2Used, false);
  assert.equal(l0.guardrails.privatePersonRequestsMlaDirectly, false);
  for (const pt of l0.points) {
    const norm = Math.hypot(pt.ecefUnit[0], pt.ecefUnit[1], pt.ecefUnit[2]);
    assert.ok(Math.abs(norm - 1) < 1e-4, pt.id);
  }

  for (const inactive of ['L1', 'L2', 'L3', 'L4', 'earth-moon', 'solar-system', 'milky-way', 'cosmos']) {
    const skipped = projectInvestigationL0Globe({ scale: inactive });
    assert.equal(skipped.status, 'skipped-inactive-scale', inactive);
    assert.equal(skipped.computed, false, inactive);
    assert.equal(skipped.points.length, 0, inactive);
    assert.equal(skipped.arcs.length, 0, inactive);
  }

  assert.throws(() => projectInvestigationL0Globe({ scale: 'pluto' }), /investigation-l0-globe-invalid-scale/);

  const src = fs.readFileSync(path.resolve('ontology/geo-domains/investigation-l0-globe-projection.mts'), 'utf8');
  assert.ok(!/from\s+['"]node:/.test(src));
  assert.ok(!/\bfetch\s*\(/.test(src));
  assert.ok(!/\\u[0-9a-fA-F]{4}/.test(src));
  assert.ok(!/tile\.openstreetmap\.org|api\.mapbox\.com|maps\.googleapis\.com|unpkg\.com|cdn\.jsdelivr\.net/.test(src));
});
