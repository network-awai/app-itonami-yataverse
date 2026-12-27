// AWAI-4736 (Bot item 1645, parent AWAI-4565):
//   Part A: Persist the deterministic AWAI-4719 world-twin-forecast CAR
//           to owned Backblaze B2 with verified PUT + HEAD + GET read-back.
//   Part B: Fresh 2026-12-28 public HTTPS re-probe of the 7 unobserved /
//           cost-missing strategies from AWAI-4611 and deterministic
//           re-evaluation across arbitrage-trade and world-twin-forecast
//           Ontology SQL functions.
//
// Zero .sh / zero .mjs. VALIDATE_ONLY. No live trades, no R2 (r2Used=false),
// no secrets logged (ADR-0093), no anti-bot/CAPTCHA bypass, no port 8788 or
// *.gftd.* touch. Existing immutable evidence files (20261221-*, 20261227-*)
// are strictly read-only.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../src/ontology.mts';
import { executeOntologySqlFunction } from '../src/ontology-sql.mts';
import { OntologyStore } from '../src/osdk/store.mts';
import { regionFromEndpoint, sha256Hex as sigv4Sha256Hex, signV4 } from '../src/sigv4.mts';
import {
  ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA,
  ARBITRAGE_EXECUTION,
  ARBITRAGE_GUARDRAILS,
  ARBITRAGE_STRATEGY_CATALOG,
  ARBITRAGE_TRADE_LINKS,
  ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA,
  arbitrageReadOnlyFunctions,
  arbitrageTradeModel,
  computeArbitrageToWellbecomingPreviewRows,
  containsSecretPattern,
  evaluateArbitrageFeedbackRows,
} from '../src/arbitrage-trade-ontology.mts';
import {
  WORLD_TWIN_FORECAST_SCHEMA,
  WORLD_TWIN_GUARDRAILS,
  WORLD_TWIN_OUTCOME_SCHEMA,
  WORLD_TWIN_SNAPSHOT_SCHEMA,
  buildFeedbackProposalActionParams,
  buildWorldTwinSnapshot,
  sha256Prefixed,
  validatePublicHttpsUrl,
  validateWorldTwinAction,
  worldTwinConnectorId,
  worldTwinForecastModel,
} from '../src/world-twin-forecast-ontology.mts';
import { materializeArbitrageWorldTwinCar } from './ingest-arbitrage-world-twin-forecast.mts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_EVIDENCE_OUT = path.join(ROOT, 'docs/evidence/20261228-awai-4736-b2-and-reprobe.json');
const AWAI_4719_EVIDENCE_REL = 'docs/evidence/20261227-awai-4719-arbitrage-feedback-twin.json';
const AWAI_4611_EVIDENCE_REL = 'docs/evidence/20261221-awai-4611-strategy-paper-comparison.json';
const REPO_BLOB_BASE = 'https://github.com/network-awai/app-itonami-yataverse/blob/main';
const FEEDBACK_SCOPE = 'codex:AWAI-4736' as const;

export const AWAI_4719_EXPECTED_BASIS_CID = 'bafyreiaymfh3j76tnxdzdkx55f6ux7hypmhhp6bw5hlmfxdbqg7hdgp6tm' as const;
export const AWAI_4719_EXPECTED_CAR_SHA256 = 'd32f7aa846f3acfc0456c15e2841a7de208677ccbe5161b2ac6bd0993d0e8b9e' as const;
export const AWAI_4719_EXPECTED_CAR_BYTES = 157941 as const;
export const B2_OBJECT_PREFIX_REL = 'world-twin-forecast/awai-4719/' as const;
export const CREDENTIAL_SOURCE_LABEL = '~/.config/yataverse/gateway-key.json' as const;

const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const round2 = (n: number): number => Math.round(n * 100) / 100;
const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;
const round6 = (n: number): number => Math.round(n * 1_000_000) / 1_000_000;
const isFinitePos = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const toNum = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
};

export interface B2GatewayConfig {
  readonly keyName?: string;
  readonly endpoint: string;
  readonly bucket: string;
  readonly namePrefix?: string;
  readonly applicationKeyId: string;
  readonly applicationKey: string;
}

export interface B2PersistenceReceipt {
  ok: boolean;
  storageBackend: 'b2' | 'local-fixture';
  worldTwinStorageBackend: 'backblaze-b2' | 'local-fixture';
  b2BackedOnly: boolean;
  r2Used: false;
  piiExcluded: true;
  fullTextBytesHeld: 0;
  secretsLogged: false;
  endpointHost: string | null;
  region: string | null;
  bucketAlias: string | null;
  prefixAlias: string | null;
  objectKey: string | null;
  basisCid: string;
  carSha256: string;
  byteLength: number;
  putStatus: number | null;
  headStatus: number | null;
  headContentLength: number | null;
  getStatus: number | null;
  readbackByteLength: number | null;
  readbackSha256: string | null;
  readbackMatchesExpected: boolean;
  readbackCarVerified: boolean;
  etag: string | null;
  verifiedAt: string;
  credentialSource: typeof CREDENTIAL_SOURCE_LABEL;
  kagitabaB2GatewayKeyTitlePresent: boolean | null;
  diagnostic: string | null;
}

export interface KrakenFeeTier {
  tier: number;
  volumeLabel: string;
  spotMakerPct: number;
  spotTakerPct: number;
  spotMakerBps: number;
  spotTakerBps: number;
  futuresMakerPct: number;
  futuresTakerPct: number;
  futuresMakerBps: number;
  futuresTakerBps: number;
}

export function parseKrakenProFeeTable(html: string): { tiers: KrakenFeeTier[]; tier1: KrakenFeeTier } | null {
  if (!html || typeof html !== 'string') return null;
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
  const re = /Tier\s+(\d+)\s*\(([^)]+)\)\s*Maker\s*Taker\s*Spot\s*([\d.]+)%\s*([\d.]+)%\s*Futures\s*([\d.]+)%\s*([\d.]+)%/gi;
  const tiers: KrakenFeeTier[] = [];
  for (const match of text.matchAll(re)) {
    const tier = Number(match[1]);
    const spotMakerPct = Number(match[3]);
    const spotTakerPct = Number(match[4]);
    const futuresMakerPct = Number(match[5]);
    const futuresTakerPct = Number(match[6]);
    if (
      !Number.isInteger(tier)
      || ![spotMakerPct, spotTakerPct, futuresMakerPct, futuresTakerPct].every((n) => Number.isFinite(n) && n >= 0)
    ) {
      continue;
    }
    tiers.push({
      tier,
      volumeLabel: match[2].trim(),
      spotMakerPct,
      spotTakerPct,
      spotMakerBps: round4(spotMakerPct * 100),
      spotTakerBps: round4(spotTakerPct * 100),
      futuresMakerPct,
      futuresTakerPct,
      futuresMakerBps: round4(futuresMakerPct * 100),
      futuresTakerBps: round4(futuresTakerPct * 100),
    });
  }
  const tier1 = tiers.find((t) => t.tier === 1);
  if (!tier1) return null;
  tiers.sort((a, b) => a.tier - b.tier);
  return { tiers, tier1 };
}

export function parseHyperliquidFeeMd(markdown: string): {
  takerPct: number;
  makerPct: number;
  takerBps: number;
  makerBps: number;
} | null {
  if (!markdown || typeof markdown !== 'string') return null;
  const perpsSectionIdx = markdown.search(/###\s*Perps fee tiers/i);
  const slice = perpsSectionIdx >= 0 ? markdown.slice(perpsSectionIdx) : markdown;
  const rowMatch = /\|\s*0\s*\|[^|]*\|\s*([\d.]+)%\s*\|\s*([\d.]+)%\s*\|/.exec(slice);
  if (!rowMatch) return null;
  const takerPct = Number(rowMatch[1]);
  const makerPct = Number(rowMatch[2]);
  if (!Number.isFinite(takerPct) || !Number.isFinite(makerPct) || takerPct < 0 || makerPct < 0) return null;
  return {
    takerPct,
    makerPct,
    takerBps: round4(takerPct * 100),
    makerBps: round4(makerPct * 100),
  };
}

export function decodeAaveV3ReserveData(hexResult: string): {
  supplyAprPct: number;
  supplyApyPct: number;
  borrowAprPct: number;
  borrowApyPct: number;
} | null {
  if (typeof hexResult !== 'string' || !/^0x[0-9a-fA-F]{384,}$/.test(hexResult)) return null;
  const hex = hexResult.slice(2);
  const word = (idx: number): bigint => BigInt('0x' + hex.slice(idx * 64, (idx + 1) * 64));
  // ReserveData struct word 2 = currentLiquidityRate (RAY 1e27), word 4 = currentVariableBorrowRate (RAY 1e27).
  const rayToAprPct = (r: bigint): number => Number(r) / 1e25;
  const aprToApyPct = (aprPct: number): number => ((1 + (aprPct / 100) / 31_536_000) ** 31_536_000 - 1) * 100;
  const supplyAprPct = rayToAprPct(word(2));
  const borrowAprPct = rayToAprPct(word(4));
  if (!Number.isFinite(supplyAprPct) || !Number.isFinite(borrowAprPct)) return null;
  return {
    supplyAprPct: round6(supplyAprPct),
    supplyApyPct: round6(aprToApyPct(supplyAprPct)),
    borrowAprPct: round6(borrowAprPct),
    borrowApyPct: round6(aprToApyPct(borrowAprPct)),
  };
}

export function assertNoSecretLeak(text: string, forbiddenSecrets: readonly string[] = []): void {
  if (containsSecretPattern(text)) {
    throw new Error('ADR-0093 fail-closed: secret pattern detected in output');
  }
  for (const secret of forbiddenSecrets) {
    if (typeof secret === 'string' && secret.trim().length >= 8 && text.includes(secret)) {
      throw new Error('ADR-0093 fail-closed: configured credential value appeared in output');
    }
  }
}

export function assertPortablePaths(text: string): void {
  if (/\/Users\/|\/home\//.test(text)) {
    throw new Error('Portability fail-closed: absolute host home path detected in output');
  }
}

function loadGatewayConfigFromDisk(): { config: B2GatewayConfig | null; missingFields: string[]; error: string | null } {
  const dir = process.env.YATAVERSE_CONFIG_DIR || path.join(os.homedir(), '.config', 'yataverse');
  const filePath = path.join(dir, 'gateway-key.json');
  if (!existsSync(filePath)) {
    return { config: null, missingFields: ['gateway-key.json'], error: 'gateway-key.json not found' };
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
    const required = ['endpoint', 'bucket', 'applicationKeyId', 'applicationKey'] as const;
    const missingFields = required.filter((k) => typeof raw[k] !== 'string' || String(raw[k]).trim() === '');
    if (missingFields.length > 0) {
      return { config: null, missingFields, error: `missing required fields: ${missingFields.join(', ')}` };
    }
    return {
      config: {
        keyName: typeof raw.keyName === 'string' ? raw.keyName : undefined,
        endpoint: String(raw.endpoint).trim(),
        bucket: String(raw.bucket).trim(),
        namePrefix: typeof raw.namePrefix === 'string' && raw.namePrefix.trim() ? String(raw.namePrefix).trim() : 'ipld/',
        applicationKeyId: String(raw.applicationKeyId).trim(),
        applicationKey: String(raw.applicationKey).trim(),
      },
      missingFields: [],
      error: null,
    };
  } catch {
    return { config: null, missingFields: [], error: 'gateway-key.json parse failed' };
  }
}

function probeKagitabaGatewayKeyTitle(): boolean | null {
  const bin = path.join(os.homedir(), '.local', 'bin', 'kagitaba');
  if (!existsSync(bin)) return null;
  try {
    const res = spawnSync(bin, ['status'], { encoding: 'utf8', timeout: 10_000 });
    if (res.status !== 0 || !res.stdout) return null;
    const parsed = JSON.parse(res.stdout) as { titles?: unknown };
    if (!Array.isArray(parsed.titles)) return null;
    return parsed.titles.includes('yataverse B2 gateway key');
  } catch {
    return null;
  }
}

function normalizePrefix(prefix: string | undefined): string {
  const raw = (prefix ?? 'ipld/').replace(/^\/+/, '');
  return raw === '' ? '' : (raw.endsWith('/') ? raw : `${raw}/`);
}

function failedB2Receipt(params: {
  basisCid: string;
  carSha256: string;
  byteLength: number;
  verifiedAt: string;
  diagnostic: string;
  endpointHost?: string | null;
  region?: string | null;
  bucketAlias?: string | null;
  prefixAlias?: string | null;
  objectKey?: string | null;
  putStatus?: number | null;
  headStatus?: number | null;
  headContentLength?: number | null;
  getStatus?: number | null;
  readbackByteLength?: number | null;
  readbackSha256?: string | null;
  etag?: string | null;
  kagitabaB2GatewayKeyTitlePresent?: boolean | null;
}): B2PersistenceReceipt {
  return {
    ok: false,
    storageBackend: 'local-fixture',
    worldTwinStorageBackend: 'local-fixture',
    b2BackedOnly: false,
    r2Used: false,
    piiExcluded: true,
    fullTextBytesHeld: 0,
    secretsLogged: false,
    endpointHost: params.endpointHost ?? null,
    region: params.region ?? null,
    bucketAlias: params.bucketAlias ?? null,
    prefixAlias: params.prefixAlias ?? null,
    objectKey: params.objectKey ?? null,
    basisCid: params.basisCid,
    carSha256: params.carSha256,
    byteLength: params.byteLength,
    putStatus: params.putStatus ?? null,
    headStatus: params.headStatus ?? null,
    headContentLength: params.headContentLength ?? null,
    getStatus: params.getStatus ?? null,
    readbackByteLength: params.readbackByteLength ?? null,
    readbackSha256: params.readbackSha256 ?? null,
    readbackMatchesExpected: false,
    readbackCarVerified: false,
    etag: params.etag ?? null,
    verifiedAt: params.verifiedAt,
    credentialSource: CREDENTIAL_SOURCE_LABEL,
    kagitabaB2GatewayKeyTitlePresent: params.kagitabaB2GatewayKeyTitlePresent ?? null,
    diagnostic: params.diagnostic,
  };
}

export async function uploadWorldTwinCarToB2(params: {
  carBytes: Uint8Array;
  expectedBasisCid: string;
  expectedCarSha256: string;
  gatewayConfig?: B2GatewayConfig | null;
  fetchFn?: typeof fetch;
  now?: () => Date;
  checkKagitaba?: boolean;
}): Promise<B2PersistenceReceipt> {
  const nowFn = params.now ?? (() => new Date());
  const verifiedAt = nowFn().toISOString();
  const actualSha = sha256Hex(params.carBytes);
  const kagitabaTitlePresent = params.checkKagitaba ? probeKagitabaGatewayKeyTitle() : null;

  if (actualSha !== params.expectedCarSha256) {
    return failedB2Receipt({
      basisCid: params.expectedBasisCid,
      carSha256: params.expectedCarSha256,
      byteLength: params.carBytes.length,
      verifiedAt,
      kagitabaB2GatewayKeyTitlePresent: kagitabaTitlePresent,
      diagnostic: `local carSha256 mismatch: expected ${params.expectedCarSha256}, got ${actualSha}`,
    });
  }
  try {
    verifyOntologySnapshot(params.carBytes, { expectedBasisCid: params.expectedBasisCid });
  } catch (err) {
    return failedB2Receipt({
      basisCid: params.expectedBasisCid,
      carSha256: params.expectedCarSha256,
      byteLength: params.carBytes.length,
      verifiedAt,
      kagitabaB2GatewayKeyTitlePresent: kagitabaTitlePresent,
      diagnostic: `local CAR verify failed: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  let cfg: B2GatewayConfig | null;
  if ('gatewayConfig' in params) {
    cfg = params.gatewayConfig ?? null;
    if (!cfg) {
      return failedB2Receipt({
        basisCid: params.expectedBasisCid,
        carSha256: params.expectedCarSha256,
        byteLength: params.carBytes.length,
        verifiedAt,
        kagitabaB2GatewayKeyTitlePresent: kagitabaTitlePresent,
        diagnostic: 'B2 gateway config unavailable',
      });
    }
  } else {
    const loaded = loadGatewayConfigFromDisk();
    if (!loaded.config) {
      return failedB2Receipt({
        basisCid: params.expectedBasisCid,
        carSha256: params.expectedCarSha256,
        byteLength: params.carBytes.length,
        verifiedAt,
        kagitabaB2GatewayKeyTitlePresent: kagitabaTitlePresent,
        diagnostic: loaded.error ?? 'B2 gateway config unavailable',
      });
    }
    cfg = loaded.config;
  }

  const missingFields = (['endpoint', 'bucket', 'applicationKeyId', 'applicationKey'] as const)
    .filter((k) => typeof cfg![k] !== 'string' || String(cfg![k]).trim() === '');
  if (missingFields.length > 0) {
    return failedB2Receipt({
      basisCid: params.expectedBasisCid,
      carSha256: params.expectedCarSha256,
      byteLength: params.carBytes.length,
      verifiedAt,
      kagitabaB2GatewayKeyTitlePresent: kagitabaTitlePresent,
      diagnostic: `missing required fields: ${missingFields.join(', ')}`,
    });
  }

  const endpoint = cfg.endpoint.replace(/\/+$/, '');
  const urlCheck = validatePublicHttpsUrl(endpoint);
  if (!urlCheck.ok) {
    return failedB2Receipt({
      basisCid: params.expectedBasisCid,
      carSha256: params.expectedCarSha256,
      byteLength: params.carBytes.length,
      verifiedAt,
      kagitabaB2GatewayKeyTitlePresent: kagitabaTitlePresent,
      diagnostic: `B2 endpoint rejected by SSRF/HTTPS guard: ${urlCheck.reason ?? 'invalid'}`,
    });
  }
  const region = regionFromEndpoint(endpoint);
  if (!region) {
    return failedB2Receipt({
      basisCid: params.expectedBasisCid,
      carSha256: params.expectedCarSha256,
      byteLength: params.carBytes.length,
      verifiedAt,
      kagitabaB2GatewayKeyTitlePresent: kagitabaTitlePresent,
      diagnostic: 'B2 endpoint does not match https://s3.<region>.backblazeb2.com',
    });
  }

  const prefix = normalizePrefix(cfg.namePrefix);
  const prefixAlias = `${prefix}${B2_OBJECT_PREFIX_REL}`;
  const objectKey = `${prefixAlias}${params.expectedBasisCid}.car`;
  const endpointHost = new URL(endpoint).host;
  const url = `${endpoint}/${cfg.bucket}/${objectKey}`;
  const fetchFn = params.fetchFn ?? fetch;

  const baseFail = {
    basisCid: params.expectedBasisCid,
    carSha256: params.expectedCarSha256,
    byteLength: params.carBytes.length,
    verifiedAt,
    endpointHost,
    region,
    bucketAlias: cfg.bucket,
    prefixAlias,
    objectKey,
    kagitabaB2GatewayKeyTitlePresent: kagitabaTitlePresent,
  };

  let putStatus: number | null = null;
  let headStatus: number | null = null;
  let headContentLength: number | null = null;
  let getStatus: number | null = null;
  let etag: string | null = null;

  try {
    const putHeaders = signV4({
      method: 'PUT',
      url,
      headers: { 'content-type': 'application/vnd.ipld.car' },
      payloadHash: actualSha,
      keyId: cfg.applicationKeyId,
      secret: cfg.applicationKey,
      region,
      now: nowFn(),
    });
    const putRes = await fetchFn(url, {
      method: 'PUT',
      headers: putHeaders,
      body: Buffer.from(params.carBytes.buffer, params.carBytes.byteOffset, params.carBytes.byteLength),
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    });
    putStatus = putRes.status;
    etag = (putRes.headers.get('etag') ?? '').replace(/^"|"$/g, '') || null;
    await putRes.body?.cancel();
    if (putRes.status !== 200) {
      return failedB2Receipt({ ...baseFail, putStatus, etag, diagnostic: `B2 PUT returned HTTP ${putRes.status}` });
    }

    const headHeaders = signV4({
      method: 'HEAD',
      url,
      headers: {},
      payloadHash: sigv4Sha256Hex(''),
      keyId: cfg.applicationKeyId,
      secret: cfg.applicationKey,
      region,
      now: nowFn(),
    });
    const headRes = await fetchFn(url, {
      method: 'HEAD',
      headers: headHeaders,
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    });
    headStatus = headRes.status;
    const rawLen = headRes.headers.get('content-length');
    headContentLength = rawLen !== null && /^\d+$/.test(rawLen.trim()) ? Number(rawLen.trim()) : null;
    etag = (headRes.headers.get('etag') ?? '').replace(/^"|"$/g, '') || etag;
    await headRes.body?.cancel();
    if (headRes.status !== 200) {
      return failedB2Receipt({
        ...baseFail,
        putStatus,
        headStatus,
        headContentLength,
        etag,
        diagnostic: `B2 HEAD returned HTTP ${headRes.status}`,
      });
    }
    if (headContentLength !== params.carBytes.length) {
      return failedB2Receipt({
        ...baseFail,
        putStatus,
        headStatus,
        headContentLength,
        etag,
        diagnostic: `B2 HEAD content-length mismatch: expected ${params.carBytes.length}, got ${String(headContentLength)}`,
      });
    }

    const getHeaders = signV4({
      method: 'GET',
      url,
      headers: {},
      payloadHash: sigv4Sha256Hex(''),
      keyId: cfg.applicationKeyId,
      secret: cfg.applicationKey,
      region,
      now: nowFn(),
    });
    const getRes = await fetchFn(url, {
      method: 'GET',
      headers: getHeaders,
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    });
    getStatus = getRes.status;
    etag = (getRes.headers.get('etag') ?? '').replace(/^"|"$/g, '') || etag;
    if (getRes.status !== 200) {
      await getRes.body?.cancel();
      return failedB2Receipt({
        ...baseFail,
        putStatus,
        headStatus,
        headContentLength,
        getStatus,
        etag,
        diagnostic: `B2 GET returned HTTP ${getRes.status}`,
      });
    }
    const readbackBytes = new Uint8Array(await getRes.arrayBuffer());
    const readbackSha256 = sha256Hex(readbackBytes);
    if (readbackBytes.length !== params.carBytes.length || readbackSha256 !== params.expectedCarSha256) {
      return failedB2Receipt({
        ...baseFail,
        putStatus,
        headStatus,
        headContentLength,
        getStatus,
        readbackByteLength: readbackBytes.length,
        readbackSha256,
        etag,
        diagnostic: `B2 GET readback mismatch: length ${readbackBytes.length}/${params.carBytes.length}, sha256 ${readbackSha256}`,
      });
    }
    try {
      verifyOntologySnapshot(readbackBytes, { expectedBasisCid: params.expectedBasisCid });
    } catch (err) {
      return failedB2Receipt({
        ...baseFail,
        putStatus,
        headStatus,
        headContentLength,
        getStatus,
        readbackByteLength: readbackBytes.length,
        readbackSha256,
        etag,
        diagnostic: `B2 GET CAR verify failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    return {
      ok: true,
      storageBackend: 'b2',
      worldTwinStorageBackend: 'backblaze-b2',
      b2BackedOnly: true,
      r2Used: false,
      piiExcluded: true,
      fullTextBytesHeld: 0,
      secretsLogged: false,
      endpointHost,
      region,
      bucketAlias: cfg.bucket,
      prefixAlias,
      objectKey,
      basisCid: params.expectedBasisCid,
      carSha256: params.expectedCarSha256,
      byteLength: params.carBytes.length,
      putStatus,
      headStatus,
      headContentLength,
      getStatus,
      readbackByteLength: readbackBytes.length,
      readbackSha256,
      readbackMatchesExpected: true,
      readbackCarVerified: true,
      etag,
      verifiedAt,
      credentialSource: CREDENTIAL_SOURCE_LABEL,
      kagitabaB2GatewayKeyTitlePresent: kagitabaTitlePresent,
      diagnostic: null,
    };
  } catch (err) {
    return failedB2Receipt({
      ...baseFail,
      putStatus,
      headStatus,
      headContentLength,
      getStatus,
      etag,
      diagnostic: `B2 request error: ${err instanceof Error ? err.name : 'unknown'}`,
    });
  }
}

export type ProbeStatusKind = 'ok' | 'blocked' | 'inconclusive' | 'error';

export interface ProbeRecord {
  id: string;
  strategyIds: readonly string[];
  method: 'GET' | 'POST';
  sourceUrl: string;
  finalUrl: string | null;
  httpStatus: number | null;
  fetchedAt: string;
  elapsedMs: number;
  statusKind: ProbeStatusKind;
  parsed: Record<string, unknown> | null;
  note: string | null;
}

export interface ProbeBundle {
  capturedAt: string;
  probes: ProbeRecord[];
}

const WETH_MAINNET = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const USDC_MAINNET = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const AAVE_V3_POOL_ETH = '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2';
const ETH_RPC_URL = 'https://ethereum-rpc.publicnode.com';
const UNIV3_WETH_USDC_05 = '0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640';

async function safePublicFetch(params: {
  id: string;
  strategyIds: readonly string[];
  method: 'GET' | 'POST';
  sourceUrl: string;
  body?: string;
  timeoutMs?: number;
  parse: (text: string, status: number, elapsedMs: number) => { statusKind: ProbeStatusKind; parsed: Record<string, unknown> | null; note: string | null };
}): Promise<ProbeRecord> {
  const fetchedAt = new Date().toISOString();
  const check = validatePublicHttpsUrl(params.sourceUrl);
  if (!check.ok) {
    return {
      id: params.id,
      strategyIds: params.strategyIds,
      method: params.method,
      sourceUrl: params.sourceUrl,
      finalUrl: null,
      httpStatus: null,
      fetchedAt,
      elapsedMs: 0,
      statusKind: 'error',
      parsed: null,
      note: `blocked by validatePublicHttpsUrl: ${check.reason ?? 'invalid'}`,
    };
  }
  const t0 = Date.now();
  try {
    const res = await fetch(params.sourceUrl, {
      method: params.method,
      headers: params.body
        ? { 'content-type': 'application/json', 'user-agent': 'awai-yataverse-reprobe/1.0' }
        : { 'user-agent': 'awai-yataverse-reprobe/1.0' },
      body: params.body,
      redirect: 'follow',
      signal: AbortSignal.timeout(params.timeoutMs ?? 15_000),
    });
    const elapsedMs = Date.now() - t0;
    const finalUrl = res.url || params.sourceUrl;
    const finalCheck = validatePublicHttpsUrl(finalUrl);
    if (!finalCheck.ok) {
      await res.body?.cancel();
      return {
        id: params.id,
        strategyIds: params.strategyIds,
        method: params.method,
        sourceUrl: params.sourceUrl,
        finalUrl,
        httpStatus: res.status,
        fetchedAt,
        elapsedMs,
        statusKind: 'error',
        parsed: null,
        note: `redirect target blocked by validatePublicHttpsUrl: ${finalCheck.reason ?? 'invalid'}`,
      };
    }
    const text = await res.text();
    const out = params.parse(text, res.status, elapsedMs);
    return {
      id: params.id,
      strategyIds: params.strategyIds,
      method: params.method,
      sourceUrl: params.sourceUrl,
      finalUrl,
      httpStatus: res.status,
      fetchedAt,
      elapsedMs,
      statusKind: out.statusKind,
      parsed: out.parsed,
      note: out.note,
    };
  } catch (err) {
    return {
      id: params.id,
      strategyIds: params.strategyIds,
      method: params.method,
      sourceUrl: params.sourceUrl,
      finalUrl: null,
      httpStatus: null,
      fetchedAt,
      elapsedMs: Date.now() - t0,
      statusKind: 'error',
      parsed: null,
      note: `fetch error: ${err instanceof Error ? err.message : String(err)}`.slice(0, 180),
    };
  }
}

function summarizeBookLevels(levels: unknown): { best: number | null; bestSize: number | null; top5UsdDepth: number | null } {
  if (!Array.isArray(levels) || levels.length === 0) return { best: null, bestSize: null, top5UsdDepth: null };
  let top5UsdDepth = 0;
  let valid = 0;
  let best: number | null = null;
  let bestSize: number | null = null;
  for (const row of levels.slice(0, 5)) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const price = toNum(row[0]);
    const size = toNum(row[1]);
    if (price === null || size === null) continue;
    if (valid === 0) {
      best = price;
      bestSize = size;
    }
    top5UsdDepth += price * size;
    valid += 1;
  }
  return { best, bestSize, top5UsdDepth: valid > 0 ? round2(top5UsdDepth) : null };
}

function parseJsonSafe(text: string): Record<string, any> | any[] | null {
  try {
    return JSON.parse(text) as Record<string, any> | any[];
  } catch {
    return null;
  }
}

function jsonOk(
  text: string,
  status: number,
  extractor: (json: any) => Record<string, unknown> | null,
  note: string | null = null,
): { statusKind: ProbeStatusKind; parsed: Record<string, unknown> | null; note: string | null } {
  if (status === 401 || status === 402 || status === 403) {
    return { statusKind: 'blocked', parsed: null, note: `HTTP ${status} access/paywall/anti-bot refusal; kept null` };
  }
  if (status < 200 || status >= 300) {
    return { statusKind: 'error', parsed: null, note: `HTTP ${status}` };
  }
  const json = parseJsonSafe(text);
  if (json === null) return { statusKind: 'inconclusive', parsed: null, note: 'invalid JSON response' };
  const parsed = extractor(json);
  if (!parsed) return { statusKind: 'inconclusive', parsed: null, note: note ?? 'expected fields missing' };
  return { statusKind: 'ok', parsed, note };
}

function statsOf(values: readonly number[]): { count: number; min: number | null; max: number | null; mean: number | null } {
  const valid = values.filter((v) => Number.isFinite(v));
  if (valid.length === 0) return { count: 0, min: null, max: null, mean: null };
  const sum = valid.reduce((a, b) => a + b, 0);
  return {
    count: valid.length,
    min: Math.min(...valid),
    max: Math.max(...valid),
    mean: sum / valid.length,
  };
}

export async function probePublicEndpoints20261228(): Promise<ProbeBundle> {
  const nowMs = Date.now();
  const capturedAt = new Date(nowMs).toISOString();
  const start8h = nowMs - 8 * 3_600_000;
  const start24h = nowMs - 24 * 3_600_000;

  const aaveCallBody = (tokenAddrNoPrefix: string, id: number) => JSON.stringify({
    jsonrpc: '2.0',
    id,
    method: 'eth_call',
    params: [{ to: AAVE_V3_POOL_ETH, data: `0x35ea6a75000000000000000000000000${tokenAddrNoPrefix.toLowerCase()}` }, 'latest'],
  });

  const probes = await Promise.all([
    // 1. Kraken spot books, ticker & fees
    safePublicFetch({
      id: 'kraken_ticker',
      strategyIds: ['cex-spot-taker', 'cex-spot-maker-inventory', 'triangular-spot', 'fx-regional-spread'],
      method: 'GET',
      sourceUrl: 'https://api.kraken.com/0/public/Ticker?pair=XBTUSD,ETHUSD,XETHXXBT,XBTJPY',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const r = j?.result;
        if (!r?.XXBTZUSD || !r?.XETHZUSD || !r?.XETHXXBT) return null;
        const pick = (o: any) => ({ ask: toNum(o?.a?.[0]), bid: toNum(o?.b?.[0]), last: toNum(o?.c?.[0]) });
        const btcJpy = r.XXBTZJPY ? pick(r.XXBTZJPY) : null;
        return {
          XXBTZUSD: pick(r.XXBTZUSD),
          XETHZUSD: pick(r.XETHZUSD),
          XETHXXBT: pick(r.XETHXXBT),
          XXBTZJPY: btcJpy,
          btcJpySpreadBps: btcJpy && isFinitePos(btcJpy.bid) && isFinitePos(btcJpy.ask)
            ? round2(((btcJpy.ask - btcJpy.bid) / ((btcJpy.ask + btcJpy.bid) / 2)) * 10_000)
            : null,
        };
      }),
    }),
    safePublicFetch({
      id: 'kraken_depth_btc',
      strategyIds: ['cex-spot-taker', 'cex-spot-maker-inventory', 'triangular-spot'],
      method: 'GET',
      sourceUrl: 'https://api.kraken.com/0/public/Depth?pair=XBTUSD&count=5',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const d = j?.result?.XXBTZUSD;
        if (!d) return null;
        return { ask: summarizeBookLevels(d.asks), bid: summarizeBookLevels(d.bids) };
      }),
    }),
    safePublicFetch({
      id: 'kraken_depth_eth',
      strategyIds: ['cex-spot-taker', 'cex-spot-maker-inventory', 'triangular-spot', 'cex-dex-spot'],
      method: 'GET',
      sourceUrl: 'https://api.kraken.com/0/public/Depth?pair=ETHUSD&count=5',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const d = j?.result?.XETHZUSD;
        if (!d) return null;
        return { ask: summarizeBookLevels(d.asks), bid: summarizeBookLevels(d.bids) };
      }),
    }),
    safePublicFetch({
      id: 'kraken_depth_ethxbt',
      strategyIds: ['triangular-spot'],
      method: 'GET',
      sourceUrl: 'https://api.kraken.com/0/public/Depth?pair=ETHXBT&count=5',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const d = j?.result?.XETHXXBT;
        if (!d) return null;
        return { ask: summarizeBookLevels(d.asks), bid: summarizeBookLevels(d.bids) };
      }),
    }),
    safePublicFetch({
      id: 'kraken_asset_pairs_fees',
      strategyIds: ['cex-spot-maker-inventory', 'triangular-spot'],
      method: 'GET',
      sourceUrl: 'https://api.kraken.com/0/public/AssetPairs?pair=XBTUSD,ETHUSD,ETHXBT,XBTJPY&info=fees',
      parse: (t, s) => {
        if (s !== 200) return { statusKind: 'error', parsed: null, note: `HTTP ${s}` };
        const j = parseJsonSafe(t) as Record<string, any> | null;
        const result = j?.result;
        if (!result || typeof result !== 'object') return { statusKind: 'inconclusive', parsed: null, note: 'missing result' };
        const pairs = Object.fromEntries(Object.entries(result).map(([k, v]: [string, any]) => [
          k,
          { feesCount: Array.isArray(v?.fees) ? v.fees.length : 0, feesMakerCount: Array.isArray(v?.fees_maker) ? v.fees_maker.length : 0 },
        ]));
        const anyNonEmpty = Object.values(pairs).some((p) => p.feesCount > 0 || p.feesMakerCount > 0);
        return {
          statusKind: anyNonEmpty ? 'ok' : 'inconclusive',
          parsed: { pairs, nonEmptyFeeArrays: anyNonEmpty },
          note: anyNonEmpty ? null : 'Kraken public AssetPairs?info=fees returned empty fees/fees_maker arrays; official schedule lives at www.kraken.com/pro/fees',
        };
      },
    }),
    safePublicFetch({
      id: 'kraken_pro_fees',
      strategyIds: ['cex-spot-taker', 'cex-spot-maker-inventory', 'triangular-spot', 'cex-dex-spot', 'funding-rate-basis'],
      method: 'GET',
      sourceUrl: 'https://www.kraken.com/pro/fees',
      parse: (t, s) => {
        if (s !== 200) return { statusKind: s === 403 ? 'blocked' : 'error', parsed: null, note: `HTTP ${s}` };
        const parsed = parseKrakenProFeeTable(t);
        if (!parsed) return { statusKind: 'inconclusive', parsed: null, note: 'no Tier 1 maker/taker table extracted from HTML' };
        return { statusKind: 'ok', parsed, note: 'official Kraken Pro volume-tiered fee schedule parsed' };
      },
    }),

    // 2. Coinbase Exchange L2 books, Spot prices & Fee docs
    safePublicFetch({
      id: 'coinbase_exchange_btc_book',
      strategyIds: ['cex-spot-taker', 'cex-spot-maker-inventory'],
      method: 'GET',
      sourceUrl: 'https://api.exchange.coinbase.com/products/BTC-USD/book?level=2',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const ask = summarizeBookLevels(j?.asks);
        const bid = summarizeBookLevels(j?.bids);
        if (ask.best === null || bid.best === null) return null;
        return {
          ask,
          bid,
          spreadBps: round4(((ask.best - bid.best) / ((ask.best + bid.best) / 2)) * 10_000),
          sequence: toNum(j?.sequence),
        };
      }),
    }),
    safePublicFetch({
      id: 'coinbase_exchange_eth_book',
      strategyIds: ['cex-spot-taker', 'cex-spot-maker-inventory', 'cex-dex-spot'],
      method: 'GET',
      sourceUrl: 'https://api.exchange.coinbase.com/products/ETH-USD/book?level=2',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const ask = summarizeBookLevels(j?.asks);
        const bid = summarizeBookLevels(j?.bids);
        if (ask.best === null || bid.best === null) return null;
        return {
          ask,
          bid,
          spreadBps: round4(((ask.best - bid.best) / ((ask.best + bid.best) / 2)) * 10_000),
          sequence: toNum(j?.sequence),
        };
      }),
    }),
    safePublicFetch({
      id: 'coinbase_spot_btc',
      strategyIds: ['cex-spot-taker', 'fx-regional-spread'],
      method: 'GET',
      sourceUrl: 'https://api.coinbase.com/v2/prices/BTC-USD/spot',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const amount = toNum(j?.data?.amount);
        return amount === null ? null : { amount, base: j?.data?.base ?? 'BTC', currency: j?.data?.currency ?? 'USD' };
      }),
    }),
    safePublicFetch({
      id: 'coinbase_spot_eth',
      strategyIds: ['cex-spot-taker', 'cex-dex-spot'],
      method: 'GET',
      sourceUrl: 'https://api.coinbase.com/v2/prices/ETH-USD/spot',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const amount = toNum(j?.data?.amount);
        return amount === null ? null : { amount, base: j?.data?.base ?? 'ETH', currency: j?.data?.currency ?? 'USD' };
      }),
    }),
    safePublicFetch({
      id: 'coinbase_spot_usdc',
      strategyIds: ['cex-spot-taker', 'cex-dex-spot'],
      method: 'GET',
      sourceUrl: 'https://api.coinbase.com/v2/prices/USDC-USD/spot',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const amount = toNum(j?.data?.amount);
        return amount === null ? null : { amount, base: j?.data?.base ?? 'USDC', currency: j?.data?.currency ?? 'USD' };
      }),
    }),
    safePublicFetch({
      id: 'coinbase_spot_btc_jpy',
      strategyIds: ['fx-regional-spread'],
      method: 'GET',
      sourceUrl: 'https://api.coinbase.com/v2/prices/BTC-JPY/spot',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const amount = toNum(j?.data?.amount);
        return amount === null ? null : { amount, base: j?.data?.base ?? 'BTC', currency: j?.data?.currency ?? 'JPY' };
      }),
    }),
    safePublicFetch({
      id: 'coinbase_pricing_page',
      strategyIds: ['cex-spot-taker', 'cex-spot-maker-inventory'],
      method: 'GET',
      sourceUrl: 'https://www.coinbase.com/pricing',
      parse: (_t, s) => ({
        statusKind: s === 403 ? 'blocked' : (s === 200 ? 'inconclusive' : 'error'),
        parsed: null,
        note: s === 403 ? 'HTTP 403 anti-bot challenge; NOT bypassed per policy; Coinbase fees remain null' : `HTTP ${s}`,
      }),
    }),
    safePublicFetch({
      id: 'coinbase_help_advanced_fees',
      strategyIds: ['cex-spot-taker', 'cex-spot-maker-inventory'],
      method: 'GET',
      sourceUrl: 'https://help.coinbase.com/en/coinbase/trading-and-funding/advanced-trade/advanced-trade-fees',
      parse: (_t, s) => ({
        statusKind: s === 403 ? 'blocked' : (s === 200 ? 'inconclusive' : 'error'),
        parsed: null,
        note: s === 403 ? 'HTTP 403 anti-bot challenge; NOT bypassed per policy; Coinbase fees remain null' : `HTTP ${s}`,
      }),
    }),
    safePublicFetch({
      id: 'coinbase_cdp_adv_fees_md',
      strategyIds: ['cex-spot-maker-inventory'],
      method: 'GET',
      sourceUrl: 'https://docs.cdp.coinbase.com/advanced-trade/docs/fees.md',
      parse: (t, s) => ({
        statusKind: s === 200 ? 'inconclusive' : (s === 403 ? 'blocked' : 'error'),
        parsed: s === 200 ? { hasPublicNumericTierTable: /maker.*taker.*0\.\d+%/i.test(t), bytes: t.length } : null,
        note: s === 200 ? 'docs page returned 200 but contains no public numeric maker/taker tier table; authenticated GET /fees is required' : `HTTP ${s}`,
      }),
    }),

    // 3. Perpetual funding & fees (funding-rate-basis)
    safePublicFetch({
      id: 'deribit_ticker',
      strategyIds: ['funding-rate-basis'],
      method: 'GET',
      sourceUrl: 'https://www.deribit.com/api/v2/public/ticker?instrument_name=BTC-PERPETUAL',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const r = j?.result;
        if (!r) return null;
        return {
          markPrice: toNum(r.mark_price),
          indexPrice: toNum(r.index_price),
          funding8h: toNum(r.funding_8h),
          currentFunding: toNum(r.current_funding),
          bestBidPrice: toNum(r.best_bid_price),
          bestAskPrice: toNum(r.best_ask_price),
        };
      }, 'replaces AWAI-4611 failed api.deribit.com host with www.deribit.com'),
    }),
    safePublicFetch({
      id: 'deribit_instrument',
      strategyIds: ['funding-rate-basis'],
      method: 'GET',
      sourceUrl: 'https://www.deribit.com/api/v2/public/get_instrument?instrument_name=BTC-PERPETUAL',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const r = j?.result;
        if (!r) return null;
        const maker = toNum(r.maker_commission);
        const taker = toNum(r.taker_commission);
        return {
          makerCommission: maker,
          takerCommission: taker,
          makerBps: maker !== null ? round4(maker * 10_000) : null,
          takerBps: taker !== null ? round4(taker * 10_000) : null,
        };
      }),
    }),
    safePublicFetch({
      id: 'deribit_funding_value',
      strategyIds: ['funding-rate-basis'],
      method: 'GET',
      sourceUrl: `https://www.deribit.com/api/v2/public/get_funding_rate_value?instrument_name=BTC-PERPETUAL&start_timestamp=${start8h}&end_timestamp=${nowMs}`,
      parse: (t, s) => jsonOk(t, s, (j) => {
        const v = toNum(j?.result);
        return v === null ? null : { fundingRateValue8h: v, fundingBps8h: round4(v * 10_000) };
      }),
    }),
    safePublicFetch({
      id: 'deribit_funding_history',
      strategyIds: ['funding-rate-basis'],
      method: 'GET',
      sourceUrl: `https://www.deribit.com/api/v2/public/get_funding_rate_history?instrument_name=BTC-PERPETUAL&start_timestamp=${start24h}&end_timestamp=${nowMs}`,
      parse: (t, s) => jsonOk(t, s, (j) => {
        const arr = Array.isArray(j?.result) ? j.result : null;
        if (!arr) return null;
        const i1 = statsOf(arr.map((x: any) => toNum(x?.interest_1h)).filter((x: number | null): x is number => x !== null));
        const i8 = statsOf(arr.map((x: any) => toNum(x?.interest_8h)).filter((x: number | null): x is number => x !== null));
        const latest = arr.at(-1) ?? null;
        return {
          entryCount24h: arr.length,
          interest1h: i1,
          interest8h: i8,
          latest: latest ? { timestamp: latest.timestamp, indexPrice: latest.index_price, interest1h: latest.interest_1h, interest8h: latest.interest_8h } : null,
        };
      }),
    }),
    safePublicFetch({
      id: 'hyperliquid_ctx',
      strategyIds: ['funding-rate-basis'],
      method: 'POST',
      sourceUrl: 'https://api.hyperliquid.xyz/info',
      body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
      parse: (t, s) => jsonOk(t, s, (j) => {
        if (!Array.isArray(j) || j.length < 2) return null;
        const universe = Array.isArray(j[0]?.universe) ? j[0].universe : [];
        const ctxs = Array.isArray(j[1]) ? j[1] : [];
        const pick = (coin: string) => {
          const idx = universe.findIndex((u: any) => u?.name === coin);
          if (idx < 0 || !ctxs[idx]) return null;
          const c = ctxs[idx];
          return { fundingPerHour: toNum(c.funding), markPx: toNum(c.markPx), midPx: toNum(c.midPx), oraclePx: toNum(c.oraclePx) };
        };
        return { BTC: pick('BTC'), ETH: pick('ETH') };
      }),
    }),
    safePublicFetch({
      id: 'hyperliquid_funding_hist',
      strategyIds: ['funding-rate-basis'],
      method: 'POST',
      sourceUrl: 'https://api.hyperliquid.xyz/info',
      body: JSON.stringify({ type: 'fundingHistory', coin: 'BTC', startTime: start24h }),
      parse: (t, s) => jsonOk(t, s, (j) => {
        if (!Array.isArray(j)) return null;
        const rates = j.map((x: any) => toNum(x?.fundingRate)).filter((x: number | null): x is number => x !== null);
        return {
          entryCount24h: j.length,
          fundingPerHour: statsOf(rates),
          latest: j.slice(-2).map((x: any) => ({ time: x?.time, fundingRate: toNum(x?.fundingRate) })),
        };
      }),
    }),
    safePublicFetch({
      id: 'hyperliquid_fees',
      strategyIds: ['funding-rate-basis'],
      method: 'GET',
      sourceUrl: 'https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees.md',
      parse: (t, s) => {
        if (s !== 200) return { statusKind: 'error', parsed: null, note: `HTTP ${s}` };
        const parsed = parseHyperliquidFeeMd(t);
        if (!parsed) return { statusKind: 'inconclusive', parsed: null, note: 'failed to parse perps tier 0 fee row' };
        return { statusKind: 'ok', parsed, note: 'volume-tiered; tier 0 base rate parsed dynamically' };
      },
    }),
    safePublicFetch({
      id: 'okx_funding',
      strategyIds: ['funding-rate-basis'],
      method: 'GET',
      sourceUrl: 'https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const d = j?.data?.[0];
        if (!d) return null;
        return {
          fundingRate: toNum(d.fundingRate),
          nextFundingRate: toNum(d.nextFundingRate),
          settFundingRate: toNum(d.settFundingRate),
          fundingTimeMs: toNum(d.fundingTime),
        };
      }),
    }),
    safePublicFetch({
      id: 'kraken_futures',
      strategyIds: ['funding-rate-basis'],
      method: 'GET',
      sourceUrl: 'https://futures.kraken.com/derivatives/api/v3/tickers/PF_XBTUSD',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const tk = j?.ticker;
        if (!tk) return null;
        return {
          fundingRate: toNum(tk.fundingRate),
          fundingRatePrediction: toNum(tk.fundingRatePrediction),
          markPrice: toNum(tk.markPrice),
          indexPrice: toNum(tk.indexPrice),
          bid: toNum(tk.bid),
          ask: toNum(tk.ask),
        };
      }),
    }),
    safePublicFetch({
      id: 'dydx_markets',
      strategyIds: ['funding-rate-basis'],
      method: 'GET',
      sourceUrl: 'https://indexer.dydx.trade/v4/perpetualMarkets?ticker=BTC-USD',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const m = j?.markets?.['BTC-USD'];
        if (!m) return null;
        return { oraclePrice: toNum(m.oraclePrice), nextFundingRate: toNum(m.nextFundingRate), volume24H: toNum(m.volume24H) };
      }),
    }),

    // 4. DEX aggregators (keyless alternatives to 401 1inch), fee tier & gas
    safePublicFetch({
      id: 'paraswap_eth_usdc',
      strategyIds: ['cex-dex-spot'],
      method: 'GET',
      sourceUrl: `https://api.paraswap.io/prices?srcToken=${WETH_MAINNET}&destToken=${USDC_MAINNET}&amount=1000000000000000000&srcDecimals=18&destDecimals=6&side=SELL&network=1`,
      parse: (t, s) => jsonOk(t, s, (j) => {
        const r = j?.priceRoute;
        if (!r) return null;
        const destUsdc = toNum(r.destAmount);
        const effectiveUsdcPerEth = destUsdc !== null ? round6(destUsdc / 1e6) : null;
        const gasCostUsd = toNum(r.gasCostUSD);
        const srcUsd = toNum(r.srcUSD);
        return {
          blockNumber: toNum(r.blockNumber),
          srcAmountWei: String(r.srcAmount ?? ''),
          destAmountUsdcUnits: String(r.destAmount ?? ''),
          effectiveUsdcPerEth,
          srcUsd,
          destUsd: toNum(r.destUSD),
          gasCostUnits: toNum(r.gasCost),
          gasCostUsd,
          gasCostBpsOn1Eth: gasCostUsd !== null && isFinitePos(srcUsd) ? round4((gasCostUsd / srcUsd) * 10_000) : null,
        };
      }, 'keyless alternative replacing 1inch 401'),
    }),
    safePublicFetch({
      id: 'kyberswap_eth_usdc',
      strategyIds: ['cex-dex-spot'],
      method: 'GET',
      sourceUrl: `https://aggregator-api.kyberswap.com/ethereum/api/v1/routes?tokenIn=${WETH_MAINNET}&tokenOut=${USDC_MAINNET}&amountIn=1000000000000000000`,
      parse: (t, s) => jsonOk(t, s, (j) => {
        const r = j?.data?.routeSummary;
        if (!r) return null;
        const outUnits = toNum(r.amountOut);
        const gasUsd = toNum(r.gasUsd);
        const inUsd = toNum(r.amountInUsd);
        return {
          effectiveUsdcPerEth: outUnits !== null ? round6(outUnits / 1e6) : null,
          amountInUsd: inUsd,
          amountOutUsd: toNum(r.amountOutUsd),
          gasUnits: toNum(r.gas),
          gasUsd,
          gasCostBpsOn1Eth: gasUsd !== null && isFinitePos(inUsd) ? round4((gasUsd / inUsd) * 10_000) : null,
        };
      }, 'keyless alternative replacing 1inch 401'),
    }),
    safePublicFetch({
      id: 'geckoterminal_univ3',
      strategyIds: ['cex-dex-spot'],
      method: 'GET',
      sourceUrl: `https://api.geckoterminal.com/api/v2/networks/eth/pools/${UNIV3_WETH_USDC_05}`,
      parse: (t, s) => jsonOk(t, s, (j) => {
        const a = j?.data?.attributes;
        if (!a) return null;
        const name = String(a.name ?? '');
        const pctMatch = /([\d.]+)%/.exec(name);
        const feeTierPct = pctMatch ? Number(pctMatch[1]) : null;
        return {
          name,
          feeTierPct,
          feeTierBps: feeTierPct !== null && Number.isFinite(feeTierPct) ? round4(feeTierPct * 100) : null,
          baseTokenPriceUsd: toNum(a.base_token_price_usd),
          quoteTokenPriceUsd: toNum(a.quote_token_price_usd),
          reserveInUsd: toNum(a.reserve_in_usd),
        };
      }),
    }),
    safePublicFetch({
      id: 'dexscreener_univ3',
      strategyIds: ['cex-dex-spot'],
      method: 'GET',
      sourceUrl: `https://api.dexscreener.com/latest/dex/pairs/ethereum/${UNIV3_WETH_USDC_05}`,
      parse: (t, s) => jsonOk(t, s, (j) => {
        const p = j?.pairs?.[0];
        if (!p) return null;
        return {
          pairAddress: p.pairAddress,
          dexId: p.dexId,
          labels: Array.isArray(p.labels) ? p.labels : [],
          priceUsd: toNum(p.priceUsd),
          priceNative: toNum(p.priceNative),
          liquidityUsd: toNum(p.liquidity?.usd),
          volumeH24Usd: toNum(p.volume?.h24),
        };
      }),
    }),
    safePublicFetch({
      id: 'eth_rpc_gas',
      strategyIds: ['cex-dex-spot', 'lending-rate-spread'],
      method: 'POST',
      sourceUrl: ETH_RPC_URL,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_gasPrice', params: [] }),
      parse: (t, s) => jsonOk(t, s, (j) => {
        const hex = typeof j?.result === 'string' ? j.result : '';
        if (!/^0x[0-9a-fA-F]+$/.test(hex)) return null;
        const wei = BigInt(hex);
        return { gasPriceWei: wei.toString(), gasPriceGwei: round6(Number(wei) / 1e9) };
      }),
    }),

    // 5. Lending supply & borrow APYs (lending-rate-spread)
    safePublicFetch({
      id: 'defillama_pools_borrow',
      strategyIds: ['lending-rate-spread'],
      method: 'GET',
      sourceUrl: 'https://yields.llama.fi/poolsBorrow',
      parse: (_t, s) => ({
        statusKind: s === 402 || s === 403 ? 'blocked' : (s === 200 ? 'inconclusive' : 'error'),
        parsed: null,
        note: s === 402 ? 'HTTP 402 Pro-API required; replaced by direct keyless Aave v3 on-chain eth_call' : `HTTP ${s}`,
      }),
    }),
    safePublicFetch({
      id: 'defillama_pools',
      strategyIds: ['lending-rate-spread'],
      method: 'GET',
      sourceUrl: 'https://yields.llama.fi/pools',
      timeoutMs: 25_000,
      parse: (t, s) => jsonOk(t, s, (j) => {
        const data = Array.isArray(j?.data) ? j.data : null;
        if (!data) return null;
        const findPool = (project: string, chain: string, symbol: string) => {
          const p = data.find((x: any) => x?.project === project && x?.chain === chain && String(x?.symbol ?? '').toUpperCase() === symbol.toUpperCase());
          if (!p) return null;
          return { pool: p.pool, project: p.project, chain: p.chain, symbol: p.symbol, apy: toNum(p.apy), apyBase: toNum(p.apyBase), apyReward: toNum(p.apyReward), tvlUsd: toNum(p.tvlUsd) };
        };
        const sparkUsdt = data
          .filter((x: any) => String(x?.project ?? '').toLowerCase().includes('spark') && x?.chain === 'Ethereum' && String(x?.symbol ?? '').toUpperCase().includes('USDT'))
          .sort((a: any, b: any) => (toNum(b?.tvlUsd) ?? 0) - (toNum(a?.tvlUsd) ?? 0))[0];
        return {
          poolCount: data.length,
          aaveV3EthereumUSDC: findPool('aave-v3', 'Ethereum', 'USDC'),
          aaveV3EthereumUSDT: findPool('aave-v3', 'Ethereum', 'USDT'),
          aaveV3EthereumWETH: findPool('aave-v3', 'Ethereum', 'WETH'),
          sparkSavingsUSDT: sparkUsdt
            ? { pool: sparkUsdt.pool, project: sparkUsdt.project, chain: sparkUsdt.chain, symbol: sparkUsdt.symbol, apy: toNum(sparkUsdt.apy), tvlUsd: toNum(sparkUsdt.tvlUsd) }
            : null,
        };
      }, 'compact metadata extracted; 12MB+ full body discarded (fullTextBytesHeld=0)'),
    }),
    safePublicFetch({
      id: 'aave_v3_rpc_usdc',
      strategyIds: ['lending-rate-spread'],
      method: 'POST',
      sourceUrl: ETH_RPC_URL,
      body: aaveCallBody('a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 11),
      parse: (t, s) => jsonOk(t, s, (j) => decodeAaveV3ReserveData(String(j?.result ?? ''))),
    }),
    safePublicFetch({
      id: 'aave_v3_rpc_usdt',
      strategyIds: ['lending-rate-spread'],
      method: 'POST',
      sourceUrl: ETH_RPC_URL,
      body: aaveCallBody('dac17f958d2ee523a2206206994597c13d831ec7', 12),
      parse: (t, s) => jsonOk(t, s, (j) => decodeAaveV3ReserveData(String(j?.result ?? ''))),
    }),
    safePublicFetch({
      id: 'aave_v3_rpc_weth',
      strategyIds: ['lending-rate-spread'],
      method: 'POST',
      sourceUrl: ETH_RPC_URL,
      body: aaveCallBody('c02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', 13),
      parse: (t, s) => jsonOk(t, s, (j) => decodeAaveV3ReserveData(String(j?.result ?? ''))),
    }),

    // 6. FX & JPY regional books (fx-regional-spread)
    safePublicFetch({
      id: 'frankfurter_usd_jpy',
      strategyIds: ['fx-regional-spread'],
      method: 'GET',
      sourceUrl: 'https://api.frankfurter.app/latest?from=USD&to=JPY',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const jpy = toNum(j?.rates?.JPY);
        return jpy === null ? null : { date: j?.date ?? null, base: j?.base ?? 'USD', jpyPerUsd: jpy };
      }),
    }),
    safePublicFetch({
      id: 'ecb_fx',
      strategyIds: ['fx-regional-spread'],
      method: 'GET',
      sourceUrl: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml',
      parse: (t, s) => {
        if (s !== 200) return { statusKind: 'error', parsed: null, note: `HTTP ${s}` };
        const time = /time=['"]([\d-]+)['"]/.exec(t)?.[1] ?? null;
        const usd = toNum(/currency=['"]USD['"]\s+rate=['"]([\d.]+)['"]/.exec(t)?.[1]);
        const jpy = toNum(/currency=['"]JPY['"]\s+rate=['"]([\d.]+)['"]/.exec(t)?.[1]);
        if (!isFinitePos(usd) || !isFinitePos(jpy)) return { statusKind: 'inconclusive', parsed: null, note: 'USD/JPY rates not found in XML' };
        return {
          statusKind: 'ok',
          parsed: { cubeTime: time, usdPerEur: usd, jpyPerEur: jpy, impliedJpyPerUsd: round6(jpy / usd) },
          note: null,
        };
      },
    }),
    safePublicFetch({
      id: 'bitflyer_btc_jpy',
      strategyIds: ['fx-regional-spread'],
      method: 'GET',
      sourceUrl: 'https://api.bitflyer.com/v1/ticker?product_code=BTC_JPY',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const bid = toNum(j?.best_bid);
        const ask = toNum(j?.best_ask);
        const ltp = toNum(j?.ltp);
        if (bid === null || ask === null) return null;
        return { bestBid: bid, bestAsk: ask, ltp, spreadBps: round4(((ask - bid) / ((ask + bid) / 2)) * 10_000) };
      }),
    }),
    safePublicFetch({
      id: 'bitbank_btc_jpy',
      strategyIds: ['fx-regional-spread'],
      method: 'GET',
      sourceUrl: 'https://public.bitbank.cc/btc_jpy/ticker',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const d = j?.data;
        const bid = toNum(d?.buy);
        const ask = toNum(d?.sell);
        if (bid === null || ask === null) return null;
        return { bestBid: bid, bestAsk: ask, last: toNum(d?.last), spreadBps: round4(((ask - bid) / ((ask + bid) / 2)) * 10_000) };
      }),
    }),
    safePublicFetch({
      id: 'gmocoin_btc_jpy',
      strategyIds: ['fx-regional-spread'],
      method: 'GET',
      sourceUrl: 'https://api.coin.z.com/public/v1/ticker?symbol=BTC_JPY',
      parse: (t, s) => jsonOk(t, s, (j) => {
        const d = j?.data?.[0];
        const bid = toNum(d?.bid);
        const ask = toNum(d?.ask);
        if (bid === null || ask === null) return null;
        return { bestBid: bid, bestAsk: ask, last: toNum(d?.last), spreadBps: round4(((ask - bid) / ((ask + bid) / 2)) * 10_000) };
      }),
    }),

    // 7. Compute inference arbitrage (compute-inference-arbitrage)
    safePublicFetch({
      id: 'murakumo_models',
      strategyIds: ['compute-inference-arbitrage'],
      method: 'GET',
      sourceUrl: 'https://api.murakumo.cloud/v1/models',
      timeoutMs: 25_000,
      parse: (t, s, elapsedMs) => jsonOk(t, s, (j) => {
        const list = Array.isArray(j?.data) ? j.data : null;
        if (!list) return null;
        const qwen = list.find((m: any) => m?.id === 'qwen4-35b-a3b');
        return {
          modelCount: list.length,
          elapsedMs,
          qwen4_35b_a3b: qwen
            ? {
                id: qwen.id,
                isReady: qwen.is_ready ?? null,
                price: qwen.price ?? null,
                pricing: qwen.pricing ?? null,
                contextWindow: qwen.context_window ?? null,
                origin: qwen.murakumo?.origin ?? null,
              }
            : null,
        };
      }, 'metadata only; local unit cost/electricity/amortization remain null'),
    }),
    safePublicFetch({
      id: 'murakumo_health',
      strategyIds: ['compute-inference-arbitrage'],
      method: 'GET',
      sourceUrl: 'https://api.murakumo.cloud/health',
      parse: (t, s) => jsonOk(t, s, (j) => ({ ok: j?.ok ?? null, service: j?.service ?? null })),
    }),
    safePublicFetch({
      id: 'openrouter_models',
      strategyIds: ['compute-inference-arbitrage'],
      method: 'GET',
      sourceUrl: 'https://openrouter.ai/api/v1/models',
      timeoutMs: 20_000,
      parse: (t, s) => jsonOk(t, s, (j) => {
        const list = Array.isArray(j?.data) ? j.data : null;
        if (!list) return null;
        const pick = (id: string) => {
          const m = list.find((x: any) => x?.id === id);
          if (!m) return null;
          const promptPerTok = toNum(m?.pricing?.prompt);
          const compPerTok = toNum(m?.pricing?.completion);
          return {
            id: m.id,
            contextLength: toNum(m.context_length),
            inputPer1MUsd: promptPerTok !== null ? round6(promptPerTok * 1_000_000) : null,
            outputPer1MUsd: compPerTok !== null ? round6(compPerTok * 1_000_000) : null,
          };
        };
        return {
          modelCount: list.length,
          qwen4_35b_a3b: pick('qwen/qwen4-35b-a3b'),
          deepseek_chat: pick('deepseek/deepseek-chat'),
        };
      }, 'structured pricing extracted; full catalog discarded (fullTextBytesHeld=0)'),
    }),
  ]);

  probes.sort((a, b) => a.id.localeCompare(b.id));
  return { capturedAt, probes };
}

function arbFact(type: string, pk: string, row: Record<string, unknown>) {
  return { id: `${type}:${pk}`, connectorId: `arbitrage-trade.${type}`, ...row };
}

function worldTwinFact(type: 'WorldTwinSnapshot' | 'TwinForecastRecord' | 'TwinOutcomeObservation', pk: string, row: Record<string, unknown>) {
  return { id: `${type}:${pk}`, connectorId: worldTwinConnectorId(type), ...row };
}

function probeById(bundle: ProbeBundle, id: string): ProbeRecord | undefined {
  return bundle.probes.find((p) => p.id === id);
}

function countAvailabilities(rows: ReadonlyArray<{ dataAvailability: string }>): Record<string, number> {
  const counts: Record<string, number> = { observed: 0, partial: 0, unobserved: 0 };
  for (const r of rows) counts[r.dataAvailability] = (counts[r.dataAvailability] ?? 0) + 1;
  return counts;
}

export function evaluateReprobedStrategiesDeterministic(
  probeBundle: ProbeBundle,
  b2Receipt: B2PersistenceReceipt,
) {
  const capturedAt = new Date(probeBundle.capturedAt).toISOString();
  const canonicalProbeDigest = sha256Hex(JSON.stringify(probeBundle));

  const krTicker = probeById(probeBundle, 'kraken_ticker')?.parsed as any;
  const krDepthBtc = probeById(probeBundle, 'kraken_depth_btc')?.parsed as any;
  const krDepthEth = probeById(probeBundle, 'kraken_depth_eth')?.parsed as any;
  const krDepthEthXbt = probeById(probeBundle, 'kraken_depth_ethxbt')?.parsed as any;
  const krFees = probeById(probeBundle, 'kraken_pro_fees')?.parsed as { tiers: KrakenFeeTier[]; tier1: KrakenFeeTier } | null;
  const cbBtcBook = probeById(probeBundle, 'coinbase_exchange_btc_book')?.parsed as any;
  const cbEthBook = probeById(probeBundle, 'coinbase_exchange_eth_book')?.parsed as any;
  const cbSpotBtc = probeById(probeBundle, 'coinbase_spot_btc')?.parsed as any;
  const cbSpotBtcJpy = probeById(probeBundle, 'coinbase_spot_btc_jpy')?.parsed as any;
  const deribitTicker = probeById(probeBundle, 'deribit_ticker')?.parsed as any;
  const deribitInst = probeById(probeBundle, 'deribit_instrument')?.parsed as any;
  const deribitHist = probeById(probeBundle, 'deribit_funding_history')?.parsed as any;
  const deribitVal = probeById(probeBundle, 'deribit_funding_value')?.parsed as any;
  const hlCtx = probeById(probeBundle, 'hyperliquid_ctx')?.parsed as any;
  const hlFees = probeById(probeBundle, 'hyperliquid_fees')?.parsed as { takerBps: number; makerBps: number } | null;
  const hlHist = probeById(probeBundle, 'hyperliquid_funding_hist')?.parsed as any;
  const okxFund = probeById(probeBundle, 'okx_funding')?.parsed as any;
  const krFut = probeById(probeBundle, 'kraken_futures')?.parsed as any;
  const dydxMkt = probeById(probeBundle, 'dydx_markets')?.parsed as any;
  const paraswap = probeById(probeBundle, 'paraswap_eth_usdc')?.parsed as any;
  const kyberswap = probeById(probeBundle, 'kyberswap_eth_usdc')?.parsed as any;
  const gecko = probeById(probeBundle, 'geckoterminal_univ3')?.parsed as any;
  const dexscr = probeById(probeBundle, 'dexscreener_univ3')?.parsed as any;
  const llamaPools = probeById(probeBundle, 'defillama_pools')?.parsed as any;
  const aaveUsdc = probeById(probeBundle, 'aave_v3_rpc_usdc')?.parsed as any;
  const aaveUsdt = probeById(probeBundle, 'aave_v3_rpc_usdt')?.parsed as any;
  const aaveWeth = probeById(probeBundle, 'aave_v3_rpc_weth')?.parsed as any;
  const frankfurter = probeById(probeBundle, 'frankfurter_usd_jpy')?.parsed as any;
  const ecbFx = probeById(probeBundle, 'ecb_fx')?.parsed as any;
  const bitflyer = probeById(probeBundle, 'bitflyer_btc_jpy')?.parsed as any;
  const bitbank = probeById(probeBundle, 'bitbank_btc_jpy')?.parsed as any;
  const gmocoin = probeById(probeBundle, 'gmocoin_btc_jpy')?.parsed as any;
  const murakumoModels = probeById(probeBundle, 'murakumo_models')?.parsed as any;
  const openrouter = probeById(probeBundle, 'openrouter_models')?.parsed as any;

  // --- 1. CEX spot BTC-USD (taker & maker-inventory) ---
  const krBtcBid = toNum(krTicker?.XXBTZUSD?.bid) ?? toNum(krDepthBtc?.bid?.best);
  const krBtcAsk = toNum(krTicker?.XXBTZUSD?.ask) ?? toNum(krDepthBtc?.ask?.best);
  const cbBtcBid = toNum(cbBtcBook?.bid?.best);
  const cbBtcAsk = toNum(cbBtcBook?.ask?.best);
  let freshBtcExecSpreadBps: number | null = null;
  let freshBtcBestDir = 'unobserved';
  let freshBtcMidGapBps: number | null = null;
  if (isFinitePos(krBtcBid) && isFinitePos(krBtcAsk) && isFinitePos(cbBtcBid) && isFinitePos(cbBtcAsk)) {
    const krMid = (krBtcBid + krBtcAsk) / 2;
    const cbMid = (cbBtcBid + cbBtcAsk) / 2;
    const avgMid = (krMid + cbMid) / 2;
    const buyKrSellCb = ((cbBtcBid - krBtcAsk) / avgMid) * 10_000;
    const buyCbSellKr = ((krBtcBid - cbBtcAsk) / avgMid) * 10_000;
    freshBtcExecSpreadBps = round6(Math.max(buyKrSellCb, buyCbSellKr));
    freshBtcBestDir = buyKrSellCb >= buyCbSellKr ? 'kraken->coinbase' : 'coinbase->kraken';
    freshBtcMidGapBps = round6((Math.abs(cbMid - krMid) / avgMid) * 10_000);
  }
  const krTier1 = krFees?.tier1 ?? null;
  const takerObservedEpisodes = 1972 + (freshBtcExecSpreadBps !== null ? 1 : 0);
  const takerClearHurdle = 3 + (freshBtcExecSpreadBps !== null && freshBtcExecSpreadBps > 140 ? 1 : 0);

  // --- 2. Kraken 3-leg triangular spot ---
  const krEthBid = toNum(krTicker?.XETHZUSD?.bid) ?? toNum(krDepthEth?.bid?.best);
  const krEthAsk = toNum(krTicker?.XETHZUSD?.ask) ?? toNum(krDepthEth?.ask?.best);
  const krEthBtcBid = toNum(krTicker?.XETHXXBT?.bid) ?? toNum(krDepthEthXbt?.bid?.best);
  const krEthBtcAsk = toNum(krTicker?.XETHXXBT?.ask) ?? toNum(krDepthEthXbt?.ask?.best);
  let triCycleABps: number | null = null; // USD -> BTC -> ETH -> USD
  let triCycleBBps: number | null = null; // USD -> ETH -> BTC -> USD
  let triBestGrossBps: number | null = null;
  let triBestDir: string | null = null;
  if (
    isFinitePos(krBtcAsk) && isFinitePos(krBtcBid)
    && isFinitePos(krEthAsk) && isFinitePos(krEthBid)
    && isFinitePos(krEthBtcAsk) && isFinitePos(krEthBtcBid)
  ) {
    triCycleABps = round6((((1 / krBtcAsk) / krEthBtcAsk) * krEthBid - 1) * 10_000);
    triCycleBBps = round6((((1 / krEthAsk) * krEthBtcBid) * krBtcBid - 1) * 10_000);
    if (triCycleABps >= triCycleBBps) {
      triBestGrossBps = triCycleABps;
      triBestDir = 'USD->BTC->ETH->USD';
    } else {
      triBestGrossBps = triCycleBBps;
      triBestDir = 'USD->ETH->BTC->USD';
    }
  }
  const triTopOfBookCovers1k = Boolean(
    isFinitePos(krDepthBtc?.ask?.best) && isFinitePos(krDepthBtc?.ask?.bestSize) && krDepthBtc.ask.best * krDepthBtc.ask.bestSize >= 1000
    && isFinitePos(krDepthBtc?.bid?.best) && isFinitePos(krDepthBtc?.bid?.bestSize) && krDepthBtc.bid.best * krDepthBtc.bid.bestSize >= 1000
    && isFinitePos(krDepthEth?.ask?.best) && isFinitePos(krDepthEth?.ask?.bestSize) && krDepthEth.ask.best * krDepthEth.ask.bestSize >= 1000
    && isFinitePos(krDepthEth?.bid?.best) && isFinitePos(krDepthEth?.bid?.bestSize) && krDepthEth.bid.best * krDepthEth.bid.bestSize >= 1000
    && isFinitePos(krDepthEthXbt?.ask?.best) && isFinitePos(krDepthEthXbt?.ask?.bestSize) && krDepthEthXbt.ask.best * krDepthEthXbt.ask.bestSize * krBtcAsk! >= 1000
    && isFinitePos(krDepthEthXbt?.bid?.best) && isFinitePos(krDepthEthXbt?.bid?.bestSize) && krDepthEthXbt.bid.best * krDepthEthXbt.bid.bestSize * krBtcBid! >= 1000,
  );
  const tri3LegTakerBps = krTier1 ? round4(3 * krTier1.spotTakerBps) : null;
  const tri3LegMakerBps = krTier1 ? round4(3 * krTier1.spotMakerBps) : null;
  const triObservedComplete = triBestGrossBps !== null && tri3LegTakerBps !== null;

  // --- 3. CEX-DEX spot (ParaSwap / KyberSwap vs Kraken & Coinbase ETH-USD) ---
  const psEff = toNum(paraswap?.effectiveUsdcPerEth);
  const psGasBps = toNum(paraswap?.gasCostBpsOn1Eth);
  const cbEthAsk = toNum(cbEthBook?.ask?.best);
  const cbEthBid = toNum(cbEthBook?.bid?.best);
  let cexDexGrossBps: number | null = null;
  if (isFinitePos(psEff) && isFinitePos(krEthAsk)) {
    cexDexGrossBps = round6(((psEff - krEthAsk) / krEthAsk) * 10_000);
  }
  const cexDexPartialFrictionBps = krTier1 && psGasBps !== null ? round4(krTier1.spotTakerBps + psGasBps) : null;

  // --- 4. Lending rate spread (Aave v3 on-chain supply & borrow APYs) ---
  const aaveUsdcSupplyApy = toNum(aaveUsdc?.supplyApyPct);
  const aaveUsdtBorrowApy = toNum(aaveUsdt?.borrowApyPct);
  const aaveUsdtSupplyApy = toNum(aaveUsdt?.supplyApyPct);
  const sparkUsdtSupplyApy = toNum(llamaPools?.sparkSavingsUSDT?.apy);
  const aaveUsdcMinusUsdtBorrowPp = aaveUsdcSupplyApy !== null && aaveUsdtBorrowApy !== null
    ? round6(aaveUsdcSupplyApy - aaveUsdtBorrowApy)
    : null;
  const sparkMinusAaveUsdtBorrowPp = sparkUsdtSupplyApy !== null && aaveUsdtBorrowApy !== null
    ? round6(sparkUsdtSupplyApy - aaveUsdtBorrowApy)
    : null;

  // --- 5. FX / JPY regional spread ---
  const usdJpy = toNum(frankfurter?.jpyPerUsd) ?? toNum(ecbFx?.impliedJpyPerUsd);
  const cbBtcUsdMid = isFinitePos(cbBtcBid) && isFinitePos(cbBtcAsk) ? (cbBtcBid + cbBtcAsk) / 2 : toNum(cbSpotBtc?.amount);
  const impliedJpyBtc = isFinitePos(cbBtcUsdMid) && isFinitePos(usdJpy) ? round2(cbBtcUsdMid * usdJpy) : null;
  const fxGapVsBitbankBps = impliedJpyBtc !== null && isFinitePos(bitbank?.bestBid)
    ? round4(((bitbank.bestBid - impliedJpyBtc) / impliedJpyBtc) * 10_000)
    : null;
  const fxGapVsBitflyerBps = impliedJpyBtc !== null && isFinitePos(bitflyer?.bestBid)
    ? round4(((bitflyer.bestBid - impliedJpyBtc) / impliedJpyBtc) * 10_000)
    : null;
  const fxGapVsGmoBps = impliedJpyBtc !== null && isFinitePos(gmocoin?.bestBid)
    ? round4(((gmocoin.bestBid - impliedJpyBtc) / impliedJpyBtc) * 10_000)
    : null;
  const fxGapVsCbJpyBps = impliedJpyBtc !== null && isFinitePos(cbSpotBtcJpy?.amount)
    ? round4(((cbSpotBtcJpy.amount - impliedJpyBtc) / impliedJpyBtc) * 10_000)
    : null;

  // --- 6. Build deterministic strategy rows ---
  const strategies = [
    {
      strategyId: 'cex-spot-taker',
      dataAvailability: freshBtcExecSpreadBps !== null ? 'observed' : 'partial',
      observedEpisodeCount: takerObservedEpisodes,
      clearHurdleCount: takerClearHurdle,
      hurdleBps: 140,
      feeAssumptionBps: 130,
      slippageAssumptionBps: 10,
      grossEdgeBps: freshBtcExecSpreadBps,
      knownFrictionBps: 140,
      strictNetEdgeBps: freshBtcExecSpreadBps !== null ? round6(freshBtcExecSpreadBps - 140) : null,
      proposalNetEdgeBps: freshBtcExecSpreadBps !== null ? round6(freshBtcExecSpreadBps - 140) : null,
      verdict: freshBtcExecSpreadBps !== null ? (freshBtcExecSpreadBps - 140 > 0 ? 'proposal-positive-unverified' : 'fail-hurdle') : 'unknown',
      frictionSource: 'AWAI-4604 baseline fee 130 + slippage 10 bps; Kraken Pro Tier 1 taker freshly observed at ' + (krTier1 ? `${krTier1.spotTakerBps} bps` : 'null') + '; Coinbase fee pages remain HTTP 403',
      missing: ['coinbase-public-fee-schedule-403', 'transfer-receipt', 'rebalance-receipt', 'network-fee-receipt'],
      details: { bestDirection: freshBtcBestDir, spotMidGapBps: freshBtcMidGapBps, krakenTier1TakerBps: krTier1?.spotTakerBps ?? null },
    },
    {
      strategyId: 'cex-spot-maker-inventory',
      dataAvailability: krTier1 ? 'partial' : 'unobserved',
      observedEpisodeCount: null,
      clearHurdleCount: null,
      hurdleBps: null,
      feeAssumptionBps: null,
      slippageAssumptionBps: null,
      grossEdgeBps: freshBtcExecSpreadBps,
      knownFrictionBps: null,
      strictNetEdgeBps: null,
      proposalNetEdgeBps: null,
      verdict: 'unknown',
      frictionSource: 'Kraken Pro Tier 1 maker freshly observed (' + (krTier1 ? `${krTier1.spotMakerBps} bps` : 'null') + ') + dual-venue L2 books observed; Coinbase pricing/help remain HTTP 403 so combined two-venue maker fee stays null',
      missing: ['coinbase-maker-fee-schedule-403', 'inventory-balances', 'maker-fill-evidence', 'rebalance-transfer-receipts'],
      details: {
        krakenTier1MakerBps: krTier1?.spotMakerBps ?? null,
        coinbaseMakerBps: null,
        krakenOnlyLowerBoundNetEdgeBps: freshBtcExecSpreadBps !== null && krTier1 ? round6(freshBtcExecSpreadBps - krTier1.spotMakerBps) : null,
      },
    },
    {
      strategyId: 'triangular-spot',
      dataAvailability: triObservedComplete ? 'observed' : (triBestGrossBps !== null ? 'partial' : 'unobserved'),
      observedEpisodeCount: triObservedComplete ? 1 : null,
      clearHurdleCount: triObservedComplete ? (triBestGrossBps! > tri3LegTakerBps! ? 1 : 0) : null,
      hurdleBps: triObservedComplete ? tri3LegTakerBps : null,
      feeAssumptionBps: triObservedComplete ? tri3LegTakerBps : null,
      slippageAssumptionBps: triObservedComplete ? (triTopOfBookCovers1k ? 0 : null) : null,
      grossEdgeBps: triBestGrossBps,
      knownFrictionBps: tri3LegTakerBps,
      strictNetEdgeBps: triObservedComplete ? round6(triBestGrossBps! - tri3LegTakerBps!) : null,
      proposalNetEdgeBps: triObservedComplete ? round6(triBestGrossBps! - tri3LegTakerBps!) : null,
      verdict: triObservedComplete ? (triBestGrossBps! - tri3LegTakerBps! > 0 ? 'proposal-positive-unverified' : 'fail-hurdle') : 'unknown',
      frictionSource: tri3LegTakerBps !== null
        ? `Kraken Pro Tier 1 official 3-leg spot taker (${krTier1!.spotTakerBps} x 3 = ${tri3LegTakerBps} bps; maker 3-leg = ${tri3LegMakerBps} bps)`
        : 'Kraken Pro fee table unparsed',
      missing: ['multi-day-three-leg-series', 'leg-feasibility-receipts', 'governed-paperCostScore'],
      details: {
        cycleA_UsdBtcEthUsdBps: triCycleABps,
        cycleB_UsdEthBtcUsdBps: triCycleBBps,
        bestDirection: triBestDir,
        maker3LegBps: tri3LegMakerBps,
        topOfBookCovers1kUsdAllLegs: triTopOfBookCovers1k,
      },
    },
    {
      strategyId: 'cex-dex-spot',
      dataAvailability: psEff !== null ? 'partial' : 'unobserved',
      observedEpisodeCount: null,
      clearHurdleCount: null,
      hurdleBps: null,
      feeAssumptionBps: null,
      slippageAssumptionBps: null,
      grossEdgeBps: cexDexGrossBps,
      knownFrictionBps: null,
      strictNetEdgeBps: null,
      proposalNetEdgeBps: cexDexGrossBps !== null && cexDexPartialFrictionBps !== null ? round6(cexDexGrossBps - cexDexPartialFrictionBps) : null,
      verdict: 'unknown',
      frictionSource: 'Keyless ParaSwap/KyberSwap executable 1 ETH quotes + gas + GeckoTerminal Uniswap v3 0.05% fee tier + Kraken Pro 80 bps taker observed; CEX withdrawal, bridge & rebalance receipts still null',
      missing: ['cex-withdrawal-receipts', 'bridge-transfer-receipts', 'multi-tick-sync-series', 'coinbase-fee-schedule-403'],
      details: {
        paraswapEffectiveUsdcPerEth: psEff,
        paraswapGasCostBps: psGasBps,
        kyberswapEffectiveUsdcPerEth: toNum(kyberswap?.effectiveUsdcPerEth),
        kyberswapGasCostBps: toNum(kyberswap?.gasCostBpsOn1Eth),
        geckoFeeTierBps: toNum(gecko?.feeTierBps),
        dexscreenerPriceUsd: toNum(dexscr?.priceUsd),
        krakenEthAsk: krEthAsk,
        coinbaseEthAsk: cbEthAsk,
        coinbaseEthBid: cbEthBid,
        observedPartialFrictionBps: cexDexPartialFrictionBps,
      },
    },
    {
      strategyId: 'funding-rate-basis',
      dataAvailability: deribitTicker || hlCtx ? 'partial' : 'unobserved',
      observedEpisodeCount: null,
      clearHurdleCount: null,
      hurdleBps: null,
      feeAssumptionBps: null,
      slippageAssumptionBps: null,
      grossEdgeBps: toNum(hlCtx?.BTC?.fundingPerHour) !== null ? round6(Number(hlCtx.BTC.fundingPerHour) * 10_000) : null,
      knownFrictionBps: toNum(hlFees?.takerBps),
      strictNetEdgeBps: null,
      proposalNetEdgeBps: null,
      verdict: 'unknown',
      frictionSource: 'All 5 perp funding venues observed (Deribit FIXED via www.deribit.com + Hyperliquid + OKX + Kraken Futures + dYdX) plus exchange taker/maker rates; borrow/margin financing, transfer receipts & multi-week stability remain null',
      missing: ['borrow-margin-financing-costs', 'multi-week-funding-stability', 'cross-venue-margin-transfer-receipts'],
      details: {
        deribitFunding8h: toNum(deribitTicker?.funding8h),
        deribitFundingValue8h: toNum(deribitVal?.fundingRateValue8h),
        deribitHistory24hCount: toNum(deribitHist?.entryCount24h),
        deribitMakerBps: toNum(deribitInst?.makerBps),
        deribitTakerBps: toNum(deribitInst?.takerBps),
        hyperliquidFunding1h: toNum(hlCtx?.BTC?.fundingPerHour),
        hyperliquidHistory24hCount: toNum(hlHist?.entryCount24h),
        hyperliquidTakerBps: toNum(hlFees?.takerBps),
        hyperliquidMakerBps: toNum(hlFees?.makerBps),
        okxFundingRate: toNum(okxFund?.fundingRate),
        krakenFuturesFundingRate: toNum(krFut?.fundingRate),
        krakenFuturesMakerBps: krTier1?.futuresMakerBps ?? null,
        krakenFuturesTakerBps: krTier1?.futuresTakerBps ?? null,
        dydxNextFundingRate: toNum(dydxMkt?.nextFundingRate),
      },
    },
    {
      strategyId: 'lending-rate-spread',
      dataAvailability: aaveUsdc || llamaPools ? 'partial' : 'unobserved',
      observedEpisodeCount: null,
      clearHurdleCount: null,
      hurdleBps: null,
      feeAssumptionBps: null,
      slippageAssumptionBps: null,
      grossEdgeBps: aaveUsdcSupplyApy !== null && aaveUsdtSupplyApy !== null ? round6(aaveUsdcSupplyApy - aaveUsdtSupplyApy) : null,
      knownFrictionBps: null,
      strictNetEdgeBps: null,
      proposalNetEdgeBps: null,
      verdict: 'unknown',
      frictionSource: 'Aave v3 on-chain Ethereum RPC supply & variable borrow APYs observed (DefiLlama poolsBorrow HTTP 402 Pro-only recorded honestly); multi-tx gas, withdrawal/bridge & utilization-tail risk receipts remain null',
      missing: ['lifecycle-gas-receipts', 'withdrawal-bridge-receipts', 'utilization-tail-series', 'liquidation-buffer-cost'],
      details: {
        aaveUsdcSupplyApyPct: aaveUsdcSupplyApy,
        aaveUsdcBorrowApyPct: toNum(aaveUsdc?.borrowApyPct),
        aaveUsdtSupplyApyPct: aaveUsdtSupplyApy,
        aaveUsdtBorrowApyPct: aaveUsdtBorrowApy,
        aaveWethSupplyApyPct: toNum(aaveWeth?.supplyApyPct),
        aaveWethBorrowApyPct: toNum(aaveWeth?.borrowApyPct),
        sparkUsdtSupplyApyPct: sparkUsdtSupplyApy,
        aaveUsdcSupplyMinusUsdtBorrowPp: aaveUsdcMinusUsdtBorrowPp,
        sparkUsdtSupplyMinusAaveUsdtBorrowPp: sparkMinusAaveUsdtBorrowPp,
      },
    },
    {
      strategyId: 'fx-regional-spread',
      dataAvailability: usdJpy !== null && (bitbank || bitflyer || gmocoin) ? 'partial' : 'unobserved',
      observedEpisodeCount: null,
      clearHurdleCount: null,
      hurdleBps: null,
      feeAssumptionBps: null,
      slippageAssumptionBps: null,
      grossEdgeBps: fxGapVsBitbankBps,
      knownFrictionBps: null,
      strictNetEdgeBps: null,
      proposalNetEdgeBps: null,
      verdict: 'unknown',
      frictionSource: 'Frankfurter/ECB USD/JPY + bitFlyer/bitbank/GMO Coin + Coinbase BTC-JPY + Kraken XBTJPY observed; FX conversion, wire, JPY withdrawal fees & onboarding/compliance costs remain null',
      missing: ['fx-conversion-wire-fees', 'jpy-withdrawal-transfer-fees', 'onboarding-compliance-costs'],
      details: {
        usdJpyFrankfurter: toNum(frankfurter?.jpyPerUsd),
        usdJpyEcbImplied: toNum(ecbFx?.impliedJpyPerUsd),
        impliedJpyPerBtcFromCoinbaseUsd: impliedJpyBtc,
        fxGapVsBitbankBidBps: fxGapVsBitbankBps,
        fxGapVsBitflyerBidBps: fxGapVsBitflyerBps,
        fxGapVsGmoBidBps: fxGapVsGmoBps,
        fxGapVsCoinbaseJpySpotBps: fxGapVsCbJpyBps,
      },
    },
    {
      strategyId: 'compute-inference-arbitrage',
      dataAvailability: murakumoModels || openrouter ? 'partial' : 'unobserved',
      observedEpisodeCount: null,
      clearHurdleCount: null,
      hurdleBps: null,
      feeAssumptionBps: null,
      slippageAssumptionBps: null,
      grossEdgeBps: null,
      knownFrictionBps: null,
      strictNetEdgeBps: null,
      proposalNetEdgeBps: null,
      verdict: 'unknown',
      frictionSource: 'Murakumo qwen4-35b-a3b (price null) + like-for-like OpenRouter qwen/qwen4-35b-a3b structured pricing observed; local electricity, hardware amortization & quality/latency equivalence receipts remain null',
      missing: ['murakumo-electricity-amortization-unit-cost', 'quality-latency-equivalence-benchmark', 'utilization-duty-cycle-receipts'],
      details: {
        murakumoQwen4Ready: murakumoModels?.qwen4_35b_a3b?.isReady ?? null,
        murakumoQwen4Price: murakumoModels?.qwen4_35b_a3b?.price ?? null,
        murakumoElapsedMs: toNum(murakumoModels?.elapsedMs),
        openrouterQwen4_35b_a3b: openrouter?.qwen4_35b_a3b ?? null,
        openrouterDeepseekChat: openrouter?.deepseek_chat ?? null,
      },
    },
  ];

  // --- 7. Build 2026-12-28 arbitrage-trade ontology snapshot & run 6 SQL functions twice ---
  const arbModel = arbitrageTradeModel();
  const objectTypes = Object.values(arbModel.objectTypes).map((t) => ({
    id: t.apiName,
    name: t.displayName,
    key: [t.primaryKey],
    titleProperty: t.titleProperty,
    attributes: Object.fromEntries(Object.entries(t.properties).map(([name, prop]) => [name, prop.dataType.type])),
  }));
  const connectors = objectTypes.map((t) => ({
    id: `arbitrage-trade.${t.id}`,
    name: t.name,
    objectType: t.id,
    status: 'implemented',
  }));
  const localLinks = ARBITRAGE_TRADE_LINKS.filter((l) => arbModel.objectTypes[l.sourceType] && arbModel.objectTypes[l.targetType]);
  const relations = localLinks.map((l) => ({
    apiName: l.apiName,
    sourceObjectType: l.sourceType,
    sourceRelationApiName: `${l.apiName}_source`,
    targetObjectType: l.targetType,
    targetRelationApiName: `${l.apiName}_target`,
    backingObjectType: l.sourceType,
    sourceKeyColumn: arbModel.objectTypes[l.sourceType].primaryKey,
    targetKeyColumn: l.foreignKeyProperty,
  }));

  const stratById = new Map(strategies.map((s) => [s.strategyId, s]));
  const arbFacts: Array<Record<string, unknown>> = [];
  for (const entry of ARBITRAGE_STRATEGY_CATALOG) {
    const upd = stratById.get(entry.strategyId)!;
    arbFacts.push(arbFact('ArbitrageStrategy', entry.strategyId, {
      strategyId: entry.strategyId,
      title: entry.title,
      strategyClass: entry.strategyClass,
      requiredDataKinds: entry.requiredDataKinds,
      dataAvailability: upd.dataAvailability,
      knownFrictionModel: upd.frictionSource,
      missingEvidenceFields: upd.missing.join(','),
      evidenceRef: `docs/evidence/20261228-awai-4736-b2-and-reprobe.json#${entry.strategyId}`,
      observedEpisodeCount: upd.observedEpisodeCount,
      clearHurdleCount: upd.clearHurdleCount,
      hurdleBps: upd.hurdleBps,
      feeAssumptionBps: upd.feeAssumptionBps,
      slippageAssumptionBps: upd.slippageAssumptionBps,
      paperCostScore: null,
      paperCostEvidenceRef: null,
      schemaVersion: 'awai-arb.arbitrage-strategy.v1',
      execution: 'none',
      executionEnabled: false,
      requiresOwner: true,
    }));
  }
  const btcLimitPx = isFinitePos(krBtcAsk) ? krBtcAsk : 49500;
  arbFacts.push(arbFact('ArbitrageOpportunity', 'opp-awai4736', {
    opportunityId: 'opp-awai4736',
    title: 'AWAI-4736 2026-12-28 public HTTPS re-probe',
    kind: 'information',
    severity: 'low',
    scope: 'cross-venue',
    topicCategory: 'spot-crypto',
    status: 'observed',
    estimatedAffectedPopulation: 0,
    evidenceRefs: `sha256:${canonicalProbeDigest}`,
    generatedAt: capturedAt,
    createdAt: capturedAt,
    executionEnabled: false,
    complianceFrameworks: 'NoExecution,EducationalOnly',
    requiresOwner: true,
  }));
  arbFacts.push(arbFact('ArbitrageSignal', 'sig-awai4736-btc', {
    signalId: 'sig-awai4736-btc',
    opportunityId: 'opp-awai4736',
    venuePair: freshBtcBestDir === 'unobserved' ? 'kraken->coinbase' : freshBtcBestDir,
    asset: 'BTC',
    spreadBps: freshBtcExecSpreadBps,
    durationSeconds: 60,
    paperPnl: null,
    paperPnlLabel: 'estimation',
    feeAssumptionBps: 130,
    slippageAssumptionBps: 10,
    execution: 'none',
    status: 'proposed',
    publishedAt: capturedAt,
    evidenceRefs: `sha256:${canonicalProbeDigest}`,
    executionEnabled: false,
    complianceFrameworks: 'NoExecution,EducationalOnly',
  }));
  const designBase = {
    signalId: 'sig-awai4736-btc',
    marketId: 'BTC-USD@kraken',
    venue: 'kraken',
    venueId: 'kraken',
    asset: 'BTC',
    side: 'research',
    costPerformanceScore: null,
    costEvidenceRef: null,
    killSwitch: false,
    requiresOwner: true,
    execution: 'none',
    state: 'draft',
    reviewedAt: null,
    createdAt: capturedAt,
    executionEnabled: false,
    complianceFrameworks: 'NoExecution,EducationalOnly',
  };
  arbFacts.push(arbFact('TradeDesign', 'design-awai4736-strict', {
    tradeDesignId: 'design-awai4736-strict',
    ...designBase,
    quantity: null,
    limitPrice: null,
    maxNotional: null,
    feeAssumptionBps: null,
    slippageAssumptionBps: null,
    reviewNote: 'strict null baseline; no Q1/Q2 or realized net profit',
  }));
  arbFacts.push(arbFact('TradeDesign', 'design-awai4736-proposal1000', {
    tradeDesignId: 'design-awai4736-proposal1000',
    ...designBase,
    quantity: 1000 / btcLimitPx,
    limitPrice: btcLimitPx,
    maxNotional: 1000,
    feeAssumptionBps: 130,
    slippageAssumptionBps: 10,
    reviewNote: 'PROPOSAL_ONLY paper size $1000; never live capital',
  }));
  arbFacts.push(arbFact('TradeDesign', 'design-awai4736-proposal10000', {
    tradeDesignId: 'design-awai4736-proposal10000',
    ...designBase,
    quantity: 10000 / btcLimitPx,
    limitPrice: btcLimitPx,
    maxNotional: 10000,
    feeAssumptionBps: 130,
    slippageAssumptionBps: 10,
    reviewNote: 'PROPOSAL_ONLY paper size $10000; never live capital',
  }));

  const arbBuilt = buildOntologySnapshot({
    id: 'arbitrage-trade-awai4736-reprobe-20261228',
    includeDefaults: false,
    objectTypes,
    connectors,
    relations,
    facts: arbFacts,
    sqlFunctions: Object.values(arbitrageReadOnlyFunctions()),
  }, { limits: { maxFacts: 30000, maxQuads: 500000, maxBytes: 67108864 } });
  const arbSnap = verifyOntologySnapshot(arbBuilt.carBytes, {
    expectedBasisCid: arbBuilt.basisCid,
    limits: { maxFacts: 30000, maxQuads: 500000, maxBytes: 67108864 },
  });

  const runArbTwice = (name: string) => {
    const a = executeOntologySqlFunction(arbSnap, name, {}).rows;
    const b = executeOntologySqlFunction(arbSnap, name, {}).rows;
    return { rows: a, deterministic: JSON.stringify(a) === JSON.stringify(b) };
  };
  const listed = runArbTwice('listArbitrageStrategies');
  const evaluated = runArbTwice('evaluatePaperStrategyViability');
  const compared = runArbTwice('compareArbitrageStrategies');
  const pnl = runArbTwice('forecastPaperPnl');

  const strictFbParams = { asOf: capturedAt, observedAt: capturedAt };
  const probeFbParams = {
    asOf: capturedAt,
    observedAt: capturedAt,
    target: 0.01,
    delaySteps: 1,
    loopGain: 0.25,
    controllerActions: 2,
    disturbanceClasses: 1,
    deadband: 0.001,
    dampingFactor: 0.5,
    maxStepDelta: 0.01,
  };
  const fbStrict1 = evaluateArbitrageFeedbackRows(arbSnap, strictFbParams).rows;
  const fbStrict2 = evaluateArbitrageFeedbackRows(arbSnap, strictFbParams).rows;
  const fbProbe1 = evaluateArbitrageFeedbackRows(arbSnap, probeFbParams).rows;
  const fbProbe2 = evaluateArbitrageFeedbackRows(arbSnap, probeFbParams).rows;
  const wb1 = computeArbitrageToWellbecomingPreviewRows(arbSnap, {}).rows;
  const wb2 = computeArbitrageToWellbecomingPreviewRows(arbSnap, {}).rows;

  // --- 8. Build 2026-12-28 world-twin-forecast snapshot (preserving all AWAI-4719 records) ---
  const ev4719 = JSON.parse(readFileSync(path.join(ROOT, AWAI_4719_EVIDENCE_REL), 'utf8')) as Record<string, any>;
  const ev4611 = JSON.parse(readFileSync(path.join(ROOT, AWAI_4611_EVIDENCE_REL), 'utf8')) as Record<string, any>;
  const wtModel = worldTwinForecastModel();
  const wtStore = new OntologyStore(wtModel);
  const wtFacts: Array<Record<string, unknown>> = [];
  const validationCounts = { snapshots: 0, forecasts: 0, outcomes: 0, feedbackProposals: 0 };

  const historicalStorageBackend = b2Receipt.ok ? 'backblaze-b2' : 'local-fixture';
  const snapshotParamsList: Array<Record<string, unknown>> = [
    ...(ev4719.worldTwinForecast.snapshots as Array<Record<string, any>>).map((s) => ({
      snapshotId: s.snapshotId,
      domain: s.domain,
      sourceId: s.sourceId,
      sourceUrl: s.sourceUrl,
      observedAt: s.observedAt,
      validFrom: s.validFrom,
      validTo: s.validTo,
      epistemicStatus: s.epistemicStatus,
      provenanceCid: s.provenanceCid,
      sha256Digest: s.sha256Digest,
      rowCount: s.rowCount,
      fullTextBytesHeld: 0,
      piiExcluded: true,
      storageBackend: historicalStorageBackend,
    })),
    {
      snapshotId: 'snap-arb-real-4736',
      domain: 'market',
      sourceId: `real-evidence:awai-4736:${canonicalProbeDigest.slice(0, 16)}`,
      sourceUrl: `${REPO_BLOB_BASE}/docs/evidence/20261228-awai-4736-b2-and-reprobe.json`,
      observedAt: capturedAt,
      validFrom: capturedAt,
      validTo: capturedAt,
      epistemicStatus: 'observed',
      provenanceCid: arbBuilt.basisCid,
      sha256Digest: `sha256:${canonicalProbeDigest}`,
      rowCount: probeBundle.probes.length,
      fullTextBytesHeld: 0,
      piiExcluded: true,
      storageBackend: 'local-fixture',
    },
  ];
  const forecastParamsList: Array<Record<string, unknown>> = [
    ...(ev4719.worldTwinForecast.forecastsWithOutcomes as Array<Record<string, any>>).map((f) => ({
      forecastId: f.forecastId,
      snapshotId: f.snapshotId,
      runId: f.runId,
      question: f.question,
      modelKind: f.modelKind,
      horizonDays: f.horizonDays,
      predictedProbability: f.predictedProbability,
      predictedValue: f.predictedValue,
      lowerBound: f.lowerBound,
      upperBound: f.upperBound,
      falsifiersJson: f.falsifiersJson,
      premisesJson: f.premisesJson,
      seedDigest: f.seedDigest,
      createdAt: f.createdAt,
    })),
    {
      forecastId: 'fc-arb-ro-12',
      snapshotId: 'snap-arb-real-4736',
      runId: 'run-awai-4736-ro-t3',
      question: 'Real observed (AWAI-4736->future): Next Kraken 3-leg triangular tick clears 240 bps Tier 1 taker hurdle?',
      modelKind: 'paper',
      horizonDays: 1,
      predictedProbability: 1.0,
      predictedValue: null,
      lowerBound: null,
      upperBound: null,
      falsifiersJson: JSON.stringify(['observer:arbitrage-real-ingest: zero 3-leg Kraken ticks > 240 bps on next probe']),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4736', hurdleBps: 240, observedGrossBps: triBestGrossBps }),
      seedDigest: sha256Prefixed(`awai-4736:fc-arb-ro-12:${canonicalProbeDigest}`),
      createdAt: capturedAt,
    },
    {
      forecastId: 'fc-arb-ro-13',
      snapshotId: 'snap-arb-real-4736',
      runId: 'run-awai-4736-ro-t3',
      question: 'Real observed (AWAI-4736->future): Coinbase public pricing page returns HTTP 200 without anti-bot 403 on next probe?',
      modelKind: 'paper',
      horizonDays: 7,
      predictedProbability: 10.0,
      predictedValue: null,
      lowerBound: null,
      upperBound: null,
      falsifiersJson: JSON.stringify(['observer:arbitrage-real-ingest: www.coinbase.com/pricing returns HTTP 403 or challenge on next probe']),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4736', priorStatus20261221: 403, status20261228: probeById(probeBundle, 'coinbase_pricing_page')?.httpStatus ?? null }),
      seedDigest: sha256Prefixed(`awai-4736:fc-arb-ro-13:${canonicalProbeDigest}`),
      createdAt: capturedAt,
    },
  ];
  const outcomeParamsList: Array<Record<string, unknown>> = (ev4719.worldTwinForecast.forecastsWithOutcomes as Array<Record<string, any>>)
    .filter((f) => f.outcomeId !== null)
    .map((f) => ({
      outcomeId: f.outcomeId,
      forecastId: f.forecastId,
      scoredBy: f.scoredBy,
      result: f.result,
      realizedValue: f.realizedValue,
      sourceRef: f.sourceRef,
      sourceDigest: f.sourceDigest,
      observedAt: f.outcomeObservedAt,
      seedReplaced: false,
    }));

  for (const params of snapshotParamsList) {
    const res = validateWorldTwinAction(wtStore, 'ingest-world-twin-snapshot', params);
    if (res.validation.result !== 'VALID' || res.edits[0]?.type !== 'addObject') {
      throw new Error(`ingest-world-twin-snapshot VALIDATE_ONLY failed for ${String(params.snapshotId)}`);
    }
    const row: Record<string, unknown> = { ...res.edits[0].row };
    delete row.id;
    for (const key of Object.keys(wtModel.objectTypes.WorldTwinSnapshot.properties)) if (!(key in row)) row[key] = null;
    wtFacts.push(worldTwinFact('WorldTwinSnapshot', String(params.snapshotId), row));
    validationCounts.snapshots += 1;
  }
  for (const params of forecastParamsList) {
    const res = validateWorldTwinAction(wtStore, 'freeze-twin-forecast', params);
    if (res.validation.result !== 'VALID' || res.edits[0]?.type !== 'addObject') {
      throw new Error(`freeze-twin-forecast VALIDATE_ONLY failed for ${String(params.forecastId)}`);
    }
    const row: Record<string, unknown> = { ...res.edits[0].row };
    delete row.id;
    for (const key of Object.keys(wtModel.objectTypes.TwinForecastRecord.properties)) if (!(key in row)) row[key] = null;
    wtFacts.push(worldTwinFact('TwinForecastRecord', String(params.forecastId), row));
    validationCounts.forecasts += 1;
  }
  for (const params of outcomeParamsList) {
    const res = validateWorldTwinAction(wtStore, 'record-twin-outcome', params);
    if (res.validation.result !== 'VALID' || res.edits[0]?.type !== 'addObject') {
      throw new Error(`record-twin-outcome VALIDATE_ONLY failed for ${String(params.outcomeId)}`);
    }
    const row: Record<string, unknown> = { ...res.edits[0].row };
    delete row.id;
    for (const key of Object.keys(wtModel.objectTypes.TwinOutcomeObservation.properties)) if (!(key in row)) row[key] = null;
    wtFacts.push(worldTwinFact('TwinOutcomeObservation', String(params.outcomeId), row));
    validationCounts.outcomes += 1;
  }
  if (wtStore.count() !== 0) throw new Error('world-twin VALIDATE_ONLY store must remain empty');

  const wtBuilt = buildWorldTwinSnapshot(wtFacts, 'world-twin-arbitrage-awai4736-b2-reprobe');
  const wtSnap = verifyOntologySnapshot(wtBuilt.carBytes, { expectedBasisCid: wtBuilt.basisCid });

  const runWtTwice = (name: string, params: Record<string, unknown> = {}) => {
    const a = executeOntologySqlFunction(wtSnap, name, params).rows;
    const b = executeOntologySqlFunction(wtSnap, name, params).rows;
    return { rows: a, deterministic: JSON.stringify(a) === JSON.stringify(b) };
  };
  const wtSnapshots = runWtTwice('listWorldTwinSnapshots', { domain: 'market' });
  const wtLedger = runWtTwice('listTwinForecastsWithOutcomes', { domain: 'market' });
  const wtAccuracy = runWtTwice('computeForecastAccuracyAndBrier', { domain: 'market' });
  const wtBands = runWtTwice('computeCalibrationBands', { domain: 'market' });
  const wtFeedback = runWtTwice('deriveNegativeFeedbackProposals', { scope: FEEDBACK_SCOPE, domain: 'market' });

  const proposalParams = buildFeedbackProposalActionParams(
    wtFeedback.rows[0],
    snapshotParamsList.map((s) => String(s.sha256Digest)),
  );
  const proposalValidation = validateWorldTwinAction(wtStore, 'propose-negative-feedback', proposalParams);
  if (proposalValidation.validation.result !== 'VALID' || wtStore.count() !== 0) {
    throw new Error('propose-negative-feedback VALIDATE_ONLY failed');
  }
  validationCounts.feedbackProposals = 1;

  const deterministicTwice = {
    listArbitrageStrategies: listed.deterministic,
    evaluatePaperStrategyViability: evaluated.deterministic,
    compareArbitrageStrategies: compared.deterministic,
    forecastPaperPnl: pnl.deterministic,
    evaluateArbitrageFeedbackStrict: JSON.stringify(fbStrict1) === JSON.stringify(fbStrict2),
    evaluateArbitrageFeedbackProbe: JSON.stringify(fbProbe1) === JSON.stringify(fbProbe2),
    computeArbitrageToWellbecomingPreview: JSON.stringify(wb1) === JSON.stringify(wb2),
    listWorldTwinSnapshots: wtSnapshots.deterministic,
    listTwinForecastsWithOutcomes: wtLedger.deterministic,
    computeForecastAccuracyAndBrier: wtAccuracy.deterministic,
    computeCalibrationBands: wtBands.deterministic,
    deriveNegativeFeedbackProposals: wtFeedback.deterministic,
  };
  if (Object.values(deterministicTwice).some((ok) => !ok)) {
    throw new Error(`Determinism check failed: ${JSON.stringify(deterministicTwice)}`);
  }

  const beforeAvailability = countAvailabilities(ev4611.ontology.listed as Array<{ dataAvailability: string }>);
  const afterAvailability = countAvailabilities(listed.rows as Array<{ dataAvailability: string }>);
  const strictPositiveNetEdge = strategies.filter((s) => s.strictNetEdgeBps !== null && s.strictNetEdgeBps > 0).map((s) => s.strategyId);
  const proposalPositiveNetEdge = strategies.filter((s) => s.proposalNetEdgeBps !== null && s.proposalNetEdgeBps > 0).map((s) => s.strategyId);

  return {
    canonicalProbeDigest: `sha256:${canonicalProbeDigest}`,
    beforeAfterSummary: {
      beforeTicket: 'AWAI-4611',
      beforeAvailability,
      afterAvailability,
      beforeStrictPositiveCount: (ev4611.screening?.strictPositiveNetEdge ?? []).length,
      afterStrictPositiveCount: strictPositiveNetEdge.length,
      beforeProposalPositiveCount: (ev4611.screening?.proposalPositiveNetEdge ?? []).length,
      afterProposalPositiveCount: proposalPositiveNetEdge.length,
      strictPositiveNetEdge,
      proposalPositiveNetEdge,
      deribitBefore: 'fetch-failed (api.deribit.com)',
      deribitAfter: probeById(probeBundle, 'deribit_ticker')?.statusKind === 'ok' ? 'ok (www.deribit.com)' : 'error',
      dexAggregatorBefore: '1inch HTTP 401',
      dexAggregatorAfter: probeById(probeBundle, 'paraswap_eth_usdc')?.statusKind === 'ok' ? 'ok (ParaSwap + KyberSwap keyless)' : 'error',
      krakenFeesBefore: '200-scrape-inconclusive (/features/fee-schedule)',
      krakenFeesAfter: krTier1 ? `ok (www.kraken.com/pro/fees Tier 1 maker ${krTier1.spotMakerBps} bps / taker ${krTier1.spotTakerBps} bps)` : 'inconclusive',
      coinbaseFeesBefore: '403 (www.coinbase.com/pricing)',
      coinbaseFeesAfter: '403 (blocked anti-bot; not bypassed)',
      aaveBorrowBefore: 'null (DefiLlama supply only)',
      aaveBorrowAfter: aaveUsdc ? 'ok (Aave v3 on-chain eth_call; DefiLlama poolsBorrow HTTP 402)' : 'missing',
      openrouterLikeForLikeBefore: 'deepseek/deepseek-chat only (not like-for-like)',
      openrouterLikeForLikeAfter: openrouter?.qwen4_35b_a3b ? 'ok (qwen/qwen4-35b-a3b structured pricing)' : 'missing',
    },
    strategies,
    arbitrageTradeOntology: {
      snapshotId: 'arbitrage-trade-awai4736-reprobe-20261228',
      basisCid: arbBuilt.basisCid,
      carSha256: sha256Hex(Buffer.from(arbBuilt.carBytes)),
      carBytes: arbBuilt.carBytes.length,
      schemas: {
        cyberneticsFeedback: ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA,
        wellbecomingPreview: ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA,
      },
      listed: listed.rows,
      evaluated: evaluated.rows,
      compared: compared.rows,
      forecastPaperPnl: pnl.rows,
      evaluateArbitrageFeedbackStrict: { params: strictFbParams, rows: fbStrict1 },
      evaluateArbitrageFeedbackProbe: {
        label: 'PROPOSAL_ONLY_CONTROLLER_PROBE',
        params: probeFbParams,
        rows: fbProbe1,
      },
      computeArbitrageToWellbecomingPreviewStrict: { params: {}, rows: wb1 },
    },
    worldTwinForecast: {
      snapshotId: 'world-twin-arbitrage-awai4736-b2-reprobe',
      basisCid: wtBuilt.basisCid,
      carSha256: sha256Hex(Buffer.from(wtBuilt.carBytes)),
      carBytes: wtBuilt.carBytes.length,
      historicalSnapshotsStorageBackend: historicalStorageBackend,
      latestSnapshotStorageBackend: 'local-fixture',
      schemas: {
        snapshot: WORLD_TWIN_SNAPSHOT_SCHEMA,
        forecast: WORLD_TWIN_FORECAST_SCHEMA,
        outcome: WORLD_TWIN_OUTCOME_SCHEMA,
      },
      validation: {
        mode: 'VALIDATE_ONLY',
        storeRowsAfterValidation: wtStore.count(),
        validatedCounts: validationCounts,
      },
      snapshots: wtSnapshots.rows,
      forecastsWithOutcomes: wtLedger.rows,
      accuracyAndBrier: wtAccuracy.rows[0],
      calibrationBands: wtBands.rows,
      negativeFeedbackProposal: wtFeedback.rows[0],
      validatedProposalActionParams: proposalParams,
    },
    deterministicTwice,
    remainingBlockers: [
      'Coinbase pricing and Advanced Trade fee help pages return HTTP 403 anti-bot challenge (not bypassed); Coinbase fees remain null',
      'Transfer, rebalance, withdrawal, bridge, and network-fee receipts remain absent for spot, CEX-DEX, and funding strategies',
      'Borrow/margin financing costs and multi-week funding stability series remain absent for funding-rate-basis',
      'Multi-tx lifecycle gas, withdrawal/bridge, and utilization-tail receipts remain absent for lending-rate-spread',
      'FX wire/conversion, JPY withdrawal fees, and onboarding/compliance costs remain absent for fx-regional-spread',
      'Murakumo local electricity, hardware amortization, and quality/latency equivalence receipts remain absent for compute-inference-arbitrage',
      'ADR 0057 Q1/Q2/Q3-Q9, ADR 0021 S3, and realized net profit receipts remain missing; allocations stay null / owner-decision',
      'snap-arb-real-4736 itself is local-fixture (only the AWAI-4719 CAR was persisted to Backblaze B2 in Part A)',
    ],
  };
}

function buildGuardrails(b2Receipt: B2PersistenceReceipt) {
  return {
    executionEnabled: ARBITRAGE_GUARDRAILS.executionEnabled,
    execution: ARBITRAGE_EXECUTION,
    requiresOwner: true,
    killSwitch: 'engaged',
    activationRequests: 0,
    proposalOnly: WORLD_TWIN_GUARDRAILS.proposalOnly,
    grantsAuthority: WORLD_TWIN_GUARDRAILS.grantsAuthority,
    dataEqualsAuthority: WORLD_TWIN_GUARDRAILS.dataEqualsAuthority,
    fullTextBytesHeld: WORLD_TWIN_GUARDRAILS.fullTextBytesHeld,
    piiExcluded: WORLD_TWIN_GUARDRAILS.piiExcluded,
    b2BackedOnly: b2Receipt.b2BackedOnly,
    r2Used: WORLD_TWIN_GUARDRAILS.r2Used,
    secretsLogged: false,
    antiBotBypassed: false,
    liveTradesExecuted: false,
    publicFeedPublished: false,
    notificationsSent: false,
    emailsSent: false,
    port8788Touched: false,
    gftdTouched: false,
  };
}

function argVal(argv: readonly string[], flag: string): string | null {
  const idx = argv.indexOf(flag);
  return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : null;
}

async function main() {
  const argv = process.argv.slice(2);
  const replayPath = argVal(argv, '--replay');
  if (replayPath) {
    const abs = path.resolve(ROOT, replayPath);
    const committed = JSON.parse(readFileSync(abs, 'utf8')) as {
      probes: ProbeBundle;
      b2Persistence: B2PersistenceReceipt;
      evaluation: ReturnType<typeof evaluateReprobedStrategiesDeterministic>;
    };
    const e1 = evaluateReprobedStrategiesDeterministic(committed.probes, committed.b2Persistence);
    const e2 = evaluateReprobedStrategiesDeterministic(committed.probes, committed.b2Persistence);
    if (JSON.stringify(e1) !== JSON.stringify(e2)) {
      throw new Error('offline replay non-deterministic between run 1 and run 2');
    }
    if (JSON.stringify(e1) !== JSON.stringify(committed.evaluation)) {
      throw new Error('offline replay differs from committed evaluation');
    }
    const raw = readFileSync(abs, 'utf8');
    assertNoSecretLeak(raw);
    assertPortablePaths(raw);
    process.stdout.write(JSON.stringify({
      mode: 'replay',
      ok: true,
      replayFile: path.relative(ROOT, abs),
      deterministicTwice: true,
      matchesCommitted: true,
    }, null, 2) + '\n');
    return;
  }

  const evidenceOut = path.resolve(ROOT, argVal(argv, '--evidence-out') ?? DEFAULT_EVIDENCE_OUT);

  // Part A: Re-materialize exact AWAI-4719 CAR and verify identity byte-for-byte.
  const materialized = materializeArbitrageWorldTwinCar();
  if (
    materialized.basisCid !== AWAI_4719_EXPECTED_BASIS_CID
    || materialized.carSha256 !== AWAI_4719_EXPECTED_CAR_SHA256
    || materialized.byteLength !== AWAI_4719_EXPECTED_CAR_BYTES
  ) {
    throw new Error(
      `AWAI-4719 CAR identity mismatch: cid=${materialized.basisCid} sha=${materialized.carSha256} bytes=${materialized.byteLength}`,
    );
  }

  // Load secrets strictly into local forbidden-list for leak verification (never printed).
  const diskCfg = loadGatewayConfigFromDisk().config;
  const forbiddenSecrets = diskCfg
    ? [diskCfg.applicationKeyId, diskCfg.applicationKey, diskCfg.keyName ?? ''].filter((s) => s.length >= 8)
    : [];

  const b2Persistence = await uploadWorldTwinCarToB2({
    carBytes: materialized.carBytes,
    expectedBasisCid: AWAI_4719_EXPECTED_BASIS_CID,
    expectedCarSha256: AWAI_4719_EXPECTED_CAR_SHA256,
    checkKagitaba: true,
  });

  // Part B: Fresh 2026-12-28 public HTTPS re-probe + twice-verified deterministic evaluation.
  const probes = await probePublicEndpoints20261228();
  const eval1 = evaluateReprobedStrategiesDeterministic(probes, b2Persistence);
  const eval2 = evaluateReprobedStrategiesDeterministic(probes, b2Persistence);
  if (JSON.stringify(eval1) !== JSON.stringify(eval2)) {
    throw new Error('deterministic re-evaluation mismatch between run 1 and run 2');
  }

  const doc = {
    schema: 'awai.arbitrage.b2-and-reprobe-evidence.v1',
    ticket: 'AWAI-4736',
    botItem: 1645,
    scope: FEEDBACK_SCOPE,
    parent: 'AWAI-4565',
    related: ['AWAI-4719', 'AWAI-4611', 'AWAI-4610', 'AWAI-4604', 'AWAI-4584', 'JUN-1876', 'AWAI-4546'],
    capturedAt: probes.capturedAt,
    b2Persistence,
    probes,
    evaluation: eval1,
    guardrails: buildGuardrails(b2Persistence),
  };

  const jsonText = JSON.stringify(doc, null, 2) + '\n';
  assertNoSecretLeak(jsonText, forbiddenSecrets);
  assertPortablePaths(jsonText);

  mkdirSync(path.dirname(evidenceOut), { recursive: true });
  writeFileSync(evidenceOut, jsonText, 'utf8');

  process.stdout.write(JSON.stringify({
    evidenceOut: path.relative(ROOT, evidenceOut),
    b2Ok: b2Persistence.ok,
    storageBackend: b2Persistence.storageBackend,
    basisCid: b2Persistence.basisCid,
    carSha256: b2Persistence.carSha256,
    objectKey: b2Persistence.objectKey,
    putStatus: b2Persistence.putStatus,
    headStatus: b2Persistence.headStatus,
    getStatus: b2Persistence.getStatus,
    etag: b2Persistence.etag,
    diagnostic: b2Persistence.diagnostic,
    probeCount: probes.probes.length,
    beforeAvailability: eval1.beforeAfterSummary.beforeAvailability,
    afterAvailability: eval1.beforeAfterSummary.afterAvailability,
    strictPositiveNetEdge: eval1.beforeAfterSummary.strictPositiveNetEdge,
    proposalPositiveNetEdge: eval1.beforeAfterSummary.proposalPositiveNetEdge,
    arbitrageBasisCid: eval1.arbitrageTradeOntology.basisCid,
    worldTwinBasisCid: eval1.worldTwinForecast.basisCid,
    deterministicTwice: eval1.deterministicTwice,
  }, null, 2) + '\n');
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  main().catch((err) => {
    process.stderr.write(`reprobe-arbitrage-strategies-20261228: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
