#!/usr/bin/env node
// Senzai Wave 2C: Deterministic L0 3D GlobeView Overlay & DAG-CBOR/CARv2 Export CLI
// (codex:AWAI-4821 / parent AWAI-4756 / item:1718).
//
// Usage:
//   node scripts/senzai-l0-globe-export.mts --mode validate-only
//   node scripts/senzai-l0-globe-export.mts --mode dry-run
//   node scripts/senzai-l0-globe-export.mts --check
//   node scripts/senzai-l0-globe-export.mts --mode validate-only --evidence-dir <dir>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync as fflateGzipSync } from 'fflate';
import { CODEC_DAG_CBOR, cidFor, cidToBytes, rawCid } from '../src/cid.mts';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import { CarV2Reader, parseCarV2Header, packCarV2 } from '../src/snapshot-v2/carv2.mts';
import {
  LATENT_ENTITY_DDL_SHA256,
  canonicalJsonStringify,
  sha256Hex,
  sha256Prefixed,
} from '../src/ontology/latent-entity-schema.mts';
import {
  FIXTURE_RECORDED_AT,
  LATENT_ENTITY_SYNTHETIC_FIXTURE,
  buildLatentEntityFixtureBundle,
} from '../src/latent-entity/fixture.mts';
import {
  SENZAI_L0_FRAME_ID,
  SENZAI_L0_GUARDRAILS,
  SENZAI_L0_PROJECTION_SCHEMA,
  SENZAI_L0_SCALE_LEVEL,
  projectSenzaiL0Globe,
  validateSenzaiL0GlobeProjection,
} from '../ontology/geo-domains/senzai-l0-globe-projection.mts';
import {
  SENZAI_OVERLAY_SCHEMA_VERSION,
  buildSenzaiGlobeOverlay,
} from '../web/src/earth-map/senzai-latent-overlay.mts';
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
export const DEFAULT_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/senzai-l0-globe-20261229');
export const DEFAULT_RECEIPT_PATH = path.join(DEFAULT_EVIDENCE_DIR, 'receipt.json');
export const DEFAULT_README_PATH = path.join(DEFAULT_EVIDENCE_DIR, 'README.md');

export const SENZAI_L0_GLOBE_EXPORT_SCHEMA = 'awai.senzai.l0-globe-export.v1' as const;
export const SENZAI_L0_GLOBE_MANIFEST_SCHEMA = 'awai.senzai.l0-globe-carv2-manifest.v1' as const;
export const SENZAI_L0_GLOBE_SCOPE = 'codex:AWAI-4821' as const;
export const SENZAI_L0_GLOBE_PARENT_ISSUE = 'AWAI-4756' as const;
export const SENZAI_L0_GLOBE_TASK_ISSUE = 'AWAI-4821' as const;
export const SENZAI_L0_GLOBE_BOT_ITEM = 1718 as const;
export const SENZAI_L0_GLOBE_GENERATED_AT = FIXTURE_RECORDED_AT;
export const SENZAI_L0_GLOBE_MAX_GZIP_BYTES = 30 * 1024;

export const SENZAI_L0_DECISION_ID = 'yataverse.senzai.l0-globe-overlay' as const;
export const SENZAI_L0_OPTION_A = 'a-additive-l0-gated-overlay-and-carv2' as const;
export const SENZAI_L0_OPTION_B = 'b-edit-earthmapview-during-open-pr574' as const;
export const SENZAI_L0_OPTION_C = 'c-server-do-rendering-with-external-hosts' as const;

const LAZY_LOD_TEST_SCALES = Object.freeze([
  'L0-earth-surface',
  'L1-earth-moon',
  'L2-solar-system',
  'L3-milky-way',
  'L4-cosmos',
  'L1',
  'L2',
  'L3',
  'L4',
] as const);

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
    id: SENZAI_L0_OPTION_A,
    title: 'Additive L0-gated projection, browser-safe deck.gl overlay adapter, and deterministic DAG-CBOR/CARv2 shard export (new files only, PR #574 conflict-free)',
    gate: { features: { ...NO_GATE } },
  },
  {
    id: SENZAI_L0_OPTION_B,
    title: 'Direct edits to EarthMapView.tsx, l0-domain-shards-loader.mts, and domain-catalog.mts while PR #574 is open',
    gate: { features: { ...NO_GATE } },
  },
  {
    id: SENZAI_L0_OPTION_C,
    title: 'Server-side Durable Object rendering fetching external tile/map hosts',
    gate: { features: { ...NO_GATE } },
  },
];

const DESIGN_SCORES: Record<string, Record<string, number>> = {
  [SENZAI_L0_OPTION_A]: {
    'verified-goal-throughput': 9,
    reversibility: 10,
    'canonical-source-alignment': 9,
    'impact-containment': 10,
    'operational-simplicity': 9,
    'cost-performance': 10,
  },
  [SENZAI_L0_OPTION_B]: {
    'verified-goal-throughput': 5,
    reversibility: 6,
    'canonical-source-alignment': 7,
    'impact-containment': 3,
    'operational-simplicity': 5,
    'cost-performance': 9,
  },
  [SENZAI_L0_OPTION_C]: {
    'verified-goal-throughput': 3,
    reversibility: 5,
    'canonical-source-alignment': 2,
    'impact-containment': 2,
    'operational-simplicity': 3,
    'cost-performance': 3,
  },
};

const DESIGN_EVIDENCE: Record<string, readonly string[]> = {
  [SENZAI_L0_OPTION_A]: [
    'Ships L0 projection, browser-safe deck.gl/Object View/What-if overlay, CARv2 exporter, tests, and evidence in one PR',
    'New files only with zero existing file edits; single revert removes Wave 2C cleanly',
    'Reuses Wave 1 latent-entity-schema.mts, AWAI-4700 Ink & Washi tokens, and snapshot-v2/carv2.mts',
    'Avoids all merge conflicts with open PR #574 and enforces strict L0 lazy LOD + zero external hosts',
    'Pure erasable .mts running directly on Node 22/24/26 with zero new dependencies',
    'B2-compatible CARv2 shard export with zero Durable Objects, r2Used=false, and $0 marginal runtime',
  ],
  [SENZAI_L0_OPTION_B]: [
    'Merge conflicts with open PR #574 slow delivery and risk churn',
    'Tightly couples Wave 2C to active JUN-1893 edits on EarthMapView and generated files',
    'Registers directly in EarthMapView sooner, though PR #574 is still unmerged',
    'Direct collision with open PR #574 conflict fence',
    'Requires rebasing across 4700-line EarthMapView.tsx and generated bundles',
    'Still client-side with zero marginal runtime cost',
  ],
  [SENZAI_L0_OPTION_C]: [
    'Breaks standing architecture and blocks on infrastructure provisioning',
    'Introduces stateful Durable Objects violating zero-DO B2 storage policy',
    'Violates ADR/standing rules banning Durable Objects, R2, and external map hosts',
    'Expands network egress and secret surface unnecessarily',
    'Adds server deployment and external host monitoring burden',
    'Adds recurring runtime and egress cost',
  ],
};

export function buildSenzaiL0GlobeDesignDecision(): PositionMapDesignDecision {
  const criteria = canonicalDesignCriteria();
  const scores: PositionMapDesignDecisionScore[] = [];
  for (const option of DESIGN_OPTIONS) {
    for (let i = 0; i < CRITERIA.length; i += 1) {
      const criterionId = CRITERIA[i]!;
      scores.push({
        optionId: option.id,
        criterionId,
        score: DESIGN_SCORES[option.id]![criterionId]!,
        evidence: [DESIGN_EVIDENCE[option.id]![i]!],
      });
    }
  }
  const draft: PositionMapDesignDecision = {
    decisionId: SENZAI_L0_DECISION_ID,
    question: 'How should Senzai Wave 2C deliver L0 3D GlobeView latent-entity overlay and B2/CARv2 export while PR #574 is open?',
    scope: SENZAI_L0_GLOBE_SCOPE,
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
    observedAt: SENZAI_L0_GLOBE_GENERATED_AT,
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
    decisionId: SENZAI_L0_DECISION_ID,
    scope: SENZAI_L0_GLOBE_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? SENZAI_L0_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export function recomputeSenzaiL0GlobeDesignDecision(decision: PositionMapDesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: SENZAI_L0_DECISION_ID,
    scope: SENZAI_L0_GLOBE_SCOPE,
  });
}

function deterministicGzip(rawBytes: Uint8Array): Uint8Array {
  const buf = Buffer.from(fflateGzipSync(rawBytes, { level: 9, mtime: 0 }));
  if (buf.length >= 10) {
    buf[4] = 0;
    buf[5] = 0;
    buf[6] = 0;
    buf[7] = 0;
    buf[9] = 3;
  }
  return new Uint8Array(buf);
}

export interface LazyLodMatrixEntry {
  readonly activeScale: string;
  readonly active: boolean;
  readonly getBundleCalls: number;
  readonly layerCount: number;
  readonly computedNodes: number;
  readonly computedArcs: number;
}

export interface SenzaiL0GlobeReceipt {
  readonly exportSchema: typeof SENZAI_L0_GLOBE_EXPORT_SCHEMA;
  readonly manifestSchema: typeof SENZAI_L0_GLOBE_MANIFEST_SCHEMA;
  readonly projectionSchema: typeof SENZAI_L0_PROJECTION_SCHEMA;
  readonly overlaySchema: typeof SENZAI_OVERLAY_SCHEMA_VERSION;
  readonly scope: typeof SENZAI_L0_GLOBE_SCOPE;
  readonly parentIssue: typeof SENZAI_L0_GLOBE_PARENT_ISSUE;
  readonly taskIssue: typeof SENZAI_L0_GLOBE_TASK_ISSUE;
  readonly botItem: typeof SENZAI_L0_GLOBE_BOT_ITEM;
  readonly generatedAt: typeof SENZAI_L0_GLOBE_GENERATED_AT;
  readonly scaleLevel: typeof SENZAI_L0_SCALE_LEVEL;
  readonly frameId: typeof SENZAI_L0_FRAME_ID;
  readonly fixture: {
    readonly label: string;
    readonly dataOrigin: string;
    readonly isFixture: true;
    readonly liveTelemetry: false;
  };
  readonly pr574ConflictFence: {
    readonly prNumber: 574;
    readonly existingFilesModified: 0;
    readonly additiveOnly: true;
  };
  readonly schemaDdlSha256: string;
  readonly projectionDigest: string;
  readonly overlayBundleSha256: string;
  readonly overlayRawBytes: number;
  readonly overlayGzipBytes: number;
  readonly overlayGzipSha256: string;
  readonly overlayCid: string;
  readonly manifestCborBytes: number;
  readonly manifestCborSha256: string;
  readonly manifestCid: string;
  readonly carv2Bytes: number;
  readonly carv2Sha256: string;
  readonly carv2DataOffset: number;
  readonly carv2DataSize: number;
  readonly carv2IndexOffset: number;
  readonly carv2IndexSize: number;
  readonly carv2IndexedBlockCount: number;
  readonly counts: {
    readonly nodes: number;
    readonly arcs: number;
    readonly loadings: number;
    readonly entityLinks: number;
    readonly splitArcs: number;
    readonly mergeArcs: number;
    readonly persistArcs: number;
    readonly unmeasuredConfidenceNodes: number;
    readonly globeLayers: number;
    readonly fallback2dLayers: number;
    readonly whatIfDiffCount: number;
  };
  readonly lazyLodScaleMatrix: readonly LazyLodMatrixEntry[];
  readonly checks: {
    readonly projectionValid: true;
    readonly carv2RoundtripVerified: true;
    readonly doubleRunByteIdentical: true;
    readonly whatIfBundleImmutable: true;
    readonly l1ToL4ZeroCompute: true;
    readonly gzipUnder30KiB: true;
  };
  readonly guardrails: typeof SENZAI_L0_GUARDRAILS;
  readonly designDecision: PositionMapDesignDecision;
  readonly receiptSha256: string;
}

export interface SenzaiL0GlobeExportArtifacts {
  readonly receipt: SenzaiL0GlobeReceipt;
  readonly receiptJson: string;
  readonly readmeMarkdown: string;
  readonly overlayBundleJson: string;
  readonly gzipBytes: Uint8Array;
  readonly manifestCborBytes: Uint8Array;
  readonly manifestCid: string;
  readonly overlayCid: string;
  readonly carv2Bytes: Uint8Array;
  readonly carv2Sha256: string;
}

function assertAllGuardrails(g: typeof SENZAI_L0_GUARDRAILS): void {
  if (
    g.scaleLevel !== 'L0-earth-surface'
    || g.b2Compatible !== true
    || g.r2Used !== false
    || g.durableObjectsUsed !== false
    || g.fullTextBytesHeld !== 0
    || g.piiExcluded !== true
    || g.externalApisUsed !== false
    || g.externalHosts.length !== 0
    || g.proposalOnly !== true
    || g.grantsAuthority !== false
    || g.dataEqualsAuthority !== false
    || g.epistemicStatus !== 'hypothesis'
    || g.observedPromotion !== 'forbidden'
    || g.verdictProhibited !== true
    || g.singlePrimaryKeyForced !== false
  ) {
    throw new Error('senzai-export-guardrail-violation: one or more safety invariants failed');
  }
}

function buildOnce() {
  const bundle = buildLatentEntityFixtureBundle();
  const bundleBeforeJson = canonicalJsonStringify(bundle);

  const projection = projectSenzaiL0Globe({
    scaleLevel: SENZAI_L0_SCALE_LEVEL,
    bundle,
  });
  const projValidation = validateSenzaiL0GlobeProjection(projection);
  if (!projValidation.ok) {
    throw new Error(
      `senzai-export-projection-invalid: ${projValidation.issues.map((i) => `${i.path}: ${i.code}`).join('; ')}`,
    );
  }
  assertAllGuardrails(projection.guardrails);

  const globeOverlay = buildSenzaiGlobeOverlay({
    activeScale: SENZAI_L0_SCALE_LEVEL,
    bundle,
    projectionMode: 'globe',
    theme: 'paper',
    whatIfPerturbation: {
      scenarioLabel: 'vehicle-production-stress-preview',
      indicatorWeightMultipliers: { 'vehicle-production': 1.2 },
      confidenceDelta: -0.05,
    },
  });
  const fallback2dOverlay = buildSenzaiGlobeOverlay({
    activeScale: SENZAI_L0_SCALE_LEVEL,
    bundle,
    projectionMode: '2d',
    theme: 'night',
  });
  if (!globeOverlay.active || !fallback2dOverlay.active) {
    throw new Error('senzai-export-overlay-inactive: L0 overlay must be active');
  }
  if (!globeOverlay.whatIfResult || globeOverlay.whatIfResult.mutatesSourceSnapshot !== false) {
    throw new Error('senzai-export-whatif-invalid: expected non-mutating whatIfResult');
  }
  if (canonicalJsonStringify(bundle) !== bundleBeforeJson) {
    throw new Error('senzai-export-bundle-mutated: overlay or what-if mutated source bundle');
  }

  const lazyLodScaleMatrix: LazyLodMatrixEntry[] = LAZY_LOD_TEST_SCALES.map((scale) => {
    let getBundleCalls = 0;
    const res = buildSenzaiGlobeOverlay({
      activeScale: scale,
      getBundle: () => {
        getBundleCalls += 1;
        return bundle;
      },
      projectionMode: 'globe',
      theme: 'paper',
    });
    if (scale === SENZAI_L0_SCALE_LEVEL) {
      if (!res.active || getBundleCalls !== 1 || res.layers.length === 0 || res.computedNodes !== projection.nodes.length || res.computedArcs !== projection.arcs.length) {
        throw new Error('senzai-export-lod-failed: L0 must compute once');
      }
    } else if (res.active || getBundleCalls !== 0 || res.layers.length !== 0 || res.computedNodes !== 0 || res.computedArcs !== 0) {
      throw new Error(`senzai-export-lod-failed: scale "${scale}" must skip with zero reads and zero compute`);
    }
    return {
      activeScale: scale,
      active: res.active,
      getBundleCalls,
      layerCount: res.layers.length,
      computedNodes: res.computedNodes,
      computedArcs: res.computedArcs,
    };
  });

  const overlayBundlePayload = {
    schemaVersion: SENZAI_OVERLAY_SCHEMA_VERSION,
    projectionSchema: SENZAI_L0_PROJECTION_SCHEMA,
    scaleLevel: SENZAI_L0_SCALE_LEVEL,
    frameId: SENZAI_L0_FRAME_ID,
    generatedAt: SENZAI_L0_GLOBE_GENERATED_AT,
    fixtureLabel: LATENT_ENTITY_SYNTHETIC_FIXTURE.label,
    projectionDigest: projection.projectionDigest,
    initialViewState: projection.initialViewState,
    summary: projection.summary,
    nodes: projection.nodes,
    arcs: projection.arcs,
    globeLayerDescriptors: globeOverlay.layers.map((l) => ({
      id: l.id,
      layerType: l.layerType,
      deckView: l.deckView,
      theme: l.theme,
      pickable: l.pickable,
      itemCount: l.data.length,
    })),
    fallback2dLayerDescriptors: fallback2dOverlay.layers.map((l) => ({
      id: l.id,
      layerType: l.layerType,
      deckView: l.deckView,
      theme: l.theme,
      pickable: l.pickable,
      itemCount: l.data.length,
    })),
    objectViewSample: globeOverlay.objectViewCard,
    whatIfPreview: globeOverlay.whatIfResult,
    guardrails: SENZAI_L0_GUARDRAILS,
  };
  const overlayBundleJson = canonicalJsonStringify(overlayBundlePayload);
  const overlayRawBytes = new TextEncoder().encode(overlayBundleJson);
  const overlayBundleSha256 = sha256Prefixed(overlayRawBytes);
  const gzipBytes = deterministicGzip(overlayRawBytes);
  if (gzipBytes.byteLength === 0 || gzipBytes.byteLength >= SENZAI_L0_GLOBE_MAX_GZIP_BYTES) {
    throw new Error(`senzai-export-gzip-size: expected 0 < bytes < ${SENZAI_L0_GLOBE_MAX_GZIP_BYTES}, got ${gzipBytes.byteLength}`);
  }
  const overlayGzipSha256 = sha256Prefixed(gzipBytes);
  const overlayCid = rawCid(gzipBytes);
  const overlayCidBytes = cidToBytes(overlayCid);
  if (!overlayCidBytes) {
    throw new Error(`senzai-export-invalid-cid: ${overlayCid}`);
  }

  // Canonical DAG-CBOR manifest: safe integers, strings, booleans, arrays, maps, and tag-42 CID link only.
  const manifestObj = {
    schemaVersion: SENZAI_L0_GLOBE_MANIFEST_SCHEMA,
    scope: SENZAI_L0_GLOBE_SCOPE,
    parentIssue: SENZAI_L0_GLOBE_PARENT_ISSUE,
    botItem: SENZAI_L0_GLOBE_BOT_ITEM,
    generatedAt: SENZAI_L0_GLOBE_GENERATED_AT,
    scaleLevel: SENZAI_L0_SCALE_LEVEL,
    frameId: SENZAI_L0_FRAME_ID,
    schemaDdlSha256: LATENT_ENTITY_DDL_SHA256,
    projectionDigest: projection.projectionDigest,
    overlayEncoding: 'gzip',
    overlayMediaType: 'application/json',
    overlayRawBytes: overlayRawBytes.byteLength,
    overlayRawSha256: sha256Hex(overlayRawBytes),
    overlayGzipBytes: gzipBytes.byteLength,
    overlayGzipSha256: sha256Hex(gzipBytes),
    overlayCid,
    overlayLink: { cid: overlayCidBytes },
    nodeCount: projection.nodes.length,
    arcCount: projection.arcs.length,
    b2Compatible: true,
    r2Used: false,
    durableObjectsUsed: false,
    fullTextBytesHeld: 0,
    piiExcluded: true,
    externalApisUsed: false,
    externalHosts: [] as string[],
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    verdictProhibited: true,
    singlePrimaryKeyForced: false,
  };
  const manifestCborBytes = encodeDagCbor(manifestObj);
  const manifestCborSha256 = sha256Prefixed(manifestCborBytes);
  const manifestCid = cidFor(manifestCborBytes, CODEC_DAG_CBOR);

  const carv2 = packCarV2(
    [manifestCid],
    [
      { cid: manifestCid, bytes: manifestCborBytes },
      { cid: overlayCid, bytes: gzipBytes },
    ],
    { includeIndex: true, verifyInputBlocks: true },
  );
  const carv2Header = parseCarV2Header(carv2.archiveBytes, carv2.archiveBytes.byteLength);
  const reader = new CarV2Reader(carv2.archiveBytes);
  const readManifest = reader.getBlock(manifestCid, { verify: true });
  const readOverlay = reader.getBlock(overlayCid, { verify: true });
  if (
    reader.roots[0] !== manifestCid
    || reader.indexedBlockCount !== 2
    || Buffer.compare(Buffer.from(readManifest), Buffer.from(manifestCborBytes)) !== 0
    || Buffer.compare(Buffer.from(readOverlay), Buffer.from(gzipBytes)) !== 0
  ) {
    throw new Error('senzai-export-carv2-roundtrip-failed: block readback mismatch');
  }
  const carv2Sha256 = sha256Prefixed(carv2.archiveBytes);

  return {
    projection,
    globeOverlay,
    fallback2dOverlay,
    lazyLodScaleMatrix,
    overlayBundleJson,
    overlayBundleSha256,
    overlayRawBytesLen: overlayRawBytes.byteLength,
    gzipBytes,
    overlayGzipSha256,
    overlayCid,
    manifestCborBytes,
    manifestCborSha256,
    manifestCid,
    carv2Bytes: carv2.archiveBytes,
    carv2Sha256,
    carv2DataOffset: carv2Header.dataOffset,
    carv2DataSize: carv2Header.dataSize,
    carv2IndexOffset: carv2Header.indexOffset,
    carv2IndexSize: carv2.indexSize,
    carv2IndexedBlockCount: reader.indexedBlockCount,
  };
}

function renderReadme(receipt: SenzaiL0GlobeReceipt): string {
  const lines = [
    '# Senzai Wave 2C — L0 3D GlobeView Latent Entity Overlay & CARv2 Export (`AWAI-4821`)',
    '',
    `- Parent issue: \`${receipt.parentIssue}\` (\`https://linear.app/kotobalabs/issue/${receipt.parentIssue}\`)`,
    `- Task issue: \`${receipt.taskIssue}\` (\`https://linear.app/kotobalabs/issue/${receipt.taskIssue}\`)`,
    `- Bot item: \`${receipt.botItem}\` / Handan scope: \`${receipt.scope}\``,
    `- Generated at (deterministic): \`${receipt.generatedAt}\``,
    `- Scale gate: \`${receipt.scaleLevel}\` (\`${receipt.frameId}\`, strict L1-L4 zero-compute lazy LOD)`,
    `- PR #574 conflict fence: \`existingFilesModified=${receipt.pr574ConflictFence.existingFilesModified}\` (100% additive new files)`,
    `- Fixture: \`${receipt.fixture.label}\` (\`dataOrigin=${receipt.fixture.dataOrigin}\`, \`isFixture=true\`, \`liveTelemetry=false\`)`,
    '',
    '## Deterministic Digests & CARv2 Artifacts',
    '',
    '| Artifact | Value |',
    '| --- | --- |',
    `| \`LATENT_ENTITY_DDL_SHA256\` | \`${receipt.schemaDdlSha256}\` |`,
    `| \`projectionDigest\` | \`${receipt.projectionDigest}\` |`,
    `| \`overlayBundleSha256\` (${receipt.overlayRawBytes} B raw) | \`${receipt.overlayBundleSha256}\` |`,
    `| \`overlayCid\` (${receipt.overlayGzipBytes} B gzip) | \`${receipt.overlayCid}\` |`,
    `| \`overlayGzipSha256\` | \`${receipt.overlayGzipSha256}\` |`,
    `| \`manifestCid\` (${receipt.manifestCborBytes} B DAG-CBOR) | \`${receipt.manifestCid}\` |`,
    `| \`manifestCborSha256\` | \`${receipt.manifestCborSha256}\` |`,
    `| \`carv2Sha256\` (${receipt.carv2Bytes} B, 0x0401 index) | \`${receipt.carv2Sha256}\` |`,
    `| \`receiptSha256\` | \`${receipt.receiptSha256}\` |`,
    '',
    '## Guardrails & Invariants',
    '',
    '- Storage & runtime: `b2Compatible=true`, `r2Used=false`, `durableObjectsUsed=false`, `fullTextBytesHeld=0`, `piiExcluded=true`, `externalApisUsed=false`, `externalHosts=[]`.',
    '- Epistemic & authority boundary: `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`, `epistemicStatus="hypothesis"`, `observedPromotion="forbidden"`, `verdictProhibited=true`, `singlePrimaryKeyForced=false`.',
    `- CARv2 layout: \`dataOffset=${receipt.carv2DataOffset}\`, \`dataSize=${receipt.carv2DataSize}\`, \`indexOffset=${receipt.carv2IndexOffset}\`, \`indexSize=${receipt.carv2IndexSize}\`, \`indexedBlockCount=${receipt.carv2IndexedBlockCount}\`.`,
    '',
    '## Lazy LOD Scale-Gating Matrix',
    '',
    '| `activeScale` | Active | `getBundle` Calls | Layers | Nodes | Arcs |',
    '| --- | --- | ---: | ---: | ---: | ---: |',
    ...receipt.lazyLodScaleMatrix.map(
      (row) => `| \`${row.activeScale}\` | \`${row.active}\` | ${row.getBundleCalls} | ${row.layerCount} | ${row.computedNodes} | ${row.computedArcs} |`,
    ),
    '',
    '## DesignDecision (`design-default@2026-12-18.2`)',
    '',
    `- Decision ID: \`${receipt.designDecision.decisionId}\` / Scope: \`${receipt.designDecision.scope}\``,
    `- Inputs digest: \`${receipt.designDecision.inputsDigest}\``,
    `- \`requiresOwner\`: \`${receipt.designDecision.requiresOwner}\` (\`outcome="${receipt.designDecision.outcome}"\`)`,
    '',
    '| Option | Total | Status |',
    '| --- | ---: | --- |',
    ...receipt.designDecision.totals.map(
      (t) => `| \`${t.optionId}\` | ${t.total} | ${t.optionId === receipt.designDecision.chosenOptionId ? 'Winner' : 'Rejected'} |`,
    ),
    '',
    '## Verification Checks',
    '',
    `- \`projectionValid\`: \`${receipt.checks.projectionValid}\``,
    `- \`carv2RoundtripVerified\`: \`${receipt.checks.carv2RoundtripVerified}\``,
    `- \`doubleRunByteIdentical\`: \`${receipt.checks.doubleRunByteIdentical}\``,
    `- \`whatIfBundleImmutable\`: \`${receipt.checks.whatIfBundleImmutable}\``,
    `- \`l1ToL4ZeroCompute\`: \`${receipt.checks.l1ToL4ZeroCompute}\``,
    `- \`gzipUnder30KiB\`: \`${receipt.checks.gzipUnder30KiB}\``,
    '- Full receipt JSON: [receipt.json](./receipt.json)',
    '',
    '> All records are read-only synthetic contract-check hypotheses (`proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`). Zero existing files were modified.',
    '',
  ];
  return lines.join('\n');
}

export function buildSenzaiL0GlobeExportArtifacts(): SenzaiL0GlobeExportArtifacts {
  const run1 = buildOnce();
  const run2 = buildOnce();
  if (
    run1.overlayBundleSha256 !== run2.overlayBundleSha256
    || run1.overlayGzipSha256 !== run2.overlayGzipSha256
    || run1.overlayCid !== run2.overlayCid
    || run1.manifestCborSha256 !== run2.manifestCborSha256
    || run1.manifestCid !== run2.manifestCid
    || run1.carv2Sha256 !== run2.carv2Sha256
    || Buffer.compare(Buffer.from(run1.carv2Bytes), Buffer.from(run2.carv2Bytes)) !== 0
  ) {
    throw new Error('senzai-export-non-deterministic: consecutive runs produced different bytes');
  }

  const designDecision = buildSenzaiL0GlobeDesignDecision();
  const body = {
    exportSchema: SENZAI_L0_GLOBE_EXPORT_SCHEMA,
    manifestSchema: SENZAI_L0_GLOBE_MANIFEST_SCHEMA,
    projectionSchema: SENZAI_L0_PROJECTION_SCHEMA,
    overlaySchema: SENZAI_OVERLAY_SCHEMA_VERSION,
    scope: SENZAI_L0_GLOBE_SCOPE,
    parentIssue: SENZAI_L0_GLOBE_PARENT_ISSUE,
    taskIssue: SENZAI_L0_GLOBE_TASK_ISSUE,
    botItem: SENZAI_L0_GLOBE_BOT_ITEM,
    generatedAt: SENZAI_L0_GLOBE_GENERATED_AT,
    scaleLevel: SENZAI_L0_SCALE_LEVEL,
    frameId: SENZAI_L0_FRAME_ID,
    fixture: {
      label: LATENT_ENTITY_SYNTHETIC_FIXTURE.label,
      dataOrigin: LATENT_ENTITY_SYNTHETIC_FIXTURE.dataOrigin,
      isFixture: LATENT_ENTITY_SYNTHETIC_FIXTURE.isFixture,
      liveTelemetry: LATENT_ENTITY_SYNTHETIC_FIXTURE.liveTelemetry,
    },
    pr574ConflictFence: {
      prNumber: 574 as const,
      existingFilesModified: 0 as const,
      additiveOnly: true as const,
    },
    schemaDdlSha256: LATENT_ENTITY_DDL_SHA256,
    projectionDigest: run1.projection.projectionDigest,
    overlayBundleSha256: run1.overlayBundleSha256,
    overlayRawBytes: run1.overlayRawBytesLen,
    overlayGzipBytes: run1.gzipBytes.byteLength,
    overlayGzipSha256: run1.overlayGzipSha256,
    overlayCid: run1.overlayCid,
    manifestCborBytes: run1.manifestCborBytes.byteLength,
    manifestCborSha256: run1.manifestCborSha256,
    manifestCid: run1.manifestCid,
    carv2Bytes: run1.carv2Bytes.byteLength,
    carv2Sha256: run1.carv2Sha256,
    carv2DataOffset: run1.carv2DataOffset,
    carv2DataSize: run1.carv2DataSize,
    carv2IndexOffset: run1.carv2IndexOffset,
    carv2IndexSize: run1.carv2IndexSize,
    carv2IndexedBlockCount: run1.carv2IndexedBlockCount,
    counts: {
      nodes: run1.projection.summary.nodeCount,
      arcs: run1.projection.summary.arcCount,
      loadings: run1.projection.summary.loadingCount,
      entityLinks: run1.projection.summary.entityLinkCount,
      splitArcs: run1.projection.summary.splitArcCount,
      mergeArcs: run1.projection.summary.mergeArcCount,
      persistArcs: run1.projection.summary.persistArcCount,
      unmeasuredConfidenceNodes: run1.projection.summary.unmeasuredConfidenceCount,
      globeLayers: run1.globeOverlay.layers.length,
      fallback2dLayers: run1.fallback2dOverlay.layers.length,
      whatIfDiffCount: run1.globeOverlay.whatIfResult?.diffEntries.length ?? 0,
    },
    lazyLodScaleMatrix: run1.lazyLodScaleMatrix,
    checks: {
      projectionValid: true as const,
      carv2RoundtripVerified: true as const,
      doubleRunByteIdentical: true as const,
      whatIfBundleImmutable: true as const,
      l1ToL4ZeroCompute: true as const,
      gzipUnder30KiB: true as const,
    },
    guardrails: SENZAI_L0_GUARDRAILS,
    designDecision,
  };

  const receipt: SenzaiL0GlobeReceipt = {
    ...body,
    receiptSha256: sha256Prefixed(canonicalJsonStringify(body)),
  };
  const receiptJson = `${JSON.stringify(receipt, null, 2)}\n`;
  const readmeMarkdown = renderReadme(receipt);

  return {
    receipt,
    receiptJson,
    readmeMarkdown,
    overlayBundleJson: run1.overlayBundleJson,
    gzipBytes: run1.gzipBytes,
    manifestCborBytes: run1.manifestCborBytes,
    manifestCid: run1.manifestCid,
    overlayCid: run1.overlayCid,
    carv2Bytes: run1.carv2Bytes,
    carv2Sha256: run1.carv2Sha256,
  };
}

function parseCliArgs(argv: string[]): { mode: string; check: boolean; evidenceDir: string } {
  let mode = 'validate-only';
  let check = false;
  let evidenceDir = DEFAULT_EVIDENCE_DIR;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--mode') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) throw new Error('Missing value for --mode');
      mode = next;
      i += 1;
    } else if (arg === '--check') {
      check = true;
    } else if (arg === '--evidence-dir') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) throw new Error('Missing value for --evidence-dir');
      evidenceDir = path.resolve(next);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { mode, check, evidenceDir };
}

function main(): void {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.check && args.mode !== 'validate-only' && args.mode !== 'dry-run') {
    throw new Error(`Unsupported --mode "${args.mode}". Allowed: validate-only, dry-run`);
  }

  const artifacts = buildSenzaiL0GlobeExportArtifacts();
  const receiptPath = path.join(args.evidenceDir, 'receipt.json');
  const readmePath = path.join(args.evidenceDir, 'README.md');

  if (args.check) {
    if (!existsSync(receiptPath)) throw new Error(`Receipt file missing: ${receiptPath}`);
    if (!existsSync(readmePath)) throw new Error(`README file missing: ${readmePath}`);
    const existingReceipt = readFileSync(receiptPath, 'utf8');
    const existingReadme = readFileSync(readmePath, 'utf8');
    const parsed = JSON.parse(existingReceipt) as { receiptSha256?: string };
    if (existingReceipt !== artifacts.receiptJson || parsed.receiptSha256 !== artifacts.receipt.receiptSha256) {
      throw new Error(`Receipt drift detected at ${receiptPath}`);
    }
    if (existingReadme !== artifacts.readmeMarkdown) {
      throw new Error(`README drift detected at ${readmePath}`);
    }
    console.log(JSON.stringify({
      ok: true,
      mode: 'check',
      evidenceDir: path.relative(REPO_ROOT, args.evidenceDir),
      projectionDigest: artifacts.receipt.projectionDigest,
      overlayCid: artifacts.overlayCid,
      manifestCid: artifacts.manifestCid,
      carv2Sha256: artifacts.carv2Sha256,
      receiptSha256: artifacts.receipt.receiptSha256,
      checks: artifacts.receipt.checks,
    }, null, 2));
    return;
  }

  if (args.mode === 'validate-only') {
    mkdirSync(args.evidenceDir, { recursive: true });
    writeFileSync(receiptPath, artifacts.receiptJson, 'utf8');
    writeFileSync(readmePath, artifacts.readmeMarkdown, 'utf8');
  }

  console.log(JSON.stringify({
    ok: true,
    mode: args.mode,
    wroteEvidence: args.mode === 'validate-only',
    evidenceDir: path.relative(REPO_ROOT, args.evidenceDir),
    projectionDigest: artifacts.receipt.projectionDigest,
    overlayBundleSha256: artifacts.receipt.overlayBundleSha256,
    overlayCid: artifacts.overlayCid,
    manifestCid: artifacts.manifestCid,
    carv2Sha256: artifacts.carv2Sha256,
    receiptSha256: artifacts.receipt.receiptSha256,
    counts: artifacts.receipt.counts,
    checks: artifacts.receipt.checks,
    designDecision: {
      decisionId: artifacts.receipt.designDecision.decisionId,
      chosenOptionId: artifacts.receipt.designDecision.chosenOptionId,
      requiresOwner: artifacts.receipt.designDecision.requiresOwner,
      totals: artifacts.receipt.designDecision.totals,
    },
  }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
