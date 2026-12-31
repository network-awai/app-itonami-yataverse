#!/usr/bin/env node
// AWAI-5052: Deterministic CARv2 (0x0401 MultihashIndexSorted) shard exporter
// and evidence receipt generator for hojin-chishiki (1,568 pts / 53 arcs) x
// shijo-chishiki (23 venues / 31 countries / 8 arcs) L0 3D GlobeView overlays.
//
// Usage:
//   node scripts/hojin-shijo-l0-globe-export.mts --mode validate-only
//   node scripts/hojin-shijo-l0-globe-export.mts --mode dry-run
//   node scripts/hojin-shijo-l0-globe-export.mts --check
//   node scripts/hojin-shijo-l0-globe-export.mts --mode validate-only --evidence-dir <dir>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync as fflateGzipSync } from 'fflate';
import { CODEC_DAG_CBOR, cidFor, cidToBytes, rawCid } from '../src/cid.mts';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import { CarV2Reader, parseCarV2Header, packCarV2 } from '../src/snapshot-v2/carv2.mts';
import {
  HOJIN_SHIJO_L0_BASEMAP_MODE,
  HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW,
  HOJIN_SHIJO_L0_DEFAULT_PROJECTION,
  HOJIN_SHIJO_L0_FRAME_ID,
  HOJIN_SHIJO_L0_GUARDRAILS,
  HOJIN_SHIJO_L0_OVERLAY_REGISTRY,
  HOJIN_SHIJO_L0_PROJECTION_SCHEMA,
  HOJIN_SHIJO_L0_SCALE_LEVEL,
  canonicalJsonStringify,
  projectHojinShijoL0Globe,
  sha256Hex,
  sha256Prefixed,
  validateHojinShijoL0GlobeProjection,
} from '../ontology/geo-domains/hojin-shijo-l0-globe-projection.mts';
import {
  HOJIN_SHIJO_OVERLAY_SCHEMA_VERSION,
  buildHojinShijoGlobeOverlay,
} from '../web/src/earth-map/hojin-shijo-overlay.mts';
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
export const DEFAULT_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/hojin-shijo-globe-20261231');
export const DEFAULT_RECEIPT_PATH = path.join(DEFAULT_EVIDENCE_DIR, 'receipt.json');
export const DEFAULT_README_PATH = path.join(DEFAULT_EVIDENCE_DIR, 'README.md');

export const HOJIN_SHIJO_EXPORT_SCHEMA = 'awai.hojin-shijo.l0-globe-export.v1' as const;
export const HOJIN_SHIJO_MANIFEST_SCHEMA = 'awai.hojin-shijo.l0-globe-carv2-manifest.v1' as const;
export const HOJIN_SHIJO_SCOPE = 'codex:AWAI-5052' as const;
export const HOJIN_SHIJO_PARENT_ISSUE = 'AWAI-5048' as const;
export const HOJIN_SHIJO_TASK_ISSUE = 'AWAI-5052' as const;
export const HOJIN_SHIJO_GENERATED_AT = '2026-12-31T14:15:00.000Z' as const;
export const HOJIN_MAX_GZIP_BYTES = 256 * 1024;
export const SHIJO_MAX_GZIP_BYTES = 30 * 1024;

export const HOJIN_SHIJO_DECISION_ID = 'yataverse.hojin-shijo.l0-globe-overlay' as const;
export const HOJIN_SHIJO_OPTION_A = 'a-bundled-compact-l0-overlays-and-carv2-shards' as const;
export const HOJIN_SHIJO_OPTION_B = 'b-edit-existing-5-shard-manifest-and-catalog' as const;
export const HOJIN_SHIJO_OPTION_C = 'c-external-cdn-map-tiles-and-r2-runtime' as const;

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
    id: HOJIN_SHIJO_OPTION_A,
    title: 'Two toggleable L0-gated GlobeView overlays backed by compact verified tuples, deterministic CARv2 shards, and additive EarthMapView chips',
    gate: { features: { ...NO_GATE } },
  },
  {
    id: HOJIN_SHIJO_OPTION_B,
    title: 'Modify pinned 5-shard L0 manifest and 23-domain catalog (breaking existing strict count tests and risking Phase 5 overlap)',
    gate: { features: { ...NO_GATE } },
  },
  {
    id: HOJIN_SHIJO_OPTION_C,
    title: 'Fetch external CDN basemaps or third-party exchange APIs at runtime using R2/DO',
    gate: { features: { ...NO_GATE } },
  },
];

const DESIGN_SCORES: Record<string, Record<string, number>> = {
  [HOJIN_SHIJO_OPTION_A]: {
    'verified-goal-throughput': 10,
    reversibility: 10,
    'canonical-source-alignment': 10,
    'impact-containment': 10,
    'operational-simplicity': 9,
    'cost-performance': 9,
  },
  [HOJIN_SHIJO_OPTION_B]: {
    'verified-goal-throughput': 5,
    reversibility: 5,
    'canonical-source-alignment': 5,
    'impact-containment': 4,
    'operational-simplicity': 5,
    'cost-performance': 6,
  },
  [HOJIN_SHIJO_OPTION_C]: {
    'verified-goal-throughput': 3,
    reversibility: 3,
    'canonical-source-alignment': 1,
    'impact-containment': 2,
    'operational-simplicity': 3,
    'cost-performance': 2,
  },
};

const DESIGN_EVIDENCE: Record<string, readonly string[]> = {
  [HOJIN_SHIJO_OPTION_A]: [
    'Matches PR #576 (senzai) and PR #580 (keshiki) L0 overlay pattern with real Wave 4/Wave 2 counts (1,568 pts / 53 arcs and 23 venues / 31 countries / 8 arcs)',
    'Strictly additive files plus minimal toggle wiring in EarthMapView.tsx; zero edits to Phase 4A/4B, Phase 5A/5B, or PR #585',
    'Preserves exact upstream SHA-256 digests, B2 ontology CIDs, seq 1 catalog-head refs, Sumi & Washi palette, and /ipfs self-hosted basemap',
    'Strict L0 scale gate and toggle-off zero-compute short-circuit; zero external hosts, zero PII, b2BackedOnly=true, r2Used=false',
    'Browser-safe compact tuple dataset with zero new dependencies and erasable Node 22/24/26 .mts modules',
    'Zero runtime external egress and zero Worker/DO overhead; offline-capable fallback with deterministic CARv2 archives',
  ],
  [HOJIN_SHIJO_OPTION_B]: [
    'Delivers integrated domain chips quickly but requires updating multiple unrelated test suites',
    'Couples hojin/shijo release to existing 5-shard <30 KiB budget and 23-domain catalog assertions',
    'hojin 1,568-point GeoJSON exceeds the 30 KiB gzipped summary shard cap enforced by l0-domain-shards-manifest.mts',
    'Creates merge conflict surface with concurrent PRs editing catalog or manifest files',
    'Requires rewriting pinned CIDs in existing tests and worker fixtures',
    'Comparable runtime cost but higher regression risk',
  ],
  [HOJIN_SHIJO_OPTION_C]: [
    'Blocked on external network reachability, API keys, and licensing',
    'Introduces external runtime lock-in and non-reproducible renders',
    'Violates standing rules: zero external CDN/basemap hosts, r2Used=false, B2-only',
    'Expands egress and privacy surface unnecessarily',
    'Adds API availability, rate-limit, and key-rotation complexity',
    'Incurs recurring external tile/API and R2 egress billing',
  ],
};

export function buildHojinShijoDesignDecision(): PositionMapDesignDecision {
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
    decisionId: HOJIN_SHIJO_DECISION_ID,
    question: 'How should Track 4 integrate hojin-chishiki (1,568 pts / 53 arcs) and shijo-chishiki (23 venues / 31 countries / 8 arcs) into Yataverse L0 3D GlobeView?',
    scope: HOJIN_SHIJO_SCOPE,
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
    observedAt: HOJIN_SHIJO_GENERATED_AT,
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
    decisionId: HOJIN_SHIJO_DECISION_ID,
    scope: HOJIN_SHIJO_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? HOJIN_SHIJO_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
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

export interface ShardExportSummary {
  readonly domain: 'hojin-chishiki' | 'shijo-chishiki';
  readonly sourceSha256: string;
  readonly exportDigestSha256: string;
  readonly inputsDigest: string;
  readonly projectionDigest: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly gzipBytes: number;
  readonly gzipSha256: string;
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
  readonly roundtripVerified: true;
}

function packDomainShard(
  domain: 'hojin-chishiki' | 'shijo-chishiki',
  payload: Record<string, unknown>,
  meta: {
    readonly sourceSha256: string;
    readonly exportDigestSha256: string;
    readonly inputsDigest: string;
    readonly projectionDigest: string;
    readonly b2OntologyCid: string;
    readonly catalogHeadSeq1Cid: string;
    readonly maxGzipBytes: number;
    readonly itemCount: number;
    readonly arcCount: number;
  },
): { readonly summary: ShardExportSummary; readonly carv2Bytes: Uint8Array; readonly gzipBytes: Uint8Array; readonly manifestCborBytes: Uint8Array } {
  const rawJson = canonicalJsonStringify(payload);
  const rawBytes = new TextEncoder().encode(rawJson);
  const rawSha256 = sha256Prefixed(rawBytes);
  const gzipBytes = deterministicGzip(rawBytes);
  if (gzipBytes.byteLength === 0 || gzipBytes.byteLength >= meta.maxGzipBytes) {
    throw new Error(`hojin-shijo-export-gzip-size: ${domain} expected 0 < bytes < ${meta.maxGzipBytes}, got ${gzipBytes.byteLength}`);
  }
  const gzipSha256 = sha256Prefixed(gzipBytes);
  const overlayCid = rawCid(gzipBytes);
  const overlayCidBytes = cidToBytes(overlayCid);
  if (!overlayCidBytes) throw new Error(`hojin-shijo-export-invalid-cid: ${overlayCid}`);

  const manifestObj = {
    schemaVersion: HOJIN_SHIJO_MANIFEST_SCHEMA,
    scope: HOJIN_SHIJO_SCOPE,
    parentIssue: HOJIN_SHIJO_PARENT_ISSUE,
    domain,
    generatedAt: HOJIN_SHIJO_GENERATED_AT,
    scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL,
    defaultProjection: HOJIN_SHIJO_L0_DEFAULT_PROJECTION,
    frameId: HOJIN_SHIJO_L0_FRAME_ID,
    basemapMode: HOJIN_SHIJO_L0_BASEMAP_MODE,
    sourceSha256: meta.sourceSha256,
    exportDigestSha256: meta.exportDigestSha256,
    inputsDigest: meta.inputsDigest,
    projectionDigest: meta.projectionDigest,
    b2OntologyCid: meta.b2OntologyCid,
    catalogHeadSeq1Cid: meta.catalogHeadSeq1Cid,
    overlayEncoding: 'gzip',
    overlayMediaType: 'application/json',
    overlayRawBytes: rawBytes.byteLength,
    overlayRawSha256: sha256Hex(rawBytes),
    overlayGzipBytes: gzipBytes.byteLength,
    overlayGzipSha256: sha256Hex(gzipBytes),
    overlayCid,
    overlayLink: { cid: overlayCidBytes },
    itemCount: meta.itemCount,
    arcCount: meta.arcCount,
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
  const header = parseCarV2Header(carv2.archiveBytes, carv2.archiveBytes.byteLength);
  const reader = new CarV2Reader(carv2.archiveBytes);
  const readManifest = reader.getBlock(manifestCid, { verify: true });
  const readOverlay = reader.getBlock(overlayCid, { verify: true });
  if (
    reader.roots[0] !== manifestCid
    || reader.indexedBlockCount !== 2
    || Buffer.compare(Buffer.from(readManifest), Buffer.from(manifestCborBytes)) !== 0
    || Buffer.compare(Buffer.from(readOverlay), Buffer.from(gzipBytes)) !== 0
  ) {
    throw new Error(`hojin-shijo-carv2-roundtrip-failed: ${domain}`);
  }
  return {
    carv2Bytes: carv2.archiveBytes,
    gzipBytes,
    manifestCborBytes,
    summary: Object.freeze({
      domain,
      sourceSha256: meta.sourceSha256,
      exportDigestSha256: meta.exportDigestSha256,
      inputsDigest: meta.inputsDigest,
      projectionDigest: meta.projectionDigest,
      rawBytes: rawBytes.byteLength,
      rawSha256,
      gzipBytes: gzipBytes.byteLength,
      gzipSha256,
      overlayCid,
      manifestCborBytes: manifestCborBytes.byteLength,
      manifestCborSha256,
      manifestCid,
      carv2Bytes: carv2.archiveBytes.byteLength,
      carv2Sha256: sha256Prefixed(carv2.archiveBytes),
      carv2DataOffset: header.dataOffset,
      carv2DataSize: header.dataSize,
      carv2IndexOffset: header.indexOffset,
      carv2IndexSize: carv2.indexSize,
      carv2IndexedBlockCount: reader.indexedBlockCount,
      roundtripVerified: true as const,
    }),
  };
}

export interface LazyLodMatrixEntry {
  readonly activeScale: string;
  readonly active: boolean;
  readonly getDatasetsCalls: number;
  readonly layerCount: number;
  readonly hojinPoints: number;
  readonly shijoVenues: number;
}

export interface HojinShijoGlobeReceipt {
  readonly exportSchema: typeof HOJIN_SHIJO_EXPORT_SCHEMA;
  readonly manifestSchema: typeof HOJIN_SHIJO_MANIFEST_SCHEMA;
  readonly projectionSchema: typeof HOJIN_SHIJO_L0_PROJECTION_SCHEMA;
  readonly overlaySchema: typeof HOJIN_SHIJO_OVERLAY_SCHEMA_VERSION;
  readonly scope: typeof HOJIN_SHIJO_SCOPE;
  readonly parentIssue: typeof HOJIN_SHIJO_PARENT_ISSUE;
  readonly taskIssue: typeof HOJIN_SHIJO_TASK_ISSUE;
  readonly generatedAt: typeof HOJIN_SHIJO_GENERATED_AT;
  readonly defaultProjection: typeof HOJIN_SHIJO_L0_DEFAULT_PROJECTION;
  readonly defaultDeckView: typeof HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW;
  readonly scaleLevel: typeof HOJIN_SHIJO_L0_SCALE_LEVEL;
  readonly frameId: typeof HOJIN_SHIJO_L0_FRAME_ID;
  readonly basemapMode: typeof HOJIN_SHIJO_L0_BASEMAP_MODE;
  readonly projectionDigest: string;
  readonly registry: typeof HOJIN_SHIJO_L0_OVERLAY_REGISTRY;
  readonly counts: {
    readonly hojin: {
      readonly totalPoints: number;
      readonly issuers: number;
      readonly nonprofits: number;
      readonly exchanges: number;
      readonly exchangesAdmitted: number;
      readonly exchangesRejected: number;
      readonly uniqueEntityIds: number;
      readonly duplicateSourceRows: number;
      readonly arcsCount: number;
      readonly countriesRepresented: number;
      readonly geojsonFeatureCount: number;
    };
    readonly shijo: {
      readonly venuesCount: number;
      readonly countriesMapped: number;
      readonly countriesUnmeasured: number;
      readonly arcsCount: number;
      readonly geojsonFeatureCount: number;
      readonly totalVenueEntities: number;
    };
  };
  readonly shards: {
    readonly hojin: ShardExportSummary;
    readonly shijo: ShardExportSummary;
  };
  readonly lazyLodScaleMatrix: readonly LazyLodMatrixEntry[];
  readonly checks: {
    readonly projectionValid: true;
    readonly carv2RoundtripVerified: true;
    readonly doubleRunByteIdentical: true;
    readonly nonL0ZeroCompute: true;
    readonly toggleOffZeroCompute: true;
    readonly shijoGzipUnder30KiB: true;
    readonly hojinGzipUnder256KiB: true;
  };
  readonly guardrails: typeof HOJIN_SHIJO_L0_GUARDRAILS;
  readonly designDecision: PositionMapDesignDecision;
  readonly receiptSha256: string;
}

export interface HojinShijoExportArtifacts {
  readonly receipt: HojinShijoGlobeReceipt;
  readonly receiptJson: string;
  readonly readmeMarkdown: string;
  readonly hojinCarv2Bytes: Uint8Array;
  readonly shijoCarv2Bytes: Uint8Array;
}

function buildOnce() {
  const proj = projectHojinShijoL0Globe({ scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL });
  const validation = validateHojinShijoL0GlobeProjection(proj);
  if (!validation.ok) {
    throw new Error(`hojin-shijo-projection-invalid: ${validation.issues.map((i) => `${i.path}:${i.code}`).join('; ')}`);
  }

  const hojinShard = packDomainShard(
    'hojin-chishiki',
    {
      schemaVersion: HOJIN_SHIJO_OVERLAY_SCHEMA_VERSION,
      domain: 'hojin-chishiki',
      provenance: proj.hojin.provenance,
      summary: proj.hojin.summary,
      points: proj.hojin.points,
      arcs: proj.hojin.arcs,
      countryAggregates: proj.hojin.countryAggregates,
    },
    {
      sourceSha256: proj.hojin.provenance.sourceSha256,
      exportDigestSha256: proj.hojin.provenance.exportDigestSha256,
      inputsDigest: proj.hojin.inputsDigest,
      projectionDigest: proj.hojin.projectionDigest,
      b2OntologyCid: proj.hojin.provenance.b2OntologyCid,
      catalogHeadSeq1Cid: proj.hojin.provenance.catalogHeadSeq1.headCid,
      maxGzipBytes: HOJIN_MAX_GZIP_BYTES,
      itemCount: proj.hojin.points.length,
      arcCount: proj.hojin.arcs.length,
    },
  );

  const shijoShard = packDomainShard(
    'shijo-chishiki',
    {
      schemaVersion: HOJIN_SHIJO_OVERLAY_SCHEMA_VERSION,
      domain: 'shijo-chishiki',
      provenance: proj.shijo.provenance,
      summary: proj.shijo.summary,
      venues: proj.shijo.venues,
      countries: proj.shijo.countries,
      unmeasuredRecords: proj.shijo.unmeasuredRecords,
      arcs: proj.shijo.arcs,
      geojson: proj.shijo.geojson,
    },
    {
      sourceSha256: proj.shijo.provenance.sourceSha256,
      exportDigestSha256: proj.shijo.provenance.exportDigestSha256,
      inputsDigest: proj.shijo.inputsDigest,
      projectionDigest: proj.shijo.projectionDigest,
      b2OntologyCid: proj.shijo.provenance.b2OntologyCid,
      catalogHeadSeq1Cid: proj.shijo.provenance.catalogHeadSeq1.headCid,
      maxGzipBytes: SHIJO_MAX_GZIP_BYTES,
      itemCount: proj.shijo.venues.length,
      arcCount: proj.shijo.arcs.length,
    },
  );

  // Verify toggle-off short-circuit
  let toggleOffCalls = 0;
  const offRes = buildHojinShijoGlobeOverlay({
    activeScale: HOJIN_SHIJO_L0_SCALE_LEVEL,
    showHojin: false,
    showShijo: false,
    getDatasets: () => {
      toggleOffCalls += 1;
      throw new Error('getDatasets must not run when both overlays are off');
    },
  });
  if (offRes.active || offRes.layers.length !== 0 || toggleOffCalls !== 0) {
    throw new Error('hojin-shijo-toggle-off-gate-failed');
  }

  // Verify Lazy LOD matrix across all non-L0 scales
  const lazyLodScaleMatrix: LazyLodMatrixEntry[] = LAZY_LOD_TEST_SCALES.map((scale) => {
    let getDatasetsCalls = 0;
    const res = buildHojinShijoGlobeOverlay({
      activeScale: scale,
      showHojin: true,
      showShijo: true,
      projectionMode: 'globe',
      theme: 'paper',
      getDatasets: () => {
        getDatasetsCalls += 1;
        return {
          hojin: {
            points: proj.hojin.points,
            arcs: proj.hojin.arcs,
            countryAggregates: proj.hojin.countryAggregates,
          },
          shijo: {
            venues: proj.shijo.venues,
            countries: proj.shijo.countries,
            unmeasuredRecords: proj.shijo.unmeasuredRecords,
            arcs: proj.shijo.arcs,
          },
        };
      },
    });
    if (scale === HOJIN_SHIJO_L0_SCALE_LEVEL) {
      if (!res.active || getDatasetsCalls !== 1 || res.layers.length !== 5 || res.computedHojinPoints !== 1568 || res.computedShijoVenues !== 23) {
        throw new Error('hojin-shijo-lod-failed: L0 active check failed');
      }
    } else if (res.active || getDatasetsCalls !== 0 || res.layers.length !== 0 || res.computedHojinPoints !== 0 || res.computedShijoVenues !== 0) {
      throw new Error(`hojin-shijo-lod-failed: scale ${scale} must zero-compute`);
    }
    return {
      activeScale: scale,
      active: res.active,
      getDatasetsCalls,
      layerCount: res.layers.length,
      hojinPoints: res.computedHojinPoints,
      shijoVenues: res.computedShijoVenues,
    };
  });

  return { proj, hojinShard, shijoShard, lazyLodScaleMatrix };
}

function renderReadme(receipt: HojinShijoGlobeReceipt): string {
  const h = receipt.shards.hojin;
  const s = receipt.shards.shijo;
  const hMeta = receipt.registry[0]!;
  const sMeta = receipt.registry[1]!;
  const lines = [
    '# Track 4: `hojin-chishiki` (1,568 pts) x `shijo-chishiki` (23 venues) L0 3D GlobeView Overlay (`AWAI-5052`)',
    '',
    `- Parent issue: \`${receipt.parentIssue}\` / Task issue: \`${receipt.taskIssue}\` / Scope: \`${receipt.scope}\``,
    `- Generated at (deterministic): \`${receipt.generatedAt}\``,
    `- Default projection: \`${receipt.defaultProjection}\` (\`${receipt.defaultDeckView}\`, basemap \`${receipt.basemapMode}\`)`,
    `- Scale gate: \`${receipt.scaleLevel}\` (\`${receipt.frameId}\`, \`eagerLoadSubEarth=false\`, toggle-off zero-compute)`,
    `- Combined projection digest: \`${receipt.projectionDigest}\``,
    `- Receipt SHA-256: \`${receipt.receiptSha256}\``,
    '',
    '## Upstream Source Provenance (read-only `cloud-itonami/itonami`)',
    '',
    '| Domain | PR / Commit | Path | Source SHA-256 | Export Digest SHA-256 | B2 Ontology CID | Catalog Head |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    `| \`hojin-chishiki\` | ${hMeta.sourcePr} (\`${hMeta.sourcePrCommit.slice(0, 8)}\`) | \`${hMeta.sourcePath}\` | \`${hMeta.sourceSha256}\` | \`${hMeta.exportDigestSha256}\` | \`${hMeta.b2OntologyCid}\` | seq 1 (\`${hMeta.catalogHeadSeq1.headCid.slice(0, 14)}...\`), seq 2: \`${hMeta.catalogHeadSeq2Status}\` |`,
    `| \`shijo-chishiki\` | ${sMeta.sourcePr} (\`${sMeta.sourcePrCommit.slice(0, 8)}\`) | \`${sMeta.sourcePath}\` | \`${sMeta.sourceSha256}\` | \`${sMeta.exportDigestSha256}\` | \`${sMeta.b2OntologyCid}\` | seq 1 (\`${sMeta.catalogHeadSeq1.headCid.slice(0, 14)}...\`), seq 2: \`${sMeta.catalogHeadSeq2Status}\` |`,
    '',
    '## Dataset Counts',
    '',
    `- **\`hojin-chishiki\`**: \`${receipt.counts.hojin.totalPoints}\` points (\`${receipt.counts.hojin.issuers}\` issuers + \`${receipt.counts.hojin.nonprofits}\` nonprofits + \`${receipt.counts.hojin.exchanges}\` exchanges [${receipt.counts.hojin.exchangesAdmitted} admitted / ${receipt.counts.hojin.exchangesRejected} rejected]; \`${receipt.counts.hojin.uniqueEntityIds}\` unique entity IDs + \`${receipt.counts.hojin.duplicateSourceRows}\` repeated SEC CIK source rows disambiguated by \`pointId\`), \`${receipt.counts.hojin.arcsCount}\` arcs, \`${receipt.counts.hojin.countriesRepresented}\` countries, \`${receipt.counts.hojin.geojsonFeatureCount}\` GeoJSON features.`,
    `- **\`shijo-chishiki\`**: \`${receipt.counts.shijo.venuesCount}\` MIC venues, \`${receipt.counts.shijo.countriesMapped}\` mapped countries + \`${receipt.counts.shijo.countriesUnmeasured}\` unmeasured (\`TW\`), \`${receipt.counts.shijo.arcsCount}\` arcs, \`${receipt.counts.shijo.geojsonFeatureCount}\` GeoJSON features, \`${receipt.counts.shijo.totalVenueEntities}\` venue entities.`,
    '',
    '## Deterministic CARv2 (`0x0401` MultihashIndexSorted) Shards',
    '',
    '| Domain | Raw JSON | Gzip JSON | Overlay CID | Manifest CID | CARv2 Bytes | CARv2 SHA-256 |',
    '| --- | ---: | ---: | --- | --- | ---: | --- |',
    `| \`hojin-chishiki\` | ${h.rawBytes} B | ${h.gzipBytes} B | \`${h.overlayCid}\` | \`${h.manifestCid}\` | ${h.carv2Bytes} B | \`${h.carv2Sha256}\` |`,
    `| \`shijo-chishiki\` | ${s.rawBytes} B | ${s.gzipBytes} B | \`${s.overlayCid}\` | \`${s.manifestCid}\` | ${s.carv2Bytes} B | \`${s.carv2Sha256}\` |`,
    '',
    '## Guardrails & Verification Checks',
    '',
    '- `b2Compatible=true`, `b2BackedOnly=true`, `r2Used=false`, `durableObjectsUsed=false`, `fullTextBytesHeld=0`, `piiExcluded=true`, `externalApisUsed=false`, `externalHosts=[]`, `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`.',
    '- `projectionValid=true`, `carv2RoundtripVerified=true`, `doubleRunByteIdentical=true`, `nonL0ZeroCompute=true`, `toggleOffZeroCompute=true`, `shijoGzipUnder30KiB=true`, `hojinGzipUnder256KiB=true`.',
    '- Full receipt JSON: [receipt.json](./receipt.json)',
    '- Live loopback HTTP probe (`GET /ontology/map`, `app.js`, `app.css`): [http-probe.json](./http-probe.json)',
    '- Handan closeout receipt (`gad`): [handan-receipt.json](./handan-receipt.json)',
    '',
  ];
  return lines.join('\n');
}

export function buildHojinShijoL0GlobeExportArtifacts(): HojinShijoExportArtifacts {
  const run1 = buildOnce();
  const run2 = buildOnce();
  if (
    Buffer.compare(Buffer.from(run1.hojinShard.carv2Bytes), Buffer.from(run2.hojinShard.carv2Bytes)) !== 0
    || Buffer.compare(Buffer.from(run1.shijoShard.carv2Bytes), Buffer.from(run2.shijoShard.carv2Bytes)) !== 0
    || run1.proj.projectionDigest !== run2.proj.projectionDigest
  ) {
    throw new Error('hojin-shijo-export-nondeterministic: double-run bytes differ');
  }

  const designDecision = buildHojinShijoDesignDecision();
  const bodyWithoutHash = {
    exportSchema: HOJIN_SHIJO_EXPORT_SCHEMA,
    manifestSchema: HOJIN_SHIJO_MANIFEST_SCHEMA,
    projectionSchema: HOJIN_SHIJO_L0_PROJECTION_SCHEMA,
    overlaySchema: HOJIN_SHIJO_OVERLAY_SCHEMA_VERSION,
    scope: HOJIN_SHIJO_SCOPE,
    parentIssue: HOJIN_SHIJO_PARENT_ISSUE,
    taskIssue: HOJIN_SHIJO_TASK_ISSUE,
    generatedAt: HOJIN_SHIJO_GENERATED_AT,
    defaultProjection: HOJIN_SHIJO_L0_DEFAULT_PROJECTION,
    defaultDeckView: HOJIN_SHIJO_L0_DEFAULT_DECK_VIEW,
    scaleLevel: HOJIN_SHIJO_L0_SCALE_LEVEL,
    frameId: HOJIN_SHIJO_L0_FRAME_ID,
    basemapMode: HOJIN_SHIJO_L0_BASEMAP_MODE,
    projectionDigest: run1.proj.projectionDigest,
    registry: HOJIN_SHIJO_L0_OVERLAY_REGISTRY,
    counts: {
      hojin: {
        totalPoints: run1.proj.hojin.summary.totalPoints,
        issuers: run1.proj.hojin.summary.issuers,
        nonprofits: run1.proj.hojin.summary.nonprofits,
        exchanges: run1.proj.hojin.summary.exchanges,
        exchangesAdmitted: run1.proj.hojin.summary.exchangesAdmitted,
        exchangesRejected: run1.proj.hojin.summary.exchangesRejected,
        uniqueEntityIds: run1.proj.hojin.summary.uniqueEntityIds,
        duplicateSourceRows: run1.proj.hojin.summary.duplicateSourceRows,
        arcsCount: run1.proj.hojin.summary.arcsCount,
        countriesRepresented: run1.proj.hojin.summary.countriesRepresented,
        geojsonFeatureCount: run1.proj.hojin.summary.geojsonFeatureCount,
      },
      shijo: {
        venuesCount: run1.proj.shijo.summary.venuesCount,
        countriesMapped: run1.proj.shijo.summary.countriesMapped,
        countriesUnmeasured: run1.proj.shijo.summary.countriesUnmeasured,
        arcsCount: run1.proj.shijo.summary.arcsCount,
        geojsonFeatureCount: run1.proj.shijo.summary.geojsonFeatureCount,
        totalVenueEntities: run1.proj.shijo.summary.totalVenueEntities,
      },
    },
    shards: {
      hojin: run1.hojinShard.summary,
      shijo: run1.shijoShard.summary,
    },
    lazyLodScaleMatrix: run1.lazyLodScaleMatrix,
    checks: {
      projectionValid: true as const,
      carv2RoundtripVerified: true as const,
      doubleRunByteIdentical: true as const,
      nonL0ZeroCompute: true as const,
      toggleOffZeroCompute: true as const,
      shijoGzipUnder30KiB: true as const,
      hojinGzipUnder256KiB: true as const,
    },
    guardrails: HOJIN_SHIJO_L0_GUARDRAILS,
    designDecision,
  };
  const receiptSha256 = sha256Prefixed(canonicalJsonStringify(bodyWithoutHash));
  const receipt: HojinShijoGlobeReceipt = {
    ...bodyWithoutHash,
    receiptSha256,
  };
  const receiptJson = JSON.stringify(receipt, null, 2) + '\n';
  const readmeMarkdown = renderReadme(receipt);
  return {
    receipt,
    receiptJson,
    readmeMarkdown,
    hojinCarv2Bytes: run1.hojinShard.carv2Bytes,
    shijoCarv2Bytes: run1.shijoShard.carv2Bytes,
  };
}

function parseCliArgs(argv: readonly string[]): { mode: 'validate-only' | 'dry-run' | 'check'; evidenceDir: string } {
  let mode: 'validate-only' | 'dry-run' | 'check' = 'validate-only';
  let evidenceDir = DEFAULT_EVIDENCE_DIR;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--check') {
      mode = 'check';
    } else if (arg === '--mode') {
      const next = argv[i + 1];
      if (next !== 'validate-only' && next !== 'dry-run') {
        throw new Error(`invalid --mode: ${String(next)}`);
      }
      mode = next;
      i += 1;
    } else if (arg === '--evidence-dir') {
      const next = argv[i + 1];
      if (!next) throw new Error('missing value for --evidence-dir');
      evidenceDir = path.resolve(next);
      i += 1;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return { mode, evidenceDir };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { mode, evidenceDir } = parseCliArgs(process.argv.slice(2));
  const artifacts = buildHojinShijoL0GlobeExportArtifacts();
  const receiptPath = path.join(evidenceDir, 'receipt.json');
  const readmePath = path.join(evidenceDir, 'README.md');

  if (mode === 'check') {
    if (!existsSync(receiptPath) || !existsSync(readmePath)) {
      console.error(`Missing evidence files in ${evidenceDir}`);
      process.exit(1);
    }
    const existingReceipt = readFileSync(receiptPath, 'utf8');
    const existingReadme = readFileSync(readmePath, 'utf8');
    if (existingReceipt !== artifacts.receiptJson || existingReadme !== artifacts.readmeMarkdown) {
      console.error('Evidence drift detected between generated output and committed files.');
      process.exit(1);
    }
    console.log(JSON.stringify({ ok: true, mode: 'check', receiptSha256: artifacts.receipt.receiptSha256 }));
  } else {
    if (mode === 'validate-only') {
      mkdirSync(evidenceDir, { recursive: true });
      writeFileSync(receiptPath, artifacts.receiptJson, 'utf8');
      writeFileSync(readmePath, artifacts.readmeMarkdown, 'utf8');
    }
    console.log(JSON.stringify({
      ok: true,
      mode,
      evidenceDir,
      hojinPoints: artifacts.receipt.counts.hojin.totalPoints,
      hojinArcs: artifacts.receipt.counts.hojin.arcsCount,
      hojinCarv2Bytes: artifacts.receipt.shards.hojin.carv2Bytes,
      shijoVenues: artifacts.receipt.counts.shijo.venuesCount,
      shijoCountries: artifacts.receipt.counts.shijo.countriesMapped,
      shijoArcs: artifacts.receipt.counts.shijo.arcsCount,
      shijoCarv2Bytes: artifacts.receipt.shards.shijo.carv2Bytes,
      receiptSha256: artifacts.receipt.receiptSha256,
    }));
  }
}
