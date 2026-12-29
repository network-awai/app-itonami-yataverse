import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeOntologySqlFunction, executeSql, SqlError } from '../src/ontology-sql.mts';
import { cidFor, CODEC_DAG_CBOR } from '../src/cid.mts';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import {
  KESHIKI_ALLOWED_SCALE_LEVEL,
  KESHIKI_DDL_SHA256,
  KESHIKI_DDL_STATEMENTS,
  KESHIKI_TABLE_NAMES,
  KESHIKI_TABLE_SCHEMAS,
  buildKeshikiOntologySnapshot,
  canonicalJsonStringify,
  keshikiAllowedSources,
  keshikiConnectorId,
  keshikiDatasetSqlTables,
  sha256Prefixed,
  validateChangeDetectionDelta,
  validateDetectedObjectHypothesis,
  validateImagerySceneObservation,
  validateImageryToEntityLink,
  validateKeshikiBundle,
  validateKeshikiSourceAuditEntry,
  validatePublicHttpsUrl,
  validateSurfaceReconstructionArtifact,
  type ChangeDetectionDelta,
  type DetectedObjectHypothesis,
  type ImagerySceneObservation,
  type ImageryToEntityLink,
  type KeshikiBundle,
  type KeshikiSourceAuditEntry,
  type SurfaceReconstructionArtifact,
} from '../src/ontology/keshiki-schema.mts';
import {
  KESHIKI_SYNTHETIC_FIXTURE,
  buildKeshikiFixtureBundle,
} from '../src/keshiki/fixture.mts';
import {
  KESHIKI_QUERY_IDS,
  KESHIKI_SQL_QUERIES,
  buildKeshikiSqlSnapshot,
  computeKeshikiQueriesOutputSha256,
  evaluateKeshikiSqlQueries,
} from '../src/keshiki/sql.mts';
import {
  DEFAULT_RECEIPT_PATH,
  KESHIKI_OPTION_A,
  KESHIKI_OPTION_B,
  KESHIKI_OPTION_C,
  buildKeshikiDesignDecision,
  buildKeshikiReceipt,
  recomputeKeshikiDesignDecision,
} from '../scripts/keshiki-sql-check.mts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeAudit(overrides: Record<string, unknown> = {}): KeshikiSourceAuditEntry {
  return {
    auditId: 'aud-unit-1',
    sourceId: 'sentinel-2-unit',
    modality: 'satellite-optical',
    httpsUrl: 'https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a',
    licenseTag: 'CC-BY-4.0',
    commercialOk: true,
    apiKeyRequired: false,
    status: 'admitted',
    checkedAt: '2026-12-29T00:00:00.000Z',
    fullTextBytesHeld: 0,
    source: keshikiConnectorId('KeshikiSourceAuditEntry'),
    ...overrides,
  } as KeshikiSourceAuditEntry;
}

function makeScene(overrides: Record<string, unknown> = {}): ImagerySceneObservation {
  return {
    sceneId: 'scn-unit-1',
    modality: 'satellite-optical',
    sourceId: 'sentinel-2-unit',
    sourceLicense: 'synthetic-contract-check-cc0',
    commercialOk: true,
    licenseVerified: true,
    scaleLevel: KESHIKI_ALLOWED_SCALE_LEVEL,
    lat: 35.58,
    lon: 139.77,
    bboxJson: '[139.7,35.52,139.84,35.64]',
    capturedAt: '2026-11-15T01:30:00.000Z',
    recordedAt: '2026-12-29T00:00:00.000Z',
    cloudCoverPct: 5.5,
    gsdMeters: 10,
    piiGateStatus: 'not-applicable-orbital',
    b2PackCid: null,
    sha256Digest: sha256Prefixed('scn-unit-1'),
    dataOrigin: 'synthetic-contract-check',
    source: keshikiConnectorId('ImagerySceneObservation'),
    ...overrides,
  } as ImagerySceneObservation;
}

function makeObject(overrides: Record<string, unknown> = {}): DetectedObjectHypothesis {
  return {
    objectId: 'obj-unit-1',
    sceneId: 'scn-unit-1',
    objectClass: 'vessel',
    scaleLevel: KESHIKI_ALLOWED_SCALE_LEVEL,
    lat: 35.58,
    lon: 139.77,
    bboxJson: '[139.76,35.57,139.78,35.59]',
    confidence: 0.85,
    detectorId: 'det-unit-v1',
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    verdictProhibited: true,
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    executionEnabled: false,
    piiExcluded: true,
    fullTextBytesHeld: 0,
    falsifiersJson: JSON.stringify(['Reject if optical hull check shows open water.']),
    inputsDigest: sha256Prefixed('obj-unit-1'),
    source: keshikiConnectorId('DetectedObjectHypothesis'),
    ...overrides,
  } as DetectedObjectHypothesis;
}

function makeDelta(overrides: Record<string, unknown> = {}): ChangeDetectionDelta {
  return {
    deltaId: 'chg-unit-1',
    beforeSceneId: 'scn-unit-1',
    afterSceneId: 'scn-unit-2',
    changeKind: 'vessel-arrival',
    validFrom: '2026-11-15T01:30:00.000Z',
    validTo: '2026-12-15T01:30:00.000Z',
    magnitudeScore: 0.72,
    spectralDeltaNdvi: -0.05,
    spectralDeltaNdbi: 0.11,
    spectralDeltaNdwi: -0.02,
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    verdictProhibited: true,
    falsifiersJson: JSON.stringify(['Reject if repeat scene shows stationary breakwater.']),
    source: keshikiConnectorId('ChangeDetectionDelta'),
    ...overrides,
  } as ChangeDetectionDelta;
}

function makeReconstruction(overrides: Record<string, unknown> = {}): SurfaceReconstructionArtifact {
  return {
    artifactId: 'rec-unit-1',
    sceneGroupId: 'grp-unit-1',
    method: 'gsplat-3dgs',
    splatCount: 120000,
    format: 'metadata-only',
    executionPlane: 'gad-vulkan',
    b2ManifestCid: null,
    archiveSha256: sha256Prefixed('rec-unit-1'),
    piiGateStatus: 'redacted-verified',
    legacyOriginRef: 'ADR-2605092800',
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    verdictProhibited: true,
    falsifiersJson: JSON.stringify(['Reject if reprojection error exceeds 2.5 px.']),
    source: keshikiConnectorId('SurfaceReconstructionArtifact'),
    ...overrides,
  } as SurfaceReconstructionArtifact;
}

function makeLink(overrides: Record<string, unknown> = {}): ImageryToEntityLink {
  return {
    linkId: 'lnk-unit-1',
    objectId: 'obj-unit-1',
    targetDomain: 'chikyu-kukan',
    targetEntityId: 'nga-world-port-index:JP-TYO-UNIT',
    relationKind: 'port-berth-match',
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    verdictProhibited: true,
    falsifiersJson: JSON.stringify(['Reject if berth offset exceeds 50m.']),
    promptSha256: sha256Prefixed('prompt-unit-1'),
    evidenceDigest: sha256Prefixed('evidence-unit-1'),
    source: keshikiConnectorId('ImageryToEntityLink'),
    ...overrides,
  } as ImageryToEntityLink;
}

test('keshiki-schema: validates all 6 ObjectTypes, DDL SHA-256 determinism, and DAG-CBOR snapshot', () => {
  const bundle: KeshikiBundle = {
    sourceAudits: [makeAudit()],
    scenes: [
      makeScene(),
      makeScene({ sceneId: 'scn-unit-2', capturedAt: '2026-12-15T01:30:00.000Z' }),
    ],
    detectedObjects: [makeObject()],
    changeDeltas: [makeDelta()],
    reconstructions: [makeReconstruction()],
    entityLinks: [makeLink()],
  };
  assert.equal(validateKeshikiBundle(bundle).ok, true);

  assert.match(KESHIKI_DDL_SHA256, /^sha256:[0-9a-f]{64}$/);
  const recomputedDdl = sha256Prefixed(
    KESHIKI_TABLE_NAMES.map((n) => KESHIKI_DDL_STATEMENTS[n]).join('\n\n'),
  );
  assert.equal(KESHIKI_DDL_SHA256, recomputedDdl);

  const sqlTables = keshikiDatasetSqlTables();
  assert.equal(sqlTables.size, KESHIKI_TABLE_NAMES.length);
  for (const name of KESHIKI_TABLE_NAMES) {
    assert.match(KESHIKI_DDL_STATEMENTS[name], new RegExp(`CREATE TABLE ${name}`));
    const tbl = sqlTables.get(name.toLowerCase());
    assert.ok(tbl, name);
    assert.deepEqual(
      [...tbl!.columnTypes!.keys()].sort(),
      KESHIKI_TABLE_SCHEMAS[name].map((c) => c.name).sort(),
    );
  }

  const snap = buildKeshikiOntologySnapshot(bundle, { id: 'keshiki-unit-snap' });
  assert.equal(snap.b2Compatible, true);
  assert.equal(snap.durableObjectsUsed, false);
  assert.equal(snap.r2Used, false);
  assert.equal(snap.verified.basisCid, snap.basisCid);
  assert.match(snap.carSha256, /^sha256:[0-9a-f]{64}$/);
});

test('keshiki-sql: executes all 5 saved queries (palantir dialect), preserves unmeasured nulls, and runs parameterized SQL functions', () => {
  assert.equal(KESHIKI_SYNTHETIC_FIXTURE.dataOrigin, 'synthetic-contract-check');
  assert.equal(KESHIKI_SYNTHETIC_FIXTURE.isFixture, true);
  assert.equal(KESHIKI_SYNTHETIC_FIXTURE.liveTelemetry, false);
  assert.equal(KESHIKI_SYNTHETIC_FIXTURE.scaleLevel, KESHIKI_ALLOWED_SCALE_LEVEL);

  const bundle = buildKeshikiFixtureBundle();
  const snap = buildKeshikiSqlSnapshot(bundle);
  const run1 = evaluateKeshikiSqlQueries(snap.verified, { allowedSources: snap.allowedSources });
  const run2 = evaluateKeshikiSqlQueries(snap.verified, { allowedSources: snap.allowedSources });
  assert.equal(run1.length, 5);
  assert.deepEqual(run1.map((q) => q.queryId), [...KESHIKI_QUERY_IDS]);
  assert.equal(computeKeshikiQueriesOutputSha256(run1), computeKeshikiQueriesOutputSha256(run2));
  assert.equal(canonicalJsonStringify(run1), canonicalJsonStringify(run2));

  const byId = new Map(run1.map((q) => [q.queryId, q]));
  for (const s of run1) {
    assert.equal(s.readOnly, true, s.queryId);
    assert.equal(s.basisCid, snap.basisCid, s.queryId);
    assert.match(s.outputSha256, /^sha256:[0-9a-f]{64}$/);
  }

  // 1. keshiki-source-audit-summary
  const auditSummary = byId.get('keshiki-source-audit-summary')!;
  assert.equal(auditSummary.rowCount, 6);
  assert.equal(auditSummary.rows.every((r) => r.maxFullTextBytesHeld === 0 && r.dataEqualsAuthority === false), true);
  const admittedTotal = auditSummary.rows
    .filter((r) => r.status === 'admitted')
    .reduce((acc, r) => acc + Number(r.sourceCount), 0);
  assert.equal(admittedTotal, 3);
  assert.equal(auditSummary.rows.some((r) => r.status === 'rejected-pii-gate'), true);
  assert.equal(auditSummary.rows.some((r) => r.status === 'blocked-api-key-required'), true);

  // 2. keshiki-scene-objects
  const sceneObjects = byId.get('keshiki-scene-objects')!;
  assert.equal(sceneObjects.rowCount, 7);
  assert.equal(sceneObjects.rows.every((r) => (
    r.scaleLevel === KESHIKI_ALLOWED_SCALE_LEVEL
    && r.epistemicStatus === 'hypothesis'
    && r.observedPromotion === 'forbidden'
    && r.verdictProhibited === true
    && r.proposalOnly === true
    && r.grantsAuthority === false
    && r.dataEqualsAuthority === false
    && r.executionEnabled === false
    && r.piiExcluded === true
    && r.fullTextBytesHeld === 0
    && r.falsifierCount >= 1
  )), true);
  assert.equal(sceneObjects.rows.some((r) => r.cloudCoverPct === null), true);
  assert.equal(sceneObjects.rows.some((r) => r.gsdMeters === null), true);
  assert.equal(sceneObjects.rows.some((r) => r.confidence === null), true);
  assert.equal(sceneObjects.rows.some((r) => r.piiGateStatus === 'redacted-verified'), true);

  // 3. keshiki-change-deltas
  const deltas = byId.get('keshiki-change-deltas')!;
  assert.equal(deltas.rowCount, 2);
  const vesselArrival = deltas.rows.find((r) => r.changeKind === 'vessel-arrival')!;
  assert.equal(vesselArrival.spectralDeltaNdvi, null);
  assert.equal(vesselArrival.spectralDeltaNdbi, null);
  assert.equal(vesselArrival.spectralDeltaNdwi, null);
  assert.equal(vesselArrival.dataEqualsAuthority, false);
  const solarExp = deltas.rows.find((r) => r.changeKind === 'solar-expansion')!;
  assert.equal(solarExp.spectralDeltaNdvi, -0.09);
  assert.equal(solarExp.spectralDeltaNdbi, 0.14);

  // 4. keshiki-chikyu-crosswalk
  const crosswalk = byId.get('keshiki-chikyu-crosswalk')!;
  assert.equal(crosswalk.rowCount, 5);
  assert.equal(crosswalk.rows.filter((r) => r.targetDomain === 'chikyu-kukan').length, 3);
  assert.equal(crosswalk.rows.some((r) => r.promptSha256 === null), true);
  assert.equal(crosswalk.rows.every((r) => (
    r.epistemicStatus === 'hypothesis'
    && r.observedPromotion === 'forbidden'
    && r.verdictProhibited === true
    && r.dataEqualsAuthority === false
  )), true);

  // 5. keshiki-l0-globe-overlay
  const overlay = byId.get('keshiki-l0-globe-overlay')!;
  assert.equal(overlay.rowCount, 7);
  assert.equal(overlay.rows.every((r) => (
    r.scaleLevel === KESHIKI_ALLOWED_SCALE_LEVEL
    && typeof r.lat === 'number'
    && typeof r.lon === 'number'
    && r.epistemicStatus === 'hypothesis'
    && r.observedPromotion === 'forbidden'
    && r.verdictProhibited === true
    && r.proposalOnly === true
    && r.grantsAuthority === false
    && r.dataEqualsAuthority === false
    && r.executionEnabled === false
    && r.piiExcluded === true
    && r.fullTextBytesHeld === 0
  )), true);
  const vessel1Overlay = overlay.rows.find((r) => r.objectId === 'obj-oi-vessel-01')!;
  assert.equal(vessel1Overlay.entityLinkCount, 1);
  assert.equal(vessel1Overlay.sceneDeltaCount, 1);
  const tankOverlay = overlay.rows.find((r) => r.objectId === 'obj-keihin-tank-01')!;
  assert.equal(tankOverlay.sceneDeltaCount, 2);

  // Parameterized Ontology SQL functions
  const vesselsOnly = executeOntologySqlFunction(snap.verified, 'listKeshikiL0OverlayByClass', { objectClass: 'vessel' });
  assert.equal(vesselsOnly.rowCount, 2);
  assert.equal(vesselsOnly.rows.every((r: Record<string, unknown>) => r.objectClass === 'vessel'), true);
  const auditFn = executeOntologySqlFunction(snap.verified, 'summarizeKeshikiSourceAudits', {});
  assert.equal(auditFn.rowCount, 6);
});

test('keshiki-sql: fail-closed visibility (allowedSources=[] and partial), basisCid pinning, and DDL/DML write rejection', () => {
  const bundle = buildKeshikiFixtureBundle();
  const snap = buildKeshikiSqlSnapshot(bundle);

  // allowedSources: [] MUST return 0 rows on every saved query
  const denied = evaluateKeshikiSqlQueries(snap.verified, { allowedSources: [] });
  assert.equal(denied.length, 5);
  for (const q of denied) {
    assert.equal(q.rowCount, 0, `expected 0 rows for ${q.queryId} when allowedSources=[]`);
  }

  // Partial allowedSources filters restricted ImageryToEntityLink rows while keeping permitted ones
  const restrictedBundle: KeshikiBundle = {
    sourceAudits: [makeAudit()],
    scenes: [makeScene()],
    detectedObjects: [makeObject()],
    changeDeltas: [],
    reconstructions: [],
    entityLinks: [
      makeLink({ linkId: 'lnk-public', source: 'keshiki.public' }),
      makeLink({ linkId: 'lnk-restricted', source: 'keshiki.restricted' }),
    ],
  };
  const restrictedSnap = buildKeshikiOntologySnapshot(restrictedBundle, { id: 'keshiki-partial-vis' });
  const publicOnly = executeSql(
    restrictedSnap.verified,
    KESHIKI_SQL_QUERIES['keshiki-chikyu-crosswalk'],
    {
      dialect: 'palantir',
      basisCid: restrictedSnap.basisCid,
      allowedSources: [
        keshikiConnectorId('DetectedObjectHypothesis'),
        keshikiConnectorId('ImageryToEntityLink', 'keshiki.public'),
      ],
    },
  );
  assert.equal(publicOnly.rowCount, 1);
  assert.equal(publicOnly.rows[0].linkId, 'lnk-public');

  // Wrong basisCid rejected
  const wrongCid = cidFor(encodeDagCbor({ wrong: true }), CODEC_DAG_CBOR);
  assert.throws(
    () => executeSql(snap.verified, 'SELECT * FROM DetectedObjectHypothesis', { basisCid: wrongCid }),
    /basis-cid-mismatch/,
  );

  // DDL/DML write statements rejected fail-closed
  for (const writeSql of [
    "DELETE FROM DetectedObjectHypothesis WHERE objectId = 'obj-oi-vessel-01'",
    "UPDATE DetectedObjectHypothesis SET epistemicStatus = 'observed'",
    "INSERT INTO ImageryToEntityLink VALUES ('x')",
    'CREATE TABLE evil (id STRING)',
    'DROP TABLE ImagerySceneObservation',
    'ALTER TABLE ImagerySceneObservation ADD COLUMN x STRING',
    'MERGE INTO DetectedObjectHypothesis USING ImageryToEntityLink ON 1=1',
  ]) {
    assert.throws(
      () => executeSql(snap.verified, writeSql, { allowedSources: keshikiAllowedSources() }),
      (err: unknown) => err instanceof SqlError && err.code === 'sql-write-refused',
      writeSql,
    );
  }
});

test('keshiki-schema negative controls: blocks observed promotion, empty falsifiers, unblurred street-view, raw face/plate PII, authority escalation, non-L0 mixing, r2Used, invalid planes, SSRF, bad nulls, and broken FKs', () => {
  // 1. Observed auto-promotion rejected across all 4 hypothesis types
  for (const badStatus of ['observed', 'confirmed', 'verified', 'fact']) {
    assert.equal(validateDetectedObjectHypothesis(makeObject({ epistemicStatus: badStatus })).ok, false, badStatus);
    assert.equal(validateChangeDetectionDelta(makeDelta({ epistemicStatus: badStatus })).ok, false, badStatus);
    assert.equal(validateSurfaceReconstructionArtifact(makeReconstruction({ epistemicStatus: badStatus })).ok, false, badStatus);
    assert.equal(validateImageryToEntityLink(makeLink({ epistemicStatus: badStatus })).ok, false, badStatus);
  }
  assert.equal(validateDetectedObjectHypothesis(makeObject({ observedPromotion: 'allowed' })).ok, false);
  assert.equal(validateChangeDetectionDelta(makeDelta({ observedPromotion: 'allowed' })).ok, false);
  assert.equal(validateSurfaceReconstructionArtifact(makeReconstruction({ observedPromotion: 'allowed' })).ok, false);
  assert.equal(validateImageryToEntityLink(makeLink({ observedPromotion: 'allowed' })).ok, false);

  // 2. Empty / whitespace / invalid falsifiersJson rejected across all 4 hypothesis types
  for (const badFalsifiers of ['', '   ', '[]', '[ ]', 'not-json', '[""]', '["  "]', '{"a":1}']) {
    assert.equal(validateDetectedObjectHypothesis(makeObject({ falsifiersJson: badFalsifiers })).ok, false, JSON.stringify(badFalsifiers));
    assert.equal(validateChangeDetectionDelta(makeDelta({ falsifiersJson: badFalsifiers })).ok, false, JSON.stringify(badFalsifiers));
    assert.equal(validateSurfaceReconstructionArtifact(makeReconstruction({ falsifiersJson: badFalsifiers })).ok, false, JSON.stringify(badFalsifiers));
    assert.equal(validateImageryToEntityLink(makeLink({ falsifiersJson: badFalsifiers })).ok, false, JSON.stringify(badFalsifiers));
  }

  // 3. Unblurred street-view / missing piiGateStatus / orbital tag on street-view rejected
  for (const badPiiStatus of ['unblurred-rejected', 'not-applicable-orbital', '', undefined, null]) {
    assert.equal(
      validateImagerySceneObservation(makeScene({ modality: 'streetview-panorama', piiGateStatus: badPiiStatus })).ok,
      false,
      String(badPiiStatus),
    );
    assert.equal(
      validateImagerySceneObservation(makeScene({ modality: 'streetview-perspective', piiGateStatus: badPiiStatus })).ok,
      false,
      String(badPiiStatus),
    );
  }
  assert.equal(validateImagerySceneObservation(makeScene({ modality: 'streetview-panorama', piiGateStatus: 'redacted-verified' })).ok, true);
  assert.equal(validateImagerySceneObservation(makeScene({ modality: 'streetview-perspective', piiGateStatus: 'metadata-only' })).ok, true);
  assert.equal(validateSurfaceReconstructionArtifact(makeReconstruction({ piiGateStatus: 'unblurred-rejected' })).ok, false);

  // 4. Raw face/plate, general PII, and verdict fields rejected (top-level and nested)
  for (const extra of [
    { rawFace: true },
    { licensePlate: 'ABC-1234' },
    { faceBbox: [1, 2, 3, 4] },
    { unblurredPlate: true },
    { nested: { rawFaceFlag: true } },
    { verdict: 'guilty' },
    { fraudScore: 0.8 },
    { email: 'person@example.invalid' },
  ]) {
    assert.equal(validateImagerySceneObservation(makeScene(extra)).ok, false, JSON.stringify(extra));
    assert.equal(validateDetectedObjectHypothesis(makeObject(extra)).ok, false, JSON.stringify(extra));
    assert.equal(validateChangeDetectionDelta(makeDelta(extra)).ok, false, JSON.stringify(extra));
    assert.equal(validateSurfaceReconstructionArtifact(makeReconstruction(extra)).ok, false, JSON.stringify(extra));
    assert.equal(validateImageryToEntityLink(makeLink(extra)).ok, false, JSON.stringify(extra));
    assert.equal(validateKeshikiSourceAuditEntry(makeAudit(extra)).ok, false, JSON.stringify(extra));
  }

  // 5. Authority escalation, r2Used, durableObjectsUsed, and fullTextBytesHeld rejected
  assert.equal(validateDetectedObjectHypothesis(makeObject({ dataEqualsAuthority: true })).ok, false);
  assert.equal(validateDetectedObjectHypothesis(makeObject({ proposalOnly: false })).ok, false);
  assert.equal(validateDetectedObjectHypothesis(makeObject({ grantsAuthority: true })).ok, false);
  assert.equal(validateDetectedObjectHypothesis(makeObject({ executionEnabled: true })).ok, false);
  assert.equal(validateDetectedObjectHypothesis(makeObject({ verdictProhibited: false })).ok, false);
  assert.equal(validateDetectedObjectHypothesis(makeObject({ piiExcluded: false })).ok, false);
  assert.equal(validateDetectedObjectHypothesis(makeObject({ fullTextBytesHeld: 1 })).ok, false);
  assert.equal(validateImagerySceneObservation(makeScene({ r2Used: true })).ok, false);
  assert.equal(validateImagerySceneObservation(makeScene({ durableObjectsUsed: true })).ok, false);
  assert.equal(validateKeshikiSourceAuditEntry(makeAudit({ fullTextBytesHeld: 64 })).ok, false);
  assert.equal(validateSurfaceReconstructionArtifact(makeReconstruction({ r2Used: true })).ok, false);

  // 6. Non-L0 scale mixing rejected
  for (const badScale of ['L1-earth-moon', 'L2-solar-system', 'L3-milky-way', 'L4-cosmos', '']) {
    assert.equal(validateImagerySceneObservation(makeScene({ scaleLevel: badScale })).ok, false, badScale);
    assert.equal(validateDetectedObjectHypothesis(makeObject({ scaleLevel: badScale })).ok, false, badScale);
  }

  // 7. Invalid execution plane and admitted source audit policy violations
  assert.equal(validateSurfaceReconstructionArtifact(makeReconstruction({ executionPlane: 'runpod-k8s' })).ok, false);
  assert.equal(validateKeshikiSourceAuditEntry(makeAudit({ status: 'admitted', commercialOk: false })).ok, false);
  assert.equal(validateKeshikiSourceAuditEntry(makeAudit({ status: 'admitted', apiKeyRequired: true })).ok, false);
  assert.equal(validateImagerySceneObservation(makeScene({ b2PackCid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', commercialOk: false })).ok, false);

  // 8. SSRF / non-HTTPS / *.gftd.* URLs rejected
  for (const badUrl of [
    'http://example.invalid/feed',
    'https://127.0.0.1/local',
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.1/internal',
    'https://[::1]/loopback',
    'https://localhost/local',
    'https://api.gftd.example/data',
    'https://user:pass@example.invalid/data',
  ]) {
    assert.ok(validatePublicHttpsUrl(badUrl) !== null, badUrl);
    assert.equal(validateKeshikiSourceAuditEntry(makeAudit({ httpsUrl: badUrl })).ok, false, badUrl);
  }

  // 9. Unmeasured nulls preserved; invalid numeric values rejected
  assert.equal(validateImagerySceneObservation(makeScene({ cloudCoverPct: null, gsdMeters: null })).ok, true);
  assert.equal(validateDetectedObjectHypothesis(makeObject({ confidence: null })).ok, true);
  assert.equal(validateChangeDetectionDelta(makeDelta({ spectralDeltaNdvi: null, spectralDeltaNdbi: null, spectralDeltaNdwi: null })).ok, true);
  for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, '0', undefined]) {
    assert.equal(validateImagerySceneObservation(makeScene({ cloudCoverPct: badNum })).ok, false, String(badNum));
    assert.equal(validateChangeDetectionDelta(makeDelta({ spectralDeltaNdvi: badNum })).ok, false, String(badNum));
  }

  // 10. Duplicate PKs, self-deltas, dangling FKs, reversed chronology, and PII-rejected scene sources rejected
  assert.equal(validateChangeDetectionDelta(makeDelta({ beforeSceneId: 'scn-unit-1', afterSceneId: 'scn-unit-1' })).ok, false);
  const dupBundle: KeshikiBundle = {
    sourceAudits: [makeAudit()],
    scenes: [makeScene(), makeScene()],
    detectedObjects: [],
    changeDeltas: [],
    reconstructions: [],
    entityLinks: [],
  };
  assert.equal(validateKeshikiBundle(dupBundle).ok, false);

  const reversedChronologyBundle: KeshikiBundle = {
    sourceAudits: [makeAudit()],
    scenes: [
      makeScene({ sceneId: 'scn-unit-1', capturedAt: '2026-12-20T00:00:00.000Z' }),
      makeScene({ sceneId: 'scn-unit-2', capturedAt: '2026-11-15T00:00:00.000Z' }),
    ],
    detectedObjects: [],
    changeDeltas: [makeDelta({ beforeSceneId: 'scn-unit-1', afterSceneId: 'scn-unit-2' })],
    reconstructions: [],
    entityLinks: [],
  };
  assert.equal(validateKeshikiBundle(reversedChronologyBundle).ok, false);

  const piiRejectedSourceBundle: KeshikiBundle = {
    sourceAudits: [makeAudit({ sourceId: 'bad-sv', status: 'rejected-pii-gate', commercialOk: false })],
    scenes: [makeScene({ sourceId: 'bad-sv' })],
    detectedObjects: [],
    changeDeltas: [],
    reconstructions: [],
    entityLinks: [],
  };
  assert.equal(validateKeshikiBundle(piiRejectedSourceBundle).ok, false);

  const danglingBundle: KeshikiBundle = {
    sourceAudits: [makeAudit()],
    scenes: [makeScene()],
    detectedObjects: [makeObject({ sceneId: 'missing-scene' })],
    changeDeltas: [],
    reconstructions: [],
    entityLinks: [makeLink({ objectId: 'missing-obj' })],
  };
  assert.equal(validateKeshikiBundle(danglingBundle).ok, false);
});

test('keshiki receipt & DesignDecision: exact byte parity and pinned 148 > 109 > 72 scoring', () => {
  const decision = buildKeshikiDesignDecision();
  assert.equal(decision.chosenOptionId, KESHIKI_OPTION_A);
  assert.equal(decision.requiresOwner, false);
  assert.equal(decision.outcome, 'agent-executes');
  const totalsByOption = new Map(decision.totals.map((t) => [t.optionId, t.total]));
  assert.equal(totalsByOption.get(KESHIKI_OPTION_A), 148);
  assert.equal(totalsByOption.get(KESHIKI_OPTION_B), 109);
  assert.equal(totalsByOption.get(KESHIKI_OPTION_C), 72);
  const recomputed = recomputeKeshikiDesignDecision(decision);
  assert.equal(recomputed.winner, KESHIKI_OPTION_A);
  assert.equal(recomputed.requiresOwner, false);
  assert.equal(recomputed.inputsDigest, decision.inputsDigest);

  const built = buildKeshikiReceipt();
  const committedText = readFileSync(DEFAULT_RECEIPT_PATH, 'utf8');
  assert.equal(committedText, `${JSON.stringify(built, null, 2)}\n`);
  assert.equal(built.schemaDdlSha256, KESHIKI_DDL_SHA256);
  assert.equal(built.checks.deterministicTwice, true);
  assert.equal(built.checks.emptyAllowedSourcesAllZero, true);
  assert.equal(built.checks.writeRefusedVerified, true);
  assert.ok(path.relative(REPO_ROOT, DEFAULT_RECEIPT_PATH).startsWith('docs/evidence/'));
});
