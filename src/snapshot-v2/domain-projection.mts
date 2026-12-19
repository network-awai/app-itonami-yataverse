// Pure runtime-neutral Row Group pruning metadata helpers, v1/v2 SQL class table
// aliasing, and unified 6-column domain attribute projection for `snapshot/v2`.
//
// Strictly ZERO `node:*` imports — 100% compatible with Node 22/24 and Cloudflare `workerd`.

import type { SqlArrowType } from '../ontology-sql-types.mts';
import {
  SnapshotV2Error,
  assertExactI64,
  decodeUtf8,
  encodeUtf8,
} from './codec.mts';

export const MAX_ROW_GROUP_CLASS_SET = 64;
export const MAX_ROW_GROUP_DOMAIN_SET = 64;
export const DEFAULT_BLOOM_BYTES = 32; // 256-bit compact Bloom filter
export const MIN_BLOOM_BYTES = 16; // 128-bit minimum supported Bloom filter

const BLOOM_SEED_1 = 0x811c9dc5;
const BLOOM_SEED_2 = 0x050c5d1f;
const FNV_PRIME_32 = 0x01000193;

// ── v1 / v2 Class <-> SQL Table Name Normalization ───────────────────────────

/**
 * Legacy v2 table mapper: strips optional leading `:`, drops namespace prefix up to `/`,
 * and replaces `.`, `/`, `-` with `_`. Preserves CamelCase/PascalCase casing for display
 * while SQL callers resolve case-insensitively (`hojintookijittai`).
 */
export function classToSqlTableName(entityClass: string): string {
  const trimmed = entityClass.startsWith(':') ? entityClass.slice(1) : entityClass;
  const slash = trimmed.indexOf('/');
  const local = slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
  return local.replace(/[./-]/g, '_');
}

/**
 * Convert CamelCase / PascalCase identifier into canonical v1 lowercase snake_case
 * (e.g., `HojinTookiJittai` -> `hojin_tooki_jittai`, `SekaiSeisaiShitei` -> `sekai_seisai_shitei`).
 */
export function pascalOrCamelToSnakeCase(name: string): string {
  return name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/__+/g, '_')
    .toLowerCase();
}

export function classToSnakeCaseTableName(entityClass: string): string {
  return pascalOrCamelToSnakeCase(classToSqlTableName(entityClass));
}

export function classMatchesSqlTableName(entityClass: string, tableNameLower: string): boolean {
  const target = tableNameLower.toLowerCase();
  return (
    classToSqlTableName(entityClass).toLowerCase() === target ||
    classToSnakeCaseTableName(entityClass) === target
  );
}

// ── 6 Unified Domain Attribute Columns ───────────────────────────────────────

export const DOMAIN_ATTRIBUTE_COLUMNS = [
  'entity_key',
  'country_iso2',
  'external_id',
  'parent_key',
  'cofog_code',
  'numeric_value',
] as const;

export type DomainAttributeColumnName = (typeof DOMAIN_ATTRIBUTE_COLUMNS)[number];

export const DOMAIN_ATTRIBUTE_COL_SET: ReadonlySet<string> = new Set(DOMAIN_ATTRIBUTE_COLUMNS);

export const DOMAIN_ATTRIBUTE_ARROW_TYPES: Readonly<Record<DomainAttributeColumnName, SqlArrowType>> = Object.freeze({
  entity_key: 'Utf8',
  country_iso2: 'Utf8',
  external_id: 'Utf8',
  parent_key: 'Utf8',
  cofog_code: 'Utf8',
  numeric_value: 'Int64',
});

export interface ProjectedDomainAttributes {
  entity_key: string | null;
  country_iso2: string | null;
  external_id: string | null;
  parent_key: string | null;
  cofog_code: string | null;
  numeric_value: bigint | null;
}

export interface DomainProjectionInput {
  readonly entityClass?: string | null;
  readonly name?: string | null;
  readonly domain?: string | null;
  readonly relPath?: string | null;
  readonly entityKey?: string | null;
  readonly countryIso2?: string | null;
  readonly externalId?: string | null;
  readonly parentKey?: string | null;
  readonly cofogCode?: string | null;
  readonly numericValue?: bigint | null;
}

export function extractCountryIso2FromDomain(domain: string): string | null {
  const trimmed = domain.trim();
  if (/^[A-Z]{2}$/.test(trimmed)) return trimmed;
  const suffixed = /^[a-z0-9_.-]+:([A-Z]{2})$/.exec(trimmed);
  return suffixed ? suffixed[1] : null;
}

export function extractCofogCodeFromDomain(domain: string): string | null {
  const m = /^bunrui-cofog:([0-9]+(?:\.[0-9]+)*)$/.exec(domain.trim());
  return m ? m[1] : null;
}

/**
 * Deterministically project the 6 unified domain attribute columns from an entity's
 * `rel_path` and `domain` (preserving any explicitly stored native values when provided).
 */
export function projectDomainAttributes(input: DomainProjectionInput): ProjectedDomainAttributes {
  const domain = typeof input.domain === 'string' ? input.domain.trim() : '';
  const relPath = typeof input.relPath === 'string' ? input.relPath.trim() : '';

  let entityKey: string | null = null;
  let externalId: string | null = null;
  let countryIso2: string | null = extractCountryIso2FromDomain(domain);
  const cofogCode: string | null = extractCofogCodeFromDomain(domain);

  let m: RegExpExecArray | null;
  if ((m = /^gleif\/lei2\/([^/]+)$/.exec(relPath)) || (m = /^wave67\/sekai-gleif-lei\/([^/]+)$/.exec(relPath))) {
    externalId = m[1];
    entityKey = `lei:${m[1]}`;
  } else if ((m = /^tooki\/hojin:jcn:([^/]+)$/.exec(relPath)) || (m = /(?:^|\/)hojin:jcn:([^/]+)$/.exec(relPath))) {
    externalId = m[1];
    entityKey = `jcn:${m[1]}`;
    countryIso2 = countryIso2 ?? 'JP';
  } else if ((m = /^sanctions\/([^/]+)\/(.+)$/.exec(relPath))) {
    externalId = m[2];
    entityKey = `sanction:${m[2]}`;
  } else if ((m = /^(ipv4|ipv6)\/(.+)$/.exec(relPath))) {
    externalId = m[2];
    entityKey = `${m[1]}:${m[2]}`;
  } else if ((m = /^asn\/(.+)$/.exec(relPath)) || (m = /^wave67\/sekai-rir-global-bgp-asn\/(.+)$/.exec(relPath))) {
    externalId = m[1];
    entityKey = `asn:${m[1].replace(/^AS/i, '')}`;
  } else if (
    (m = /^wave67\/sekai-sec-edgar-issuers\/([^/]+)$/.exec(relPath)) ||
    (m = /^(?:sec|edgar|sec-edgar)\/(?:cik|issuers|filings)\/([^/]+)$/.exec(relPath)) ||
    (m = /^cik\/(\d+)$/.exec(relPath))
  ) {
    externalId = m[1];
    entityKey = /^\d+$/.test(m[1]) ? `cik:${m[1]}` : `sec:${m[1]}`;
    countryIso2 = countryIso2 ?? 'US';
  } else if ((m = /^soshiki\/([A-Z]{2})\/(.+)$/.exec(relPath))) {
    externalId = m[2];
    entityKey = m[2];
    countryIso2 = countryIso2 ?? m[1];
  }

  return {
    entity_key: input.entityKey !== undefined ? input.entityKey : entityKey,
    country_iso2: input.countryIso2 !== undefined ? input.countryIso2 : countryIso2,
    external_id: input.externalId !== undefined ? input.externalId : externalId,
    parent_key: input.parentKey !== undefined ? input.parentKey : null,
    cofog_code: input.cofogCode !== undefined ? input.cofogCode : cofogCode,
    numeric_value: input.numericValue !== undefined ? input.numericValue : null,
  };
}

// ── Nullable Columnar Encoders / Decoders (for optional native domain cols) ─

export function packNullableUtf8Column(values: readonly (string | null | undefined)[]): Uint8Array {
  const n = values.length;
  const bitmapBytes = (n + 7) >> 3;
  const encoded: Array<Uint8Array | null> = new Array(n);
  const offsets = new Uint32Array(n + 1);
  let cursor = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v !== null && v !== undefined) {
      const b = encodeUtf8(v);
      encoded[i] = b;
      cursor += b.length;
    } else {
      encoded[i] = null;
    }
    offsets[i + 1] = cursor;
  }
  const headerLen = 4 + bitmapBytes + (n + 1) * 4;
  const out = new Uint8Array(headerLen + cursor);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, n, true);
  for (let i = 0; i < n; i++) {
    if (encoded[i] !== null) {
      out[4 + (i >> 3)] |= 1 << (i & 7);
    }
  }
  const offBase = 4 + bitmapBytes;
  for (let i = 0; i <= n; i++) {
    dv.setUint32(offBase + i * 4, offsets[i], true);
  }
  let pos = headerLen;
  for (let i = 0; i < n; i++) {
    const b = encoded[i];
    if (b) {
      out.set(b, pos);
      pos += b.length;
    }
  }
  return out;
}

export function unpackNullableUtf8Column(raw: Uint8Array): (string | null)[] {
  if (raw.length < 4) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-column', 'truncated nullable utf8 column header');
  }
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const n = dv.getUint32(0, true);
  const bitmapBytes = (n + 7) >> 3;
  const offBase = 4 + bitmapBytes;
  const dataBase = offBase + (n + 1) * 4;
  if (raw.length < dataBase) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-column', 'truncated nullable utf8 column offsets');
  }
  const out: (string | null)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const valid = (raw[4 + (i >> 3)] & (1 << (i & 7))) !== 0;
    if (!valid) {
      out[i] = null;
      continue;
    }
    const s = dv.getUint32(offBase + i * 4, true);
    const e = dv.getUint32(offBase + (i + 1) * 4, true);
    if (e < s || dataBase + e > raw.length) {
      throw new SnapshotV2Error(':snapshot-v2/invalid-column', 'invalid nullable utf8 offset bounds');
    }
    out[i] = decodeUtf8(raw.subarray(dataBase + s, dataBase + e));
  }
  return out;
}

export function packNullableI64Column(values: readonly (bigint | null | undefined)[]): Uint8Array {
  const n = values.length;
  const bitmapBytes = (n + 7) >> 3;
  const headerLen = 4 + bitmapBytes;
  const out = new Uint8Array(headerLen + n * 8);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, n, true);
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v !== null && v !== undefined) {
      out[4 + (i >> 3)] |= 1 << (i & 7);
      dv.setBigInt64(headerLen + i * 8, assertExactI64(v, 'nullable i64 column'), true);
    }
  }
  return out;
}

export function unpackNullableI64Column(raw: Uint8Array): (bigint | null)[] {
  if (raw.length < 4) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-column', 'truncated nullable i64 column header');
  }
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const n = dv.getUint32(0, true);
  const bitmapBytes = (n + 7) >> 3;
  const dataBase = 4 + bitmapBytes;
  if (raw.length < dataBase + n * 8) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-column', 'truncated nullable i64 column payload');
  }
  const out: (bigint | null)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const valid = (raw[4 + (i >> 3)] & (1 << (i & 7))) !== 0;
    out[i] = valid ? dv.getBigInt64(dataBase + i * 8, true) : null;
  }
  return out;
}

// ── Row Group Bloom Filters & Pruning Evaluation ─────────────────────────────

function fnv1a32Slice(bytes: Uint8Array, start: number, len: number, seed: number): number {
  let h = seed >>> 0;
  const end = start + len;
  for (let i = start; i < end; i++) {
    h ^= bytes[i];
    h = Math.imul(h, FNV_PRIME_32) >>> 0;
  }
  return h;
}

export function bloomAddBytes(
  bloom: Uint8Array,
  bytes: Uint8Array,
  start = 0,
  len = bytes.length - start,
): void {
  const bitCount = bloom.length * 8;
  if (bitCount === 0 || len <= 0) return;
  const h1 = fnv1a32Slice(bytes, start, len, BLOOM_SEED_1);
  const h2 = fnv1a32Slice(bytes, start, len, BLOOM_SEED_2);
  const b1 = h1 % bitCount;
  const b2 = h2 % bitCount;
  bloom[b1 >> 3] |= 1 << (b1 & 7);
  bloom[b2 >> 3] |= 1 << (b2 & 7);
}

export function bloomMayContainBytes(
  bloom: Uint8Array,
  bytes: Uint8Array,
  start = 0,
  len = bytes.length - start,
): boolean {
  const bitCount = bloom.length * 8;
  if (bitCount === 0 || len <= 0) return true;
  const h1 = fnv1a32Slice(bytes, start, len, BLOOM_SEED_1);
  const h2 = fnv1a32Slice(bytes, start, len, BLOOM_SEED_2);
  const b1 = h1 % bitCount;
  const b2 = h2 % bitCount;
  return (
    (bloom[b1 >> 3] & (1 << (b1 & 7))) !== 0 &&
    (bloom[b2 >> 3] & (1 << (b2 & 7))) !== 0
  );
}

export function bloomAddUtf8Trigrams(bloom: Uint8Array, text: string): void {
  if (!text) return;
  const utf8 = encodeUtf8(text.toLowerCase());
  for (let i = 0; i + 3 <= utf8.length; i++) {
    bloomAddBytes(bloom, utf8, i, 3);
  }
}

export function bloomMayContainAllTrigrams(bloom: Uint8Array, literalSubstring: string): boolean {
  if (literalSubstring.length < 3) return true;
  const utf8 = encodeUtf8(literalSubstring.toLowerCase());
  if (utf8.length < 3) return true;
  for (let i = 0; i + 3 <= utf8.length; i++) {
    if (!bloomMayContainBytes(bloom, utf8, i, 3)) return false;
  }
  return true;
}

export function bloomAddNormalizedKey(bloom: Uint8Array, key: string): void {
  const normalized = key.trim().toLowerCase();
  if (!normalized) return;
  const utf8 = encodeUtf8(normalized);
  bloomAddBytes(bloom, utf8, 0, utf8.length);
}

export function bloomMayContainNormalizedKey(bloom: Uint8Array, key: string): boolean {
  const normalized = key.trim().toLowerCase();
  if (!normalized) return true;
  const utf8 = encodeUtf8(normalized);
  return bloomMayContainBytes(bloom, utf8, 0, utf8.length);
}

const B64_LOOKUP = new Int8Array(128).fill(-1);
{
  const std = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < std.length; i++) B64_LOOKUP[std.charCodeAt(i)] = i;
  B64_LOOKUP['-'.charCodeAt(0)] = 62;
  B64_LOOKUP['_'.charCodeAt(0)] = 63;
}

function decodeBase64Neutral(input: string): Uint8Array | null {
  const clean = input.replace(/=+$/, '');
  if (!clean) return null;
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const val = code < 128 ? B64_LOOKUP[code] : -1;
    if (val < 0) return null;
    acc = (acc << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >>> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

export function decodeBloomBytes(raw: Uint8Array | string | undefined): Uint8Array | null {
  if (raw === undefined || raw === null) return null;
  if (raw instanceof Uint8Array) {
    return raw.length >= MIN_BLOOM_BYTES ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length >= MIN_BLOOM_BYTES * 2 && trimmed.length % 2 === 0) {
      const out = new Uint8Array(trimmed.length / 2);
      for (let i = 0; i < out.length; i++) {
        out[i] = Number.parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
      }
      return out;
    }
    const b64 = decodeBase64Neutral(trimmed);
    return b64 && b64.length >= MIN_BLOOM_BYTES ? b64 : null;
  }
  return null;
}

/**
 * Extract lowercased literal substrings of length >= 3 characters from a SQL LIKE/ILIKE
 * pattern, honoring optional single-character `escapeChar`.
 * Returns empty array for patterns lacking >= 3-char contiguous literals (e.g. `%a%`).
 */
export function extractLikeLiteralSubstrings(pattern: string, escapeChar?: string | null): string[] {
  const esc = typeof escapeChar === 'string' && escapeChar.length === 1 ? escapeChar : null;
  const segments: string[] = [];
  let current = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (esc !== null && ch === esc) {
      if (i + 1 >= pattern.length) {
        // Invalid trailing escape — fail safe (skip extraction).
        return [];
      }
      current += pattern[++i];
      continue;
    }
    if (ch === '%' || ch === '_') {
      if (current.length >= 3) segments.push(current.toLowerCase());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.length >= 3) segments.push(current.toLowerCase());
  const out: string[] = [];
  const seen = new Set<string>();
  for (const seg of segments) {
    if (encodeUtf8(seg).length < 3 || seen.has(seg)) continue;
    seen.add(seg);
    out.push(seg);
  }
  return out;
}

export interface RowGroupPruningMetadata {
  readonly classSet?: readonly string[];
  readonly domainSet?: readonly string[];
  readonly nameTrigramBloom?: Uint8Array | string;
  readonly externalIdBloom?: Uint8Array | string;
}

export interface RowGroupPruningFilter {
  readonly byteSizeRange?: { readonly lo: bigint; readonly hi: bigint } | null;
  readonly eidRange?: { readonly lo: bigint; readonly hi: bigint } | null;
  readonly classValues?: readonly string[] | null;
  readonly classTableName?: string | null;
  readonly domainValues?: readonly string[] | null;
  readonly nameTrigramSubstrings?: readonly string[];
  readonly externalIdGroups?: readonly (readonly string[])[];
}

export interface ColumnGroupPruningDescriptor extends RowGroupPruningMetadata {
  readonly min_eid: bigint;
  readonly max_eid: bigint;
  readonly min_byte_size: bigint;
  readonly max_byte_size: bigint;
}

/**
 * Fail-safe Row Group pruning evaluator.
 * Returns `true` ONLY when optional Row Group metadata definitively proves zero rows
 * in the group can satisfy the conjunctive filter predicates. Legacy Row Groups lacking
 * optional pruning fields NEVER return `true` from those metadata checks.
 */
export function shouldPruneColumnGroup(
  group: ColumnGroupPruningDescriptor,
  filter: RowGroupPruningFilter,
): boolean {
  if (
    filter.byteSizeRange &&
    (filter.byteSizeRange.lo >= filter.byteSizeRange.hi ||
      group.max_byte_size < filter.byteSizeRange.lo ||
      group.min_byte_size >= filter.byteSizeRange.hi)
  ) {
    return true;
  }
  if (
    filter.eidRange &&
    (filter.eidRange.lo >= filter.eidRange.hi ||
      group.max_eid < filter.eidRange.lo ||
      group.min_eid >= filter.eidRange.hi)
  ) {
    return true;
  }

  if (Array.isArray(group.classSet)) {
    const normalizedGroupClasses = group.classSet.map((c) => c.trim().toLowerCase());
    if (filter.classValues && filter.classValues.length > 0) {
      const hasAnyClass = filter.classValues.some((target) =>
        normalizedGroupClasses.includes(target.trim().toLowerCase()),
      );
      if (!hasAnyClass) return true;
    }
    if (filter.classTableName) {
      const hasTableMatch = group.classSet.some((cls) =>
        classMatchesSqlTableName(cls, filter.classTableName!),
      );
      if (!hasTableMatch) return true;
    }
  }

  if (filter.domainValues && filter.domainValues.length > 0 && Array.isArray(group.domainSet)) {
    const normalizedGroupDomains = new Set(group.domainSet.map((d) => d.trim().toLowerCase()));
    const hasAnyDomain = filter.domainValues.some((d) =>
      normalizedGroupDomains.has(d.trim().toLowerCase()),
    );
    if (!hasAnyDomain) return true;
  }

  if (filter.nameTrigramSubstrings && filter.nameTrigramSubstrings.length > 0) {
    const bloom = decodeBloomBytes(group.nameTrigramBloom);
    if (bloom) {
      for (const sub of filter.nameTrigramSubstrings) {
        if (!bloomMayContainAllTrigrams(bloom, sub)) return true;
      }
    }
  }

  if (filter.externalIdGroups && filter.externalIdGroups.length > 0) {
    const bloom = decodeBloomBytes(group.externalIdBloom);
    if (bloom) {
      for (const orKeys of filter.externalIdGroups) {
        if (orKeys.length === 0) continue;
        const anyMatch = orKeys.some((k) => bloomMayContainNormalizedKey(bloom, k));
        if (!anyMatch) return true;
      }
    }
  }

  return false;
}
