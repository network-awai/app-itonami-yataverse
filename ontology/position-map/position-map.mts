// Yataverse ontology conceptual positioning map (codex:AWAI-4544).
//
// Canonical .mts schema for a viewer-neutral positioning map. The map is evidence and
// presentation data, never authority: it grants no permission, changes no consent,
// lifts no hold, and does not execute an ontology action.

export const POSITION_MAP_SCHEMA = 'yataverse.ontology.position-map/v1' as const;
export const POSITION_MAP_VERSION = 1 as const;
export const POSITION_MAP_DECISION_ID = 'yataverse.position-map.schema' as const;
export const POSITION_MAP_SCOPE = 'codex:AWAI-4544' as const;
export const POSITION_MAP_CRITERIA_SET_ID = 'design-default@2026-12-18.2' as const;
export const POSITION_MAP_CRITERIA_POLICY = 'com-junkawasaki/west-manifest/docs/process-cycle/ontology/design-decision-policy.mts' as const;
export const POSITION_MAP_CRITERIA_POLICY_BLOB = 'c601d0f481657cb0a22f1ea9d09aaf7aac0a0346' as const;
export const POSITION_MAP_CRITERIA_POLICY_SHA256 = '0d00ed08d569be9bf879fbac414775a026a7881a03403312a1668d7d64a13612' as const;

export const POSITION_MAP_LIFECYCLES = Object.freeze(['accepted', 'proposed'] as const);
export const POSITION_MAP_COORDINATE_KINDS = Object.freeze(['qualitative', 'numeric', 'projected'] as const);
export const POSITION_MAP_MATRIX_STATUSES = Object.freeze(['native', 'partial', 'indirect', 'none', 'unknown'] as const);
export const POSITION_MAP_AXIS_SIDES = Object.freeze(['low', 'high'] as const);
export const POSITION_MAP_RESOURCE_ID_KEY_DECISION_ID = 'yataverse.position-map.resource-id-key' as const;
export const POSITION_MAP_RESOURCE_ID_KEY_SCOPE = 'codex:AWAI-4234' as const;
export const POSITION_MAP_RID_RE = /^ri\.[a-z][a-z0-9-]*\.[a-z0-9-]*\.[a-z][a-z0-9-]*\.[a-zA-Z0-9._-]+$/;
export const POSITION_MAP_RID_MAX_LENGTH = 128 as const;

export function isPositionMapRid(value: unknown): boolean {
  return typeof value === 'string' && value.length <= POSITION_MAP_RID_MAX_LENGTH && POSITION_MAP_RID_RE.test(value);
}

export function positionMapRidFor(type: string, slug: string): string {
  return `ri.ontology.yataverse.${type}.${slug}`;
}

export function isPositionMapCidLike(value: unknown): boolean {
  return typeof value === 'string' && /^(bafy|bafk|bafz|Qm)[a-zA-Z0-9]{7,}$/.test(value);
}

export const POSITION_MAP_VIEWER_ADAPTERS = Object.freeze(['react-deck-gl', 'static-svg', 'json'] as const);

export type PositionMapLifecycle = (typeof POSITION_MAP_LIFECYCLES)[number];
export type PositionMapCoordinateKind = (typeof POSITION_MAP_COORDINATE_KINDS)[number];
export type PositionMapMatrixStatus = (typeof POSITION_MAP_MATRIX_STATUSES)[number];
export type PositionMapAxisSide = (typeof POSITION_MAP_AXIS_SIDES)[number];

export type PositionMapEvidenceRef = {
  rid: string;
  id: string;
  kind: 'source' | 'receipt' | 'observation' | 'benchmark' | 'policy';
  ref: string;
  observedAt?: string;
  digest?: string;
  note?: string;
};

export type PositionMapAxis = {
  rid: string;
  id: string;
  label: string;
  lowLabel: string;
  highLabel: string;
  description?: string;
  scale?: { min: number; max: number; unit?: string; midpoint?: number };
};

export type PositionMapAxisSet = {
  rid: string;
  id: string;
  label: string;
  xAxisId: string;
  xAxisRid: string;
  yAxisId: string;
  yAxisRid: string;
  description?: string;
};

export type PositionMapCoordinate = {
  kind: PositionMapCoordinateKind;
  /** x/y are normalized display coordinates in 0..100 for the selected axis set. */
  x: number;
  y: number;
  /** A qualitative position carries an ordinal band in addition to its normalized coordinates. */
  band?: string;
  /** Numeric coordinates retain the measured value and unit before normalization. */
  valueX?: number;
  valueY?: number;
  unit?: string;
  /** Projected coordinates retain the projection method and loss declaration. */
  projection?: {
    method: string;
    sourceDimensions?: number;
    lossDeclaration: string;
    deterministic: boolean;
  };
  evidenceRefs: string[];
  uncertainty?: number;
};

export type PositionMapLifecyclePosition = Partial<Record<PositionMapLifecycle, PositionMapCoordinate>>;

export type PositionMapSubject = {
  rid: string;
  targetOntologyRid?: string;
  id: string;
  label: string;
  kind: string;
  summary?: string;
  evidenceRefs: string[];
  positions: Record<string, PositionMapLifecyclePosition>;
};

export type PositionMapDeltaVector = {
  subjectRid: string;
  axisSetRid: string;
  subjectId: string;
  axisSetId: string;
  from: 'accepted';
  to: 'proposed';
  dx: number;
  dy: number;
  distance: number;
  /** The accepted and proposed coordinates are copied so a vector is independently auditable. */
  accepted: { x: number; y: number };
  proposed: { x: number; y: number };
  evidenceRefs: string[];
};

export type PositionMapEvaluationCell = {
  subjectRid: string;
  subjectId: string;
  criterionId: string;
  status: PositionMapMatrixStatus;
  /** Required when status is unknown: the matrix must say why the value is not established. */
  unknownReason?: string;
  note?: string;
  evidenceRefs: string[];
};

export type PositionMapEvaluationMatrix = {
  rid: string;
  id: string;
  label: string;
  criteria: { id: string; label: string }[];
  cells: PositionMapEvaluationCell[];
};

export type PositionMapDesignDecisionCriterion = {
  id: string;
  weight: number;
  meaning: string;
  source: string;
};

export type PositionMapDesignDecisionScore = {
  optionId: string;
  criterionId: string;
  score: number;
  evidence: string[];
};

export type PositionMapDesignDecisionOption = {
  id: string;
  title: string;
  gate: { gateId: string } | { features: { physicalPresence: boolean; legalOrContract: boolean; realMoney: boolean; thirdPartyImpact: boolean } };
};

export type PositionMapDesignDecision = {
  decisionId: string;
  question: string;
  scope: string;
  criteriaSetId: typeof POSITION_MAP_CRITERIA_SET_ID;
  criteriaSetVersion: '2026-12-18.2';
  criteria: readonly PositionMapDesignDecisionCriterion[];
  options: PositionMapDesignDecisionOption[];
  scores: PositionMapDesignDecisionScore[];
  totals: { optionId: string; total: number }[];
  ranking: string[];
  chosenOptionId: string;
  /** Canonical policy values used for the winner; recomputed from the gate features. */
  gateClass: 'a' | 'b' | 'c' | null;
  gateRoute: 'inside-existing-authority' | 'owner-one-step';
  requiresOwner: boolean;
  outcome: 'agent-executes' | 'owner-decides' | 'hold' | 'fail-closed-block';
  hold: boolean;
  secretsLogged: false;
  mutatesPort8788: false;
  observedAt: string;
  inputsDigest: string;
  policyRef: {
    repository: 'com-junkawasaki/west-manifest';
    path: 'docs/process-cycle/ontology/design-decision-policy.mts';
    revision: 'origin/main';
    blobSha: typeof POSITION_MAP_CRITERIA_POLICY_BLOB;
    sha256: typeof POSITION_MAP_CRITERIA_POLICY_SHA256;
  };
};

export type PositionMapViewerAdapter = {
  id: (typeof POSITION_MAP_VIEWER_ADAPTERS)[number];
  /** Pure mapping boundary consumed by AWAI-4234; the WebGL layer stays outside this schema. */
  consumes: string;
  outputs: string[];
  notes: string[];
};

export type PositionMap = {
  schema: typeof POSITION_MAP_SCHEMA;
  version: typeof POSITION_MAP_VERSION;
  rid: string;
  mapId: string;
  title: string;
  description?: string;
  scope: string;
  basisRefs: string[];
  evidence: PositionMapEvidenceRef[];
  axes: PositionMapAxis[];
  axisSets: PositionMapAxisSet[];
  defaultAxisSetId: string;
  defaultAxisSetRid?: string;
  subjects: PositionMapSubject[];
  deltaVectors: PositionMapDeltaVector[];
  evaluationMatrices: PositionMapEvaluationMatrix[];
  designDecision: PositionMapDesignDecision;
  designDecisions?: PositionMapDesignDecision[];
  viewerAdapters: PositionMapViewerAdapter[];
  authority: 'assessment-only';
  proposalOnly: true;
  grantsAuthority: false;
};

const ID_RE = /^[a-z0-9][a-z0-9._:-]{0,79}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const RFC3339_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).filter((key) => object[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`).join(',')}}`;
}

// SHA-256 over the stable JSON input. Kept local so the canonical ontology module has
// no runtime dependency on node:crypto and can be imported by a browser viewer as well.
function sha256Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  const length = bytes.length;
  const paddedLength = ((length + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[length] = 0x80;
  const bitLength = length * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);
  const constants = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const hash = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const words = new Uint32Array(64);
  const rotateRight = (x: number, count: number) => (x >>> count) | (x << (32 - count));
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) words[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotateRight(words[i - 15], 7) ^ rotateRight(words[i - 15], 18) ^ (words[i - 15] >>> 3);
      const s1 = rotateRight(words[i - 2], 17) ^ rotateRight(words[i - 2], 19) ^ (words[i - 2] >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i += 1) {
      const sigma1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choice = (e & f) ^ (~e & g);
      const temp1 = (h + sigma1 + choice + constants[i] + words[i]) >>> 0;
      const sigma0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (sigma0 + majority) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    hash[0] = (hash[0] + a) >>> 0; hash[1] = (hash[1] + b) >>> 0; hash[2] = (hash[2] + c) >>> 0; hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0; hash[5] = (hash[5] + f) >>> 0; hash[6] = (hash[6] + g) >>> 0; hash[7] = (hash[7] + h) >>> 0;
  }
  return Array.from(hash, (word) => word.toString(16).padStart(8, '0')).join('');
}

function assertString(value: unknown, field: string, max = 240): asserts value is string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) throw new Error(`${field} must be a non-empty string of at most ${max} characters`);
}

function assertId(value: unknown, field: string): asserts value is string {
  assertString(value, field, 80);
  if (!ID_RE.test(value)) throw new Error(`${field} must match ${ID_RE}`);
}

function assertUnique(values: string[], field: string): void {
  if (new Set(values).size !== values.length) throw new Error(`${field} contains duplicate values`);
}

function assertFinite(value: unknown, field: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${field} must be a finite number`);
}

function assertNormalized(value: unknown, field: string): asserts value is number {
  assertFinite(value, field);
  if (value < 0 || value > 100) throw new Error(`${field} must be between 0 and 100`);
}

function assertTimestamp(value: unknown, field: string): asserts value is string {
  assertString(value, field, 64);
  if (!RFC3339_RE.test(value) || !Number.isFinite(Date.parse(value))) throw new Error(`${field} must be an ISO-8601 timestamp with timezone`);
}

function assertRid(value: unknown, field: string): asserts value is string {
  assertString(value, field, POSITION_MAP_RID_MAX_LENGTH);
  if (!isPositionMapRid(value)) throw new Error(`${field} must be a Palantir RID matching ${POSITION_MAP_RID_RE} (max ${POSITION_MAP_RID_MAX_LENGTH} chars); CID values are basisRefs, never RIDs`);
}

function assertEvidenceRefs(refs: unknown, field: string, evidenceIds: Set<string>): void {
  if (!Array.isArray(refs) || refs.length === 0) throw new Error(`${field} must reference at least one evidence item`);
  for (const ref of refs) {
    assertString(ref, `${field} entry`, 160);
    if (!evidenceIds.has(ref)) throw new Error(`${field} references unknown evidence '${ref}'`);
  }
}

export function positionMapDelta(accepted: { x: number; y: number }, proposed: { x: number; y: number }) {
  const dx = proposed.x - accepted.x;
  const dy = proposed.y - accepted.y;
  return { dx, dy, distance: Math.sqrt(dx * dx + dy * dy) };
}

function classifyPositionMapOption(option: PositionMapDesignDecisionOption): { gateClass: 'a' | 'b' | 'c'; gateRoute: 'inside-existing-authority' | 'owner-one-step'; requiresOwner: boolean } {
  if ('features' in option.gate) {
    const features = option.gate.features;
    if (typeof features.physicalPresence !== 'boolean' || typeof features.legalOrContract !== 'boolean' || typeof features.realMoney !== 'boolean' || typeof features.thirdPartyImpact !== 'boolean') {
      return { gateClass: 'a', gateRoute: 'owner-one-step', requiresOwner: true };
    }
    const gateClass = features.physicalPresence ? 'b' : features.legalOrContract || features.realMoney || features.thirdPartyImpact ? 'c' : 'a';
    return { gateClass, gateRoute: gateClass === 'a' ? 'inside-existing-authority' : 'owner-one-step', requiresOwner: gateClass !== 'a' };
  }
  return { gateClass: 'a', gateRoute: 'owner-one-step', requiresOwner: true };
}

/** Recompute totals from the canonical weights; never accept caller-supplied weights. */
export type PositionMapRecomputeExpectation = { decisionId: string; scope: string };
// The canonical schema decision keeps its exact historical validation. The RID-key decision
// is recomputed with the same criteria weights but its own decisionId and scope; totals,
// ranking, gate classification and inputsDigest share this code path.
function recomputeDesignDecision(decision: PositionMapDesignDecision, expected?: PositionMapRecomputeExpectation) {
  const weight = new Map(decision.criteria.map((criterion) => [criterion.id, criterion.weight]));
  const allowedCriteria = new Set(decision.criteria.map((criterion) => criterion.id));
  for (const score of decision.scores) {
    if (!allowedCriteria.has(score.criterionId)) throw new Error(`design decision score references unknown criterion '${score.criterionId}'`);
    if (!Number.isInteger(score.score) || score.score < 0 || score.score > 10) throw new Error('design decision scores must be integers in 0..10');
  }
  const totals = decision.options.map((option) => {
    const optionScores = decision.scores.filter((score) => score.optionId === option.id);
    const missing = decision.criteria.filter((criterion) => !optionScores.some((score) => score.criterionId === criterion.id));
    if (missing.length > 0) throw new Error(`design decision option '${option.id}' is missing criteria: ${missing.map((criterion) => criterion.id).join(', ')}`);
    const total = optionScores.reduce((sum, score) => sum + (weight.get(score.criterionId) ?? 0) * score.score, 0);
    return { optionId: option.id, total };
  }).sort((a, b) => b.total - a.total || (a.optionId < b.optionId ? -1 : a.optionId > b.optionId ? 1 : 0));
  const top = totals[0]?.total;
  const leaders = top === undefined ? [] : totals.filter((entry) => entry.total === top);
  const winningOption = leaders.length === 1 ? decision.options.find((option) => option.id === leaders[0]!.optionId) : undefined;
  const gate = winningOption ? classifyPositionMapOption(winningOption) : null;
  const criteria = decision.criteria;
  const scoreKeys = new Set<string>();
  let scoreProblems = false;
  for (const score of decision.scores) {
    const key = `${score.optionId}\u0000${score.criterionId}`;
    if (scoreKeys.has(key) || !Number.isInteger(score.score) || score.score < 0 || score.score > 10 || !Array.isArray(score.evidence) || score.evidence.length === 0) scoreProblems = true;
    scoreKeys.add(key);
  }
  const inputDigestBody = {
    decisionId: decision.decisionId,
    question: decision.question,
    scope: decision.scope,
    criteriaSetId: decision.criteriaSetId,
    criteriaSetVersion: decision.criteriaSetVersion,
    criteria: decision.criteria,
    options: decision.options,
    scores: decision.scores,
    hold: decision.hold,
    secretsLogged: decision.secretsLogged,
    mutatesPort8788: decision.mutatesPort8788,
  };
  const inputsDigest = sha256Utf8(stableJson(inputDigestBody));
  const policyRefMatches = decision.policyRef?.repository === 'com-junkawasaki/west-manifest' &&
    decision.policyRef?.path === 'docs/process-cycle/ontology/design-decision-policy.mts' &&
    decision.policyRef?.revision === 'origin/main' &&
    decision.policyRef?.blobSha === POSITION_MAP_CRITERIA_POLICY_BLOB &&
    decision.policyRef?.sha256 === POSITION_MAP_CRITERIA_POLICY_SHA256;
  const validDecision = !scoreProblems &&
    policyRefMatches &&
    decision.decisionId === (expected?.decisionId ?? POSITION_MAP_DECISION_ID) &&
    decision.criteriaSetId === POSITION_MAP_CRITERIA_SET_ID &&
    decision.criteriaSetVersion === '2026-12-18.2' &&
    decision.scope === (expected?.scope ?? POSITION_MAP_SCOPE) &&
    decision.hold === false &&
    decision.secretsLogged === false &&
    decision.mutatesPort8788 === false &&
    decision.options.length >= 2 &&
    stableJson(criteria) === stableJson(canonicalDesignCriteria()) &&
    decision.options.every((option) => decision.criteria.every((criterion) => decision.scores.some((score) => score.optionId === option.id && score.criterionId === criterion.id))) &&
    decision.options.every((option) => classifyPositionMapOption(option).gateRoute === 'inside-existing-authority');
  const outcome = !validDecision ? 'fail-closed-block' : decision.hold ? 'hold' : (gate?.requiresOwner ?? true) ? 'owner-decides' : 'agent-executes';
  return {
    totals,
    ranking: totals.map((entry) => entry.optionId),
    winner: leaders.length === 1 ? leaders[0]!.optionId : null,
    gateClass: gate?.gateClass ?? null,
    gateRoute: gate?.gateRoute ?? 'owner-one-step',
    requiresOwner: !validDecision || decision.hold || (gate?.requiresOwner ?? true),
    inputsDigest,
    outcome,
  };
}

export function recomputePositionMapDesignDecision(decision: PositionMapDesignDecision) {
  return recomputeDesignDecision(decision);
}

export function recomputePositionMapResourceIdKeyDecision(decision: PositionMapDesignDecision) {
  return recomputeDesignDecision(decision, { decisionId: POSITION_MAP_RESOURCE_ID_KEY_DECISION_ID, scope: POSITION_MAP_RESOURCE_ID_KEY_SCOPE });
}

// Generic recompute for additional canonical decisions that reuse the pinned
// design-default@2026-12-18.2 criteria (AWAI-4615 ATG viewer decisions).
// The historical schema/RID-key decisions above keep their exact validation.
export function recomputeDesignDecisionFor(decision: PositionMapDesignDecision, expected: { decisionId: string; scope: string }) {
  return recomputeDesignDecision(decision, expected);
}

export function validatePositionMap(input: unknown): PositionMap {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('position map must be an object');
  const map = input as PositionMap;
  if (map.schema !== POSITION_MAP_SCHEMA) throw new Error(`schema must be ${POSITION_MAP_SCHEMA}`);
  if (map.version !== POSITION_MAP_VERSION) throw new Error(`version must be ${POSITION_MAP_VERSION}`);
  assertId(map.mapId, 'mapId');
  assertRid(map.rid, 'rid');
  if (map.rid !== positionMapRidFor('position-map', map.mapId)) throw new Error('rid must be ri.ontology.yataverse.position-map.<mapId>');
  assertString(map.title, 'title');
  assertString(map.scope, 'scope');
  if (!Array.isArray(map.basisRefs) || map.basisRefs.length === 0) throw new Error('basisRefs must contain at least one reference');
  assertUnique(map.basisRefs, 'basisRefs');
  for (const basisRef of map.basisRefs) {
    if (isPositionMapRid(basisRef)) throw new Error('basisRefs are content CIDs or basis refs, never RIDs (5-identity separation)');
    if (basisRef === map.rid) throw new Error('basisRefs must stay disjoint from rid (5-identity separation)');
  }
  if (map.defaultAxisSetRid !== undefined) assertRid(map.defaultAxisSetRid, 'defaultAxisSetRid');
  if (map.authority !== 'assessment-only' || map.proposalOnly !== true || map.grantsAuthority !== false) throw new Error('position map is assessment-only and grants no authority');

  const allowedMapKeys = new Set(['schema', 'version', 'rid', 'mapId', 'title', 'description', 'scope', 'basisRefs', 'evidence', 'axes', 'axisSets', 'defaultAxisSetId', 'subjects', 'deltaVectors', 'evaluationMatrices', 'designDecision', 'designDecisions', 'defaultAxisSetRid', 'viewerAdapters', 'authority', 'proposalOnly', 'grantsAuthority']);
  for (const key of Object.keys(map)) if (!allowedMapKeys.has(key)) throw new Error(`unknown position map field: ${key}`);
  if (Object.hasOwn(map.designDecision ?? {}, 'weights') || Object.hasOwn(map.designDecision ?? {}, 'criteriaSet')) throw new Error('designDecision weights come from canonical policy');

  if (!Array.isArray(map.evidence) || map.evidence.length === 0) throw new Error('evidence must contain at least one item');
  const evidenceIds = map.evidence.map((item) => item.id);
  assertUnique(map.evidence.map((item) => item.rid), 'evidence rids');
  assertUnique(evidenceIds, 'evidence ids');
  for (const item of map.evidence) {
    assertId(item.id, 'evidence.id');
    assertRid(item.rid, 'evidence.rid');
    if (item.rid !== positionMapRidFor('position-map-evidence', item.id)) throw new Error(`evidence.${item.id}.rid must be ri.ontology.yataverse.position-map-evidence.${item.id}`);
    assertString(item.ref, `evidence.${item.id}.ref`);
    if (item.observedAt !== undefined) assertTimestamp(item.observedAt, `evidence.${item.id}.observedAt`);
    if (item.digest !== undefined && !SHA256_RE.test(item.digest)) throw new Error(`evidence.${item.id}.digest must be a 64-character lowercase sha256`);
  }
  const evidenceSet = new Set(evidenceIds);

  if (!Array.isArray(map.axes) || map.axes.length < 2) throw new Error('axes must contain at least two axes');
  const axisIds = map.axes.map((axis) => axis.id);
  assertUnique(axisIds, 'axis ids');
  assertUnique(map.axes.map((axis) => axis.rid), 'axis rids');
  for (const axis of map.axes) {
    assertId(axis.id, 'axis.id');
    assertRid(axis.rid, 'axis.rid');
    if (axis.rid !== positionMapRidFor('position-map-axis', axis.id)) throw new Error(`axis.${axis.id}.rid must be ri.ontology.yataverse.position-map-axis.${axis.id}`);
    assertString(axis.label, `axis.${axis.id}.label`);
    assertString(axis.lowLabel, `axis.${axis.id}.lowLabel`);
    assertString(axis.highLabel, `axis.${axis.id}.highLabel`);
  }
  if (!Array.isArray(map.axisSets) || map.axisSets.length === 0) throw new Error('axisSets must contain at least one axis set');
  const axisSetIds = map.axisSets.map((axisSet) => axisSet.id);
  assertUnique(axisSetIds, 'axis set ids');
  assertUnique(map.axisSets.map((axisSet) => axisSet.rid), 'axis set rids');
  for (const axisSet of map.axisSets) {
    assertId(axisSet.id, 'axisSet.id');
    assertRid(axisSet.rid, 'axisSet.rid');
    assertRid(axisSet.xAxisRid, 'axisSet.xAxisRid');
    assertRid(axisSet.yAxisRid, 'axisSet.yAxisRid');
    if (axisSet.rid !== positionMapRidFor('position-map-axis-set', axisSet.id)) throw new Error(`axisSet.${axisSet.id}.rid must be ri.ontology.yataverse.position-map-axis-set.${axisSet.id}`);
    const xAxis = map.axes.find((axis) => axis.id === axisSet.xAxisId);
    const yAxis = map.axes.find((axis) => axis.id === axisSet.yAxisId);
    if (xAxis && axisSet.xAxisRid !== xAxis.rid) throw new Error(`axisSet.${axisSet.id}.xAxisRid does not match x axis rid`);
    if (yAxis && axisSet.yAxisRid !== yAxis.rid) throw new Error(`axisSet.${axisSet.id}.yAxisRid does not match y axis rid`);
    if (!axisIds.includes(axisSet.xAxisId) || !axisIds.includes(axisSet.yAxisId)) throw new Error(`axisSet.${axisSet.id} references an unknown axis`);
    if (axisSet.xAxisId === axisSet.yAxisId) throw new Error(`axisSet.${axisSet.id} must use two different axes`);
  }
  if (!axisSetIds.includes(map.defaultAxisSetId)) throw new Error('defaultAxisSetId must name an axis set');
  const defaultAxisSet = map.axisSets.find((axisSet) => axisSet.id === map.defaultAxisSetId)!;
  if (map.defaultAxisSetRid !== undefined && map.defaultAxisSetRid !== defaultAxisSet.rid) throw new Error('defaultAxisSetRid must match the default axis set rid');

  if (!Array.isArray(map.subjects) || map.subjects.length === 0) throw new Error('subjects must contain at least one subject');
  const subjectIds = map.subjects.map((subject) => subject.id);
  assertUnique(subjectIds, 'subject ids');
  assertUnique(map.subjects.map((subject) => subject.rid), 'subject rids');
  const axisSetByRid = new Map(map.axisSets.map((axisSet) => [axisSet.rid, axisSet] as const));
  const axisSetById = new Map(map.axisSets.map((axisSet) => [axisSet.id, axisSet] as const));
  for (const subject of map.subjects) {
    assertId(subject.id, 'subject.id');
    assertRid(subject.rid, 'subject.rid');
    if (subject.rid !== positionMapRidFor('position-map-subject', subject.id)) throw new Error(`subject.${subject.id}.rid must be ri.ontology.yataverse.position-map-subject.${subject.id}`);
    if (subject.targetOntologyRid !== undefined) assertRid(subject.targetOntologyRid, 'subject.targetOntologyRid');
    assertString(subject.label, `subject.${subject.id}.label`);
    assertEvidenceRefs(subject.evidenceRefs, `subject.${subject.id}.evidenceRefs`, evidenceSet);
    for (const axisSetId of axisSetIds) {
      const axisSet = axisSetById.get(axisSetId)!;
      // Canonical key is the axis-set RID; the bare slug stays a compat alias for migration.
      const positions = subject.positions?.[axisSet.rid] ?? subject.positions?.[axisSetId];
      if (!positions) throw new Error(`subject.${subject.id} is missing axis set '${axisSetId}'`);
      const lifecycles = POSITION_MAP_LIFECYCLES.filter((lifecycle) => positions[lifecycle] !== undefined);
      if (lifecycles.length === 0) throw new Error(`subject.${subject.id}.${axisSetId} must have an accepted or proposed position`);
      for (const lifecycle of lifecycles) {
        const coordinate = positions[lifecycle]!;
        if (!POSITION_MAP_COORDINATE_KINDS.includes(coordinate.kind)) throw new Error(`subject.${subject.id}.${axisSetId}.${lifecycle} has an invalid coordinate kind`);
        assertNormalized(coordinate.x, `subject.${subject.id}.${axisSetId}.${lifecycle}.x`);
        assertNormalized(coordinate.y, `subject.${subject.id}.${axisSetId}.${lifecycle}.y`);
        assertEvidenceRefs(coordinate.evidenceRefs, `subject.${subject.id}.${axisSetId}.${lifecycle}.evidenceRefs`, evidenceSet);
        if (coordinate.kind === 'projected' && !coordinate.projection) throw new Error(`subject.${subject.id}.${axisSetId}.${lifecycle} projected coordinate needs a projection declaration`);
        if (coordinate.projection) {
          assertString(coordinate.projection.method, `subject.${subject.id}.${axisSetId}.${lifecycle}.projection.method`);
          assertString(coordinate.projection.lossDeclaration, `subject.${subject.id}.${axisSetId}.${lifecycle}.projection.lossDeclaration`);
          if (typeof coordinate.projection.deterministic !== 'boolean') throw new Error(`subject.${subject.id}.${axisSetId}.${lifecycle}.projection.deterministic must be boolean`);
        }
        if (coordinate.kind === 'numeric') {
          assertFinite(coordinate.valueX, `subject.${subject.id}.${axisSetId}.${lifecycle}.valueX`);
          assertFinite(coordinate.valueY, `subject.${subject.id}.${axisSetId}.${lifecycle}.valueY`);
        }
      }
    }
  }

  if (!Array.isArray(map.deltaVectors)) throw new Error('deltaVectors must be an array');
  const subjectRidById = new Map(map.subjects.map((subject) => [subject.id, subject.rid] as const));
  const axisSetRidById = new Map(map.axisSets.map((axisSet) => [axisSet.id, axisSet.rid] as const));
  for (const vector of map.deltaVectors) {
    assertRid(vector.subjectRid, 'deltaVector.subjectRid');
    assertRid(vector.axisSetRid, 'deltaVector.axisSetRid');
    if (vector.subjectRid !== subjectRidById.get(vector.subjectId)) throw new Error('delta vector subjectRid does not match its subject rid');
    if (vector.axisSetRid !== axisSetRidById.get(vector.axisSetId)) throw new Error('delta vector axisSetRid does not match its axis set rid');
    if (!subjectIds.includes(vector.subjectId)) throw new Error(`delta vector references unknown subject '${vector.subjectId}'`);
    if (!axisSetIds.includes(vector.axisSetId)) throw new Error(`delta vector references unknown axis set '${vector.axisSetId}'`);
    const subject = map.subjects.find((candidate) => candidate.id === vector.subjectId)!;
    const vectorAxisSet = axisSetById.get(vector.axisSetId)!;
    const accepted = (subject.positions[vectorAxisSet.rid] ?? subject.positions[vector.axisSetId])?.accepted;
    const proposed = (subject.positions[vectorAxisSet.rid] ?? subject.positions[vector.axisSetId])?.proposed;
    if (!accepted || !proposed) throw new Error(`delta vector '${vector.subjectId}' must compare accepted and proposed positions`);
    const expected = positionMapDelta(accepted, proposed);
    if (vector.from !== 'accepted' || vector.to !== 'proposed') throw new Error(`delta vector '${vector.subjectId}' must compare accepted and proposed positions`);
    if (vector.dx !== expected.dx || vector.dy !== expected.dy || vector.distance !== expected.distance) throw new Error(`delta vector '${vector.subjectId}' does not match its coordinates`);
    assertEvidenceRefs(vector.evidenceRefs, `deltaVector.${vector.subjectId}.evidenceRefs`, evidenceSet);
  }

  if (!Array.isArray(map.evaluationMatrices) || map.evaluationMatrices.length === 0) throw new Error('evaluationMatrices must contain at least one matrix');
  assertUnique(map.evaluationMatrices.map((matrix) => matrix.rid), 'evaluation matrix rids');
  for (const matrix of map.evaluationMatrices) {
    assertId(matrix.id, 'evaluationMatrix.id');
    assertRid(matrix.rid, 'evaluationMatrix.rid');
    if (matrix.rid !== positionMapRidFor('position-map-evaluation-matrix', matrix.id)) throw new Error('evaluationMatrix rid must be ri.ontology.yataverse.position-map-evaluation-matrix.<id>');
    assertString(matrix.label, `evaluationMatrix.${matrix.id}.label`);
    const criteriaIds = matrix.criteria.map((criterion) => criterion.id);
    assertUnique(criteriaIds, `evaluationMatrix.${matrix.id}.criteria`);
    for (const cell of matrix.cells) {
      assertRid(cell.subjectRid, 'evaluationCell.subjectRid');
      if (cell.subjectRid !== subjectRidById.get(cell.subjectId)) throw new Error('evaluation cell subjectRid does not match its subject rid');
      if (!subjectIds.includes(cell.subjectId) || !criteriaIds.includes(cell.criterionId)) throw new Error(`evaluation matrix '${matrix.id}' contains a cell for an unknown subject or criterion`);
      if (!POSITION_MAP_MATRIX_STATUSES.includes(cell.status)) throw new Error(`evaluation matrix '${matrix.id}' has an invalid status`);
      if (cell.status === 'unknown') {
        if (typeof cell.unknownReason !== 'string' || cell.unknownReason.trim() === '') throw new Error(`evaluation matrix '${matrix.id}' unknown cell requires unknownReason`);
      } else if (cell.unknownReason !== undefined) {
        throw new Error(`evaluation matrix '${matrix.id}' unknownReason is only valid for unknown status`);
      }
      assertEvidenceRefs(cell.evidenceRefs, `evaluationMatrix.${matrix.id}.${cell.subjectId}.${cell.criterionId}`, evidenceSet);
    }
  }

  const decision = map.designDecision;
  if (!decision || decision.decisionId !== POSITION_MAP_DECISION_ID) throw new Error(`designDecision.decisionId must be ${POSITION_MAP_DECISION_ID}`);
  if (decision.criteriaSetId !== POSITION_MAP_CRITERIA_SET_ID || decision.criteriaSetVersion !== '2026-12-18.2') throw new Error(`designDecision must use ${POSITION_MAP_CRITERIA_SET_ID}`);
  if (decision.scope !== POSITION_MAP_SCOPE) throw new Error(`designDecision.scope must be ${POSITION_MAP_SCOPE}`);
  if (decision.hold !== false || decision.secretsLogged !== false || decision.mutatesPort8788 !== false) throw new Error('designDecision guardrails must be explicitly safe');
  assertTimestamp(decision.observedAt, 'designDecision.observedAt');
  if (!decision.policyRef || decision.policyRef.repository !== 'com-junkawasaki/west-manifest' || decision.policyRef.path !== 'docs/process-cycle/ontology/design-decision-policy.mts' || decision.policyRef.revision !== 'origin/main' || decision.policyRef.blobSha !== POSITION_MAP_CRITERIA_POLICY_BLOB || decision.policyRef.sha256 !== POSITION_MAP_CRITERIA_POLICY_SHA256) throw new Error('designDecision policyRef does not match the pinned canonical policy');
  assertString(decision.question, 'designDecision.question');
  assertUnique(decision.criteria.map((criterion) => criterion.id), 'designDecision criteria');
  const expectedCriteria = canonicalDesignCriteria();
  if (stableJson(decision.criteria) !== stableJson(expectedCriteria)) throw new Error('designDecision criteria must equal the canonical design-default@2026-12-18.2 weights');
  const optionIds = decision.options.map((option) => option.id);
  assertUnique(optionIds, 'designDecision option ids');
  for (const option of decision.options) assertId(option.id, 'designDecision.option.id');
  const scoreKeys = decision.scores.map((score) => `${score.optionId}\u0000${score.criterionId}`);
  assertUnique(scoreKeys, 'designDecision score keys');
  for (const option of decision.options) {
    for (const criterion of expectedCriteria) {
      if (!decision.scores.some((score) => score.optionId === option.id && score.criterionId === criterion.id)) throw new Error(`designDecision option '${option.id}' is missing criterion '${criterion.id}'`);
    }
  }
  for (const score of decision.scores) {
    if (!optionIds.includes(score.optionId) || !expectedCriteria.some((criterion) => criterion.id === score.criterionId)) throw new Error('designDecision score references an unknown option or criterion');
    if (!Number.isInteger(score.score) || score.score < 0 || score.score > 10) throw new Error('designDecision scores must be integers in 0..10');
    if (!Array.isArray(score.evidence) || score.evidence.length === 0 || score.evidence.some((entry) => typeof entry !== 'string' || entry.trim() === '')) throw new Error('designDecision scores need evidence');
  }
  const computed = recomputePositionMapDesignDecision(decision);
  if (stableJson(decision.totals) !== stableJson(computed.totals)) throw new Error('designDecision totals do not recompute');
  if (stableJson(decision.ranking) !== stableJson(computed.ranking)) throw new Error('designDecision ranking does not recompute');
  if (decision.chosenOptionId !== computed.winner) throw new Error('designDecision chosenOptionId must be the unique highest total');
  if (decision.gateClass !== computed.gateClass || decision.gateRoute !== computed.gateRoute) throw new Error('designDecision gate route does not recompute');
  if (decision.requiresOwner !== computed.requiresOwner) throw new Error('designDecision requiresOwner does not recompute');
  if (decision.inputsDigest !== computed.inputsDigest) throw new Error('designDecision inputsDigest does not recompute');
  if (decision.outcome !== computed.outcome) throw new Error('designDecision outcome does not match the canonical gate route');

  if (map.designDecisions !== undefined) {
    if (!Array.isArray(map.designDecisions)) throw new Error('designDecisions must be an array');
    const seenDecisionIds = new Set<string>();
    for (const extra of map.designDecisions) {
      if (!extra || extra.decisionId !== POSITION_MAP_RESOURCE_ID_KEY_DECISION_ID) throw new Error(`designDecisions entries must use ${POSITION_MAP_RESOURCE_ID_KEY_DECISION_ID}`);
      if (seenDecisionIds.has(extra.decisionId)) throw new Error('designDecisions contain duplicates');
      seenDecisionIds.add(extra.decisionId);
      if (extra.criteriaSetId !== POSITION_MAP_CRITERIA_SET_ID || extra.criteriaSetVersion !== '2026-12-18.2') throw new Error(`designDecisions entry must use ${POSITION_MAP_CRITERIA_SET_ID}`);
      if (extra.scope !== POSITION_MAP_RESOURCE_ID_KEY_SCOPE) throw new Error(`designDecisions entry scope must be ${POSITION_MAP_RESOURCE_ID_KEY_SCOPE}`);
      if (extra.hold !== false || extra.secretsLogged !== false || extra.mutatesPort8788 !== false) throw new Error('designDecisions guardrails must be explicitly safe');
      assertTimestamp(extra.observedAt, 'designDecisions.observedAt');
      if (!extra.policyRef || extra.policyRef.repository !== 'com-junkawasaki/west-manifest' || extra.policyRef.path !== 'docs/process-cycle/ontology/design-decision-policy.mts' || extra.policyRef.revision !== 'origin/main' || extra.policyRef.blobSha !== POSITION_MAP_CRITERIA_POLICY_BLOB || extra.policyRef.sha256 !== POSITION_MAP_CRITERIA_POLICY_SHA256) throw new Error('designDecisions policyRef does not match the pinned canonical policy');
      if (stableJson(extra.criteria) !== stableJson(canonicalDesignCriteria())) throw new Error('designDecisions criteria must equal the canonical design-default@2026-12-18.2 weights');
      const extraComputed = recomputePositionMapResourceIdKeyDecision(extra);
      if (stableJson(extra.totals) !== stableJson(extraComputed.totals)) throw new Error('designDecisions totals do not recompute');
      if (stableJson(extra.ranking) !== stableJson(extraComputed.ranking)) throw new Error('designDecisions ranking does not recompute');
      if (extra.chosenOptionId !== extraComputed.winner) throw new Error('designDecisions chosenOptionId must be the unique highest total');
      if (extra.gateClass !== extraComputed.gateClass || extra.gateRoute !== extraComputed.gateRoute) throw new Error('designDecisions gate route does not recompute');
      if (extra.requiresOwner !== extraComputed.requiresOwner) throw new Error('designDecisions requiresOwner does not recompute');
      if (extra.inputsDigest !== extraComputed.inputsDigest) throw new Error('designDecisions inputsDigest does not recompute');
      if (extra.outcome !== extraComputed.outcome) throw new Error('designDecisions outcome does not match the canonical gate route');
    }
  }

  if (!Array.isArray(map.viewerAdapters) || map.viewerAdapters.length === 0) throw new Error('viewerAdapters must contain at least one adapter');
  for (const adapter of map.viewerAdapters) {
    if (!POSITION_MAP_VIEWER_ADAPTERS.includes(adapter.id)) throw new Error(`unknown viewer adapter '${adapter.id}'`);
    assertString(adapter.consumes, `viewerAdapter.${adapter.id}.consumes`);
    if (!Array.isArray(adapter.outputs) || adapter.outputs.length === 0) throw new Error(`viewerAdapter.${adapter.id}.outputs must not be empty`);
  }
  return map;
}

export function canonicalDesignCriteria(): readonly PositionMapDesignDecisionCriterion[] {
  return Object.freeze([
    { id: 'verified-goal-throughput', weight: 4, meaning: 'more independently verified Goal units per week', source: 'JUN-1841 Handan TOC Throughput' },
    { id: 'reversibility', weight: 3, meaning: 'easier and verified rollback', source: 'handan-deploy-policy.mts rollback / owner-gates-policy.mts computeConsentScope (KOTOBA-164)' },
    { id: 'canonical-source-alignment', weight: 3, meaning: 'keeps one canonical .mts / Ontology SDK source and generated projections', source: 'JUN-1823 / JUN-1841 canonical .mts governance' },
    { id: 'impact-containment', weight: 2, meaning: 'smaller impact scope (owned repo before owned org before public)', source: 'owner-gates-policy.mts computeConsentScope (KOTOBA-164)' },
    { id: 'operational-simplicity', weight: 1, meaning: 'fewer moving parts and dependencies to operate', source: 'owner-gates-policy.mts evaluateRuntimeDependency (KOTOBA-262)' },
    { id: 'cost-performance', weight: 3, meaning: 'lower monthly cost for the same verified work; scored by cost-performance-policy.mts costPerformanceScores from measured / public-listed intervals, and missing (owner decides) while the cost interval is indeterminate', source: 'owner directive 2026-12-18 (Bot item 1314 follow-up); docs/research/cost-performance-1314-addendum-2026-12-18.md' },
  ]);
}

const DESIGN_DECISION_OPTIONS: PositionMapDesignDecisionOption[] = [
  { id: 'a-viewer-neutral-json', title: 'Viewer-neutral .mts schema with a pure mapping boundary and small domain validation', gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } } },
  { id: 'b-deck-gl-coupled-schema', title: 'Schema shaped directly as deck.gl layer props', gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } } },
  { id: 'c-embed-current-svg', title: 'Embed positioning data in the existing SVG graph model', gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } } },
];

const DESIGN_DECISION_SCORES: PositionMapDesignDecisionScore[] = [
  { optionId: 'a-viewer-neutral-json', criterionId: 'verified-goal-throughput', score: 9, evidence: ['all six criteria and all map structures validate in node --test; the pure adapter mapping is testable without WebGL'] },
  { optionId: 'a-viewer-neutral-json', criterionId: 'reversibility', score: 9, evidence: ['one new ontology module plus a pure mapper; no Worker or existing viewer path changes'] },
  { optionId: 'a-viewer-neutral-json', criterionId: 'canonical-source-alignment', score: 10, evidence: ['one canonical .mts source with versioned JSON and generated viewer projections'] },
  { optionId: 'a-viewer-neutral-json', criterionId: 'impact-containment', score: 9, evidence: ['owned repository only; assessment-only data and no execution or deployment change'] },
  { optionId: 'a-viewer-neutral-json', criterionId: 'operational-simplicity', score: 8, evidence: ['small schema and two pure projection functions; no runtime dependency'] },
  { optionId: 'a-viewer-neutral-json', criterionId: 'cost-performance', score: 10, evidence: ['no paid service or new runtime; all code is local and static'] },

  { optionId: 'b-deck-gl-coupled-schema', criterionId: 'verified-goal-throughput', score: 6, evidence: ['draws quickly, but couples evidence and axes to deck.gl layer fields and makes non-WebGL validation brittle'] },
  { optionId: 'b-deck-gl-coupled-schema', criterionId: 'reversibility', score: 5, evidence: ['deck.gl-specific field changes require schema migration'] },
  { optionId: 'b-deck-gl-coupled-schema', criterionId: 'canonical-source-alignment', score: 5, evidence: ['canonical source would describe a renderer instead of ontology evidence'] },
  { optionId: 'b-deck-gl-coupled-schema', criterionId: 'impact-containment', score: 6, evidence: ['requires WebGL-facing types and a renderer-specific contract'] },
  { optionId: 'b-deck-gl-coupled-schema', criterionId: 'operational-simplicity', score: 4, evidence: ['renderer upgrades can break the schema'] },
  { optionId: 'b-deck-gl-coupled-schema', criterionId: 'cost-performance', score: 10, evidence: ['no paid service or new runtime; all code is local and static'] },

  { optionId: 'c-embed-current-svg', criterionId: 'verified-goal-throughput', score: 3, evidence: ['existing graph model has no axes, lifecycle deltas, or evaluation matrix; extending it would mix two schemas'] },
  { optionId: 'c-embed-current-svg', criterionId: 'reversibility', score: 6, evidence: ['touching the existing graph risks the deployed viewer'] },
  { optionId: 'c-embed-current-svg', criterionId: 'canonical-source-alignment', score: 4, evidence: ['one graph source would carry unrelated positioning and graph concerns'] },
  { optionId: 'c-embed-current-svg', criterionId: 'impact-containment', score: 5, evidence: ['modifies the current viewer contract and tests'] },
  { optionId: 'c-embed-current-svg', criterionId: 'operational-simplicity', score: 5, evidence: ['couples two independent representations'] },
  { optionId: 'c-embed-current-svg', criterionId: 'cost-performance', score: 10, evidence: ['no paid service or new runtime; all code is local and static'] },
];

export const positionMapDesignDecision: PositionMapDesignDecision = (() => {
  const criteria = canonicalDesignCriteria();
  const draft: PositionMapDesignDecision = {
    decisionId: POSITION_MAP_DECISION_ID,
    question: 'How should Yataverse encode a universal ontology conceptual positioning map while preserving AWAI-4234 React + deck.gl compatibility?',
    scope: POSITION_MAP_SCOPE,
    criteriaSetId: POSITION_MAP_CRITERIA_SET_ID,
    criteriaSetVersion: '2026-12-18.2',
    criteria,
    options: DESIGN_DECISION_OPTIONS,
    scores: DESIGN_DECISION_SCORES,
    totals: [],
    ranking: [],
    chosenOptionId: '',
    gateClass: 'a',
    gateRoute: 'inside-existing-authority',
    requiresOwner: false,
    outcome: 'agent-executes',
    hold: false,
    secretsLogged: false,
    mutatesPort8788: false,
    observedAt: '2026-12-20T09:30:00.000Z',
    inputsDigest: '',
    policyRef: {
      repository: 'com-junkawasaki/west-manifest',
      path: 'docs/process-cycle/ontology/design-decision-policy.mts',
      revision: 'origin/main',
      blobSha: POSITION_MAP_CRITERIA_POLICY_BLOB,
      sha256: POSITION_MAP_CRITERIA_POLICY_SHA256,
    },
  };
  const computed = recomputePositionMapDesignDecision(draft);
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner!,
    gateClass: computed.gateClass!,
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
})();

const RESOURCE_ID_KEY_OPTIONS: PositionMapDesignDecisionOption[] = [
  { id: 'opt:rid-primary-key-compat-alias', title: 'Palantir RID as primary key with bare slugs kept as backward-compatible aliases', gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } } },
  { id: 'opt:cid-only-key', title: 'Content CID only as the map and subject key', gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } } },
  { id: 'opt:bare-slug-id-keep', title: 'Keep bare slug IDs as the primary key', gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } } },
];

const RESOURCE_ID_KEY_SCORES: PositionMapDesignDecisionScore[] = [
  { optionId: 'opt:rid-primary-key-compat-alias', criterionId: 'verified-goal-throughput', score: 9, evidence: ['spec AWAI-4234 section 1 pins RID primary key with slug aliases; URLs stay stable across revisions'] },
  { optionId: 'opt:rid-primary-key-compat-alias', criterionId: 'reversibility', score: 10, evidence: ['aliases keep pre-RID consumers working; reverting to slug keys needs no data migration'] },
  { optionId: 'opt:rid-primary-key-compat-alias', criterionId: 'canonical-source-alignment', score: 9, evidence: ['matches src/ontology.mts ri.<service>.<instance>.<type>.<locator> convention'] },
  { optionId: 'opt:rid-primary-key-compat-alias', criterionId: 'impact-containment', score: 9, evidence: ['one canonical .mts module in the owned repository; no Worker routing change required by the schema itself'] },
  { optionId: 'opt:rid-primary-key-compat-alias', criterionId: 'operational-simplicity', score: 5, evidence: ['one regex plus derivation checks keeps RID validation to one deterministic code path'] },
  { optionId: 'opt:rid-primary-key-compat-alias', criterionId: 'cost-performance', score: 10, evidence: ['no paid service or new runtime; validation is local string matching'] },
  { optionId: 'opt:cid-only-key', criterionId: 'verified-goal-throughput', score: 5, evidence: ['stable content identity, but every revision changes the key and breaks deep links'] },
  { optionId: 'opt:cid-only-key', criterionId: 'reversibility', score: 6, evidence: ['reverting changes every public identifier and stored deep link'] },
  { optionId: 'opt:cid-only-key', criterionId: 'canonical-source-alignment', score: 5, evidence: ['CID is the basis identity, not the Palantir resource identity used by OSDK'] },
  { optionId: 'opt:cid-only-key', criterionId: 'impact-containment', score: 8, evidence: ['owned repository only'] },
  { optionId: 'opt:cid-only-key', criterionId: 'operational-simplicity', score: 7, evidence: ['no identifier mapping layer'] },
  { optionId: 'opt:cid-only-key', criterionId: 'cost-performance', score: 10, evidence: ['no paid service or new runtime'] },
  { optionId: 'opt:bare-slug-id-keep', criterionId: 'verified-goal-throughput', score: 6, evidence: ['works today, but bare slugs collide across ontologies'] },
  { optionId: 'opt:bare-slug-id-keep', criterionId: 'reversibility', score: 8, evidence: ['no change to migrate away from'] },
  { optionId: 'opt:bare-slug-id-keep', criterionId: 'canonical-source-alignment', score: 1, evidence: ['diverges from the Palantir OSDK otehon RID convention and collides across ontologies'] },
  { optionId: 'opt:bare-slug-id-keep', criterionId: 'impact-containment', score: 7, evidence: ['owned repository only'] },
  { optionId: 'opt:bare-slug-id-keep', criterionId: 'operational-simplicity', score: 9, evidence: ['no new validation'] },
  { optionId: 'opt:bare-slug-id-keep', criterionId: 'cost-performance', score: 10, evidence: ['no paid service or new runtime'] },
];

export const positionMapResourceIdKeyDecision: PositionMapDesignDecision = (() => {
  const draft: PositionMapDesignDecision = {
    decisionId: POSITION_MAP_RESOURCE_ID_KEY_DECISION_ID,
    question: 'How should the Yataverse positioning map key its resources so URLs stay stable across revisions and match Palantir OSDK?',
    scope: POSITION_MAP_RESOURCE_ID_KEY_SCOPE,
    criteriaSetId: POSITION_MAP_CRITERIA_SET_ID,
    criteriaSetVersion: '2026-12-18.2',
    criteria: canonicalDesignCriteria(),
    options: RESOURCE_ID_KEY_OPTIONS,
    scores: RESOURCE_ID_KEY_SCORES,
    totals: [], ranking: [], chosenOptionId: '',
    gateClass: 'a', gateRoute: 'inside-existing-authority', requiresOwner: false,
    outcome: 'agent-executes', hold: false, secretsLogged: false, mutatesPort8788: false,
    observedAt: '2026-12-21T03:30:00.000Z', inputsDigest: '',
    policyRef: { repository: 'com-junkawasaki/west-manifest', path: 'docs/process-cycle/ontology/design-decision-policy.mts', revision: 'origin/main', blobSha: POSITION_MAP_CRITERIA_POLICY_BLOB, sha256: POSITION_MAP_CRITERIA_POLICY_SHA256 },
  };
  const computed = recomputePositionMapResourceIdKeyDecision(draft);
  return { ...draft, totals: computed.totals, ranking: computed.ranking, chosenOptionId: computed.winner!, gateClass: computed.gateClass!, gateRoute: computed.gateRoute, requiresOwner: computed.requiresOwner, outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes', inputsDigest: computed.inputsDigest };
})();

const EVIDENCE: PositionMapEvidenceRef[] = [
  { rid: 'ri.ontology.yataverse.position-map-evidence.research-oac-6way', id: 'research-oac-6way', kind: 'observation', ref: 'oac-6way-research-7c4e.html: sections 1-2', note: 'qualitative two-axis comparison, accepted/proposed positions, and Semantics/Kinetics/Dynamics matrix' },
  { rid: 'ri.ontology.yataverse.position-map-evidence.policy-design-decision', id: 'policy-design-decision', kind: 'policy', ref: POSITION_MAP_CRITERIA_POLICY, digest: POSITION_MAP_CRITERIA_POLICY_SHA256, note: 'canonical design-default@2026-12-18.2 criteria and weights' },
  { rid: 'ri.ontology.yataverse.position-map-evidence.viewer-awai-4234', id: 'viewer-awai-4234', kind: 'source', ref: 'linear:AWAI-4234', note: 'React + deck.gl viewer scope, read-only and mapping-layer tests outside WebGL' },
  { rid: 'ri.ontology.yataverse.position-map-evidence.existing-graph-contract', id: 'existing-graph-contract', kind: 'source', ref: 'src/ontology-viz.mts: yataverse.ontology.graph/v1', note: 'existing layered graph contract kept separate from the positioning map' },
];

export const canonicalPositionMap: PositionMap = validatePositionMap({
  schema: POSITION_MAP_SCHEMA,
  version: POSITION_MAP_VERSION,
  rid: 'ri.ontology.yataverse.position-map.oac-six-ways',
  mapId: 'oac-six-ways',
  title: 'Ontology as Code 6-way positioning map',
  description: 'A qualitative and evidence-bearing map of six ontology-as-code approaches, with explicit accepted and proposed positions.',
  scope: POSITION_MAP_SCOPE,
  basisRefs: ['research-oac-6way'],
  evidence: EVIDENCE,
  axes: [
    { rid: 'ri.ontology.yataverse.position-map-axis.state-model', id: 'state-model', label: 'State model', lowLabel: 'mutable central source', highLabel: 'immutable content-addressed', description: 'Where the canonical state lives and whether history is content-addressed.' },
    { rid: 'ri.ontology.yataverse.position-map-axis.three-layer-integration', id: 'three-layer-integration', label: 'Three-layer integration', lowLabel: 'semantics and schema', highLabel: 'kinetics, dynamics and authority', description: 'How far the ontology integrates semantics, kinetics and dynamics.' },
    { rid: 'ri.ontology.yataverse.position-map-axis.relation-expressiveness', id: 'relation-expressiveness', label: 'Relation expressiveness', lowLabel: 'binary relations and trees', highLabel: 'n-ary relations and roles', description: 'Whether relations and roles are first-class.' },
    { rid: 'ri.ontology.yataverse.position-map-axis.authority-boundary', id: 'authority-boundary', label: 'Authority boundary', lowLabel: 'application or central IAM', highLabel: 'data and effect contract', description: 'Where permissions and integrity are enforced.' },
  ],
  axisSets: [
    { rid: 'ri.ontology.yataverse.position-map-axis-set.main', id: 'main', label: 'State model × three-layer integration', xAxisId: 'state-model', xAxisRid: 'ri.ontology.yataverse.position-map-axis.state-model', yAxisId: 'three-layer-integration', yAxisRid: 'ri.ontology.yataverse.position-map-axis.three-layer-integration' },
    { rid: 'ri.ontology.yataverse.position-map-axis-set.relations', id: 'relations', label: 'Relation expressiveness × authority boundary', xAxisId: 'relation-expressiveness', xAxisRid: 'ri.ontology.yataverse.position-map-axis.relation-expressiveness', yAxisId: 'authority-boundary', yAxisRid: 'ri.ontology.yataverse.position-map-axis.authority-boundary' },
  ],
  defaultAxisSetId: 'main',
  defaultAxisSetRid: 'ri.ontology.yataverse.position-map-axis-set.main',
  subjects: [
    {
      rid: 'ri.ontology.yataverse.position-map-subject.kotoba',
      id: 'kotoba', label: 'Kotoba OaC', kind: 'ontology-as-code', summary: 'Immutable IPLD and incidence-based relations with explicit contracts and projection loss.', evidenceRefs: ['research-oac-6way'],
      positions: {
        'ri.ontology.yataverse.position-map-axis-set.main': { accepted: { kind: 'qualitative', x: 88, y: 46, band: 'high/medium', evidenceRefs: ['research-oac-6way'] }, proposed: { kind: 'qualitative', x: 88, y: 72, band: 'high/high', evidenceRefs: ['research-oac-6way'] } },
        'ri.ontology.yataverse.position-map-axis-set.relations': { accepted: { kind: 'qualitative', x: 84, y: 64, band: 'high/high', evidenceRefs: ['research-oac-6way'] }, proposed: { kind: 'qualitative', x: 84, y: 90, band: 'high/high', evidenceRefs: ['research-oac-6way'] } },
      },
    },
    {
      rid: 'ri.ontology.yataverse.position-map-subject.palantir',
      id: 'palantir', label: 'Palantir OaC', kind: 'ontology-as-code', summary: 'Central Foundry ontology with write-back actions and dynamic security.', evidenceRefs: ['research-oac-6way'],
      positions: {
        'ri.ontology.yataverse.position-map-axis-set.main': { accepted: { kind: 'qualitative', x: 18, y: 86, band: 'low/high', evidenceRefs: ['research-oac-6way'] } },
        'ri.ontology.yataverse.position-map-axis-set.relations': { accepted: { kind: 'qualitative', x: 20, y: 38, band: 'low/low', evidenceRefs: ['research-oac-6way'] } },
      },
    },
    {
      rid: 'ri.ontology.yataverse.position-map-subject.w3c',
      id: 'w3c', label: 'W3C OWL 2 + SHACL', kind: 'standard', summary: 'RDF knowledge graph and validation standards.', evidenceRefs: ['research-oac-6way'],
      positions: {
        'ri.ontology.yataverse.position-map-axis-set.main': { accepted: { kind: 'qualitative', x: 64, y: 26, band: 'high/low', evidenceRefs: ['research-oac-6way'] } },
        'ri.ontology.yataverse.position-map-axis-set.relations': { accepted: { kind: 'qualitative', x: 46, y: 16, band: 'medium/low', evidenceRefs: ['research-oac-6way'] } },
      },
    },
    {
      rid: 'ri.ontology.yataverse.position-map-subject.linkml',
      id: 'linkml', label: 'LinkML', kind: 'schema', summary: 'YAML metamodel that generates multiple schema targets.', evidenceRefs: ['research-oac-6way'],
      positions: {
        'ri.ontology.yataverse.position-map-axis-set.main': { accepted: { kind: 'qualitative', x: 46, y: 16, band: 'medium/low', evidenceRefs: ['research-oac-6way'] } },
        'ri.ontology.yataverse.position-map-axis-set.relations': { accepted: { kind: 'qualitative', x: 22, y: 12, band: 'low/low', evidenceRefs: ['research-oac-6way'] } },
      },
    },
    {
      rid: 'ri.ontology.yataverse.position-map-subject.typedb',
      id: 'typedb', label: 'TypeDB 3.0', kind: 'database', summary: 'Hypergraph database with first-class n-ary relations and roles.', evidenceRefs: ['research-oac-6way'],
      positions: {
        'ri.ontology.yataverse.position-map-axis-set.main': { accepted: { kind: 'qualitative', x: 30, y: 58, band: 'low/medium', evidenceRefs: ['research-oac-6way'] } },
        'ri.ontology.yataverse.position-map-axis-set.relations': { accepted: { kind: 'qualitative', x: 90, y: 40, band: 'high/medium', evidenceRefs: ['research-oac-6way'] } },
      },
    },
    {
      rid: 'ri.ontology.yataverse.position-map-subject.fluree',
      id: 'fluree', label: 'Fluree v3', kind: 'database', summary: 'Immutable JSON-LD ledger with time travel and data-layer policy.', evidenceRefs: ['research-oac-6way'],
      positions: {
        'ri.ontology.yataverse.position-map-axis-set.main': { accepted: { kind: 'qualitative', x: 74, y: 56, band: 'high/medium', evidenceRefs: ['research-oac-6way'] } },
        'ri.ontology.yataverse.position-map-axis-set.relations': { accepted: { kind: 'qualitative', x: 46, y: 78, band: 'medium/high', evidenceRefs: ['research-oac-6way'] } },
      },
    },
  ],
  deltaVectors: [
    { subjectRid: 'ri.ontology.yataverse.position-map-subject.kotoba', axisSetRid: 'ri.ontology.yataverse.position-map-axis-set.main', subjectId: 'kotoba', axisSetId: 'main', from: 'accepted', to: 'proposed', ...positionMapDelta({ x: 88, y: 46 }, { x: 88, y: 72 }), accepted: { x: 88, y: 46 }, proposed: { x: 88, y: 72 }, evidenceRefs: ['research-oac-6way'] },
    { subjectRid: 'ri.ontology.yataverse.position-map-subject.kotoba', axisSetRid: 'ri.ontology.yataverse.position-map-axis-set.relations', subjectId: 'kotoba', axisSetId: 'relations', from: 'accepted', to: 'proposed', ...positionMapDelta({ x: 84, y: 64 }, { x: 84, y: 90 }), accepted: { x: 84, y: 64 }, proposed: { x: 84, y: 90 }, evidenceRefs: ['research-oac-6way'] },
  ],
  evaluationMatrices: [
    {
      rid: 'ri.ontology.yataverse.position-map-evaluation-matrix.semantics-kinetics-dynamics',
      id: 'semantics-kinetics-dynamics', label: 'Semantics / Kinetics / Dynamics evaluation',
      criteria: [
        { id: 'types', label: 'Types, classes and inheritance' },
        { id: 'nary', label: 'n-ary relations and first-class roles' },
        { id: 'action', label: 'Write action contract' },
        { id: 'rtauth', label: 'Data-layer / runtime authorization' },
        { id: 'proj', label: 'Multi-target projection' },
        { id: 'loss', label: 'Loss declaration' },
      ],
      cells: [
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.kotoba', subjectId: 'kotoba', criterionId: 'types', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.kotoba', subjectId: 'kotoba', criterionId: 'nary', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.kotoba', subjectId: 'kotoba', criterionId: 'action', status: 'partial', note: 'ActionContract is accepted; runtime connection is staged.', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.kotoba', subjectId: 'kotoba', criterionId: 'rtauth', status: 'partial', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.kotoba', subjectId: 'kotoba', criterionId: 'proj', status: 'partial', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.kotoba', subjectId: 'kotoba', criterionId: 'loss', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.palantir', subjectId: 'palantir', criterionId: 'types', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.palantir', subjectId: 'palantir', criterionId: 'nary', status: 'indirect', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.palantir', subjectId: 'palantir', criterionId: 'action', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.palantir', subjectId: 'palantir', criterionId: 'rtauth', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.palantir', subjectId: 'palantir', criterionId: 'proj', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.palantir', subjectId: 'palantir', criterionId: 'loss', status: 'none', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.w3c', subjectId: 'w3c', criterionId: 'types', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.w3c', subjectId: 'w3c', criterionId: 'nary', status: 'indirect', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.w3c', subjectId: 'w3c', criterionId: 'action', status: 'none', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.w3c', subjectId: 'w3c', criterionId: 'rtauth', status: 'none', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.w3c', subjectId: 'w3c', criterionId: 'proj', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.w3c', subjectId: 'w3c', criterionId: 'loss', status: 'none', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.linkml', subjectId: 'linkml', criterionId: 'types', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.linkml', subjectId: 'linkml', criterionId: 'nary', status: 'indirect', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.linkml', subjectId: 'linkml', criterionId: 'action', status: 'none', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.linkml', subjectId: 'linkml', criterionId: 'rtauth', status: 'none', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.linkml', subjectId: 'linkml', criterionId: 'proj', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.linkml', subjectId: 'linkml', criterionId: 'loss', status: 'partial', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.typedb', subjectId: 'typedb', criterionId: 'types', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.typedb', subjectId: 'typedb', criterionId: 'nary', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.typedb', subjectId: 'typedb', criterionId: 'action', status: 'indirect', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.typedb', subjectId: 'typedb', criterionId: 'rtauth', status: 'none', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.typedb', subjectId: 'typedb', criterionId: 'proj', status: 'partial', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.typedb', subjectId: 'typedb', criterionId: 'loss', status: 'none', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.fluree', subjectId: 'fluree', criterionId: 'types', status: 'native', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.fluree', subjectId: 'fluree', criterionId: 'nary', status: 'indirect', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.fluree', subjectId: 'fluree', criterionId: 'action', status: 'indirect', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.fluree', subjectId: 'fluree', criterionId: 'rtauth', status: 'partial', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.fluree', subjectId: 'fluree', criterionId: 'proj', status: 'partial', evidenceRefs: ['research-oac-6way'] },
        { subjectRid: 'ri.ontology.yataverse.position-map-subject.fluree', subjectId: 'fluree', criterionId: 'loss', status: 'none', evidenceRefs: ['research-oac-6way'] },
      ],
    },
  ],
  designDecision: positionMapDesignDecision,
  designDecisions: [positionMapResourceIdKeyDecision],
  viewerAdapters: [
    { id: 'react-deck-gl', consumes: 'position-map/v1 JSON', outputs: ['Deck.gl ScatterplotLayer data', 'selected subject inspector model', 'axis-set and lifecycle filter controls'], notes: ['AWAI-4234 renders normalized x/y and accepted/proposed rings; WebGL remains outside this pure schema.'] },
    { id: 'static-svg', consumes: 'position-map/v1 JSON', outputs: ['SVG viewport', 'accessible subject labels'], notes: ['Fallback and deterministic fixture renderer.'] },
    { id: 'json', consumes: 'position-map/v1 JSON', outputs: ['validated canonical object'], notes: ['Read-only interchange form.'] },
  ],
  authority: 'assessment-only',
  proposalOnly: true,
  grantsAuthority: false,
});

export type PositionMapAdapterPoint = {
  rid: string;
  subjectRid: string;
  axisSetRid: string;
  targetOntologyRid?: string;
  subjectId: string;
  label: string;
  lifecycle: PositionMapLifecycle;
  x: number;
  y: number;
  coordinateKind: PositionMapCoordinateKind;
  evidenceRefs: string[];
  uncertainty?: number;
};

function resolveAxisSet(map: PositionMap, axisSetRef: string): PositionMapAxisSet {
  const axisSet = map.axisSets.find((candidate) => candidate.rid === axisSetRef || candidate.id === axisSetRef);
  if (!axisSet) throw new Error(`unknown axis set '${axisSetRef}'`);
  return axisSet;
}

function subjectPositionsFor(subject: PositionMapSubject, axisSet: PositionMapAxisSet) {
  return subject.positions[axisSet.rid] ?? subject.positions[axisSet.id];
}

export const POSITION_MAP_CATALOG: readonly PositionMap[] = [canonicalPositionMap];

export type PositionMapCatalogEntry = {
  rid: string;
  mapId: string;
  title: string;
  label: string;
  defaultAxisSetRid: string;
  schema: typeof POSITION_MAP_SCHEMA;
  subjectCount: number;
  axisSetCount: number;
  basisRefs: string[];
  designDecisions: { decisionId: string; chosenOptionId: string; requiresOwner: boolean; inputsDigest: string; totals: { optionId: string; total: number }[] }[];
};

export function positionMapCatalogEntry(map: PositionMap): PositionMapCatalogEntry {
  const decisions = [map.designDecision, ...(map.designDecisions ?? [])];
  return {
    rid: map.rid, mapId: map.mapId, title: map.title, label: map.title,
    defaultAxisSetRid: map.defaultAxisSetRid ?? map.axisSets.find((a) => a.id === map.defaultAxisSetId)?.rid ?? map.defaultAxisSetId,
    schema: map.schema, subjectCount: map.subjects.length, axisSetCount: map.axisSets.length,
    basisRefs: [...map.basisRefs],
    designDecisions: decisions.map((d) => ({ decisionId: d.decisionId, chosenOptionId: d.chosenOptionId, requiresOwner: d.requiresOwner, inputsDigest: d.inputsDigest, totals: d.totals })),
  };
}

export type PositionMapDetailResult =
  | { status: 200; body: Record<string, unknown> }
  | { status: 400; error: string; detail: string }
  | { status: 404; error: string; detail: string };

export function getPositionMapDetail(ref: string, opts?: { axisSetRef?: string; axisSetRid?: string; basis?: string }): PositionMapDetailResult {
  if (typeof ref !== 'string' || ref.trim() === '') return { status: 400, error: 'invalid-rid', detail: 'rid is required' };
  const trimmed = ref.trim();
  const bySlug = POSITION_MAP_CATALOG.find((m) => m.mapId === trimmed);
  const map = isPositionMapRid(trimmed) ? POSITION_MAP_CATALOG.find((m) => m.rid === trimmed) : bySlug;
  if (!map) {
    if (!isPositionMapRid(trimmed) && !bySlug) return { status: 400, error: 'invalid-rid', detail: 'expected a Palantir RID (ri.ontology.yataverse.position-map.<slug>) or the compat mapId slug' };
    return { status: 404, error: 'position-map-not-found', detail: `unknown position map '${trimmed}'` };
  }
  if (opts?.basis !== undefined) {
    if (isPositionMapRid(opts.basis)) return { status: 400, error: 'basis-must-not-be-rid', detail: 'basis names a separate CID or basis ref, never a RID (5-identity separation)' };
    if (!map.basisRefs.includes(opts.basis)) return { status: 400, error: 'unknown-basis', detail: `basis '${opts.basis}' is not in this map basisRefs` };
  }
  const axisSetRef = opts?.axisSetRef ?? opts?.axisSetRid ?? map.defaultAxisSetRid ?? map.defaultAxisSetId;
  let projection: ReturnType<typeof positionMapProjection>;
  try { projection = positionMapProjection(map, axisSetRef); }
  catch (e) { return { status: 400, error: 'unknown-axis-set', detail: e instanceof Error ? e.message : String(e) }; }
  const decisions = [map.designDecision, ...(map.designDecisions ?? [])].map((d) => d.decisionId === POSITION_MAP_RESOURCE_ID_KEY_DECISION_ID ? { ...d, recomputed: recomputePositionMapResourceIdKeyDecision(d) } : { ...d, recomputed: recomputePositionMapDesignDecision(d) });
  return { status: 200, body: { ok: true, schema: map.schema, version: map.version, rid: map.rid, mapId: map.mapId, title: map.title, label: map.title, scope: map.scope, basisRefs: map.basisRefs, defaultAxisSetRid: map.defaultAxisSetRid ?? projection.axisSet.rid, axisSet: projection.axisSet, axes: map.axes, axisSets: map.axisSets, projection: { xAxis: projection.xAxis, yAxis: projection.yAxis, axisSet: projection.axisSet, points: projection.points }, subjects: map.subjects, deltaVectors: map.deltaVectors, evaluationMatrices: map.evaluationMatrices, evidence: map.evidence, designDecision: map.designDecision, designDecisions: decisions, viewerAdapters: map.viewerAdapters, authority: map.authority, proposalOnly: map.proposalOnly, grantsAuthority: map.grantsAuthority } };
}

export function projectPositionMapForDeck(map: PositionMap, axisSetRef: string = map.defaultAxisSetRid ?? map.defaultAxisSetId, lifecycle?: PositionMapLifecycle): PositionMapAdapterPoint[] {
  const axisSet = resolveAxisSet(map, axisSetRef);
  return map.subjects.flatMap((subject) => {
    const positions = subjectPositionsFor(subject, axisSet);
    if (!positions) return [];
    return POSITION_MAP_LIFECYCLES.filter((entry) => !lifecycle || entry === lifecycle).flatMap((entry) => {
      const coordinate = positions[entry];
      if (!coordinate) return [];
      return [{
        rid: subject.rid,
        subjectRid: subject.rid,
        axisSetRid: axisSet.rid,
        ...(subject.targetOntologyRid !== undefined ? { targetOntologyRid: subject.targetOntologyRid } : {}),
        subjectId: subject.id, label: subject.label, lifecycle: entry, x: coordinate.x, y: coordinate.y, coordinateKind: coordinate.kind, evidenceRefs: coordinate.evidenceRefs,
        ...(coordinate.uncertainty !== undefined ? { uncertainty: coordinate.uncertainty } : {}),
      }];
    });
  });
}

export function positionMapProjection(map: PositionMap, axisSetRef: string = map.defaultAxisSetRid ?? map.defaultAxisSetId): { xAxis: PositionMapAxis; yAxis: PositionMapAxis; axisSet: PositionMapAxisSet; points: PositionMapAdapterPoint[] } {
  const axisSet = resolveAxisSet(map, axisSetRef);
  const xAxis = map.axes.find((axis) => axis.id === axisSet.xAxisId)!;
  const yAxis = map.axes.find((axis) => axis.id === axisSet.yAxisId)!;
  return { xAxis, yAxis, axisSet, points: projectPositionMapForDeck(map, axisSet.rid) };
}
