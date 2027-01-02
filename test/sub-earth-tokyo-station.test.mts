// AWAI-4800: Tests for Sub-Earth Phase 4A (Tokyo Station / Marunouchi)
// Covers DesignDecision, manifest 2-pin validation, builder parity, NTA check digits,
// Street View PII gate, epistemic separation, strict L0+->0 frustum LOD, 7-hop traversal,
// Worker routes, catalog domain count (19), Wiki resolution, and source hygiene.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  SUB_EARTH_PHASE4_DECISION_ID,
  SUB_EARTH_PHASE4_OPTION_A,
  SUB_EARTH_PHASE4_SCOPE,
  recomputeSubEarthPhase4DesignDecision,
  subEarthPhase4DesignDecision,
} from '../ontology/app-architecture/sub-earth-phase4-tokyo-station-decision.mts';
import {
  MAX_SUB_EARTH_TILE_GZIP_BYTES,
  SUB_EARTH_GRAPH_DOMAINS,
  SUB_EARTH_MANIFEST_SCHEMA,
  TOKYO_STATION_BBOX,
  evaluateStreetViewPiiGate,
  isValidNtaCorporateNumber,
  resolveSameOriginSubEarthTileUrl,
  selectSubEarthTilesForFrustum,
  traverseTokyoStationOntology,
  validateSubEarthManifest,
  validateSubEarthNodeEpistemicContract,
  verifySubEarthTileTwoPin,
  type SubEarthGraphNode,
  type SubEarthSemanticGraphPayload,
} from '../ontology/sub-earth/tokyo-station-ontology.mts';
import { TOKYO_STATION_SUB_EARTH_MANIFEST } from '../ontology/sub-earth/tokyo-station-manifest.mts';
import { computeDeterministicTokyoStationTiles } from '../scripts/sub-earth-tokyo-ingest.mts';
import { DOMAIN_CATALOG, domainCatalogSummary, getDomainEntry } from '../ontology/catalog/domain-catalog.mts';
import { resolveWikiObject, searchWikiObjects } from '../ontology/wiki/object-wiki.mts';
import { clearSubEarthGraphCache } from '../worker/src/sub-earth.mts';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mts';

test('Phase 4A design decision: unique winner Option A, requiresOwner false, digest parity', () => {
  assert.equal(subEarthPhase4DesignDecision.decisionId, SUB_EARTH_PHASE4_DECISION_ID);
  assert.equal(subEarthPhase4DesignDecision.chosenOptionId, SUB_EARTH_PHASE4_OPTION_A);
  assert.equal(subEarthPhase4DesignDecision.requiresOwner, false);
  assert.equal(subEarthPhase4DesignDecision.outcome, 'agent-executes');
  assert.match(subEarthPhase4DesignDecision.inputsDigest, /^[0-9a-f]{64}$/);
  assert.equal(
    new Set(subEarthPhase4DesignDecision.totals.map((t) => t.total)).size,
    subEarthPhase4DesignDecision.totals.length,
  );
  const recomputed = recomputeSubEarthPhase4DesignDecision(subEarthPhase4DesignDecision);
  assert.equal(recomputed.winner, SUB_EARTH_PHASE4_OPTION_A);
  assert.equal(recomputed.requiresOwner, false);
  assert.equal(recomputed.inputsDigest, subEarthPhase4DesignDecision.inputsDigest);
  assert.equal(subEarthPhase4DesignDecision.scope, SUB_EARTH_PHASE4_SCOPE);
});

test('manifest validation & fail-closed tamper rejection', () => {
  const m = validateSubEarthManifest(TOKYO_STATION_SUB_EARTH_MANIFEST);
  assert.equal(m.schemaVersion, SUB_EARTH_MANIFEST_SCHEMA);
  assert.deepEqual(m.externalTileHostsAllowed, []);
  assert.equal(m.runtimeExternalRequestsAllowed, false);
  assert.equal(m.r2Used, false);
  assert.equal(m.b2BackedOnly, true);
  assert.equal(m.piiExcluded, true);
  assert.equal(m.payloadRetentionMode, 'commercial-ok-body');
  assert.equal(m.tiles.length, 4);

  const l2 = m.tiles.find((t) => t.id === 'tokyo-l2-plateau-buildings')!;
  const l3 = m.tiles.find((t) => t.id === 'tokyo-l3-street-objects')!;
  assert.equal(resolveSameOriginSubEarthTileUrl(l2.url, ''), l2.url);
  assert.equal(resolveSameOriginSubEarthTileUrl(l2.url, 'https://yataverse.com'), 'https://yataverse.com' + l2.url);

  assert.throws(() => validateSubEarthManifest({ ...m, externalTileHostsAllowed: ['maps.example.com'] }));
  assert.throws(() => validateSubEarthManifest({ ...m, r2Used: true }));
  assert.throws(() => validateSubEarthManifest({ ...m, tiles: [{ ...l2, url: 'https://evil.example.com/tile.gz' }] }));
  assert.throws(() => validateSubEarthManifest({ ...m, tiles: [{ ...l2, compressedBytes: MAX_SUB_EARTH_TILE_GZIP_BYTES }] }));
  assert.throws(() => validateSubEarthManifest({ ...m, tiles: [{ ...l2, compressedSha256: 'badsha' }] }));
  assert.throws(() => validateSubEarthManifest({ ...m, tiles: [{ ...l2, bbox: [139.8, 35.67, 139.7, 35.69] }] }));
  assert.throws(() => validateSubEarthManifest({ ...m, tiles: [{ ...l2, commercialOk: false }] }));
  assert.throws(() => validateSubEarthManifest({ ...m, tiles: [{ ...l3, piiGateStatus: 'rejected-pii-gate' }] }));
  assert.throws(() => validateSubEarthManifest({ ...m, tiles: [{ ...l3, piiGateStatus: 'not-applicable-cadastre' }] }));
  assert.throws(() => resolveSameOriginSubEarthTileUrl('https://evil.example.com/x'));
  assert.throws(() => resolveSameOriginSubEarthTileUrl(l2.url, 'http://yataverse.com'));
  assert.throws(() => resolveSameOriginSubEarthTileUrl(l2.url, 'https://127.0.0.1'));
});

test('deterministic tile builder matches pinned manifest CIDs, <30 KiB gz, 2-pin SHA-256, and NTA check digits', () => {
  const built = computeDeterministicTokyoStationTiles();
  assert.equal(built.length, 4);
  for (const tile of built) {
    const pinned = TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.find((t) => t.id === tile.id);
    assert.ok(pinned, 'Missing manifest entry for ' + tile.id);
    assert.equal(tile.cid, pinned.cid, 'CID drift for ' + tile.id);
    assert.equal(tile.url, pinned.url);
    assert.equal(tile.compressedBytes, pinned.compressedBytes);
    assert.equal(tile.compressedSha256, pinned.compressedSha256);
    assert.equal(tile.rawBytes, pinned.rawBytes);
    assert.equal(tile.rawSha256, pinned.rawSha256);
    assert.equal(tile.featureCount, pinned.featureCount);
    assert.equal(tile.linkCount, pinned.linkCount);
    assert.ok(tile.compressedBytes < MAX_SUB_EARTH_TILE_GZIP_BYTES, tile.id + ' must be < 30 KiB gz');
    assert.equal(tile.gzipBytes[4], 0, 'RFC 1952 MTIME must be 0');
    assert.equal(tile.gzipBytes[9], 3, 'RFC 1952 OS must be 3');

    assert.throws(
      () => verifySubEarthTileTwoPin(
        tile.gzipBytes,
        new Uint8Array(tile.rawBytes),
        pinned,
        tile.compressedSha256,
        '0'.repeat(64),
      ),
      /sub-earth-raw-sha256-mismatch/,
    );
  }

  // Verify NTA check digit validator catches invalid digits and accepts all 12 graph corporations
  assert.equal(isValidNtaCorporateNumber('6010001008844'), false);
  const graphTile = built.find((t) => t.id === 'tokyo-l4-semantic-graph')!;
  const graph = graphTile.payload as unknown as SubEarthSemanticGraphPayload;
  const corps = graph.nodes.filter((n) => n.domain === 'corporate');
  assert.equal(corps.length, 12);
  for (const c of corps) {
    assert.ok(c.corporateNumber && isValidNtaCorporateNumber(c.corporateNumber), c.rid);
  }
});

test('strict scale-gated frustum LOD selector: L0..L4 return 0 tiles, L-2 matches Tokyo bbox only', () => {
  for (const macro of ['L0', 'L1', 'L2', 'L3', 'L4', 'earth', 'solar-system', 'cosmos']) {
    assert.deepEqual(
      selectSubEarthTilesForFrustum(TOKYO_STATION_SUB_EARTH_MANIFEST, { scale: macro, bbox: TOKYO_STATION_BBOX, includeSemantic: true }),
      [],
      macro + ' must return 0 Sub-Earth tiles',
    );
  }
  const l2Only = selectSubEarthTilesForFrustum(TOKYO_STATION_SUB_EARTH_MANIFEST, { scale: 'L-2', bbox: TOKYO_STATION_BBOX });
  assert.deepEqual(l2Only.map((t) => t.id), ['tokyo-l2-plateau-buildings']);

  const l2PlusSemantic = selectSubEarthTilesForFrustum(TOKYO_STATION_SUB_EARTH_MANIFEST, {
    scale: 'L-2',
    bbox: TOKYO_STATION_BBOX,
    includeSemantic: true,
  });
  assert.deepEqual(l2PlusSemantic.map((t) => t.id), ['tokyo-l2-plateau-buildings', 'tokyo-l4-semantic-graph']);

  const outsideTokyo = selectSubEarthTilesForFrustum(TOKYO_STATION_SUB_EARTH_MANIFEST, {
    scale: 'L-2',
    bbox: [135.48, 34.68, 135.52, 34.71],
  });
  assert.deepEqual(outsideTokyo, []);

  assert.throws(() => selectSubEarthTilesForFrustum(TOKYO_STATION_SUB_EARTH_MANIFEST, { scale: 'L-99' }));
});

test('Street View PII gate fails closed & epistemic separation forbids observed promotion', () => {
  const okScene = evaluateStreetViewPiiGate({
    modality: 'streetview-panorama',
    facesRedacted: true,
    platesRedacted: true,
    rawFacesPresent: false,
    rawPlatesPresent: false,
    containsPersonalOwnerPii: false,
    commercialOk: true,
    licenseVerified: true,
  });
  assert.deepEqual(okScene, { allowed: true, status: 'redacted-verified', reasons: [] });

  assert.equal(evaluateStreetViewPiiGate({ modality: 'streetview-panorama', facesRedacted: false, platesRedacted: true }).status, 'rejected-pii-gate');
  assert.equal(evaluateStreetViewPiiGate({ modality: 'streetview-perspective', facesRedacted: true, platesRedacted: false }).status, 'rejected-pii-gate');
  assert.equal(evaluateStreetViewPiiGate({ modality: 'streetview-panorama', facesRedacted: true, platesRedacted: true, containsPersonalOwnerPii: true }).status, 'rejected-pii-gate');
  assert.equal(evaluateStreetViewPiiGate({ modality: 'streetview-panorama', facesRedacted: true, platesRedacted: true, rawFacesPresent: true }).status, 'rejected-pii-gate');
  assert.equal(evaluateStreetViewPiiGate({ modality: 'streetview-panorama', facesRedacted: true, platesRedacted: true, commercialOk: false }).status, 'rejected-pii-gate');
  assert.equal(evaluateStreetViewPiiGate({ modality: 'unknown-drone' }).status, 'rejected-pii-gate');

  const built = computeDeterministicTokyoStationTiles();
  const graph = built.find((t) => t.id === 'tokyo-l4-semantic-graph')!.payload as unknown as SubEarthSemanticGraphPayload;
  const hypNodes = graph.nodes.filter((n) => n.epistemicStatus === 'hypothesis');
  assert.ok(hypNodes.length >= 2);
  for (const h of hypNodes) {
    assert.equal(h.observedPromotionForbidden, true);
    assert.equal(h.proposalOnly, true);
    assert.equal(h.grantsAuthority, false);
    assert.equal(h.dataEqualsAuthority, false);
    assert.equal(h.verdictProhibited, true);
    assert.ok(Array.isArray(h.falsifiers) && h.falsifiers.length > 0);
    assert.match(String(h.promptSha256), /^[0-9a-f]{64}$/);
  }

  const badPromote: SubEarthGraphNode = { ...hypNodes[0]!, epistemicStatus: 'observed' };
  assert.throws(() => validateSubEarthNodeEpistemicContract(badPromote), /observed/);
  const badFalsifiers: SubEarthGraphNode = { ...hypNodes[0]!, falsifiers: [] };
  assert.throws(() => validateSubEarthNodeEpistemicContract(badFalsifiers), /falsifiers/);
});

test('7-hop traversal reaches all 6 domains including Road Traffic Act Art. 77, Road Act Art. 32 & Building Standards Act', () => {
  const built = computeDeterministicTokyoStationTiles();
  const graph = built.find((t) => t.id === 'tokyo-l4-semantic-graph')!.payload as unknown as SubEarthSemanticGraphPayload;

  for (const rootRid of [
    'ri.ontology.yataverse.sub-earth.site-yaesu-2-mid',
    'ri.ontology.yataverse.sub-earth.site-sotobori-paving',
    'ri.ontology.yataverse.sub-earth.sign-sotobori-lane-closure',
  ]) {
    const tr = traverseTokyoStationOntology(graph, rootRid, 7);
    assert.ok(tr, 'Expected traversal for ' + rootRid);
    assert.deepEqual(tr.domainsReached, [...SUB_EARTH_GRAPH_DOMAINS], 'All 6 domains required from ' + rootRid);
    assert.ok(tr.observedCount > 0 && tr.hypothesisCount > 0);
    const lawIds = new Set(tr.governingStatutes.map((s) => s.rid));
    assert.ok(lawIds.has('ri.ontology.yataverse.sub-earth.statute-rta-art77'), 'Must reach Road Traffic Act Art. 77');
    assert.ok(lawIds.has('ri.ontology.yataverse.sub-earth.statute-road-act-art32'), 'Must reach Road Act Art. 32');
    assert.ok(lawIds.has('ri.ontology.yataverse.sub-earth.statute-bsa-art6'), 'Must reach Building Standards Act Art. 6');
  }
  assert.equal(traverseTokyoStationOntology(graph, 'ri.ontology.yataverse.sub-earth.nonexistent', 7), null);
});

test('Worker routes: tiles-manifest, object/:rid 7-hop traversal, catalog 24, wiki search & fail-closed errors', async () => {
  clearSubEarthGraphCache();
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const built = computeDeterministicTokyoStationTiles();
  const graphTile = built.find((t) => t.id === 'tokyo-l4-semantic-graph')!;
  const s = fakeStore();
  s.objects.set('ipld/' + graphTile.cid, Buffer.from(graphTile.gzipBytes));
  const env = {
    ...ENV,
    MAX_BLOCK_BYTES: '65536',
    ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid,
  };
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  // L-2 bbox manifest
  const l2Res = await handle(
    new Request('https://yataverse.com/ontology/v1/sub-earth/tiles-manifest?scale=L-2&bbox=139.756,35.674,139.776,35.689'),
    env,
    deps,
  );
  assert.equal(l2Res.status, 200);
  assert.equal(l2Res.headers.get('cache-control'), 'public, max-age=300');
  const l2Body = await l2Res.json() as { ok: boolean; tiles: Array<{ id: string }>; externalTileHostsAllowed: string[] };
  assert.equal(l2Body.ok, true);
  assert.deepEqual(l2Body.externalTileHostsAllowed, []);
  assert.deepEqual(l2Body.tiles.map((t) => t.id), ['tokyo-l2-plateau-buildings']);

  // L0 returns 0 tiles
  const l0Res = await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/tiles-manifest?scale=L0'), env, deps);
  assert.equal(l0Res.status, 200);
  const l0Body = await l0Res.json() as { tiles: unknown[] };
  assert.deepEqual(l0Body.tiles, []);

  // includeSemantic=1
  const semRes = await handle(
    new Request('https://yataverse.com/ontology/v1/sub-earth/tiles-manifest?scale=L-2&includeSemantic=1'),
    env,
    deps,
  );
  assert.equal(semRes.status, 200);
  const semBody = await semRes.json() as { tiles: Array<{ id: string }> };
  assert.deepEqual(semBody.tiles.map((t) => t.id), ['tokyo-l2-plateau-buildings', 'tokyo-l4-semantic-graph']);

  // Invalid params & methods
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/tiles-manifest?scale=bad'), env, deps)).status, 400);
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/tiles-manifest?bbox=140,35,139,36'), env, deps)).status, 400);
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/tiles-manifest', { method: 'POST' }), env, deps)).status, 405);

  // READ_DENY_CIDS 451
  assert.equal(
    (await handle(
      new Request('https://yataverse.com/ontology/v1/sub-earth/tiles-manifest'),
      { ...env, READ_DENY_CIDS: graphTile.cid },
      deps,
    )).status,
    451,
  );

  // 7-hop object traversal (path variant & query variant)
  const objRes = await handle(
    new Request('https://yataverse.com/ontology/v1/sub-earth/object/ri.ontology.yataverse.sub-earth.site-yaesu-2-mid'),
    env,
    deps,
  );
  assert.equal(objRes.status, 200);
  assert.equal(objRes.headers.get('cache-control'), 'public, max-age=300');
  const objBody = await objRes.json() as {
    ok: boolean;
    basisCid: string;
    domainsReached: string[];
    observedCount: number;
    hypothesisCount: number;
    governingStatutes: Array<{ rid: string }>;
  };
  assert.equal(objBody.ok, true);
  assert.equal(objBody.basisCid, graphTile.cid);
  assert.deepEqual(objBody.domainsReached, [...SUB_EARTH_GRAPH_DOMAINS]);
  assert.ok(objBody.observedCount > 0 && objBody.hypothesisCount > 0);
  assert.ok(objBody.governingStatutes.some((st) => st.rid.endsWith('statute-rta-art77')));

  const queryRes = await handle(
    new Request('https://yataverse.com/ontology/v1/sub-earth/object?rid=ri.ontology.yataverse.sub-earth.site-sotobori-paving&maxHops=7'),
    env,
    deps,
  );
  assert.equal(queryRes.status, 200);
  const badObj = await handle(
    new Request('https://yataverse.com/ontology/v1/sub-earth/object/ri.ontology.yataverse.sub-earth.does-not-exist'),
    env,
    deps,
  );
  assert.equal(badObj.status, 404);
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/object?rid=bad-rid'), env, deps)).status, 400);
  assert.equal((await handle(new Request('https://yataverse.com/ontology/v1/sub-earth/object?rid=ri.ontology.yataverse.sub-earth.site-yaesu-2-mid&maxHops=99'), env, deps)).status, 400);
  assert.equal(
    (await handle(
      new Request('https://yataverse.com/ontology/v1/sub-earth/object/ri.ontology.yataverse.sub-earth.site-yaesu-2-mid'),
      { ...env, READ_DENY_CIDS: graphTile.cid },
      deps,
    )).status,
    451,
  );

  // Catalog 27 + Wiki
  assert.equal(DOMAIN_CATALOG.length, 27);
  assert.equal(domainCatalogSummary().domainCount, 27);
  const entry = getDomainEntry('tokyo-station-twin');
  assert.ok(entry);
  assert.equal(entry.queryability, 'live-indexed');
  assert.equal(entry.shardCount, 4);
  assert.equal(entry.basisCid, graphTile.cid);

  const catBody = await (await handle(new Request('https://yataverse.com/ontology/v1/catalog'), env, deps)).json() as {
    summary: { domainCount: number };
    domains: Array<{ domainId: string }>;
  };
  assert.equal(catBody.summary.domainCount, 27);
  assert.ok(catBody.domains.some((d) => d.domainId === 'tokyo-station-twin'));

  const ws = searchWikiObjects({ query: 'tokyo-station' });
  assert.equal(ws.ok, true);
  if (ws.ok) assert.ok(ws.hits.some((h) => h.domainId === 'tokyo-station-twin'));

  const crane = resolveWikiObject('tokyo-station-twin', ':supply/HeavyEquipment', 'yaesu-tower-crane-01');
  assert.equal(crane.ok, true);
  if (crane.ok) {
    assert.equal(crane.card.status, 'hypothesis');
    assert.ok(crane.card.inboundLinks.some((l) => l.targetPk === 'yaesu-2-mid-redev'));
  }

  const site = resolveWikiObject('tokyo-station-twin', 'ConstructionSite', 'yaesu-2-mid-redev');
  assert.equal(site.ok, true);
  if (site.ok) {
    assert.ok(site.card.outboundLinks.some((l) => l.targetPk === 'road-traffic-act-art77'));
    assert.ok(site.card.outboundLinks.some((l) => l.targetPk === 'yaesu-tower-crane-01' && l.evidenceStatus === 'hypothesis'));
  }
});

test('source hygiene: pure Phase 4A modules have zero node:*, zero dangerouslySetInnerHTML, zero literal unicode escapes', () => {
  const files = [
    'ontology/app-architecture/sub-earth-phase4-tokyo-station-decision.mts',
    'ontology/sub-earth/tokyo-station-ontology.mts',
    'ontology/sub-earth/tokyo-station-manifest.mts',
    'ontology/catalog/domain-catalog.mts',
    'ontology/wiki/object-wiki.mts',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(content), rel + ' must not import node:*');
    assert.ok(!content.includes('dangerouslySetInnerHTML'), rel + ' must not use dangerouslySetInnerHTML');
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(content), rel + ' must not contain literal unicode escapes');
  }
});
