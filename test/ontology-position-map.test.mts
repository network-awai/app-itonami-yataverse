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
  measured.axes.push({ id: 'measured-throughput', label: 'Measured throughput', lowLabel: 'low', highLabel: 'high', scale: { min: 0, max: 100, unit: 'units/week' } });
  measured.axisSets.push({ id: 'measured', label: 'Measured view', xAxisId: 'measured-throughput', yAxisId: 'state-model' });
  measured.evidence.push({ id: 'measurement-fixture', kind: 'benchmark', ref: 'test-fixture:measurement', observedAt: '2026-12-20T09:30:00.000Z' });
  measured.subjects[0]!.positions.measured = {
    accepted: { kind: 'numeric', x: 70, y: 88, valueX: 70, valueY: 88, unit: 'units/week', evidenceRefs: ['measurement-fixture'] },
    proposed: { kind: 'projected', x: 80, y: 90, projection: { method: 'pca-2d', sourceDimensions: 12, lossDeclaration: 'two dimensions retained; variance outside the selected plane is not represented', deterministic: true }, evidenceRefs: ['measurement-fixture'] },
  };
  measured.subjects.slice(1).forEach((subject) => {
    subject.positions.measured = { accepted: { kind: 'qualitative', x: 50, y: 50, evidenceRefs: ['research-oac-6way'] } };
  });
  const validated = validatePositionMap(measured);
  assert.equal(validated.subjects[0]!.positions.measured!.accepted!.valueX, 70);
  assert.equal(validated.subjects[0]!.positions.measured!.proposed!.projection!.deterministic, true);
  assert.throws(() => validatePositionMap({ ...measured, subjects: measured.subjects.map((subject, index) => index === 0 ? { ...subject, positions: { ...subject.positions, measured: { accepted: { kind: 'projected', x: 10, y: 20, evidenceRefs: ['measurement-fixture'] } } } } : subject) }), /projection declaration/);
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
  badCoordinate.subjects[0]!.positions.main!.accepted!.x = 101;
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
  unknownCell.evaluationMatrices[0]!.cells.push({ subjectId: 'kotoba', criterionId: 'types', status: 'unknown', evidenceRefs: ['research-oac-6way'] });
  assert.throws(() => validatePositionMap(unknownCell), /unknownReason/);
});
