// Senzai Latent Entity Yataverse Ontology SQL Schema (codex:AWAI-4758 / parent AWAI-4756 / item:1663).
//
// Additive, fail-closed, B2-backed snapshot compatible (no Durable Objects, r2Used=false).
// Data != Authority: every latent entity hypothesis, indicator loading, candidate entity link,
// and lineage assertion is read-only hypothesis/proposal state. Auto-promotion to `observed`,
// verdict/accusation/PII fields, forced single primary keys, and non-L0 scale mixing are
// strictly rejected at validation time.
import { createHash } from 'node:crypto';
import { datasetSqlTable, type DatasetTable } from '../foundry-dataset-tables.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../ontology.mts';
import type { SqlTable } from '../osdk/sql-object-set-tables.mts';

// ── Constants & Fail-Closed Guardrails ───────────────────────────────────────

export const LATENT_ENTITY_SCHEMA_VERSION = 'awai.senzai.latent-entity.v1' as const;
export const LATENT_ENTITY_ONTOLOGY_ID = 'latent-entity' as const;
export const LATENT_ENTITY_ONTOLOGY_RID = 'ri.ontology.yataverse.ontology.latent-entity' as const;
export const LATENT_ENTITY_ALLOWED_SCALE_LEVEL = 'L0-earth-surface' as const;

export const LATENT_INDICATOR_KINDS = Object.freeze([
  'vehicle-production',
  'municipal-waste',
  'regional-population-delta',
  'disease-incidence',
] as const);

export const LATENT_DATA_ORIGINS = Object.freeze([
  'real-public-probe',
  'synthetic-contract-check',
] as const);

export const LATENT_EXTRACTION_METHODS = Object.freeze([
  'dynamic-factor',
  'residual-svd',
  'ripo-markov',
  'atg-tensor',
] as const);

export const LATENT_RELATION_KINDS = Object.freeze([
  'exchange',
  'similarity',
  'correlation',
  'causation',
  'authority',
] as const);

export const LATENT_TARGET_DOMAINS = Object.freeze([
  'chikyu-kukan',
  'iryo-chishiki',
  'hojin-chishiki',
  'kinyu-kessai',
  'shijo-chishiki',
  'industrial-isic',
] as const);

export const LATENT_TRANSITION_KINDS = Object.freeze([
  'persist',
  'split',
  'merge',
  'emerge',
  'dissolve',
] as const);

export const LATENT_ENTITY_TABLE_NAMES = Object.freeze([
  'ProxyObservationSeries',
  'LatentEntityHypothesis',
  'LatentIndicatorLoading',
  'LatentToEntityLink',
  'LatentLineageAssertion',
] as const);

export const LATENT_ENTITY_GUARDRAILS = Object.freeze({
  schemaVersion: LATENT_ENTITY_SCHEMA_VERSION,
  scaleLevel: LATENT_ENTITY_ALLOWED_SCALE_LEVEL,
  proposalOnly: true as const,
  grantsAuthority: false as const,
  dataEqualsAuthority: false as const,
  executionEnabled: false as const,
  epistemicStatus: 'hypothesis' as const,
  observedPromotion: 'forbidden' as const,
  verdictProhibited: true as const,
  singlePrimaryKeyForced: false as const,
  piiExcluded: true as const,
  fullTextBytesHeld: 0 as const,
  b2Compatible: true as const,
  durableObjectsUsed: false as const,
  r2Used: false as const,
});

export const LATENT_FORBIDDEN_VERDICT_FIELDS = Object.freeze([
  'verdict',
  'guilt',
  'guiltScore',
  'accusationScore',
  'fraudScore',
  'fraudConfirmed',
  'culpability',
  'criminalIntent',
  'malfeasanceScore',
  'intentVerdict',
  'liabilityScore',
  'sanctionDecision',
  'prosecutionScore',
] as const);

export const LATENT_FORBIDDEN_PII_FIELDS = Object.freeze([
  'email',
  'emailAddress',
  'phone',
  'phoneNumber',
  'mobileNumber',
  'ssn',
  'socialSecurityNumber',
  'myNumber',
  'myNumberCard',
  'nationalId',
  'passportNumber',
  'streetAddress',
  'homeAddress',
  'fullName',
  'patientName',
  'personName',
  'birthDate',
  'dateOfBirth',
  'ipAddress',
  'creditCard',
  'bankAccount',
  'pii',
  'personalData',
  'piiPayload',
] as const);

const FORBIDDEN_VERDICT_KEY_SET = new Set<string>(LATENT_FORBIDDEN_VERDICT_FIELDS.map((k) => k.toLowerCase()));
const FORBIDDEN_VERDICT_REGEX = /verdict|guilt|accusation|fraud|culpab|malfeasance|indict|prosecut/i;
const FORBIDDEN_PII_KEY_SET = new Set<string>(LATENT_FORBIDDEN_PII_FIELDS.map((k) => k.toLowerCase()));
const FORBIDDEN_PII_REGEX = /(?:^|[_-])(?:email|phone|mobile|ssn|mynumber|passport|patient|birthdate|dob|bankaccount|creditcard|personaldata|piipayload)(?:$|[_-])/i;

const SHA256_REGEX = /^(?:sha256:)?[0-9a-f]{64}$/i;
const ISO3_REGEX = /^[A-Z]{3}$/;
const ISO_TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const CONNECTOR_ID_REGEX = /^[a-zA-Z][a-zA-Z0-9._/-]{0,127}$/;

// ── Core Types ───────────────────────────────────────────────────────────────

export type LatentIndicatorKind = (typeof LATENT_INDICATOR_KINDS)[number];
export type LatentDataOrigin = (typeof LATENT_DATA_ORIGINS)[number];
export type LatentExtractionMethod = (typeof LATENT_EXTRACTION_METHODS)[number];
export type LatentRelationKind = (typeof LATENT_RELATION_KINDS)[number];
export type LatentTargetDomain = (typeof LATENT_TARGET_DOMAINS)[number];
export type LatentTransitionKind = (typeof LATENT_TRANSITION_KINDS)[number];
export type LatentEntityTableName = (typeof LATENT_ENTITY_TABLE_NAMES)[number];

/** L0 Earth-surface coordinate reference compatible with GlobeView / Object View / Vertex What-if. */
export interface LatentGeoRef {
  lat: number;
  lon: number;
  areaCode: string;
  label: string;
}

export interface ProxyObservationSeries {
  seriesId: string;
  areaCode: string;
  countryIso3: string;
  indicatorKind: LatentIndicatorKind;
  unit: string;
  /** Unmeasured observations stay null; never coerce null to 0. */
  value: number | null;
  validFrom: string;
  validTo: string;
  recordedAt: string;
  sourceUrl: string;
  sourceLicense: string;
  sha256Digest: string;
  dataOrigin: LatentDataOrigin;
  source: string;
}

export interface LatentEntityHypothesis {
  latentId: string;
  label: string;
  domainSummary: string;
  scaleLevel: typeof LATENT_ENTITY_ALLOWED_SCALE_LEVEL;
  validFrom: string;
  validTo: string;
  recordedAt: string;
  geoRefs: readonly LatentGeoRef[];
  extractionMethod: LatentExtractionMethod;
  relationKind: LatentRelationKind;
  confidence: number | null;
  falsifiersJson: string;
  epistemicStatus: 'hypothesis';
  observedPromotion: 'forbidden';
  verdictProhibited: true;
  proposalOnly: true;
  grantsAuthority: false;
  dataEqualsAuthority: false;
  executionEnabled?: false;
  piiExcluded: true;
  fullTextBytesHeld: 0;
  inputsDigest: string;
  source: string;
}

export interface LatentIndicatorLoading {
  loadingId: string;
  latentId: string;
  seriesId: string;
  indicatorKind: LatentIndicatorKind;
  lagPeriods: number;
  weight: number;
  explainedVarianceShare: number | null;
  validFrom: string;
  validTo: string;
  source: string;
}

export interface LatentToEntityLink {
  linkId: string;
  latentId: string;
  targetDomain: LatentTargetDomain;
  targetEntityId: string;
  relationKind: LatentRelationKind;
  epistemicStatus: 'hypothesis';
  observedPromotion: 'forbidden';
  promptSha256: string | null;
  evidenceDigest: string;
  source: string;
}

export interface LatentLineageAssertion {
  lineageId: string;
  fromLatentId: string;
  toLatentId: string;
  transitionKind: LatentTransitionKind;
  windowFrom: string;
  windowTo: string;
  coassignmentScore: number | null;
  singlePrimaryKeyForced: false;
  source: string;
}

export interface LatentEntityBundle {
  proxySeries: readonly ProxyObservationSeries[];
  hypotheses: readonly LatentEntityHypothesis[];
  loadings: readonly LatentIndicatorLoading[];
  entityLinks: readonly LatentToEntityLink[];
  lineageAssertions: readonly LatentLineageAssertion[];
}

export interface ValidationIssue {
  code: string;
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; value: T; issues: [] }
  | { ok: false; issues: ValidationIssue[] };

export interface LatentColumnDef {
  name: string;
  type: 'string' | 'double' | 'integer' | 'boolean' | 'timestamp';
}

export interface LatentRelationSpec {
  apiName: string;
  sourceObjectType: LatentEntityTableName;
  sourceRelationApiName: string;
  targetObjectType: LatentEntityTableName;
  targetRelationApiName: string;
  backingObjectType: LatentEntityTableName;
  sourceKeyColumn: string;
  targetKeyColumn: string;
}

// ── Deterministic Canonical JSON & Hashing ───────────────────────────────────

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => canonicalizeValue(item));
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    if (record[key] !== undefined) {
      sorted[key] = canonicalizeValue(record[key]);
    }
  }
  return sorted;
}

export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

export function sha256Prefixed(input: string | Uint8Array): string {
  return `sha256:${sha256Hex(input)}`;
}

// ── Fail-Closed Helpers ──────────────────────────────────────────────────────

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isBlockedIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a > 255 || b > 255 || Number(m[3]) > 255 || Number(m[4]) > 255) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isBlockedIpv6(rawHost: string): boolean {
  const host = rawHost.startsWith('[') && rawHost.endsWith(']')
    ? rawHost.slice(1, -1).toLowerCase()
    : rawHost.toLowerCase();
  if (!host.includes(':')) return false;
  if (host === '::' || host === '::1') return true;
  if (host.startsWith('fc') || host.startsWith('fd')) return true;
  if (/^fe[89ab]/.test(host)) return true;
  if (host.startsWith('::ffff:')) {
    const mapped = host.slice('::ffff:'.length);
    if (isBlockedIpv4(mapped)) return true;
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1], 16);
      const lo = Number.parseInt(hexMatch[2], 16);
      const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      if (isBlockedIpv4(dotted)) return true;
    }
  }
  return false;
}

/** Rejects non-HTTPS, credentials, SSRF/private/loopback/metadata IPs, and *.gftd.* hosts. */
export function validatePublicHttpsUrl(rawUrl: string): ValidationIssue | null {
  if (!isNonEmptyString(rawUrl)) {
    return { code: 'invalid-url', path: 'sourceUrl', message: 'sourceUrl must be a non-empty HTTPS string' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { code: 'invalid-url', path: 'sourceUrl', message: `malformed URL: ${rawUrl}` };
  }
  if (parsed.protocol !== 'https:') {
    return { code: 'non-https-url', path: 'sourceUrl', message: `HTTPS required, got ${parsed.protocol}` };
  }
  if (parsed.username || parsed.password) {
    return { code: 'url-credentials-forbidden', path: 'sourceUrl', message: 'URL credentials are forbidden' };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) {
    return { code: 'invalid-url-host', path: 'sourceUrl', message: 'URL hostname is empty' };
  }
  if (
    host === 'localhost'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.internal')
  ) {
    return { code: 'ssrf-blocked-host', path: 'sourceUrl', message: `blocked internal hostname: ${host}` };
  }
  if (/(^|\.)gftd\./.test(host)) {
    return { code: 'scope-excluded-host', path: 'sourceUrl', message: `blocked *.gftd.* host: ${host}` };
  }
  if (isBlockedIpv4(host) || isBlockedIpv6(host)) {
    return { code: 'ssrf-blocked-ip', path: 'sourceUrl', message: `blocked private/loopback/metadata IP: ${host}` };
  }
  return null;
}

/** Recursively scans object keys for forbidden verdict/guilt/fraud or PII fields. */
export function assertNoForbiddenVerdictOrPiiFields(value: unknown, pathPrefix = '$'): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const visit = (node: unknown, currentPath: string, depth: number): void => {
    if (depth > 16 || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        visit(node[i], `${currentPath}[${i}]`, depth + 1);
      }
      return;
    }
    const obj = node as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      const nextPath = `${currentPath}.${key}`;
      const lower = key.toLowerCase();
      if (key !== 'verdictProhibited' && (FORBIDDEN_VERDICT_KEY_SET.has(lower) || FORBIDDEN_VERDICT_REGEX.test(key))) {
        issues.push({
          code: 'forbidden-verdict-field',
          path: nextPath,
          message: `forbidden verdict/guilt/accusation field "${key}" is not allowed in Senzai latent-entity records`,
        });
      }
      if (key !== 'piiExcluded' && (FORBIDDEN_PII_KEY_SET.has(lower) || FORBIDDEN_PII_REGEX.test(key))) {
        issues.push({
          code: 'forbidden-pii-field',
          path: nextPath,
          message: `forbidden PII field "${key}" is not allowed in Senzai latent-entity records`,
        });
      }
      visit(obj[key], nextPath, depth + 1);
    }
  };
  visit(value, pathPrefix, 0);
  return issues;
}

/** Parses falsifiersJson and requires a non-empty JSON array of non-empty trimmed strings. */
export function validateFalsifiersJson(
  raw: unknown,
  path = 'falsifiersJson',
): { ok: true; items: string[]; issue: null } | { ok: false; items: []; issue: ValidationIssue } {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return {
      ok: false,
      items: [],
      issue: { code: 'empty-falsifiers', path, message: 'falsifiersJson must be a non-empty JSON array string' },
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      items: [],
      issue: { code: 'invalid-falsifiers-json', path, message: 'falsifiersJson must be valid JSON' },
    };
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return {
      ok: false,
      items: [],
      issue: { code: 'empty-falsifiers', path, message: 'falsifiersJson must contain at least one falsifier' },
    };
  }
  const items: string[] = [];
  for (let i = 0; i < parsed.length; i += 1) {
    if (!isNonEmptyString(parsed[i])) {
      return {
        ok: false,
        items: [],
        issue: { code: 'invalid-falsifier-entry', path: `${path}[${i}]`, message: 'each falsifier must be a non-empty string' },
      };
    }
    items.push(parsed[i].trim());
  }
  return { ok: true, items, issue: null };
}

function validateCommonGuardrailOverrides(record: Record<string, unknown>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  issues.push(...assertNoForbiddenVerdictOrPiiFields(record));

  if (record.proposalOnly !== undefined && record.proposalOnly !== true) {
    issues.push({ code: 'proposal-only-required', path: 'proposalOnly', message: 'proposalOnly must be true when present' });
  }
  if (record.grantsAuthority !== undefined && record.grantsAuthority !== false) {
    issues.push({ code: 'grants-authority-forbidden', path: 'grantsAuthority', message: 'grantsAuthority must be false when present' });
  }
  if (record.dataEqualsAuthority !== undefined && record.dataEqualsAuthority !== false) {
    issues.push({ code: 'data-equals-authority-forbidden', path: 'dataEqualsAuthority', message: 'dataEqualsAuthority must be false when present' });
  }
  if (record.executionEnabled !== undefined && record.executionEnabled !== false) {
    issues.push({ code: 'execution-enabled-forbidden', path: 'executionEnabled', message: 'executionEnabled must be false when present' });
  }
  if (record.verdictProhibited !== undefined && record.verdictProhibited !== true) {
    issues.push({ code: 'verdict-prohibited-required', path: 'verdictProhibited', message: 'verdictProhibited must be true when present' });
  }
  if (record.piiExcluded !== undefined && record.piiExcluded !== true) {
    issues.push({ code: 'pii-excluded-required', path: 'piiExcluded', message: 'piiExcluded must be true when present' });
  }
  if (record.fullTextBytesHeld !== undefined && record.fullTextBytesHeld !== 0) {
    issues.push({ code: 'full-text-bytes-forbidden', path: 'fullTextBytesHeld', message: 'fullTextBytesHeld must be 0' });
  }
  if (record.r2Used !== undefined && record.r2Used !== false) {
    issues.push({ code: 'r2-used-forbidden', path: 'r2Used', message: 'r2Used must be false (Backblaze B2 only)' });
  }
  if (record.durableObjectsUsed !== undefined && record.durableObjectsUsed !== false) {
    issues.push({ code: 'durable-objects-forbidden', path: 'durableObjectsUsed', message: 'durableObjectsUsed must be false' });
  }
  if (record.scaleLevel !== undefined && record.scaleLevel !== LATENT_ENTITY_ALLOWED_SCALE_LEVEL) {
    issues.push({
      code: 'invalid-scale-level',
      path: 'scaleLevel',
      message: `scaleLevel must be "${LATENT_ENTITY_ALLOWED_SCALE_LEVEL}" (L1-L4 mixing forbidden)`,
    });
  }
  return issues;
}

function checkRequiredStrings(record: Record<string, unknown>, keys: readonly string[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const key of keys) {
    if (!isNonEmptyString(record[key])) {
      issues.push({ code: 'missing-required-string', path: key, message: `${key} must be a non-empty string` });
    }
  }
  return issues;
}

function checkIsoTimestamp(record: Record<string, unknown>, key: string): ValidationIssue[] {
  const v = record[key];
  if (typeof v !== 'string' || !ISO_TIMESTAMP_REGEX.test(v)) {
    return [{ code: 'invalid-timestamp', path: key, message: `${key} must be an ISO-8601 UTC timestamp` }];
  }
  return [];
}

function checkTimeWindow(record: Record<string, unknown>, fromKey: string, toKey: string): ValidationIssue[] {
  const fromIssues = checkIsoTimestamp(record, fromKey);
  const toIssues = checkIsoTimestamp(record, toKey);
  const issues = [...fromIssues, ...toIssues];
  if (fromIssues.length === 0 && toIssues.length === 0) {
    const fromMs = Date.parse(String(record[fromKey]));
    const toMs = Date.parse(String(record[toKey]));
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs > toMs) {
      issues.push({ code: 'invalid-time-window', path: toKey, message: `${fromKey} must be <= ${toKey}` });
    }
  }
  return issues;
}

function checkSha256Field(record: Record<string, unknown>, key: string, nullable = false): ValidationIssue[] {
  const v = record[key];
  if (nullable && v === null) return [];
  if (typeof v !== 'string' || !SHA256_REGEX.test(v)) {
    return [{
      code: 'invalid-sha256-digest',
      path: key,
      message: `${key} must be a 64-hex sha256 digest (optional sha256: prefix)${nullable ? ' or null' : ''}`,
    }];
  }
  return [];
}

function checkSourceTag(record: Record<string, unknown>): ValidationIssue[] {
  const v = record.source;
  if (typeof v !== 'string' || !CONNECTOR_ID_REGEX.test(v)) {
    return [{ code: 'invalid-source-tag', path: 'source', message: 'source must match connector ID pattern [a-zA-Z][a-zA-Z0-9._/-]{0,127}' }];
  }
  return [];
}

function validateGeoRefs(geoRefs: unknown, path = 'geoRefs'): ValidationIssue[] {
  if (!Array.isArray(geoRefs) || geoRefs.length === 0) {
    return [{ code: 'missing-geo-refs', path, message: 'geoRefs must be a non-empty array of L0 earth-surface refs' }];
  }
  const issues: ValidationIssue[] = [];
  for (let i = 0; i < geoRefs.length; i += 1) {
    const ref = geoRefs[i];
    const itemPath = `${path}[${i}]`;
    if (!isPlainRecord(ref)) {
      issues.push({ code: 'invalid-geo-ref', path: itemPath, message: 'geoRef must be an object' });
      continue;
    }
    if (!isFiniteNumber(ref.lat) || ref.lat < -90 || ref.lat > 90) {
      issues.push({ code: 'invalid-geo-lat', path: `${itemPath}.lat`, message: 'lat must be a finite number in [-90, 90]' });
    }
    if (!isFiniteNumber(ref.lon) || ref.lon < -180 || ref.lon > 180) {
      issues.push({ code: 'invalid-geo-lon', path: `${itemPath}.lon`, message: 'lon must be a finite number in [-180, 180]' });
    }
    if (!isNonEmptyString(ref.areaCode)) {
      issues.push({ code: 'invalid-geo-area-code', path: `${itemPath}.areaCode`, message: 'areaCode must be a non-empty string' });
    }
    if (!isNonEmptyString(ref.label)) {
      issues.push({ code: 'invalid-geo-label', path: `${itemPath}.label`, message: 'label must be a non-empty string' });
    }
  }
  return issues;
}

function checkNullableFiniteNumber(record: Record<string, unknown>, key: string): ValidationIssue[] {
  const v = record[key];
  if (v === null) return [];
  if (!isFiniteNumber(v)) {
    return [{ code: 'invalid-nullable-number', path: key, message: `${key} must be a finite number or null (unmeasured)` }];
  }
  return [];
}

function checkResult<T>(value: unknown, issues: ValidationIssue[]): ValidationResult<T> {
  return issues.length === 0 ? { ok: true, value: value as T, issues: [] } : { ok: false, issues };
}

// ── Individual ObjectType Validators ─────────────────────────────────────────

export function validateProxyObservationSeries(value: unknown): ValidationResult<ProxyObservationSeries> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'ProxyObservationSeries must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateCommonGuardrailOverrides(value),
    ...checkRequiredStrings(value, ['seriesId', 'areaCode', 'unit', 'sourceLicense']),
    ...checkTimeWindow(value, 'validFrom', 'validTo'),
    ...checkIsoTimestamp(value, 'recordedAt'),
    ...checkSha256Field(value, 'sha256Digest'),
    ...checkSourceTag(value),
    ...checkNullableFiniteNumber(value, 'value'),
  ];
  if (typeof value.countryIso3 !== 'string' || !ISO3_REGEX.test(value.countryIso3)) {
    issues.push({ code: 'invalid-country-iso3', path: 'countryIso3', message: 'countryIso3 must be 3 uppercase ASCII letters' });
  }
  if (!LATENT_INDICATOR_KINDS.includes(value.indicatorKind as LatentIndicatorKind)) {
    issues.push({ code: 'invalid-indicator-kind', path: 'indicatorKind', message: `indicatorKind must be one of ${LATENT_INDICATOR_KINDS.join(', ')}` });
  }
  if (!LATENT_DATA_ORIGINS.includes(value.dataOrigin as LatentDataOrigin)) {
    issues.push({ code: 'invalid-data-origin', path: 'dataOrigin', message: `dataOrigin must be one of ${LATENT_DATA_ORIGINS.join(', ')}` });
  }
  const urlIssue = validatePublicHttpsUrl(typeof value.sourceUrl === 'string' ? value.sourceUrl : '');
  if (urlIssue) issues.push(urlIssue);
  return checkResult<ProxyObservationSeries>(value, issues);
}

export function validateLatentEntityHypothesis(value: unknown): ValidationResult<LatentEntityHypothesis> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'LatentEntityHypothesis must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateCommonGuardrailOverrides(value),
    ...checkRequiredStrings(value, ['latentId', 'label', 'domainSummary']),
    ...checkTimeWindow(value, 'validFrom', 'validTo'),
    ...checkIsoTimestamp(value, 'recordedAt'),
    ...validateGeoRefs(value.geoRefs, 'geoRefs'),
    ...checkSha256Field(value, 'inputsDigest'),
    ...checkSourceTag(value),
    ...checkNullableFiniteNumber(value, 'confidence'),
  ];
  if (value.scaleLevel !== LATENT_ENTITY_ALLOWED_SCALE_LEVEL) {
    issues.push({
      code: 'invalid-scale-level',
      path: 'scaleLevel',
      message: `scaleLevel must be "${LATENT_ENTITY_ALLOWED_SCALE_LEVEL}"`,
    });
  }
  if (!LATENT_EXTRACTION_METHODS.includes(value.extractionMethod as LatentExtractionMethod)) {
    issues.push({ code: 'invalid-extraction-method', path: 'extractionMethod', message: `extractionMethod must be one of ${LATENT_EXTRACTION_METHODS.join(', ')}` });
  }
  if (!LATENT_RELATION_KINDS.includes(value.relationKind as LatentRelationKind)) {
    issues.push({ code: 'invalid-relation-kind', path: 'relationKind', message: `relationKind must be one of ${LATENT_RELATION_KINDS.join(', ')}` });
  }
  if (isFiniteNumber(value.confidence) && (value.confidence < 0 || value.confidence > 1)) {
    issues.push({ code: 'invalid-confidence-range', path: 'confidence', message: 'confidence must be within [0, 1] or null' });
  }
  const falsifiers = validateFalsifiersJson(value.falsifiersJson, 'falsifiersJson');
  if (!falsifiers.ok) issues.push(falsifiers.issue);

  if (value.epistemicStatus !== 'hypothesis') {
    issues.push({ code: 'observed-promotion-forbidden', path: 'epistemicStatus', message: 'epistemicStatus must remain "hypothesis" (observed auto-promotion forbidden)' });
  }
  if (value.observedPromotion !== 'forbidden') {
    issues.push({ code: 'observed-promotion-forbidden', path: 'observedPromotion', message: 'observedPromotion must be "forbidden"' });
  }
  if (value.verdictProhibited !== true) {
    issues.push({ code: 'verdict-prohibited-required', path: 'verdictProhibited', message: 'verdictProhibited must be true' });
  }
  if (value.proposalOnly !== true) {
    issues.push({ code: 'proposal-only-required', path: 'proposalOnly', message: 'proposalOnly must be true' });
  }
  if (value.grantsAuthority !== false) {
    issues.push({ code: 'grants-authority-forbidden', path: 'grantsAuthority', message: 'grantsAuthority must be false' });
  }
  if (value.dataEqualsAuthority !== false) {
    issues.push({ code: 'data-equals-authority-forbidden', path: 'dataEqualsAuthority', message: 'dataEqualsAuthority must be false' });
  }
  if (value.piiExcluded !== true) {
    issues.push({ code: 'pii-excluded-required', path: 'piiExcluded', message: 'piiExcluded must be true' });
  }
  if (value.fullTextBytesHeld !== 0) {
    issues.push({ code: 'full-text-bytes-forbidden', path: 'fullTextBytesHeld', message: 'fullTextBytesHeld must be 0' });
  }
  return checkResult<LatentEntityHypothesis>(value, issues);
}

export function validateLatentIndicatorLoading(value: unknown): ValidationResult<LatentIndicatorLoading> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'LatentIndicatorLoading must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateCommonGuardrailOverrides(value),
    ...checkRequiredStrings(value, ['loadingId', 'latentId', 'seriesId']),
    ...checkTimeWindow(value, 'validFrom', 'validTo'),
    ...checkSourceTag(value),
    ...checkNullableFiniteNumber(value, 'explainedVarianceShare'),
  ];
  if (!LATENT_INDICATOR_KINDS.includes(value.indicatorKind as LatentIndicatorKind)) {
    issues.push({ code: 'invalid-indicator-kind', path: 'indicatorKind', message: `indicatorKind must be one of ${LATENT_INDICATOR_KINDS.join(', ')}` });
  }
  if (typeof value.lagPeriods !== 'number' || !Number.isInteger(value.lagPeriods)) {
    issues.push({ code: 'invalid-lag-periods', path: 'lagPeriods', message: 'lagPeriods must be an integer' });
  }
  if (!isFiniteNumber(value.weight)) {
    issues.push({ code: 'invalid-weight', path: 'weight', message: 'weight must be a finite number' });
  }
  if (isFiniteNumber(value.explainedVarianceShare) && (value.explainedVarianceShare < 0 || value.explainedVarianceShare > 1)) {
    issues.push({ code: 'invalid-explained-variance', path: 'explainedVarianceShare', message: 'explainedVarianceShare must be in [0, 1] or null' });
  }
  return checkResult<LatentIndicatorLoading>(value, issues);
}

export function validateLatentToEntityLink(value: unknown): ValidationResult<LatentToEntityLink> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'LatentToEntityLink must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateCommonGuardrailOverrides(value),
    ...checkRequiredStrings(value, ['linkId', 'latentId', 'targetEntityId']),
    ...checkSha256Field(value, 'promptSha256', true),
    ...checkSha256Field(value, 'evidenceDigest', false),
    ...checkSourceTag(value),
  ];
  if (!LATENT_TARGET_DOMAINS.includes(value.targetDomain as LatentTargetDomain)) {
    issues.push({ code: 'invalid-target-domain', path: 'targetDomain', message: `targetDomain must be one of ${LATENT_TARGET_DOMAINS.join(', ')}` });
  }
  if (!LATENT_RELATION_KINDS.includes(value.relationKind as LatentRelationKind)) {
    issues.push({ code: 'invalid-relation-kind', path: 'relationKind', message: `relationKind must be one of ${LATENT_RELATION_KINDS.join(', ')}` });
  }
  if (value.epistemicStatus !== 'hypothesis') {
    issues.push({ code: 'observed-promotion-forbidden', path: 'epistemicStatus', message: 'epistemicStatus must remain "hypothesis" (observed auto-promotion forbidden)' });
  }
  if (value.observedPromotion !== 'forbidden') {
    issues.push({ code: 'observed-promotion-forbidden', path: 'observedPromotion', message: 'observedPromotion must be "forbidden"' });
  }
  return checkResult<LatentToEntityLink>(value, issues);
}

export function validateLatentLineageAssertion(value: unknown): ValidationResult<LatentLineageAssertion> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'LatentLineageAssertion must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateCommonGuardrailOverrides(value),
    ...checkRequiredStrings(value, ['lineageId', 'fromLatentId', 'toLatentId']),
    ...checkTimeWindow(value, 'windowFrom', 'windowTo'),
    ...checkSourceTag(value),
    ...checkNullableFiniteNumber(value, 'coassignmentScore'),
  ];
  if (!LATENT_TRANSITION_KINDS.includes(value.transitionKind as LatentTransitionKind)) {
    issues.push({ code: 'invalid-transition-kind', path: 'transitionKind', message: `transitionKind must be one of ${LATENT_TRANSITION_KINDS.join(', ')}` });
  }
  if (isFiniteNumber(value.coassignmentScore) && (value.coassignmentScore < 0 || value.coassignmentScore > 1)) {
    issues.push({ code: 'invalid-coassignment-score', path: 'coassignmentScore', message: 'coassignmentScore must be in [0, 1] or null' });
  }
  if (value.singlePrimaryKeyForced !== false) {
    issues.push({ code: 'single-primary-key-forbidden', path: 'singlePrimaryKeyForced', message: 'singlePrimaryKeyForced must be false (KOTOBA-1015 split/merge preservation)' });
  }
  return checkResult<LatentLineageAssertion>(value, issues);
}

export function validateLatentEntityBundle(bundle: unknown): ValidationResult<LatentEntityBundle> {
  if (!isPlainRecord(bundle)) {
    return { ok: false, issues: [{ code: 'invalid-bundle', path: '$', message: 'LatentEntityBundle must be an object' }] };
  }
  const issues: ValidationIssue[] = [];
  const checkArray = <T,>(
    raw: unknown,
    path: string,
    validator: (item: unknown) => ValidationResult<T>,
    keyOf: (item: T) => string,
  ): Map<string, T> => {
    const byId = new Map<string, T>();
    if (!Array.isArray(raw)) {
      issues.push({ code: 'invalid-array', path, message: `${path} must be an array` });
      return byId;
    }
    for (let i = 0; i < raw.length; i += 1) {
      const res = validator(raw[i]);
      if (!res.ok) {
        for (const issue of res.issues) {
          issues.push({ ...issue, path: `${path}[${i}].${issue.path}` });
        }
        continue;
      }
      const id = keyOf(res.value);
      if (byId.has(id)) {
        issues.push({ code: 'duplicate-primary-key', path: `${path}[${i}]`, message: `duplicate id "${id}"` });
      }
      byId.set(id, res.value);
    }
    return byId;
  };

  const seriesById = checkArray(bundle.proxySeries, 'proxySeries', validateProxyObservationSeries, (r) => r.seriesId);
  const hypById = checkArray(bundle.hypotheses, 'hypotheses', validateLatentEntityHypothesis, (r) => r.latentId);
  const loadingsById = checkArray(bundle.loadings, 'loadings', validateLatentIndicatorLoading, (r) => r.loadingId);
  const linksById = checkArray(bundle.entityLinks, 'entityLinks', validateLatentToEntityLink, (r) => r.linkId);
  const lineageById = checkArray(bundle.lineageAssertions, 'lineageAssertions', validateLatentLineageAssertion, (r) => r.lineageId);

  for (const l of loadingsById.values()) {
    if (!hypById.has(l.latentId)) {
      issues.push({ code: 'dangling-latent-ref', path: `loadings[${l.loadingId}].latentId`, message: `unknown latentId "${l.latentId}"` });
    }
    const series = seriesById.get(l.seriesId);
    if (!series) {
      issues.push({ code: 'dangling-series-ref', path: `loadings[${l.loadingId}].seriesId`, message: `unknown seriesId "${l.seriesId}"` });
    } else if (series.indicatorKind !== l.indicatorKind) {
      issues.push({
        code: 'indicator-kind-mismatch',
        path: `loadings[${l.loadingId}].indicatorKind`,
        message: `loading indicatorKind "${l.indicatorKind}" does not match series "${l.seriesId}" indicatorKind "${series.indicatorKind}"`,
      });
    }
  }
  for (const k of linksById.values()) {
    if (!hypById.has(k.latentId)) {
      issues.push({ code: 'dangling-latent-ref', path: `entityLinks[${k.linkId}].latentId`, message: `unknown latentId "${k.latentId}"` });
    }
  }
  for (const a of lineageById.values()) {
    if (!hypById.has(a.fromLatentId)) {
      issues.push({ code: 'dangling-latent-ref', path: `lineageAssertions[${a.lineageId}].fromLatentId`, message: `unknown fromLatentId "${a.fromLatentId}"` });
    }
    if (!hypById.has(a.toLatentId)) {
      issues.push({ code: 'dangling-latent-ref', path: `lineageAssertions[${a.lineageId}].toLatentId`, message: `unknown toLatentId "${a.toLatentId}"` });
    }
  }

  return checkResult<LatentEntityBundle>(bundle, issues);
}

// ── Table Schemas, DDL & Snapshot Projection ─────────────────────────────────

export const LATENT_ENTITY_PRIMARY_KEYS: Readonly<Record<LatentEntityTableName, string>> = Object.freeze({
  ProxyObservationSeries: 'seriesId',
  LatentEntityHypothesis: 'latentId',
  LatentIndicatorLoading: 'loadingId',
  LatentToEntityLink: 'linkId',
  LatentLineageAssertion: 'lineageId',
});

export const LATENT_ENTITY_TITLE_PROPERTIES: Readonly<Record<LatentEntityTableName, string>> = Object.freeze({
  ProxyObservationSeries: 'seriesId',
  LatentEntityHypothesis: 'label',
  LatentIndicatorLoading: 'loadingId',
  LatentToEntityLink: 'targetEntityId',
  LatentLineageAssertion: 'lineageId',
});

const col = (name: string, type: LatentColumnDef['type']): LatentColumnDef => ({ name, type });

export const LATENT_ENTITY_TABLE_SCHEMAS: Readonly<Record<LatentEntityTableName, readonly LatentColumnDef[]>> = Object.freeze({
  ProxyObservationSeries: Object.freeze([
    col('seriesId', 'string'),
    col('areaCode', 'string'),
    col('countryIso3', 'string'),
    col('indicatorKind', 'string'),
    col('unit', 'string'),
    col('value', 'double'),
    col('validFrom', 'timestamp'),
    col('validTo', 'timestamp'),
    col('recordedAt', 'timestamp'),
    col('sourceUrl', 'string'),
    col('sourceLicense', 'string'),
    col('sha256Digest', 'string'),
    col('dataOrigin', 'string'),
    col('source', 'string'),
  ]),
  LatentEntityHypothesis: Object.freeze([
    col('latentId', 'string'),
    col('label', 'string'),
    col('domainSummary', 'string'),
    col('scaleLevel', 'string'),
    col('validFrom', 'timestamp'),
    col('validTo', 'timestamp'),
    col('recordedAt', 'timestamp'),
    col('geoRefsJson', 'string'),
    col('geoRefCount', 'integer'),
    col('primaryLat', 'double'),
    col('primaryLon', 'double'),
    col('primaryAreaCode', 'string'),
    col('primaryGeoLabel', 'string'),
    col('extractionMethod', 'string'),
    col('relationKind', 'string'),
    col('confidence', 'double'),
    col('falsifiersJson', 'string'),
    col('falsifierCount', 'integer'),
    col('epistemicStatus', 'string'),
    col('observedPromotion', 'string'),
    col('verdictProhibited', 'boolean'),
    col('proposalOnly', 'boolean'),
    col('grantsAuthority', 'boolean'),
    col('dataEqualsAuthority', 'boolean'),
    col('executionEnabled', 'boolean'),
    col('piiExcluded', 'boolean'),
    col('fullTextBytesHeld', 'integer'),
    col('inputsDigest', 'string'),
    col('source', 'string'),
  ]),
  LatentIndicatorLoading: Object.freeze([
    col('loadingId', 'string'),
    col('latentId', 'string'),
    col('seriesId', 'string'),
    col('indicatorKind', 'string'),
    col('lagPeriods', 'integer'),
    col('weight', 'double'),
    col('explainedVarianceShare', 'double'),
    col('validFrom', 'timestamp'),
    col('validTo', 'timestamp'),
    col('source', 'string'),
  ]),
  LatentToEntityLink: Object.freeze([
    col('linkId', 'string'),
    col('latentId', 'string'),
    col('targetDomain', 'string'),
    col('targetEntityId', 'string'),
    col('relationKind', 'string'),
    col('epistemicStatus', 'string'),
    col('observedPromotion', 'string'),
    col('promptSha256', 'string'),
    col('evidenceDigest', 'string'),
    col('source', 'string'),
  ]),
  LatentLineageAssertion: Object.freeze([
    col('lineageId', 'string'),
    col('fromLatentId', 'string'),
    col('toLatentId', 'string'),
    col('transitionKind', 'string'),
    col('windowFrom', 'timestamp'),
    col('windowTo', 'timestamp'),
    col('coassignmentScore', 'double'),
    col('singlePrimaryKeyForced', 'boolean'),
    col('source', 'string'),
  ]),
});

function ddlTypeFor(type: LatentColumnDef['type']): string {
  if (type === 'boolean') return 'BOOLEAN';
  if (type === 'integer') return 'INT';
  if (type === 'double') return 'DOUBLE';
  if (type === 'timestamp') return 'TIMESTAMP';
  return 'STRING';
}

export const LATENT_ENTITY_DDL_STATEMENTS: Readonly<Record<LatentEntityTableName, string>> = Object.freeze(
  Object.fromEntries(
    LATENT_ENTITY_TABLE_NAMES.map((tableName) => {
      const pk = LATENT_ENTITY_PRIMARY_KEYS[tableName];
      const cols = LATENT_ENTITY_TABLE_SCHEMAS[tableName].map((c) => {
        const suffix = c.name === pk ? ' NOT NULL' : '';
        return `  ${c.name} ${ddlTypeFor(c.type)}${suffix}`;
      });
      cols.push(`  PRIMARY KEY (${pk})`);
      const ddl = `-- Read-only Yataverse Ontology SQL / B2 snapshot projection (no Durable Objects, L0-earth-surface)\nCREATE TABLE ${tableName} (\n${cols.join(',\n')}\n);`;
      return [tableName, ddl];
    }),
  ) as Record<LatentEntityTableName, string>,
);

export const LATENT_ENTITY_DDL_SHA256 = sha256Prefixed(
  LATENT_ENTITY_TABLE_NAMES.map((name) => LATENT_ENTITY_DDL_STATEMENTS[name]).join('\n\n'),
);

export const LATENT_ENTITY_RELATIONS: readonly LatentRelationSpec[] = Object.freeze([
  {
    apiName: 'latent-loading-hypothesis',
    sourceObjectType: 'LatentEntityHypothesis',
    sourceRelationApiName: 'indicator_loadings',
    targetObjectType: 'LatentIndicatorLoading',
    targetRelationApiName: 'hypothesis',
    backingObjectType: 'LatentEntityHypothesis',
    sourceKeyColumn: 'latentId',
    targetKeyColumn: 'latentId',
  },
  {
    apiName: 'latent-loading-series',
    sourceObjectType: 'ProxyObservationSeries',
    sourceRelationApiName: 'latent_loadings',
    targetObjectType: 'LatentIndicatorLoading',
    targetRelationApiName: 'proxy_series',
    backingObjectType: 'ProxyObservationSeries',
    sourceKeyColumn: 'seriesId',
    targetKeyColumn: 'seriesId',
  },
  {
    apiName: 'latent-entity-link-hypothesis',
    sourceObjectType: 'LatentEntityHypothesis',
    sourceRelationApiName: 'entity_links',
    targetObjectType: 'LatentToEntityLink',
    targetRelationApiName: 'hypothesis',
    backingObjectType: 'LatentEntityHypothesis',
    sourceKeyColumn: 'latentId',
    targetKeyColumn: 'latentId',
  },
  {
    apiName: 'latent-lineage-from-hypothesis',
    sourceObjectType: 'LatentEntityHypothesis',
    sourceRelationApiName: 'outgoing_lineage',
    targetObjectType: 'LatentLineageAssertion',
    targetRelationApiName: 'from_hypothesis',
    backingObjectType: 'LatentEntityHypothesis',
    sourceKeyColumn: 'latentId',
    targetKeyColumn: 'fromLatentId',
  },
  {
    apiName: 'latent-lineage-to-hypothesis',
    sourceObjectType: 'LatentEntityHypothesis',
    sourceRelationApiName: 'incoming_lineage',
    targetObjectType: 'LatentLineageAssertion',
    targetRelationApiName: 'to_hypothesis',
    backingObjectType: 'LatentEntityHypothesis',
    sourceKeyColumn: 'latentId',
    targetKeyColumn: 'toLatentId',
  },
]);

/** Ensures every registered connectorId maps uniquely to a single ObjectType. */
export function latentEntityConnectorId(table: LatentEntityTableName, sourceTag?: string): string {
  const defaultId = `${LATENT_ENTITY_ONTOLOGY_ID}.${table}`;
  if (!sourceTag || sourceTag === defaultId) return defaultId;
  if (sourceTag.endsWith(`.${table}`) || sourceTag.endsWith(`/${table}`)) return sourceTag;
  return `${sourceTag}/${table}`;
}

function collectBundleConnectorEntries(bundle: LatentEntityBundle): Array<{ id: string; objectType: LatentEntityTableName }> {
  const seen = new Map<string, LatentEntityTableName>();
  for (const table of LATENT_ENTITY_TABLE_NAMES) {
    seen.set(latentEntityConnectorId(table), table);
  }
  const add = (table: LatentEntityTableName, sourceTag: string) => {
    const id = latentEntityConnectorId(table, sourceTag);
    const existing = seen.get(id);
    if (existing && existing !== table) {
      throw new Error(`Connector ID collision: "${id}" mapped to both "${existing}" and "${table}"`);
    }
    seen.set(id, table);
  };
  for (const r of bundle.proxySeries) add('ProxyObservationSeries', r.source);
  for (const r of bundle.hypotheses) add('LatentEntityHypothesis', r.source);
  for (const r of bundle.loadings) add('LatentIndicatorLoading', r.source);
  for (const r of bundle.entityLinks) add('LatentToEntityLink', r.source);
  for (const r of bundle.lineageAssertions) add('LatentLineageAssertion', r.source);
  return [...seen.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, objectType]) => ({ id, objectType }));
}

export function latentEntityAllowedSources(
  input: readonly LatentEntityTableName[] | LatentEntityBundle = LATENT_ENTITY_TABLE_NAMES,
): string[] {
  if (Array.isArray(input)) {
    return input.map((table) => latentEntityConnectorId(table));
  }
  return collectBundleConnectorEntries(input as LatentEntityBundle).map((entry) => entry.id);
}

export function latentEntityObjectTypes() {
  return LATENT_ENTITY_TABLE_NAMES.map((tableName) => ({
    id: tableName,
    name: tableName,
    key: [LATENT_ENTITY_PRIMARY_KEYS[tableName]],
    titleProperty: LATENT_ENTITY_TITLE_PROPERTIES[tableName],
    attributes: Object.fromEntries(LATENT_ENTITY_TABLE_SCHEMAS[tableName].map((c) => [c.name, c.type])),
  }));
}

export function latentEntityConnectors(bundle?: LatentEntityBundle) {
  const entries = bundle
    ? collectBundleConnectorEntries(bundle)
    : LATENT_ENTITY_TABLE_NAMES.map((tableName) => ({
      id: latentEntityConnectorId(tableName),
      objectType: tableName,
    }));
  return entries.map((entry) => ({
    id: entry.id,
    name: entry.id,
    objectType: entry.objectType,
    status: 'implemented' as const,
  }));
}

export function latentEntitySqlTables(): Record<LatentEntityTableName, DatasetTable> {
  return Object.fromEntries(
    LATENT_ENTITY_TABLE_NAMES.map((tableName) => [
      tableName,
      {
        columns: LATENT_ENTITY_TABLE_SCHEMAS[tableName].map((c) => ({ name: c.name, type: c.type })),
        rows: [],
      },
    ]),
  ) as unknown as Record<LatentEntityTableName, DatasetTable>;
}

export function latentEntityDatasetSqlTables(): Map<string, SqlTable> {
  const tables = latentEntitySqlTables();
  return new Map(
    LATENT_ENTITY_TABLE_NAMES.map((name) => [name.toLowerCase(), datasetSqlTable(name, tables[name])]),
  );
}

// ── Row Projections (every declared column explicit; null never undefined) ───

export function projectProxySeriesToSqlRow(row: ProxyObservationSeries): Record<string, unknown> {
  return {
    seriesId: row.seriesId,
    areaCode: row.areaCode,
    countryIso3: row.countryIso3,
    indicatorKind: row.indicatorKind,
    unit: row.unit,
    value: row.value ?? null,
    validFrom: row.validFrom,
    validTo: row.validTo,
    recordedAt: row.recordedAt,
    sourceUrl: row.sourceUrl,
    sourceLicense: row.sourceLicense,
    sha256Digest: row.sha256Digest,
    dataOrigin: row.dataOrigin,
    source: row.source,
  };
}

export function projectHypothesisToSqlRow(row: LatentEntityHypothesis): Record<string, unknown> {
  const primaryGeo = row.geoRefs[0] ?? null;
  const parsedFalsifiers = validateFalsifiersJson(row.falsifiersJson);
  const falsifierItems = parsedFalsifiers.ok ? parsedFalsifiers.items : [];
  return {
    latentId: row.latentId,
    label: row.label,
    domainSummary: row.domainSummary,
    scaleLevel: row.scaleLevel,
    validFrom: row.validFrom,
    validTo: row.validTo,
    recordedAt: row.recordedAt,
    geoRefsJson: canonicalJsonStringify(row.geoRefs),
    geoRefCount: row.geoRefs.length,
    primaryLat: primaryGeo ? primaryGeo.lat : null,
    primaryLon: primaryGeo ? primaryGeo.lon : null,
    primaryAreaCode: primaryGeo ? primaryGeo.areaCode : null,
    primaryGeoLabel: primaryGeo ? primaryGeo.label : null,
    extractionMethod: row.extractionMethod,
    relationKind: row.relationKind,
    confidence: row.confidence ?? null,
    falsifiersJson: canonicalJsonStringify(falsifierItems),
    falsifierCount: falsifierItems.length,
    epistemicStatus: row.epistemicStatus,
    observedPromotion: row.observedPromotion,
    verdictProhibited: row.verdictProhibited,
    proposalOnly: row.proposalOnly,
    grantsAuthority: row.grantsAuthority,
    dataEqualsAuthority: row.dataEqualsAuthority,
    executionEnabled: false,
    piiExcluded: row.piiExcluded,
    fullTextBytesHeld: row.fullTextBytesHeld,
    inputsDigest: row.inputsDigest,
    source: row.source,
  };
}

export function projectLoadingToSqlRow(row: LatentIndicatorLoading): Record<string, unknown> {
  return {
    loadingId: row.loadingId,
    latentId: row.latentId,
    seriesId: row.seriesId,
    indicatorKind: row.indicatorKind,
    lagPeriods: row.lagPeriods,
    weight: row.weight,
    explainedVarianceShare: row.explainedVarianceShare ?? null,
    validFrom: row.validFrom,
    validTo: row.validTo,
    source: row.source,
  };
}

export function projectEntityLinkToSqlRow(row: LatentToEntityLink): Record<string, unknown> {
  return {
    linkId: row.linkId,
    latentId: row.latentId,
    targetDomain: row.targetDomain,
    targetEntityId: row.targetEntityId,
    relationKind: row.relationKind,
    epistemicStatus: row.epistemicStatus,
    observedPromotion: row.observedPromotion,
    promptSha256: row.promptSha256 ?? null,
    evidenceDigest: row.evidenceDigest,
    source: row.source,
  };
}

export function projectLineageAssertionToSqlRow(row: LatentLineageAssertion): Record<string, unknown> {
  return {
    lineageId: row.lineageId,
    fromLatentId: row.fromLatentId,
    toLatentId: row.toLatentId,
    transitionKind: row.transitionKind,
    windowFrom: row.windowFrom,
    windowTo: row.windowTo,
    coassignmentScore: row.coassignmentScore ?? null,
    singlePrimaryKeyForced: row.singlePrimaryKeyForced,
    source: row.source,
  };
}

export function buildLatentEntityFacts(bundle: LatentEntityBundle): Array<Record<string, unknown>> {
  return [
    ...bundle.proxySeries.map((row) => ({
      id: `ProxyObservationSeries:${row.seriesId}`,
      connectorId: latentEntityConnectorId('ProxyObservationSeries', row.source),
      ...projectProxySeriesToSqlRow(row),
    })),
    ...bundle.hypotheses.map((row) => ({
      id: `LatentEntityHypothesis:${row.latentId}`,
      connectorId: latentEntityConnectorId('LatentEntityHypothesis', row.source),
      ...projectHypothesisToSqlRow(row),
    })),
    ...bundle.loadings.map((row) => ({
      id: `LatentIndicatorLoading:${row.loadingId}`,
      connectorId: latentEntityConnectorId('LatentIndicatorLoading', row.source),
      ...projectLoadingToSqlRow(row),
    })),
    ...bundle.entityLinks.map((row) => ({
      id: `LatentToEntityLink:${row.linkId}`,
      connectorId: latentEntityConnectorId('LatentToEntityLink', row.source),
      ...projectEntityLinkToSqlRow(row),
    })),
    ...bundle.lineageAssertions.map((row) => ({
      id: `LatentLineageAssertion:${row.lineageId}`,
      connectorId: latentEntityConnectorId('LatentLineageAssertion', row.source),
      ...projectLineageAssertionToSqlRow(row),
    })),
  ];
}

export interface LatentEntitySnapshotBuildResult {
  built: ReturnType<typeof buildOntologySnapshot>;
  verified: ReturnType<typeof verifyOntologySnapshot>;
  basisCid: string;
  carBytes: Uint8Array;
  carSha256: string;
  schemaDdlSha256: string;
  allowedSources: string[];
  b2Compatible: true;
  durableObjectsUsed: false;
  r2Used: false;
}

/** Validates a LatentEntityBundle fail-closed and builds + verifies a DAG-CBOR Yataverse snapshot. */
export function buildLatentEntityOntologySnapshot(
  bundle: LatentEntityBundle,
  opts: { id?: string; sqlFunctions?: unknown[] } = {},
): LatentEntitySnapshotBuildResult {
  const validation = validateLatentEntityBundle(bundle);
  if (!validation.ok) {
    const summary = validation.issues.slice(0, 8).map((i) => `${i.path}: ${i.code} (${i.message})`).join('; ');
    throw new Error(`LatentEntityBundle validation failed (${validation.issues.length} issue(s)): ${summary}`);
  }
  const connectors = latentEntityConnectors(validation.value);
  const built = buildOntologySnapshot({
    id: opts.id ?? 'latent-entity-ontology-snapshot',
    includeDefaults: false,
    objectTypes: latentEntityObjectTypes(),
    connectors,
    relations: [...LATENT_ENTITY_RELATIONS],
    facts: buildLatentEntityFacts(validation.value),
    ...(opts.sqlFunctions && opts.sqlFunctions.length > 0 ? { sqlFunctions: opts.sqlFunctions } : {}),
  });
  const verified = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  return {
    built,
    verified,
    basisCid: built.basisCid,
    carBytes: built.carBytes,
    carSha256: sha256Prefixed(built.carBytes),
    schemaDdlSha256: LATENT_ENTITY_DDL_SHA256,
    allowedSources: connectors.map((c) => c.id),
    b2Compatible: true,
    durableObjectsUsed: false,
    r2Used: false,
  };
}
