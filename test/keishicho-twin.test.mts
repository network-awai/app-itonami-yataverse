// codex:JUN-1879 / JUN-1880 / JUN-1893 — Read-only verification suite for Keishicho Sosa Twin osdk.v2
// B2 SQL readback parity (10 tables), power dynamics, reorg timeline, 5 SQL notebook cells,
// /ontology/keishicho Worker routes, and hygiene.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  KEISHICHO_TWIN_DATA,
  KEISHICHO_TWIN_PROVENANCE,
} from '../ontology/keishicho-sosa-twin/dataset.generated.mts';
import { tupleChecksum } from '../src/kotoba-domain-sql.mts';
import { buildOntologySnapshot } from '../src/ontology.mts';
import { executeSql } from '../src/ontology-sql.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';
import {
  KEISHICHO_NOTEBOOK_CELLS,
  assertReadOnlySelectSql,
  computeKeishichoStats,
  computeKengenGraphLayout,
  computeReorgSummary,
  computeVertexGraphLayout,
  evaluatePowerDynamics,
  filterBusho,
  filterPhones,
  filterRoles,
  filterStations,
  simulateMpdRouting,
} from '../web/src/keishicho/twin-logic.mts';

const ROOT = path.join(import.meta.dirname, '..');
const READBACK_PATH = path.join(ROOT, 'ontology/kotoba-domains/keishicho-sosa-twin.readback.json');
const SQL_LIMITS = Object.freeze({ maxScanRows: 20_000, maxResultRows: 10_000, maxOutputBytes: 4 * 1024 * 1024 });

function buildFallbackSnapshot() {
  const s = 'string';
  const specs = [
    { id: 'Keisatsusho', pk: 'stationId', rows: KEISHICHO_TWIN_DATA.keisatsusho },
    { id: 'SoshikiBusho', pk: 'bushoId', rows: KEISHICHO_TWIN_DATA.soshikiBusho },
    { id: 'TetsuzukiEdge', pk: 'edgeId', rows: KEISHICHO_TWIN_DATA.tetsuzukiEdge },
    { id: 'JikenBunya', pk: 'bunyaId', rows: KEISHICHO_TWIN_DATA.jikenBunya },
    { id: 'Shutten', pk: 'shuttenId', rows: KEISHICHO_TWIN_DATA.shutten },
    { id: 'Mikakunin', pk: 'mikakuninId', rows: KEISHICHO_TWIN_DATA.mikakunin },
    { id: 'YakuwariShoku', pk: 'shokuId', rows: KEISHICHO_TWIN_DATA.yakuwariShoku },
    { id: 'KengenLink', pk: 'kengenId', rows: KEISHICHO_TWIN_DATA.kengenLink },
    { id: 'MadoguchiDenwa', pk: 'denwaId', rows: KEISHICHO_TWIN_DATA.madoguchiDenwa },
    { id: 'ReorgSnapshot', pk: 'reorgId', rows: KEISHICHO_TWIN_DATA.reorgSnapshot },
  ] as const;
  const objectTypes = specs.map((sp) => {
    const cols = KEISHICHO_TWIN_PROVENANCE.tableChecksums[sp.id].columns;
    return {
      id: sp.id,
      name: sp.id,
      key: ['id'],
      titleProperty: sp.pk,
      attributes: Object.fromEntries(cols.map((c) => [c, s])),
    };
  });
  const facts = specs.flatMap((sp) =>
    (sp.rows as readonly Record<string, unknown>[]).map((row) => ({
      id: `${sp.id}:${String(row[sp.pk])}`,
      iri: `urn:kd:${sp.id}:${String(row[sp.pk])}`,
      connectorId: `kotoba-domain.${sp.id}`,
      ...row,
    })),
  );
  return buildOntologySnapshot({
    id: 'kotoba-domain.keishicho-sosa-twin.test',
    includeDefaults: false,
    baseIri: 'urn:kd:',
    objectTypes,
    connectors: objectTypes.map((o) => ({ id: `kotoba-domain.${o.id}`, name: o.id, objectType: o.id, status: 'implemented' })),
    facts,
  }, { limits: WORKER_SNAPSHOT_LIMITS });
}

test('JUN-1893 fallback dataset matches live B2 readback counts and SHA-256 checksums for all 10 osdk.v2 tables', () => {
  const rb = JSON.parse(fs.readFileSync(READBACK_PATH, 'utf8'));
  assert.equal(rb.live, true);
  assert.equal(rb.allMatch, true);
  assert.equal(rb.guards.r2Used, false);
  assert.equal(rb.guards.storageBackend, 'backblaze-b2');
  assert.equal(rb.guards.piiExcluded, true);
  assert.equal(KEISHICHO_TWIN_PROVENANCE.schemaVersion, 'awai.network.keishicho-sosa-twin.osdk.v2');
  assert.equal(KEISHICHO_TWIN_PROVENANCE.basisCid, rb.basisCid);
  assert.equal(KEISHICHO_TWIN_PROVENANCE.receiptCid, rb.receiptCid);
  assert.equal(KEISHICHO_TWIN_PROVENANCE.r2Used, false);
  assert.equal(KEISHICHO_TWIN_PROVENANCE.caseDataHeld, false);
  assert.equal(KEISHICHO_TWIN_PROVENANCE.fullTextBytesHeld, 0);
  assert.equal(KEISHICHO_TWIN_PROVENANCE.secretBytesHeld, 0);

  const tablePairs = [
    ['Keisatsusho', KEISHICHO_TWIN_DATA.keisatsusho, 102],
    ['SoshikiBusho', KEISHICHO_TWIN_DATA.soshikiBusho, 78],
    ['TetsuzukiEdge', KEISHICHO_TWIN_DATA.tetsuzukiEdge, 43],
    ['JikenBunya', KEISHICHO_TWIN_DATA.jikenBunya, 9],
    ['Shutten', KEISHICHO_TWIN_DATA.shutten, 46],
    ['Mikakunin', KEISHICHO_TWIN_DATA.mikakunin, 11],
    ['YakuwariShoku', KEISHICHO_TWIN_DATA.yakuwariShoku, 21],
    ['KengenLink', KEISHICHO_TWIN_DATA.kengenLink, 44],
    ['MadoguchiDenwa', KEISHICHO_TWIN_DATA.madoguchiDenwa, 22],
    ['ReorgSnapshot', KEISHICHO_TWIN_DATA.reorgSnapshot, 4],
  ] as const;

  for (const [objectType, rows, expectedCount] of tablePairs) {
    const rbRow = (rb.classes as { objectType: string; sqlCount: number; sqlSha256: string; match: boolean }[]).find((c) => c.objectType === objectType)!;
    assert.ok(rbRow && rbRow.match, objectType);
    assert.equal(rows.length, expectedCount, objectType);
    const cols = KEISHICHO_TWIN_PROVENANCE.tableChecksums[objectType].columns;
    const sum = tupleChecksum((rows as readonly Record<string, unknown>[]).map((r) => cols.map((c) => r[c] ?? null)));
    assert.equal(sum.count, rbRow.sqlCount, `${objectType} count`);
    assert.equal(sum.sha256, rbRow.sqlSha256, `${objectType} sha256`);
  }
});

test('JUN-1893 stats: exact 10-Homen counts sum to 102, 46/46 observed Shutten, 21 roles, 44 KengenLink, 22 phones, 4 reorgs, 11 Mikakunin', () => {
  const stats = computeKeishichoStats(KEISHICHO_TWIN_DATA);
  assert.deepEqual(stats.stationsByHomen, {
    'homen-1': 19,
    'homen-2': 9,
    'homen-3': 9,
    'homen-4': 9,
    'homen-5': 7,
    'homen-6': 11,
    'homen-7': 9,
    'homen-8': 11,
    'homen-9': 9,
    'homen-10': 9,
  });
  const total = Object.values(stats.stationsByHomen).reduce((a, b) => a + b, 0);
  assert.equal(total, 102);
  assert.equal(stats.stations, 102);
  assert.equal(stats.busho, 78);
  assert.equal(stats.edges, 43);
  assert.equal(stats.bunya, 9);
  assert.equal(stats.shutten, 46);
  assert.equal(stats.shuttenObservedCount, 46);
  assert.equal(stats.mikakunin, 11);
  assert.equal(stats.roles, 21);
  assert.equal(stats.kengenLinks, 44);
  assert.equal(stats.observedKengenCount, 42);
  assert.equal(stats.hypothesisKengenCount, 2);
  assert.equal(stats.publicPhones, 22);
  assert.equal(stats.reorgSnapshots, 4);
  assert.ok(KEISHICHO_TWIN_DATA.mikakunin.every((m) => m.jotai !== 'observed'));
});

test('JUN-1879 Explorer filters & 2025-2026 reorganizations (令7条例111, 令8公委規則8)', () => {
  const akasaka = filterStations(KEISHICHO_TWIN_DATA.keisatsusho, { homenId: 'homen-1', wardOrCity: '港区', query: '赤坂' });
  assert.equal(akasaka.length, 1);
  assert.equal(akasaka[0]!.stationId, 'akasaka');
  assert.equal(akasaka[0]!.meisho, '赤坂警察署');

  const koto = filterStations(KEISHICHO_TWIN_DATA.keisatsusho, { wardOrCity: '江東区' });
  assert.ok(koto.some((s) => s.stationId === 'tokyowangan' && s.homenId === 'homen-1'));
  assert.ok(koto.some((s) => s.homenId === 'homen-7'));

  const kokusai = filterBusho(KEISHICHO_TWIN_DATA.soshikiBusho, { query: '国際犯罪対策課' });
  assert.ok(kokusai.some((b) => b.bushoId === 'mpd-kokusai-hanzai-ka'));
  // Abolished MPD divisions must not be present as active MPD division nodes.
  assert.ok(!KEISHICHO_TWIN_DATA.soshikiBusho.some((b) => b.agencyGroup === 'mpd' && b.meisho.includes('捜査共助課')));
  assert.ok(!KEISHICHO_TWIN_DATA.soshikiBusho.some((b) => b.agencyGroup === 'mpd' && b.meisho.includes('組織犯罪対策部')));
  // NPA retains Organized Crime Department.
  assert.ok(KEISHICHO_TWIN_DATA.soshikiBusho.some((b) => b.bushoId === 'npa-sotai-bu'));
});

test('JUN-1879 Vertex layout & What-if routing honor cross-border MLA, Tachikawa, Art.79, Shinsakai', () => {
  const layout = computeVertexGraphLayout(KEISHICHO_TWIN_DATA);
  assert.equal(layout.edges.length, 43, 'every TetsuzukiEdge renders in the Vertex SVG');
  assert.ok(layout.nodes.length >= 25);

  const cyber = simulateMpdRouting(KEISHICHO_TWIN_DATA, {
    domainId: 'cyber-crypto-unauthorized-access',
    stationId: 'akasaka',
    hasCrossBorderElement: true,
    isCorporate: true,
  });
  assert.equal(cyber.valid, true);
  assert.equal(cyber.homenId, 'homen-1');
  assert.equal(cyber.privatePersonRequestsMlaDirectly, false);
  assert.equal(cyber.filesOrContactsAnyOffice, false);
  assert.equal(cyber.proposalOnly, true);
  assert.equal(cyber.nonLegalAdvice, true);
  for (const id of ['mpd-cyber-hanzai-ka', 'mpd-cyber-kogeki-center', 'mpd-kokusai-hanzai-ka']) {
    assert.ok(cyber.mpdDivisions.includes(id), id);
  }
  for (const id of ['npa', 'npa-kokusai-sosa-kanrikan', 'npa-cyber-keisatsukyoku', 'npa-cyber-sosa-ka']) {
    assert.ok(cyber.npaAndMlaRelay.includes(id), id);
  }
  assert.ok(cyber.legalBasis.includes('犯罪捜査規範第14章（223条〜238条）'));
  assert.ok(cyber.legalBasis.includes('国際捜査共助法3条・5条・14条・18条'));
  assert.ok(cyber.mikakunin.some((m) => m.mikakuninId === 'mpd-sosakyojo-ka-abolition-mokuroku-lag'));
  assert.ok(cyber.mikakunin.some((m) => m.mikakuninId === 'mpd-mla-no-private-direct-request'));

  const tachikawa = simulateMpdRouting(KEISHICHO_TWIN_DATA, {
    domainId: 'violent-crime',
    stationId: 'tachikawa',
  });
  assert.equal(tachikawa.homenId, 'homen-8');
  assert.ok(tachikawa.prosecutors.includes('tokyo-chiken-tachikawa'));

  const art79 = simulateMpdRouting(KEISHICHO_TWIN_DATA, {
    domainId: 'police-complaint-art79',
    stationId: 'akasaka',
  });
  assert.deepEqual(art79.mpdDivisions, ['mpd-koho-ka']);
  assert.deepEqual(art79.prosecutors, []);
  assert.ok(art79.oversightNodes.includes('tokyo-koan-iinkai'));
  assert.ok(art79.legalBasis.includes('警察法79条'));

  const shinsakai = simulateMpdRouting(KEISHICHO_TWIN_DATA, {
    domainId: 'fraud-white-collar',
    stationId: 'akasaka',
    shinsakaiReview: true,
  });
  assert.ok(shinsakai.oversightNodes.includes('tokyo-kensatsu-shinsakai'));
  assert.ok(shinsakai.legalBasis.includes('検察審査会法2条・30条'));
});

test('JUN-1893 Living Research Notebook SQL cells [01]-[05] execute cleanly and block writes', () => {
  const snap = buildFallbackSnapshot();
  assert.equal(KEISHICHO_NOTEBOOK_CELLS.length, 5);

  const r1 = executeSql(snap, assertReadOnlySelectSql(KEISHICHO_NOTEBOOK_CELLS[0]!.sql), { limits: SQL_LIMITS });
  assert.equal(r1.rows.length, 10, '[01] returns 10 aspect HQs');
  const sum = (r1.rows as { stations: number }[]).reduce((acc, r) => acc + Number(r.stations), 0);
  assert.equal(sum, 102, '[01] stations sum to 102');

  const r2 = executeSql(snap, assertReadOnlySelectSql(KEISHICHO_NOTEBOOK_CELLS[1]!.sql), { limits: SQL_LIMITS });
  assert.ok(r2.rows.length >= 10, '[02] returns mla-relay/referral/escalation edges');
  assert.ok((r2.rows as { edgeKind: string; fromNode: string; toNode: string }[]).some((r) => r.edgeKind === 'mla-relay' && r.fromNode && r.toNode));

  const r3 = executeSql(snap, assertReadOnlySelectSql(KEISHICHO_NOTEBOOK_CELLS[2]!.sql), { limits: SQL_LIMITS });
  assert.equal(r3.rows.length, 11, '[03] returns all 11 Mikakunin rows');
  assert.ok((r3.rows as { mikakuninId: string }[]).some((r) => r.mikakuninId === 'mpd-sosakyojo-ka-abolition-mokuroku-lag'));

  const r4 = executeSql(snap, assertReadOnlySelectSql(KEISHICHO_NOTEBOOK_CELLS[3]!.sql), { limits: SQL_LIMITS });
  assert.equal(r4.rows.length, 44, '[04] returns all 44 KengenLink rows joined to YakuwariShoku');

  const r5 = executeSql(snap, assertReadOnlySelectSql(KEISHICHO_NOTEBOOK_CELLS[4]!.sql), { limits: SQL_LIMITS });
  assert.equal(r5.rows.length, 22, '[05] returns all 22 MadoguchiDenwa rows joined to SoshikiBusho');

  for (const bad of ['', 'DELETE FROM Keisatsusho', 'INSERT INTO Keisatsusho VALUES (1)', 'UPDATE Keisatsusho SET meisho = "x"', 'DROP TABLE Keisatsusho', 'SELECT 1; SELECT 2']) {
    assert.throws(() => assertReadOnlySelectSql(bad), undefined, bad);
  }
});

test('JUN-1893 v2 power dynamics, KengenLink graph layout, reorg timeline, and role/phone filters', () => {
  const pdAll = evaluatePowerDynamics(KEISHICHO_TWIN_DATA, { includeHypothesisEdges: true });
  assert.equal(pdAll.activeKengenLinkCount, 44);
  assert.equal(pdAll.excludedHypothesisLinkCount, 0);
  assert.equal(pdAll.roleMetrics.length, 21);
  assert.ok(pdAll.topHardVetoRoles.length >= 1);
  assert.equal(pdAll.serialBottleneckChains.length, 4);
  assert.equal(pdAll.privatePersonRequestsMlaDirectly, false);

  const pdObs = evaluatePowerDynamics(KEISHICHO_TWIN_DATA, { includeHypothesisEdges: false });
  assert.equal(pdObs.activeKengenLinkCount, 42);
  assert.equal(pdObs.excludedHypothesisLinkCount, 2);

  const layoutAll = computeKengenGraphLayout(KEISHICHO_TWIN_DATA, true);
  assert.equal(layoutAll.nodes.length, 21);
  assert.equal(layoutAll.edges.length, 44);
  const layoutObs = computeKengenGraphLayout(KEISHICHO_TWIN_DATA, false);
  assert.equal(layoutObs.edges.length, 42);

  const reorg = computeReorgSummary(KEISHICHO_TWIN_DATA.reorgSnapshot);
  assert.equal(reorg.count, 4);
  assert.equal(reorg.totalBureauCountDelta, -1);
  assert.equal(reorg.totalUnitCountDelta, -1);
  assert.equal(reorg.totalHopDelta, -2);
  assert.ok(reorg.items.every((i) => i.observedEffects.length >= 1 && i.hypothesisEffects.length >= 1));

  assert.ok(filterRoles(KEISHICHO_TWIN_DATA.yakuwariShoku, { powerCategory: 'citizen-review' }).length === 1);
  assert.ok(filterPhones(KEISHICHO_TWIN_DATA.madoguchiDenwa, { query: '#9110' }).length >= 1);
});

test('JUN-1879 Worker routes: /ontology/keishicho HTML/JS/CSS/JSON/static fallback, strict CSP, fail-closed deny', async () => {
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const { createDefaultOntologySnapshot } = await import('../src/ontology-viz.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };

  const page = await handle(new Request('https://yataverse.com/ontology/keishicho', { headers: { accept: 'text/html' } }), env, deps);
  assert.equal(page.status, 200);
  const csp = page.headers.get('content-security-policy') ?? '';
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /worker-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-eval/);
  assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
  assert.match(await page.text(), /yataverse-keishicho-root/);

  const js = await handle(new Request('https://yataverse.com/ontology/keishicho/app.js'), env, deps);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type') ?? '', /javascript/);
  assert.ok((await js.text()).length > 10_000);

  const css = await handle(new Request('https://yataverse.com/ontology/keishicho/app.css'), env, deps);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type') ?? '', /text\/css/);
  assert.ok((await css.text()).length > 1_000);

  const staticHtml = await handle(new Request('https://yataverse.com/ontology/keishicho?format=html'), env, deps);
  assert.equal(staticHtml.status, 200);
  assert.match(staticHtml.headers.get('content-security-policy') ?? '', /script-src 'none'/);
  const htmlBody = await staticHtml.text();
  assert.match(htmlBody, /#f7f5f0/);
  assert.match(htmlBody, /102/);
  assert.match(htmlBody, /令7条例111/);
  assert.match(htmlBody, /令8公委規則8/);

  const jsonRes = await handle(new Request('https://yataverse.com/ontology/keishicho?format=json'), env, deps);
  assert.equal(jsonRes.status, 200);
  const jsonBody = await jsonRes.json();
  assert.equal(jsonBody.ok, true);
  assert.equal(jsonBody.schema, 'yataverse.keishicho-sosa-twin.summary/v2');
  assert.equal(jsonBody.counts.stations, 102);
  assert.equal(jsonBody.counts.busho, 78);
  assert.equal(jsonBody.counts.roles, 21);
  assert.equal(jsonBody.counts.kengenLinks, 44);
  assert.equal(jsonBody.counts.publicPhones, 22);
  assert.equal(jsonBody.counts.reorgSnapshots, 4);
  assert.equal(jsonBody.counts.mikakunin, 11);
  assert.equal(jsonBody.guards.r2Used, false);
  assert.equal(jsonBody.guards.piiExcluded, true);
  assert.equal(jsonBody.guards.caseDataHeld, false);

  const post = await handle(new Request('https://yataverse.com/ontology/keishicho', { method: 'POST' }), env, deps);
  assert.equal(post.status, 405);

  const denied = await handle(new Request('https://yataverse.com/ontology/keishicho'), { ...env, READ_DENY_CIDS: 'bad-cid' }, deps);
  assert.equal(denied.status, 503);

  const home = await handle(new Request('https://yataverse.com/', { headers: { accept: 'text/html' } }), env, deps);
  assert.match(await home.text(), /href="\/ontology\/keishicho"/);
});

test('JUN-1879 static hygiene: zero dangerouslySetInnerHTML, zero node:* in browser code, zero lat/lng, zero unicode escapes', () => {
  const browserFiles = [
    'web/src/keishicho/twin-logic.mts',
    'web/src/keishicho/KeishichoTwinApp.tsx',
    'web/src/keishicho/main.tsx',
    'ontology/keishicho-sosa-twin/dataset.generated.mts',
  ];
  for (const rel of [...browserFiles, 'worker/src/keishicho-twin.mts']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!src.includes('dangerouslySetInnerHTML'), rel);
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(src), rel + ' literal unicode escape');
    if (browserFiles.includes(rel)) {
      assert.ok(!/from\s+['"]node:/.test(src), rel + ' node:* import');
    }
    assert.ok(!/"(latitude|longitude|latLng|lat_lng)"\s*:/.test(src), rel + ' fabricated coordinate key');
  }
});
