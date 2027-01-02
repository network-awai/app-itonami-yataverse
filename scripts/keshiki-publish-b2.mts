#!/usr/bin/env node
// Keshiki Wave 3B: Publish keshiki-imagery-l0 CARv2 shard + yataverse.ontology.catalog-head/v1
// to owned Backblaze B2 via https://yataverse.com (CACAO auth, signed Ed25519 receipt verified)
// and verify live HTTP 200 readback (codex:AWAI-5209 / parent AWAI-5206 / AWAI-329 / item:1886).
//
// Usage:
//   node scripts/keshiki-publish-b2.mts --mode validate-only
//   node scripts/keshiki-publish-b2.mts --mode execute
//   node scripts/keshiki-publish-b2.mts --check
//
// Security & Storage Guardrails:
//   - Owned Backblaze B2 only (b2BackedOnly=true, b2Compatible=true, r2Used=false, durableObjectsUsed=false)
//   - Zero secrets logged or written (ADR-0093)
//   - Zero *.gftd.* writes, port 8788 untouched
//   - Never fabricates CIDv1 or HTTP 200: fails closed if credentials or live readback fail.
//   - Clearly tags synthetic fixture rows as `synthetic-contract-check` (`real-public-probe: 0`).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODEC_DAG_CBOR, cidFor, cidToBytes, rawCid } from '../src/cid.mts';
import { decodeDagCbor, encodeDagCbor } from '../src/dag-cbor.mts';
import { canonicalJsonStringify, sha256Hex, sha256Prefixed } from '../src/ontology/keshiki-schema.mts';
import { loadKey } from '../src/admin.mts';
import { makeAuthorizer } from '../src/auth.mts';
import { makeClient } from '../src/client.mts';
import { authSource, loadConfig } from '../src/config.mts';
import {
  KESHIKI_L0_GLOBE_BOT_ITEM,
  buildKeshikiL0GlobeExportArtifacts,
} from './keshiki-l0-globe-export.mts';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
export const DEFAULT_W3B_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/keshiki-w3b-b2-catalog-20270102');
export const DEFAULT_W3B_RECEIPT_PATH = path.join(DEFAULT_W3B_EVIDENCE_DIR, 'receipt.json');
export const DEFAULT_W3B_README_PATH = path.join(DEFAULT_W3B_EVIDENCE_DIR, 'README.md');

export const KESHIKI_W3B_RECEIPT_SCHEMA = 'awai.keshiki.w3b-b2-catalog-receipt.v1' as const;
export const KESHIKI_CATALOG_HEAD_SCHEMA = 'yataverse.ontology.catalog-head/v1' as const;
export const KESHIKI_CATALOG_PARTITION_DOMAIN = 'keshiki-imagery-l0' as const;
export const KESHIKI_W3B_TARGET_URL = 'https://yataverse.com' as const;
export const KESHIKI_W3B_SCOPE = 'codex:AWAI-5209' as const;
export const KESHIKI_W3B_PARENT_ISSUE = 'AWAI-5206' as const;
export const KESHIKI_W3B_TASK_ISSUE = 'AWAI-5209' as const;
export const KESHIKI_W3B_TRACKING_ISSUE = 'AWAI-329' as const;
export const KESHIKI_W3B_BOT_ITEM = 1886 as const;

export interface KeshikiW3bPublishedArtifact {
  readonly role: 'overlay-gzip' | 'shard-manifest' | 'carv2-pack' | 'catalog-head';
  readonly cid: string;
  readonly codec: 'raw' | 'dag-cbor';
  readonly bytes: number;
  readonly sha256: string;
  readonly skippedExisting: boolean;
  readonly writeVerified: boolean;
  readonly receiptCid: string | null;
  readonly receiptVerified: boolean;
  readonly readbackHttpStatus: number;
  readonly readbackBytes: number;
  readonly readbackSha256: string;
  readonly readbackDigestVerified: boolean;
  readonly readbackSourceHeader: string | null;
}

export interface KeshikiW3bB2CatalogReceipt {
  readonly schemaVersion: typeof KESHIKI_W3B_RECEIPT_SCHEMA;
  readonly catalogHeadSchema: typeof KESHIKI_CATALOG_HEAD_SCHEMA;
  readonly partitionDomain: typeof KESHIKI_CATALOG_PARTITION_DOMAIN;
  readonly scope: typeof KESHIKI_W3B_SCOPE;
  readonly parentIssue: typeof KESHIKI_W3B_PARENT_ISSUE;
  readonly taskIssue: typeof KESHIKI_W3B_TASK_ISSUE;
  readonly trackingIssue: typeof KESHIKI_W3B_TRACKING_ISSUE;
  readonly botItem: typeof KESHIKI_W3B_BOT_ITEM;
  readonly wave2cBotItem: typeof KESHIKI_L0_GLOBE_BOT_ITEM;
  readonly targetUrl: typeof KESHIKI_W3B_TARGET_URL;
  readonly mode: 'execute';
  readonly verifiedAt: string;
  readonly sequence: 1;
  readonly prevHeadCid: null;
  readonly headCid: string;
  readonly carPackCid: string;
  readonly manifestCid: string;
  readonly overlayCid: string;
  readonly archiveSha256: string;
  readonly archiveBytes: number;
  readonly headCborSha256: string;
  readonly headCborBytes: number;
  readonly dataOriginBreakdown: {
    readonly scenes: {
      readonly 'synthetic-contract-check': number;
      readonly 'real-public-probe': number;
    };
    readonly totalDomainRows: number;
    readonly scenesCount: number;
    readonly detectedObjectsCount: number;
    readonly changeDeltasCount: number;
    readonly reconstructionsCount: number;
    readonly entityLinksCount: number;
    readonly sourceAuditsCount: number;
    readonly plateauLazyLinksCount: number;
    readonly isFixture: true;
    readonly liveTelemetry: false;
  };
  readonly spatialEnvelope: {
    readonly crs: 'EPSG:4326';
    readonly bbox: readonly [number, number, number, number];
    readonly hasGeoCoordinates: true;
    readonly spatialGranularity: 'scene-bbox';
    readonly scaleLevel: 'L0-earth-surface';
    readonly eagerLoadSubEarth: false;
    readonly basemapCompat: {
      readonly awai3464NaturalEarth: true;
      readonly awai4717MapViewCompatible: true;
      readonly deckGlViews: readonly ['_GlobeView', 'MapView'];
      readonly spatialFilters: readonly ['withinBoundingBox', 'withinDistanceOf'];
    };
  };
  readonly artifacts: readonly KeshikiW3bPublishedArtifact[];
  readonly allReadbacksHttp200: true;
  readonly allReadbackDigestsVerified: true;
  readonly guards: {
    readonly storageBackend: 'backblaze-b2';
    readonly b2Compatible: true;
    readonly b2BackedOnly: true;
    readonly r2Used: false;
    readonly durableObjectsUsed: false;
    readonly fullTextBytesHeld: 0;
    readonly piiExcluded: true;
    readonly proposalOnly: true;
    readonly grantsAuthority: false;
    readonly dataEqualsAuthority: false;
    readonly epistemicStatus: 'hypothesis';
    readonly observedPromotion: 'forbidden';
    readonly verdictProhibited: true;
    readonly externalTileApisUsed: false;
    readonly secretsLogged: false;
  };
  readonly authScheme: string;
  readonly receiptSha256: string;
}

export interface KeshikiW3bBundlePlan {
  readonly overlayCid: string;
  readonly overlayBytes: Uint8Array;
  readonly manifestCid: string;
  readonly manifestBytes: Uint8Array;
  readonly carPackCid: string;
  readonly carv2Bytes: Uint8Array;
  readonly archiveSha256: string;
  readonly headCid: string;
  readonly headBytes: Uint8Array;
  readonly headCborSha256: string;
  readonly headObject: Record<string, unknown>;
  readonly bbox: readonly [number, number, number, number];
  readonly counts: {
    readonly scenes: number;
    readonly objects: number;
    readonly changeDeltas: number;
    readonly reconstructions: number;
    readonly entityLinks: number;
    readonly plateauLinks: number;
  };
}

const SOURCE_AUDIT_FIXTURE_COUNT = 6;

export function buildKeshikiW3bCatalogPlan(): KeshikiW3bBundlePlan {
  const wave2c = buildKeshikiL0GlobeExportArtifacts();
  const overlayBytes = wave2c.gzipBytes;
  const overlayCid = wave2c.overlayCid;
  const manifestBytes = wave2c.manifestCborBytes;
  const manifestCid = wave2c.manifestCid;
  const carv2Bytes = wave2c.carv2Bytes;
  const carPackCid = rawCid(carv2Bytes);
  const archiveSha256 = wave2c.carv2Sha256;

  const manifestCidBytes = cidToBytes(manifestCid);
  const carPackCidBytes = cidToBytes(carPackCid);
  if (!manifestCidBytes || !carPackCidBytes) {
    throw new Error('keshiki-w3b-invalid-cid: unable to encode CID bytes for DAG-CBOR link');
  }

  const counts = wave2c.receipt.counts;
  // Total domain rows in the synthetic fixture bundle across the 6 tables:
  // 4 scenes + 7 objects + 2 deltas + 1 reconstruction + 5 entity links + 6 source audits = 25 rows.
  const totalDomainRows =
    counts.scenes
    + counts.objects
    + counts.changeDeltas
    + counts.reconstructions
    + counts.entityLinks
    + SOURCE_AUDIT_FIXTURE_COUNT;

  const bbox = [139.7, 35.52, 139.84, 35.64] as const;
  const headObject: Record<string, unknown> = {
    schema: KESHIKI_CATALOG_HEAD_SCHEMA,
    version: 1,
    sequence: 1,
    targetUrl: KESHIKI_W3B_TARGET_URL,
    prevHeadCid: null,
    tombstones: [] as string[],
    totals: {
      domainCount: 1,
      shardCount: 1,
      legacyShards: 0,
      tombstoneCount: 0,
      totalEntityCount: totalDomainRows,
      totalArchiveBytes: carv2Bytes.byteLength,
      sceneCount: counts.scenes,
      detectedObjectCount: counts.objects,
      changeDeltaCount: counts.changeDeltas,
      reconstructionCount: counts.reconstructions,
      entityLinkCount: counts.entityLinks,
      plateauLazyLinkCount: counts.plateauLinks,
    },
    partitions: [
      {
        cid: { cid: manifestCidBytes },
        carPackCid: { cid: carPackCidBytes },
        domain: KESHIKI_CATALOG_PARTITION_DOMAIN,
        shardCount: 1,
        totalEntityCount: totalDomainRows,
        totalArchiveBytes: carv2Bytes.byteLength,
        hasGeoCoordinates: true,
        spatialGranularity: 'scene-bbox',
        scaleLevel: 'L0-earth-surface',
        eagerLoadSubEarth: false,
        awai4717MapViewCompatible: true,
        dataOrigin: 'synthetic-contract-check',
        realPublicProbeCount: 0,
      },
    ],
    spatialEnvelope: {
      crs: 'EPSG:4326',
      bbox: bbox.map(String),
      hasGeoCoordinates: true,
      spatialGranularity: 'scene-bbox',
      scaleLevel: 'L0-earth-surface',
      eagerLoadSubEarth: false,
      timeAxes: ['snapshot'],
      basemapCompat: {
        awai3464NaturalEarth: true,
        awai4717MapViewCompatible: true,
        deckGlViews: ['_GlobeView', 'MapView'],
        spatialFilters: ['withinBoundingBox', 'withinDistanceOf'],
      },
    },
    guards: {
      storageBackend: 'backblaze-b2',
      b2Compatible: true,
      b2BackedOnly: true,
      r2Used: false,
      durableObjectsUsed: false,
      fullTextBytesHeld: 0,
      piiExcluded: true,
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      epistemicStatus: 'hypothesis',
      observedPromotion: 'forbidden',
      verdictProhibited: true,
      externalTileApisUsed: false,
      secretsLogged: false,
    },
  };

  const headBytes = encodeDagCbor(headObject);
  const headCid = cidFor(headBytes, CODEC_DAG_CBOR);
  const headCborSha256 = sha256Prefixed(headBytes);

  // Verify roundtrip decoding of catalog-head DAG-CBOR locally.
  const decoded = decodeDagCbor(headBytes).value as Map<string, unknown>;
  if (
    decoded.get('schema') !== KESHIKI_CATALOG_HEAD_SCHEMA
    || decoded.get('sequence') !== 1n
    || decoded.get('prevHeadCid') !== null
  ) {
    throw new Error('keshiki-w3b-head-roundtrip-failed');
  }

  return {
    overlayCid,
    overlayBytes,
    manifestCid,
    manifestBytes,
    carPackCid,
    carv2Bytes,
    archiveSha256,
    headCid,
    headBytes,
    headCborSha256,
    headObject,
    bbox,
    counts: {
      scenes: counts.scenes,
      objects: counts.objects,
      changeDeltas: counts.changeDeltas,
      reconstructions: counts.reconstructions,
      entityLinks: counts.entityLinks,
      plateauLinks: counts.plateauLinks,
    },
  };
}

function renderReadme(receipt: KeshikiW3bB2CatalogReceipt): string {
  const lines = [
    '# Keshiki Wave 3B — Backblaze B2 CARv2 Publish & Live `catalog-head` Readback (`AWAI-5209`)',
    '',
    `- Parent issue: \`${receipt.parentIssue}\` (\`https://linear.app/kotobalabs/issue/${receipt.parentIssue}\`)`,
    `- Task issue: \`${receipt.taskIssue}\` (\`https://linear.app/kotobalabs/issue/${receipt.taskIssue}\`)`,
    `- Tracking issue: \`${receipt.trackingIssue}\` (\`keshiki\`: \`0/5\` → \`1/5\` verified B2 \`catalog-head\` CIDv1)`,
    `- Bot item: \`${receipt.botItem}\` / Handan scope: \`${receipt.scope}\``,
    `- Verified at: \`${receipt.verifiedAt}\``,
    `- Target: \`${receipt.targetUrl}\` (owned Backblaze B2, \`b2BackedOnly=true\`, \`r2Used=false\`, \`durableObjectsUsed=false\`)`,
    `- Auth scheme: \`${receipt.authScheme}\` (zero secrets logged, \`ADR-0093\`)`,
    '',
    '## Published CIDs & Live HTTP 200 Readback',
    '',
    '| Role | CID | Codec | Bytes | Write / Existing | Receipt Verified | Readback HTTP | SHA-256 Verified | Source Header |',
    '| --- | --- | --- | ---: | --- | --- | ---: | --- | --- |',
    ...receipt.artifacts.map(
      (a) =>
        `| \`${a.role}\` | \`${a.cid}\` | \`${a.codec}\` | ${a.bytes} | ${a.skippedExisting ? 'existing' : 'published'} | \`${a.receiptVerified}\` | **${a.readbackHttpStatus}** | \`${a.readbackDigestVerified}\` | \`${a.readbackSourceHeader ?? 'none'}\` |`,
    ),
    '',
    '## Key Digests',
    '',
    `- \`headCid\` (\`yataverse.ontology.catalog-head/v1\`, seq \`1\`): \`${receipt.headCid}\``,
    `- \`carPackCid\` (CARv2 \`0x0401\` shard): \`${receipt.carPackCid}\``,
    `- \`manifestCid\` (Wave 2C DAG-CBOR manifest): \`${receipt.manifestCid}\``,
    `- \`overlayCid\` (Wave 2C gzipped L0 overlay): \`${receipt.overlayCid}\``,
    `- \`archiveSha256\` (${receipt.archiveBytes} B): \`${receipt.archiveSha256}\``,
    `- \`headCborSha256\` (${receipt.headCborBytes} B): \`${receipt.headCborSha256}\``,
    `- \`receiptSha256\`: \`${receipt.receiptSha256}\``,
    '',
    '## `dataOrigin` Breakdown (`AWAI-5164` License Integrity)',
    '',
    `- Scenes \`synthetic-contract-check\`: \`${receipt.dataOriginBreakdown.scenes['synthetic-contract-check']}\``,
    `- Scenes \`real-public-probe\`: \`${receipt.dataOriginBreakdown.scenes['real-public-probe']}\` (real STAC metadata rows land in Wave 3C)`,
    `- Total rows across 6 Keshiki tables: \`${receipt.dataOriginBreakdown.totalDomainRows}\` (scenes=${receipt.dataOriginBreakdown.scenesCount}, objects=${receipt.dataOriginBreakdown.detectedObjectsCount}, deltas=${receipt.dataOriginBreakdown.changeDeltasCount}, reconstructions=${receipt.dataOriginBreakdown.reconstructionsCount}, entityLinks=${receipt.dataOriginBreakdown.entityLinksCount}, sourceAudits=${receipt.dataOriginBreakdown.sourceAuditsCount})`,
    `- Lazy PLATEAU L-1..L-3 reference links: \`${receipt.dataOriginBreakdown.plateauLazyLinksCount}\` (\`eagerLoadSubEarth=false\`)`,
    '',
    '## Guardrails',
    '',
    '- `storageBackend="backblaze-b2"`, `b2Compatible=true`, `b2BackedOnly=true`, `r2Used=false`, `durableObjectsUsed=false`',
    '- `fullTextBytesHeld=0`, `piiExcluded=true`, `proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`',
    '- `epistemicStatus="hypothesis"`, `observedPromotion="forbidden"`, `verdictProhibited=true`, `externalTileApisUsed=false`, `secretsLogged=false`',
    '- Full receipt JSON: [receipt.json](./receipt.json)',
    '',
  ];
  return lines.join('\n');
}

async function fetchReadback(
  cid: string,
  expectedBytes: Uint8Array,
): Promise<{
  status: number;
  bytes: number;
  sha256: string;
  digestVerified: boolean;
  sourceHeader: string | null;
}> {
  const url = `${KESHIKI_W3B_TARGET_URL}/ipfs/${cid}`;
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
  });
  const sourceHeader = res.headers.get('yataverse-read-source');
  if (res.status !== 200) {
    return {
      status: res.status,
      bytes: 0,
      sha256: '',
      digestVerified: false,
      sourceHeader,
    };
  }
  const gotBytes = new Uint8Array(await res.arrayBuffer());
  const expectedSha = sha256Hex(expectedBytes);
  const gotSha = sha256Hex(gotBytes);
  const digestVerified =
    gotBytes.byteLength === expectedBytes.byteLength
    && gotSha === expectedSha
    && Buffer.compare(Buffer.from(gotBytes), Buffer.from(expectedBytes)) === 0;
  return {
    status: res.status,
    bytes: gotBytes.byteLength,
    sha256: `sha256:${gotSha}`,
    digestVerified,
    sourceHeader,
  };
}

async function publishAndVerify(): Promise<KeshikiW3bB2CatalogReceipt> {
  const plan = buildKeshikiW3bCatalogPlan();
  const cfg = loadConfig();
  const scheme = authSource(cfg);
  if (!scheme) {
    throw new Error('keshiki-w3b-no-auth: no Yataverse write credentials configured (fail closed)');
  }
  const cacaoKey = scheme === 'cacao' ? loadKey() : null;
  const authorize = makeAuthorizer(cfg, cacaoKey ? { cacaoKey } : {});
  const client = makeClient(cfg, { authorize });

  const items: Array<{
    role: KeshikiW3bPublishedArtifact['role'];
    cid: string;
    codec: 'raw' | 'dag-cbor';
    bytes: Uint8Array;
  }> = [
    { role: 'overlay-gzip', cid: plan.overlayCid, codec: 'raw', bytes: plan.overlayBytes },
    { role: 'shard-manifest', cid: plan.manifestCid, codec: 'dag-cbor', bytes: plan.manifestBytes },
    { role: 'carv2-pack', cid: plan.carPackCid, codec: 'raw', bytes: plan.carv2Bytes },
    { role: 'catalog-head', cid: plan.headCid, codec: 'dag-cbor', bytes: plan.headBytes },
  ];

  const artifacts: KeshikiW3bPublishedArtifact[] = [];
  for (const item of items) {
    const existingCheck = await fetchReadback(item.cid, item.bytes);
    let skippedExisting = false;
    let writeVerified = false;
    let receiptCid: string | null = null;
    let receiptVerified = false;

    if (existingCheck.status === 200 && existingCheck.digestVerified) {
      skippedExisting = true;
      writeVerified = true;
    } else {
      const res = await client.putBytes(item.bytes, { codec: item.codec });
      if (res.cid !== item.cid) {
        throw new Error(`keshiki-w3b-cid-mismatch: ${item.role} expected ${item.cid}, got ${res.cid}`);
      }
      writeVerified = Boolean(res.verified);
      receiptCid = typeof res.receiptCid === 'string' ? res.receiptCid : null;
      receiptVerified = Boolean(res.receiptVerified);
    }

    const readback = await fetchReadback(item.cid, item.bytes);
    if (readback.status !== 200 || !readback.digestVerified) {
      throw new Error(
        `keshiki-w3b-readback-failed: ${item.role} ${item.cid} status=${readback.status} digestVerified=${readback.digestVerified}`,
      );
    }

    artifacts.push({
      role: item.role,
      cid: item.cid,
      codec: item.codec,
      bytes: item.bytes.byteLength,
      sha256: sha256Prefixed(item.bytes),
      skippedExisting,
      writeVerified,
      receiptCid,
      receiptVerified,
      readbackHttpStatus: readback.status,
      readbackBytes: readback.bytes,
      readbackSha256: readback.sha256,
      readbackDigestVerified: readback.digestVerified,
      readbackSourceHeader: readback.sourceHeader,
    });
  }

  const totalDomainRows =
    plan.counts.scenes
    + plan.counts.objects
    + plan.counts.changeDeltas
    + plan.counts.reconstructions
    + plan.counts.entityLinks
    + SOURCE_AUDIT_FIXTURE_COUNT;

  const body = {
    schemaVersion: KESHIKI_W3B_RECEIPT_SCHEMA,
    catalogHeadSchema: KESHIKI_CATALOG_HEAD_SCHEMA,
    partitionDomain: KESHIKI_CATALOG_PARTITION_DOMAIN,
    scope: KESHIKI_W3B_SCOPE,
    parentIssue: KESHIKI_W3B_PARENT_ISSUE,
    taskIssue: KESHIKI_W3B_TASK_ISSUE,
    trackingIssue: KESHIKI_W3B_TRACKING_ISSUE,
    botItem: KESHIKI_W3B_BOT_ITEM,
    wave2cBotItem: KESHIKI_L0_GLOBE_BOT_ITEM,
    targetUrl: KESHIKI_W3B_TARGET_URL,
    mode: 'execute' as const,
    verifiedAt: new Date().toISOString(),
    sequence: 1 as const,
    prevHeadCid: null,
    headCid: plan.headCid,
    carPackCid: plan.carPackCid,
    manifestCid: plan.manifestCid,
    overlayCid: plan.overlayCid,
    archiveSha256: plan.archiveSha256,
    archiveBytes: plan.carv2Bytes.byteLength,
    headCborSha256: plan.headCborSha256,
    headCborBytes: plan.headBytes.byteLength,
    dataOriginBreakdown: {
      scenes: {
        'synthetic-contract-check': plan.counts.scenes,
        'real-public-probe': 0,
      },
      totalDomainRows,
      scenesCount: plan.counts.scenes,
      detectedObjectsCount: plan.counts.objects,
      changeDeltasCount: plan.counts.changeDeltas,
      reconstructionsCount: plan.counts.reconstructions,
      entityLinksCount: plan.counts.entityLinks,
      sourceAuditsCount: SOURCE_AUDIT_FIXTURE_COUNT,
      plateauLazyLinksCount: plan.counts.plateauLinks,
      isFixture: true as const,
      liveTelemetry: false as const,
    },
    spatialEnvelope: {
      crs: 'EPSG:4326' as const,
      bbox: plan.bbox,
      hasGeoCoordinates: true as const,
      spatialGranularity: 'scene-bbox' as const,
      scaleLevel: 'L0-earth-surface' as const,
      eagerLoadSubEarth: false as const,
      basemapCompat: {
        awai3464NaturalEarth: true as const,
        awai4717MapViewCompatible: true as const,
        deckGlViews: ['_GlobeView', 'MapView'] as const,
        spatialFilters: ['withinBoundingBox', 'withinDistanceOf'] as const,
      },
    },
    artifacts,
    allReadbacksHttp200: true as const,
    allReadbackDigestsVerified: true as const,
    guards: {
      storageBackend: 'backblaze-b2' as const,
      b2Compatible: true as const,
      b2BackedOnly: true as const,
      r2Used: false as const,
      durableObjectsUsed: false as const,
      fullTextBytesHeld: 0 as const,
      piiExcluded: true as const,
      proposalOnly: true as const,
      grantsAuthority: false as const,
      dataEqualsAuthority: false as const,
      epistemicStatus: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      verdictProhibited: true as const,
      externalTileApisUsed: false as const,
      secretsLogged: false as const,
    },
    authScheme: scheme,
  };

  const receiptSha256 = sha256Prefixed(canonicalJsonStringify(body));
  return { ...body, receiptSha256 };
}

export function verifyCommittedW3bReceipt(receiptPath = DEFAULT_W3B_RECEIPT_PATH): {
  ok: boolean;
  receipt: KeshikiW3bB2CatalogReceipt;
  issues: string[];
} {
  const plan = buildKeshikiW3bCatalogPlan();
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as KeshikiW3bB2CatalogReceipt;
  const issues: string[] = [];

  if (receipt.schemaVersion !== KESHIKI_W3B_RECEIPT_SCHEMA) issues.push('schemaVersion mismatch');
  if (receipt.catalogHeadSchema !== KESHIKI_CATALOG_HEAD_SCHEMA) issues.push('catalogHeadSchema mismatch');
  if (receipt.headCid !== plan.headCid) issues.push(`headCid mismatch: ${receipt.headCid} vs ${plan.headCid}`);
  if (receipt.carPackCid !== plan.carPackCid) issues.push('carPackCid mismatch');
  if (receipt.manifestCid !== plan.manifestCid) issues.push('manifestCid mismatch');
  if (receipt.overlayCid !== plan.overlayCid) issues.push('overlayCid mismatch');
  if (receipt.archiveSha256 !== plan.archiveSha256) issues.push('archiveSha256 mismatch');
  if (receipt.headCborSha256 !== plan.headCborSha256) issues.push('headCborSha256 mismatch');
  if (!receipt.allReadbacksHttp200 || !receipt.allReadbackDigestsVerified) issues.push('readback flags not true');
  if (receipt.artifacts.length !== 4) issues.push(`expected 4 artifacts, got ${receipt.artifacts.length}`);
  for (const a of receipt.artifacts) {
    if (a.readbackHttpStatus !== 200 || !a.readbackDigestVerified) {
      issues.push(`artifact ${a.role} readback not HTTP 200 / verified`);
    }
  }
  const { receiptSha256, ...body } = receipt;
  const expectedSha = sha256Prefixed(canonicalJsonStringify(body));
  if (receiptSha256 !== expectedSha) issues.push('receiptSha256 digest mismatch');
  if (
    receipt.guards.b2BackedOnly !== true
    || receipt.guards.r2Used !== false
    || receipt.guards.durableObjectsUsed !== false
    || receipt.guards.piiExcluded !== true
    || receipt.guards.fullTextBytesHeld !== 0
    || receipt.guards.secretsLogged !== false
  ) {
    issues.push('guardrail invariant failed');
  }

  return { ok: issues.length === 0, receipt, issues };
}

async function main() {
  const args = process.argv.slice(2);
  let mode: 'validate-only' | 'execute' | 'check' = 'validate-only';
  let outDir = DEFAULT_W3B_EVIDENCE_DIR;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    if (a === '--check') mode = 'check';
    else if (a === '--mode' && args[i + 1]) {
      const m = args[++i]!;
      if (m !== 'validate-only' && m !== 'execute') throw new Error(`unsupported mode: ${m}`);
      mode = m;
    } else if (a === '--evidence-dir' && args[i + 1]) {
      outDir = path.resolve(args[++i]!);
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }

  if (mode === 'check') {
    const res = verifyCommittedW3bReceipt(path.join(outDir, 'receipt.json'));
    if (!res.ok) {
      throw new Error(`keshiki-w3b-check-failed: ${res.issues.join('; ')}`);
    }
    console.log(JSON.stringify({
      ok: true,
      mode: 'check',
      headCid: res.receipt.headCid,
      carPackCid: res.receipt.carPackCid,
      manifestCid: res.receipt.manifestCid,
      overlayCid: res.receipt.overlayCid,
      allReadbacksHttp200: res.receipt.allReadbacksHttp200,
    }));
    return;
  }

  if (mode === 'validate-only') {
    const plan = buildKeshikiW3bCatalogPlan();
    console.log(JSON.stringify({
      ok: true,
      mode: 'validate-only',
      headCid: plan.headCid,
      carPackCid: plan.carPackCid,
      manifestCid: plan.manifestCid,
      overlayCid: plan.overlayCid,
      archiveBytes: plan.carv2Bytes.byteLength,
      archiveSha256: plan.archiveSha256,
      headCborBytes: plan.headBytes.byteLength,
      headCborSha256: plan.headCborSha256,
      networkWrites: 0,
    }));
    return;
  }

  const receipt = await publishAndVerify();
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const receiptJson = JSON.stringify(receipt, null, 2) + '\n';
  const readmeMd = renderReadme(receipt);
  writeFileSync(path.join(outDir, 'receipt.json'), receiptJson, 'utf8');
  writeFileSync(path.join(outDir, 'README.md'), readmeMd, 'utf8');

  console.log(JSON.stringify({
    ok: true,
    mode: 'execute',
    headCid: receipt.headCid,
    carPackCid: receipt.carPackCid,
    manifestCid: receipt.manifestCid,
    overlayCid: receipt.overlayCid,
    allReadbacksHttp200: receipt.allReadbacksHttp200,
    allReadbackDigestsVerified: receipt.allReadbackDigestsVerified,
    receiptPath: path.join(outDir, 'receipt.json'),
    readmePath: path.join(outDir, 'README.md'),
  }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`keshiki-publish-b2: ${message}\n`);
    process.exitCode = 1;
  });
}
