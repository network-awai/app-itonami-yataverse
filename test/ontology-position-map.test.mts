import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalDesignCriteria,
  canonicalPositionMap,
  positionMapDesignDecision,
  positionMapDelta,
  positionMapProjection,
  projectPositionMapForDeck,
  recomputePositionMapDesignDecision,
  validatePositionMap,
  POSITION_MAP_CRITERIA_POLICY_BLOB,
  POSITION_MAP_CRITERIA_POLICY_SHA256,
  POSITION_MAP_CRITERIA_SET_ID,
  POSITION_MAP_SCHEMA,
  POSITION_MAP_RID_RE,
  POSITION_MAP_RID_MAX_LENGTH,
  POSITION_MAP_RESOURCE_ID_KEY_DECISION_ID,
  isPositionMapRid,
  positionMapRidFor,
  positionMapResourceIdKeyDecision,
  recomputePositionMapResourceIdKeyDecision,
  POSITION_MAP_CATALOG,
  positionMapCatalogEntry,
  getPositionMapDetail,
} from '../ontology/position-map/position-map.mts';

test('position-map schema: canonical map validates and declares the v1 contract', () => {
  assert.equal(canonicalPositionMap.schema, POSITION_MAP_SCHEMA);
  assert.equal(canonicalPositionMap.version, 1);
  assert.equal(canonicalPositionMap.defaultAxisSetId, 'main');
  assert.equal(canonicalPositionMap.subjects.length, 6);
  assert.equal(canonicalPositionMap.axisSets.length, 2);
  assert.ok(canonicalPositionMap.evaluationMatrices.length >= 1);
  assert.equal(canonicalPositionMap.deltaVectors.length, 2);
  assert.equal(canonicalPositionMap.authority, 'assessment-only');
  assert.equal(canonicalPositionMap.grantsAuthority, false);
  assert.equal(validatePositionMap(canonicalPositionMap), canonicalPositionMap);
});

test('position-map schema: axis switching and accepted/proposed coordinates project cleanly for AWAI-4234', () => {
  const main = positionMapProjection(canonicalPositionMap, 'main');
  const relations = positionMapProjection(canonicalPositionMap, 'relations');
  assert.equal(main.xAxis.id, 'state-model');
  assert.equal(main.yAxis.id, 'three-layer-integration');
  assert.equal(relations.xAxis.id, 'relation-expressiveness');
  assert.equal(relations.yAxis.id, 'authority-boundary');
  assert.equal(main.points.length, 7);
  assert.equal(relations.points.length, 7);
  assert.equal(main.points.filter((point) => point.lifecycle === 'accepted').length, 6);
  assert.equal(main.points.filter((point) => point.lifecycle === 'proposed').length, 1);
  assert.equal(relations.points.filter((point) => point.lifecycle === 'accepted').length, 6);
  assert.equal(relations.points.filter((point) => point.lifecycle === 'proposed').length, 1);
  assert.equal(projectPositionMapForDeck(canonicalPositionMap, 'main', 'proposed')[0]!.subjectId, 'kotoba');
});

test('position-map schema: delta vectors recompute from accepted and proposed coordinates', () => {
  const vector = canonicalPositionMap.deltaVectors.find((entry) => entry.axisSetId === 'main')!;
  assert.deepEqual({ dx: vector.dx, dy: vector.dy, distance: vector.distance }, positionMapDelta({ x: 88, y: 46 }, { x: 88, y: 72 }));
  assert.equal(vector.dx, 0);
  assert.equal(vector.dy, 26);
  assert.equal(vector.distance, 26);
});

test('position-map schema: numeric and projected coordinates keep their measurement and loss declarations', () => {
  const measured = structuredClone(canonicalPositionMap);
  measured.axes.push({ rid: 'ri.ontology.yataverse.position-map-axis.measured-throughput', id: 'measured-throughput', label: 'Measured throughput', lowLabel: 'low', highLabel: 'high', scale: { min: 0, max: 100, unit: 'units/week' } });
  measured.axisSets.push({ rid: 'ri.ontology.yataverse.position-map-axis-set.measured', id: 'measured', label: 'Measured view', xAxisId: 'measured-throughput', xAxisRid: 'ri.ontology.yataverse.position-map-axis.measured-throughput', yAxisId: 'state-model', yAxisRid: 'ri.ontology.yataverse.position-map-axis.state-model' });
  measured.evidence.push({ rid: 'ri.ontology.yataverse.position-map-evidence.measurement-fixture', id: 'measurement-fixture', kind: 'benchmark', ref: 'test-fixture:measurement', observedAt: '2026-12-20T09:30:00.000Z' });
  measured.subjects[0]!.positions['ri.ontology.yataverse.position-map-axis-set.measured'] = {
    accepted: { kind: 'numeric', x: 70, y: 88, valueX: 70, valueY: 88, unit: 'units/week', evidenceRefs: ['measurement-fixture'] },
    proposed: { kind: 'projected', x: 80, y: 90, projection: { method: 'pca-2d', sourceDimensions: 12, lossDeclaration: 'two dimensions retained; variance outside the selected plane is not represented', deterministic: true }, evidenceRefs: ['measurement-fixture'] },
  };
  measured.subjects.slice(1).forEach((subject) => {
    subject.positions['ri.ontology.yataverse.position-map-axis-set.measured'] = { accepted: { kind: 'qualitative', x: 50, y: 50, evidenceRefs: ['research-oac-6way'] } };
  });
  const validated = validatePositionMap(measured);
  assert.equal(validated.subjects[0]!.positions['ri.ontology.yataverse.position-map-axis-set.measured']!.accepted!.valueX, 70);
  assert.equal(validated.subjects[0]!.positions['ri.ontology.yataverse.position-map-axis-set.measured']!.proposed!.projection!.deterministic, true);
  assert.throws(() => validatePositionMap({ ...measured, subjects: measured.subjects.map((subject, index) => index === 0 ? { ...subject, positions: { ...subject.positions, 'ri.ontology.yataverse.position-map-axis-set.measured': { accepted: { kind: 'projected', x: 10, y: 20, evidenceRefs: ['measurement-fixture'] } } } } : subject) }), /projection declaration/);
});

test('position-map schema: canonical DesignDecision uses design-default@2026-12-18.2 and recomputes', () => {
  assert.equal(positionMapDesignDecision.criteriaSetId, POSITION_MAP_CRITERIA_SET_ID);
  assert.equal(positionMapDesignDecision.criteriaSetVersion, '2026-12-18.2');
  assert.equal(positionMapDesignDecision.policyRef.blobSha, POSITION_MAP_CRITERIA_POLICY_BLOB);
  assert.equal(positionMapDesignDecision.policyRef.sha256, POSITION_MAP_CRITERIA_POLICY_SHA256);
  assert.deepEqual(positionMapDesignDecision.criteria, canonicalDesignCriteria());
  assert.deepEqual(positionMapDesignDecision.criteria.map((criterion) => [criterion.id, criterion.weight]), [
    ['verified-goal-throughput', 4],
    ['reversibility', 3],
    ['canonical-source-alignment', 3],
    ['impact-containment', 2],
    ['operational-simplicity', 1],
    ['cost-performance', 3],
  ]);
  const recomputed = recomputePositionMapDesignDecision(positionMapDesignDecision);
  assert.deepEqual(recomputed.totals, positionMapDesignDecision.totals);
  assert.deepEqual(recomputed.ranking, positionMapDesignDecision.ranking);
  assert.equal(positionMapDesignDecision.chosenOptionId, 'a-viewer-neutral-json');
  assert.deepEqual(positionMapDesignDecision.totals, [
    { optionId: 'a-viewer-neutral-json', total: 149 },
    { optionId: 'b-deck-gl-coupled-schema', total: 100 },
    { optionId: 'c-embed-current-svg', total: 87 },
  ]);
  assert.equal(positionMapDesignDecision.requiresOwner, false);
  assert.equal(positionMapDesignDecision.outcome, 'agent-executes');
  assert.equal(positionMapDesignDecision.gateClass, 'a');
  assert.equal(positionMapDesignDecision.gateRoute, 'inside-existing-authority');
  assert.match(positionMapDesignDecision.inputsDigest, /^[0-9a-f]{64}$/);
});

test('position-map schema: fail closed on unknown evidence, bad coordinates, or caller-supplied weights', () => {
  const unknownEvidence = structuredClone(canonicalPositionMap);
  unknownEvidence.evidence = unknownEvidence.evidence.filter((item) => item.id !== 'research-oac-6way');
  assert.throws(() => validatePositionMap(unknownEvidence), /unknown evidence|basisRefs|evidence/);

  const badCoordinate = structuredClone(canonicalPositionMap);
  badCoordinate.subjects[0]!.positions['ri.ontology.yataverse.position-map-axis-set.main']!.accepted!.x = 101;
  assert.throws(() => validatePositionMap(badCoordinate), /between 0 and 100/);

  const selfWeighted = structuredClone(canonicalPositionMap);
  selfWeighted.designDecision.criteria[0]!.weight = 99;
  assert.throws(() => validatePositionMap(selfWeighted), /canonical design-default|recompute/);

  const wrongDecision = structuredClone(canonicalPositionMap);
  wrongDecision.designDecision.chosenOptionId = 'c-embed-current-svg';
  assert.throws(() => validatePositionMap(wrongDecision), /unique highest total/);

  const badDigest = structuredClone(canonicalPositionMap);
  badDigest.designDecision.inputsDigest = '0'.repeat(64);
  assert.throws(() => validatePositionMap(badDigest), /inputsDigest/);

  const wrongPolicy = structuredClone(canonicalPositionMap);
  (wrongPolicy.designDecision.policyRef as { sha256: string }).sha256 = '0'.repeat(64);
  assert.throws(() => validatePositionMap(wrongPolicy), /policyRef/);

  const missingCriterion = structuredClone(canonicalPositionMap);
  missingCriterion.designDecision.scores = missingCriterion.designDecision.scores.filter((score) => !(score.optionId === 'a-viewer-neutral-json' && score.criterionId === 'cost-performance'));
  assert.throws(() => validatePositionMap(missingCriterion), /missing criterion/);

  const unknownCell = structuredClone(canonicalPositionMap);
  unknownCell.evaluationMatrices[0]!.cells.push({ subjectRid: 'ri.ontology.yataverse.position-map-subject.kotoba', subjectId: 'kotoba', criterionId: 'types', status: 'unknown', evidenceRefs: ['research-oac-6way'] });
  assert.throws(() => validatePositionMap(unknownCell), /unknownReason/);
});

test('position-map RID: canonical entities carry ri.ontology.yataverse RIDs with slug compat aliases', () => {
  const map = canonicalPositionMap;
  assert.equal(map.rid, 'ri.ontology.yataverse.position-map.oac-six-ways');
  assert.equal(map.mapId, 'oac-six-ways');
  assert.equal(map.defaultAxisSetId, 'main');
  assert.equal(map.defaultAxisSetRid, 'ri.ontology.yataverse.position-map-axis-set.main');
  for (const axis of map.axes) assert.equal(axis.rid, positionMapRidFor('position-map-axis', axis.id));
  for (const axisSet of map.axisSets) {
    assert.equal(axisSet.rid, positionMapRidFor('position-map-axis-set', axisSet.id));
    assert.ok(isPositionMapRid(axisSet.xAxisRid));
    assert.ok(isPositionMapRid(axisSet.yAxisRid));
  }
  for (const subject of map.subjects) {
    assert.equal(subject.rid, positionMapRidFor('position-map-subject', subject.id));
    assert.ok(subject.positions[map.defaultAxisSetRid!] !== undefined, `${subject.id} positions keyed by axis-set RID`);
  }
  for (const evidence of map.evidence) assert.equal(evidence.rid, positionMapRidFor('position-map-evidence', evidence.id));
  for (const matrix of map.evaluationMatrices) {
    assert.equal(matrix.rid, positionMapRidFor('position-map-evaluation-matrix', matrix.id));
    for (const cell of matrix.cells) assert.ok(isPositionMapRid(cell.subjectRid), 'cell subjectRid');
  }
  for (const vector of map.deltaVectors) {
    assert.ok(isPositionMapRid(vector.subjectRid));
    assert.ok(isPositionMapRid(vector.axisSetRid));
    assert.equal(typeof vector.subjectId, 'string');
    assert.equal(typeof vector.axisSetId, 'string');
  }
});

test('position-map RID: validation rejects invalid RIDs, over-length RIDs, and CIDs in RID slots (fail closed)', () => {
  assert.ok(POSITION_MAP_RID_RE.test('ri.ontology.yataverse.position-map.oac-six-ways'));
  assert.ok(!isPositionMapRid('bafyreiaeuorhqpwue6kob7vofskgcillcu5zjmhu4fhxgqwz6jwuvgmjsu'), 'CID must never validate as a RID');
  assert.ok(!isPositionMapRid('ri.ontology.yataverse.position-map.' + 'x'.repeat(200)), 'over-length RID rejected');
  assert.equal(POSITION_MAP_RID_MAX_LENGTH, 128);
  const cidAsRid = structuredClone(canonicalPositionMap);
  cidAsRid.rid = 'bafyreiaeuorhqpwue6kob7vofskgcillcu5zjmhu4fhxgqwz6jwuvgmjsu';
  assert.throws(() => validatePositionMap(cidAsRid), /RID/);
  const tooLong = structuredClone(canonicalPositionMap);
  tooLong.rid = 'ri.ontology.yataverse.position-map.' + 'x'.repeat(200);
  assert.throws(() => validatePositionMap(tooLong), /128|RID/);
  const badSubject = structuredClone(canonicalPositionMap);
  badSubject.subjects[0]!.rid = 'not-a-rid';
  assert.throws(() => validatePositionMap(badSubject), /RID/);
  const mismatched = structuredClone(canonicalPositionMap);
  mismatched.subjects[0]!.rid = 'ri.ontology.yataverse.position-map-subject.other';
  assert.throws(() => validatePositionMap(mismatched), /position-map-subject/);
});

test('position-map RID: 5-identity separation keeps basisRefs disjoint from rid', () => {
  const map = canonicalPositionMap;
  for (const basis of map.basisRefs) {
    assert.ok(!isPositionMapRid(basis), 'basisRefs must not be RIDs');
    assert.notEqual(basis, map.rid);
  }
  assert.ok(map.designDecisions?.length === 1);
  const conflated = structuredClone(canonicalPositionMap);
  conflated.basisRefs = [conflated.rid];
  assert.throws(() => validatePositionMap(conflated), /basisRefs/);
  const detail = getPositionMapDetail(map.rid, { basis: map.rid });
  assert.equal(detail.status, 400);
});

test('position-map RID: slug-keyed positions remain valid as compat aliases', () => {
  const slugKeyed = structuredClone(canonicalPositionMap);
  for (const subject of slugKeyed.subjects) {
    const byRid = subject.positions['ri.ontology.yataverse.position-map-axis-set.main'];
    const byRid2 = subject.positions['ri.ontology.yataverse.position-map-axis-set.relations'];
    delete subject.positions['ri.ontology.yataverse.position-map-axis-set.main'];
    delete subject.positions['ri.ontology.yataverse.position-map-axis-set.relations'];
    subject.positions.main = byRid!;
    subject.positions.relations = byRid2!;
  }
  assert.equal(validatePositionMap(slugKeyed).subjects.length, 6);
  const points = projectPositionMapForDeck(slugKeyed, 'main');
  assert.equal(points.length, 7);
  assert.equal(points[0]!.subjectRid, 'ri.ontology.yataverse.position-map-subject.kotoba');
  assert.equal(points[0]!.axisSetRid, 'ri.ontology.yataverse.position-map-axis-set.main');
});

test('position-map RID DesignDecision: yataverse.position-map.resource-id-key recomputes to 146/106/104', () => {
  const decision = positionMapResourceIdKeyDecision;
  assert.equal(decision.decisionId, POSITION_MAP_RESOURCE_ID_KEY_DECISION_ID);
  assert.equal(decision.decisionId, 'yataverse.position-map.resource-id-key');
  assert.equal(decision.criteriaSetId, POSITION_MAP_CRITERIA_SET_ID);
  assert.deepEqual(decision.criteria, canonicalDesignCriteria());
  const recomputed = recomputePositionMapResourceIdKeyDecision(decision);
  assert.deepEqual(recomputed.totals, decision.totals);
  assert.deepEqual(decision.totals, [
    { optionId: 'opt:rid-primary-key-compat-alias', total: 146 },
    { optionId: 'opt:cid-only-key', total: 106 },
    { optionId: 'opt:bare-slug-id-keep', total: 104 },
  ]);
  assert.equal(decision.chosenOptionId, 'opt:rid-primary-key-compat-alias');
  assert.equal(decision.requiresOwner, false);
  assert.equal(decision.outcome, 'agent-executes');
  assert.match(decision.inputsDigest, /^[0-9a-f]{64}$/);
  assert.equal(recomputed.winner, 'opt:rid-primary-key-compat-alias');
  const tampered = structuredClone(decision);
  tampered.totals = tampered.totals.map((t) => ({ ...t, total: t.total + 1 }));
  const recomputedTampered = recomputePositionMapResourceIdKeyDecision(tampered);
  assert.notDeepEqual(recomputedTampered.totals, tampered.totals, 'recompute must expose tampered totals');
});

test('position-map projection: points emit rid, subjectRid, axisSetRid, targetOntologyRid', () => {
  const main = positionMapProjection(canonicalPositionMap, 'ri.ontology.yataverse.position-map-axis-set.main');
  const bySlug = positionMapProjection(canonicalPositionMap, 'main');
  assert.equal(main.axisSet.rid, 'ri.ontology.yataverse.position-map-axis-set.main');
  assert.deepEqual(main.points, bySlug.points);
  assert.equal(main.points[0]!.rid, 'ri.ontology.yataverse.position-map-subject.kotoba');
  assert.equal(main.points[0]!.subjectRid, 'ri.ontology.yataverse.position-map-subject.kotoba');
  assert.equal(main.points[0]!.axisSetRid, 'ri.ontology.yataverse.position-map-axis-set.main');
  assert.equal(main.points[0]!.subjectId, 'kotoba');
  const withTarget = structuredClone(canonicalPositionMap);
  withTarget.subjects[0]!.targetOntologyRid = 'ri.ontology.main.ontology.fixture';
  const targeted = projectPositionMapForDeck(validatePositionMap(withTarget), 'main');
  assert.equal(targeted.find((p) => p.subjectId === 'kotoba')!.targetOntologyRid, 'ri.ontology.main.ontology.fixture');
});

test('position-map catalog/detail helpers: RID lookup, slug alias, 400/404 fail closed', () => {
  assert.equal(POSITION_MAP_CATALOG.length, 1);
  const entry = positionMapCatalogEntry(POSITION_MAP_CATALOG[0]!);
  assert.equal(entry.rid, 'ri.ontology.yataverse.position-map.oac-six-ways');
  assert.equal(entry.mapId, 'oac-six-ways');
  assert.equal(entry.defaultAxisSetRid, 'ri.ontology.yataverse.position-map-axis-set.main');
  assert.equal(entry.subjectCount, 6);
  assert.equal(entry.axisSetCount, 2);
  assert.equal(entry.designDecisions.length, 2);
  assert.ok(entry.designDecisions.some((d) => d.decisionId === 'yataverse.position-map.resource-id-key'));
  const ok = getPositionMapDetail(entry.rid);
  assert.equal(ok.status, 200);
  if (ok.status === 200) {
    assert.equal(ok.body.rid, entry.rid);
    assert.ok(Array.isArray(ok.body.designDecisions));
    assert.ok(Array.isArray((ok.body as { deltaVectors?: unknown[] }).deltaVectors));
  }
  assert.equal(getPositionMapDetail('oac-six-ways').status, 200, 'compat slug alias');
  assert.equal(getPositionMapDetail('not-a-valid-rid').status, 400);
  assert.equal(getPositionMapDetail('bafyreiaeuorhqpwue6kob7vofskgcillcu5zjmhu4fhxgqwz6jwuvgmjsu').status, 400);
  assert.equal(getPositionMapDetail('ri.ontology.yataverse.position-map.does-not-exist').status, 404);
  assert.equal(getPositionMapDetail(entry.rid, { axisSetRid: 'ri.ontology.yataverse.position-map-axis-set.nope' }).status, 400);
  assert.equal(getPositionMapDetail(entry.rid, { basis: 'research-oac-6way' }).status, 200);
  assert.equal(getPositionMapDetail(entry.rid, { basis: 'unknown-basis' }).status, 400);
});

test('position-map viewer surfaces: Worker API + HTML shell + SVG fallback + navigation links (AWAI-4234)', async () => {
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const { createDefaultOntologySnapshot } = await import('../src/ontology-viz.mts');
  const { renderPositionMapSvgFallback: workerFallback } = await import('../web/generated/position-map-assets.generated.mts');
  const { renderPositionMapSvgFallbackForMap } = await import('../web/src/position-map/svg-fallback.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const rid = 'ri.ontology.yataverse.position-map.oac-six-ways';

  const catalogRes = await handle(new Request('https://yataverse.com/ontology/v1/position-maps'), env, deps);
  assert.equal(catalogRes.status, 200);
  const catalog = await catalogRes.json();
  assert.equal(catalog.ok, true);
  assert.equal(catalog.maps.length, 1);
  assert.equal(catalog.maps[0].rid, rid);
  assert.equal(catalog.maps[0].defaultAxisSetRid, 'ri.ontology.yataverse.position-map-axis-set.main');
  assert.equal(catalog.maps[0].subjectCount, 6);

  const detailRes = await handle(new Request(`https://yataverse.com/ontology/v1/position-maps/${encodeURIComponent(rid)}`), env, deps);
  assert.equal(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.equal(detail.rid, rid);
  assert.ok(Array.isArray(detail.projection.points));
  assert.equal(detail.projection.points[0].subjectRid, 'ri.ontology.yataverse.position-map-subject.kotoba');
  assert.equal(detail.projection.points[0].axisSetRid, 'ri.ontology.yataverse.position-map-axis-set.main');
  assert.ok(Array.isArray(detail.designDecisions));
  assert.ok(detail.designDecisions.some((d: { decisionId: string }) => d.decisionId === 'yataverse.position-map.resource-id-key'));
  assert.equal(detail.grantsAuthority, false);

  const queryRes = await handle(new Request(`https://yataverse.com/ontology/v1/position-map?rid=${encodeURIComponent(rid)}&axisSetRid=${encodeURIComponent('ri.ontology.yataverse.position-map-axis-set.relations')}`), env, deps);
  assert.equal(queryRes.status, 200);
  assert.equal((await queryRes.json()).projection.axisSet.rid, 'ri.ontology.yataverse.position-map-axis-set.relations');

  const slugQuery = await handle(new Request('https://yataverse.com/ontology/v1/position-map?mapId=oac-six-ways'), env, deps);
  assert.equal(slugQuery.status, 200);

  const badRid = await handle(new Request('https://yataverse.com/ontology/v1/position-maps/not-a-valid-rid'), env, deps);
  assert.equal(badRid.status, 400);
  const cidAsRid = await handle(new Request('https://yataverse.com/ontology/v1/position-maps/bafyreiaeuorhqpwue6kob7vofskgcillcu5zjmhu4fhxgqwz6jwuvgmjsu'), env, deps);
  assert.equal(cidAsRid.status, 400);
  const missing = await handle(new Request('https://yataverse.com/ontology/v1/position-maps/ri.ontology.yataverse.position-map.does-not-exist'), env, deps);
  assert.equal(missing.status, 404);
  const badBasis = await handle(new Request(`https://yataverse.com/ontology/v1/position-map?rid=${encodeURIComponent(rid)}&basis=${encodeURIComponent(rid)}`), env, deps);
  assert.equal(badBasis.status, 400);

  const viewerRes = await handle(new Request('https://yataverse.com/ontology/position-map'), env, deps);
  assert.equal(viewerRes.status, 200);
  const viewerHtml = await viewerRes.text();
  assert.match(viewerHtml, /yataverse-position-map-root/);
  assert.match(viewerHtml, /\/ontology\/position-map\/app\.js/);
  assert.ok(viewerRes.headers.get('content-security-policy'));

  const viewerRidRes = await handle(new Request(`https://yataverse.com/ontology/position-map/${encodeURIComponent(rid)}`), env, deps);
  assert.equal(viewerRidRes.status, 200);
  const jsRes = await handle(new Request('https://yataverse.com/ontology/position-map/app.js'), env, deps);
  assert.equal(jsRes.status, 200);
  assert.match(jsRes.headers.get('content-type'), /javascript/);
  const jsBody = await jsRes.text();
  assert.ok(jsBody.length > 1000);
  assert.match(jsBody, /position-map/);

  const svgRes = await handle(new Request(`https://yataverse.com/ontology/position-map/${encodeURIComponent(rid)}?format=svg`), env, deps);
  assert.equal(svgRes.status, 200);
  assert.match(svgRes.headers.get('content-type'), /image\/svg\+xml/);
  const svgBody = await svgRes.text();
  assert.match(svgBody, /^<svg /);
  assert.match(svgBody, /data-rid="ri\.ontology\.yataverse\.position-map-subject\.kotoba"/);

  const badViewerRid = await handle(new Request('https://yataverse.com/ontology/position-map/bafyreiaeuorhqpwue6kob7vofskgcillcu5zjmhu4fhxgqwz6jwuvgmjsu'), env, deps);
  assert.equal(badViewerRid.status, 400);

  // Navigation: viewer home, ontology home, and workbench link to the position map.
  const homeRes = await handle(new Request('https://yataverse.com/ontology'), env, deps);
  assert.equal(homeRes.status, 200);
  assert.match(await homeRes.text(), /\/ontology\/position-map/);
  const workbenchRes = await handle(new Request('https://yataverse.com/ontology/workbench'), env, deps);
  assert.equal(workbenchRes.status, 200);
  // Workbench is a React bundle; assert the bundle references the position-map route.
  const workbenchJs = await handle(new Request('https://yataverse.com/ontology/workbench/app.js'), env, deps);
  assert.equal(workbenchJs.status, 200);
  assert.match(await workbenchJs.text(), /position-map|Positioning map/);

  // Pure fallbacks agree on geometry and never need WebGL/DOM.
  const pureSvg = renderPositionMapSvgFallbackForMap(canonicalPositionMap, 'main');
  assert.match(pureSvg, /data-rid="ri\.ontology\.yataverse\.position-map-subject\.kotoba"/);
  const workerSvg = workerFallback(detail as Record<string, unknown>);
  assert.match(workerSvg, /^<svg /);
  assert.match(workerSvg, /data-rid=/);
});
