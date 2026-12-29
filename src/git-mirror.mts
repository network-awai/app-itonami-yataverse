/**
 * AWAI-4741: GitHub -> Yataverse Backblaze B2 immutable Git bundle/CARv2 mirror
 * with optional Bonsai/Nekko metadata projection contract (Slice 1: offline/local
 * + read-only GitHub inventory).
 *
 * GitHub stays the single source of truth. This module never mutates GitHub
 * repositories, remotes, or live Backblaze B2 buckets in Slice 1.
 *
 * Erasable TypeScript only (no enum, namespace, or parameter properties) so
 * Node 22/24/26 strip-types executes directly.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { CODEC_DAG_CBOR, cidFor, parseCid, rawCid, verifyBlock } from './cid.mts';
import { decodeDagCbor, encodeDagCbor } from './dag-cbor.mts';
import { parseCar } from './car.mts';
import { CarV2Reader, packCarV2 } from './snapshot-v2/carv2.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from './ontology.mts';
import { executeSql } from './ontology-sql.mts';
import { WORKER_SNAPSHOT_LIMITS } from './osdk/snapshot-limits.mts';

export const GIT_MIRROR_MANIFEST_SCHEMA = 'yataverse.git-mirror.manifest/v1' as const;
export const GIT_MIRROR_BUNDLE_INDEX_SCHEMA = 'yataverse.git-mirror.bundle-index/v1' as const;
export const GIT_MIRROR_NEKKO_PROTOCOL = 'kotoba-b2-metadata-contract/v1' as const;
export const GIT_MIRROR_ONTOLOGY_CONNECTOR = 'git.mirror' as const;
export const GIT_MIRROR_STORE_INDEX_SCHEMA = 'yataverse.git-mirror.store-index/v1' as const;
export const GIT_MIRROR_INVENTORY_SCHEMA = 'yataverse.git-mirror.inventory/v1' as const;

export const DEFAULT_ALLOWED_ORGS = Object.freeze(['network-awai', 'cloud-itonami'] as const);
export const OPT_IN_OWNED_ORGS = Object.freeze(['kotoba-lang', 'com-junkawasaki'] as const);
export const DENIED_REPOS = Object.freeze(['kotoba-lang/hikari-baito-ludo'] as const);

export const DEFAULT_MAX_CHAIN_DEPTH = 10;
export const DEFAULT_BUNDLE_CHUNK_BYTES = 1024 * 1024;
const MAX_MANIFEST_CHAIN_WALK = 64;
const MAX_CAR_BLOCKS = 100_000;

const REPO_FULL_NAME_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const ORG_NAME_RE = /^[A-Za-z0-9._-]+$/;
const GIT_SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const FORBIDDEN_TOKEN_RE = /(?:ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|x-access-token|authorization=|token=|password=|secret=)/i;
const FORBIDDEN_ORG_SUBSTRING_RE = /(?:gftd|mithril)/i;

export const GIT_MIRROR_SQL_LIMITS = Object.freeze({
  maxScanRows: 50_000,
  maxResultRows: 10_000,
  maxOutputBytes: 8 * 1024 * 1024,
  timeoutMs: 20_000,
});

export class GitMirrorError extends Error {
  readonly code: string;

  constructor(code: string, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'GitMirrorError';
    this.code = code;
  }
}

function fail(code: string, detail?: string): never {
  throw new GitMirrorError(code, detail);
}

// ── Deterministic JSON & Digest Helpers ──────────────────────────────────────

export function canonicalizeForJson(value: unknown): unknown {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('non-finite-number', String(value));
    return value;
  }
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(canonicalizeForJson);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const k of keys) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) out[k] = canonicalizeForJson(v);
    }
    return out;
  }
  return undefined;
}

export function stableJson(value: unknown): string {
  return JSON.stringify(canonicalizeForJson(value));
}

export function sha256Hex(input: Uint8Array | string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function sha256Json(value: unknown): string {
  return sha256Hex(stableJson(value));
}

function fromDagCborValue(value: unknown): unknown {
  if (value instanceof Map) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of value.entries()) out[String(k)] = fromDagCborValue(v);
    return out;
  }
  if (Array.isArray(value)) return value.map(fromDagCborValue);
  if (typeof value === 'bigint') {
    const n = Number(value);
    if (!Number.isSafeInteger(n)) fail('integer-not-safe', value.toString());
    return n;
  }
  return value;
}

export function isCanonicalCidV1(cid: unknown): cid is string {
  if (typeof cid !== 'string') return false;
  const parsed = parseCid(cid);
  return parsed !== null && parsed.version === 1;
}

export function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ISO_UTC_RE.test(value);
}

// ── Scope Allowlist / Denylist Validator (JUN-1836 / ADR-0093) ───────────────

export interface ScopeValidationInput {
  readonly repoFullName: string;
  readonly cloneUrl?: string;
  readonly optInOrgs?: readonly string[];
}

export type ScopeValidationResult =
  | {
      readonly ok: true;
      readonly org: string;
      readonly repo: string;
      readonly repoFullName: string;
      readonly allowedOrgs: readonly string[];
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly reason: string;
    };

export function resolveAllowedOrgs(optInOrgs: readonly string[] = []): { ok: true; allowedOrgs: string[] } | { ok: false; code: string; reason: string } {
  const allowed = new Set<string>(DEFAULT_ALLOWED_ORGS);
  const validOptIns = new Set<string>(OPT_IN_OWNED_ORGS);
  for (const raw of optInOrgs) {
    const org = raw.trim().toLowerCase();
    if (!org || !ORG_NAME_RE.test(org) || org.includes('..')) {
      return { ok: false, code: 'scope-invalid-opt-in-org', reason: `Invalid opt-in org name: ${raw}` };
    }
    if (FORBIDDEN_ORG_SUBSTRING_RE.test(org)) {
      return { ok: false, code: 'scope-forbidden-org', reason: `Forbidden org in opt-in list: ${org}` };
    }
    if (!validOptIns.has(org)) {
      return { ok: false, code: 'scope-opt-in-org-not-owned', reason: `Org '${raw}' is not eligible for opt-in (only ${OPT_IN_OWNED_ORGS.join(', ')})` };
    }
    allowed.add(org);
  }
  return { ok: true, allowedOrgs: [...allowed] };
}

export function validateMirrorScope(input: ScopeValidationInput): ScopeValidationResult {
  if (!input || typeof input.repoFullName !== 'string') {
    return { ok: false, code: 'scope-invalid-repo', reason: 'repoFullName must be a string' };
  }
  const repoFullName = input.repoFullName.trim();
  if (!REPO_FULL_NAME_RE.test(repoFullName) || repoFullName.includes('..') || /[\s\0-\x1f]/.test(repoFullName)) {
    return { ok: false, code: 'scope-invalid-repo', reason: `Invalid repoFullName: ${repoFullName}` };
  }
  const [org, repo] = repoFullName.split('/');
  const orgLower = org.toLowerCase();
  const repoLower = repo.toLowerCase();
  const fullLower = `${orgLower}/${repoLower}`;

  if ((DENIED_REPOS as readonly string[]).includes(fullLower)) {
    return { ok: false, code: 'scope-denied-repo', reason: `Repository '${repoFullName}' is explicitly excluded by policy` };
  }
  if (FORBIDDEN_ORG_SUBSTRING_RE.test(orgLower) || FORBIDDEN_ORG_SUBSTRING_RE.test(repoLower)) {
    return { ok: false, code: 'scope-forbidden-boundary', reason: `Repository '${repoFullName}' matches forbidden GFTD/mithril boundary` };
  }

  const orgCheck = resolveAllowedOrgs(input.optInOrgs ?? []);
  if (!orgCheck.ok) return orgCheck;
  if (!orgCheck.allowedOrgs.includes(orgLower)) {
    return { ok: false, code: 'scope-org-not-allowed', reason: `Org '${org}' is outside allowed mirror scope (${orgCheck.allowedOrgs.join(', ')})` };
  }

  if (input.cloneUrl !== undefined) {
    if (typeof input.cloneUrl !== 'string' || !input.cloneUrl.trim()) {
      return { ok: false, code: 'scope-invalid-url', reason: 'cloneUrl must be a non-empty string' };
    }
    const rawUrl = input.cloneUrl.trim();
    if (FORBIDDEN_TOKEN_RE.test(rawUrl)) {
      return { ok: false, code: 'scope-secret-bearing-url', reason: 'cloneUrl must not contain credentials or tokens' };
    }
    const schemeEnd = rawUrl.indexOf('://');
    if (schemeEnd > 0) {
      const rest = rawUrl.slice(schemeEnd + 3);
      const pathStart = rest.indexOf('/');
      const authority = pathStart >= 0 ? rest.slice(0, pathStart) : rest;
      if (authority.includes('@')) {
        return { ok: false, code: 'scope-secret-bearing-url', reason: 'cloneUrl authority must not contain embedded userinfo (@)' };
      }
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return { ok: false, code: 'scope-invalid-url', reason: 'cloneUrl is not a valid URL' };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, code: 'scope-non-https-url', reason: `cloneUrl must use https:, got ${parsed.protocol}` };
    }
    if (parsed.username !== '' || parsed.password !== '') {
      return { ok: false, code: 'scope-secret-bearing-url', reason: 'cloneUrl must not contain username or password' };
    }
    if (parsed.search !== '' || parsed.hash !== '') {
      return { ok: false, code: 'scope-invalid-url', reason: 'cloneUrl must not contain query parameters or fragments' };
    }
    if (parsed.port !== '') {
      return { ok: false, code: 'scope-disallowed-port', reason: `cloneUrl must not specify a custom port (got :${parsed.port})` };
    }
    const host = parsed.hostname.toLowerCase();
    if (host.includes('gftd')) {
      return { ok: false, code: 'scope-forbidden-boundary', reason: `cloneUrl host '${host}' is forbidden` };
    }
    if (host !== 'github.com') {
      return { ok: false, code: 'scope-disallowed-host', reason: `cloneUrl host must be github.com, got '${host}'` };
    }
    const cleanPath = parsed.pathname.replace(/^\/+/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
    if (cleanPath.toLowerCase() !== fullLower) {
      return { ok: false, code: 'scope-url-repo-mismatch', reason: `cloneUrl path '${cleanPath}' does not match repo '${repoFullName}'` };
    }
  }

  return { ok: true, org: orgLower, repo, repoFullName: `${orgLower}/${repo}`, allowedOrgs: orgCheck.allowedOrgs };
}

export function assertMirrorScope(input: ScopeValidationInput): { org: string; repo: string; repoFullName: string; allowedOrgs: readonly string[] } {
  const res = validateMirrorScope(input);
  if (!res.ok) fail(res.code, res.reason);
  return { org: res.org, repo: res.repo, repoFullName: res.repoFullName, allowedOrgs: res.allowedOrgs };
}

// ── Immutable Manifest Codec (yataverse.git-mirror.manifest/v1) ──────────────

export interface NekkoProjection {
  readonly protocol: typeof GIT_MIRROR_NEKKO_PROTOCOL;
  readonly rid: string | null;
  readonly ridStatus: 'unmapped' | 'mapped';
  readonly sigrefCid: string | null;
}

export interface GitMirrorManifest {
  readonly schema: typeof GIT_MIRROR_MANIFEST_SCHEMA;
  readonly repoFullName: string;
  readonly org: string;
  readonly sourceOfTruth: 'github';
  readonly bundleKind: 'full' | 'incremental';
  readonly parentManifestCid: string | null;
  readonly headSha: string;
  readonly defaultBranch: string;
  readonly refsDigest: string;
  readonly baseRefs: readonly string[];
  readonly bundleSha256: string;
  readonly bundleBytes: number;
  readonly carCid: string;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly piiExcluded: true;
  readonly recordedAt: string;
  readonly optionalNekkoProjection: NekkoProjection;
}

export function defaultNekkoProjection(): NekkoProjection {
  return {
    protocol: GIT_MIRROR_NEKKO_PROTOCOL,
    rid: null,
    ridStatus: 'unmapped',
    sigrefCid: null,
  };
}

export function validateNekkoProjection(value: unknown): NekkoProjection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('manifest-invalid-nekko', 'optionalNekkoProjection must be an object');
  }
  const obj = value as Record<string, unknown>;
  if (obj.protocol !== GIT_MIRROR_NEKKO_PROTOCOL) {
    fail('manifest-invalid-nekko', `expected protocol ${GIT_MIRROR_NEKKO_PROTOCOL}`);
  }
  const ridStatus = obj.ridStatus;
  if (ridStatus !== 'unmapped' && ridStatus !== 'mapped') {
    fail('manifest-invalid-nekko', 'ridStatus must be unmapped or mapped');
  }
  const rid = obj.rid;
  if (rid !== null && !isCanonicalCidV1(rid)) {
    fail('manifest-invalid-nekko', 'rid must be null or a canonical CIDv1');
  }
  if (ridStatus === 'mapped' && rid === null) {
    fail('manifest-invalid-nekko', 'ridStatus=mapped requires a non-null CIDv1 rid');
  }
  if (ridStatus === 'unmapped' && rid !== null) {
    fail('manifest-invalid-nekko', 'ridStatus=unmapped requires rid=null');
  }
  const sigrefCid = obj.sigrefCid;
  if (sigrefCid !== null && !isCanonicalCidV1(sigrefCid)) {
    fail('manifest-invalid-nekko', 'sigrefCid must be null or a canonical CIDv1');
  }
  return {
    protocol: GIT_MIRROR_NEKKO_PROTOCOL,
    rid,
    ridStatus,
    sigrefCid,
  };
}

export function validateGitMirrorManifest(value: unknown): GitMirrorManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('manifest-invalid', 'manifest must be an object');
  }
  const m = value as Record<string, unknown>;
  if (m.schema !== GIT_MIRROR_MANIFEST_SCHEMA) {
    fail('manifest-invalid-schema', `expected ${GIT_MIRROR_MANIFEST_SCHEMA}, got ${String(m.schema)}`);
  }
  if (typeof m.repoFullName !== 'string') fail('manifest-invalid', 'repoFullName must be a string');
  const scope = assertMirrorScope({ repoFullName: m.repoFullName, optInOrgs: OPT_IN_OWNED_ORGS });
  if (typeof m.org !== 'string' || m.org.toLowerCase() !== scope.org) {
    fail('manifest-invalid-org', `org '${String(m.org)}' does not match repoFullName '${m.repoFullName}'`);
  }
  if (m.sourceOfTruth !== 'github') fail('manifest-invalid-source', 'sourceOfTruth must be github');
  if (m.b2BackedOnly !== true) fail('manifest-invalid-storage', 'b2BackedOnly must be true');
  if (m.r2Used !== false) fail('manifest-invalid-storage', 'r2Used must be false');
  if (m.piiExcluded !== true) fail('manifest-invalid-privacy', 'piiExcluded must be true');

  const bundleKind = m.bundleKind;
  if (bundleKind !== 'full' && bundleKind !== 'incremental') {
    fail('manifest-invalid-bundle-kind', `bundleKind must be full or incremental, got ${String(bundleKind)}`);
  }
  const parentManifestCid = m.parentManifestCid;
  if (parentManifestCid !== null && !isCanonicalCidV1(parentManifestCid)) {
    fail('manifest-invalid-parent', 'parentManifestCid must be null or canonical CIDv1');
  }
  if (!Array.isArray(m.baseRefs) || !m.baseRefs.every((r) => typeof r === 'string' && GIT_SHA_RE.test(r))) {
    fail('manifest-invalid-base-refs', 'baseRefs must be an array of lowercase Git commit SHAs');
  }
  const baseRefs = [...(m.baseRefs as string[])];
  if (bundleKind === 'full') {
    if (parentManifestCid !== null || baseRefs.length !== 0) {
      fail('manifest-invalid-full', 'full manifest must have parentManifestCid=null and empty baseRefs');
    }
  } else {
    if (parentManifestCid === null || baseRefs.length === 0) {
      fail('manifest-invalid-incremental', 'incremental manifest requires parentManifestCid and at least one baseRef');
    }
  }
  if (typeof m.headSha !== 'string' || !GIT_SHA_RE.test(m.headSha)) {
    fail('manifest-invalid-head', 'headSha must be a lowercase Git commit SHA');
  }
  if (typeof m.defaultBranch !== 'string' || !m.defaultBranch.trim() || /[\s\0-\x1f]/.test(m.defaultBranch)) {
    fail('manifest-invalid-branch', 'defaultBranch must be a non-empty ref name');
  }
  if (typeof m.refsDigest !== 'string' || !SHA256_HEX_RE.test(m.refsDigest)) {
    fail('manifest-invalid-refs-digest', 'refsDigest must be a 64-char lowercase hex SHA-256');
  }
  if (typeof m.bundleSha256 !== 'string' || !SHA256_HEX_RE.test(m.bundleSha256)) {
    fail('manifest-invalid-bundle-sha256', 'bundleSha256 must be a 64-char lowercase hex SHA-256');
  }
  if (typeof m.bundleBytes !== 'number' || !Number.isSafeInteger(m.bundleBytes) || m.bundleBytes <= 0) {
    fail('manifest-invalid-bundle-bytes', 'bundleBytes must be a positive safe integer');
  }
  if (!isCanonicalCidV1(m.carCid)) {
    fail('manifest-invalid-car-cid', 'carCid must be a canonical CIDv1');
  }
  if (!isValidIsoTimestamp(m.recordedAt)) {
    fail('manifest-invalid-timestamp', 'recordedAt must be a valid UTC ISO-8601 timestamp');
  }
  const optionalNekkoProjection = validateNekkoProjection(m.optionalNekkoProjection);

  return {
    schema: GIT_MIRROR_MANIFEST_SCHEMA,
    repoFullName: scope.repoFullName,
    org: scope.org,
    sourceOfTruth: 'github',
    bundleKind,
    parentManifestCid: parentManifestCid as string | null,
    headSha: m.headSha,
    defaultBranch: m.defaultBranch,
    refsDigest: m.refsDigest,
    baseRefs,
    bundleSha256: m.bundleSha256,
    bundleBytes: m.bundleBytes,
    carCid: m.carCid,
    b2BackedOnly: true,
    r2Used: false,
    piiExcluded: true,
    recordedAt: m.recordedAt,
    optionalNekkoProjection,
  };
}

export function encodeGitMirrorManifest(manifest: GitMirrorManifest): { cid: string; bytes: Uint8Array; manifest: GitMirrorManifest } {
  const validated = validateGitMirrorManifest(manifest);
  const bytes = encodeDagCbor(validated);
  const cid = cidFor(bytes, CODEC_DAG_CBOR);
  return { cid, bytes, manifest: validated };
}

export function decodeGitMirrorManifest(bytes: Uint8Array, expectedCid?: string): { cid: string; manifest: GitMirrorManifest } {
  if (expectedCid !== undefined) {
    if (!isCanonicalCidV1(expectedCid) || !verifyBlock(expectedCid, bytes)) {
      fail('manifest-cid-mismatch', `manifest bytes do not match expected CID ${expectedCid}`);
    }
  }
  let decoded: unknown;
  try {
    decoded = fromDagCborValue(decodeDagCbor(bytes).value);
  } catch (err) {
    fail('manifest-cbor-invalid', err instanceof Error ? err.message : String(err));
  }
  const manifest = validateGitMirrorManifest(decoded);
  const cid = cidFor(bytes, CODEC_DAG_CBOR);
  return { cid, manifest };
}

// ── CARv2 Bundle Packaging & Verification ────────────────────────────────────

export interface PackedBundleCarV2 {
  readonly carBytes: Uint8Array;
  readonly carCid: string;
  readonly indexRootCid: string;
  readonly bundleSha256: string;
  readonly bundleBytes: number;
  readonly chunkCount: number;
}

export function packBundleToCarV2(
  bundleBytes: Uint8Array,
  opts: { chunkBytes?: number } = {},
): PackedBundleCarV2 {
  if (!(bundleBytes instanceof Uint8Array) || bundleBytes.length === 0) {
    fail('bundle-empty', 'bundle bytes must be non-empty');
  }
  const chunkSize = opts.chunkBytes ?? DEFAULT_BUNDLE_CHUNK_BYTES;
  if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) {
    fail('invalid-chunk-size', `chunkBytes must be a positive safe integer, got ${String(chunkSize)}`);
  }

  const bundleSha256 = sha256Hex(bundleBytes);
  const chunkCids: string[] = [];
  const uniqueChunks = new Map<string, Uint8Array>();

  for (let off = 0; off < bundleBytes.length; off += chunkSize) {
    const chunk = bundleBytes.slice(off, Math.min(bundleBytes.length, off + chunkSize));
    const cid = rawCid(chunk);
    chunkCids.push(cid);
    if (!uniqueChunks.has(cid)) uniqueChunks.set(cid, chunk);
  }

  const indexObj = {
    schema: GIT_MIRROR_BUNDLE_INDEX_SCHEMA,
    bundleSha256,
    bundleBytes: bundleBytes.length,
    chunkSize,
    chunks: chunkCids,
  };
  const indexBytes = encodeDagCbor(indexObj);
  const indexRootCid = cidFor(indexBytes, CODEC_DAG_CBOR);

  const blocks: { cid: string; bytes: Uint8Array }[] = [{ cid: indexRootCid, bytes: indexBytes }];
  for (const [cid, bytes] of uniqueChunks.entries()) {
    blocks.push({ cid, bytes });
  }

  const packed = packCarV2([indexRootCid], blocks, { includeIndex: true, verifyInputBlocks: true });
  const carCid = rawCid(packed.archiveBytes);
  return {
    carBytes: packed.archiveBytes,
    carCid,
    indexRootCid,
    bundleSha256,
    bundleBytes: bundleBytes.length,
    chunkCount: chunkCids.length,
  };
}

export function unpackAndVerifyBundleFromCarV2(
  carBytes: Uint8Array,
  expected: { carCid: string; bundleSha256: string; bundleBytes: number },
): Uint8Array {
  if (!isCanonicalCidV1(expected.carCid) || !verifyBlock(expected.carCid, carBytes)) {
    fail('car-cid-mismatch', `CARv2 bytes do not match expected CID ${expected.carCid}`);
  }
  const parsed = parseCar(carBytes, { maxBlocks: MAX_CAR_BLOCKS });
  if (parsed.version !== 2) {
    fail('car-not-v2', `expected CARv2 archive, got version ${parsed.version}`);
  }
  for (const block of parsed.blocks) {
    if (!verifyBlock(block.cid, block.bytes)) {
      fail('car-block-cid-mismatch', `block digest mismatch for ${block.cid}`);
    }
  }
  const reader = new CarV2Reader(carBytes);
  if (reader.roots.length !== 1 || reader.roots[0] !== parsed.roots[0]) {
    fail('car-invalid-roots', 'CARv2 must have exactly one bundle-index root CID');
  }
  const rootCid = reader.roots[0];
  const rootBytes = reader.getBlock(rootCid, { verify: true });
  const decoded = fromDagCborValue(decodeDagCbor(rootBytes).value) as Record<string, unknown>;
  if (!decoded || decoded.schema !== GIT_MIRROR_BUNDLE_INDEX_SCHEMA) {
    fail('bundle-index-invalid', `expected schema ${GIT_MIRROR_BUNDLE_INDEX_SCHEMA}`);
  }
  if (decoded.bundleSha256 !== expected.bundleSha256) {
    fail('bundle-sha256-mismatch', `index bundleSha256 ${String(decoded.bundleSha256)} != expected ${expected.bundleSha256}`);
  }
  if (decoded.bundleBytes !== expected.bundleBytes) {
    fail('bundle-bytes-mismatch', `index bundleBytes ${String(decoded.bundleBytes)} != expected ${expected.bundleBytes}`);
  }
  if (!Array.isArray(decoded.chunks) || decoded.chunks.length === 0 || !decoded.chunks.every(isCanonicalCidV1)) {
    fail('bundle-index-invalid', 'chunks must be a non-empty array of canonical CIDv1 strings');
  }

  const parts: Uint8Array[] = [];
  let total = 0;
  for (const chunkCid of decoded.chunks as string[]) {
    const chunk = reader.getBlock(chunkCid, { verify: true });
    parts.push(chunk);
    total += chunk.length;
  }
  if (total !== expected.bundleBytes) {
    fail('bundle-bytes-mismatch', `reassembled length ${total} != expected ${expected.bundleBytes}`);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  const actualSha = sha256Hex(out);
  if (actualSha !== expected.bundleSha256) {
    fail('bundle-sha256-mismatch', `reassembled sha256 ${actualSha} != expected ${expected.bundleSha256}`);
  }
  return out;
}

// ── Git Subprocess Helpers (argv-only, clean env) ────────────────────────────

const STRIPPED_GIT_ENV_KEYS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_QUARANTINE_PATH',
] as const;

function cleanGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of STRIPPED_GIT_ENV_KEYS) delete env[key];
  return env;
}

/**
 * Git starts `maintenance run --auto` in the background after a fetch. It may repack and delete packs
 * while the next command (fsck) reads them, so every call here turns it off.
 */
const NO_BACKGROUND_MAINTENANCE = ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0'] as const;

export function runGit(repoPath: string, args: readonly string[]): string {
  return execFileSync('git', [...NO_BACKGROUND_MAINTENANCE, '-C', repoPath, ...args], {
    env: cleanGitEnv(),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function runGitRaw(repoPath: string, args: readonly string[]): { status: number; stdout: string; stderr: string } {
  const res = spawnSync('git', [...NO_BACKGROUND_MAINTENANCE, '-C', repoPath, ...args], {
    env: cleanGitEnv(),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

export interface GitRefEntry {
  readonly ref: string;
  readonly sha: string;
}

export interface RepoGitState {
  readonly headSha: string;
  readonly defaultBranch: string;
  readonly refs: readonly GitRefEntry[];
  readonly refsDigest: string;
}

export function computeRefsDigest(defaultBranch: string, refs: readonly GitRefEntry[]): string {
  const sorted = [...refs].sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  const payload = `HEAD:${defaultBranch}\n${sorted.map((r) => `${r.ref}\0${r.sha}\n`).join('')}`;
  return sha256Hex(payload);
}

export function inspectGitRepo(repoPath: string): RepoGitState {
  const resolved = path.resolve(repoPath);
  const headSha = runGit(resolved, ['rev-parse', '--verify', 'HEAD^{commit}']).trim().toLowerCase();
  if (!GIT_SHA_RE.test(headSha)) fail('git-invalid-head', `unexpected HEAD sha: ${headSha}`);

  const sym = runGitRaw(resolved, ['symbolic-ref', '--quiet', 'HEAD']);
  const defaultBranch = sym.status === 0 && sym.stdout.trim().startsWith('refs/heads/')
    ? sym.stdout.trim().slice('refs/heads/'.length)
    : 'HEAD';

  const refsOut = runGitRaw(resolved, ['show-ref', '--heads', '--tags']);
  const refs: GitRefEntry[] = [];
  if (refsOut.status === 0 && refsOut.stdout.trim()) {
    for (const line of refsOut.stdout.trim().split('\n')) {
      const spaceIdx = line.indexOf(' ');
      if (spaceIdx <= 0) continue;
      const sha = line.slice(0, spaceIdx).trim().toLowerCase();
      const ref = line.slice(spaceIdx + 1).trim();
      if (ref && GIT_SHA_RE.test(sha)) refs.push({ ref, sha });
    }
  }
  refs.sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  return {
    headSha,
    defaultBranch,
    refs,
    refsDigest: computeRefsDigest(defaultBranch, refs),
  };
}

export function isGitAncestor(repoPath: string, ancestorSha: string, descendantSha: string): boolean {
  if (!GIT_SHA_RE.test(ancestorSha) || !GIT_SHA_RE.test(descendantSha)) return false;
  const res = runGitRaw(path.resolve(repoPath), ['merge-base', '--is-ancestor', ancestorSha, descendantSha]);
  return res.status === 0;
}

// ── Incremental Planner ──────────────────────────────────────────────────────

export type MirrorPlanReason =
  | 'unchanged'
  | 'fast-forward-ancestor'
  | 'initial-snapshot'
  | 'max-chain-depth-reached'
  | 'non-fast-forward-or-force-push'
  | 'refs-deleted'
  | 'refs-changed-same-head';

export interface MirrorPlanInput {
  readonly currentState: RepoGitState;
  readonly latestManifest: GitMirrorManifest | null;
  readonly latestManifestCid: string | null;
  readonly chainDepth: number;
  readonly maxChainDepth?: number;
  readonly isAncestor: boolean;
  readonly previousRefNames?: readonly string[];
}

export interface MirrorPlan {
  readonly action: 'skip' | 'full' | 'incremental';
  readonly reason: MirrorPlanReason;
  readonly parentManifestCid: string | null;
  readonly baseRefs: readonly string[];
  readonly nextChainDepth: number;
  readonly headSha: string;
  readonly refsDigest: string;
  readonly defaultBranch: string;
}

export function planMirrorSync(input: MirrorPlanInput): MirrorPlan {
  const maxChainDepth = input.maxChainDepth ?? DEFAULT_MAX_CHAIN_DEPTH;
  if (!Number.isSafeInteger(maxChainDepth) || maxChainDepth < 1) {
    fail('invalid-max-chain-depth', `maxChainDepth must be >= 1, got ${String(maxChainDepth)}`);
  }
  const { currentState, latestManifest, latestManifestCid, chainDepth, isAncestor } = input;

  if (latestManifest && latestManifestCid) {
    if (
      currentState.headSha === latestManifest.headSha &&
      currentState.refsDigest === latestManifest.refsDigest
    ) {
      return {
        action: 'skip',
        reason: 'unchanged',
        parentManifestCid: latestManifestCid,
        baseRefs: [],
        nextChainDepth: chainDepth,
        headSha: currentState.headSha,
        refsDigest: currentState.refsDigest,
        defaultBranch: currentState.defaultBranch,
      };
    }

    const currentRefNames = new Set(currentState.refs.map((r) => r.ref));
    const hasDeletedRefs = (input.previousRefNames ?? []).some((name) => !currentRefNames.has(name));
    if (hasDeletedRefs) {
      return {
        action: 'full',
        reason: 'refs-deleted',
        parentManifestCid: null,
        baseRefs: [],
        nextChainDepth: 1,
        headSha: currentState.headSha,
        refsDigest: currentState.refsDigest,
        defaultBranch: currentState.defaultBranch,
      };
    }

    if (currentState.headSha === latestManifest.headSha) {
      return {
        action: 'full',
        reason: 'refs-changed-same-head',
        parentManifestCid: null,
        baseRefs: [],
        nextChainDepth: 1,
        headSha: currentState.headSha,
        refsDigest: currentState.refsDigest,
        defaultBranch: currentState.defaultBranch,
      };
    }

    if (!isAncestor) {
      return {
        action: 'full',
        reason: 'non-fast-forward-or-force-push',
        parentManifestCid: null,
        baseRefs: [],
        nextChainDepth: 1,
        headSha: currentState.headSha,
        refsDigest: currentState.refsDigest,
        defaultBranch: currentState.defaultBranch,
      };
    }

    if (chainDepth >= maxChainDepth) {
      return {
        action: 'full',
        reason: 'max-chain-depth-reached',
        parentManifestCid: null,
        baseRefs: [],
        nextChainDepth: 1,
        headSha: currentState.headSha,
        refsDigest: currentState.refsDigest,
        defaultBranch: currentState.defaultBranch,
      };
    }

    return {
      action: 'incremental',
      reason: 'fast-forward-ancestor',
      parentManifestCid: latestManifestCid,
      baseRefs: [latestManifest.headSha],
      nextChainDepth: chainDepth + 1,
      headSha: currentState.headSha,
      refsDigest: currentState.refsDigest,
      defaultBranch: currentState.defaultBranch,
    };
  }

  return {
    action: 'full',
    reason: 'initial-snapshot',
    parentManifestCid: null,
    baseRefs: [],
    nextChainDepth: 1,
    headSha: currentState.headSha,
    refsDigest: currentState.refsDigest,
    defaultBranch: currentState.defaultBranch,
  };
}

// ── Local Content-Addressed Store ────────────────────────────────────────────

export interface StoreRepoEntry {
  readonly repoFullName: string;
  readonly org: string;
  readonly latestManifestCid: string;
  readonly chainDepth: number;
  readonly manifestHistory: readonly string[];
  readonly lastRefNames: readonly string[];
  readonly integrityStatus: 'verified' | 'corrupt' | 'unverified';
  readonly lastVerifiedAt: string;
}

export interface StoreIndex {
  readonly schema: typeof GIT_MIRROR_STORE_INDEX_SCHEMA;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly piiExcluded: true;
  readonly repos: Record<string, StoreRepoEntry>;
}

function emptyStoreIndex(): StoreIndex {
  return {
    schema: GIT_MIRROR_STORE_INDEX_SCHEMA,
    b2BackedOnly: true,
    r2Used: false,
    piiExcluded: true,
    repos: {},
  };
}

function atomicWriteFile(filePath: string, data: Uint8Array | string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

export class LocalGitMirrorStore {
  readonly dir: string;

  constructor(dir: string) {
    if (typeof dir !== 'string' || !dir.trim()) fail('invalid-store-dir', 'storeDir must be non-empty');
    const resolved = path.resolve(dir);
    if (resolved === path.parse(resolved).root) fail('invalid-store-dir', 'refusing filesystem root as storeDir');
    this.dir = resolved;
  }

  manifestPath(cid: string): string {
    if (!isCanonicalCidV1(cid)) fail('invalid-cid', `manifest CID must be canonical CIDv1: ${cid}`);
    return path.join(this.dir, 'manifests', `${cid}.cbor`);
  }

  carPath(carCid: string): string {
    if (!isCanonicalCidV1(carCid)) fail('invalid-cid', `CAR CID must be canonical CIDv1: ${carCid}`);
    return path.join(this.dir, 'cars', `${carCid}.car`);
  }

  snapshotPath(basisCid: string): string {
    if (!isCanonicalCidV1(basisCid)) fail('invalid-cid', `snapshot CID must be canonical CIDv1: ${basisCid}`);
    return path.join(this.dir, 'snapshots', `${basisCid}.car`);
  }

  indexPath(): string {
    return path.join(this.dir, 'state', 'index.json');
  }

  putManifest(manifest: GitMirrorManifest): { cid: string; bytes: Uint8Array; manifest: GitMirrorManifest } {
    const encoded = encodeGitMirrorManifest(manifest);
    const p = this.manifestPath(encoded.cid);
    if (!fs.existsSync(p)) atomicWriteFile(p, encoded.bytes);
    return encoded;
  }

  getManifest(cid: string): { cid: string; manifest: GitMirrorManifest } {
    const p = this.manifestPath(cid);
    if (!fs.existsSync(p)) fail('manifest-missing', `manifest not found: ${cid}`);
    const bytes = new Uint8Array(fs.readFileSync(p));
    return decodeGitMirrorManifest(bytes, cid);
  }

  putCar(carCid: string, carBytes: Uint8Array): void {
    if (!isCanonicalCidV1(carCid) || !verifyBlock(carCid, carBytes)) {
      fail('car-cid-mismatch', `refusing to store CARv2 that does not match ${carCid}`);
    }
    const p = this.carPath(carCid);
    if (!fs.existsSync(p)) atomicWriteFile(p, carBytes);
  }

  getCar(carCid: string): Uint8Array {
    const p = this.carPath(carCid);
    if (!fs.existsSync(p)) fail('car-missing', `CARv2 not found: ${carCid}`);
    const bytes = new Uint8Array(fs.readFileSync(p));
    if (!verifyBlock(carCid, bytes)) {
      fail('car-cid-mismatch', `stored CARv2 bytes do not match ${carCid}`);
    }
    return bytes;
  }

  putSnapshotCar(basisCid: string, carBytes: Uint8Array): string {
    const p = this.snapshotPath(basisCid);
    if (!fs.existsSync(p)) atomicWriteFile(p, carBytes);
    return p;
  }

  readIndex(): StoreIndex {
    const p = this.indexPath();
    if (!fs.existsSync(p)) return emptyStoreIndex();
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<StoreIndex>;
    if (raw.schema !== GIT_MIRROR_STORE_INDEX_SCHEMA || !raw.repos || typeof raw.repos !== 'object') {
      fail('store-index-invalid', `unexpected store index schema at ${p}`);
    }
    return {
      schema: GIT_MIRROR_STORE_INDEX_SCHEMA,
      b2BackedOnly: true,
      r2Used: false,
      piiExcluded: true,
      repos: { ...raw.repos },
    };
  }

  writeIndex(index: StoreIndex): void {
    atomicWriteFile(this.indexPath(), `${JSON.stringify(canonicalizeForJson(index), null, 2)}\n`);
  }

  getManifestChain(tipManifestCid: string): { cid: string; manifest: GitMirrorManifest }[] {
    const reversed: { cid: string; manifest: GitMirrorManifest }[] = [];
    const seen = new Set<string>();
    let cursor: string | null = tipManifestCid;
    while (cursor !== null) {
      if (reversed.length >= MAX_MANIFEST_CHAIN_WALK) {
        fail('manifest-chain-too-deep', `manifest chain exceeded ${MAX_MANIFEST_CHAIN_WALK}`);
      }
      if (seen.has(cursor)) fail('manifest-chain-cycle', `cycle detected at ${cursor}`);
      seen.add(cursor);
      const entry = this.getManifest(cursor);
      reversed.push(entry);
      if (entry.manifest.bundleKind === 'full') break;
      cursor = entry.manifest.parentManifestCid;
    }
    if (reversed.length === 0 || reversed[reversed.length - 1].manifest.bundleKind !== 'full') {
      fail('manifest-chain-broken', `chain starting at ${tipManifestCid} does not terminate in a full bundle`);
    }
    return reversed.reverse();
  }
}

// ── Bundle Creation, Sync, Verify & Restore ──────────────────────────────────

function resolveTipManifestCid(store: LocalGitMirrorStore, repoFullName?: string, manifestCid?: string): string {
  if (manifestCid) return manifestCid;
  if (!repoFullName) fail('missing-target', 'either repoFullName or manifestCid is required');
  const index = store.readIndex();
  const entry = index.repos[repoFullName.toLowerCase()];
  if (!entry) fail('repo-not-in-store', `no mirror entry for ${repoFullName}`);
  return entry.latestManifestCid;
}

export function createBundle(repoPath: string, bundleFile: string, baseRefs: readonly string[]): { ok: true } | { ok: false; empty: boolean; error: string } {
  const args = ['bundle', 'create', bundleFile, 'HEAD', '--branches', '--tags'];
  for (const base of baseRefs) args.push(`^${base}`);
  const res = runGitRaw(repoPath, args);
  if (res.status === 0) return { ok: true };
  const msg = `${res.stderr}\n${res.stdout}`.trim();
  return { ok: false, empty: /empty bundle/i.test(msg), error: msg };
}

export function applyBundleChainToBareRepo(
  bareDir: string,
  chain: readonly { cid: string; manifest: GitMirrorManifest; bundleBytes: Uint8Array }[],
): RepoGitState {
  fs.mkdirSync(bareDir, { recursive: true, mode: 0o700 });
  runGit(bareDir, ['init', '--bare', '--quiet']);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yataverse-git-restore-'));
  try {
    for (let i = 0; i < chain.length; i++) {
      const step = chain[i];
      const bundleFile = path.join(tmpDir, `${i}-${step.manifest.bundleKind}.bundle`);
      fs.writeFileSync(bundleFile, step.bundleBytes, { mode: 0o600 });

      const verifyRes = runGitRaw(bareDir, ['bundle', 'verify', bundleFile]);
      if (verifyRes.status !== 0) {
        fail('git-bundle-verify-failed', `step ${i} (${step.cid}): ${(verifyRes.stderr || verifyRes.stdout).trim()}`);
      }

      const headsOut = runGit(bareDir, ['bundle', 'list-heads', bundleFile]).trim();
      const refspecs: string[] = [];
      if (headsOut) {
        for (const line of headsOut.split('\n')) {
          const spaceIdx = line.indexOf(' ');
          if (spaceIdx <= 0) continue;
          const ref = line.slice(spaceIdx + 1).trim();
          if (ref.startsWith('refs/heads/') || ref.startsWith('refs/tags/')) {
            refspecs.push(`${ref}:${ref}`);
          }
        }
      }
      if (refspecs.length > 0) {
        const fetchRes = runGitRaw(bareDir, ['fetch', '--quiet', '--force', bundleFile, ...refspecs]);
        if (fetchRes.status !== 0) {
          fail('git-bundle-fetch-failed', `step ${i} (${step.cid}): ${(fetchRes.stderr || fetchRes.stdout).trim()}`);
        }
      }
    }

    const tip = chain[chain.length - 1].manifest;
    if (tip.defaultBranch !== 'HEAD') {
      const targetRef = `refs/heads/${tip.defaultBranch}`;
      const checkRef = runGitRaw(bareDir, ['show-ref', '--verify', '--quiet', targetRef]);
      if (checkRef.status === 0) {
        runGit(bareDir, ['symbolic-ref', 'HEAD', targetRef]);
      } else {
        runGit(bareDir, ['update-ref', '--no-deref', 'HEAD', tip.headSha]);
      }
    } else {
      runGit(bareDir, ['update-ref', '--no-deref', 'HEAD', tip.headSha]);
    }

    const fsckRes = runGitRaw(bareDir, ['fsck', '--full', '--strict']);
    if (fsckRes.status !== 0) {
      fail('git-fsck-failed', (fsckRes.stderr || fsckRes.stdout).trim());
    }

    const restored = inspectGitRepo(bareDir);
    if (restored.headSha !== tip.headSha) {
      fail('restore-head-mismatch', `restored HEAD ${restored.headSha} != manifest ${tip.headSha}`);
    }
    if (restored.refsDigest !== tip.refsDigest) {
      fail('restore-refs-digest-mismatch', `restored refsDigest ${restored.refsDigest} != manifest ${tip.refsDigest}`);
    }
    return restored;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export interface SyncLocalRepoOptions {
  readonly repoPath: string;
  readonly repoFullName: string;
  readonly cloneUrl?: string;
  readonly storeDir?: string;
  readonly execute?: boolean;
  readonly optInOrgs?: readonly string[];
  readonly maxChainDepth?: number;
  readonly chunkBytes?: number;
  readonly recordedAt?: string;
  readonly nekkoProjection?: NekkoProjection;
}

export interface SyncLocalRepoResult {
  readonly ok: true;
  readonly mode: 'validate-only' | 'execute';
  readonly repoFullName: string;
  readonly plan: MirrorPlan;
  readonly action: 'plan' | 'skip' | 'full' | 'incremental';
  readonly bytesWritten: number;
  readonly manifestCid: string | null;
  readonly carCid: string | null;
  readonly manifest: GitMirrorManifest | null;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly piiExcluded: true;
  readonly inputsDigest: string;
  readonly receiptDigest: string;
}

export function planLocalRepo(opts: Omit<SyncLocalRepoOptions, 'execute'>): SyncLocalRepoResult {
  const scope = assertMirrorScope({
    repoFullName: opts.repoFullName,
    cloneUrl: opts.cloneUrl,
    optInOrgs: opts.optInOrgs,
  });
  const repoPath = path.resolve(opts.repoPath);
  const currentState = inspectGitRepo(repoPath);

  let latestManifest: GitMirrorManifest | null = null;
  let latestManifestCid: string | null = null;
  let chainDepth = 0;
  let previousRefNames: readonly string[] = [];

  if (opts.storeDir) {
    const store = new LocalGitMirrorStore(opts.storeDir);
    const entry = store.readIndex().repos[scope.repoFullName.toLowerCase()];
    if (entry) {
      latestManifestCid = entry.latestManifestCid;
      latestManifest = store.getManifest(entry.latestManifestCid).manifest;
      chainDepth = entry.chainDepth;
      previousRefNames = entry.lastRefNames;
    }
  }

  const isAncestor = latestManifest ? isGitAncestor(repoPath, latestManifest.headSha, currentState.headSha) : false;
  const plan = planMirrorSync({
    currentState,
    latestManifest,
    latestManifestCid,
    chainDepth,
    maxChainDepth: opts.maxChainDepth ?? DEFAULT_MAX_CHAIN_DEPTH,
    isAncestor,
    previousRefNames,
  });

  const inputsDigest = sha256Json({
    repoFullName: scope.repoFullName,
    headSha: currentState.headSha,
    refsDigest: currentState.refsDigest,
    latestManifestCid,
    chainDepth,
    maxChainDepth: opts.maxChainDepth ?? DEFAULT_MAX_CHAIN_DEPTH,
  });
  const receiptDigest = sha256Json({
    mode: 'validate-only',
    repoFullName: scope.repoFullName,
    plan,
    inputsDigest,
  });

  return {
    ok: true,
    mode: 'validate-only',
    repoFullName: scope.repoFullName,
    plan,
    action: 'plan',
    bytesWritten: 0,
    manifestCid: latestManifestCid,
    carCid: latestManifest?.carCid ?? null,
    manifest: latestManifest,
    b2BackedOnly: true,
    r2Used: false,
    piiExcluded: true,
    inputsDigest,
    receiptDigest,
  };
}

export function syncLocalRepo(opts: SyncLocalRepoOptions): SyncLocalRepoResult {
  const execute = opts.execute === true;
  if (!execute) return planLocalRepo(opts);
  if (!opts.storeDir) fail('missing-store-dir', '--store-dir is required when execute=true');

  const scope = assertMirrorScope({
    repoFullName: opts.repoFullName,
    cloneUrl: opts.cloneUrl,
    optInOrgs: opts.optInOrgs,
  });
  const repoPath = path.resolve(opts.repoPath);
  const store = new LocalGitMirrorStore(opts.storeDir);
  const index = store.readIndex();
  const key = scope.repoFullName.toLowerCase();
  const prevEntry = index.repos[key];
  const currentState = inspectGitRepo(repoPath);

  let latestManifest: GitMirrorManifest | null = null;
  let latestManifestCid: string | null = null;
  let chainDepth = 0;
  let previousRefNames: readonly string[] = [];

  if (prevEntry) {
    latestManifestCid = prevEntry.latestManifestCid;
    latestManifest = store.getManifest(prevEntry.latestManifestCid).manifest;
    chainDepth = prevEntry.chainDepth;
    previousRefNames = prevEntry.lastRefNames;
  }

  const isAncestor = latestManifest ? isGitAncestor(repoPath, latestManifest.headSha, currentState.headSha) : false;
  const plan = planMirrorSync({
    currentState,
    latestManifest,
    latestManifestCid,
    chainDepth,
    maxChainDepth: opts.maxChainDepth ?? DEFAULT_MAX_CHAIN_DEPTH,
    isAncestor,
    previousRefNames,
  });

  const inputsDigest = sha256Json({
    repoFullName: scope.repoFullName,
    headSha: currentState.headSha,
    refsDigest: currentState.refsDigest,
    latestManifestCid,
    chainDepth,
    maxChainDepth: opts.maxChainDepth ?? DEFAULT_MAX_CHAIN_DEPTH,
  });

  if (plan.action === 'skip') {
    const receiptDigest = sha256Json({
      mode: 'execute',
      action: 'skip',
      repoFullName: scope.repoFullName,
      manifestCid: latestManifestCid,
      carCid: latestManifest?.carCid ?? null,
      inputsDigest,
    });
    return {
      ok: true,
      mode: 'execute',
      repoFullName: scope.repoFullName,
      plan,
      action: 'skip',
      bytesWritten: 0,
      manifestCid: latestManifestCid,
      carCid: latestManifest?.carCid ?? null,
      manifest: latestManifest,
      b2BackedOnly: true,
      r2Used: false,
      piiExcluded: true,
      inputsDigest,
      receiptDigest,
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yataverse-git-mirror-'));
  try {
    const bundleFile = path.join(tmpDir, 'repo.bundle');
    let bundleKind: 'full' | 'incremental' = plan.action;
    let parentManifestCid = plan.parentManifestCid;
    let baseRefs: string[] = [...plan.baseRefs];
    let nextChainDepth = plan.nextChainDepth;

    const firstAttempt = createBundle(repoPath, bundleFile, bundleKind === 'incremental' ? baseRefs : []);
    if (!firstAttempt.ok) {
      if (bundleKind === 'incremental' && firstAttempt.empty) {
        const fallback = createBundle(repoPath, bundleFile, []);
        if (!fallback.ok) fail('git-bundle-create-failed', fallback.error);
        bundleKind = 'full';
        parentManifestCid = null;
        baseRefs = [];
        nextChainDepth = 1;
      } else {
        fail('git-bundle-create-failed', firstAttempt.error);
      }
    }

    const verifyRes = runGitRaw(repoPath, ['bundle', 'verify', bundleFile]);
    if (verifyRes.status !== 0) {
      fail('git-bundle-verify-failed', (verifyRes.stderr || verifyRes.stdout).trim());
    }

    const bundleBytes = new Uint8Array(fs.readFileSync(bundleFile));
    const packed = packBundleToCarV2(bundleBytes, { chunkBytes: opts.chunkBytes });
    const recordedAt = opts.recordedAt ?? new Date().toISOString();
    const manifest: GitMirrorManifest = {
      schema: GIT_MIRROR_MANIFEST_SCHEMA,
      repoFullName: scope.repoFullName,
      org: scope.org,
      sourceOfTruth: 'github',
      bundleKind,
      parentManifestCid,
      headSha: currentState.headSha,
      defaultBranch: currentState.defaultBranch,
      refsDigest: currentState.refsDigest,
      baseRefs,
      bundleSha256: packed.bundleSha256,
      bundleBytes: packed.bundleBytes,
      carCid: packed.carCid,
      b2BackedOnly: true,
      r2Used: false,
      piiExcluded: true,
      recordedAt,
      optionalNekkoProjection: opts.nekkoProjection ?? defaultNekkoProjection(),
    };

    const encodedManifest = store.putManifest(manifest);
    store.putCar(packed.carCid, packed.carBytes);

    // Readback digest check before committing index state.
    const readbackCar = store.getCar(packed.carCid);
    unpackAndVerifyBundleFromCarV2(readbackCar, {
      carCid: packed.carCid,
      bundleSha256: packed.bundleSha256,
      bundleBytes: packed.bundleBytes,
    });
    store.getManifest(encodedManifest.cid);

    const history = prevEntry ? [...prevEntry.manifestHistory] : [];
    if (!history.includes(encodedManifest.cid)) history.push(encodedManifest.cid);

    index.repos[key] = {
      repoFullName: scope.repoFullName,
      org: scope.org,
      latestManifestCid: encodedManifest.cid,
      chainDepth: nextChainDepth,
      manifestHistory: history,
      lastRefNames: currentState.refs.map((r) => r.ref),
      integrityStatus: 'verified',
      lastVerifiedAt: recordedAt,
    };
    store.writeIndex(index);

    const bytesWritten = packed.carBytes.length + encodedManifest.bytes.length;
    const effectivePlan: MirrorPlan = {
      ...plan,
      action: bundleKind,
      parentManifestCid,
      baseRefs,
      nextChainDepth,
    };
    const receiptDigest = sha256Json({
      mode: 'execute',
      action: bundleKind,
      repoFullName: scope.repoFullName,
      manifestCid: encodedManifest.cid,
      carCid: packed.carCid,
      bundleSha256: packed.bundleSha256,
      bundleBytes: packed.bundleBytes,
      inputsDigest,
    });

    return {
      ok: true,
      mode: 'execute',
      repoFullName: scope.repoFullName,
      plan: effectivePlan,
      action: bundleKind,
      bytesWritten,
      manifestCid: encodedManifest.cid,
      carCid: packed.carCid,
      manifest: encodedManifest.manifest,
      b2BackedOnly: true,
      r2Used: false,
      piiExcluded: true,
      inputsDigest,
      receiptDigest,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export interface VerifyMirrorOptions {
  readonly storeDir: string;
  readonly repoFullName?: string;
  readonly manifestCid?: string;
  readonly restoreCheck?: boolean;
}

export interface VerifyMirrorResult {
  readonly ok: true;
  readonly repoFullName: string;
  readonly manifestCid: string;
  readonly chainLength: number;
  readonly headSha: string;
  readonly refsDigest: string;
  readonly restoreChecked: boolean;
  readonly totalBundleBytes: number;
  readonly manifestCids: readonly string[];
  readonly inputsDigest: string;
  readonly receiptDigest: string;
}

export function verifyMirrorRepo(opts: VerifyMirrorOptions): VerifyMirrorResult {
  const store = new LocalGitMirrorStore(opts.storeDir);
  const tipCid = resolveTipManifestCid(store, opts.repoFullName, opts.manifestCid);
  const chainEntries = store.getManifestChain(tipCid);
  const verifiedChain: { cid: string; manifest: GitMirrorManifest; bundleBytes: Uint8Array }[] = [];
  let totalBundleBytes = 0;

  for (const entry of chainEntries) {
    const carBytes = store.getCar(entry.manifest.carCid);
    const bundleBytes = unpackAndVerifyBundleFromCarV2(carBytes, {
      carCid: entry.manifest.carCid,
      bundleSha256: entry.manifest.bundleSha256,
      bundleBytes: entry.manifest.bundleBytes,
    });
    totalBundleBytes += bundleBytes.length;
    verifiedChain.push({ cid: entry.cid, manifest: entry.manifest, bundleBytes });
  }

  const restoreCheck = opts.restoreCheck !== false;
  if (restoreCheck) {
    const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yataverse-git-verify-'));
    try {
      applyBundleChainToBareRepo(path.join(scratchDir, 'repo.git'), verifiedChain);
    } finally {
      fs.rmSync(scratchDir, { recursive: true, force: true });
    }
  }

  const tip = verifiedChain[verifiedChain.length - 1].manifest;
  const manifestCids = verifiedChain.map((x) => x.cid);
  const inputsDigest = sha256Json({ manifestCid: tipCid, restoreCheck, manifestCids });
  const receiptDigest = sha256Json({
    ok: true,
    repoFullName: tip.repoFullName,
    manifestCid: tipCid,
    headSha: tip.headSha,
    refsDigest: tip.refsDigest,
    totalBundleBytes,
    restoreChecked: restoreCheck,
    inputsDigest,
  });

  return {
    ok: true,
    repoFullName: tip.repoFullName,
    manifestCid: tipCid,
    chainLength: verifiedChain.length,
    headSha: tip.headSha,
    refsDigest: tip.refsDigest,
    restoreChecked: restoreCheck,
    totalBundleBytes,
    manifestCids,
    inputsDigest,
    receiptDigest,
  };
}

export interface RestoreMirrorOptions {
  readonly storeDir: string;
  readonly targetDir: string;
  readonly repoFullName?: string;
  readonly manifestCid?: string;
  readonly execute?: boolean;
}

export interface RestoreMirrorResult {
  readonly ok: true;
  readonly mode: 'validate-only' | 'execute';
  readonly repoFullName: string;
  readonly manifestCid: string;
  readonly targetDir: string;
  readonly chainLength: number;
  readonly headSha: string;
  readonly defaultBranch: string;
  readonly refsDigest: string;
  readonly fsckVerified: true;
  readonly inputsDigest: string;
  readonly receiptDigest: string;
}

export function restoreMirrorRepo(opts: RestoreMirrorOptions): RestoreMirrorResult {
  const execute = opts.execute === true;
  const targetDir = path.resolve(opts.targetDir);
  if (!execute) {
    const verified = verifyMirrorRepo({
      storeDir: opts.storeDir,
      repoFullName: opts.repoFullName,
      manifestCid: opts.manifestCid,
      restoreCheck: true,
    });
    const store = new LocalGitMirrorStore(opts.storeDir);
    const tip = store.getManifest(verified.manifestCid).manifest;
    const inputsDigest = sha256Json({
      mode: 'validate-only',
      manifestCid: verified.manifestCid,
      targetDir,
    });
    const receiptDigest = sha256Json({
      mode: 'validate-only',
      verifiedReceipt: verified.receiptDigest,
      inputsDigest,
    });
    return {
      ok: true,
      mode: 'validate-only',
      repoFullName: verified.repoFullName,
      manifestCid: verified.manifestCid,
      targetDir,
      chainLength: verified.chainLength,
      headSha: verified.headSha,
      defaultBranch: tip.defaultBranch,
      refsDigest: verified.refsDigest,
      fsckVerified: true,
      inputsDigest,
      receiptDigest,
    };
  }

  if (fs.existsSync(targetDir) && fs.readdirSync(targetDir).length > 0) {
    fail('target-dir-not-empty', `refusing to restore into non-empty directory: ${targetDir}`);
  }
  const store = new LocalGitMirrorStore(opts.storeDir);
  const tipCid = resolveTipManifestCid(store, opts.repoFullName, opts.manifestCid);
  const chainEntries = store.getManifestChain(tipCid);
  const verifiedChain: { cid: string; manifest: GitMirrorManifest; bundleBytes: Uint8Array }[] = [];

  for (const entry of chainEntries) {
    const carBytes = store.getCar(entry.manifest.carCid);
    const bundleBytes = unpackAndVerifyBundleFromCarV2(carBytes, {
      carCid: entry.manifest.carCid,
      bundleSha256: entry.manifest.bundleSha256,
      bundleBytes: entry.manifest.bundleBytes,
    });
    verifiedChain.push({ cid: entry.cid, manifest: entry.manifest, bundleBytes });
  }

  const restored = applyBundleChainToBareRepo(targetDir, verifiedChain);
  const tip = verifiedChain[verifiedChain.length - 1].manifest;
  const inputsDigest = sha256Json({ mode: 'execute', manifestCid: tipCid, targetDir });
  const receiptDigest = sha256Json({
    mode: 'execute',
    repoFullName: tip.repoFullName,
    manifestCid: tipCid,
    headSha: restored.headSha,
    refsDigest: restored.refsDigest,
    inputsDigest,
  });

  return {
    ok: true,
    mode: 'execute',
    repoFullName: tip.repoFullName,
    manifestCid: tipCid,
    targetDir,
    chainLength: verifiedChain.length,
    headSha: restored.headSha,
    defaultBranch: tip.defaultBranch,
    refsDigest: restored.refsDigest,
    fsckVerified: true,
    inputsDigest,
    receiptDigest,
  };
}

// ── Read-Only Ontology SQL Projection ────────────────────────────────────────

export const GIT_MIRROR_OBJECT_TYPES = [
  {
    id: 'git_mirror_repos',
    name: 'Git Mirror Repository',
    key: ['id'],
    titleProperty: 'repoFullName',
    attributes: {
      repoFullName: 'string',
      org: 'string',
      sourceOfTruth: 'string',
      latestManifestCid: 'string',
      latestCarCid: 'string',
      latestBundleKind: 'string',
      headSha: 'string',
      defaultBranch: 'string',
      refsDigest: 'string',
      chainDepth: 'long',
      snapshotCount: 'long',
      totalBundleBytes: 'long',
      latestBundleBytes: 'long',
      integrityStatus: 'string',
      lastRecordedAt: 'string',
      nekkoRidStatus: 'string',
      nekkoRid: 'string',
      b2BackedOnly: 'boolean',
      r2Used: 'boolean',
      piiExcluded: 'boolean',
    },
  },
  {
    id: 'git_mirror_snapshots',
    name: 'Git Mirror Snapshot',
    key: ['id'],
    titleProperty: 'manifestCid',
    attributes: {
      manifestCid: 'string',
      repoFullName: 'string',
      org: 'string',
      sourceOfTruth: 'string',
      bundleKind: 'string',
      parentManifestCid: 'string',
      headSha: 'string',
      defaultBranch: 'string',
      refsDigest: 'string',
      bundleSha256: 'string',
      bundleBytes: 'long',
      carCid: 'string',
      integrityStatus: 'string',
      recordedAt: 'string',
      nekkoProtocol: 'string',
      nekkoRidStatus: 'string',
      nekkoRid: 'string',
      nekkoSigrefCid: 'string',
      b2BackedOnly: 'boolean',
      r2Used: 'boolean',
      piiExcluded: 'boolean',
    },
  },
] as const;

const ATTRS_BY_TYPE = new Map<string, readonly string[]>(
  GIT_MIRROR_OBJECT_TYPES.map((t) => [t.id, Object.keys(t.attributes)]),
);

function makeFact(type: 'git_mirror_repos' | 'git_mirror_snapshots', pk: string, props: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: `${type}:${pk}`,
    connectorId: `${GIT_MIRROR_ONTOLOGY_CONNECTOR}.${type}`,
  };
  for (const attr of ATTRS_BY_TYPE.get(type) ?? []) {
    out[attr] = props[attr] ?? null;
  }
  return out;
}

export const GIT_MIRROR_CANNED_QUERIES = Object.freeze({
  coverageSummary:
    'SELECT org, COUNT(*) AS repoCount, SUM(snapshotCount) AS snapshotCount, SUM(totalBundleBytes) AS totalBundleBytes FROM git_mirror_repos GROUP BY org ORDER BY org',
  totalBytes:
    'SELECT COUNT(*) AS snapshotCount, SUM(bundleBytes) AS totalBundleBytes, MIN(recordedAt) AS oldestRecordedAt, MAX(recordedAt) AS newestRecordedAt FROM git_mirror_snapshots',
  integrityStatus:
    'SELECT integrityStatus, COUNT(*) AS repoCount FROM git_mirror_repos GROUP BY integrityStatus ORDER BY integrityStatus',
  latestSnapshots:
    'SELECT repoFullName, org, latestBundleKind, headSha, latestManifestCid, latestCarCid, chainDepth, snapshotCount, totalBundleBytes, integrityStatus, lastRecordedAt, nekkoRidStatus FROM git_mirror_repos ORDER BY repoFullName',
});

export function staleReposQuery(cutoffIso: string): string {
  if (!isValidIsoTimestamp(cutoffIso)) {
    fail('invalid-cutoff-iso', `stale-before must be a UTC ISO-8601 timestamp, got ${cutoffIso}`);
  }
  return `SELECT repoFullName, org, lastRecordedAt, latestManifestCid, integrityStatus FROM git_mirror_repos WHERE lastRecordedAt < '${cutoffIso}' ORDER BY lastRecordedAt ASC, repoFullName ASC`;
}

export interface GitMirrorOntologySnapshotResult {
  readonly basisCid: string;
  readonly carBytes: Uint8Array;
  readonly repoCount: number;
  readonly snapshotCount: number;
  readonly snapshot: ReturnType<typeof verifyOntologySnapshot>;
}

export function buildGitMirrorOntologySnapshot(storeDir: string): GitMirrorOntologySnapshotResult {
  const store = new LocalGitMirrorStore(storeDir);
  const index = store.readIndex();
  const facts: Record<string, unknown>[] = [];
  let repoCount = 0;
  let snapshotCount = 0;

  const repoEntries = Object.values(index.repos).sort((a, b) =>
    a.repoFullName < b.repoFullName ? -1 : a.repoFullName > b.repoFullName ? 1 : 0,
  );

  for (const entry of repoEntries) {
    const historyCids = entry.manifestHistory.length > 0 ? entry.manifestHistory : [entry.latestManifestCid];
    let totalBundleBytes = 0;
    let latest: GitMirrorManifest | null = null;

    for (const cid of historyCids) {
      const decoded = store.getManifest(cid);
      const m = decoded.manifest;
      totalBundleBytes += m.bundleBytes;
      if (cid === entry.latestManifestCid) latest = m;
      facts.push(
        makeFact('git_mirror_snapshots', cid, {
          manifestCid: cid,
          repoFullName: m.repoFullName,
          org: m.org,
          sourceOfTruth: m.sourceOfTruth,
          bundleKind: m.bundleKind,
          parentManifestCid: m.parentManifestCid,
          headSha: m.headSha,
          defaultBranch: m.defaultBranch,
          refsDigest: m.refsDigest,
          bundleSha256: m.bundleSha256,
          bundleBytes: m.bundleBytes,
          carCid: m.carCid,
          integrityStatus: entry.integrityStatus,
          recordedAt: m.recordedAt,
          nekkoProtocol: m.optionalNekkoProjection.protocol,
          nekkoRidStatus: m.optionalNekkoProjection.ridStatus,
          nekkoRid: m.optionalNekkoProjection.rid,
          nekkoSigrefCid: m.optionalNekkoProjection.sigrefCid,
          b2BackedOnly: m.b2BackedOnly,
          r2Used: m.r2Used,
          piiExcluded: m.piiExcluded,
        }),
      );
      snapshotCount += 1;
    }

    if (!latest) latest = store.getManifest(entry.latestManifestCid).manifest;
    facts.push(
      makeFact('git_mirror_repos', entry.repoFullName, {
        repoFullName: latest.repoFullName,
        org: latest.org,
        sourceOfTruth: latest.sourceOfTruth,
        latestManifestCid: entry.latestManifestCid,
        latestCarCid: latest.carCid,
        latestBundleKind: latest.bundleKind,
        headSha: latest.headSha,
        defaultBranch: latest.defaultBranch,
        refsDigest: latest.refsDigest,
        chainDepth: entry.chainDepth,
        snapshotCount: historyCids.length,
        totalBundleBytes,
        latestBundleBytes: latest.bundleBytes,
        integrityStatus: entry.integrityStatus,
        lastRecordedAt: latest.recordedAt,
        nekkoRidStatus: latest.optionalNekkoProjection.ridStatus,
        nekkoRid: latest.optionalNekkoProjection.rid,
        b2BackedOnly: latest.b2BackedOnly,
        r2Used: latest.r2Used,
        piiExcluded: latest.piiExcluded,
      }),
    );
    repoCount += 1;
  }

  const snap = buildOntologySnapshot(
    {
      id: 'yataverse-git-mirror',
      includeDefaults: false,
      objectTypes: GIT_MIRROR_OBJECT_TYPES.map((t) => ({
        id: t.id,
        name: t.name,
        key: [...t.key],
        titleProperty: t.titleProperty,
        attributes: { ...t.attributes },
      })),
      connectors: GIT_MIRROR_OBJECT_TYPES.map((t) => ({
        id: `${GIT_MIRROR_ONTOLOGY_CONNECTOR}.${t.id}`,
        name: `Git Mirror ${t.name}`,
        objectType: t.id,
        status: 'implemented',
      })),
      facts,
    },
    { limits: WORKER_SNAPSHOT_LIMITS },
  );

  const v1 = parseCar(snap.carBytes, { maxBlocks: MAX_CAR_BLOCKS });
  const v1Blocks = v1.blocks.map((b) => {
    if (typeof b.cid !== 'string') fail('snapshot-car-block-invalid', 'expected string CIDv1 in ontology snapshot CAR');
    return { cid: b.cid, bytes: b.bytes };
  });
  const packed = packCarV2(v1.roots, v1Blocks);
  const verified = verifyOntologySnapshot(packed.archiveBytes, {
    limits: WORKER_SNAPSHOT_LIMITS,
    expectedBasisCid: snap.basisCid,
  });

  return {
    basisCid: snap.basisCid,
    carBytes: packed.archiveBytes,
    repoCount,
    snapshotCount,
    snapshot: verified,
  };
}

export function executeGitMirrorSql(
  snapshot: ReturnType<typeof verifyOntologySnapshot>,
  sql: string,
): { columns: string[]; rows: Record<string, unknown>[]; rowCount: number } {
  const res = executeSql(snapshot, sql, {
    hardLimits: GIT_MIRROR_SQL_LIMITS,
    limits: GIT_MIRROR_SQL_LIMITS,
  }) as { columns: string[]; rows: Record<string, unknown>[]; rowCount: number };
  return { columns: res.columns, rows: res.rows, rowCount: res.rowCount };
}

// ── Read-Only GitHub Org Inventory ───────────────────────────────────────────

export interface GitHubRepoMeta {
  readonly full_name: string;
  readonly archived?: boolean;
  readonly disabled?: boolean;
  readonly private?: boolean;
  readonly fork?: boolean;
  readonly size?: number;
  readonly pushed_at?: string | null;
}

export interface OrgInventorySummary {
  readonly org: string;
  readonly total: number;
  readonly active: number;
  readonly archived: number;
  readonly disabled: number;
  readonly privateCount: number;
  readonly publicCount: number;
  readonly forks: number;
  readonly eligible: number;
  readonly excluded: number;
  readonly excludedReasons: Record<string, number>;
  readonly totalApproxSizeKiB: number;
  readonly latestPushedAt: string | null;
}

export interface GitHubInventoryResult {
  readonly schema: typeof GIT_MIRROR_INVENTORY_SCHEMA;
  readonly ok: true;
  readonly mode: 'read-only-inventory';
  readonly sourceOfTruth: 'github';
  readonly observedAt: string;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly piiExcluded: true;
  readonly fullTextBytesHeld: 0;
  readonly orgs: readonly OrgInventorySummary[];
  readonly totals: {
    readonly total: number;
    readonly active: number;
    readonly archived: number;
    readonly disabled: number;
    readonly privateCount: number;
    readonly publicCount: number;
    readonly forks: number;
    readonly eligible: number;
    readonly excluded: number;
    readonly totalApproxSizeKiB: number;
  };
  readonly inputsDigest: string;
  readonly receiptDigest: string;
}

function defaultGhOrgFetcher(org: string): GitHubRepoMeta[] {
  const raw = execFileSync('gh', ['api', '--paginate', '--slurp', `orgs/${org}/repos?type=all&per_page=100`], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) fail('inventory-invalid-response', `unexpected response for org ${org}`);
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
    };
  });
}

export function collectGitHubOrgInventory(opts: {
  orgs?: readonly string[];
  optInOrgs?: readonly string[];
  observedAt?: string;
  fetcher?: (org: string) => readonly GitHubRepoMeta[];
} = {}): GitHubInventoryResult {
  const orgCheck = resolveAllowedOrgs(opts.optInOrgs ?? []);
  if (!orgCheck.ok) fail(orgCheck.code, orgCheck.reason);

  const requestedOrgs = (opts.orgs && opts.orgs.length > 0 ? opts.orgs : DEFAULT_ALLOWED_ORGS).map((o) =>
    o.trim().toLowerCase(),
  );
  for (const org of requestedOrgs) {
    if (!ORG_NAME_RE.test(org) || org.includes('..')) fail('scope-invalid-org', `invalid org name: ${org}`);
    if (FORBIDDEN_ORG_SUBSTRING_RE.test(org)) fail('scope-forbidden-org', `forbidden org: ${org}`);
    if (!orgCheck.allowedOrgs.includes(org)) {
      fail('scope-org-not-allowed', `org '${org}' is outside allowed inventory scope (${orgCheck.allowedOrgs.join(', ')})`);
    }
  }

  const fetcher = opts.fetcher ?? defaultGhOrgFetcher;
  const orgSummaries: OrgInventorySummary[] = [];
  const totals = {
    total: 0,
    active: 0,
    archived: 0,
    disabled: 0,
    privateCount: 0,
    publicCount: 0,
    forks: 0,
    eligible: 0,
    excluded: 0,
    totalApproxSizeKiB: 0,
  };

  for (const org of requestedOrgs) {
    const repos = fetcher(org);
    const excludedReasons: Record<string, number> = {};
    let active = 0;
    let archived = 0;
    let disabled = 0;
    let privateCount = 0;
    let publicCount = 0;
    let forks = 0;
    let eligible = 0;
    let excluded = 0;
    let totalApproxSizeKiB = 0;
    let latestPushedAt: string | null = null;

    for (const repo of repos) {
      const isArchived = repo.archived === true;
      const isDisabled = repo.disabled === true;
      if (!isArchived && !isDisabled) active += 1;
      if (isArchived) archived += 1;
      if (isDisabled) disabled += 1;
      if (repo.private === true) privateCount += 1;
      else publicCount += 1;
      if (repo.fork === true) forks += 1;
      const sz = typeof repo.size === 'number' && Number.isFinite(repo.size) ? Math.max(0, Math.floor(repo.size)) : 0;
      totalApproxSizeKiB += sz;
      if (repo.pushed_at && (!latestPushedAt || repo.pushed_at > latestPushedAt)) latestPushedAt = repo.pushed_at;

      const scope = validateMirrorScope({ repoFullName: repo.full_name, optInOrgs: opts.optInOrgs });
      if (!scope.ok) {
        excluded += 1;
        excludedReasons[scope.code] = (excludedReasons[scope.code] ?? 0) + 1;
      } else if (isDisabled) {
        excluded += 1;
        excludedReasons['repo-disabled'] = (excludedReasons['repo-disabled'] ?? 0) + 1;
      } else {
        eligible += 1;
      }
    }

    const summary: OrgInventorySummary = {
      org,
      total: repos.length,
      active,
      archived,
      disabled,
      privateCount,
      publicCount,
      forks,
      eligible,
      excluded,
      excludedReasons,
      totalApproxSizeKiB,
      latestPushedAt,
    };
    orgSummaries.push(summary);
    totals.total += summary.total;
    totals.active += summary.active;
    totals.archived += summary.archived;
    totals.disabled += summary.disabled;
    totals.privateCount += summary.privateCount;
    totals.publicCount += summary.publicCount;
    totals.forks += summary.forks;
    totals.eligible += summary.eligible;
    totals.excluded += summary.excluded;
    totals.totalApproxSizeKiB += summary.totalApproxSizeKiB;
  }

  const observedAt = opts.observedAt ?? new Date().toISOString();
  const inputsDigest = sha256Json({
    schema: GIT_MIRROR_INVENTORY_SCHEMA,
    orgs: requestedOrgs,
    optInOrgs: opts.optInOrgs ?? [],
  });
  const receiptDigest = sha256Json({
    schema: GIT_MIRROR_INVENTORY_SCHEMA,
    orgs: orgSummaries,
    totals,
    observedAt,
    inputsDigest,
  });

  return {
    schema: GIT_MIRROR_INVENTORY_SCHEMA,
    ok: true,
    mode: 'read-only-inventory',
    sourceOfTruth: 'github',
    observedAt,
    b2BackedOnly: true,
    r2Used: false,
    piiExcluded: true,
    fullTextBytesHeld: 0,
    orgs: orgSummaries,
    totals,
    inputsDigest,
    receiptDigest,
  };
}
