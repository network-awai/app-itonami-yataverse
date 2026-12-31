#!/usr/bin/env node
// Keshiki Wave 2C: Deterministic L0 3D GlobeView Overlay, Lazy PLATEAU L-1..L-3
// Bridge Descriptor & DAG-CBOR/CARv2 Export CLI
// (codex:AWAI-5027 / parent AWAI-5022 / item:1754).
//
// Usage:
//   node scripts/keshiki-l0-globe-export.mts --mode validate-only
//   node scripts/keshiki-l0-globe-export.mts --mode dry-run
//   node scripts/keshiki-l0-globe-export.mts --check
//   node scripts/keshiki-l0-globe-export.mts --mode validate-only --evidence-dir <dir>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync as fflateGzipSync } from 'fflate';
import { CODEC_DAG_CBOR, cidFor, cidToBytes, rawCid } from '../src/cid.mts';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import { CarV2Reader, parseCarV2Header, packCarV2 } from '../src/snapshot-v2/carv2.mts';
import {
  KESHIKI_DDL_SHA256,
  canonicalJsonStringify,
  sha256Hex,
  sha256Prefixed,
} from '../src/ontology/keshiki-schema.mts';
import {
  FIXTURE_RECORDED_AT,
  KESHIKI_SYNTHETIC_FIXTURE,
  buildKeshikiFixtureBundle,
} from '../src/keshiki/fixture.mts';
import {
  KESHIKI_L0_BASEMAP_MODE,
  KESHIKI_L0_DEFAULT_DECK_VIEW,
  KESHIKI_L0_DEFAULT_PROJECTION,
  KESHIKI_L0_FRAME_ID,
  KESHIKI_L0_GUARDRAILS,
  KESHIKI_L0_PROJECTION_SCHEMA,
  KESHIKI_L0_SCALE_LEVEL,
  projectKeshikiL0Globe,
  validateKeshikiL0GlobeProjection,
} from '../ontology/geo-domains/keshiki-l0-globe-projection.mts';
import {
  KESHIKI_OVERLAY_SCHEMA_VERSION,
  buildKeshikiImageryOverlay,
} from '../web/src/earth-map/keshiki-imagery-overlay.mts';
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
export const DEFAULT_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/keshiki-l0-globe-20261231');
export const DEFAULT_RECEIPT_PATH = path.join(DEFAULT_EVIDENCE_DIR, 'receipt.json');
export const DEFAULT_README_PATH = path.join(DEFAULT_EVIDENCE_DIR, 'README.md');

export const KESHIKI_L0_GLOBE_EXPORT_SCHEMA = 'awai.keshiki.l0-globe-export.v1' as const;
export const KESHIKI_L0_GLOBE_MANIFEST_SCHEMA = 'awai.keshiki.l0-globe-carv2-manifest.v1' as const;
export const KESHIKI_L0_GLOBE_SCOPE = 'codex:AWAI-5027' as const;
export const KESHIKI_L0_GLOBE_PARENT_ISSUE = 'AWAI-5022' as const;
export const KESHIKI_L0_GLOBE_TASK_ISSUE = 'AWAI-5027' as const;
export const KESHIKI_L0_GLOBE_BOT_ITEM = 1754 as const;
export const KESHIKI_L0_GLOBE_GENERATED_AT = '2026-12-31T00:00:00.000Z' as const;
export const KESHIKI_L0_GLOBE_MAX_GZIP_BYTES = 30 * 1024;

export const KESHIKI_L0_DECISION_ID = 'yataverse.keshiki.l0-globe-plateau' as const;
export const KESHIKI_L0_OPTION_A = 'a-additive-l0-globe-carv2-and-lazy-plateau-descriptors' as const;
export const KESHIKI_L0_OPTION_B = 'b-eager-load-plateau-l1-l3-into-l0-shard' as const;
export const KESHIKI_L0_OPTION_C = 'c-external-tile-apis-and-server-do-r2' as const;

const LAZY_LOD_TEST_SCALES = Object.freeze([
  'L0-earth-surface',
  'L-1',
  'L-2',
  'L-3',
  'L-4',
  'tokyo-city',
  'tokyo-district',
  'tokyo-street',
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
    id: KESHIKI_L0_OPTION_A,
    title: 'Additive L0-gated GlobeView overlay, deterministic CARv2/DAG-CBOR shard export, and lazy PLATEAU L-1..L-3 reference descriptors (new files only)',
    gate: { features: { ...NO_GATE } },
  },
  {
    id: KESHIKI_L0_OPTION_B,
    title: 'Eagerly bundle PLATEAU L-1..L-3 geometry and L-4 graph payloads into the L0 Keshiki shard',
    gate: { features: { ...NO_GATE } },
  },
  {
    id: KESHIKI_L0_OPTION_C,
    title: 'Fetch external tile/imagery APIs at runtime backed by Durable Objects and R2',
    gate: { features: { ...NO_GATE } },
  },
];

const DESIGN_SCORES: Record<string, Record<string, number>> = {
  [KESHIKI_L0_OPTION_A]: {
    'verified-goal-throughput': 9,
    reversibility: 10,
    'canonical-source-alignment': 10,
    'impact-containment': 10,
    'operational-simplicity': 9,
    'cost-performance': 10,
  },
  [KESHIKI_L0_OPTION_B]: {
    'verified-goal-throughput': 5,
    reversibility: 6,
    'canonical-source-alignment': 4,
    'impact-containment': 4,
    'operational-simplicity': 5,
    'cost-performance': 5,
  },
  [KESHIKI_L0_OPTION_C]: {
    'verified-goal-throughput': 3,
    reversibility: 4,
    'canonical-source-alignment': 1,
    'impact-containment': 2,
    'operational-simplicity': 3,
    'cost-performance': 2,
  },
};

const DESIGN_EVIDENCE: Record<string, readonly string[]> = {
  [KESHIKI_L0_OPTION_A]: [
    'Mirrors PR #576 cleanly delivering projection, browser-safe deck.gl _GlobeView overlay, CARv2 export, tests, and evidence in one PR',
    'New files only with zero existing tracked file modifications; single revert removes Wave 2C cleanly',
    'Reuses keshiki-schema.mts, AWAI-4700 Ink & Washi palette, /ipfs basemap manifest, and pinned PLATEAU L-1..L-3 tile manifests',
    'Enforces strict L0 lazy LOD, eagerLoadSubEarth=false, fail-closed street-view PII gate, and zero external hosts',
    'Pure erasable .mts running directly on Node 22/24/26 with zero new dependencies',
    'B2-compatible compact CARv2 shard (<30 KiB gzipped) with durableObjectsUsed=false, r2Used=false, and $0 marginal runtime',
  ],
  [KESHIKI_L0_OPTION_B]: [
    'Ships links quickly but couples L0 and sub-earth release cadences',
    'Requires re-exporting L0 shards whenever any PLATEAU tile changes',
    'Violates Cosmic-Scale Lazy LOD directive prohibiting eager cross-scale loading',
    'Loads L-1..L-3 (or L-4) payloads before a user requests a scale transition',
    'Duplicates pinned PLATEAU manifests across L0 domain shards',
    'Inflates shard payload size and client memory for unviewed zoomed-in regions',
  ],
  [KESHIKI_L0_OPTION_C]: [
    'Blocked on external API keys, credentials, and network availability',
    'Creates runtime lock-in to stateful Durable Objects and third-party tile APIs',
    'Violates zero-DO B2 storage, r2Used=false, and self-hosted /ipfs basemap standing rules',
    'Expands egress and PII exposure surface unnecessarily',
    'Adds server deployment, key rotation, and third-party availability overhead',
    'Incurs recurring tile API, DO, and R2 egress billing',
  ],
};

export function buildKeshikiL0GlobeDesignDecision(): PositionMapDesignDecision {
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
    decisionId: KESHIKI_L0_DECISION_ID,
    question: 'How should Keshiki Wave 2C deliver the L0 3D GlobeView overlay, CARv2 shard export, and PLATEAU L-1..L-3 spatial join?',
    scope: KESHIKI_L0_GLOBE_SCOPE,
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
    observedAt: KESHIKI_L0_GLOBE_GENERATED_AT,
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
    decisionId: KESHIKI_L0_DECISION_ID,
    scope: KESHIKI_L0_GLOBE_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? KESHIKI_L0_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export function recomputeKeshikiL0GlobeDesignDecision(decision: PositionMapDesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: KESHIKI_L0_DECISION_ID,
    scope: KESHIKI_L0_GLOBE_SCOPE,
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
  readonly computedScenes: number;
  readonly computedObjects: number;
  readonly computedPlateauLinks: number;
}

export interface KeshikiL0GlobeReceipt {
  readonly exportSchema: typeof KESHIKI_L0_GLOBE_EXPORT_SCHEMA;
  readonly manifestSchema: typeof KESHIKI_L0_GLOBE_MANIFEST_SCHEMA;
  readonly projectionSchema: typeof KESHIKI_L0_PROJECTION_SCHEMA;
  readonly overlaySchema: typeof KESHIKI_OVERLAY_SCHEMA_VERSION;
  readonly scope: typeof KESHIKI_L0_GLOBE_SCOPE;
  readonly parentIssue: typeof KESHIKI_L0_GLOBE_PARENT_ISSUE;
  readonly taskIssue: typeof KESHIKI_L0_GLOBE_TASK_ISSUE;
  readonly botItem: typeof KESHIKI_L0_GLOBE_BOT_ITEM;
  readonly generatedAt: typeof KESHIKI_L0_GLOBE_GENERATED_AT;
  readonly fixtureRecordedAt: typeof FIXTURE_RECORDED_AT;
  readonly defaultProjection: typeof KESHIKI_L0_DEFAULT_PROJECTION;
  readonly defaultDeckView: typeof KESHIKI_L0_DEFAULT_DECK_VIEW;
  readonly scaleLevel: typeof KESHIKI_L0_SCALE_LEVEL;
  readonly loadedScaleLevels: readonly [typeof KESHIKI_L0_SCALE_LEVEL];
  readonly eagerLoadSubEarth: false;
  readonly frameId: typeof KESHIKI_L0_FRAME_ID;
  readonly basemapMode: typeof KESHIKI_L0_BASEMAP_MODE;
  readonly fixture: {
    readonly label: string;
    readonly dataOrigin: string;
    readonly isFixture: true;
    readonly liveTelemetry: false;
  };
  readonly additiveOnlyFence: {
    readonly existingFilesModified: 0;
    readonly additiveOnly: true;
  };
  readonly schemaDdlSha256: string;
  readonly inputsDigest: string;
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
  readonly plateauRefs: readonly {
    readonly targetTileId: string;
    readonly scaleId: string;
    readonly targetTileCid: string;
    readonly targetTileIpfsPath: string;
    readonly linkCount: number;
  }[];
  readonly counts: {
    readonly scenes: number;
    readonly objects: number;
    readonly changeDeltas: number;
    readonly reconstructions: number;
    readonly entityLinks: number;
    readonly plateauLinks: number;
    readonly plateauLinksByScale: {
      readonly 'L-1': number;
      readonly 'L-2': number;
      readonly 'L-3': number;
    };
    readonly directPlateauIntersections: number;
    readonly corridorProximityLinks: number;
    readonly unmeasuredCloudCoverScenes: number;
    readonly unmeasuredGsdScenes: number;
    readonly unmeasuredConfidenceObjects: number;
    readonly unmeasuredSpectralDeltaCount: number;
    readonly unmeasuredSplatReconstructions: number;
    readonly globeLayers: number;
    readonly fallback2dLayers: number;
    readonly geojsonFeatures: number;
  };
  readonly lazyLodScaleMatrix: readonly LazyLodMatrixEntry[];
  readonly checks: {
    readonly projectionValid: true;
    readonly carv2RoundtripVerified: true;
    readonly doubleRunByteIdentical: true;
    readonly sourceBundleImmutable: true;
    readonly nonL0ZeroCompute: true;
    readonly eagerLoadSubEarthFalse: true;
    readonly gzipUnder30KiB: true;
  };
  readonly guardrails: typeof KESHIKI_L0_GUARDRAILS;
  readonly designDecision: PositionMapDesignDecision;
  readonly receiptSha256: string;
}

export interface KeshikiL0GlobeExportArtifacts {
  readonly receipt: KeshikiL0GlobeReceipt;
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

function assertAllGuardrails(g: typeof KESHIKI_L0_GUARDRAILS): void {
  if (
    g.scaleLevel !== 'L0-earth-surface'
    || g.defaultProjection !== 'globe-3d'
    || g.defaultDeckView !== '_GlobeView'
    || g.basemapMode !== 'yataverse-ipfs-self-hosted'
    || g.loadedScaleLevels.length !== 1
    || g.loadedScaleLevels[0] !== 'L0-earth-surface'
    || g.eagerLoadSubEarth !== false
    || g.b2Compatible !== true
    || g.b2BackedOnly !== true
    || g.r2Used !== false
    || g.durableObjectsUsed !== false
    || g.fullTextBytesHeld !== 0
    || g.piiExcluded !== true
    || g.externalApisUsed !== false
    || g.externalHosts.length !== 0
    || g.proposalOnly !== true
    || g.grantsAuthority !== false
    || g.dataEqualsAuthority !== false
    || g.executionEnabled !== false
    || g.epistemicStatus !== 'hypothesis'
    || g.observedPromotion !== 'forbidden'
    || g.verdictProhibited !== true
  ) {
    throw new Error('keshiki-export-guardrail-violation: one or more safety invariants failed');
  }
}

function buildOnce() {
  const bundle = buildKeshikiFixtureBundle();
  const bundleBeforeJson = canonicalJsonStringify(bundle);

  const projection = projectKeshikiL0Globe({
    scaleLevel: KESHIKI_L0_SCALE_LEVEL,
    bundle,
  });
  const projValidation = validateKeshikiL0GlobeProjection(projection);
  if (!projValidation.ok) {
    throw new Error(
      `keshiki-export-projection-invalid: ${projValidation.issues.map((i) => `${i.path}: ${i.code}`).join('; ')}`,
    );
  }
  assertAllGuardrails(projection.guardrails);

  const globeOverlay = buildKeshikiImageryOverlay({
    activeScale: KESHIKI_L0_SCALE_LEVEL,
    bundle,
    projectionMode: 'globe',
    theme: 'paper',
  });
  const fallback2dOverlay = buildKeshikiImageryOverlay({
    activeScale: KESHIKI_L0_SCALE_LEVEL,
    bundle,
    projectionMode: '2d',
    theme: 'night',
  });
  if (!globeOverlay.active || !fallback2dOverlay.active) {
    throw new Error('keshiki-export-overlay-inactive: L0 overlay must be active');
  }
  if (canonicalJsonStringify(bundle) !== bundleBeforeJson) {
    throw new Error('keshiki-export-bundle-mutated: overlay mutated source bundle');
  }

  const lazyLodScaleMatrix: LazyLodMatrixEntry[] = LAZY_LOD_TEST_SCALES.map((scale) => {
    let getBundleCalls = 0;
    const res = buildKeshikiImageryOverlay({
      activeScale: scale,
      getBundle: () => {
        getBundleCalls += 1;
        return bundle;
      },
      projectionMode: 'globe',
      theme: 'paper',
    });
    if (scale === KESHIKI_L0_SCALE_LEVEL) {
      if (
        !res.active
        || getBundleCalls !== 1
        || res.layers.length !== 5
        || res.computedScenes !== projection.scenes.length
        || res.computedObjects !== projection.objects.length
        || res.computedPlateauLinks !== projection.plateauLinks.length
        || res.eagerLoadSubEarth !== false
        || res.loadedScaleLevels.length !== 1
        || res.loadedScaleLevels[0] !== KESHIKI_L0_SCALE_LEVEL
      ) {
        throw new Error('keshiki-export-lod-failed: L0 must compute once with 5 layers and lazy PLATEAU links');
      }
    } else if (
      res.active
      || getBundleCalls !== 0
      || res.layers.length !== 0
      || res.computedScenes !== 0
      || res.computedObjects !== 0
      || res.computedPlateauLinks !== 0
      || res.loadedScaleLevels.length !== 0
      || res.eagerLoadSubEarth !== false
    ) {
      throw new Error(`keshiki-export-lod-failed: scale "${scale}" must skip with zero reads and zero compute`);
    }
    return {
      activeScale: scale,
      active: res.active,
      getBundleCalls,
      layerCount: res.layers.length,
      computedScenes: res.computedScenes,
      computedObjects: res.computedObjects,
      computedPlateauLinks: res.computedPlateauLinks,
    };
  });

  const overlayBundlePayload = {
    schemaVersion: KESHIKI_OVERLAY_SCHEMA_VERSION,
    projectionSchema: KESHIKI_L0_PROJECTION_SCHEMA,
    defaultProjection: KESHIKI_L0_DEFAULT_PROJECTION,
    defaultDeckView: KESHIKI_L0_DEFAULT_DECK_VIEW,
    scaleLevel: KESHIKI_L0_SCALE_LEVEL,
    loadedScaleLevels: [KESHIKI_L0_SCALE_LEVEL],
    eagerLoadSubEarth: false,
    frameId: KESHIKI_L0_FRAME_ID,
    basemapMode: KESHIKI_L0_BASEMAP_MODE,
    basemapLayers: projection.basemapLayers,
    generatedAt: KESHIKI_L0_GLOBE_GENERATED_AT,
    fixtureLabel: KESHIKI_SYNTHETIC_FIXTURE.label,
    inputsDigest: projection.inputsDigest,
    projectionDigest: projection.projectionDigest,
    initialViewState: projection.initialViewState,
    summary: projection.summary,
    scenes: projection.scenes,
    objects: projection.objects,
    changeDeltas: projection.changeDeltas,
    reconstructions: projection.reconstructions,
    plateauLinks: projection.plateauLinks,
    geojson: projection.geojson,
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
    guardrails: KESHIKI_L0_GUARDRAILS,
  };
  const overlayBundleJson = canonicalJsonStringify(overlayBundlePayload);
  const overlayRawBytes = new TextEncoder().encode(overlayBundleJson);
  const overlayBundleSha256 = sha256Prefixed(overlayRawBytes);
  const gzipBytes = deterministicGzip(overlayRawBytes);
  if (gzipBytes.byteLength === 0 || gzipBytes.byteLength >= KESHIKI_L0_GLOBE_MAX_GZIP_BYTES) {
    throw new Error(
      `keshiki-export-gzip-size: expected 0 < bytes < ${KESHIKI_L0_GLOBE_MAX_GZIP_BYTES}, got ${gzipBytes.byteLength}`,
    );
  }
  const overlayGzipSha256 = sha256Prefixed(gzipBytes);
  const overlayCid = rawCid(gzipBytes);
  const overlayCidBytes = cidToBytes(overlayCid);
  if (!overlayCidBytes) {
    throw new Error(`keshiki-export-invalid-cid: ${overlayCid}`);
  }

  // Canonical DAG-CBOR manifest: safe integers, strings, booleans, arrays, maps, and tag-42 CID link only.
  const manifestObj = {
    schemaVersion: KESHIKI_L0_GLOBE_MANIFEST_SCHEMA,
    scope: KESHIKI_L0_GLOBE_SCOPE,
    parentIssue: KESHIKI_L0_GLOBE_PARENT_ISSUE,
    botItem: KESHIKI_L0_GLOBE_BOT_ITEM,
    generatedAt: KESHIKI_L0_GLOBE_GENERATED_AT,
    defaultProjection: KESHIKI_L0_DEFAULT_PROJECTION,
    scaleLevel: KESHIKI_L0_SCALE_LEVEL,
    loadedScaleLevels: [KESHIKI_L0_SCALE_LEVEL],
    eagerLoadSubEarth: false,
    frameId: KESHIKI_L0_FRAME_ID,
    basemapMode: KESHIKI_L0_BASEMAP_MODE,
    schemaDdlSha256: KESHIKI_DDL_SHA256,
    inputsDigest: projection.inputsDigest,
    projectionDigest: projection.projectionDigest,
    overlayEncoding: 'gzip',
    overlayMediaType: 'application/json',
    overlayRawBytes: overlayRawBytes.byteLength,
    overlayRawSha256: sha256Hex(overlayRawBytes),
    overlayGzipBytes: gzipBytes.byteLength,
    overlayGzipSha256: sha256Hex(gzipBytes),
    overlayCid,
    overlayLink: { cid: overlayCidBytes },
    sceneCount: projection.scenes.length,
    objectCount: projection.objects.length,
    changeDeltaCount: projection.changeDeltas.length,
    reconstructionCount: projection.reconstructions.length,
    plateauLinkCount: projection.plateauLinks.length,
    plateauTileIds: [...projection.summary.plateauTileIds],
    b2Compatible: true,
    b2BackedOnly: true,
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
    throw new Error('keshiki-export-carv2-roundtrip-failed: block readback mismatch');
  }
  const carv2Sha256 = sha256Prefixed(carv2.archiveBytes);

  const plateauRefMap = new Map<string, {
    targetTileId: string;
    scaleId: string;
    targetTileCid: string;
    targetTileIpfsPath: string;
    linkCount: number;
  }>();
  for (const link of projection.plateauLinks) {
    const existing = plateauRefMap.get(link.targetTileId);
    if (existing) {
      existing.linkCount += 1;
    } else {
      plateauRefMap.set(link.targetTileId, {
        targetTileId: link.targetTileId,
        scaleId: link.requiresScaleTransitionTo,
        targetTileCid: link.targetTileCid,
        targetTileIpfsPath: link.targetTileIpfsPath,
        linkCount: 1,
      });
    }
  }
  const plateauRefs = [...plateauRefMap.values()].sort((a, b) =>
    a.targetTileId < b.targetTileId ? -1 : a.targetTileId > b.targetTileId ? 1 : 0,
  );

  return {
    projection,
    globeOverlay,
    fallback2dOverlay,
    lazyLodScaleMatrix,
    plateauRefs,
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

function renderReadme(receipt: KeshikiL0GlobeReceipt): string {
  const lines = [
    '# Keshiki Wave 2C — L0 3D GlobeView Overlay, CARv2 Shard & PLATEAU L-1..L-3 Spatial Join (`AWAI-5027`)',
    '',
    `- Parent issue: \`${receipt.parentIssue}\` (\`https://linear.app/kotobalabs/issue/${receipt.parentIssue}\`)`,
    `- Task issue: \`${receipt.taskIssue}\` (\`https://linear.app/kotobalabs/issue/${receipt.taskIssue}\`)`,
    `- Bot item: \`${receipt.botItem}\` / Handan scope: \`${receipt.scope}\``,
    `- Generated at (deterministic): \`${receipt.generatedAt}\` (fixture \`recordedAt=${receipt.fixtureRecordedAt}\`)`,
    `- Default projection: \`${receipt.defaultProjection}\` (\`${receipt.defaultDeckView}\`, basemap \`${receipt.basemapMode}\`)`,
    `- Scale gate: \`${receipt.scaleLevel}\` (\`${receipt.frameId}\`, \`loadedScaleLevels=${JSON.stringify(receipt.loadedScaleLevels)}\`, \`eagerLoadSubEarth=${receipt.eagerLoadSubEarth}\`)`,
    `- Additive-only fence: \`existingFilesModified=${receipt.additiveOnlyFence.existingFilesModified}\` (100% new files)`,
    `- Fixture: \`${receipt.fixture.label}\` (\`dataOrigin=${receipt.fixture.dataOrigin}\`, \`isFixture=true\`, \`liveTelemetry=false\`)`,
    '',
    '## Deterministic Digests & CARv2 Artifacts',
    '',
    '| Artifact | Value |',
    '| --- | --- |',
    `| \`KESHIKI_DDL_SHA256\` | \`${receipt.schemaDdlSha256}\` |`,
    `| \`inputsDigest\` | \`${receipt.inputsDigest}\` |`,
    `| \`projectionDigest\` | \`${receipt.projectionDigest}\` |`,
    `| \`overlayBundleSha256\` (${receipt.overlayRawBytes} B raw) | \`${receipt.overlayBundleSha256}\` |`,
    `| \`overlayCid\` (${receipt.overlayGzipBytes} B gzip) | \`${receipt.overlayCid}\` |`,
    `| \`overlayGzipSha256\` | \`${receipt.overlayGzipSha256}\` |`,
    `| \`manifestCid\` (${receipt.manifestCborBytes} B DAG-CBOR) | \`${receipt.manifestCid}\` |`,
    `| \`manifestCborSha256\` | \`${receipt.manifestCborSha256}\` |`,
    `| \`carv2Sha256\` (${receipt.carv2Bytes} B, 0x0401 index) | \`${receipt.carv2Sha256}\` |`,
    `| \`receiptSha256\` | \`${receipt.receiptSha256}\` |`,
    '',
    '## Lazy PLATEAU L-1..L-3 Spatial Join Bridge Descriptors (`AWAI-4800` / `AWAI-4801`)',
    '',
    `- Total lazy bridge descriptors: \`${receipt.counts.plateauLinks}\` (\`L-1=${receipt.counts.plateauLinksByScale['L-1']}\`, \`L-2=${receipt.counts.plateauLinksByScale['L-2']}\`, \`L-3=${receipt.counts.plateauLinksByScale['L-3']}\`, \`direct=${receipt.counts.directPlateauIntersections}\`, \`corridor=${receipt.counts.corridorProximityLinks}\`)`,
    '- `L-4` semantic graph is NEVER referenced or eagerly loaded at L0.',
    '',
    '| Tile ID | Scale | CID | Self-Hosted Path | Links |',
    '| --- | --- | --- | --- | ---: |',
    ...receipt.plateauRefs.map(
      (ref) => `| \`${ref.targetTileId}\` | \`${ref.scaleId}\` | \`${ref.targetTileCid}\` | \`${ref.targetTileIpfsPath}\` | ${ref.linkCount} |`,
    ),
    '',
    '## Guardrails & Invariants',
    '',
    '- Storage & runtime: `b2Compatible=true`, `b2BackedOnly=true`, `r2Used=false`, `durableObjectsUsed=false`, `fullTextBytesHeld=0`, `piiExcluded=true`, `externalApisUsed=false`, `externalHosts=[]`.',
    '- Epistemic & authority boundary: `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`, `executionEnabled=false`, `epistemicStatus="hypothesis"`, `observedPromotion="forbidden"`, `verdictProhibited=true`.',
    `- Unmeasured nulls preserved: \`cloudCoverPct=${receipt.counts.unmeasuredCloudCoverScenes}\`, \`gsdMeters=${receipt.counts.unmeasuredGsdScenes}\`, \`confidence=${receipt.counts.unmeasuredConfidenceObjects}\`, \`spectralDeltas=${receipt.counts.unmeasuredSpectralDeltaCount}\`, \`splatCount=${receipt.counts.unmeasuredSplatReconstructions}\`.`,
    `- CARv2 layout: \`dataOffset=${receipt.carv2DataOffset}\`, \`dataSize=${receipt.carv2DataSize}\`, \`indexOffset=${receipt.carv2IndexOffset}\`, \`indexSize=${receipt.carv2IndexSize}\`, \`indexedBlockCount=${receipt.carv2IndexedBlockCount}\`.`,
    '',
    '## Lazy LOD Scale-Gating Matrix',
    '',
    '| `activeScale` | Active | `getBundle` Calls | Layers | Scenes | Objects | PLATEAU Links |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: |',
    ...receipt.lazyLodScaleMatrix.map(
      (row) => `| \`${row.activeScale}\` | \`${row.active}\` | ${row.getBundleCalls} | ${row.layerCount} | ${row.computedScenes} | ${row.computedObjects} | ${row.computedPlateauLinks} |`,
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
    `- \`sourceBundleImmutable\`: \`${receipt.checks.sourceBundleImmutable}\``,
    `- \`nonL0ZeroCompute\`: \`${receipt.checks.nonL0ZeroCompute}\``,
    `- \`eagerLoadSubEarthFalse\`: \`${receipt.checks.eagerLoadSubEarthFalse}\``,
    `- \`gzipUnder30KiB\`: \`${receipt.checks.gzipUnder30KiB}\``,
    '- Full receipt JSON: [receipt.json](./receipt.json)',
    '',
    '> All records are read-only synthetic contract-check hypotheses (`proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`). Zero existing files were modified.',
    '',
  ];
  return lines.join('\n');
}

export function buildKeshikiL0GlobeExportArtifacts(): KeshikiL0GlobeExportArtifacts {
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
    throw new Error('keshiki-export-non-deterministic: consecutive runs produced different bytes');
  }

  const designDecision = buildKeshikiL0GlobeDesignDecision();
  const body = {
    exportSchema: KESHIKI_L0_GLOBE_EXPORT_SCHEMA,
    manifestSchema: KESHIKI_L0_GLOBE_MANIFEST_SCHEMA,
    projectionSchema: KESHIKI_L0_PROJECTION_SCHEMA,
    overlaySchema: KESHIKI_OVERLAY_SCHEMA_VERSION,
    scope: KESHIKI_L0_GLOBE_SCOPE,
    parentIssue: KESHIKI_L0_GLOBE_PARENT_ISSUE,
    taskIssue: KESHIKI_L0_GLOBE_TASK_ISSUE,
    botItem: KESHIKI_L0_GLOBE_BOT_ITEM,
    generatedAt: KESHIKI_L0_GLOBE_GENERATED_AT,
    fixtureRecordedAt: FIXTURE_RECORDED_AT,
    defaultProjection: KESHIKI_L0_DEFAULT_PROJECTION,
    defaultDeckView: KESHIKI_L0_DEFAULT_DECK_VIEW,
    scaleLevel: KESHIKI_L0_SCALE_LEVEL,
    loadedScaleLevels: [KESHIKI_L0_SCALE_LEVEL] as const,
    eagerLoadSubEarth: false as const,
    frameId: KESHIKI_L0_FRAME_ID,
    basemapMode: KESHIKI_L0_BASEMAP_MODE,
    fixture: {
      label: KESHIKI_SYNTHETIC_FIXTURE.label,
      dataOrigin: KESHIKI_SYNTHETIC_FIXTURE.dataOrigin,
      isFixture: KESHIKI_SYNTHETIC_FIXTURE.isFixture,
      liveTelemetry: KESHIKI_SYNTHETIC_FIXTURE.liveTelemetry,
    },
    additiveOnlyFence: {
      existingFilesModified: 0 as const,
      additiveOnly: true as const,
    },
    schemaDdlSha256: KESHIKI_DDL_SHA256,
    inputsDigest: run1.projection.inputsDigest,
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
    plateauRefs: run1.plateauRefs,
    counts: {
      scenes: run1.projection.summary.sceneCount,
      objects: run1.projection.summary.objectCount,
      changeDeltas: run1.projection.summary.changeDeltaCount,
      reconstructions: run1.projection.summary.reconstructionCount,
      entityLinks: run1.projection.summary.entityLinkCount,
      plateauLinks: run1.projection.summary.plateauLinkCount,
      plateauLinksByScale: run1.projection.summary.plateauLinksByScale,
      directPlateauIntersections: run1.projection.summary.directPlateauIntersectionCount,
      corridorProximityLinks: run1.projection.summary.corridorProximityLinkCount,
      unmeasuredCloudCoverScenes: run1.projection.summary.unmeasuredCloudCoverCount,
      unmeasuredGsdScenes: run1.projection.summary.unmeasuredGsdCount,
      unmeasuredConfidenceObjects: run1.projection.summary.unmeasuredConfidenceCount,
      unmeasuredSpectralDeltaCount: run1.projection.summary.unmeasuredSpectralDeltaCount,
      unmeasuredSplatReconstructions: run1.projection.summary.unmeasuredSplatCount,
      globeLayers: run1.globeOverlay.layers.length,
      fallback2dLayers: run1.fallback2dOverlay.layers.length,
      geojsonFeatures: run1.projection.geojson.features.length,
    },
    lazyLodScaleMatrix: run1.lazyLodScaleMatrix,
    checks: {
      projectionValid: true as const,
      carv2RoundtripVerified: true as const,
      doubleRunByteIdentical: true as const,
      sourceBundleImmutable: true as const,
      nonL0ZeroCompute: true as const,
      eagerLoadSubEarthFalse: true as const,
      gzipUnder30KiB: true as const,
    },
    guardrails: KESHIKI_L0_GUARDRAILS,
    designDecision,
  };

  const receipt: KeshikiL0GlobeReceipt = {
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

  const artifacts = buildKeshikiL0GlobeExportArtifacts();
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
      inputsDigest: artifacts.receipt.inputsDigest,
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
    inputsDigest: artifacts.receipt.inputsDigest,
    projectionDigest: artifacts.receipt.projectionDigest,
    overlayBundleSha256: artifacts.receipt.overlayBundleSha256,
    overlayGzipBytes: artifacts.receipt.overlayGzipBytes,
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
