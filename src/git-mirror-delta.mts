/**
 * AWAI-4820 (Slice 2B): Delta-driven GitHub polling planner for continuous
 * Yataverse B2 Git bundle/CARv2 sync (bounded batch size, rate-limit floor,
 * maxChainDepth=10 enforcement, canary allowlist filter).
 *
 * Read-only against GitHub metadata only (never mutates GitHub repos or remotes).
 *
 * Erasable TypeScript only (Node 22/24/26 native strip-types).
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import {
  DEFAULT_ALLOWED_ORGS,
  DEFAULT_MAX_CHAIN_DEPTH,
  GitMirrorError,
  LocalGitMirrorStore,
  assertMirrorScope,
  resolveAllowedOrgs,
  sha256Json,
  validateMirrorScope,
  type GitHubRepoMeta,
} from './git-mirror.mts';
import type { B2SnapshotIndex } from './git-mirror-b2.mts';

export const GIT_MIRROR_DELTA_PLAN_SCHEMA = 'yataverse.git-mirror.delta-plan/v1' as const;
export const DEFAULT_DELTA_MAX_REPOS = 25;
export const DEFAULT_RATE_LIMIT_FLOOR = 500;

export interface DeltaGitHubRepoMeta extends GitHubRepoMeta {
  readonly default_branch?: string | null;
  readonly refsDigest?: string | null;
}

export interface DeltaIndexedRepoState {
  readonly repoFullName: string;
  readonly pushedAt: string | null;
  readonly refsDigest: string;
  readonly defaultBranch: string;
  readonly chainDepth: number;
  readonly latestManifestCid: string;
}

export interface RateLimitStatus {
  readonly limit: number;
  readonly remaining: number;
  readonly resetEpochSeconds: number | null;
}

export type DeltaDecisionAction =
  | 'sync-full'
  | 'sync-incremental'
  | 'skip-unchanged'
  | 'skip-excluded'
  | 'skip-not-in-allowlist'
  | 'deferred-batch-limit'
  | 'deferred-rate-limit';

export type DeltaDecisionReason =
  | 'initial-snapshot'
  | 'pushed-at-advanced'
  | 'refs-digest-changed'
  | 'default-branch-changed'
  | 'max-chain-depth-reached'
  | 'unchanged-pushed-at-and-refs'
  | 'repo-disabled'
  | 'scope-excluded'
  | 'not-in-allowlist'
  | 'batch-limit-reached'
  | 'rate-limit-floor-reached';

export interface DeltaRepoDecision {
  readonly repoFullName: string;
  readonly action: DeltaDecisionAction;
  readonly reason: DeltaDecisionReason;
  readonly expectedBundleKind: 'full' | 'incremental' | null;
  readonly pushedAt: string | null;
  readonly indexedPushedAt: string | null;
  readonly defaultBranch: string | null;
  readonly chainDepth: number;
  readonly approxSizeKiB: number;
}

export interface DeltaSyncPlan {
  readonly schema: typeof GIT_MIRROR_DELTA_PLAN_SCHEMA;
  readonly ok: true;
  readonly mode: 'read-only-delta-plan';
  readonly sourceOfTruth: 'github';
  readonly observedAt: string;
  readonly orgs: readonly string[];
  readonly allowlistActive: boolean;
  readonly maxRepos: number;
  readonly maxChainDepth: number;
  readonly rateLimitFloor: number;
  readonly rateLimit: RateLimitStatus | null;
  readonly stoppedByRateLimit: boolean;
  readonly summary: {
    readonly totalObserved: number;
    readonly selectedForSync: number;
    readonly selectedFull: number;
    readonly selectedIncremental: number;
    readonly unchangedSkipped: number;
    readonly excludedSkipped: number;
    readonly allowlistSkipped: number;
    readonly deferredBatchLimit: number;
    readonly deferredRateLimit: number;
    readonly selectedApproxSizeKiB: number;
  };
  readonly selected: readonly DeltaRepoDecision[];
  readonly decisions: readonly DeltaRepoDecision[];
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly piiExcluded: true;
  readonly inputsDigest: string;
  readonly receiptDigest: string;
}

function fail(code: string, detail?: string): never {
  throw new GitMirrorError(code, detail);
}

export function loadAllowlistFile(filePath: string, optInOrgs: readonly string[] = []): string[] {
  const raw = fs.readFileSync(filePath, 'utf8');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const scope = assertMirrorScope({ repoFullName: trimmed, optInOrgs });
    const key = scope.repoFullName.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(scope.repoFullName);
    }
  }
  return out;
}

export function indexFromLocalStore(storeDir: string): Record<string, DeltaIndexedRepoState> {
  const store = new LocalGitMirrorStore(storeDir);
  const idx = store.readIndex();
  const out: Record<string, DeltaIndexedRepoState> = {};
  for (const [key, entry] of Object.entries(idx.repos)) {
    const manifest = store.getManifest(entry.latestManifestCid).manifest;
    out[key.toLowerCase()] = {
      repoFullName: entry.repoFullName,
      pushedAt: manifest.recordedAt,
      refsDigest: manifest.refsDigest,
      defaultBranch: manifest.defaultBranch,
      chainDepth: entry.chainDepth,
      latestManifestCid: entry.latestManifestCid,
    };
  }
  return out;
}

export function indexFromB2SnapshotIndex(index: B2SnapshotIndex | null): Record<string, DeltaIndexedRepoState> {
  const out: Record<string, DeltaIndexedRepoState> = {};
  if (!index) return out;
  for (const [key, entry] of Object.entries(index.repos)) {
    out[key.toLowerCase()] = {
      repoFullName: entry.repoFullName,
      pushedAt: entry.pushedAt ?? entry.recordedAt,
      refsDigest: entry.refsDigest,
      defaultBranch: entry.defaultBranch,
      chainDepth: entry.chainDepth,
      latestManifestCid: entry.latestManifestCid,
    };
  }
  return out;
}

function defaultGhOrgReposFetcher(org: string): DeltaGitHubRepoMeta[] {
  const raw = execFileSync('gh', ['api', '--paginate', '--slurp', `orgs/${org}/repos?type=all&per_page=100`], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) fail('delta-invalid-github-response', `unexpected response for org ${org}`);
  const flat = parsed.length > 0 && Array.isArray(parsed[0]) ? parsed.flat() : parsed;
  return flat.map((item) => {
    const r = item as Record<string, unknown>;
    return {
      full_name: String(r.full_name ?? ''),
      archived: r.archived === true,
      disabled: r.disabled === true,
      private: r.private === true,
      fork: r.fork === true,
      size: typeof r.size === 'number' && Number.isFinite(r.size) ? Math.max(0, Math.floor(r.size)) : 0,
      pushed_at: typeof r.pushed_at === 'string' ? r.pushed_at : null,
      default_branch: typeof r.default_branch === 'string' ? r.default_branch : null,
    };
  });
}

function defaultGhRateLimitFetcher(): RateLimitStatus {
  const raw = execFileSync('gh', ['api', 'rate_limit'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const parsed = JSON.parse(raw) as { resources?: { core?: { limit?: number; remaining?: number; reset?: number } } };
  const core = parsed.resources?.core;
  return {
    limit: typeof core?.limit === 'number' ? core.limit : 5000,
    remaining: typeof core?.remaining === 'number' ? core.remaining : 0,
    resetEpochSeconds: typeof core?.reset === 'number' ? core.reset : null,
  };
}

function compareCandidates(
  a: DeltaGitHubRepoMeta,
  b: DeltaGitHubRepoMeta,
  indexed: Record<string, DeltaIndexedRepoState>,
): number {
  const aIdx = Boolean(indexed[a.full_name.toLowerCase()]);
  const bIdx = Boolean(indexed[b.full_name.toLowerCase()]);
  if (aIdx !== bIdx) return aIdx ? 1 : -1;
  const ap = a.pushed_at ?? '';
  const bp = b.pushed_at ?? '';
  if (ap !== bp) return ap > bp ? -1 : 1;
  const an = a.full_name.toLowerCase();
  const bn = b.full_name.toLowerCase();
  return an < bn ? -1 : an > bn ? 1 : 0;
}

export interface PlanDeltaSyncOptions {
  readonly orgs?: readonly string[];
  readonly optInOrgs?: readonly string[];
  readonly repos?: readonly DeltaGitHubRepoMeta[];
  readonly repoFetcher?: (org: string) => readonly DeltaGitHubRepoMeta[];
  readonly rateLimitFetcher?: () => RateLimitStatus;
  readonly rateLimit?: RateLimitStatus | null;
  readonly indexedRepos?: Record<string, DeltaIndexedRepoState>;
  readonly allowlistRepos?: readonly string[];
  readonly maxRepos?: number;
  readonly maxChainDepth?: number;
  readonly rateLimitFloor?: number;
  readonly estimatedCallsPerRepo?: number;
  readonly observedAt?: string;
}

export function planDeltaSync(opts: PlanDeltaSyncOptions = {}): DeltaSyncPlan {
  const optInOrgs = opts.optInOrgs ?? [];
  const orgCheck = resolveAllowedOrgs(optInOrgs);
  if (!orgCheck.ok) fail(orgCheck.code, orgCheck.reason);

  const orgs = (opts.orgs && opts.orgs.length > 0 ? opts.orgs : DEFAULT_ALLOWED_ORGS).map((o) =>
    o.trim().toLowerCase(),
  );
  for (const org of orgs) {
    if (!orgCheck.allowedOrgs.includes(org)) {
      fail('scope-org-not-allowed', `Org '${org}' is outside allowed delta-plan scope`);
    }
  }

  const maxRepos = opts.maxRepos ?? DEFAULT_DELTA_MAX_REPOS;
  const maxChainDepth = opts.maxChainDepth ?? DEFAULT_MAX_CHAIN_DEPTH;
  const rateLimitFloor = opts.rateLimitFloor ?? DEFAULT_RATE_LIMIT_FLOOR;
  const estimatedCallsPerRepo = opts.estimatedCallsPerRepo ?? 1;
  if (!Number.isSafeInteger(maxRepos) || maxRepos < 0) {
    fail('delta-invalid-max-repos', `maxRepos must be >= 0, got ${String(maxRepos)}`);
  }
  if (!Number.isSafeInteger(maxChainDepth) || maxChainDepth < 1) {
    fail('invalid-max-chain-depth', `maxChainDepth must be >= 1, got ${String(maxChainDepth)}`);
  }
  if (!Number.isSafeInteger(rateLimitFloor) || rateLimitFloor < 0) {
    fail('delta-invalid-rate-limit-floor', `rateLimitFloor must be >= 0, got ${String(rateLimitFloor)}`);
  }
  if (!Number.isSafeInteger(estimatedCallsPerRepo) || estimatedCallsPerRepo < 1) {
    fail('delta-invalid-cost', `estimatedCallsPerRepo must be >= 1, got ${String(estimatedCallsPerRepo)}`);
  }

  let allowlistSet: Set<string> | null = null;
  if (opts.allowlistRepos && opts.allowlistRepos.length > 0) {
    allowlistSet = new Set<string>();
    for (const r of opts.allowlistRepos) {
      const checked = assertMirrorScope({ repoFullName: r, optInOrgs });
      allowlistSet.add(checked.repoFullName.toLowerCase());
    }
  }

  const indexed: Record<string, DeltaIndexedRepoState> = {};
  for (const [k, v] of Object.entries(opts.indexedRepos ?? {})) {
    indexed[k.toLowerCase()] = v;
  }

  const allRepos: DeltaGitHubRepoMeta[] = [];
  if (opts.repos) {
    allRepos.push(...opts.repos);
  } else {
    const fetcher = opts.repoFetcher ?? defaultGhOrgReposFetcher;
    for (const org of orgs) allRepos.push(...fetcher(org));
  }

  const rateLimit = opts.rateLimit !== undefined
    ? opts.rateLimit
    : opts.rateLimitFetcher
      ? opts.rateLimitFetcher()
      : opts.repos
        ? null
        : defaultGhRateLimitFetcher();

  const sorted = [...allRepos].sort((a, b) => compareCandidates(a, b, indexed));

  const decisions: DeltaRepoDecision[] = [];
  const selected: DeltaRepoDecision[] = [];
  let remainingBudget = rateLimit ? rateLimit.remaining : Number.POSITIVE_INFINITY;
  let stoppedByRateLimit = false;
  let unchangedSkipped = 0;
  let excludedSkipped = 0;
  let allowlistSkipped = 0;
  let deferredBatchLimit = 0;
  let deferredRateLimit = 0;
  let selectedFull = 0;
  let selectedIncremental = 0;
  let selectedApproxSizeKiB = 0;

  for (const repo of sorted) {
    const fullLower = repo.full_name.toLowerCase();
    const sizeKiB = typeof repo.size === 'number' && Number.isFinite(repo.size) ? Math.max(0, Math.floor(repo.size)) : 0;
    const prev = indexed[fullLower] ?? null;

    const scope = validateMirrorScope({ repoFullName: repo.full_name, optInOrgs });
    if (!scope.ok) {
      excludedSkipped += 1;
      decisions.push({
        repoFullName: repo.full_name,
        action: 'skip-excluded',
        reason: 'scope-excluded',
        expectedBundleKind: null,
        pushedAt: repo.pushed_at ?? null,
        indexedPushedAt: prev?.pushedAt ?? null,
        defaultBranch: repo.default_branch ?? null,
        chainDepth: prev?.chainDepth ?? 0,
        approxSizeKiB: sizeKiB,
      });
      continue;
    }

    if (repo.disabled === true) {
      excludedSkipped += 1;
      decisions.push({
        repoFullName: scope.repoFullName,
        action: 'skip-excluded',
        reason: 'repo-disabled',
        expectedBundleKind: null,
        pushedAt: repo.pushed_at ?? null,
        indexedPushedAt: prev?.pushedAt ?? null,
        defaultBranch: repo.default_branch ?? null,
        chainDepth: prev?.chainDepth ?? 0,
        approxSizeKiB: sizeKiB,
      });
      continue;
    }

    if (allowlistSet && !allowlistSet.has(fullLower)) {
      allowlistSkipped += 1;
      decisions.push({
        repoFullName: scope.repoFullName,
        action: 'skip-not-in-allowlist',
        reason: 'not-in-allowlist',
        expectedBundleKind: null,
        pushedAt: repo.pushed_at ?? null,
        indexedPushedAt: prev?.pushedAt ?? null,
        defaultBranch: repo.default_branch ?? null,
        chainDepth: prev?.chainDepth ?? 0,
        approxSizeKiB: sizeKiB,
      });
      continue;
    }

    if (prev) {
      const pushedNotAdvanced =
        prev.pushedAt !== null &&
        typeof repo.pushed_at === 'string' &&
        Date.parse(repo.pushed_at) <= Date.parse(prev.pushedAt);
      const refsMatch =
        repo.refsDigest !== undefined && repo.refsDigest !== null
          ? repo.refsDigest === prev.refsDigest
          : (repo.default_branch === undefined || repo.default_branch === null || repo.default_branch === prev.defaultBranch);

      if (pushedNotAdvanced && refsMatch) {
        unchangedSkipped += 1;
        decisions.push({
          repoFullName: scope.repoFullName,
          action: 'skip-unchanged',
          reason: 'unchanged-pushed-at-and-refs',
          expectedBundleKind: null,
          pushedAt: repo.pushed_at ?? null,
          indexedPushedAt: prev.pushedAt,
          defaultBranch: repo.default_branch ?? prev.defaultBranch,
          chainDepth: prev.chainDepth,
          approxSizeKiB: sizeKiB,
        });
        continue;
      }
    }

    // Repo needs sync: determine expected bundle kind and enforce maxChainDepth.
    let expectedBundleKind: 'full' | 'incremental';
    let reason: DeltaDecisionReason;
    if (!prev) {
      expectedBundleKind = 'full';
      reason = 'initial-snapshot';
    } else if (prev.chainDepth >= maxChainDepth) {
      expectedBundleKind = 'full';
      reason = 'max-chain-depth-reached';
    } else if (repo.default_branch && repo.default_branch !== prev.defaultBranch) {
      expectedBundleKind = 'full';
      reason = 'default-branch-changed';
    } else if (repo.refsDigest && repo.refsDigest !== prev.refsDigest) {
      expectedBundleKind = 'incremental';
      reason = 'refs-digest-changed';
    } else {
      expectedBundleKind = 'incremental';
      reason = 'pushed-at-advanced';
    }

    if (selected.length >= maxRepos) {
      deferredBatchLimit += 1;
      decisions.push({
        repoFullName: scope.repoFullName,
        action: 'deferred-batch-limit',
        reason: 'batch-limit-reached',
        expectedBundleKind,
        pushedAt: repo.pushed_at ?? null,
        indexedPushedAt: prev?.pushedAt ?? null,
        defaultBranch: repo.default_branch ?? prev?.defaultBranch ?? null,
        chainDepth: prev?.chainDepth ?? 0,
        approxSizeKiB: sizeKiB,
      });
      continue;
    }

    if (rateLimit !== null && remainingBudget - estimatedCallsPerRepo < rateLimitFloor) {
      stoppedByRateLimit = true;
      deferredRateLimit += 1;
      decisions.push({
        repoFullName: scope.repoFullName,
        action: 'deferred-rate-limit',
        reason: 'rate-limit-floor-reached',
        expectedBundleKind,
        pushedAt: repo.pushed_at ?? null,
        indexedPushedAt: prev?.pushedAt ?? null,
        defaultBranch: repo.default_branch ?? prev?.defaultBranch ?? null,
        chainDepth: prev?.chainDepth ?? 0,
        approxSizeKiB: sizeKiB,
      });
      continue;
    }

    if (rateLimit !== null) remainingBudget -= estimatedCallsPerRepo;
    const decision: DeltaRepoDecision = {
      repoFullName: scope.repoFullName,
      action: expectedBundleKind === 'full' ? 'sync-full' : 'sync-incremental',
      reason,
      expectedBundleKind,
      pushedAt: repo.pushed_at ?? null,
      indexedPushedAt: prev?.pushedAt ?? null,
      defaultBranch: repo.default_branch ?? prev?.defaultBranch ?? null,
      chainDepth: prev?.chainDepth ?? 0,
      approxSizeKiB: sizeKiB,
    };
    decisions.push(decision);
    selected.push(decision);
    if (expectedBundleKind === 'full') selectedFull += 1;
    else selectedIncremental += 1;
    selectedApproxSizeKiB += sizeKiB;
  }

  const observedAt = opts.observedAt ?? new Date().toISOString();
  const summary = {
    totalObserved: sorted.length,
    selectedForSync: selected.length,
    selectedFull,
    selectedIncremental,
    unchangedSkipped,
    excludedSkipped,
    allowlistSkipped,
    deferredBatchLimit,
    deferredRateLimit,
    selectedApproxSizeKiB,
  };
  const inputsDigest = sha256Json({
    schema: GIT_MIRROR_DELTA_PLAN_SCHEMA,
    orgs,
    allowlist: allowlistSet ? [...allowlistSet].sort() : null,
    maxRepos,
    maxChainDepth,
    rateLimitFloor,
    estimatedCallsPerRepo,
  });
  const receiptDigest = sha256Json({
    schema: GIT_MIRROR_DELTA_PLAN_SCHEMA,
    observedAt,
    summary,
    stoppedByRateLimit,
    rateLimit,
    inputsDigest,
  });

  return {
    schema: GIT_MIRROR_DELTA_PLAN_SCHEMA,
    ok: true,
    mode: 'read-only-delta-plan',
    sourceOfTruth: 'github',
    observedAt,
    orgs,
    allowlistActive: allowlistSet !== null,
    maxRepos,
    maxChainDepth,
    rateLimitFloor,
    rateLimit,
    stoppedByRateLimit,
    summary,
    selected,
    decisions,
    b2BackedOnly: true,
    r2Used: false,
    piiExcluded: true,
    inputsDigest,
    receiptDigest,
  };
}
