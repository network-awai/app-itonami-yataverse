#!/usr/bin/env node
// Senzai Track 1 Validation & Receipt CLI (codex:AWAI-4758 / parent AWAI-4756 / item:1663).
//
// Validates the canonical latent-entity schema + DAG-CBOR snapshot, runs all 5 read-only
// Palantir-dialect Ontology SQL queries twice for byte-identical SHA-256 determinism,
// verifies fail-closed visibility and write refusal, and writes/checks
// docs/evidence/latent-entity-sql-20261229/receipt.json.
//
// Usage:
//   node scripts/latent-entity-sql-check.mts --mode validate-only
//   node scripts/latent-entity-sql-check.mts --mode dry-run
//   node scripts/latent-entity-sql-check.mts --check
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeSql, SqlError } from '../src/ontology-sql.mts';
import {
  LATENT_ENTITY_DDL_SHA256,
  LATENT_ENTITY_GUARDRAILS,
  LATENT_ENTITY_SCHEMA_VERSION,
  canonicalJsonStringify,
  sha256Prefixed,
} from '../src/ontology/latent-entity-schema.mts';
import { LATENT_ENTITY_SYNTHETIC_FIXTURE } from '../src/latent-entity/fixture.mts';
import {
  LATENT_ENTITY_QUERY_IDS,
  buildLatentEntitySqlSnapshot,
  computeLatentQueriesOutputSha256,
  evaluateLatentEntitySqlQueries,
  type LatentEntitySqlQuerySummary,
} from '../src/latent-entity/sql.mts';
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
export const DEFAULT_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/latent-entity-sql-20261229');
export const DEFAULT_RECEIPT_PATH = path.join(DEFAULT_EVIDENCE_DIR, 'receipt.json');

export const LATENT_ENTITY_DECISION_ID = 'yataverse.senzai.latent-entity-sql' as const;
export const LATENT_ENTITY_SCOPE = 'codex:AWAI-4758' as const;
export const LATENT_ENTITY_PARENT_ISSUE = 'AWAI-4756' as const;
export const LATENT_ENTITY_TASK_ISSUE = 'AWAI-4758' as const;
export const LATENT_ENTITY_BOT_ITEM = 1663 as const;
export const LATENT_ENTITY_RECEIPT_GENERATED_AT = '2026-12-29T00:00:00.000Z' as const;

export const LATENT_ENTITY_OPTION_A = 'a-ripo-kensho-world-twin-additive-slices' as const;
export const LATENT_ENTITY_OPTION_B = 'b-monolithic-new-repo-and-python-ml' as const;
export const LATENT_ENTITY_OPTION_C = 'c-llm-only-murakumo-latent-inference' as const;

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
    id: LATENT_ENTITY_OPTION_A,
    title: 'Additive Yataverse Ontology SQL latent-entity schema, L0 scale-gated projection, deterministic synthetic fixture, and negative-control suite reusing Kensho/World-Twin patterns',
    gate: { features: { ...NO_GATE } },
  },
  {
    id: LATENT_ENTITY_OPTION_C,
    title: 'LLM-only Murakumo latent inference without deterministic Ontology SQL schema or RIPO negative controls',
    gate: { features: { ...NO_GATE } },
  },
  {
    id: LATENT_ENTITY_OPTION_B,
    title: 'Monolithic new repository with unverified Python ML runtime dependencies (KOTOBA-262 conflict)',
    gate: { features: { ...NO_GATE } },
  },
];

const DESIGN_SCORES: Record<string, Record<string, number>> = {
  [LATENT_ENTITY_OPTION_A]: {
    'verified-goal-throughput': 9,
    reversibility: 10,
    'canonical-source-alignment': 9,
    'impact-containment': 9,
    'operational-simplicity': 8,
    'cost-performance': 10,
  },
  [LATENT_ENTITY_OPTION_C]: {
    'verified-goal-throughput': 4,
    reversibility: 9,
    'canonical-source-alignment': 6,
    'impact-containment': 8,
    'operational-simplicity': 9,
    'cost-performance': 9,
  },
  [LATENT_ENTITY_OPTION_B]: {
    'verified-goal-throughput': 5,
    reversibility: 7,
    'canonical-source-alignment': 4,
    'impact-containment': 8,
    'operational-simplicity': 3,
    'cost-performance': 6,
  },
};

const DESIGN_EVIDENCE: Record<string, readonly string[]> = {
  [LATENT_ENTITY_OPTION_A]: [
    'Delivers 5 ObjectTypes, 5 Palantir-dialect saved queries, deterministic fixture, CLI, and negative controls in one additive PR',
    'New files only with zero edits to existing code; single revert removes the entire slice cleanly',
    'Mirrors canonical Kensho (AWAI-4722) and L0 cosmic-scale (AWAI-4749) Ontology SQL / DAG-CBOR patterns',
    'Enforces fail-closed visibility, hypothesis-only epistemic boundary, L0-only gate, zero PII, and zero Durable Objects/R2',
    'Pure erasable .mts running directly on Node 22/24/26 with zero new dependencies',
    'Zero marginal runtime cost; read-only B2-compatible snapshot projection with deterministic SHA-256 receipts',
  ],
  [LATENT_ENTITY_OPTION_C]: [
    'Unverifiable numeric claims and no RIPO negative controls lower verified goal throughput',
    'Easy to discard outputs later without migration burden',
    'Partially reuses local Murakumo but omits canonical Ontology SQL contracts',
    'Still reversible and read-only, though risk of hallucinated promotion to observed exists without validators',
    'Minimal initial code surface before validation requirements emerge',
    'Uses $0 marginal local Murakumo capacity',
  ],
  [LATENT_ENTITY_OPTION_B]: [
    'Slow bootstrap across new repo tooling delays verified Wave 1 outcomes',
    'Separate repository can be archived, but introduces cross-repo coordination overhead',
    'Diverges from canonical Yataverse Ontology SQL and introduces unverified Python ML dependencies (KOTOBA-262)',
    'Isolated repo limits blast radius on existing services',
    'Heavy operational overhead for Python environments and new CI pipelines',
    'Higher maintenance and compute overhead compared to pure Node .mts',
  ],
};

export function buildLatentEntityDesignDecision(): PositionMapDesignDecision {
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
    decisionId: LATENT_ENTITY_DECISION_ID,
    question: 'Which architecture should stand up Senzai Track 1 latent-entity Ontology SQL schema, L0 projection, saved queries, and negative controls in app-itonami-yataverse?',
    scope: LATENT_ENTITY_SCOPE,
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
    observedAt: LATENT_ENTITY_RECEIPT_GENERATED_AT,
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
    decisionId: LATENT_ENTITY_DECISION_ID,
    scope: LATENT_ENTITY_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? LATENT_ENTITY_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export function recomputeLatentEntityDesignDecision(decision: PositionMapDesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: LATENT_ENTITY_DECISION_ID,
    scope: LATENT_ENTITY_SCOPE,
  });
}

export interface LatentEntityReceiptQueryEntry {
  queryId: string;
  rowCount: number;
  scannedRows: number;
  readOnly: boolean;
  columns: readonly string[];
  outputSha256: string;
  sampleRows: readonly Record<string, unknown>[];
}

export interface LatentEntityReceipt {
  schemaVersion: typeof LATENT_ENTITY_SCHEMA_VERSION;
  scope: typeof LATENT_ENTITY_SCOPE;
  parentIssue: typeof LATENT_ENTITY_PARENT_ISSUE;
  taskIssue: typeof LATENT_ENTITY_TASK_ISSUE;
  botItem: typeof LATENT_ENTITY_BOT_ITEM;
  generatedAt: typeof LATENT_ENTITY_RECEIPT_GENERATED_AT;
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
  guardrails: typeof LATENT_ENTITY_GUARDRAILS;
  counts: {
    proxySeries: number;
    hypotheses: number;
    loadings: number;
    entityLinks: number;
    lineageAssertions: number;
    unmeasuredProxySeries: number;
    splitAssertions: number;
    mergeAssertions: number;
    queryCount: number;
  };
  queries: readonly LatentEntityReceiptQueryEntry[];
  checks: {
    deterministicTwice: boolean;
    emptyAllowedSourcesAllZero: boolean;
    writeRefusedVerified: boolean;
  };
  designDecision: PositionMapDesignDecision;
  receiptSha256: string;
}

function summarizeQuery(summary: LatentEntitySqlQuerySummary): LatentEntityReceiptQueryEntry {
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

export function buildLatentEntityReceipt(): LatentEntityReceipt {
  const bundle = LATENT_ENTITY_SYNTHETIC_FIXTURE.bundle;
  const snapshot = buildLatentEntitySqlSnapshot(bundle, { id: 'senzai-latent-entity-fixture-v1' });

  const run1 = evaluateLatentEntitySqlQueries(snapshot.verified, { allowedSources: snapshot.allowedSources });
  const run2 = evaluateLatentEntitySqlQueries(snapshot.verified, { allowedSources: snapshot.allowedSources });
  const digest1 = computeLatentQueriesOutputSha256(run1);
  const digest2 = computeLatentQueriesOutputSha256(run2);
  const canonical1 = canonicalJsonStringify(run1);
  const canonical2 = canonicalJsonStringify(run2);
  if (digest1 !== digest2 || canonical1 !== canonical2) {
    throw new Error(`Non-deterministic SQL output detected: ${digest1} !== ${digest2}`);
  }

  const denied = evaluateLatentEntitySqlQueries(snapshot.verified, { allowedSources: [] });
  const emptyAllowedSourcesAllZero = denied.length === LATENT_ENTITY_QUERY_IDS.length
    && denied.every((entry) => entry.rowCount === 0);
  if (!emptyAllowedSourcesAllZero) {
    throw new Error('Fail-closed allowedSources=[] check failed: expected 0 rows on all queries');
  }

  const writeStatements = [
    "DELETE FROM LatentEntityHypothesis WHERE latentId = 'lat-jp-q1-alpha'",
    "UPDATE LatentEntityHypothesis SET epistemicStatus = 'observed'",
    "INSERT INTO LatentToEntityLink VALUES ('x')",
    'CREATE TABLE evil (id STRING)',
    'DROP TABLE LatentEntityHypothesis',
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

  const designDecision = buildLatentEntityDesignDecision();
  const body = {
    schemaVersion: LATENT_ENTITY_SCHEMA_VERSION,
    scope: LATENT_ENTITY_SCOPE,
    parentIssue: LATENT_ENTITY_PARENT_ISSUE,
    taskIssue: LATENT_ENTITY_TASK_ISSUE,
    botItem: LATENT_ENTITY_BOT_ITEM,
    generatedAt: LATENT_ENTITY_RECEIPT_GENERATED_AT,
    fixture: {
      label: LATENT_ENTITY_SYNTHETIC_FIXTURE.label,
      dataOrigin: LATENT_ENTITY_SYNTHETIC_FIXTURE.dataOrigin,
      isFixture: LATENT_ENTITY_SYNTHETIC_FIXTURE.isFixture,
      liveTelemetry: LATENT_ENTITY_SYNTHETIC_FIXTURE.liveTelemetry,
      scaleLevel: LATENT_ENTITY_SYNTHETIC_FIXTURE.scaleLevel,
    },
    schemaDdlSha256: LATENT_ENTITY_DDL_SHA256,
    basisCid: snapshot.basisCid,
    carSha256: snapshot.carSha256,
    queriesOutputSha256: digest1,
    guardrails: LATENT_ENTITY_GUARDRAILS,
    counts: {
      proxySeries: bundle.proxySeries.length,
      hypotheses: bundle.hypotheses.length,
      loadings: bundle.loadings.length,
      entityLinks: bundle.entityLinks.length,
      lineageAssertions: bundle.lineageAssertions.length,
      unmeasuredProxySeries: bundle.proxySeries.filter((s) => s.value === null).length,
      splitAssertions: bundle.lineageAssertions.filter((a) => a.transitionKind === 'split').length,
      mergeAssertions: bundle.lineageAssertions.filter((a) => a.transitionKind === 'merge').length,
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

  const receipt = buildLatentEntityReceipt();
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
