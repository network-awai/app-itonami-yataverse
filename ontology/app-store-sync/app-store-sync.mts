// Canonical Ontology schema, deterministic sync engine, SSRF-safe upstream parsers,
// correspondence builder, and Ontology SQL projection for itonami.cloud × store.itonami.app
// (codex:AWAI-3758 / codex:AWAI-4412 / codex:app-store-sync, Bot Item 1552).
//
// Zero Durable Objects, zero R2 (r2Used=false), zero secrets (ADR-0093), read-only
// metadata only (fullTextBytesHeld=0, piiExcluded=true).
import crypto from 'node:crypto';
import { CODEC_DAG_PB, SHA2_256, parseCid } from '../../src/cid.mts';
import { buildOntologySnapshot } from '../../src/ontology.mts';
import { executeSql, SqlError } from '../../src/ontology-sql.mts';
import {
  canonicalDesignCriteria,
  recomputeDesignDecisionFor,
  POSITION_MAP_CRITERIA_POLICY,
  POSITION_MAP_CRITERIA_POLICY_BLOB,
  POSITION_MAP_CRITERIA_POLICY_SHA256,
  POSITION_MAP_CRITERIA_SET_ID,
} from '../position-map/position-map.mts';
import type { PositionMapDesignDecision } from '../position-map/position-map.mts';

export const APP_STORE_SYNC_SCHEMA = 'awai.app-store-sync.v1' as const;
export const APP_STORE_SYNC_DOMAIN_ID = 'app-store-sync' as const;
export const APP_STORE_SYNC_DOMAIN_RID = 'ri.ontology.yataverse.domain.app-store-sync' as const;
export const APP_STORE_SYNC_SCOPE = 'codex:app-store-sync' as const;

export const APP_STORE_SYNC_RELATION_TYPES = Object.freeze([
  'exact-match',
  'classification-only',
  'handover-pair',
  'store-only',
  'cloud-only',
  'allowlist-only',
] as const);
export type AppCorrespondenceRelationType = (typeof APP_STORE_SYNC_RELATION_TYPES)[number];

export const APP_STORE_SYNC_STATUSES = Object.freeze([
  'in-sync',
  'drift-detected',
  'unmeasured',
] as const);
export type AppSyncStatus = (typeof APP_STORE_SYNC_STATUSES)[number];

export const APP_STORE_SYNC_UPSTREAM_URLS = Object.freeze({
  itonamiSites: 'https://itonami.cloud/sites/',
  itonamiMarketplace: 'https://itonami.cloud/marketplace.json',
  itonamiOpenBusiness: 'https://itonami.cloud/open-business.json',
  itonamiBotProfiles: 'https://itonami.cloud/api/v1/public-bot-app-profiles',
  storeSiteManifest: 'https://store.itonami.app/site-manifest.json',
  storeSiteHtml: 'https://store.itonami.app/',
  repoPointerEnvelope: 'https://raw.githubusercontent.com/network-awai/awai-os/main/store/latest/pointer-envelope.json',
  repoCatalogJava: 'https://raw.githubusercontent.com/network-awai/awai-os/main/android/shared/src/network/awai/platform/Catalog.java',
} as const);

export const ALLOWED_UPSTREAM_HOSTS: ReadonlySet<string> = new Set([
  'itonami.cloud',
  'store.itonami.app',
  'raw.githubusercontent.com',
]);

export const APP_STORE_SYNC_TABLE_NAMES = Object.freeze([
  'cloud_site_apps',
  'store_catalog_apps',
  'app_correspondence',
  'v_app_sync_drift',
] as const);
export type AppStoreSyncTableName = (typeof APP_STORE_SYNC_TABLE_NAMES)[number];

export const APP_STORE_SYNC_TABLE_ALIASES: Readonly<Record<string, AppStoreSyncTableName>> = Object.freeze({
  cloudsiteapp: 'cloud_site_apps',
  storecatalogapp: 'store_catalog_apps',
  appcorrespondence: 'app_correspondence',
  appsyncdrift: 'v_app_sync_drift',
});

export const APP_STORE_SYNC_SQL_QUERIES = Object.freeze({
  driftSummary:
    'SELECT drift_id, sync_status, live_site_rev, repo_catalog_rev, catalog_rev_delta, live_site_pointer_seq, repo_pointer_seq, pointer_seq_delta, live_site_expires_at, repo_pointer_expires_at, live_site_expired, repo_pointer_expired, days_until_expiry, exact_match_count, classification_only_count, handover_pair_count, store_only_count, cloud_only_count, allowlist_only_count, observed_at FROM v_app_sync_drift',
  relationCounts:
    'SELECT relation_type, COUNT(*) AS mapping_count FROM app_correspondence GROUP BY relation_type ORDER BY relation_type',
  exactAndClassificationMatches:
    "SELECT c.mapping_id, c.relation_type, c.package_id, s.display_name, c.site_key, cs.app_url, c.classification_code, c.confidence, c.evidence_ref FROM app_correspondence c LEFT JOIN store_catalog_apps s ON c.package_id = s.package_id LEFT JOIN cloud_site_apps cs ON c.site_key = cs.site_key WHERE c.relation_type IN ('exact-match', 'classification-only') ORDER BY c.relation_type, c.package_id, c.site_key",
  staleAndMissingLiveApps:
    'SELECT package_id, display_name, version_name, version_code, repo_catalog_rev, live_site_rev, repo_pointer_seq, live_site_pointer_seq, handover_target_id FROM store_catalog_apps WHERE is_allowlist_only = FALSE AND (live_site_rev IS NULL OR live_site_rev <> repo_catalog_rev) ORDER BY package_id',
  allowlistOnlyApps:
    'SELECT package_id, source_url, repo_catalog_rev, observed_at FROM store_catalog_apps WHERE is_allowlist_only = TRUE ORDER BY package_id',
  handoverPairs:
    "SELECT c.mapping_id, c.package_id, s.display_name, s.handover_target_id, c.evidence_ref FROM app_correspondence c JOIN store_catalog_apps s ON c.package_id = s.package_id WHERE c.relation_type = 'handover-pair' ORDER BY c.package_id",
  liveDriftFromBaseTables:
    'SELECT MAX(live_site_rev) AS live_site_rev, MAX(repo_catalog_rev) AS repo_catalog_rev, MAX(live_site_pointer_seq) AS live_site_pointer_seq, MAX(repo_pointer_seq) AS repo_pointer_seq, COUNT(*) AS total_store_rows FROM store_catalog_apps',
} as const);

export const APP_STORE_SYNC_OBJECT_TYPES = Object.freeze([
  {
    id: 'CloudSiteApp',
    table: 'cloud_site_apps',
    primaryKey: 'site_key',
    displayProperty: 'repo',
    columns: [
      { name: 'site_key', type: 'string' },
      { name: 'org', type: 'string' },
      { name: 'repo', type: 'string' },
      { name: 'status', type: 'string' },
      { name: 'repository_url', type: 'string' },
      { name: 'app_url', type: 'string' },
      { name: 'classification_family', type: 'string' },
      { name: 'classification_code', type: 'string' },
      { name: 'source_face', type: 'string' },
      { name: 'observed_at', type: 'string' },
    ],
  },
  {
    id: 'StoreCatalogApp',
    table: 'store_catalog_apps',
    primaryKey: 'package_id',
    displayProperty: 'display_name',
    columns: [
      { name: 'package_id', type: 'string' },
      { name: 'display_name', type: 'string' },
      { name: 'version_name', type: 'string' },
      { name: 'version_code', type: 'long' },
      { name: 'sha256', type: 'string' },
      { name: 'signer_key_id', type: 'string' },
      { name: 'repo_pointer_seq', type: 'long' },
      { name: 'repo_catalog_rev', type: 'long' },
      { name: 'repo_expires_at', type: 'string' },
      { name: 'live_site_rev', type: 'long' },
      { name: 'live_site_pointer_seq', type: 'long' },
      { name: 'is_allowlist_only', type: 'boolean' },
      { name: 'handover_target_id', type: 'string' },
      { name: 'source_url', type: 'string' },
      { name: 'observed_at', type: 'string' },
    ],
  },
  {
    id: 'AppCorrespondence',
    table: 'app_correspondence',
    primaryKey: 'mapping_id',
    displayProperty: 'relation_type',
    columns: [
      { name: 'mapping_id', type: 'string' },
      { name: 'package_id', type: 'string' },
      { name: 'site_key', type: 'string' },
      { name: 'classification_code', type: 'string' },
      { name: 'relation_type', type: 'string' },
      { name: 'confidence', type: 'double' },
      { name: 'evidence_ref', type: 'string' },
      { name: 'updated_at', type: 'string' },
    ],
  },
  {
    id: 'AppSyncDrift',
    table: 'v_app_sync_drift',
    primaryKey: 'drift_id',
    displayProperty: 'sync_status',
    columns: [
      { name: 'drift_id', type: 'string' },
      { name: 'sync_status', type: 'string' },
      { name: 'live_site_rev', type: 'long' },
      { name: 'repo_catalog_rev', type: 'long' },
      { name: 'catalog_rev_delta', type: 'long' },
      { name: 'live_site_pointer_seq', type: 'long' },
      { name: 'repo_pointer_seq', type: 'long' },
      { name: 'pointer_seq_delta', type: 'long' },
      { name: 'live_site_expires_at', type: 'string' },
      { name: 'repo_pointer_expires_at', type: 'string' },
      { name: 'live_site_expired', type: 'boolean' },
      { name: 'repo_pointer_expired', type: 'boolean' },
      { name: 'days_until_expiry', type: 'long' },
      { name: 'live_site_days_until_expiry', type: 'long' },
      { name: 'exact_match_count', type: 'long' },
      { name: 'classification_only_count', type: 'long' },
      { name: 'handover_pair_count', type: 'long' },
      { name: 'store_only_count', type: 'long' },
      { name: 'cloud_only_count', type: 'long' },
      { name: 'allowlist_only_count', type: 'long' },
      { name: 'unlinked_store_apps_json', type: 'string' },
      { name: 'stale_store_apps_json', type: 'string' },
      { name: 'unlinked_cloud_sites_json', type: 'string' },
      { name: 'observed_at', type: 'string' },
    ],
  },
] as const);

export interface CloudSiteAppRow {
  site_key: string;
  org: string;
  repo: string;
  status: string;
  repository_url: string;
  app_url: string | null;
  classification_family: string | null;
  classification_code: string | null;
  source_face: string;
  observed_at: string;
}

export interface StoreCatalogAppRow {
  package_id: string;
  display_name: string;
  version_name: string | null;
  version_code: number | null;
  sha256: string | null;
  signer_key_id: string | null;
  repo_pointer_seq: number | null;
  repo_catalog_rev: number | null;
  repo_expires_at: string | null;
  live_site_rev: number | null;
  live_site_pointer_seq: number | null;
  is_allowlist_only: boolean;
  handover_target_id: string | null;
  source_url: string;
  observed_at: string;
}

export interface AppCorrespondenceRow {
  mapping_id: string;
  package_id: string | null;
  site_key: string | null;
  classification_code: string | null;
  relation_type: AppCorrespondenceRelationType;
  confidence: number;
  evidence_ref: string;
  updated_at: string;
}

export interface AppSyncDriftRow {
  drift_id: 'current';
  sync_status: AppSyncStatus;
  live_site_rev: number | null;
  repo_catalog_rev: number | null;
  catalog_rev_delta: number | null;
  live_site_pointer_seq: number | null;
  repo_pointer_seq: number | null;
  pointer_seq_delta: number | null;
  live_site_expires_at: string | null;
  repo_pointer_expires_at: string | null;
  live_site_expired: boolean | null;
  repo_pointer_expired: boolean | null;
  days_until_expiry: number | null;
  live_site_days_until_expiry: number | null;
  exact_match_count: number;
  classification_only_count: number;
  handover_pair_count: number;
  store_only_count: number;
  cloud_only_count: number;
  allowlist_only_count: number;
  unlinked_store_apps_json: string;
  stale_store_apps_json: string;
  unlinked_cloud_sites_json: string;
  observed_at: string;
}

export interface UpstreamSourceStatus {
  state: 'reachable' | 'unreachable' | 'invalid' | 'skipped';
  url: string;
  sha256: string | null;
  bytes: number | null;
  error: string | null;
}

export interface AppStoreSyncSummary {
  cloudSitesFaceCount: number;
  cloudSitesUniqueRepoCount: number;
  cloudSitesByOrg: Record<string, number>;
  cloudSiteTotalRows: number;
  marketplaceEntryCount: number | null;
  openBusinessBlueprintCount: number | null;
  publicBotProfileCount: number | null;
  storeShippedAppCount: number | null;
  storeLiveSiteAppCount: number | null;
  storeAllowlistOnlyCount: number;
  relationCounts: Record<AppCorrespondenceRelationType, number>;
  staleStoreApps: string[];
  unlinkedStoreApps: string[];
  unlinkedCloudSites: string[];
}

export interface AppStoreSyncStorePointer {
  liveSiteRev: number | null;
  liveSitePointerSeq: number | null;
  liveSiteSourceRevision: string | null;
  liveSiteSigner: string | null;
  liveSiteDevelopment: boolean | null;
  liveSiteExpiresAt: string | null;
  liveSiteExpired: boolean | null;
  liveSiteDaysUntilExpiry: number | null;
  repoCatalogRev: number | null;
  repoPointerSeq: number | null;
  repoSourceRevision: string | null;
  repoCatalogUrl: string | null;
  repoCatalogSha256: string | null;
  repoCatalogSha256Verified: boolean | null;
  repoPointerIssuedAt: string | null;
  repoPointerExpiresAt: string | null;
  repoPointerExpired: boolean | null;
  daysUntilExpiry: number | null;
  catalogRevDelta: number | null;
  pointerSeqDelta: number | null;
}

export const STORE_SITE_ROOT_SOURCES = Object.freeze([
  'live-verified',
  'gad-built-verified',
  'receipt-verified',
] as const);
export type StoreSiteRootSource = (typeof STORE_SITE_ROOT_SOURCES)[number];

export interface AppStoreSyncSiteRoot {
  cid: string;
  pointerSequence: number;
  catalogRevision: number;
  sourceRevision: string;
  manifestSha256: string;
  appCount: number;
  verifiedAt: string;
  source: StoreSiteRootSource;
}

export interface AppStoreSyncSnapshot {
  schema: typeof APP_STORE_SYNC_SCHEMA;
  domainId: typeof APP_STORE_SYNC_DOMAIN_ID;
  generatedAt: string;
  syncStatus: AppSyncStatus;
  unmeasuredReason: string | null;
  proposalOnly: true;
  grantsAuthority: false;
  r2Used: false;
  fullTextBytesHeld: 0;
  piiExcluded: true;
  upstreamStatus: Record<string, UpstreamSourceStatus>;
  storePointer: AppStoreSyncStorePointer;
  storeSiteRoot?: AppStoreSyncSiteRoot | null;
  summary: AppStoreSyncSummary;
  driftView: AppSyncDriftRow;
  correspondences: AppCorrespondenceRow[];
  cloudSiteApps: CloudSiteAppRow[];
  storeCatalogApps: StoreCatalogAppRow[];
  sqlQueries: typeof APP_STORE_SYNC_SQL_QUERIES;
}

export interface ParsedStoreManifestApp {
  id: string;
  versionCode: number;
  sha256: string;
  url: string;
}

export interface ParsedStoreSiteManifest {
  pointerSequence: number;
  catalogRevision: number;
  sourceRevision: string;
  signer: string;
  development: boolean;
  apps: ParsedStoreManifestApp[];
}

export interface ParsedStoreSiteExpiry {
  pointerSequence: number;
  expiresDate: string;
  expiresAt: string;
}

export interface ParsedPointerEnvelope {
  sequence: number;
  issuedAt: string;
  expiresAt: string;
  revision: string;
  catalogUrl: string;
  catalogSha256: string;
  catalogMaxBytes: number;
  apkUrlsByPackageId: Record<string, { url: string; sha256: string; maxBytes: number }>;
}

export interface ParsedCatalogApp {
  id: string;
  name: string;
  description: string;
  versionName: string;
  versionCode: number;
  sha256: string | null;
  signerSha256: string | null;
  handoverTargetId: string | null;
}

export interface ParsedCatalogEnvelope {
  revision: number;
  expiresAt: string;
  sha256: string;
  apps: ParsedCatalogApp[];
}

export interface ParsedAllowlistEntry {
  packageId: string;
  source: 'Catalog.java:assetFor' | 'Catalog.java:LOCAL_APPS';
}

export interface AppStoreSyncBuildInputs {
  sitesEntries?: CloudSiteAppRow[] | null;
  marketplaceEntries?: CloudSiteAppRow[] | null;
  openBusinessEntries?: CloudSiteAppRow[] | null;
  botProfileEntries?: CloudSiteAppRow[] | null;
  storeSiteManifest?: ParsedStoreSiteManifest | null;
  storeSiteExpiry?: ParsedStoreSiteExpiry | null;
  repoPointerEnvelope?: ParsedPointerEnvelope | null;
  repoCatalogEnvelope?: ParsedCatalogEnvelope | null;
  repoCatalogSha256Verified?: boolean | null;
  allowlistEntries?: ParsedAllowlistEntry[] | null;
  storeSiteRoot?: AppStoreSyncSiteRoot | null;
  upstreamStatus?: Record<string, UpstreamSourceStatus>;
}

const DEFAULT_FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_FETCH_MAX_BYTES = 8 * 1024 * 1024;
const MS_PER_DAY = 86_400_000;

const FORBIDDEN_SQL_RE =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|GRANT|REVOKE|COPY|CALL|MERGE|EXEC|EXECUTE)\b/i;

function sha256Hex(text: string | Uint8Array): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function isPrivateOrDisallowedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host.includes('.gftd.') || host === 'gftd.jp' || host.endsWith('.gftd.jp')) {
    return true;
  }
  // Reject IPv6 literals and raw IPv4 literals.
  if (host.startsWith('[') || host.includes(':')) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  return false;
}

/**
 * Fail-closed HTTPS-only SSRF guard for upstream public metadata fetches.
 * Allows only exact owned/pinned hosts in ALLOWED_UPSTREAM_HOSTS.
 */
export function assertSafeUpstreamUrl(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('upstream-url-empty');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('upstream-url-invalid');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`upstream-url-scheme-refused:${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('upstream-url-credentials-refused');
  }
  if (isPrivateOrDisallowedHost(parsed.hostname)) {
    throw new Error(`upstream-url-host-blocked:${parsed.hostname}`);
  }
  if (!ALLOWED_UPSTREAM_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`upstream-url-host-not-allowlisted:${parsed.hostname}`);
  }
  return parsed;
}

export type FetchTextResult =
  | {
      ok: true;
      url: string;
      text: string;
      bytes: number;
      sha256: string;
      responseHeaders?: {
        ipfsRoots: string | null;
        storeSiteRoot: string | null;
        storeSiteRootSource: string | null;
      };
    }
  | { ok: false; url: string; error: string };

export async function fetchBoundedHttpsText(
  rawUrl: string,
  opts: {
    fetchImpl?: typeof fetch;
    maxBytes?: number;
    timeoutMs?: number;
    maxRedirects?: number;
  } = {},
): Promise<FetchTextResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const maxBytes = opts.maxBytes ?? DEFAULT_FETCH_MAX_BYTES;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const maxRedirects = opts.maxRedirects ?? 2;

  let currentUrl: string;
  try {
    currentUrl = assertSafeUpstreamUrl(rawUrl).toString();
  } catch (err) {
    return { ok: false, url: rawUrl, error: err instanceof Error ? err.message : String(err) };
  }

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    let res: Response;
    try {
      res = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: { accept: 'application/json, text/html, text/plain;q=0.9' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      return { ok: false, url: currentUrl, error: err instanceof Error ? err.message : String(err) };
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel?.().catch(() => {});
      if (!location || hop === maxRedirects) {
        return { ok: false, url: currentUrl, error: `redirect-blocked-http-${res.status}` };
      }
      try {
        currentUrl = assertSafeUpstreamUrl(new URL(location, currentUrl).toString()).toString();
      } catch (err) {
        return { ok: false, url: currentUrl, error: `unsafe-redirect:${err instanceof Error ? err.message : String(err)}` };
      }
      continue;
    }

    if (!res.ok) {
      await res.body?.cancel?.().catch(() => {});
      return { ok: false, url: currentUrl, error: `http-${res.status}` };
    }

    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel?.().catch(() => {});
      return { ok: false, url: currentUrl, error: `response-too-large:${declared}` };
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, url: currentUrl, error: `response-exceeded-max-bytes:${maxBytes}` };
        }
        chunks.push(value);
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(merged);
    return {
      ok: true,
      url: currentUrl,
      text,
      bytes: total,
      sha256: sha256Hex(merged),
      responseHeaders: {
        ipfsRoots: res.headers.get('x-ipfs-roots'),
        storeSiteRoot: res.headers.get('x-store-site-root'),
        storeSiteRootSource: res.headers.get('x-store-site-root-source'),
      },
    };
  }
  return { ok: false, url: currentUrl, error: 'redirect-limit-exceeded' };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function deriveClassificationFromRepo(repo: string): { family: string | null; code: string | null } {
  if (repo === 'shirohan') return { family: 'isic', code: '1313' };
  const match = /-(isic|isco|cofog|unspsc)-([0-9][0-9.]*)(?:-|$)/i.exec(repo);
  if (match) {
    return { family: match[1]!.toLowerCase(), code: match[2]! };
  }
  return { family: null, code: null };
}

function githubOrgRepo(urlStr: unknown): { org: string; repo: string; siteKey: string } | null {
  if (typeof urlStr !== 'string') return null;
  const match = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?\/?$/i.exec(urlStr.trim());
  if (!match) return null;
  const org = match[1]!;
  const repo = match[2]!;
  return { org, repo, siteKey: `${org}/${repo}` };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Parse https://itonami.cloud/sites/ HTML into CloudSiteAppRow entries.
 * Preserves org-qualified site_key (`app/shirohan`, `cloud-itonami/shirohan`, etc.).
 */
export function parseItonamiSitesHtml(html: string, observedAt: string): CloudSiteAppRow[] {
  const rows: CloudSiteAppRow[] = [];
  const orgBlocks = [...html.matchAll(/<section class="org-card">([\s\S]*?)<\/section>/g)];
  for (const blockMatch of orgBlocks) {
    const block = blockMatch[1]!;
    const org = decodeHtmlEntities(block.match(/<h2[^>]*>([^<]+)<\/h2>/)?.[1] ?? '').trim();
    const status = decodeHtmlEntities(block.match(/<span class="status">([^<]+)<\/span>/)?.[1] ?? 'unknown').trim();
    if (!org) continue;
    for (const liMatch of block.matchAll(/<li>([\s\S]*?)<\/li>/g)) {
      const li = liMatch[1]!;
      const repo = decodeHtmlEntities(li.match(/<span class="repo-name">([^<]+)<\/span>/)?.[1] ?? '').trim();
      if (!repo) continue;
      const hrefs = [...li.matchAll(/href="([^"]+)"/g)].map((m) => decodeHtmlEntities(m[1]!).trim());
      const repositoryUrl = hrefs[0] ?? `https://itonami.cloud/${org}/${repo}/`;
      const orgSubdomainPrefix = `https://${org}.itonami.cloud/`;
      const appUrl =
        hrefs.find((h) => h.startsWith(orgSubdomainPrefix))
        ?? hrefs.find((h) => h.startsWith('https://itonami.cloud/sites/'))
        ?? hrefs.find((h) => h.startsWith('ipfs://'))
        ?? null;
      const cls = deriveClassificationFromRepo(repo);
      rows.push({
        site_key: `${org}/${repo}`,
        org,
        repo,
        status,
        repository_url: repositoryUrl,
        app_url: appUrl,
        classification_family: cls.family,
        classification_code: cls.code,
        source_face: 'itonami.cloud/sites',
        observed_at: observedAt,
      });
    }
  }
  return rows;
}

/** Parse https://itonami.cloud/marketplace.json entries (800 ISIC/ISCO/UNSPSC). */
export function parseMarketplaceJson(raw: unknown, observedAt: string): CloudSiteAppRow[] {
  if (!isRecord(raw) || raw.ok !== true || !Array.isArray(raw.entries)) {
    throw new Error('invalid-marketplace-json');
  }
  const rows: CloudSiteAppRow[] = [];
  for (const item of raw.entries) {
    if (!isRecord(item)) continue;
    const demo = typeof item.demo === 'string' && item.demo.trim() ? item.demo.trim() : null;
    let parsedRepo = githubOrgRepo(item.repo);
    if (!parsedRepo && typeof item.repo === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(item.repo.trim()) && demo) {
      const ghPagesMatch = /^https:\/\/([^./\s]+)\.github\.io\/([^/\s#?]+)\/?$/i.exec(demo);
      if (ghPagesMatch && ghPagesMatch[2]!.toLowerCase() === item.repo.trim().toLowerCase()) {
        const org = ghPagesMatch[1]!;
        const repo = item.repo.trim();
        parsedRepo = { org, repo, siteKey: `${org}/${repo}` };
      }
    }
    if (!parsedRepo) continue;
    const family = typeof item.family === 'string' && item.family.trim() ? item.family.trim().toLowerCase() : null;
    const code = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : null;
    rows.push({
      site_key: parsedRepo.siteKey,
      org: parsedRepo.org,
      repo: parsedRepo.repo,
      status: 'marketplace-indexed',
      repository_url: String(item.repo).trim(),
      app_url: demo,
      classification_family: family,
      classification_code: code,
      source_face: 'itonami.cloud/marketplace.json',
      observed_at: observedAt,
    });
  }
  return rows;
}

/** Parse https://itonami.cloud/open-business.json (read-only metadata; never write gftdcojp/*). */
export function parseOpenBusinessJson(raw: unknown, observedAt: string): CloudSiteAppRow[] {
  if (!isRecord(raw) || raw.ok !== true || !Array.isArray(raw.blueprints)) {
    throw new Error('invalid-open-business-json');
  }
  const rows: CloudSiteAppRow[] = [];
  for (const bp of raw.blueprints) {
    if (!isRecord(bp)) continue;
    const parsedRepo = githubOrgRepo(bp.repo);
    if (!parsedRepo) continue;
    const code = bp.isicRev5 !== undefined && bp.isicRev5 !== null && String(bp.isicRev5).trim()
      ? String(bp.isicRev5).trim()
      : null;
    const consoleUrl = typeof bp.console === 'string' && bp.console.trim() ? bp.console.trim() : null;
    const pathUrl = typeof bp.path === 'string' && bp.path.startsWith('/')
      ? `https://itonami.cloud${bp.path}`
      : null;
    rows.push({
      site_key: parsedRepo.siteKey,
      org: parsedRepo.org,
      repo: parsedRepo.repo,
      status: 'blueprint-readonly',
      repository_url: String(bp.repo).trim(),
      app_url: consoleUrl ?? pathUrl,
      classification_family: code ? 'isic' : null,
      classification_code: code,
      source_face: 'itonami.cloud/open-business.json',
      observed_at: observedAt,
    });
  }
  return rows;
}

/** Parse https://itonami.cloud/api/v1/public-bot-app-profiles (read-only). */
export function parsePublicBotAppProfilesJson(raw: unknown, observedAt: string): CloudSiteAppRow[] {
  if (!isRecord(raw) || !Array.isArray(raw.profiles)) {
    throw new Error('invalid-public-bot-app-profiles-json');
  }
  const rows: CloudSiteAppRow[] = [];
  for (const profile of raw.profiles) {
    if (!isRecord(profile) || typeof profile.id !== 'string' || !profile.id.trim()) continue;
    const id = profile.id.trim();
    const state = isRecord(profile.verificationAndSlo) && typeof profile.verificationAndSlo.state === 'string'
      ? profile.verificationAndSlo.state
      : 'unmeasured';
    let appUrl: string | null = null;
    if (typeof profile.accessUrl === 'string' && profile.accessUrl.trim()) {
      const trimmed = profile.accessUrl.trim();
      appUrl = trimmed.startsWith('/') ? `https://itonami.cloud${trimmed}` : trimmed;
    }
    rows.push({
      site_key: `bot-profile/${id}`,
      org: 'itonami-cloud',
      repo: id,
      status: state,
      repository_url: APP_STORE_SYNC_UPSTREAM_URLS.itonamiBotProfiles,
      app_url: appUrl,
      classification_family: null,
      classification_code: null,
      source_face: 'itonami.cloud/api/v1/public-bot-app-profiles',
      observed_at: observedAt,
    });
  }
  return rows;
}

/** Parse https://store.itonami.app/site-manifest.json (`awai.store-site.v1`). */
export function parseStoreSiteManifest(raw: unknown): ParsedStoreSiteManifest {
  if (!isRecord(raw) || raw.schema !== 'awai.store-site.v1') {
    throw new Error('invalid-store-site-manifest-schema');
  }
  const pointerSequence = Number(raw.pointerSequence);
  const catalogRevision = Number(raw.catalogRevision);
  if (!Number.isInteger(pointerSequence) || pointerSequence < 0) {
    throw new Error('invalid-store-site-pointerSequence');
  }
  if (!Number.isInteger(catalogRevision) || catalogRevision < 0) {
    throw new Error('invalid-store-site-catalogRevision');
  }
  if (!Array.isArray(raw.apps)) {
    throw new Error('invalid-store-site-apps');
  }
  const apps: ParsedStoreManifestApp[] = [];
  for (const item of raw.apps) {
    if (!isRecord(item) || typeof item.id !== 'string') continue;
    apps.push({
      id: item.id,
      versionCode: Number(item.versionCode ?? 0),
      sha256: typeof item.sha256 === 'string' ? item.sha256.toLowerCase() : '',
      url: typeof item.url === 'string' ? item.url : '',
    });
  }
  return {
    pointerSequence,
    catalogRevision,
    sourceRevision: typeof raw.sourceRevision === 'string' ? raw.sourceRevision : '',
    signer: typeof raw.signer === 'string' ? raw.signer.toLowerCase() : '',
    development: Boolean(raw.development),
    apps,
  };
}

/** Parse expiry date from https://store.itonami.app/ HTML metadata. */
export function parseStoreSiteHtml(html: string): ParsedStoreSiteExpiry | null {
  const match = /sequence\s+(\d+)[、,\s]+(\d{4}-\d{2}-\d{2})\s*まで有効/.exec(html);
  if (!match) return null;
  const pointerSequence = Number(match[1]);
  const expiresDate = match[2]!;
  if (!Number.isInteger(pointerSequence)) return null;
  const expiresAt = `${expiresDate}T23:59:59.000Z`;
  if (Number.isNaN(Date.parse(expiresAt))) return null;
  return { pointerSequence, expiresDate, expiresAt };
}

/** Parse network-awai/awai-os store/latest/pointer-envelope.json. */
export function parsePointerEnvelope(raw: unknown): ParsedPointerEnvelope {
  if (!isRecord(raw) || typeof raw.raw !== 'string') {
    throw new Error('invalid-pointer-envelope');
  }
  let inner: unknown;
  try {
    inner = JSON.parse(raw.raw);
  } catch {
    throw new Error('pointer-envelope-raw-not-json');
  }
  if (!isRecord(inner) || inner.schema !== 'itonami.store.latest.v1') {
    throw new Error('invalid-pointer-envelope-schema');
  }
  const sequence = Number(inner.sequence);
  const issuedAtSec = Number(inner.issuedAt);
  const expiresAtSec = Number(inner.expiresAt);
  if (!Number.isInteger(sequence) || !Number.isFinite(issuedAtSec) || !Number.isFinite(expiresAtSec)) {
    throw new Error('invalid-pointer-envelope-timestamps');
  }
  const pins = isRecord(inner.pins) ? inner.pins : null;
  const catalog = pins && isRecord(pins.catalog) ? pins.catalog : null;
  if (!pins || !catalog || typeof catalog.url !== 'string' || typeof catalog.sha256 !== 'string') {
    throw new Error('invalid-pointer-envelope-pins');
  }
  const apkUrlsByPackageId: Record<string, { url: string; sha256: string; maxBytes: number }> = {};
  if (isRecord(pins.apks)) {
    for (const [pkg, info] of Object.entries(pins.apks)) {
      if (isRecord(info) && typeof info.url === 'string' && typeof info.sha256 === 'string') {
        apkUrlsByPackageId[pkg] = {
          url: info.url,
          sha256: info.sha256.toLowerCase(),
          maxBytes: Number(info.maxBytes ?? 0),
        };
      }
    }
  }
  return {
    sequence,
    issuedAt: new Date(issuedAtSec * 1000).toISOString(),
    expiresAt: new Date(expiresAtSec * 1000).toISOString(),
    revision: typeof pins.revision === 'string' ? pins.revision : '',
    catalogUrl: catalog.url,
    catalogSha256: catalog.sha256.toLowerCase(),
    catalogMaxBytes: Number(catalog.maxBytes ?? 0),
    apkUrlsByPackageId,
  };
}

function detectHandoverTarget(name: string, description: string): string | null {
  if (!name.includes('引き継ぎ') && !description.includes('引き継ぎ') && !/handover/i.test(description)) {
    return null;
  }
  const match = /(?:新しい\s*\S+\s*[（(]|handover\s+to\s+)(network\.[a-z0-9.]+)[）)]?/i.exec(description);
  return match ? match[1]! : null;
}

/**
 * Parse pinned catalog-envelope.json (or raw bundled catalog JSON).
 * Verifies exact SHA-256 of rawText when expectedSha256 is supplied (fail-closed).
 */
export function parseCatalogEnvelope(rawText: string, expectedSha256?: string | null): ParsedCatalogEnvelope {
  const actualSha = sha256Hex(rawText);
  if (expectedSha256 && actualSha !== expectedSha256.toLowerCase()) {
    throw new Error(`catalog-sha256-mismatch:expected=${expectedSha256.toLowerCase()},actual=${actualSha}`);
  }
  const outer = JSON.parse(rawText) as unknown;
  if (!isRecord(outer)) throw new Error('invalid-catalog-envelope');
  const inner: unknown = typeof outer.raw === 'string' ? JSON.parse(outer.raw) : outer;
  if (!isRecord(inner) || inner.schema !== 'itonami.store.bundled.v1') {
    throw new Error('invalid-catalog-schema');
  }
  const revision = Number(inner.revision);
  const expiresAtSec = Number(inner.expiresAt);
  if (!Number.isInteger(revision) || !Number.isFinite(expiresAtSec) || !Array.isArray(inner.apps)) {
    throw new Error('invalid-catalog-fields');
  }
  const apps: ParsedCatalogApp[] = [];
  for (const item of inner.apps) {
    if (!isRecord(item) || typeof item.id !== 'string') continue;
    const artifacts = Array.isArray(item.artifacts) ? item.artifacts.filter(isRecord) : [];
    const apk =
      artifacts.find((a) => a.platform === 'android' && a.kind === 'apk')
      ?? artifacts.find((a) => a.kind === 'apk')
      ?? artifacts[0]
      ?? null;
    const name = typeof item.name === 'string' ? item.name : item.id;
    const description = typeof item.description === 'string' ? item.description : '';
    apps.push({
      id: item.id,
      name,
      description,
      versionName: typeof item.versionName === 'string' ? item.versionName : '',
      versionCode: Number(item.versionCode ?? 0),
      sha256: apk && typeof apk.sha256 === 'string' ? apk.sha256.toLowerCase() : null,
      signerSha256: apk && typeof apk.signerSha256 === 'string' ? apk.signerSha256.toLowerCase() : null,
      handoverTargetId: detectHandoverTarget(name, description),
    });
  }
  return {
    revision,
    expiresAt: new Date(expiresAtSec * 1000).toISOString(),
    sha256: actualSha,
    apps,
  };
}

/**
 * Parse allowlisted Android package IDs from network-awai/awai-os Catalog.java
 * (`assetFor` explicit checks and `LOCAL_APPS` list).
 */
export function parseCatalogJavaAllowlist(javaSource: string): ParsedAllowlistEntry[] {
  const byPkg = new Map<string, ParsedAllowlistEntry>();

  const assetForStart = javaSource.indexOf('public static String assetFor(');
  if (assetForStart >= 0) {
    const assetForEnd = javaSource.indexOf('public static String onlineFileFor(', assetForStart);
    const body = assetForEnd > assetForStart
      ? javaSource.slice(assetForStart, assetForEnd)
      : javaSource.slice(assetForStart, assetForStart + 6000);
    for (const match of body.matchAll(/"([a-z][a-z0-9]*(?:\.[a-z0-9]+)+)"\.equals\(id\)/g)) {
      const pkg = match[1]!;
      if (pkg === 'network.awai.store' || pkg.endsWith('.preview')) continue;
      if (!byPkg.has(pkg)) {
        byPkg.set(pkg, { packageId: pkg, source: 'Catalog.java:assetFor' });
      }
    }
  }

  const localAppsMatch = /LOCAL_APPS\s*=[\s\S]*?Arrays\.asList\(([\s\S]*?)\)\s*\)/.exec(javaSource);
  if (localAppsMatch) {
    for (const match of localAppsMatch[1]!.matchAll(/"([a-z][a-z0-9]*)"/g)) {
      const pkg = `network.itonami.${match[1]!}`;
      if (!byPkg.has(pkg)) {
        byPkg.set(pkg, { packageId: pkg, source: 'Catalog.java:LOCAL_APPS' });
      }
    }
  }

  return [...byPkg.values()].sort((a, b) => a.packageId.localeCompare(b.packageId));
}

const CANONICAL_CLASSIFICATION_RULES: ReadonlyArray<{
  packageId: string;
  family: string;
  code: string;
  targetSiteKey: string;
  evidence: string;
}> = Object.freeze([
  {
    packageId: 'network.itonami.hiring',
    family: 'isic',
    code: '7810',
    targetSiteKey: 'cloud-itonami/cloud-itonami-isic-7810',
    evidence: 'canonical-rule:hiring->isic-7810',
  },
  {
    packageId: 'network.itonami.torihiki',
    family: 'isic',
    code: '6611',
    targetSiteKey: 'cloud-itonami/cloud-itonami-isic-6611',
    evidence: 'canonical-rule:torihiki->isic-6611',
  },
  {
    packageId: 'network.itonami.torihiki.bot',
    family: 'isic',
    code: '6611',
    targetSiteKey: 'cloud-itonami/cloud-itonami-isic-6611',
    evidence: 'catalog-description:ISIC-6611',
  },
  {
    packageId: 'network.itonami.isco2641',
    family: 'isco',
    code: '2641',
    targetSiteKey: 'cloud-itonami/cloud-itonami-isco-2641',
    evidence: 'package-suffix:isco2641',
  },
  {
    packageId: 'network.itonami.shirohan',
    family: 'isic',
    code: '1313',
    targetSiteKey: 'cloud-itonami/cloud-itonami-isic-1313',
    evidence: 'canonical-rule:shirohan->isic-1313',
  },
]);

function mergeCloudSiteRows(groups: ReadonlyArray<readonly CloudSiteAppRow[]>): CloudSiteAppRow[] {
  const map = new Map<string, CloudSiteAppRow>();
  for (const group of groups) {
    for (const row of group) {
      const existing = map.get(row.site_key);
      if (!existing) {
        map.set(row.site_key, { ...row });
      } else {
        const faces = new Set(existing.source_face.split('+'));
        faces.add(row.source_face);
        map.set(row.site_key, {
          ...existing,
          app_url: existing.app_url ?? row.app_url,
          classification_family: existing.classification_family ?? row.classification_family,
          classification_code: existing.classification_code ?? row.classification_code,
          source_face: [...faces].join('+'),
        });
      }
    }
  }
  return [...map.values()].sort((a, b) => a.site_key.localeCompare(b.site_key));
}

function emptyRelationCounts(): Record<AppCorrespondenceRelationType, number> {
  return {
    'exact-match': 0,
    'classification-only': 0,
    'handover-pair': 0,
    'store-only': 0,
    'cloud-only': 0,
    'allowlist-only': 0,
  };
}

function daysUntil(expiresIso: string | null, nowMs: number): number | null {
  if (!expiresIso) return null;
  const targetMs = Date.parse(expiresIso);
  if (!Number.isFinite(targetMs) || !Number.isFinite(nowMs)) return null;
  return Math.floor((targetMs - nowMs) / MS_PER_DAY);
}

/**
 * Deterministically build the full `awai.app-store-sync.v1` snapshot and its
 * 4 Ontology SQL tables (`cloud_site_apps`, `store_catalog_apps`,
 * `app_correspondence`, `v_app_sync_drift`).
 */
export function buildAppStoreSyncSnapshot(
  inputs: AppStoreSyncBuildInputs,
  nowIso: string = new Date().toISOString(),
): AppStoreSyncSnapshot {
  const nowMs = Date.parse(nowIso);
  const sitesRows = inputs.sitesEntries ?? [];
  const marketplaceRows = inputs.marketplaceEntries ?? [];
  const openBusinessRows = inputs.openBusinessEntries ?? [];
  const botProfileRows = inputs.botProfileEntries ?? [];

  const cloudSiteApps = mergeCloudSiteRows([
    sitesRows,
    marketplaceRows,
    openBusinessRows,
    botProfileRows,
  ]);
  const cloudByKey = new Map(cloudSiteApps.map((r) => [r.site_key, r]));
  const sitesOnlyRows = cloudSiteApps.filter((r) => r.source_face.includes('itonami.cloud/sites'));

  const cloudSitesByOrg: Record<string, number> = {};
  const uniqueRepos = new Set<string>();
  for (const row of sitesOnlyRows) {
    cloudSitesByOrg[row.org] = (cloudSitesByOrg[row.org] ?? 0) + 1;
    uniqueRepos.add(row.repo);
  }

  const liveManifest = inputs.storeSiteManifest ?? null;
  const liveExpiry = inputs.storeSiteExpiry ?? null;
  const repoPointer = inputs.repoPointerEnvelope ?? null;
  const repoCatalog = inputs.repoCatalogEnvelope ?? null;
  const allowlist = inputs.allowlistEntries ?? [];

  const liveAppsById = new Map((liveManifest?.apps ?? []).map((a) => [a.id, a]));
  const repoAppsById = new Map((repoCatalog?.apps ?? []).map((a) => [a.id, a]));
  const allowlistById = new Map(allowlist.map((a) => [a.packageId, a]));

  const storeCatalogApps: StoreCatalogAppRow[] = [];
  const shippedPackageIds = new Set<string>([
    ...repoAppsById.keys(),
    ...liveAppsById.keys(),
  ]);

  for (const pkgId of [...shippedPackageIds].sort((a, b) => a.localeCompare(b))) {
    const repoApp = repoAppsById.get(pkgId);
    const liveApp = liveAppsById.get(pkgId);
    const pinInfo = repoPointer?.apkUrlsByPackageId[pkgId];
    storeCatalogApps.push({
      package_id: pkgId,
      display_name: repoApp?.name ?? pkgId,
      version_name: repoApp?.versionName || null,
      version_code: repoApp?.versionCode ?? liveApp?.versionCode ?? null,
      sha256: repoApp?.sha256 ?? liveApp?.sha256 ?? null,
      signer_key_id: repoApp?.signerSha256 ?? (liveApp ? liveManifest?.signer ?? null : null),
      repo_pointer_seq: repoPointer?.sequence ?? null,
      repo_catalog_rev: repoCatalog?.revision ?? null,
      repo_expires_at: repoPointer?.expiresAt ?? repoCatalog?.expiresAt ?? null,
      live_site_rev: liveApp ? liveManifest?.catalogRevision ?? null : null,
      live_site_pointer_seq: liveApp ? liveManifest?.pointerSequence ?? null : null,
      is_allowlist_only: false,
      handover_target_id: repoApp?.handoverTargetId ?? null,
      source_url: pinInfo?.url ?? liveApp?.url ?? APP_STORE_SYNC_UPSTREAM_URLS.repoPointerEnvelope,
      observed_at: nowIso,
    });
  }

  for (const entry of allowlist) {
    if (shippedPackageIds.has(entry.packageId)) continue;
    storeCatalogApps.push({
      package_id: entry.packageId,
      display_name: entry.packageId.split('.').pop() ?? entry.packageId,
      version_name: null,
      version_code: null,
      sha256: null,
      signer_key_id: null,
      repo_pointer_seq: repoPointer?.sequence ?? null,
      repo_catalog_rev: repoCatalog?.revision ?? null,
      repo_expires_at: repoPointer?.expiresAt ?? repoCatalog?.expiresAt ?? null,
      live_site_rev: null,
      live_site_pointer_seq: null,
      is_allowlist_only: true,
      handover_target_id: null,
      source_url: APP_STORE_SYNC_UPSTREAM_URLS.repoCatalogJava,
      observed_at: nowIso,
    });
  }

  storeCatalogApps.sort((a, b) => a.package_id.localeCompare(b.package_id));

  // Build deterministic correspondences.
  const correspondences: AppCorrespondenceRow[] = [];
  const seenMappingIds = new Set<string>();
  const matchedPackages = new Set<string>();
  const matchedSiteKeys = new Set<string>();

  const pushCorr = (row: AppCorrespondenceRow) => {
    if (seenMappingIds.has(row.mapping_id)) return;
    seenMappingIds.add(row.mapping_id);
    correspondences.push(row);
  };

  // 1. exact-match: shipped package slug matches /sites/ repo name directly (excluding generic 'app').
  for (const app of storeCatalogApps) {
    if (app.is_allowlist_only) continue;
    const slug = app.package_id.split('.').pop() ?? '';
    if (!slug || slug === 'app') continue;
    for (const site of sitesOnlyRows) {
      if (site.repo === slug) {
        matchedPackages.add(app.package_id);
        matchedSiteKeys.add(site.site_key);
        pushCorr({
          mapping_id: `exact:${app.package_id}->${site.site_key}`,
          package_id: app.package_id,
          site_key: site.site_key,
          classification_code: site.classification_code,
          relation_type: 'exact-match',
          confidence: 1.0,
          evidence_ref: `repo-slug-match:${slug};sites=${site.site_key}`,
          updated_at: nowIso,
        });
      }
    }
  }

  // 2. classification-only: canonical rules + dynamic package suffix / description codes.
  const dynamicClassTargets: Array<{
    packageId: string;
    family: string;
    code: string;
    targetSiteKey: string;
    evidence: string;
  }> = [...CANONICAL_CLASSIFICATION_RULES];

  for (const app of storeCatalogApps) {
    if (app.is_allowlist_only) continue;
    const suffixMatch = /\.(isic|isco)(\d{3,4})$/i.exec(app.package_id);
    if (suffixMatch) {
      const family = suffixMatch[1]!.toLowerCase();
      const code = suffixMatch[2]!;
      dynamicClassTargets.push({
        packageId: app.package_id,
        family,
        code,
        targetSiteKey: `cloud-itonami/cloud-itonami-${family}-${code}`,
        evidence: `package-suffix:${family}${code}`,
      });
    }
    const repoApp = repoAppsById.get(app.package_id);
    if (repoApp?.description) {
      const descMatch = /\b(ISIC|ISCO)\s*(\d{3,4})\b/i.exec(repoApp.description);
      if (descMatch) {
        const family = descMatch[1]!.toLowerCase();
        const code = descMatch[2]!;
        dynamicClassTargets.push({
          packageId: app.package_id,
          family,
          code,
          targetSiteKey: `cloud-itonami/cloud-itonami-${family}-${code}`,
          evidence: `catalog-description:${family.toUpperCase()}-${code}`,
        });
      }
    }
  }

  const shippedSet = new Set(storeCatalogApps.filter((a) => !a.is_allowlist_only).map((a) => a.package_id));
  for (const rule of dynamicClassTargets) {
    if (!shippedSet.has(rule.packageId)) continue;
    if (!cloudByKey.has(rule.targetSiteKey)) continue;
    matchedPackages.add(rule.packageId);
    matchedSiteKeys.add(rule.targetSiteKey);
    pushCorr({
      mapping_id: `class:${rule.packageId}->${rule.targetSiteKey}`,
      package_id: rule.packageId,
      site_key: rule.targetSiteKey,
      classification_code: rule.code,
      relation_type: 'classification-only',
      confidence: 0.8,
      evidence_ref: `${rule.evidence};family=${rule.family};code=${rule.code}`,
      updated_at: nowIso,
    });
  }

  // 3. handover-pair: shipped store apps with explicit handover_target_id.
  for (const app of storeCatalogApps) {
    if (app.is_allowlist_only || !app.handover_target_id) continue;
    matchedPackages.add(app.package_id);
    pushCorr({
      mapping_id: `handover:${app.package_id}->${app.handover_target_id}`,
      package_id: app.package_id,
      site_key: null,
      classification_code: null,
      relation_type: 'handover-pair',
      confidence: 1.0,
      evidence_ref: `handover_target_id=${app.handover_target_id};catalog_rev=${app.repo_catalog_rev ?? 'unmeasured'}`,
      updated_at: nowIso,
    });
  }

  // 4. allowlist-only: Catalog.java entries absent from shipped catalog.
  for (const app of storeCatalogApps) {
    if (!app.is_allowlist_only) continue;
    const allow = allowlistById.get(app.package_id);
    pushCorr({
      mapping_id: `allowlist:${app.package_id}`,
      package_id: app.package_id,
      site_key: null,
      classification_code: null,
      relation_type: 'allowlist-only',
      confidence: 1.0,
      evidence_ref: allow?.source ?? 'Catalog.java:assetFor',
      updated_at: nowIso,
    });
  }

  // 5. store-only: shipped store apps with no exact-match, classification-only, or handover-pair.
  for (const app of storeCatalogApps) {
    if (app.is_allowlist_only || matchedPackages.has(app.package_id)) continue;
    pushCorr({
      mapping_id: `store-only:${app.package_id}`,
      package_id: app.package_id,
      site_key: null,
      classification_code: null,
      relation_type: 'store-only',
      confidence: 1.0,
      evidence_ref: `catalog_rev=${app.repo_catalog_rev ?? 'unmeasured'};no-cloud-site-match`,
      updated_at: nowIso,
    });
  }

  // 6. cloud-only: /sites/ entries with no exact-match or classification-only correspondence.
  for (const site of sitesOnlyRows) {
    if (matchedSiteKeys.has(site.site_key)) continue;
    pushCorr({
      mapping_id: `cloud-only:${site.site_key}`,
      package_id: null,
      site_key: site.site_key,
      classification_code: site.classification_code,
      relation_type: 'cloud-only',
      confidence: 1.0,
      evidence_ref: `source=${site.source_face};no-store-match`,
      updated_at: nowIso,
    });
  }

  correspondences.sort((a, b) => a.mapping_id.localeCompare(b.mapping_id));

  const relationCounts = emptyRelationCounts();
  for (const row of correspondences) {
    relationCounts[row.relation_type] += 1;
  }

  // Compute stale store apps (absent from live site-manifest or mismatched versionCode/sha256).
  const staleStoreApps: string[] = [];
  if (repoCatalog && liveManifest) {
    for (const repoApp of repoCatalog.apps) {
      const liveApp = liveAppsById.get(repoApp.id);
      if (
        !liveApp
        || liveApp.versionCode !== repoApp.versionCode
        || (repoApp.sha256 !== null && liveApp.sha256 !== repoApp.sha256)
      ) {
        staleStoreApps.push(repoApp.id);
      }
    }
    staleStoreApps.sort((a, b) => a.localeCompare(b));
  }

  const unlinkedStoreApps = storeCatalogApps
    .filter((a) => !a.is_allowlist_only && !matchedPackages.has(a.package_id))
    .map((a) => a.package_id)
    .sort((a, b) => a.localeCompare(b));

  const unlinkedCloudSites = sitesOnlyRows
    .filter((s) => !matchedSiteKeys.has(s.site_key))
    .map((s) => s.site_key)
    .sort((a, b) => a.localeCompare(b));

  const liveSiteRev = liveManifest?.catalogRevision ?? null;
  const repoCatalogRev = repoCatalog?.revision ?? null;
  const liveSitePointerSeq = liveManifest?.pointerSequence ?? null;
  const repoPointerSeq = repoPointer?.sequence ?? null;
  const liveSiteExpiresAt = liveExpiry?.expiresAt ?? null;
  const repoPointerExpiresAt = repoPointer?.expiresAt ?? repoCatalog?.expiresAt ?? null;

  const liveSiteExpired = liveSiteExpiresAt !== null && Number.isFinite(nowMs)
    ? Date.parse(liveSiteExpiresAt) < nowMs
    : null;
  const repoPointerExpired = repoPointerExpiresAt !== null && Number.isFinite(nowMs)
    ? Date.parse(repoPointerExpiresAt) < nowMs
    : null;

  const repoDaysUntilExpiry = daysUntil(repoPointerExpiresAt, nowMs);
  const liveDaysUntilExpiry = daysUntil(liveSiteExpiresAt, nowMs);
  const catalogRevDelta = liveSiteRev !== null && repoCatalogRev !== null
    ? repoCatalogRev - liveSiteRev
    : null;
  const pointerSeqDelta = liveSitePointerSeq !== null && repoPointerSeq !== null
    ? repoPointerSeq - liveSitePointerSeq
    : null;

  const hasRequiredStoreInputs = liveManifest !== null && repoPointer !== null && repoCatalog !== null;
  let syncStatus: AppSyncStatus;
  let unmeasuredReason: string | null = null;
  if (!hasRequiredStoreInputs) {
    syncStatus = 'unmeasured';
    const missing: string[] = [];
    if (!liveManifest) missing.push('storeSiteManifest');
    if (!repoPointer) missing.push('repoPointerEnvelope');
    if (!repoCatalog) missing.push('repoCatalogEnvelope');
    unmeasuredReason = `missing-required-upstreams:${missing.join(',')}`;
  } else if (
    liveSiteRev !== repoCatalogRev
    || liveSitePointerSeq !== repoPointerSeq
    || liveSiteExpired === true
    || repoPointerExpired === true
    || staleStoreApps.length > 0
  ) {
    syncStatus = 'drift-detected';
  } else {
    syncStatus = 'in-sync';
  }

  const driftView: AppSyncDriftRow = {
    drift_id: 'current',
    sync_status: syncStatus,
    live_site_rev: liveSiteRev,
    repo_catalog_rev: repoCatalogRev,
    catalog_rev_delta: catalogRevDelta,
    live_site_pointer_seq: liveSitePointerSeq,
    repo_pointer_seq: repoPointerSeq,
    pointer_seq_delta: pointerSeqDelta,
    live_site_expires_at: liveSiteExpiresAt,
    repo_pointer_expires_at: repoPointerExpiresAt,
    live_site_expired: liveSiteExpired,
    repo_pointer_expired: repoPointerExpired,
    days_until_expiry: repoDaysUntilExpiry,
    live_site_days_until_expiry: liveDaysUntilExpiry,
    exact_match_count: relationCounts['exact-match'],
    classification_only_count: relationCounts['classification-only'],
    handover_pair_count: relationCounts['handover-pair'],
    store_only_count: relationCounts['store-only'],
    cloud_only_count: relationCounts['cloud-only'],
    allowlist_only_count: relationCounts['allowlist-only'],
    unlinked_store_apps_json: JSON.stringify(unlinkedStoreApps),
    stale_store_apps_json: JSON.stringify(staleStoreApps),
    unlinked_cloud_sites_json: JSON.stringify(unlinkedCloudSites),
    observed_at: nowIso,
  };

  return {
    schema: APP_STORE_SYNC_SCHEMA,
    domainId: APP_STORE_SYNC_DOMAIN_ID,
    generatedAt: nowIso,
    syncStatus,
    unmeasuredReason,
    proposalOnly: true,
    grantsAuthority: false,
    r2Used: false,
    fullTextBytesHeld: 0,
    piiExcluded: true,
    upstreamStatus: inputs.upstreamStatus ?? {},
    storePointer: {
      liveSiteRev,
      liveSitePointerSeq,
      liveSiteSourceRevision: liveManifest?.sourceRevision ?? null,
      liveSiteSigner: liveManifest?.signer ?? null,
      liveSiteDevelopment: liveManifest?.development ?? null,
      liveSiteExpiresAt,
      liveSiteExpired,
      liveSiteDaysUntilExpiry: liveDaysUntilExpiry,
      repoCatalogRev,
      repoPointerSeq,
      repoSourceRevision: repoPointer?.revision ?? null,
      repoCatalogUrl: repoPointer?.catalogUrl ?? null,
      repoCatalogSha256: repoCatalog?.sha256 ?? repoPointer?.catalogSha256 ?? null,
      repoCatalogSha256Verified: inputs.repoCatalogSha256Verified ?? null,
      repoPointerIssuedAt: repoPointer?.issuedAt ?? null,
      repoPointerExpiresAt,
      repoPointerExpired,
      daysUntilExpiry: repoDaysUntilExpiry,
      catalogRevDelta,
      pointerSeqDelta,
    },
    ...(inputs.storeSiteRoot !== undefined ? { storeSiteRoot: inputs.storeSiteRoot } : {}),
    summary: {
      cloudSitesFaceCount: sitesOnlyRows.length,
      cloudSitesUniqueRepoCount: uniqueRepos.size,
      cloudSitesByOrg,
      cloudSiteTotalRows: cloudSiteApps.length,
      marketplaceEntryCount: inputs.marketplaceEntries ? inputs.marketplaceEntries.length : null,
      openBusinessBlueprintCount: inputs.openBusinessEntries ? inputs.openBusinessEntries.length : null,
      publicBotProfileCount: inputs.botProfileEntries ? inputs.botProfileEntries.length : null,
      storeShippedAppCount: repoCatalog ? repoCatalog.apps.length : null,
      storeLiveSiteAppCount: liveManifest ? liveManifest.apps.length : null,
      storeAllowlistOnlyCount: relationCounts['allowlist-only'],
      relationCounts,
      staleStoreApps,
      unlinkedStoreApps,
      unlinkedCloudSites,
    },
    driftView,
    correspondences,
    cloudSiteApps,
    storeCatalogApps,
    sqlQueries: APP_STORE_SYNC_SQL_QUERIES,
  };
}

/** Fail-closed unmeasured snapshot when upstreams or B2 snapshot are unavailable. */
export function buildUnmeasuredSnapshot(
  reason: string,
  nowIso: string = new Date().toISOString(),
  upstreamStatus: Record<string, UpstreamSourceStatus> = {},
): AppStoreSyncSnapshot {
  const snap = buildAppStoreSyncSnapshot({ upstreamStatus }, nowIso);
  return {
    ...snap,
    syncStatus: 'unmeasured',
    unmeasuredReason: reason,
    driftView: {
      ...snap.driftView,
      sync_status: 'unmeasured',
    },
  };
}

function toFactProps<T extends object>(row: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Build a verified DAG-CBOR `yataverse.ontology.snapshot/v1` containing all 4 tables/view. */
export function buildAppStoreSyncOntologySnapshot(snapshot: AppStoreSyncSnapshot) {
  const objectTypes = APP_STORE_SYNC_OBJECT_TYPES.map((def) => ({
    id: def.table,
    name: def.id,
    key: [def.primaryKey],
    titleProperty: def.displayProperty,
    attributes: Object.fromEntries(def.columns.map((c) => [c.name, c.type])),
  }));
  const connectors = APP_STORE_SYNC_OBJECT_TYPES.map((def) => ({
    id: `app-store-sync.${def.table}`,
    name: `app-store-sync ${def.table}`,
    objectType: def.table,
    status: 'implemented',
  }));
  const facts: Record<string, unknown>[] = [];
  for (const def of APP_STORE_SYNC_OBJECT_TYPES) {
    const connectorId = `app-store-sync.${def.table}`;
    const sourceRows =
      def.table === 'cloud_site_apps'
        ? snapshot.cloudSiteApps
        : def.table === 'store_catalog_apps'
          ? snapshot.storeCatalogApps
          : def.table === 'app_correspondence'
            ? snapshot.correspondences
            : [snapshot.driftView];
    for (const row of sourceRows) {
      const props = toFactProps(row);
      const pk = String(props[def.primaryKey] ?? '');
      facts.push({
        id: `${def.table}:${pk}`,
        connectorId,
        ...props,
      });
    }
  }
  return buildOntologySnapshot({
    id: APP_STORE_SYNC_DOMAIN_ID,
    includeDefaults: false,
    objectTypes,
    connectors,
    facts,
  });
}

export function validateAppStoreSyncSql(sql: unknown): string {
  if (typeof sql !== 'string' || !sql.trim()) {
    throw new SqlError('sql-empty', 'sql query must be a non-empty string');
  }
  if (new TextEncoder().encode(sql).byteLength > 8192) {
    throw new SqlError('sql-query-too-large', 'sql query exceeds 8192 bytes');
  }
  const trimmed = sql.trim().replace(/;+\s*$/, '');
  if (trimmed.includes(';')) {
    throw new SqlError('sql-single-statement-only', 'only a single read-only SQL statement is allowed');
  }
  if (FORBIDDEN_SQL_RE.test(trimmed)) {
    throw new SqlError('sql-write-refused', 'write/DDL SQL statements are forbidden');
  }
  if (!/^(SELECT|WITH)\b/i.test(trimmed)) {
    throw new SqlError('sql-select-only', 'only SELECT or WITH read-only queries are allowed');
  }
  const cteNames = new Set(
    [...trimmed.matchAll(/\b(?:WITH|,)\s*([A-Za-z_][A-Za-z0-9_]*)\s+AS\s*\(/gi)].map((m) => m[1]!.toLowerCase()),
  );
  const allowed = new Set<string>([
    ...APP_STORE_SYNC_TABLE_NAMES,
    ...Object.keys(APP_STORE_SYNC_TABLE_ALIASES),
    ...cteNames,
  ]);
  for (const match of trimmed.matchAll(/\b(?:FROM|JOIN)\s+([A-Za-z_][A-Za-z0-9_]*)/gi)) {
    const tbl = match[1]!.toLowerCase();
    if (!allowed.has(tbl)) {
      throw new SqlError('sql-table-not-allowlisted', `table not allowlisted: ${match[1]}`);
    }
  }
  return trimmed;
}

/** Execute bounded read-only Ontology SQL over the 4 canonical tables/view + PascalCase aliases. */
export function executeAppStoreSyncSql(
  snapshot: AppStoreSyncSnapshot,
  sql: string,
  params: Record<string, unknown> = {},
  limit = 100,
) {
  const safeSql = validateAppStoreSyncSql(sql);
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    throw new SqlError('invalid-limit', 'limit must be an integer between 1 and 1000');
  }
  const ontSnap = buildAppStoreSyncOntologySnapshot(snapshot);
  const tablesWithAliases = new Map(ontSnap.tables);
  for (const [alias, target] of Object.entries(APP_STORE_SYNC_TABLE_ALIASES)) {
    const tbl = ontSnap.tables.get(target);
    if (tbl) tablesWithAliases.set(alias, tbl);
  }
  const queryTarget = {
    basisCid: ontSnap.basisCid,
    tables: tablesWithAliases,
    branches: [],
  };
  const started = Date.now();
  const result = executeSql(queryTarget, safeSql, {
    basisCid: ontSnap.basisCid,
    parameters: params,
    resultRowLimit: limit,
    hardLimits: {
      maxQueryBytes: 8192,
      maxScanRows: 20_000,
      maxResultRows: 1000,
      maxOutputBytes: 4 * 1024 * 1024,
      timeoutMs: 10_000,
    },
  });
  return {
    basisCid: ontSnap.basisCid,
    query: safeSql,
    columns: result.columns,
    rows: result.rows,
    rowCount: result.rowCount,
    readOnly: true,
    elapsedMs: Date.now() - started,
  };
}

const STORE_SITE_ROOT_KEYS = new Set([
  'cid',
  'pointerSequence',
  'catalogRevision',
  'sourceRevision',
  'manifestSha256',
  'appCount',
  'verifiedAt',
  'source',
]);

/** Validate optional verified `storeSiteRoot` metadata carried inside `awai.app-store-sync.v1`. */
export function validateStoreSiteRoot(value: unknown): string[] {
  const errs: string[] = [];
  if (!isRecord(value)) return ['not-object'];
  for (const key of Object.keys(value)) {
    if (!STORE_SITE_ROOT_KEYS.has(key)) errs.push(`unknown-field:${key}`);
  }
  for (const key of STORE_SITE_ROOT_KEYS) {
    if (!(key in value)) errs.push(`missing-field:${key}`);
  }
  if (typeof value.cid !== 'string') {
    errs.push('invalid-cid');
  } else {
    const parsed = parseCid(value.cid);
    if (!parsed || parsed.version !== 1 || parsed.codec !== CODEC_DAG_PB || parsed.hashCode !== SHA2_256) {
      errs.push('cid-must-be-canonical-v1-dag-pb-sha256');
    }
  }
  if (typeof value.pointerSequence !== 'number' || !Number.isSafeInteger(value.pointerSequence) || value.pointerSequence < 0) {
    errs.push('invalid-pointerSequence');
  }
  if (typeof value.catalogRevision !== 'number' || !Number.isSafeInteger(value.catalogRevision) || value.catalogRevision < 0) {
    errs.push('invalid-catalogRevision');
  }
  if (typeof value.appCount !== 'number' || !Number.isSafeInteger(value.appCount) || value.appCount < 1) {
    errs.push('invalid-appCount');
  }
  if (typeof value.sourceRevision !== 'string' || !/^[0-9a-f]{7,64}$/i.test(value.sourceRevision)) {
    errs.push('invalid-sourceRevision');
  }
  if (typeof value.manifestSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(value.manifestSha256)) {
    errs.push('invalid-manifestSha256');
  }
  if (typeof value.verifiedAt !== 'string' || Number.isNaN(Date.parse(value.verifiedAt))) {
    errs.push('invalid-verifiedAt');
  }
  if (!STORE_SITE_ROOT_SOURCES.includes(value.source as StoreSiteRootSource)) {
    errs.push(`invalid-source:${String(value.source)}`);
  }
  return errs;
}

/** Strict structural + invariant validation for `awai.app-store-sync.v1`. */
export function validateAppStoreSyncSnapshot(value: unknown): string[] {
  const errs: string[] = [];
  if (!isRecord(value)) return ['snapshot-not-object'];
  if (value.schema !== APP_STORE_SYNC_SCHEMA) errs.push(`invalid-schema:${String(value.schema)}`);
  if (value.domainId !== APP_STORE_SYNC_DOMAIN_ID) errs.push(`invalid-domainId:${String(value.domainId)}`);
  if (!APP_STORE_SYNC_STATUSES.includes(value.syncStatus as AppSyncStatus)) {
    errs.push(`invalid-syncStatus:${String(value.syncStatus)}`);
  }
  if (value.r2Used !== false) errs.push('r2Used-must-be-false');
  if (value.fullTextBytesHeld !== 0) errs.push('fullTextBytesHeld-must-be-0');
  if (value.piiExcluded !== true) errs.push('piiExcluded-must-be-true');
  if (value.proposalOnly !== true) errs.push('proposalOnly-must-be-true');
  if (value.grantsAuthority !== false) errs.push('grantsAuthority-must-be-false');
  if (value.storeSiteRoot !== undefined && value.storeSiteRoot !== null) {
    for (const rootErr of validateStoreSiteRoot(value.storeSiteRoot)) {
      errs.push(`storeSiteRoot:${rootErr}`);
    }
  }

  const serialized = JSON.stringify(value);
  if (/(?:BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,})/.test(serialized)) {
    errs.push('secret-pattern-detected');
  }

  if (!Array.isArray(value.cloudSiteApps) || !Array.isArray(value.storeCatalogApps) || !Array.isArray(value.correspondences)) {
    errs.push('missing-table-arrays');
    return errs;
  }
  const siteKeys = new Set((value.cloudSiteApps as CloudSiteAppRow[]).map((r) => r.site_key));
  const pkgIds = new Set((value.storeCatalogApps as StoreCatalogAppRow[]).map((r) => r.package_id));
  for (const c of value.correspondences as AppCorrespondenceRow[]) {
    if (!APP_STORE_SYNC_RELATION_TYPES.includes(c.relation_type)) {
      errs.push(`invalid-relation_type:${c.mapping_id}:${String(c.relation_type)}`);
    }
    if (c.package_id !== null && !pkgIds.has(c.package_id)) {
      errs.push(`dangling-package_id:${c.mapping_id}:${c.package_id}`);
    }
    if (c.site_key !== null && !siteKeys.has(c.site_key)) {
      errs.push(`dangling-site_key:${c.mapping_id}:${c.site_key}`);
    }
  }
  return errs;
}

const SYNC_DECISION_OPTIONS = [
  {
    id: 'a-yataverse-ontology-sql-single-source-of-truth',
    title: 'Register app-store-sync as a canonical Yataverse Ontology SQL domain with B2 latest pointer and read-only CORS API',
    gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } },
  },
  {
    id: 'b-ad-hoc-static-json-per-site',
    title: 'Generate separate unverified static JSON files inside itonami.cloud and store.itonami.app',
    gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } },
  },
  {
    id: 'c-new-durable-object-sync-service',
    title: 'Create a new Cloudflare Durable Object service and migration for sync state',
    gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } },
  },
] as const;

function scoreRow(optionId: string, criterionId: string, score: number, evidence: string) {
  return { optionId, criterionId, score, evidence: [evidence] };
}

const SYNC_DECISION_SCORES = [
  scoreRow('a-yataverse-ontology-sql-single-source-of-truth', 'verified-goal-throughput', 9, 'one canonical snapshot + SQL view serves both itonami.cloud and store.itonami.app immediately'),
  scoreRow('a-yataverse-ontology-sql-single-source-of-truth', 'reversibility', 9, 'isolated modules, zero DO migrations, rollback is previous Worker version'),
  scoreRow('a-yataverse-ontology-sql-single-source-of-truth', 'canonical-source-alignment', 10, 'reuses domain-catalog.mts, executeSql, and B2 pointer conventions (PR #490/#495/#497)'),
  scoreRow('a-yataverse-ontology-sql-single-source-of-truth', 'impact-containment', 9, 'read-only public metadata, exact-origin CORS, zero gftdcojp writes, r2Used=false'),
  scoreRow('a-yataverse-ontology-sql-single-source-of-truth', 'operational-simplicity', 8, 'reuses existing yataverse-bytes Worker and typed .mts CLI'),
  scoreRow('a-yataverse-ontology-sql-single-source-of-truth', 'cost-performance', 10, 'zero new paid service; B2 + static verified snapshot only'),
  scoreRow('b-ad-hoc-static-json-per-site', 'verified-goal-throughput', 4, 'duplicates drift logic across two sites without SQL queryability'),
  scoreRow('b-ad-hoc-static-json-per-site', 'reversibility', 7, 'static files revert easily but diverge over time'),
  scoreRow('b-ad-hoc-static-json-per-site', 'canonical-source-alignment', 3, 'creates split sources of truth outside Ontology SQL'),
  scoreRow('b-ad-hoc-static-json-per-site', 'impact-containment', 6, 'touches multiple repos without a shared contract'),
  scoreRow('b-ad-hoc-static-json-per-site', 'operational-simplicity', 5, 'two independent refresh pipelines to maintain'),
  scoreRow('b-ad-hoc-static-json-per-site', 'cost-performance', 9, 'low runtime cost'),
  scoreRow('c-new-durable-object-sync-service', 'verified-goal-throughput', 5, 'requires new DO migration and owner-gated rollout'),
  scoreRow('c-new-durable-object-sync-service', 'reversibility', 2, 'Cloudflare refuses rollback across Durable Object class migrations'),
  scoreRow('c-new-durable-object-sync-service', 'canonical-source-alignment', 4, 'violates ADR-0031 D1 B2-only Bytes Plane convention'),
  scoreRow('c-new-durable-object-sync-service', 'impact-containment', 4, 'adds persistent state class inside production Worker'),
  scoreRow('c-new-durable-object-sync-service', 'operational-simplicity', 3, 'extra stateful service lifecycle to monitor'),
  scoreRow('c-new-durable-object-sync-service', 'cost-performance', 6, 'incurs DO requests and storage overhead'),
];

export const APP_STORE_SYNC_DECISION_ID = 'yataverse.app-store-sync.ontology-sql' as const;

export const appStoreSyncDesignDecision: PositionMapDesignDecision = (() => {
  const draft: PositionMapDesignDecision = {
    decisionId: APP_STORE_SYNC_DECISION_ID,
    question: 'How should Yataverse expose the single source of truth linking itonami.cloud and store.itonami.app (AWAI-3758 / AWAI-4412)?',
    scope: APP_STORE_SYNC_SCOPE,
    criteriaSetId: POSITION_MAP_CRITERIA_SET_ID,
    criteriaSetVersion: '2026-12-18.2',
    criteria: canonicalDesignCriteria(),
    options: SYNC_DECISION_OPTIONS.map((o) => ({ id: o.id, title: o.title, gate: o.gate })),
    scores: SYNC_DECISION_SCORES,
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
    observedAt: '2026-12-24T12:00:00.000Z',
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
    decisionId: APP_STORE_SYNC_DECISION_ID,
    scope: APP_STORE_SYNC_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? '',
    gateClass: computed.gateClass,
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
})();

export const APP_STORE_SYNC_POLICY_REF = POSITION_MAP_CRITERIA_POLICY;

const STORE_SITE_AUTO_ROOT_OPTIONS = [
  {
    id: 'a-b2-sync-dynamic-root-with-pinned-floor',
    title: 'Resolve store-site root from B2-backed app-store-sync with CID+manifest verification and pinned SITE_ROOT floor',
    gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } },
  },
  {
    id: 'b-auto-pr-wrangler-redeploy',
    title: 'Automatically open PRs editing wrangler.jsonc SITE_ROOT and redeploy store-site on each release',
    gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } },
  },
  {
    id: 'c-cloudflare-dns-token-cutover',
    title: 'Create a Cloudflare Zone:DNS:Edit token and update _dnslink.store.itonami.app TXT record',
    gate: { features: { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false } },
  },
] as const;

const STORE_SITE_AUTO_ROOT_SCORES = [
  scoreRow('a-b2-sync-dynamic-root-with-pinned-floor', 'verified-goal-throughput', 9, 'gad 15-min timer publishes verified storeSiteRoot and store-site picks up r119+ automatically with zero manual PRs'),
  scoreRow('a-b2-sync-dynamic-root-with-pinned-floor', 'reversibility', 9, 'PINNED_ONLY=1 kill switch, MIN_POINTER_SEQUENCE floor, and wrangler rollback to b8af7926-0ed4-4022-8bc4-f5c164623b7f'),
  scoreRow('a-b2-sync-dynamic-root-with-pinned-floor', 'canonical-source-alignment', 10, 'reuses existing app-store-sync B2 snapshot, verifyBlock, and UnixFS resolver with zero DNS token'),
  scoreRow('a-b2-sync-dynamic-root-with-pinned-floor', 'impact-containment', 9, 'read-only public lookup with 5s timeout, independent manifest check, fail-closed pinned fallback, r2Used=false'),
  scoreRow('a-b2-sync-dynamic-root-with-pinned-floor', 'operational-simplicity', 9, 'no new secrets, no new Worker bindings, no DO migrations, no changes to yataverse-bytes'),
  scoreRow('a-b2-sync-dynamic-root-with-pinned-floor', 'cost-performance', 10, '60s in-isolate plain-object cache plus filtered ~56 KiB sync payload avoids extra compute or paid services'),
  scoreRow('b-auto-pr-wrangler-redeploy', 'verified-goal-throughput', 6, 'requires git write token, CI wait, and Worker redeploy on every release'),
  scoreRow('b-auto-pr-wrangler-redeploy', 'reversibility', 8, 'git revert and wrangler rollback are straightforward'),
  scoreRow('b-auto-pr-wrangler-redeploy', 'canonical-source-alignment', 6, 'duplicates state between B2 sync snapshot and wrangler.jsonc'),
  scoreRow('b-auto-pr-wrangler-redeploy', 'impact-containment', 7, 'grants automated deploy authority to background runner'),
  scoreRow('b-auto-pr-wrangler-redeploy', 'operational-simplicity', 5, 'extra PR merge and wrangler credential plumbing needed on gad'),
  scoreRow('b-auto-pr-wrangler-redeploy', 'cost-performance', 8, 'minimal runtime cost'),
  scoreRow('c-cloudflare-dns-token-cutover', 'verified-goal-throughput', 5, 'blocked because owner explicitly chose Option 1: no DNS API token'),
  scoreRow('c-cloudflare-dns-token-cutover', 'reversibility', 7, 'DNS record rollback is bounded by TTL 300'),
  scoreRow('c-cloudflare-dns-token-cutover', 'canonical-source-alignment', 5, 'conflicts with owner Option 1 directive avoiding Zone:DNS:Edit'),
  scoreRow('c-cloudflare-dns-token-cutover', 'impact-containment', 3, 'introduces zone-level DNS mutation credential on remote host'),
  scoreRow('c-cloudflare-dns-token-cutover', 'operational-simplicity', 4, 'requires token provisioning, rotation, and route deletion ordering'),
  scoreRow('c-cloudflare-dns-token-cutover', 'cost-performance', 8, 'minimal runtime cost'),
];

export const STORE_SITE_AUTO_ROOT_DECISION_ID = 'yataverse.store-site.auto-root' as const;
export const STORE_SITE_AUTO_ROOT_SCOPE = 'codex:AWAI-4412' as const;

export const storeSiteAutoRootDesignDecision: PositionMapDesignDecision = (() => {
  const draft: PositionMapDesignDecision = {
    decisionId: STORE_SITE_AUTO_ROOT_DECISION_ID,
    question: 'How should store-site automatically serve r119+ Store releases without a Cloudflare DNS token (AWAI-4412 / AWAI-3758)?',
    scope: STORE_SITE_AUTO_ROOT_SCOPE,
    criteriaSetId: POSITION_MAP_CRITERIA_SET_ID,
    criteriaSetVersion: '2026-12-18.2',
    criteria: canonicalDesignCriteria(),
    options: STORE_SITE_AUTO_ROOT_OPTIONS.map((o) => ({ id: o.id, title: o.title, gate: o.gate })),
    scores: STORE_SITE_AUTO_ROOT_SCORES,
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
    observedAt: '2026-12-27T11:00:00.000Z',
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
    decisionId: STORE_SITE_AUTO_ROOT_DECISION_ID,
    scope: STORE_SITE_AUTO_ROOT_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? '',
    gateClass: computed.gateClass,
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
})();
