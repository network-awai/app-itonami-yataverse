// Kensho Common Yataverse Ontology SQL Schema (codex:AWAI-4722 / parent AWAI-4721).
//
// Fail-closed, B2-backed snapshot compatible (no Durable Objects, r2Used=false).
// Data != Authority: every claim, disagreement, finding, and allocation plan is
// read-only evidence/proposal state. Verdict, guilt, fraud, and accusation score
// fields are strictly forbidden at validation time.
import { createHash } from 'node:crypto';
import { datasetSqlTable, type DatasetTable } from '../foundry-dataset-tables.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../ontology.mts';
import type { SqlTable } from '../osdk/sql-object-set-tables.mts';

// ── Constants & Fail-Closed Guardrails ───────────────────────────────────────

export const KENSHO_SCHEMA_VERSION = 'awai.kensho.ontology.v1' as const;
export const KENSHO_ONTOLOGY_ID = 'kensho' as const;
export const KENSHO_ONTOLOGY_RID = 'ri.ontology.yataverse.ontology.kensho' as const;

export const KENSHO_EPISTEMIC_STATUSES = ['observed', 'hypothesis', 'disagreement'] as const;
export const KENSHO_DISAGREEMENT_EPISTEMIC_STATUSES = ['disagreement', 'hypothesis'] as const;
export const KENSHO_PAYLOAD_RETENTION_MODES = ['metadata-only', 'commercial-ok-body'] as const;
export const KENSHO_STORAGE_BACKENDS = ['backblaze-b2', 'local-fixture'] as const;
export const KENSHO_SEVERITY_BANDS = ['low', 'moderate', 'elevated', 'high'] as const;
export const KENSHO_BUDGET_TYPES = ['verification-effort', 'murakumo-slots', 'public-metadata-probes'] as const;
export const KENSHO_TABLE_NAMES = [
  'KenshoSourceClaim',
  'KenshoDisagreement',
  'KenshoFinding',
  'KenshoAllocationPlan',
] as const;

export const KENSHO_GUARDRAILS = Object.freeze({
  schemaVersion: KENSHO_SCHEMA_VERSION,
  proposalOnly: true as const,
  grantsAuthority: false as const,
  dataEqualsAuthority: false as const,
  piiExcluded: true as const,
  r2Used: false as const,
  durableObjectsUsed: false as const,
  b2BackedOnly: true as const,
  defaultPayloadRetentionMode: 'metadata-only' as const,
  defaultFullTextBytesHeld: 0 as const,
});

export const KENSHO_FORBIDDEN_VERDICT_FIELDS = Object.freeze([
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

export const KENSHO_FORBIDDEN_FIELD_REGEX = /verdict|guilt|accusation|fraud|culpab|malfeasance|indict|prosecut/i;

const FORBIDDEN_FIELD_SET = new Set<string>(KENSHO_FORBIDDEN_VERDICT_FIELDS.map((k) => k.toLowerCase()));
const SHA256_REGEX = /^(?:sha256:)?[0-9a-f]{64}$/i;
const ISO3_REGEX = /^[A-Z]{3}$/;
const ISO_TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;

// ── Core Types ───────────────────────────────────────────────────────────────

export type KenshoEpistemicStatus = (typeof KENSHO_EPISTEMIC_STATUSES)[number];
export type KenshoPayloadRetentionMode = (typeof KENSHO_PAYLOAD_RETENTION_MODES)[number];
export type KenshoStorageBackend = (typeof KENSHO_STORAGE_BACKENDS)[number];
export type KenshoSeverityBand = (typeof KENSHO_SEVERITY_BANDS)[number];
export type KenshoBudgetType = (typeof KENSHO_BUDGET_TYPES)[number];
export type KenshoTableName = (typeof KENSHO_TABLE_NAMES)[number];

/** Earth-Map-First coordinate reference (AWAI-4717/4718 compatible). */
export interface KenshoGeoRef {
  lat: number;
  lon: number;
  countryIso3?: string;
  label?: string;
}

export interface KenshoSourceRef {
  url: string;
  sha256: string;
  publisher?: string;
  retrievedAt?: string;
  licenseId?: string;
  commercialOk?: boolean;
  licenseVerified?: boolean;
}

export interface KenshoGovernanceEnvelope {
  schemaVersion: typeof KENSHO_SCHEMA_VERSION;
  proposalOnly: true;
  grantsAuthority: false;
  dataEqualsAuthority: false;
  epistemicStatus: KenshoEpistemicStatus;
  sourceRefs: readonly KenshoSourceRef[];
  falsificationCriteria: readonly string[];
  piiExcluded: true;
  r2Used: false;
  storageBackend: KenshoStorageBackend;
  payloadRetentionMode?: KenshoPayloadRetentionMode;
  fullTextBytesHeld: number;
  commercialOk?: boolean;
  licenseVerified?: boolean;
  geoRefs?: readonly KenshoGeoRef[];
}

export interface KenshoSourceClaim extends KenshoGovernanceEnvelope {
  claimId: string;
  domain: string;
  track: string;
  agency: string;
  indicatorCode: string;
  indicatorLabel: string;
  entityCode: string;
  period: string;
  vintage: string;
  value: number | null;
  unit: string;
  methodologyTag: string;
  baseYear: number | null;
  seasonalAdjustment: string | null;
  basketVersion: string | null;
  accountingBasis: string | null;
  observedAt: string;
}

export interface KenshoDisagreement extends KenshoGovernanceEnvelope {
  epistemicStatus: 'disagreement' | 'hypothesis';
  disagreementId: string;
  domain: string;
  track: string;
  detectorKind: string;
  entityCode: string;
  indicatorCode: string;
  period: string;
  leftClaimId: string;
  rightClaimId: string | null;
  leftAgency: string;
  rightAgency: string | null;
  leftValue: number | null;
  rightValue: number | null;
  deltaAbs: number | null;
  deltaRelPct: number | null;
  toleranceAbs: number | null;
  toleranceRelPct: number | null;
  summary: string;
  competingBenignExplanations: readonly string[];
  detectedAt: string;
}

export interface KenshoFinding extends KenshoGovernanceEnvelope {
  epistemicStatus: 'hypothesis' | 'disagreement';
  findingId: string;
  domain: string;
  track: string;
  disagreementId: string;
  detectorKind: string;
  entityCode: string;
  indicatorCode: string;
  period: string;
  title: string;
  description: string;
  severityBand: KenshoSeverityBand;
  competingBenignExplanations: readonly string[];
  structuralHypotheses: readonly string[];
  recommendedVerificationSteps: readonly string[];
  claimIds: readonly string[];
  murakumoEnrichmentDigest: string | null;
  generatedAt: string;
}

export interface KenshoAllocationPlan extends KenshoGovernanceEnvelope {
  epistemicStatus: 'hypothesis' | 'disagreement';
  planId: string;
  scope: string;
  track: string;
  findingIds: readonly string[];
  budgetType: KenshoBudgetType;
  maxConcurrentSlots: number;
  headroomReserveSlots: number;
  priorityRank: number;
  rationale: string;
  requiresOwner: boolean;
  createdAt: string;
}

export interface KenshoBundle {
  claims: readonly KenshoSourceClaim[];
  disagreements: readonly KenshoDisagreement[];
  findings: readonly KenshoFinding[];
  allocationPlans: readonly KenshoAllocationPlan[];
}

export interface ValidationIssue {
  code: string;
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; value: T; issues: [] }
  | { ok: false; issues: ValidationIssue[] };

export interface KenshoColumnDef {
  name: string;
  type: 'string' | 'double' | 'integer' | 'boolean' | 'timestamp';
}

export interface KenshoRelationSpec {
  apiName: string;
  sourceObjectType: KenshoTableName;
  sourceRelationApiName: string;
  targetObjectType: KenshoTableName;
  targetRelationApiName: string;
  backingObjectType: KenshoTableName;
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

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function sha256Prefixed(input: string): string {
  return `sha256:${sha256Hex(input)}`;
}

// ── Fail-Closed URL, Forbidden-Field & Governance Validators ─────────────────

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
    return { code: 'invalid-url', path: 'url', message: 'source url must be a non-empty HTTPS string' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { code: 'invalid-url', path: 'url', message: `malformed URL: ${rawUrl}` };
  }
  if (parsed.protocol !== 'https:') {
    return { code: 'non-https-url', path: 'url', message: `HTTPS required, got ${parsed.protocol}` };
  }
  if (parsed.username || parsed.password) {
    return { code: 'url-credentials-forbidden', path: 'url', message: 'URL credentials are forbidden' };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) {
    return { code: 'invalid-url-host', path: 'url', message: 'URL hostname is empty' };
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { code: 'ssrf-blocked-host', path: 'url', message: `blocked internal hostname: ${host}` };
  }
  if (/(^|\.)gftd\./.test(host)) {
    return { code: 'scope-excluded-host', path: 'url', message: `blocked *.gftd.* host: ${host}` };
  }
  if (isBlockedIpv4(host) || isBlockedIpv6(host)) {
    return { code: 'ssrf-blocked-ip', path: 'url', message: `blocked private/loopback/metadata IP: ${host}` };
  }
  return null;
}

/** Recursively scans object keys for verdict, guilt, fraud, or accusation fields. */
export function assertNoForbiddenVerdictFields(value: unknown, pathPrefix = '$'): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const visit = (node: unknown, currentPath: string, depth: number): void => {
    if (depth > 16 || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        visit(node[i], `${currentPath}[${i}]`, depth + 1);
      }
      return;
    }
    const obj = node as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      const nextPath = `${currentPath}.${key}`;
      if (FORBIDDEN_FIELD_SET.has(key.toLowerCase()) || KENSHO_FORBIDDEN_FIELD_REGEX.test(key)) {
        issues.push({
          code: 'forbidden-verdict-field',
          path: nextPath,
          message: `forbidden verdict/guilt/accusation field "${key}" is not allowed in Kensho records`,
        });
      }
      visit(obj[key], nextPath, depth + 1);
    }
  };
  visit(value, pathPrefix, 0);
  return issues;
}

export function validateGeoRefs(geoRefs: unknown, path = 'geoRefs'): ValidationIssue[] {
  if (geoRefs === undefined || geoRefs === null) return [];
  if (!Array.isArray(geoRefs)) {
    return [{ code: 'invalid-geo-refs', path, message: 'geoRefs must be an array when present' }];
  }
  const issues: ValidationIssue[] = [];
  for (let i = 0; i < geoRefs.length; i++) {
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
    if (ref.countryIso3 !== undefined && (typeof ref.countryIso3 !== 'string' || !ISO3_REGEX.test(ref.countryIso3))) {
      issues.push({ code: 'invalid-geo-iso3', path: `${itemPath}.countryIso3`, message: 'countryIso3 must be 3 uppercase ASCII letters' });
    }
    if (ref.label !== undefined && !isNonEmptyString(ref.label)) {
      issues.push({ code: 'invalid-geo-label', path: `${itemPath}.label`, message: 'label must be a non-empty string when present' });
    }
  }
  return issues;
}

export function validateSourceRefs(sourceRefs: unknown, path = 'sourceRefs'): ValidationIssue[] {
  if (!Array.isArray(sourceRefs) || sourceRefs.length === 0) {
    return [{ code: 'missing-source-refs', path, message: 'sourceRefs must be a non-empty array' }];
  }
  const issues: ValidationIssue[] = [];
  for (let i = 0; i < sourceRefs.length; i++) {
    const ref = sourceRefs[i];
    const itemPath = `${path}[${i}]`;
    if (!isPlainRecord(ref)) {
      issues.push({ code: 'invalid-source-ref', path: itemPath, message: 'sourceRef must be an object' });
      continue;
    }
    const urlIssue = validatePublicHttpsUrl(typeof ref.url === 'string' ? ref.url : '');
    if (urlIssue) {
      issues.push({ ...urlIssue, path: `${itemPath}.url` });
    }
    if (typeof ref.sha256 !== 'string' || !SHA256_REGEX.test(ref.sha256)) {
      issues.push({ code: 'invalid-source-sha256', path: `${itemPath}.sha256`, message: 'sha256 must be a 64-hex digest (optional sha256: prefix)' });
    }
    if (ref.retrievedAt !== undefined && (typeof ref.retrievedAt !== 'string' || !ISO_TIMESTAMP_REGEX.test(ref.retrievedAt))) {
      issues.push({ code: 'invalid-source-timestamp', path: `${itemPath}.retrievedAt`, message: 'retrievedAt must be an ISO-8601 UTC timestamp' });
    }
  }
  return issues;
}

function validateNonEmptyStringArray(value: unknown, path: string, code: string): ValidationIssue[] {
  if (!Array.isArray(value) || value.length === 0) {
    return [{ code, path, message: `${path} must be a non-empty array of strings` }];
  }
  const issues: ValidationIssue[] = [];
  for (let i = 0; i < value.length; i++) {
    if (!isNonEmptyString(value[i])) {
      issues.push({ code, path: `${path}[${i}]`, message: `${path}[${i}] must be a non-empty string` });
    }
  }
  return issues;
}

export function validateGovernanceEnvelope(
  record: Record<string, unknown>,
  opts: { allowedEpistemicStatuses?: readonly KenshoEpistemicStatus[] } = {},
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  issues.push(...assertNoForbiddenVerdictFields(record));

  if (record.schemaVersion !== KENSHO_SCHEMA_VERSION) {
    issues.push({ code: 'invalid-schema-version', path: 'schemaVersion', message: `expected ${KENSHO_SCHEMA_VERSION}` });
  }
  if (record.proposalOnly !== true) {
    issues.push({ code: 'proposal-only-required', path: 'proposalOnly', message: 'proposalOnly must be true' });
  }
  if (record.grantsAuthority !== false) {
    issues.push({ code: 'grants-authority-forbidden', path: 'grantsAuthority', message: 'grantsAuthority must be false' });
  }
  if (record.dataEqualsAuthority !== false) {
    issues.push({ code: 'data-equals-authority-forbidden', path: 'dataEqualsAuthority', message: 'dataEqualsAuthority must be false' });
  }
  if (record.piiExcluded !== true) {
    issues.push({ code: 'pii-excluded-required', path: 'piiExcluded', message: 'piiExcluded must be true' });
  }
  if (record.r2Used !== false) {
    issues.push({ code: 'r2-used-forbidden', path: 'r2Used', message: 'r2Used must be false (Backblaze B2 only)' });
  }
  if (!KENSHO_STORAGE_BACKENDS.includes(record.storageBackend as KenshoStorageBackend)) {
    issues.push({ code: 'invalid-storage-backend', path: 'storageBackend', message: `storageBackend must be one of ${KENSHO_STORAGE_BACKENDS.join(', ')}` });
  }
  const allowedStatuses = opts.allowedEpistemicStatuses ?? KENSHO_EPISTEMIC_STATUSES;
  if (!allowedStatuses.includes(record.epistemicStatus as KenshoEpistemicStatus)) {
    issues.push({ code: 'invalid-epistemic-status', path: 'epistemicStatus', message: `epistemicStatus must be one of ${allowedStatuses.join(', ')}` });
  }

  issues.push(...validateSourceRefs(record.sourceRefs, 'sourceRefs'));
  issues.push(...validateNonEmptyStringArray(record.falsificationCriteria, 'falsificationCriteria', 'missing-falsification-criteria'));
  issues.push(...validateGeoRefs(record.geoRefs, 'geoRefs'));

  // AWAI-4607 payload retention rule: default metadata-only forces fullTextBytesHeld=0.
  const mode = record.payloadRetentionMode ?? 'metadata-only';
  if (!KENSHO_PAYLOAD_RETENTION_MODES.includes(mode as KenshoPayloadRetentionMode)) {
    issues.push({ code: 'invalid-payload-retention-mode', path: 'payloadRetentionMode', message: `payloadRetentionMode must be one of ${KENSHO_PAYLOAD_RETENTION_MODES.join(', ')}` });
  }
  const bytesHeld = record.fullTextBytesHeld;
  if (typeof bytesHeld !== 'number' || !Number.isInteger(bytesHeld) || bytesHeld < 0) {
    issues.push({ code: 'invalid-full-text-bytes', path: 'fullTextBytesHeld', message: 'fullTextBytesHeld must be a non-negative integer' });
  } else if (bytesHeld > 0) {
    const refs = Array.isArray(record.sourceRefs) ? record.sourceRefs : [];
    const allRefsCommercialVerified = refs.length > 0 && refs.every((ref) =>
      isPlainRecord(ref) && ref.commercialOk === true && ref.licenseVerified === true,
    );
    if (mode !== 'commercial-ok-body' || record.commercialOk !== true || record.licenseVerified !== true || !allRefsCommercialVerified) {
      issues.push({
        code: 'full-text-retention-denied',
        path: 'fullTextBytesHeld',
        message: 'fullTextBytesHeld > 0 requires payloadRetentionMode=commercial-ok-body with commercialOk=true and licenseVerified=true on record and all sourceRefs',
      });
    }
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

function checkOptionalFiniteNumber(record: Record<string, unknown>, keys: readonly string[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const key of keys) {
    const v = record[key];
    if (v !== null && v !== undefined && !isFiniteNumber(v)) {
      issues.push({ code: 'invalid-number', path: key, message: `${key} must be a finite number or null` });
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

function checkResult<T>(value: unknown, issues: ValidationIssue[]): ValidationResult<T> {
  return issues.length === 0 ? { ok: true, value: value as T, issues: [] } : { ok: false, issues };
}

export function validateKenshoSourceClaim(value: unknown): ValidationResult<KenshoSourceClaim> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'KenshoSourceClaim must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateGovernanceEnvelope(value),
    ...checkRequiredStrings(value, [
      'claimId', 'domain', 'track', 'agency', 'indicatorCode', 'indicatorLabel', 'entityCode', 'period', 'vintage', 'unit', 'methodologyTag',
    ]),
    ...checkOptionalFiniteNumber(value, ['value']),
    ...checkIsoTimestamp(value, 'observedAt'),
  ];
  if (value.baseYear !== null && value.baseYear !== undefined && (typeof value.baseYear !== 'number' || !Number.isInteger(value.baseYear) || value.baseYear < 1900 || value.baseYear > 2100)) {
    issues.push({ code: 'invalid-base-year', path: 'baseYear', message: 'baseYear must be an integer in [1900, 2100] or null' });
  }
  for (const optKey of ['seasonalAdjustment', 'basketVersion', 'accountingBasis'] as const) {
    if (value[optKey] !== null && value[optKey] !== undefined && !isNonEmptyString(value[optKey])) {
      issues.push({ code: 'invalid-optional-string', path: optKey, message: `${optKey} must be a non-empty string or null` });
    }
  }
  return checkResult<KenshoSourceClaim>(value, issues);
}

export function validateKenshoDisagreement(value: unknown): ValidationResult<KenshoDisagreement> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'KenshoDisagreement must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateGovernanceEnvelope(value, { allowedEpistemicStatuses: KENSHO_DISAGREEMENT_EPISTEMIC_STATUSES }),
    ...checkRequiredStrings(value, [
      'disagreementId', 'domain', 'track', 'detectorKind', 'entityCode', 'indicatorCode', 'period', 'leftClaimId', 'leftAgency', 'summary',
    ]),
    ...checkOptionalFiniteNumber(value, ['leftValue', 'rightValue', 'deltaAbs', 'deltaRelPct', 'toleranceAbs', 'toleranceRelPct']),
    ...validateNonEmptyStringArray(value.competingBenignExplanations, 'competingBenignExplanations', 'missing-benign-explanations'),
    ...checkIsoTimestamp(value, 'detectedAt'),
  ];
  for (const optKey of ['rightClaimId', 'rightAgency'] as const) {
    if (value[optKey] !== null && value[optKey] !== undefined && !isNonEmptyString(value[optKey])) {
      issues.push({ code: 'invalid-optional-string', path: optKey, message: `${optKey} must be a non-empty string or null` });
    }
  }
  return checkResult<KenshoDisagreement>(value, issues);
}

export function validateKenshoFinding(value: unknown): ValidationResult<KenshoFinding> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'KenshoFinding must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateGovernanceEnvelope(value, { allowedEpistemicStatuses: KENSHO_DISAGREEMENT_EPISTEMIC_STATUSES }),
    ...checkRequiredStrings(value, [
      'findingId', 'domain', 'track', 'disagreementId', 'detectorKind', 'entityCode', 'indicatorCode', 'period', 'title', 'description',
    ]),
    ...validateNonEmptyStringArray(value.competingBenignExplanations, 'competingBenignExplanations', 'missing-benign-explanations'),
    ...validateNonEmptyStringArray(value.structuralHypotheses, 'structuralHypotheses', 'missing-structural-hypotheses'),
    ...validateNonEmptyStringArray(value.recommendedVerificationSteps, 'recommendedVerificationSteps', 'missing-verification-steps'),
    ...validateNonEmptyStringArray(value.claimIds, 'claimIds', 'missing-claim-ids'),
    ...checkIsoTimestamp(value, 'generatedAt'),
  ];
  if (!KENSHO_SEVERITY_BANDS.includes(value.severityBand as KenshoSeverityBand)) {
    issues.push({ code: 'invalid-severity-band', path: 'severityBand', message: `severityBand must be one of ${KENSHO_SEVERITY_BANDS.join(', ')}` });
  }
  if (value.murakumoEnrichmentDigest !== null && value.murakumoEnrichmentDigest !== undefined) {
    if (typeof value.murakumoEnrichmentDigest !== 'string' || !SHA256_REGEX.test(value.murakumoEnrichmentDigest)) {
      issues.push({ code: 'invalid-enrichment-digest', path: 'murakumoEnrichmentDigest', message: 'murakumoEnrichmentDigest must be a sha256 digest or null' });
    }
  }
  return checkResult<KenshoFinding>(value, issues);
}

export function validateKenshoAllocationPlan(value: unknown): ValidationResult<KenshoAllocationPlan> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'KenshoAllocationPlan must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateGovernanceEnvelope(value, { allowedEpistemicStatuses: KENSHO_DISAGREEMENT_EPISTEMIC_STATUSES }),
    ...checkRequiredStrings(value, ['planId', 'scope', 'track', 'rationale']),
    ...validateNonEmptyStringArray(value.findingIds, 'findingIds', 'missing-finding-ids'),
    ...checkIsoTimestamp(value, 'createdAt'),
  ];
  if (!KENSHO_BUDGET_TYPES.includes(value.budgetType as KenshoBudgetType)) {
    issues.push({ code: 'invalid-budget-type', path: 'budgetType', message: `budgetType must be one of ${KENSHO_BUDGET_TYPES.join(', ')}` });
  }
  if (typeof value.maxConcurrentSlots !== 'number' || !Number.isInteger(value.maxConcurrentSlots) || value.maxConcurrentSlots < 0) {
    issues.push({ code: 'invalid-slots', path: 'maxConcurrentSlots', message: 'maxConcurrentSlots must be a non-negative integer' });
  }
  if (typeof value.headroomReserveSlots !== 'number' || !Number.isInteger(value.headroomReserveSlots) || value.headroomReserveSlots < 0) {
    issues.push({ code: 'invalid-headroom', path: 'headroomReserveSlots', message: 'headroomReserveSlots must be a non-negative integer' });
  }
  if (typeof value.priorityRank !== 'number' || !Number.isInteger(value.priorityRank) || value.priorityRank < 1) {
    issues.push({ code: 'invalid-priority', path: 'priorityRank', message: 'priorityRank must be an integer >= 1' });
  }
  if (typeof value.requiresOwner !== 'boolean') {
    issues.push({ code: 'invalid-requires-owner', path: 'requiresOwner', message: 'requiresOwner must be a boolean' });
  }
  return checkResult<KenshoAllocationPlan>(value, issues);
}

export function validateKenshoBundle(bundle: unknown): ValidationResult<KenshoBundle> {
  if (!isPlainRecord(bundle)) {
    return { ok: false, issues: [{ code: 'invalid-bundle', path: '$', message: 'KenshoBundle must be an object' }] };
  }
  const issues: ValidationIssue[] = [];
  const checkArray = <T,>(
    raw: unknown,
    path: string,
    validator: (item: unknown) => ValidationResult<T>,
    keyOf: (item: T) => string,
  ): Set<string> => {
    const ids = new Set<string>();
    if (!Array.isArray(raw)) {
      issues.push({ code: 'invalid-array', path, message: `${path} must be an array` });
      return ids;
    }
    for (let i = 0; i < raw.length; i++) {
      const res = validator(raw[i]);
      if (!res.ok) {
        for (const issue of res.issues) {
          issues.push({ ...issue, path: `${path}[${i}].${issue.path}` });
        }
        continue;
      }
      const id = keyOf(res.value);
      if (ids.has(id)) {
        issues.push({ code: 'duplicate-primary-key', path: `${path}[${i}]`, message: `duplicate id "${id}"` });
      }
      ids.add(id);
    }
    return ids;
  };

  const claimIds = checkArray(bundle.claims, 'claims', validateKenshoSourceClaim, (c) => c.claimId);
  const disagreementIds = checkArray(bundle.disagreements, 'disagreements', validateKenshoDisagreement, (d) => d.disagreementId);
  const findingIds = checkArray(bundle.findings, 'findings', validateKenshoFinding, (f) => f.findingId);
  checkArray(bundle.allocationPlans, 'allocationPlans', validateKenshoAllocationPlan, (p) => p.planId);

  if (Array.isArray(bundle.disagreements)) {
    for (let i = 0; i < bundle.disagreements.length; i++) {
      const d = bundle.disagreements[i] as Record<string, unknown>;
      if (typeof d?.leftClaimId === 'string' && !claimIds.has(d.leftClaimId)) {
        issues.push({ code: 'dangling-claim-ref', path: `disagreements[${i}].leftClaimId`, message: `unknown claimId "${d.leftClaimId}"` });
      }
      if (typeof d?.rightClaimId === 'string' && !claimIds.has(d.rightClaimId)) {
        issues.push({ code: 'dangling-claim-ref', path: `disagreements[${i}].rightClaimId`, message: `unknown claimId "${d.rightClaimId}"` });
      }
    }
  }
  if (Array.isArray(bundle.findings)) {
    for (let i = 0; i < bundle.findings.length; i++) {
      const f = bundle.findings[i] as Record<string, unknown>;
      if (typeof f?.disagreementId === 'string' && !disagreementIds.has(f.disagreementId)) {
        issues.push({ code: 'dangling-disagreement-ref', path: `findings[${i}].disagreementId`, message: `unknown disagreementId "${f.disagreementId}"` });
      }
      if (Array.isArray(f?.claimIds)) {
        for (let j = 0; j < f.claimIds.length; j++) {
          const cid = f.claimIds[j];
          if (typeof cid === 'string' && !claimIds.has(cid)) {
            issues.push({ code: 'dangling-claim-ref', path: `findings[${i}].claimIds[${j}]`, message: `unknown claimId "${cid}"` });
          }
        }
      }
    }
  }
  if (Array.isArray(bundle.allocationPlans)) {
    for (let i = 0; i < bundle.allocationPlans.length; i++) {
      const p = bundle.allocationPlans[i] as Record<string, unknown>;
      if (Array.isArray(p?.findingIds)) {
        for (let j = 0; j < p.findingIds.length; j++) {
          const fid = p.findingIds[j];
          if (typeof fid === 'string' && !findingIds.has(fid)) {
            issues.push({ code: 'dangling-finding-ref', path: `allocationPlans[${i}].findingIds[${j}]`, message: `unknown findingId "${fid}"` });
          }
        }
      }
    }
  }

  return checkResult<KenshoBundle>(bundle, issues);
}

// ── Table Schemas, DDL & Snapshot Projection ─────────────────────────────────

const GOVERNANCE_COLUMNS: readonly KenshoColumnDef[] = Object.freeze([
  { name: 'schemaVersion', type: 'string' },
  { name: 'proposalOnly', type: 'boolean' },
  { name: 'grantsAuthority', type: 'boolean' },
  { name: 'dataEqualsAuthority', type: 'boolean' },
  { name: 'epistemicStatus', type: 'string' },
  { name: 'piiExcluded', type: 'boolean' },
  { name: 'r2Used', type: 'boolean' },
  { name: 'storageBackend', type: 'string' },
  { name: 'payloadRetentionMode', type: 'string' },
  { name: 'fullTextBytesHeld', type: 'integer' },
  { name: 'commercialOk', type: 'boolean' },
  { name: 'licenseVerified', type: 'boolean' },
  { name: 'sourceRefsJson', type: 'string' },
  { name: 'sourceRefCount', type: 'integer' },
  { name: 'primarySourceUrl', type: 'string' },
  { name: 'primarySourceSha256', type: 'string' },
  { name: 'falsificationCriteriaJson', type: 'string' },
  { name: 'falsificationCount', type: 'integer' },
  { name: 'geoRefsJson', type: 'string' },
  { name: 'geoRefCount', type: 'integer' },
  { name: 'primaryLat', type: 'double' },
  { name: 'primaryLon', type: 'double' },
  { name: 'primaryCountryIso3', type: 'string' },
]);

export const KENSHO_PRIMARY_KEYS: Readonly<Record<KenshoTableName, string>> = Object.freeze({
  KenshoSourceClaim: 'claimId',
  KenshoDisagreement: 'disagreementId',
  KenshoFinding: 'findingId',
  KenshoAllocationPlan: 'planId',
});

export const KENSHO_TITLE_PROPERTIES: Readonly<Record<KenshoTableName, string>> = Object.freeze({
  KenshoSourceClaim: 'indicatorLabel',
  KenshoDisagreement: 'summary',
  KenshoFinding: 'title',
  KenshoAllocationPlan: 'scope',
});

const col = (name: string, type: KenshoColumnDef['type']): KenshoColumnDef => ({ name, type });

export const KENSHO_TABLE_SCHEMAS: Readonly<Record<KenshoTableName, readonly KenshoColumnDef[]>> = Object.freeze({
  KenshoSourceClaim: Object.freeze([
    col('claimId', 'string'),
    col('domain', 'string'),
    col('track', 'string'),
    col('agency', 'string'),
    col('indicatorCode', 'string'),
    col('indicatorLabel', 'string'),
    col('entityCode', 'string'),
    col('period', 'string'),
    col('vintage', 'string'),
    col('value', 'double'),
    col('unit', 'string'),
    col('methodologyTag', 'string'),
    col('baseYear', 'integer'),
    col('seasonalAdjustment', 'string'),
    col('basketVersion', 'string'),
    col('accountingBasis', 'string'),
    col('observedAt', 'timestamp'),
    ...GOVERNANCE_COLUMNS,
  ]),
  KenshoDisagreement: Object.freeze([
    col('disagreementId', 'string'),
    col('domain', 'string'),
    col('track', 'string'),
    col('detectorKind', 'string'),
    col('entityCode', 'string'),
    col('indicatorCode', 'string'),
    col('period', 'string'),
    col('leftClaimId', 'string'),
    col('rightClaimId', 'string'),
    col('leftAgency', 'string'),
    col('rightAgency', 'string'),
    col('leftValue', 'double'),
    col('rightValue', 'double'),
    col('deltaAbs', 'double'),
    col('deltaRelPct', 'double'),
    col('toleranceAbs', 'double'),
    col('toleranceRelPct', 'double'),
    col('summary', 'string'),
    col('competingBenignExplanationsJson', 'string'),
    col('detectedAt', 'timestamp'),
    ...GOVERNANCE_COLUMNS,
  ]),
  KenshoFinding: Object.freeze([
    col('findingId', 'string'),
    col('domain', 'string'),
    col('track', 'string'),
    col('disagreementId', 'string'),
    col('detectorKind', 'string'),
    col('entityCode', 'string'),
    col('indicatorCode', 'string'),
    col('period', 'string'),
    col('title', 'string'),
    col('description', 'string'),
    col('severityBand', 'string'),
    col('competingBenignExplanationsJson', 'string'),
    col('structuralHypothesesJson', 'string'),
    col('recommendedVerificationStepsJson', 'string'),
    col('claimIdsJson', 'string'),
    col('murakumoEnrichmentDigest', 'string'),
    col('generatedAt', 'timestamp'),
    ...GOVERNANCE_COLUMNS,
  ]),
  KenshoAllocationPlan: Object.freeze([
    col('planId', 'string'),
    col('scope', 'string'),
    col('track', 'string'),
    col('findingIdsJson', 'string'),
    col('budgetType', 'string'),
    col('maxConcurrentSlots', 'integer'),
    col('headroomReserveSlots', 'integer'),
    col('priorityRank', 'integer'),
    col('rationale', 'string'),
    col('requiresOwner', 'boolean'),
    col('createdAt', 'timestamp'),
    ...GOVERNANCE_COLUMNS,
  ]),
});

function ddlTypeFor(type: KenshoColumnDef['type']): string {
  if (type === 'boolean') return 'BOOLEAN';
  if (type === 'integer') return 'INT';
  if (type === 'double') return 'DOUBLE';
  if (type === 'timestamp') return 'TIMESTAMP';
  return 'STRING';
}

export const KENSHO_DDL_STATEMENTS: Readonly<Record<KenshoTableName, string>> = Object.freeze(
  Object.fromEntries(
    KENSHO_TABLE_NAMES.map((tableName) => {
      const pk = KENSHO_PRIMARY_KEYS[tableName];
      const cols = KENSHO_TABLE_SCHEMAS[tableName].map((col) => {
        const suffix = col.name === pk ? ' NOT NULL' : '';
        return `  ${col.name} ${ddlTypeFor(col.type)}${suffix}`;
      });
      cols.push(`  PRIMARY KEY (${pk})`);
      const ddl = `-- Read-only Yataverse Ontology SQL / B2 snapshot projection (no Durable Objects)\nCREATE TABLE ${tableName} (\n${cols.join(',\n')}\n);`;
      return [tableName, ddl];
    }),
  ) as Record<KenshoTableName, string>,
);

export const KENSHO_DDL_SHA256 = sha256Prefixed(
  KENSHO_TABLE_NAMES.map((name) => KENSHO_DDL_STATEMENTS[name]).join('\n\n'),
);

export const KENSHO_RELATIONS: readonly KenshoRelationSpec[] = Object.freeze([
  {
    apiName: 'disagreement-left-claim',
    sourceObjectType: 'KenshoSourceClaim',
    sourceRelationApiName: 'left_disagreements',
    targetObjectType: 'KenshoDisagreement',
    targetRelationApiName: 'left_claim',
    backingObjectType: 'KenshoSourceClaim',
    sourceKeyColumn: 'claimId',
    targetKeyColumn: 'leftClaimId',
  },
  {
    apiName: 'finding-disagreement',
    sourceObjectType: 'KenshoDisagreement',
    sourceRelationApiName: 'findings',
    targetObjectType: 'KenshoFinding',
    targetRelationApiName: 'disagreement',
    backingObjectType: 'KenshoDisagreement',
    sourceKeyColumn: 'disagreementId',
    targetKeyColumn: 'disagreementId',
  },
]);

export function kenshoConnectorId(table: KenshoTableName): string {
  return `${KENSHO_ONTOLOGY_ID}.${table}`;
}

export function kenshoAllowedSources(tables: readonly KenshoTableName[] = KENSHO_TABLE_NAMES): string[] {
  return tables.map((table) => kenshoConnectorId(table));
}

export function kenshoObjectTypes() {
  return KENSHO_TABLE_NAMES.map((tableName) => ({
    id: tableName,
    name: tableName,
    key: [KENSHO_PRIMARY_KEYS[tableName]],
    titleProperty: KENSHO_TITLE_PROPERTIES[tableName],
    attributes: Object.fromEntries(KENSHO_TABLE_SCHEMAS[tableName].map((col) => [col.name, col.type])),
  }));
}

export function kenshoConnectors() {
  return KENSHO_TABLE_NAMES.map((tableName) => ({
    id: kenshoConnectorId(tableName),
    name: tableName,
    objectType: tableName,
    status: 'implemented' as const,
  }));
}

export function kenshoSqlTables(): Record<KenshoTableName, DatasetTable> {
  return Object.fromEntries(
    KENSHO_TABLE_NAMES.map((tableName) => [
      tableName,
      {
        columns: KENSHO_TABLE_SCHEMAS[tableName].map((c) => ({ name: c.name, type: c.type })),
        rows: [],
      },
    ]),
  ) as unknown as Record<KenshoTableName, DatasetTable>;
}

export function kenshoDatasetSqlTables(): Map<string, SqlTable> {
  const tables = kenshoSqlTables();
  return new Map(
    KENSHO_TABLE_NAMES.map((name) => [name.toLowerCase(), datasetSqlTable(name, tables[name])]),
  );
}

// ── Row Projections (every declared attribute explicitly present, null never undefined) ──

function projectGovernanceEnvelope(record: KenshoGovernanceEnvelope): Record<string, unknown> {
  const primarySource = record.sourceRefs[0] ?? null;
  const geoRefs = record.geoRefs ?? [];
  const primaryGeo = geoRefs[0] ?? null;
  return {
    schemaVersion: record.schemaVersion,
    proposalOnly: record.proposalOnly,
    grantsAuthority: record.grantsAuthority,
    dataEqualsAuthority: record.dataEqualsAuthority,
    epistemicStatus: record.epistemicStatus,
    piiExcluded: record.piiExcluded,
    r2Used: record.r2Used,
    storageBackend: record.storageBackend,
    payloadRetentionMode: record.payloadRetentionMode ?? 'metadata-only',
    fullTextBytesHeld: record.fullTextBytesHeld,
    commercialOk: record.commercialOk ?? false,
    licenseVerified: record.licenseVerified ?? false,
    sourceRefsJson: canonicalJsonStringify(record.sourceRefs),
    sourceRefCount: record.sourceRefs.length,
    primarySourceUrl: primarySource ? primarySource.url : null,
    primarySourceSha256: primarySource ? primarySource.sha256 : null,
    falsificationCriteriaJson: canonicalJsonStringify(record.falsificationCriteria),
    falsificationCount: record.falsificationCriteria.length,
    geoRefsJson: canonicalJsonStringify(geoRefs),
    geoRefCount: geoRefs.length,
    primaryLat: primaryGeo ? primaryGeo.lat : null,
    primaryLon: primaryGeo ? primaryGeo.lon : null,
    primaryCountryIso3: primaryGeo?.countryIso3 ?? null,
  };
}

export function projectSourceClaimToSqlRow(claim: KenshoSourceClaim): Record<string, unknown> {
  return {
    claimId: claim.claimId,
    domain: claim.domain,
    track: claim.track,
    agency: claim.agency,
    indicatorCode: claim.indicatorCode,
    indicatorLabel: claim.indicatorLabel,
    entityCode: claim.entityCode,
    period: claim.period,
    vintage: claim.vintage,
    value: claim.value ?? null,
    unit: claim.unit,
    methodologyTag: claim.methodologyTag,
    baseYear: claim.baseYear ?? null,
    seasonalAdjustment: claim.seasonalAdjustment ?? null,
    basketVersion: claim.basketVersion ?? null,
    accountingBasis: claim.accountingBasis ?? null,
    observedAt: claim.observedAt,
    ...projectGovernanceEnvelope(claim),
  };
}

export function projectDisagreementToSqlRow(disagreement: KenshoDisagreement): Record<string, unknown> {
  return {
    disagreementId: disagreement.disagreementId,
    domain: disagreement.domain,
    track: disagreement.track,
    detectorKind: disagreement.detectorKind,
    entityCode: disagreement.entityCode,
    indicatorCode: disagreement.indicatorCode,
    period: disagreement.period,
    leftClaimId: disagreement.leftClaimId,
    rightClaimId: disagreement.rightClaimId ?? null,
    leftAgency: disagreement.leftAgency,
    rightAgency: disagreement.rightAgency ?? null,
    leftValue: disagreement.leftValue ?? null,
    rightValue: disagreement.rightValue ?? null,
    deltaAbs: disagreement.deltaAbs ?? null,
    deltaRelPct: disagreement.deltaRelPct ?? null,
    toleranceAbs: disagreement.toleranceAbs ?? null,
    toleranceRelPct: disagreement.toleranceRelPct ?? null,
    summary: disagreement.summary,
    competingBenignExplanationsJson: canonicalJsonStringify(disagreement.competingBenignExplanations),
    detectedAt: disagreement.detectedAt,
    ...projectGovernanceEnvelope(disagreement),
  };
}

export function projectFindingToSqlRow(finding: KenshoFinding): Record<string, unknown> {
  return {
    findingId: finding.findingId,
    domain: finding.domain,
    track: finding.track,
    disagreementId: finding.disagreementId,
    detectorKind: finding.detectorKind,
    entityCode: finding.entityCode,
    indicatorCode: finding.indicatorCode,
    period: finding.period,
    title: finding.title,
    description: finding.description,
    severityBand: finding.severityBand,
    competingBenignExplanationsJson: canonicalJsonStringify(finding.competingBenignExplanations),
    structuralHypothesesJson: canonicalJsonStringify(finding.structuralHypotheses),
    recommendedVerificationStepsJson: canonicalJsonStringify(finding.recommendedVerificationSteps),
    claimIdsJson: canonicalJsonStringify(finding.claimIds),
    murakumoEnrichmentDigest: finding.murakumoEnrichmentDigest ?? null,
    generatedAt: finding.generatedAt,
    ...projectGovernanceEnvelope(finding),
  };
}

export function projectAllocationPlanToSqlRow(plan: KenshoAllocationPlan): Record<string, unknown> {
  return {
    planId: plan.planId,
    scope: plan.scope,
    track: plan.track,
    findingIdsJson: canonicalJsonStringify(plan.findingIds),
    budgetType: plan.budgetType,
    maxConcurrentSlots: plan.maxConcurrentSlots,
    headroomReserveSlots: plan.headroomReserveSlots,
    priorityRank: plan.priorityRank,
    rationale: plan.rationale,
    requiresOwner: plan.requiresOwner,
    createdAt: plan.createdAt,
    ...projectGovernanceEnvelope(plan),
  };
}

export function buildKenshoFacts(bundle: KenshoBundle): Array<Record<string, unknown>> {
  return [
    ...bundle.claims.map((claim) => ({
      id: `KenshoSourceClaim:${claim.claimId}`,
      connectorId: kenshoConnectorId('KenshoSourceClaim'),
      ...projectSourceClaimToSqlRow(claim),
    })),
    ...bundle.disagreements.map((disagreement) => ({
      id: `KenshoDisagreement:${disagreement.disagreementId}`,
      connectorId: kenshoConnectorId('KenshoDisagreement'),
      ...projectDisagreementToSqlRow(disagreement),
    })),
    ...bundle.findings.map((finding) => ({
      id: `KenshoFinding:${finding.findingId}`,
      connectorId: kenshoConnectorId('KenshoFinding'),
      ...projectFindingToSqlRow(finding),
    })),
    ...bundle.allocationPlans.map((plan) => ({
      id: `KenshoAllocationPlan:${plan.planId}`,
      connectorId: kenshoConnectorId('KenshoAllocationPlan'),
      ...projectAllocationPlanToSqlRow(plan),
    })),
  ];
}

export interface KenshoSnapshotBuildResult {
  built: ReturnType<typeof buildOntologySnapshot>;
  verified: ReturnType<typeof verifyOntologySnapshot>;
  basisCid: string;
  carBytes: Uint8Array;
  schemaDdlSha256: string;
  b2Compatible: true;
  durableObjectsUsed: false;
  r2Used: false;
}

/** Validates a KenshoBundle fail-closed and builds + verifies a DAG-CBOR Yataverse snapshot. */
export function buildKenshoOntologySnapshot(
  bundle: KenshoBundle,
  opts: { id?: string; sqlFunctions?: unknown[] } = {},
): KenshoSnapshotBuildResult {
  const validation = validateKenshoBundle(bundle);
  if (!validation.ok) {
    const summary = validation.issues.slice(0, 8).map((i) => `${i.path}: ${i.code} (${i.message})`).join('; ');
    throw new Error(`KenshoBundle validation failed (${validation.issues.length} issue(s)): ${summary}`);
  }
  const built = buildOntologySnapshot({
    id: opts.id ?? 'kensho-ontology-snapshot',
    includeDefaults: false,
    objectTypes: kenshoObjectTypes(),
    connectors: kenshoConnectors(),
    relations: [...KENSHO_RELATIONS],
    facts: buildKenshoFacts(validation.value),
    ...(opts.sqlFunctions && opts.sqlFunctions.length > 0 ? { sqlFunctions: opts.sqlFunctions } : {}),
  });
  const verified = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  return {
    built,
    verified,
    basisCid: built.basisCid,
    carBytes: built.carBytes,
    schemaDdlSha256: KENSHO_DDL_SHA256,
    b2Compatible: true,
    durableObjectsUsed: false,
    r2Used: false,
  };
}
