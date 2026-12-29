#!/usr/bin/env node
// Keshiki Track 1 Validation & Receipt CLI (codex:AWAI-4769 / parent AWAI-4766 / item:1667).
//
// Validates the canonical keshiki schema + DAG-CBOR snapshot, runs all 5 read-only
// Palantir-dialect Ontology SQL queries twice for byte-identical SHA-256 determinism,
// verifies fail-closed visibility and write refusal, and writes/checks
// docs/evidence/keshiki-sql-20261229/receipt.json.
//
// Usage:
//   node scripts/keshiki-sql-check.mts --mode validate-only
//   node scripts/keshiki-sql-check.mts --mode dry-run
//   node scripts/keshiki-sql-check.mts --check
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeSql, SqlError } from '../src/ontology-sql.mts';
import {
  KESHIKI_DDL_SHA256,
  KESHIKI_GUARDRAILS,
  KESHIKI_SCHEMA_VERSION,
  canonicalJsonStringify,
  sha256Prefixed,
} from '../src/ontology/keshiki-schema.mts';
import { KESHIKI_SYNTHETIC_FIXTURE } from '../src/keshiki/fixture.mts';
import {
  KESHIKI_QUERY_IDS,
  buildKeshikiSqlSnapshot,
  computeKeshikiQueriesOutputSha256,
  evaluateKeshikiSqlQueries,
  type KeshikiSqlQuerySummary,
} from '../src/keshiki/sql.mts';
import {
  POSITION_MAP_CRITERIA_POLICY_BLOB,
  POSITION_MAP_CRITERIA_POLICY_SHA256,
  POSITION_MAP_CRITERIA_SET_ID,
  canonicalDesignCriteria,
  recomputeDesignDecisionFor,
  type PositionMapDesignDecision,
  type PositionMapDesignDecisionOption,
  type PositionMapDesignDecisionScore,
} from '../ontology/position-map/position-map.mts';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
export const DEFAULT_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/keshiki-sql-20261229');
export const DEFAULT_RECEIPT_PATH = path.join(DEFAULT_EVIDENCE_DIR, 'receipt.json');

export const KESHIKI_DECISION_ID = 'yataverse.keshiki.ontology-sql' as const;
export const KESHIKI_SCOPE = 'codex:AWAI-4769' as const;
export const KESHIKI_PARENT_ISSUE = 'AWAI-4766' as const;
export const KESHIKI_TASK_ISSUE = 'AWAI-4769' as const;
export const KESHIKI_BOT_ITEM = 1667 as const;
export const KESHIKI_RECEIPT_GENERATED_AT = '2026-12-29T00:00:00.000Z' as const;

export const KESHIKI_OPTION_A = 'a-independent-dapp-keshiki-gad-murakumo-l0-additive' as const;
export const KESHIKI_OPTION_B = 'b-extend-chikyu-kukan-directly' as const;
export const KESHIKI_OPTION_C = 'c-revive-legacy-maps-runpod-k8s-risingwave' as const;

const NO_GATE = {
  physicalPresence: false,
  legalOrContract: false,
  realMoney: false,
  thirdPartyImpact: false,
} as const;

const CRITERIA = [
  'verified-goal-throughput',
  'reversibility',
  'canonical-source-alignment',
  'impact-containment',
  'operational-simplicity',
  'cost-performance',
] as const;

const DESIGN_OPTIONS: PositionMapDesignDecisionOption[] = [
  {
    id: KESHIKI_OPTION_A,
    title: 'Independent dapp:keshiki using gad/Murakumo and additive Yataverse Ontology SQL L0 GlobeView overlay (new files only in Wave 1)',
    gate: { features: { ...NO_GATE } },
  },
  {
    id: KESHIKI_OPTION_B,
    title: 'Extend existing dapp:chikyu-kukan directly, tightly coupling structured records with imagery/raster processing',
    gate: { features: { ...NO_GATE } },
  },
  {
    id: KESHIKI_OPTION_C,
    title: 'Revive legacy app-itonami-maps RunPod + Kubernetes + RisingWave stack (conflicts with ADR-0011 and zero-DO policy)',
    gate: { features: { ...NO_GATE } },
  },
];

const DESIGN_SCORES: Record<string, Record<string, number>> = {
  [KESHIKI_OPTION_A]: {
    'verified-goal-throughput': 9,
    reversibility: 10,
    'canonical-source-alignment': 9,
    'impact-containment': 9,
    'operational-simplicity': 7,
    'cost-performance': 10,
  },
  [KESHIKI_OPTION_B]: {
    'verified-goal-throughput': 7,
    reversibility: 6,
    'canonical-source-alignment': 7,
    'impact-containment': 6,
    'operational-simplicity': 6,
    'cost-performance': 8,
  },
  [KESHIKI_OPTION_C]: {
    'verified-goal-throughput': 5,
    reversibility: 5,
    'canonical-source-alignment': 4,
    'impact-containment': 5,
    'operational-simplicity': 3,
    'cost-performance': 4,
  },
};

const DESIGN_EVIDENCE: Record<string, readonly string[]> = {
  [KESHIKI_OPTION_A]: [
    'Delivers 6 imagery ObjectTypes, 5 Palantir-dialect saved queries, Tokyo Bay/Haneda fixture, CLI, and negative controls in one additive PR',
    'New files only with zero edits to existing code; single revert removes the entire slice cleanly',
    'Mirrors canonical Kensho (AWAI-4722), Senzai (AWAI-4758), and L0 cosmic-scale (AWAI-4749) Ontology SQL / DAG-CBOR patterns',
    'Enforces fail-closed visibility, hypothesis-only epistemic boundary, strict street-view PII gate, L0-only LOD, and zero Durable Objects/R2',
    'Pure erasable .mts running directly on Node 22/24/26 with zero new dependencies while keeping 6-dot runtime decoupled',
    'Zero marginal runtime cost; read-only B2-compatible snapshot projection using owned gad/Murakumo capacity',
  ],
  [KESHIKI_OPTION_B]: [
    'Faster short-term wiring into chikyu-kukan but couples raster/imagery evolution to core structured geography',
    'Harder rollback because changes modify existing chikyu-kukan schemas and queries in place',
    'Partially reuses Yataverse Ontology SQL while blurring domain boundaries between structured POI and imagery hypotheses',
    'Larger blast radius across existing chikyu-kukan consumers and GlobeView layers',
    'Lower initial module count but higher ongoing coupling between imagery pipelines and static geospatial catalogs',
    'Uses owned infrastructure, though unnecessary churn increases maintenance and CI cost',
  ],
  [KESHIKI_OPTION_C]: [
    'Heavy infrastructure bootstrap delays verified Wave 1 imagery ontology outcomes',
    'Stateful RunPod/K8s/RisingWave components complicate clean rollback',
    'Conflicts with ADR-0011 Awai VM-first, zero-DO, and canonical pure .mts Ontology SQL architecture',
    'Expands operational and security surface across external GPU clusters and streaming brokers',
    'High operational complexity maintaining Kubernetes, RisingWave, and RunPod deployments',
    'Recurring paid GPU/cloud cluster cost compared to $0 marginal local/B2 snapshot design',
  ],
};

export function buildKeshikiDesignDecision(): PositionMapDesignDecision {
  const criteria = canonicalDesignCriteria();
  const scores: PositionMapDesignDecisionScore[] = [];
  for (const option of DESIGN_OPTIONS) {
    for (let i = 0; i < CRITERIA.length; i += 1) {
      const criterionId = CRITERIA[i];
      scores.push({
        optionId: option.id,
        criterionId,
        score: DESIGN_SCORES[option.id][criterionId],
        evidence: [DESIGN_EVIDENCE[option.id][i]],
      });
    }
  }
  const draft: PositionMapDesignDecision = {
    decisionId: KESHIKI_DECISION_ID,
    question: 'Which architecture should stand up Keshiki Track 1 imagery Ontology SQL schema, L0 GlobeView overlay, saved queries, and negative controls in app-itonami-yataverse?',
    scope: KESHIKI_SCOPE,
    criteriaSetId: POSITION_MAP_CRITERIA_SET_ID,
    criteriaSetVersion: '2026-12-18.2',
    criteria,
    options: DESIGN_OPTIONS,
    scores,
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
    observedAt: KESHIKI_RECEIPT_GENERATED_AT,
    inputsDigest: '',
    policyRef: {
      repository: 'com-junkawasaki/west-manifest',
      path: 'docs/process-cycle/ontology/design-decision-policy.mts',
      revision: 'origin/main',
      blobSha: POSITION_MAP_CRITERIA_POLICY_BLOB,
      sha256: POSITION_MAP_CRITERIA_POLICY_SHA256,
    },
  };
  const computed = recomputeDesignDecisionFor(draft, {
    decisionId: KESHIKI_DECISION_ID,
    scope: KESHIKI_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? KESHIKI_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export function recomputeKeshikiDesignDecision(decision: PositionMapDesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: KESHIKI_DECISION_ID,
    scope: KESHIKI_SCOPE,
  });
}

export interface KeshikiReceiptQueryEntry {
  queryId: string;
  rowCount: number;
  scannedRows: number;
  readOnly: boolean;
  columns: readonly string[];
  outputSha256: string;
  sampleRows: readonly Record<string, unknown>[];
}

export interface KeshikiReceipt {
  schemaVersion: typeof KESHIKI_SCHEMA_VERSION;
  scope: typeof KESHIKI_SCOPE;
  parentIssue: typeof KESHIKI_PARENT_ISSUE;
  taskIssue: typeof KESHIKI_TASK_ISSUE;
  botItem: typeof KESHIKI_BOT_ITEM;
  generatedAt: typeof KESHIKI_RECEIPT_GENERATED_AT;
  fixture: {
    label: string;
    dataOrigin: string;
    isFixture: true;
    liveTelemetry: false;
    scaleLevel: string;
  };
  schemaDdlSha256: string;
  basisCid: string;
  carSha256: string;
  queriesOutputSha256: string;
  guardrails: typeof KESHIKI_GUARDRAILS;
  counts: {
    sourceAudits: number;
    scenes: number;
    detectedObjects: number;
    changeDeltas: number;
    reconstructions: number;
    entityLinks: number;
    unmeasuredCloudCoverScenes: number;
    unmeasuredConfidenceObjects: number;
    unmeasuredSpectralDeltas: number;
    queryCount: number;
  };
  queries: readonly KeshikiReceiptQueryEntry[];
  checks: {
    deterministicTwice: boolean;
    emptyAllowedSourcesAllZero: boolean;
    writeRefusedVerified: boolean;
  };
  designDecision: PositionMapDesignDecision;
  receiptSha256: string;
}

function summarizeQuery(summary: KeshikiSqlQuerySummary): KeshikiReceiptQueryEntry {
  return {
    queryId: summary.queryId,
    rowCount: summary.rowCount,
    scannedRows: summary.scannedRows,
    readOnly: summary.readOnly,
    columns: summary.columns,
    outputSha256: summary.outputSha256,
    sampleRows: summary.rows.slice(0, 3),
  };
}

export function buildKeshikiReceipt(): KeshikiReceipt {
  const bundle = KESHIKI_SYNTHETIC_FIXTURE.bundle;
  const snapshot = buildKeshikiSqlSnapshot(bundle, { id: 'keshiki-tokyo-bay-haneda-fixture-v1' });

  const run1 = evaluateKeshikiSqlQueries(snapshot.verified, { allowedSources: snapshot.allowedSources });
  const run2 = evaluateKeshikiSqlQueries(snapshot.verified, { allowedSources: snapshot.allowedSources });
  const digest1 = computeKeshikiQueriesOutputSha256(run1);
  const digest2 = computeKeshikiQueriesOutputSha256(run2);
  const canonical1 = canonicalJsonStringify(run1);
  const canonical2 = canonicalJsonStringify(run2);
  if (digest1 !== digest2 || canonical1 !== canonical2) {
    throw new Error(`Non-deterministic SQL output detected: ${digest1} !== ${digest2}`);
  }

  const denied = evaluateKeshikiSqlQueries(snapshot.verified, { allowedSources: [] });
  const emptyAllowedSourcesAllZero = denied.length === KESHIKI_QUERY_IDS.length
    && denied.every((entry) => entry.rowCount === 0);
  if (!emptyAllowedSourcesAllZero) {
    throw new Error('Fail-closed allowedSources=[] check failed: expected 0 rows on all queries');
  }

  const writeStatements = [
    "DELETE FROM DetectedObjectHypothesis WHERE objectId = 'obj-oi-vessel-01'",
    "UPDATE DetectedObjectHypothesis SET epistemicStatus = 'observed'",
    "INSERT INTO ImageryToEntityLink VALUES ('x')",
    'CREATE TABLE evil (id STRING)',
    'DROP TABLE ImagerySceneObservation',
  ];
  let writeRefusedVerified = true;
  for (const sql of writeStatements) {
    let refused = false;
    try {
      executeSql(snapshot.verified, sql, { allowedSources: snapshot.allowedSources });
    } catch (err) {
      if (err instanceof SqlError && err.code === 'sql-write-refused') {
        refused = true;
      } else {
        throw err;
      }
    }
    if (!refused) {
      writeRefusedVerified = false;
      throw new Error(`Write/DDL statement was not refused: ${sql}`);
    }
  }

  const designDecision = buildKeshikiDesignDecision();
  const body = {
    schemaVersion: KESHIKI_SCHEMA_VERSION,
    scope: KESHIKI_SCOPE,
    parentIssue: KESHIKI_PARENT_ISSUE,
    taskIssue: KESHIKI_TASK_ISSUE,
    botItem: KESHIKI_BOT_ITEM,
    generatedAt: KESHIKI_RECEIPT_GENERATED_AT,
    fixture: {
      label: KESHIKI_SYNTHETIC_FIXTURE.label,
      dataOrigin: KESHIKI_SYNTHETIC_FIXTURE.dataOrigin,
      isFixture: KESHIKI_SYNTHETIC_FIXTURE.isFixture,
      liveTelemetry: KESHIKI_SYNTHETIC_FIXTURE.liveTelemetry,
      scaleLevel: KESHIKI_SYNTHETIC_FIXTURE.scaleLevel,
    },
    schemaDdlSha256: KESHIKI_DDL_SHA256,
    basisCid: snapshot.basisCid,
    carSha256: snapshot.carSha256,
    queriesOutputSha256: digest1,
    guardrails: KESHIKI_GUARDRAILS,
    counts: {
      sourceAudits: bundle.sourceAudits.length,
      scenes: bundle.scenes.length,
      detectedObjects: bundle.detectedObjects.length,
      changeDeltas: bundle.changeDeltas.length,
      reconstructions: bundle.reconstructions.length,
      entityLinks: bundle.entityLinks.length,
      unmeasuredCloudCoverScenes: bundle.scenes.filter((s) => s.cloudCoverPct === null).length,
      unmeasuredConfidenceObjects: bundle.detectedObjects.filter((o) => o.confidence === null).length,
      unmeasuredSpectralDeltas: bundle.changeDeltas.filter((d) => (
        d.spectralDeltaNdvi === null || d.spectralDeltaNdbi === null || d.spectralDeltaNdwi === null
      )).length,
      queryCount: run1.length,
    },
    queries: run1.map(summarizeQuery),
    checks: {
      deterministicTwice: true,
      emptyAllowedSourcesAllZero,
      writeRefusedVerified,
    },
    designDecision,
  };

  return {
    ...body,
    receiptSha256: sha256Prefixed(canonicalJsonStringify(body)),
  };
}

function parseCliArgs(argv: string[]): { mode: string; check: boolean; receiptPath: string } {
  let mode = 'validate-only';
  let check = false;
  let receiptPath = DEFAULT_RECEIPT_PATH;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--mode') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) throw new Error('Missing value for --mode');
      mode = next;
      i += 1;
    } else if (arg === '--check') {
      check = true;
    } else if (arg === '--receipt') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) throw new Error('Missing value for --receipt');
      receiptPath = path.resolve(next);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { mode, check, receiptPath };
}

function main(): void {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.check && args.mode !== 'validate-only' && args.mode !== 'dry-run') {
    throw new Error(`Unsupported --mode "${args.mode}". Allowed: validate-only, dry-run`);
  }

  const receipt = buildKeshikiReceipt();
  const serialized = `${JSON.stringify(receipt, null, 2)}\n`;

  if (args.check) {
    if (!existsSync(args.receiptPath)) {
      throw new Error(`Receipt file missing: ${args.receiptPath}`);
    }
    const existing = readFileSync(args.receiptPath, 'utf8');
    const parsed = JSON.parse(existing) as { receiptSha256?: string };
    if (existing !== serialized || parsed.receiptSha256 !== receipt.receiptSha256) {
      throw new Error(`Receipt drift detected at ${args.receiptPath} (expected ${receipt.receiptSha256}, got ${parsed.receiptSha256 ?? 'missing'})`);
    }
    console.log(JSON.stringify({
      ok: true,
      mode: 'check',
      receiptPath: path.relative(REPO_ROOT, args.receiptPath),
      schemaDdlSha256: receipt.schemaDdlSha256,
      basisCid: receipt.basisCid,
      queriesOutputSha256: receipt.queriesOutputSha256,
      receiptSha256: receipt.receiptSha256,
      checks: receipt.checks,
    }, null, 2));
    return;
  }

  if (args.mode === 'validate-only') {
    mkdirSync(path.dirname(args.receiptPath), { recursive: true });
    writeFileSync(args.receiptPath, serialized, 'utf8');
  }

  console.log(JSON.stringify({
    ok: true,
    mode: args.mode,
    wroteReceipt: args.mode === 'validate-only',
    receiptPath: path.relative(REPO_ROOT, args.receiptPath),
    schemaDdlSha256: receipt.schemaDdlSha256,
    basisCid: receipt.basisCid,
    carSha256: receipt.carSha256,
    queriesOutputSha256: receipt.queriesOutputSha256,
    receiptSha256: receipt.receiptSha256,
    counts: receipt.counts,
    checks: receipt.checks,
    designDecision: {
      decisionId: receipt.designDecision.decisionId,
      chosenOptionId: receipt.designDecision.chosenOptionId,
      requiresOwner: receipt.designDecision.requiresOwner,
      totals: receipt.designDecision.totals,
    },
  }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
