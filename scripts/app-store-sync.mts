#!/usr/bin/env node
// Deterministic sync CLI for Yataverse app-store-sync Ontology SQL
// (itonami.cloud × store.itonami.app, codex:AWAI-3758 / codex:AWAI-4412 / codex:app-store-sync).
//
// Usage:
//   node scripts/app-store-sync.mts sync --mode validate-only|validate-and-execute [--out DIR] [--write-repo-seed] [--publish-b2] [--endpoint URL]
//   node scripts/app-store-sync.mts check [--snapshot PATH]
//   node scripts/app-store-sync.mts trigger-spec --format systemd|orca
//
// Zero .sh/.mjs, zero R2 (r2Used=false), zero secrets logged (ADR-0093),
// HTTPS-only SSRF-blocked upstream fetches, fail-closed unmeasured semantics.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeCarV1, CAR_CONTENT_TYPE } from '../src/car.mts';
import { rawCid } from '../src/cid.mts';
import {
  APP_STORE_SYNC_SCHEMA,
  APP_STORE_SYNC_SQL_QUERIES,
  APP_STORE_SYNC_UPSTREAM_URLS,
  buildAppStoreSyncOntologySnapshot,
  buildAppStoreSyncSnapshot,
  executeAppStoreSyncSql,
  fetchBoundedHttpsText,
  parseCatalogEnvelope,
  parseCatalogJavaAllowlist,
  parseItonamiSitesHtml,
  parseMarketplaceJson,
  parseOpenBusinessJson,
  parsePointerEnvelope,
  parsePublicBotAppProfilesJson,
  parseStoreSiteHtml,
  parseStoreSiteManifest,
  validateAppStoreSyncSnapshot,
  type AppStoreSyncBuildInputs,
  type AppStoreSyncSnapshot,
  type UpstreamSourceStatus,
} from '../ontology/app-store-sync/app-store-sync.mts';
import {
  buildStoreSiteCorrespondencePayload,
  resolveVerifiedStoreSiteRoot,
  writeVerifiedStoreSiteReceipt,
} from './store-site-auto-update.mts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_TMP_OUT = '/Volumes/Extreme SSD/261201-development/.tmp/app-store-sync';
const REPO_SEED_DIR = path.join(ROOT, 'ontology/app-store-sync');
const REPO_SEED_JSON = path.join(REPO_SEED_DIR, 'latest-snapshot.json');
const REPO_SEED_MTS = path.join(REPO_SEED_DIR, 'latest-snapshot.generated.mts');
const DEFAULT_ENDPOINT = 'https://yataverse.com';

function sha256Hex(data: string | Uint8Array): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function parseArgs(argv: string[]) {
  const pos: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (
        key === 'write-repo-seed'
        || key === 'publish-b2'
        || key === 'auto-build-store-site'
        || key === 'refresh-awai-os'
      ) {
        flags[key] = true;
      } else {
        flags[key] = argv[i + 1] ?? '';
        i += 1;
      }
    } else {
      pos.push(arg);
    }
  }
  return { pos, flags };
}

function recordStatus(
  map: Record<string, UpstreamSourceStatus>,
  name: string,
  res: Awaited<ReturnType<typeof fetchBoundedHttpsText>>,
  parseError: string | null = null,
) {
  if (!res.ok) {
    map[name] = { state: 'unreachable', url: res.url, sha256: null, bytes: null, error: res.error };
  } else if (parseError) {
    map[name] = { state: 'invalid', url: res.url, sha256: res.sha256, bytes: res.bytes, error: parseError };
  } else {
    map[name] = { state: 'reachable', url: res.url, sha256: res.sha256, bytes: res.bytes, error: null };
  }
}

export async function fetchLiveAppStoreSyncInputs(
  nowIso: string = new Date().toISOString(),
  fetchImpl: typeof fetch = fetch,
): Promise<AppStoreSyncBuildInputs & { storeSiteRootHeaderCid?: string | null }> {
  const upstreamStatus: Record<string, UpstreamSourceStatus> = {};
  const [
    sitesRes,
    marketplaceRes,
    openBusinessRes,
    botProfilesRes,
    storeManifestRes,
    storeHtmlRes,
    pointerRes,
    catalogJavaRes,
  ] = await Promise.all([
    fetchBoundedHttpsText(APP_STORE_SYNC_UPSTREAM_URLS.itonamiSites, { fetchImpl }),
    fetchBoundedHttpsText(APP_STORE_SYNC_UPSTREAM_URLS.itonamiMarketplace, { fetchImpl }),
    fetchBoundedHttpsText(APP_STORE_SYNC_UPSTREAM_URLS.itonamiOpenBusiness, { fetchImpl }),
    fetchBoundedHttpsText(APP_STORE_SYNC_UPSTREAM_URLS.itonamiBotProfiles, { fetchImpl }),
    fetchBoundedHttpsText(APP_STORE_SYNC_UPSTREAM_URLS.storeSiteManifest, { fetchImpl }),
    fetchBoundedHttpsText(APP_STORE_SYNC_UPSTREAM_URLS.storeSiteHtml, { fetchImpl }),
    fetchBoundedHttpsText(APP_STORE_SYNC_UPSTREAM_URLS.repoPointerEnvelope, { fetchImpl }),
    fetchBoundedHttpsText(APP_STORE_SYNC_UPSTREAM_URLS.repoCatalogJava, { fetchImpl }),
  ]);

  let sitesEntries = null;
  if (sitesRes.ok) {
    try {
      sitesEntries = parseItonamiSitesHtml(sitesRes.text, nowIso);
      recordStatus(upstreamStatus, 'itonamiSites', sitesRes);
    } catch (e) {
      recordStatus(upstreamStatus, 'itonamiSites', sitesRes, e instanceof Error ? e.message : String(e));
    }
  } else {
    recordStatus(upstreamStatus, 'itonamiSites', sitesRes);
  }

  let marketplaceEntries = null;
  if (marketplaceRes.ok) {
    try {
      marketplaceEntries = parseMarketplaceJson(JSON.parse(marketplaceRes.text), nowIso);
      recordStatus(upstreamStatus, 'itonamiMarketplace', marketplaceRes);
    } catch (e) {
      recordStatus(upstreamStatus, 'itonamiMarketplace', marketplaceRes, e instanceof Error ? e.message : String(e));
    }
  } else {
    recordStatus(upstreamStatus, 'itonamiMarketplace', marketplaceRes);
  }

  let openBusinessEntries = null;
  if (openBusinessRes.ok) {
    try {
      openBusinessEntries = parseOpenBusinessJson(JSON.parse(openBusinessRes.text), nowIso);
      recordStatus(upstreamStatus, 'itonamiOpenBusiness', openBusinessRes);
    } catch (e) {
      recordStatus(upstreamStatus, 'itonamiOpenBusiness', openBusinessRes, e instanceof Error ? e.message : String(e));
    }
  } else {
    recordStatus(upstreamStatus, 'itonamiOpenBusiness', openBusinessRes);
  }

  let botProfileEntries = null;
  if (botProfilesRes.ok) {
    try {
      botProfileEntries = parsePublicBotAppProfilesJson(JSON.parse(botProfilesRes.text), nowIso);
      recordStatus(upstreamStatus, 'itonamiBotProfiles', botProfilesRes);
    } catch (e) {
      recordStatus(upstreamStatus, 'itonamiBotProfiles', botProfilesRes, e instanceof Error ? e.message : String(e));
    }
  } else {
    recordStatus(upstreamStatus, 'itonamiBotProfiles', botProfilesRes);
  }

  let storeSiteManifest = null;
  let storeSiteRootHeaderCid: string | null = null;
  if (storeManifestRes.ok) {
    storeSiteRootHeaderCid =
      storeManifestRes.responseHeaders?.storeSiteRoot
      ?? storeManifestRes.responseHeaders?.ipfsRoots
      ?? null;
    try {
      storeSiteManifest = parseStoreSiteManifest(JSON.parse(storeManifestRes.text));
      recordStatus(upstreamStatus, 'storeSiteManifest', storeManifestRes);
    } catch (e) {
      recordStatus(upstreamStatus, 'storeSiteManifest', storeManifestRes, e instanceof Error ? e.message : String(e));
    }
  } else {
    recordStatus(upstreamStatus, 'storeSiteManifest', storeManifestRes);
  }

  let storeSiteExpiry = null;
  if (storeHtmlRes.ok) {
    try {
      storeSiteExpiry = parseStoreSiteHtml(storeHtmlRes.text);
      recordStatus(upstreamStatus, 'storeSiteHtml', storeHtmlRes, storeSiteExpiry ? null : 'expiry-metadata-not-found');
    } catch (e) {
      recordStatus(upstreamStatus, 'storeSiteHtml', storeHtmlRes, e instanceof Error ? e.message : String(e));
    }
  } else {
    recordStatus(upstreamStatus, 'storeSiteHtml', storeHtmlRes);
  }

  let repoPointerEnvelope = null;
  let repoCatalogEnvelope = null;
  let repoCatalogSha256Verified: boolean | null = null;
  if (pointerRes.ok) {
    try {
      repoPointerEnvelope = parsePointerEnvelope(JSON.parse(pointerRes.text));
      recordStatus(upstreamStatus, 'repoPointerEnvelope', pointerRes);
    } catch (e) {
      recordStatus(upstreamStatus, 'repoPointerEnvelope', pointerRes, e instanceof Error ? e.message : String(e));
    }
  } else {
    recordStatus(upstreamStatus, 'repoPointerEnvelope', pointerRes);
  }

  if (repoPointerEnvelope) {
    const maxBytes = repoPointerEnvelope.catalogMaxBytes > 0
      ? Math.min(repoPointerEnvelope.catalogMaxBytes + 4096, 4 * 1024 * 1024)
      : 4 * 1024 * 1024;
    const catRes = await fetchBoundedHttpsText(repoPointerEnvelope.catalogUrl, { fetchImpl, maxBytes });
    if (catRes.ok) {
      try {
        repoCatalogEnvelope = parseCatalogEnvelope(catRes.text, repoPointerEnvelope.catalogSha256);
        repoCatalogSha256Verified = true;
        recordStatus(upstreamStatus, 'repoCatalogEnvelope', catRes);
      } catch (e) {
        repoCatalogSha256Verified = false;
        recordStatus(upstreamStatus, 'repoCatalogEnvelope', catRes, e instanceof Error ? e.message : String(e));
      }
    } else {
      recordStatus(upstreamStatus, 'repoCatalogEnvelope', catRes);
    }
  } else {
    upstreamStatus.repoCatalogEnvelope = {
      state: 'skipped',
      url: APP_STORE_SYNC_UPSTREAM_URLS.repoPointerEnvelope,
      sha256: null,
      bytes: null,
      error: 'pointer-envelope-unavailable',
    };
  }

  let allowlistEntries = null;
  if (catalogJavaRes.ok) {
    try {
      allowlistEntries = parseCatalogJavaAllowlist(catalogJavaRes.text);
      recordStatus(upstreamStatus, 'repoCatalogJava', catalogJavaRes);
    } catch (e) {
      recordStatus(upstreamStatus, 'repoCatalogJava', catalogJavaRes, e instanceof Error ? e.message : String(e));
    }
  } else {
    recordStatus(upstreamStatus, 'repoCatalogJava', catalogJavaRes);
  }

  return {
    sitesEntries,
    marketplaceEntries,
    openBusinessEntries,
    botProfileEntries,
    storeSiteManifest,
    storeSiteExpiry,
    repoPointerEnvelope,
    repoCatalogEnvelope,
    repoCatalogSha256Verified,
    allowlistEntries,
    storeSiteRootHeaderCid,
    upstreamStatus,
  };
}

function buildSeededModuleSource(
  snapshot: AppStoreSyncSnapshot,
  basisCid: string,
  snapshotSha256: string,
): string {
  const entityCount =
    snapshot.cloudSiteApps.length
    + snapshot.storeCatalogApps.length
    + snapshot.correspondences.length;
  return [
    '// Generated by scripts/app-store-sync.mts — do not hand-edit.',
    `import type { AppStoreSyncSnapshot } from './app-store-sync.mts';`,
    '',
    `export const SEEDED_APP_STORE_SYNC_BASIS_CID = ${JSON.stringify(basisCid)} as const;`,
    `export const SEEDED_APP_STORE_SYNC_SHA256 = ${JSON.stringify(snapshotSha256)} as const;`,
    `export const SEEDED_APP_STORE_SYNC_OBSERVED_AT = ${JSON.stringify(snapshot.generatedAt)} as const;`,
    `export const SEEDED_APP_STORE_SYNC_ENTITY_COUNT = ${entityCount} as const;`,
    `export const SEEDED_APP_STORE_SYNC_SNAPSHOT: AppStoreSyncSnapshot = ${JSON.stringify(snapshot)};`,
    '',
  ].join('\n');
}

function runConformanceQueries(snapshot: AppStoreSyncSnapshot) {
  const driftRes = executeAppStoreSyncSql(snapshot, APP_STORE_SYNC_SQL_QUERIES.driftSummary, {}, 10);
  const relRes = executeAppStoreSyncSql(snapshot, APP_STORE_SYNC_SQL_QUERIES.relationCounts, {}, 20);
  const matchRes = executeAppStoreSyncSql(snapshot, APP_STORE_SYNC_SQL_QUERIES.exactAndClassificationMatches, {}, 50);
  const staleRes = executeAppStoreSyncSql(snapshot, APP_STORE_SYNC_SQL_QUERIES.staleAndMissingLiveApps, {}, 100);
  const allowRes = executeAppStoreSyncSql(snapshot, APP_STORE_SYNC_SQL_QUERIES.allowlistOnlyApps, {}, 100);
  const handRes = executeAppStoreSyncSql(snapshot, APP_STORE_SYNC_SQL_QUERIES.handoverPairs, {}, 50);
  return {
    driftRow: driftRes.rows[0] ?? null,
    relationCountsRows: relRes.rows,
    matchCount: matchRes.rowCount,
    staleCount: staleRes.rowCount,
    allowlistCount: allowRes.rowCount,
    handoverCount: handRes.rowCount,
  };
}

async function publishToB2(
  endpoint: string,
  snapshot: AppStoreSyncSnapshot,
  snapshotJsonBytes: Uint8Array,
  carBytes: Uint8Array,
  basisCid: string,
  snapshotSha256: string,
) {
  const token = process.env.YATAVERSE_WRITE_TOKEN;
  if (!token) {
    throw new Error('YATAVERSE_WRITE_TOKEN is required for --publish-b2 (ADR-0093: never commit secrets)');
  }
  const base = new URL(endpoint);
  if (base.protocol !== 'https:') throw new Error('endpoint must be https');
  const snapshotCid = rawCid(snapshotJsonBytes);
  const headersAuth = { authorization: `Bearer ${token}` };

  const blockPut = await fetch(new URL(`/ipfs/${snapshotCid}`, base), {
    method: 'PUT',
    headers: { ...headersAuth, 'content-type': 'application/vnd.ipld.raw' },
    body: snapshotJsonBytes,
    signal: AbortSignal.timeout(30_000),
  });
  if (!blockPut.ok && blockPut.status !== 200 && blockPut.status !== 201) {
    throw new Error(`snapshot-block-put-failed-http-${blockPut.status}`);
  }

  const carPost = await fetch(new URL('/ipfs/', base), {
    method: 'POST',
    headers: { ...headersAuth, 'content-type': CAR_CONTENT_TYPE },
    body: carBytes,
    signal: AbortSignal.timeout(30_000),
  });
  if (!carPost.ok && carPost.status !== 200 && carPost.status !== 201) {
    throw new Error(`snapshot-car-post-failed-http-${carPost.status}`);
  }

  const pointerBody = {
    schemaVersion: 'awai.app-store-sync-latest/v1',
    snapshotCid,
    basisCid,
    snapshotSha256,
    syncStatus: snapshot.syncStatus,
    publishedAt: snapshot.generatedAt,
    storageBackend: 'backblaze-b2',
    r2Used: false,
  };
  const ptrPut = await fetch(new URL('/api/v1/app-store-sync/latest', base), {
    method: 'PUT',
    headers: { ...headersAuth, 'content-type': 'application/json' },
    body: JSON.stringify(pointerBody),
    signal: AbortSignal.timeout(30_000),
  });
  if (!ptrPut.ok) {
    throw new Error(`latest-pointer-put-failed-http-${ptrPut.status}`);
  }
  return { snapshotCid, basisCid, pointerResponse: await ptrPut.json() };
}

function emitTriggerSpec(format: string): string {
  if (format === 'orca') {
    return JSON.stringify(
      {
        schema: 'awai.app-store-sync.trigger/v1',
        name: 'app-store-sync-refresh',
        schedule: '*/15 * * * *',
        command: 'node scripts/app-store-sync.mts sync --mode validate-and-execute --publish-b2 --auto-build-store-site --refresh-awai-os --awai-os-dir /home/gad/workspaces/awai-os --store-site-receipt /home/gad/.local/state/awai-store-site/last-receipt.json',
        workingDirectory: 'network-awai/app-itonami-yataverse',
        secretEnvVars: ['YATAVERSE_WRITE_TOKEN'],
        upstreams: Object.values(APP_STORE_SYNC_UPSTREAM_URLS),
        targetEndpoint: 'https://yataverse.com/api/v1/app-store-sync',
        r2Used: false,
        zeroShellScripts: true,
      },
      null,
      2,
    );
  }
  if (format === 'systemd') {
    return [
      '# ~/.config/systemd/user/awai-app-store-sync.service',
      '[Unit]',
      'Description=Refresh Yataverse app-store-sync Ontology SQL snapshot (itonami.cloud x store.itonami.app)',
      'After=network-online.target',
      'Wants=network-online.target',
      '',
      '[Service]',
      'Type=oneshot',
      'WorkingDirectory=/home/gad/.local/share/app-store-sync/app-itonami-yataverse',
      'EnvironmentFile=/home/gad/.config/yataverse-app-store-sync.env',
      'ExecStart=/opt/itonami-node-v22.23.3/bin/node --no-warnings scripts/app-store-sync.mts sync --mode validate-and-execute --publish-b2 --auto-build-store-site --refresh-awai-os --awai-os-dir /home/gad/workspaces/awai-os --store-site-receipt /home/gad/.local/state/awai-store-site/last-receipt.json --out /home/gad/.local/state/app-store-sync --endpoint https://yataverse.com',
      'TimeoutStartSec=5min',
      'Nice=10',
      'NoNewPrivileges=true',
      'StandardOutput=append:/home/gad/.local/state/itonami-vm/logs/awai-app-store-sync.log',
      'StandardError=append:/home/gad/.local/state/itonami-vm/logs/awai-app-store-sync.log',
      '',
      '# ~/.config/systemd/user/awai-app-store-sync.timer',
      '[Unit]',
      'Description=Run Yataverse app-store-sync every 15 minutes',
      '',
      '[Timer]',
      'Unit=awai-app-store-sync.service',
      'OnBootSec=2min',
      'OnUnitActiveSec=15min',
      'RandomizedDelaySec=60',
      'Persistent=true',
      '',
      '[Install]',
      'WantedBy=timers.target',
    ].join('\n');
  }
  throw new Error(`unsupported trigger-spec format: ${format} (expected systemd or orca)`);
}

async function cmdSync(flags: Record<string, string | boolean>) {
  const mode = String(flags.mode || 'validate-only');
  if (mode !== 'validate-only' && mode !== 'validate-and-execute') {
    throw new Error(`invalid --mode: ${mode}`);
  }
  const nowIso = new Date().toISOString();
  const endpoint = typeof flags.endpoint === 'string' && flags.endpoint ? flags.endpoint : DEFAULT_ENDPOINT;
  const outDir = typeof flags.out === 'string' && flags.out ? flags.out : DEFAULT_TMP_OUT;
  const inputs = await fetchLiveAppStoreSyncInputs(nowIso);
  let snapshot = buildAppStoreSyncSnapshot(inputs, nowIso);
  const initialValidationErrors = validateAppStoreSyncSnapshot(snapshot);
  if (initialValidationErrors.length > 0) {
    throw new Error(`snapshot validation failed: ${initialValidationErrors.join('; ')}`);
  }

  let correspondenceSnapshotPath: string | null = null;
  if (mode === 'validate-and-execute') {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'app-store-sync-snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`);
    correspondenceSnapshotPath = path.join(outDir, 'store-site-correspondence.json');
    fs.writeFileSync(
      correspondenceSnapshotPath,
      `${JSON.stringify(buildStoreSiteCorrespondencePayload(snapshot), null, 2)}\n`,
    );
  }

  const allowAutoBuildUpload =
    mode === 'validate-and-execute'
    && (Boolean(flags['auto-build-store-site']) || process.env.AWAI_AUTO_BUILD_STORE_SITE === '1');
  const explicitRootCid =
    typeof flags['store-site-root-cid'] === 'string' && flags['store-site-root-cid']
      ? flags['store-site-root-cid'].trim()
      : null;
  const receiptPath =
    typeof flags['store-site-receipt'] === 'string' && flags['store-site-receipt']
      ? flags['store-site-receipt'].trim()
      : null;
  const awaiOsDir =
    typeof flags['awai-os-dir'] === 'string' && flags['awai-os-dir']
      ? flags['awai-os-dir'].trim()
      : null;

  const storeSiteRootResolution = await resolveVerifiedStoreSiteRoot({
    endpoint,
    explicitRootCid,
    liveHeaderRootCid: inputs.storeSiteRootHeaderCid ?? null,
    liveManifest: inputs.storeSiteManifest ?? null,
    repoPointer: inputs.repoPointerEnvelope ?? null,
    repoCatalogRevision: inputs.repoCatalogEnvelope?.revision ?? null,
    receiptPath,
    allowAutoBuildUpload,
    awaiOsDir,
    refreshGit: Boolean(flags['refresh-awai-os']),
    writeToken: process.env.YATAVERSE_WRITE_TOKEN ?? null,
    correspondenceSnapshotPath,
    workDir: path.join(outDir, 'store-site-build'),
    nowIso,
  });

  if (storeSiteRootResolution.siteRoot) {
    snapshot = { ...snapshot, storeSiteRoot: storeSiteRootResolution.siteRoot };
  }

  const validationErrors = validateAppStoreSyncSnapshot(snapshot);
  if (validationErrors.length > 0) {
    throw new Error(`snapshot validation failed: ${validationErrors.join('; ')}`);
  }

  const ontSnap = buildAppStoreSyncOntologySnapshot(snapshot);
  const carBytes = encodeCarV1([ontSnap.basisCid], ontSnap.blockList);
  const jsonText = `${JSON.stringify(snapshot, null, 2)}\n`;
  const jsonBytes = new TextEncoder().encode(jsonText);
  const snapshotSha256 = sha256Hex(jsonBytes);
  const rawSnapshotCid = rawCid(jsonBytes);
  const conformance = runConformanceQueries(snapshot);

  const output: Record<string, unknown> = {
    ok: true,
    mode,
    schema: APP_STORE_SYNC_SCHEMA,
    syncStatus: snapshot.syncStatus,
    unmeasuredReason: snapshot.unmeasuredReason,
    basisCid: ontSnap.basisCid,
    rawSnapshotCid,
    snapshotSha256,
    snapshotJsonBytes: jsonBytes.byteLength,
    carBytes: carBytes.byteLength,
    storePointer: snapshot.storePointer,
    storeSiteRoot: snapshot.storeSiteRoot ?? null,
    storeSiteRootResolution: {
      action: storeSiteRootResolution.action,
      reason: storeSiteRootResolution.reason,
      attempts: storeSiteRootResolution.attempts,
    },
    summary: snapshot.summary,
    conformance,
    r2Used: false,
  };

  if (mode === 'validate-and-execute') {
    fs.mkdirSync(outDir, { recursive: true });
    const jsonPath = path.join(outDir, 'app-store-sync-snapshot.json');
    const carPath = path.join(outDir, 'app-store-sync-snapshot.car');
    fs.writeFileSync(jsonPath, jsonBytes);
    fs.writeFileSync(carPath, carBytes);
    output.wrote = { jsonPath, carPath };

    if (receiptPath && storeSiteRootResolution.siteRoot) {
      writeVerifiedStoreSiteReceipt({
        receiptPath,
        siteRoot: storeSiteRootResolution.siteRoot,
        action: storeSiteRootResolution.action,
        reason: storeSiteRootResolution.reason,
        syncStatus: snapshot.syncStatus,
        storePointer: snapshot.storePointer,
        nowIso,
      });
      output.storeSiteReceiptUpdated = receiptPath;
    }

    if (flags['write-repo-seed']) {
      fs.mkdirSync(REPO_SEED_DIR, { recursive: true });
      fs.writeFileSync(REPO_SEED_JSON, jsonBytes);
      fs.writeFileSync(REPO_SEED_MTS, buildSeededModuleSource(snapshot, ontSnap.basisCid, snapshotSha256));
      output.repoSeed = {
        json: path.relative(ROOT, REPO_SEED_JSON),
        mts: path.relative(ROOT, REPO_SEED_MTS),
        mtsBytes: fs.statSync(REPO_SEED_MTS).size,
      };
    }

    if (flags['publish-b2']) {
      output.published = await publishToB2(endpoint, snapshot, jsonBytes, carBytes, ontSnap.basisCid, snapshotSha256);
    }
  }

  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

function cmdCheck(flags: Record<string, string | boolean>) {
  const snapshotPath = typeof flags.snapshot === 'string' && flags.snapshot ? flags.snapshot : REPO_SEED_JSON;
  if (!fs.existsSync(snapshotPath)) {
    throw new Error(`snapshot not found: ${snapshotPath}`);
  }
  const raw = fs.readFileSync(snapshotPath, 'utf8');
  const snapshot = JSON.parse(raw) as AppStoreSyncSnapshot;
  const errs = validateAppStoreSyncSnapshot(snapshot);
  if (errs.length > 0) {
    throw new Error(`snapshot invalid: ${errs.join('; ')}`);
  }
  const ontSnap = buildAppStoreSyncOntologySnapshot(snapshot);
  const conformance = runConformanceQueries(snapshot);
  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        snapshotPath: path.relative(ROOT, snapshotPath),
        schema: snapshot.schema,
        syncStatus: snapshot.syncStatus,
        basisCid: ontSnap.basisCid,
        snapshotSha256: sha256Hex(raw),
        entityCount:
          snapshot.cloudSiteApps.length
          + snapshot.storeCatalogApps.length
          + snapshot.correspondences.length,
        conformance,
      },
      null,
      2,
    )}\n`,
  );
}

async function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  const cmd = pos[0] ?? 'check';
  if (cmd === 'sync') {
    await cmdSync(flags);
  } else if (cmd === 'check') {
    cmdCheck(flags);
  } else if (cmd === 'trigger-spec') {
    process.stdout.write(`${emitTriggerSpec(String(flags.format || 'systemd'))}\n`);
  } else {
    throw new Error(`unknown command: ${cmd} (expected sync, check, or trigger-spec)`);
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    process.stderr.write(`app-store-sync error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
