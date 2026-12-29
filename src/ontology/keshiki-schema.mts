// Keshiki Imagery Yataverse Ontology SQL Schema (codex:AWAI-4769 / parent AWAI-4766 / item:1667).
//
// Additive, fail-closed, B2-backed snapshot compatible (no Durable Objects, r2Used=false).
// Data != Authority: every detected object hypothesis, change detection delta, surface
// reconstruction artifact, and entity link is read-only hypothesis/proposal state.
// Auto-promotion to `observed`, empty falsifiers, unblurred street-view imagery / raw face
// or license-plate fields, verdict/accusation/PII fields, and non-L0 scale mixing are
// strictly rejected at validation time.
import { createHash } from 'node:crypto';
import { datasetSqlTable, type DatasetTable } from '../foundry-dataset-tables.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../ontology.mts';
import type { SqlTable } from '../osdk/sql-object-set-tables.mts';

// ── Constants & Fail-Closed Guardrails ───────────────────────────────────────

export const KESHIKI_SCHEMA_VERSION = 'awai.keshiki.imagery.v1' as const;
export const KESHIKI_ONTOLOGY_ID = 'keshiki' as const;
export const KESHIKI_ONTOLOGY_RID = 'ri.ontology.yataverse.ontology.keshiki' as const;
export const KESHIKI_ALLOWED_SCALE_LEVEL = 'L0-earth-surface' as const;

export const KESHIKI_MODALITIES = Object.freeze([
  'satellite-optical',
  'satellite-sar',
  'streetview-panorama',
  'streetview-perspective',
] as const);

export const KESHIKI_STREETVIEW_MODALITIES = Object.freeze([
  'streetview-panorama',
  'streetview-perspective',
] as const);

export const KESHIKI_PII_GATE_STATUSES = Object.freeze([
  'metadata-only',
  'redacted-verified',
  'not-applicable-orbital',
] as const);

export const KESHIKI_STREETVIEW_ALLOWED_PII_STATUSES = Object.freeze([
  'metadata-only',
  'redacted-verified',
] as const);

export const KESHIKI_DATA_ORIGINS = Object.freeze([
  'real-public-probe',
  'synthetic-contract-check',
] as const);

export const KESHIKI_OBJECT_CLASSES = Object.freeze([
  'building',
  'vessel',
  'aircraft',
  'port-crane',
  'solar-array',
  'flood-extent',
  'road-surface',
  'vegetation',
  'construction-site',
  'bridge',
  'storage-tank',
] as const);

export const KESHIKI_CHANGE_KINDS = Object.freeze([
  'new-structure',
  'demolition',
  'vessel-arrival',
  'vessel-departure',
  'flood-expansion',
  'land-clearing',
  'solar-expansion',
  'no-change',
] as const);

export const KESHIKI_RECONSTRUCTION_METHODS = Object.freeze([
  'gsplat-3dgs',
  'colmap-sfm',
  'dem-mesh',
] as const);

export const KESHIKI_RECONSTRUCTION_FORMATS = Object.freeze([
  'ply',
  'splat',
  'glb',
  'metadata-only',
] as const);

export const KESHIKI_EXECUTION_PLANES = Object.freeze([
  'gad-vulkan',
  'awai-vm-android',
] as const);

export const KESHIKI_TARGET_DOMAINS = Object.freeze([
  'chikyu-kukan',
  'hojin-chishiki',
  'industrial-isic',
  'kinyu-kessai',
] as const);

export const KESHIKI_RELATION_KINDS = Object.freeze([
  'spatial-coincidence',
  'footprint-match',
  'port-berth-match',
  'runway-match',
] as const);

export const KESHIKI_AUDIT_STATUSES = Object.freeze([
  'admitted',
  'blocked-api-key-required',
  'blocked-license-unverified',
  'blocked-network',
  'rejected-pii-gate',
] as const);

export const KESHIKI_TABLE_NAMES = Object.freeze([
  'ImagerySceneObservation',
  'DetectedObjectHypothesis',
  'ChangeDetectionDelta',
  'SurfaceReconstructionArtifact',
  'ImageryToEntityLink',
  'KeshikiSourceAuditEntry',
] as const);

export const KESHIKI_GUARDRAILS = Object.freeze({
  schemaVersion: KESHIKI_SCHEMA_VERSION,
  scaleLevel: KESHIKI_ALLOWED_SCALE_LEVEL,
  proposalOnly: true as const,
  grantsAuthority: false as const,
  dataEqualsAuthority: false as const,
  executionEnabled: false as const,
  epistemicStatus: 'hypothesis' as const,
  observedPromotion: 'forbidden' as const,
  verdictProhibited: true as const,
  piiExcluded: true as const,
  fullTextBytesHeld: 0 as const,
  b2Compatible: true as const,
  b2BackedOnly: true as const,
  durableObjectsUsed: false as const,
  r2Used: false as const,
});

export const KESHIKI_FORBIDDEN_VERDICT_FIELDS = Object.freeze([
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

export const KESHIKI_FORBIDDEN_PII_FIELDS = Object.freeze([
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
  'rawFace',
  'rawFaceFlag',
  'faceDetected',
  'faceBbox',
  'faceEmbedding',
  'faceEncoding',
  'biometricId',
  'licensePlate',
  'plateNumber',
  'rawPlate',
  'rawPlateFlag',
  'unblurredFace',
  'unblurredPlate',
  'unblurredFaces',
  'unblurredPlates',
  'hasUnblurredFace',
  'hasUnblurredPlate',
  'rawFacesPresent',
  'rawPlatesPresent',
] as const);

const FORBIDDEN_VERDICT_KEY_SET = new Set<string>(KESHIKI_FORBIDDEN_VERDICT_FIELDS.map((k) => k.toLowerCase()));
const FORBIDDEN_VERDICT_REGEX = /verdict|guilt|accusation|fraud|culpab|malfeasance|indict|prosecut/i;
const FORBIDDEN_PII_KEY_SET = new Set<string>(KESHIKI_FORBIDDEN_PII_FIELDS.map((k) => k.toLowerCase()));
const FORBIDDEN_PII_REGEX = /(?:^|[_-])(?:email|phone|mobile|ssn|mynumber|passport|patient|birthdate|dob|bankaccount|creditcard|personaldata|piipayload|raw_?face|raw_?plate|license_?plate|face_?bbox|face_?embedding|face_?encoding|unblurred_?faces?|unblurred_?plates?|biometric)(?:$|[_-])/i;

const SHA256_REGEX = /^(?:sha256:)?[0-9a-f]{64}$/i;
const CID_LIKE_REGEX = /^(?:bafy|bafk|bafz|Qm)[a-zA-Z0-9]{7,}$/;
const ISO_TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const CONNECTOR_ID_REGEX = /^[a-zA-Z][a-zA-Z0-9._/-]{0,127}$/;

// ── Core Types ───────────────────────────────────────────────────────────────

export type KeshikiModality = (typeof KESHIKI_MODALITIES)[number];
export type KeshikiPiiGateStatus = (typeof KESHIKI_PII_GATE_STATUSES)[number];
export type KeshikiDataOrigin = (typeof KESHIKI_DATA_ORIGINS)[number];
export type KeshikiObjectClass = (typeof KESHIKI_OBJECT_CLASSES)[number];
export type KeshikiChangeKind = (typeof KESHIKI_CHANGE_KINDS)[number];
export type KeshikiReconstructionMethod = (typeof KESHIKI_RECONSTRUCTION_METHODS)[number];
export type KeshikiReconstructionFormat = (typeof KESHIKI_RECONSTRUCTION_FORMATS)[number];
export type KeshikiExecutionPlane = (typeof KESHIKI_EXECUTION_PLANES)[number];
export type KeshikiTargetDomain = (typeof KESHIKI_TARGET_DOMAINS)[number];
export type KeshikiRelationKind = (typeof KESHIKI_RELATION_KINDS)[number];
export type KeshikiAuditStatus = (typeof KESHIKI_AUDIT_STATUSES)[number];
export type KeshikiTableName = (typeof KESHIKI_TABLE_NAMES)[number];

export interface ImagerySceneObservation {
  sceneId: string;
  modality: KeshikiModality;
  sourceId: string;
  sourceLicense: string;
  commercialOk: boolean;
  licenseVerified: boolean;
  scaleLevel: typeof KESHIKI_ALLOWED_SCALE_LEVEL;
  lat: number;
  lon: number;
  bboxJson: string;
  capturedAt: string;
  recordedAt: string;
  /** Unmeasured values stay null; never coerce null to 0. */
  cloudCoverPct: number | null;
  gsdMeters: number | null;
  piiGateStatus: KeshikiPiiGateStatus;
  b2PackCid: string | null;
  sha256Digest: string;
  dataOrigin: KeshikiDataOrigin;
  source: string;
}

export interface DetectedObjectHypothesis {
  objectId: string;
  sceneId: string;
  objectClass: KeshikiObjectClass;
  scaleLevel: typeof KESHIKI_ALLOWED_SCALE_LEVEL;
  lat: number;
  lon: number;
  bboxJson: string;
  confidence: number | null;
  detectorId: string;
  epistemicStatus: 'hypothesis';
  observedPromotion: 'forbidden';
  verdictProhibited: true;
  proposalOnly: true;
  grantsAuthority: false;
  dataEqualsAuthority: false;
  executionEnabled?: false;
  piiExcluded?: true;
  fullTextBytesHeld?: 0;
  falsifiersJson: string;
  inputsDigest: string;
  source: string;
}

export interface ChangeDetectionDelta {
  deltaId: string;
  beforeSceneId: string;
  afterSceneId: string;
  changeKind: KeshikiChangeKind;
  validFrom: string;
  validTo: string;
  magnitudeScore: number | null;
  spectralDeltaNdvi: number | null;
  spectralDeltaNdbi: number | null;
  spectralDeltaNdwi: number | null;
  epistemicStatus: 'hypothesis';
  observedPromotion: 'forbidden';
  verdictProhibited: true;
  falsifiersJson: string;
  source: string;
}

export interface SurfaceReconstructionArtifact {
  artifactId: string;
  sceneGroupId: string;
  method: KeshikiReconstructionMethod;
  splatCount: number | null;
  format: KeshikiReconstructionFormat;
  executionPlane: KeshikiExecutionPlane;
  b2ManifestCid: string | null;
  archiveSha256: string;
  piiGateStatus: KeshikiPiiGateStatus;
  legacyOriginRef: string | null;
  epistemicStatus: 'hypothesis';
  observedPromotion: 'forbidden';
  verdictProhibited: true;
  falsifiersJson: string;
  source: string;
}

export interface ImageryToEntityLink {
  linkId: string;
  objectId: string;
  targetDomain: KeshikiTargetDomain;
  targetEntityId: string;
  relationKind: KeshikiRelationKind;
  epistemicStatus: 'hypothesis';
  observedPromotion: 'forbidden';
  verdictProhibited: true;
  falsifiersJson: string;
  promptSha256: string | null;
  evidenceDigest: string;
  source: string;
}

export interface KeshikiSourceAuditEntry {
  auditId: string;
  sourceId: string;
  modality: KeshikiModality;
  httpsUrl: string;
  licenseTag: string;
  commercialOk: boolean;
  apiKeyRequired: boolean;
  status: KeshikiAuditStatus;
  checkedAt: string;
  fullTextBytesHeld: 0;
  source: string;
}

export interface KeshikiBundle {
  scenes: readonly ImagerySceneObservation[];
  detectedObjects: readonly DetectedObjectHypothesis[];
  changeDeltas: readonly ChangeDetectionDelta[];
  reconstructions: readonly SurfaceReconstructionArtifact[];
  entityLinks: readonly ImageryToEntityLink[];
  sourceAudits: readonly KeshikiSourceAuditEntry[];
}

export interface ValidationIssue {
  code: string;
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; value: T; issues: [] }
  | { ok: false; issues: ValidationIssue[] };

export interface KeshikiColumnDef {
  name: string;
  type: 'string' | 'double' | 'integer' | 'boolean' | 'timestamp';
}

export interface KeshikiRelationSpec {
  apiName: string;
  sourceObjectType: KeshikiTableName;
  sourceRelationApiName: string;
  targetObjectType: KeshikiTableName;
  targetRelationApiName: string;
  backingObjectType: KeshikiTableName;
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
    return { code: 'invalid-url', path: 'httpsUrl', message: 'httpsUrl must be a non-empty HTTPS string' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { code: 'invalid-url', path: 'httpsUrl', message: `malformed URL: ${rawUrl}` };
  }
  if (parsed.protocol !== 'https:') {
    return { code: 'non-https-url', path: 'httpsUrl', message: `HTTPS required, got ${parsed.protocol}` };
  }
  if (parsed.username || parsed.password) {
    return { code: 'url-credentials-forbidden', path: 'httpsUrl', message: 'URL credentials are forbidden' };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) {
    return { code: 'invalid-url-host', path: 'httpsUrl', message: 'URL hostname is empty' };
  }
  if (
    host === 'localhost'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.internal')
  ) {
    return { code: 'ssrf-blocked-host', path: 'httpsUrl', message: `blocked internal hostname: ${host}` };
  }
  if (/(^|\.)gftd\./.test(host)) {
    return { code: 'scope-excluded-host', path: 'httpsUrl', message: `blocked *.gftd.* host: ${host}` };
  }
  if (isBlockedIpv4(host) || isBlockedIpv6(host)) {
    return { code: 'ssrf-blocked-ip', path: 'httpsUrl', message: `blocked private/loopback/metadata IP: ${host}` };
  }
  return null;
}

/** Recursively scans object keys for forbidden verdict/guilt/fraud, PII, or raw face/plate fields. */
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
          message: `forbidden verdict/guilt/accusation field "${key}" is not allowed in Keshiki records`,
        });
      }
      if (
        key !== 'piiExcluded'
        && key !== 'piiGateStatus'
        && (FORBIDDEN_PII_KEY_SET.has(lower) || FORBIDDEN_PII_REGEX.test(key))
      ) {
        issues.push({
          code: 'forbidden-pii-field',
          path: nextPath,
          message: `forbidden PII / raw face / license-plate field "${key}" is not allowed in Keshiki records`,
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

/** Validates bboxJson as [minLon, minLat, maxLon, maxLat] and optional point containment. */
export function validateBboxJson(
  raw: unknown,
  point?: { lat: unknown; lon: unknown },
  path = 'bboxJson',
): { ok: true; bbox: [number, number, number, number]; issues: [] } | { ok: false; bbox: null; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return {
      ok: false,
      bbox: null,
      issues: [{ code: 'invalid-bbox-json', path, message: 'bboxJson must be a JSON string [minLon, minLat, maxLon, maxLat]' }],
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      bbox: null,
      issues: [{ code: 'invalid-bbox-json', path, message: 'bboxJson must be valid JSON' }],
    };
  }
  if (!Array.isArray(parsed) || parsed.length !== 4 || !parsed.every((n) => isFiniteNumber(n))) {
    return {
      ok: false,
      bbox: null,
      issues: [{ code: 'invalid-bbox-array', path, message: 'bboxJson must contain 4 finite numbers [minLon, minLat, maxLon, maxLat]' }],
    };
  }
  const [minLon, minLat, maxLon, maxLat] = parsed as [number, number, number, number];
  if (minLon < -180 || maxLon > 180 || minLon > maxLon) {
    issues.push({ code: 'invalid-bbox-lon', path, message: 'bbox longitudes must satisfy -180 <= minLon <= maxLon <= 180' });
  }
  if (minLat < -90 || maxLat > 90 || minLat > maxLat) {
    issues.push({ code: 'invalid-bbox-lat', path, message: 'bbox latitudes must satisfy -90 <= minLat <= maxLat <= 90' });
  }
  if (point && isFiniteNumber(point.lat) && isFiniteNumber(point.lon)) {
    if (point.lon < minLon || point.lon > maxLon || point.lat < minLat || point.lat > maxLat) {
      issues.push({
        code: 'point-outside-bbox',
        path,
        message: `point (${point.lat}, ${point.lon}) lies outside bbox [${minLon}, ${minLat}, ${maxLon}, ${maxLat}]`,
      });
    }
  }
  if (issues.length > 0) return { ok: false, bbox: null, issues };
  return { ok: true, bbox: [minLon, minLat, maxLon, maxLat], issues: [] };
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
  if (record.scaleLevel !== undefined && record.scaleLevel !== KESHIKI_ALLOWED_SCALE_LEVEL) {
    issues.push({
      code: 'invalid-scale-level',
      path: 'scaleLevel',
      message: `scaleLevel must be "${KESHIKI_ALLOWED_SCALE_LEVEL}" (L1-L4 mixing forbidden)`,
    });
  }
  if (record.piiGateStatus === 'unblurred-rejected') {
    issues.push({
      code: 'pii-gate-unblurred-rejected',
      path: 'piiGateStatus',
      message: 'unblurred-rejected imagery is forbidden by the Keshiki PII gate',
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

function checkNullableCidField(record: Record<string, unknown>, key: string): ValidationIssue[] {
  const v = record[key];
  if (v === null) return [];
  if (typeof v !== 'string' || !CID_LIKE_REGEX.test(v)) {
    return [{
      code: 'invalid-cid',
      path: key,
      message: `${key} must be a valid CID string or null`,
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

function checkNullableFiniteNumber(
  record: Record<string, unknown>,
  key: string,
  bounds?: { min?: number; max?: number; gtMin?: number },
): ValidationIssue[] {
  const v = record[key];
  if (v === null) return [];
  if (!isFiniteNumber(v)) {
    return [{ code: 'invalid-nullable-number', path: key, message: `${key} must be a finite number or null (unmeasured)` }];
  }
  if (bounds?.min !== undefined && v < bounds.min) {
    return [{ code: 'number-out-of-range', path: key, message: `${key} must be >= ${bounds.min} or null` }];
  }
  if (bounds?.gtMin !== undefined && v <= bounds.gtMin) {
    return [{ code: 'number-out-of-range', path: key, message: `${key} must be > ${bounds.gtMin} or null` }];
  }
  if (bounds?.max !== undefined && v > bounds.max) {
    return [{ code: 'number-out-of-range', path: key, message: `${key} must be <= ${bounds.max} or null` }];
  }
  return [];
}

function checkLatLon(record: Record<string, unknown>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isFiniteNumber(record.lat) || record.lat < -90 || record.lat > 90) {
    issues.push({ code: 'invalid-lat', path: 'lat', message: 'lat must be a finite number in [-90, 90]' });
  }
  if (!isFiniteNumber(record.lon) || record.lon < -180 || record.lon > 180) {
    issues.push({ code: 'invalid-lon', path: 'lon', message: 'lon must be a finite number in [-180, 180]' });
  }
  return issues;
}

function checkHypothesisFlags(record: Record<string, unknown>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (record.epistemicStatus !== 'hypothesis') {
    issues.push({
      code: 'observed-promotion-forbidden',
      path: 'epistemicStatus',
      message: 'epistemicStatus must remain "hypothesis" (observed auto-promotion forbidden)',
    });
  }
  if (record.observedPromotion !== 'forbidden') {
    issues.push({
      code: 'observed-promotion-forbidden',
      path: 'observedPromotion',
      message: 'observedPromotion must be "forbidden"',
    });
  }
  if (record.verdictProhibited !== true) {
    issues.push({
      code: 'verdict-prohibited-required',
      path: 'verdictProhibited',
      message: 'verdictProhibited must be true',
    });
  }
  const falsifiers = validateFalsifiersJson(record.falsifiersJson, 'falsifiersJson');
  if (!falsifiers.ok) issues.push(falsifiers.issue);
  return issues;
}

function checkResult<T>(value: unknown, issues: ValidationIssue[]): ValidationResult<T> {
  return issues.length === 0 ? { ok: true, value: value as T, issues: [] } : { ok: false, issues };
}

function isStreetviewModality(modality: unknown): boolean {
  return KESHIKI_STREETVIEW_MODALITIES.includes(modality as (typeof KESHIKI_STREETVIEW_MODALITIES)[number]);
}

// ── Individual ObjectType Validators ─────────────────────────────────────────

export function validateImagerySceneObservation(value: unknown): ValidationResult<ImagerySceneObservation> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'ImagerySceneObservation must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateCommonGuardrailOverrides(value),
    ...checkRequiredStrings(value, ['sceneId', 'sourceId', 'sourceLicense']),
    ...checkLatLon(value),
    ...checkTimeWindow(value, 'capturedAt', 'recordedAt'),
    ...checkNullableFiniteNumber(value, 'cloudCoverPct', { min: 0, max: 100 }),
    ...checkNullableFiniteNumber(value, 'gsdMeters', { gtMin: 0 }),
    ...checkNullableCidField(value, 'b2PackCid'),
    ...checkSha256Field(value, 'sha256Digest'),
    ...checkSourceTag(value),
  ];
  const bbox = validateBboxJson(value.bboxJson, { lat: value.lat, lon: value.lon }, 'bboxJson');
  if (!bbox.ok) issues.push(...bbox.issues);

  if (!KESHIKI_MODALITIES.includes(value.modality as KeshikiModality)) {
    issues.push({ code: 'invalid-modality', path: 'modality', message: `modality must be one of ${KESHIKI_MODALITIES.join(', ')}` });
  }
  if (typeof value.commercialOk !== 'boolean') {
    issues.push({ code: 'invalid-commercial-ok', path: 'commercialOk', message: 'commercialOk must be a boolean' });
  }
  if (typeof value.licenseVerified !== 'boolean') {
    issues.push({ code: 'invalid-license-verified', path: 'licenseVerified', message: 'licenseVerified must be a boolean' });
  }
  if (value.scaleLevel !== KESHIKI_ALLOWED_SCALE_LEVEL) {
    issues.push({ code: 'invalid-scale-level', path: 'scaleLevel', message: `scaleLevel must be "${KESHIKI_ALLOWED_SCALE_LEVEL}"` });
  }
  if (!KESHIKI_DATA_ORIGINS.includes(value.dataOrigin as KeshikiDataOrigin)) {
    issues.push({ code: 'invalid-data-origin', path: 'dataOrigin', message: `dataOrigin must be one of ${KESHIKI_DATA_ORIGINS.join(', ')}` });
  }
  if (isStreetviewModality(value.modality)) {
    if (!KESHIKI_STREETVIEW_ALLOWED_PII_STATUSES.includes(value.piiGateStatus as (typeof KESHIKI_STREETVIEW_ALLOWED_PII_STATUSES)[number])) {
      issues.push({
        code: 'streetview-pii-gate-failed',
        path: 'piiGateStatus',
        message: 'street-view scenes must carry piiGateStatus "redacted-verified" or "metadata-only"',
      });
    }
  } else if (!KESHIKI_PII_GATE_STATUSES.includes(value.piiGateStatus as KeshikiPiiGateStatus)) {
    issues.push({
      code: 'invalid-pii-gate-status',
      path: 'piiGateStatus',
      message: `piiGateStatus must be one of ${KESHIKI_PII_GATE_STATUSES.join(', ')}`,
    });
  }
  if (value.b2PackCid !== null && (value.commercialOk !== true || value.licenseVerified !== true)) {
    issues.push({
      code: 'b2-pack-license-denied',
      path: 'b2PackCid',
      message: 'non-null b2PackCid requires commercialOk=true and licenseVerified=true',
    });
  }
  return checkResult<ImagerySceneObservation>(value, issues);
}

export function validateDetectedObjectHypothesis(value: unknown): ValidationResult<DetectedObjectHypothesis> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'DetectedObjectHypothesis must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateCommonGuardrailOverrides(value),
    ...checkRequiredStrings(value, ['objectId', 'sceneId', 'detectorId']),
    ...checkLatLon(value),
    ...checkNullableFiniteNumber(value, 'confidence', { min: 0, max: 1 }),
    ...checkHypothesisFlags(value),
    ...checkSha256Field(value, 'inputsDigest'),
    ...checkSourceTag(value),
  ];
  const bbox = validateBboxJson(value.bboxJson, { lat: value.lat, lon: value.lon }, 'bboxJson');
  if (!bbox.ok) issues.push(...bbox.issues);

  if (!KESHIKI_OBJECT_CLASSES.includes(value.objectClass as KeshikiObjectClass)) {
    issues.push({ code: 'invalid-object-class', path: 'objectClass', message: `objectClass must be one of ${KESHIKI_OBJECT_CLASSES.join(', ')}` });
  }
  if (value.scaleLevel !== KESHIKI_ALLOWED_SCALE_LEVEL) {
    issues.push({ code: 'invalid-scale-level', path: 'scaleLevel', message: `scaleLevel must be "${KESHIKI_ALLOWED_SCALE_LEVEL}"` });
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
  return checkResult<DetectedObjectHypothesis>(value, issues);
}

export function validateChangeDetectionDelta(value: unknown): ValidationResult<ChangeDetectionDelta> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'ChangeDetectionDelta must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateCommonGuardrailOverrides(value),
    ...checkRequiredStrings(value, ['deltaId', 'beforeSceneId', 'afterSceneId']),
    ...checkTimeWindow(value, 'validFrom', 'validTo'),
    ...checkNullableFiniteNumber(value, 'magnitudeScore', { min: 0, max: 1 }),
    ...checkNullableFiniteNumber(value, 'spectralDeltaNdvi', { min: -2, max: 2 }),
    ...checkNullableFiniteNumber(value, 'spectralDeltaNdbi', { min: -2, max: 2 }),
    ...checkNullableFiniteNumber(value, 'spectralDeltaNdwi', { min: -2, max: 2 }),
    ...checkHypothesisFlags(value),
    ...checkSourceTag(value),
  ];
  if (
    isNonEmptyString(value.beforeSceneId)
    && isNonEmptyString(value.afterSceneId)
    && value.beforeSceneId === value.afterSceneId
  ) {
    issues.push({ code: 'self-change-delta-forbidden', path: 'afterSceneId', message: 'beforeSceneId and afterSceneId must differ' });
  }
  if (!KESHIKI_CHANGE_KINDS.includes(value.changeKind as KeshikiChangeKind)) {
    issues.push({ code: 'invalid-change-kind', path: 'changeKind', message: `changeKind must be one of ${KESHIKI_CHANGE_KINDS.join(', ')}` });
  }
  return checkResult<ChangeDetectionDelta>(value, issues);
}

export function validateSurfaceReconstructionArtifact(value: unknown): ValidationResult<SurfaceReconstructionArtifact> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'SurfaceReconstructionArtifact must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateCommonGuardrailOverrides(value),
    ...checkRequiredStrings(value, ['artifactId', 'sceneGroupId']),
    ...checkNullableCidField(value, 'b2ManifestCid'),
    ...checkSha256Field(value, 'archiveSha256'),
    ...checkHypothesisFlags(value),
    ...checkSourceTag(value),
  ];
  if (!KESHIKI_RECONSTRUCTION_METHODS.includes(value.method as KeshikiReconstructionMethod)) {
    issues.push({ code: 'invalid-reconstruction-method', path: 'method', message: `method must be one of ${KESHIKI_RECONSTRUCTION_METHODS.join(', ')}` });
  }
  if (value.splatCount !== null && (typeof value.splatCount !== 'number' || !Number.isInteger(value.splatCount) || value.splatCount < 0)) {
    issues.push({ code: 'invalid-splat-count', path: 'splatCount', message: 'splatCount must be a non-negative integer or null' });
  }
  if (!KESHIKI_RECONSTRUCTION_FORMATS.includes(value.format as KeshikiReconstructionFormat)) {
    issues.push({ code: 'invalid-reconstruction-format', path: 'format', message: `format must be one of ${KESHIKI_RECONSTRUCTION_FORMATS.join(', ')}` });
  }
  if (!KESHIKI_EXECUTION_PLANES.includes(value.executionPlane as KeshikiExecutionPlane)) {
    issues.push({ code: 'invalid-execution-plane', path: 'executionPlane', message: `executionPlane must be one of ${KESHIKI_EXECUTION_PLANES.join(', ')}` });
  }
  if (!KESHIKI_PII_GATE_STATUSES.includes(value.piiGateStatus as KeshikiPiiGateStatus)) {
    issues.push({ code: 'invalid-pii-gate-status', path: 'piiGateStatus', message: `piiGateStatus must be one of ${KESHIKI_PII_GATE_STATUSES.join(', ')}` });
  }
  if (value.legacyOriginRef !== null && !isNonEmptyString(value.legacyOriginRef)) {
    issues.push({ code: 'invalid-legacy-origin-ref', path: 'legacyOriginRef', message: 'legacyOriginRef must be a non-empty string or null' });
  }
  return checkResult<SurfaceReconstructionArtifact>(value, issues);
}

export function validateImageryToEntityLink(value: unknown): ValidationResult<ImageryToEntityLink> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'ImageryToEntityLink must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateCommonGuardrailOverrides(value),
    ...checkRequiredStrings(value, ['linkId', 'objectId', 'targetEntityId']),
    ...checkHypothesisFlags(value),
    ...checkSha256Field(value, 'promptSha256', true),
    ...checkSha256Field(value, 'evidenceDigest', false),
    ...checkSourceTag(value),
  ];
  if (!KESHIKI_TARGET_DOMAINS.includes(value.targetDomain as KeshikiTargetDomain)) {
    issues.push({ code: 'invalid-target-domain', path: 'targetDomain', message: `targetDomain must be one of ${KESHIKI_TARGET_DOMAINS.join(', ')}` });
  }
  if (!KESHIKI_RELATION_KINDS.includes(value.relationKind as KeshikiRelationKind)) {
    issues.push({ code: 'invalid-relation-kind', path: 'relationKind', message: `relationKind must be one of ${KESHIKI_RELATION_KINDS.join(', ')}` });
  }
  return checkResult<ImageryToEntityLink>(value, issues);
}

export function validateKeshikiSourceAuditEntry(value: unknown): ValidationResult<KeshikiSourceAuditEntry> {
  if (!isPlainRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid-record', path: '$', message: 'KeshikiSourceAuditEntry must be an object' }] };
  }
  const issues: ValidationIssue[] = [
    ...validateCommonGuardrailOverrides(value),
    ...checkRequiredStrings(value, ['auditId', 'sourceId', 'licenseTag']),
    ...checkIsoTimestamp(value, 'checkedAt'),
    ...checkSourceTag(value),
  ];
  if (!KESHIKI_MODALITIES.includes(value.modality as KeshikiModality)) {
    issues.push({ code: 'invalid-modality', path: 'modality', message: `modality must be one of ${KESHIKI_MODALITIES.join(', ')}` });
  }
  const urlIssue = validatePublicHttpsUrl(typeof value.httpsUrl === 'string' ? value.httpsUrl : '');
  if (urlIssue) issues.push(urlIssue);
  if (typeof value.commercialOk !== 'boolean') {
    issues.push({ code: 'invalid-commercial-ok', path: 'commercialOk', message: 'commercialOk must be a boolean' });
  }
  if (typeof value.apiKeyRequired !== 'boolean') {
    issues.push({ code: 'invalid-api-key-required', path: 'apiKeyRequired', message: 'apiKeyRequired must be a boolean' });
  }
  if (!KESHIKI_AUDIT_STATUSES.includes(value.status as KeshikiAuditStatus)) {
    issues.push({ code: 'invalid-audit-status', path: 'status', message: `status must be one of ${KESHIKI_AUDIT_STATUSES.join(', ')}` });
  } else if (value.status === 'admitted' && (value.commercialOk !== true || value.apiKeyRequired !== false)) {
    issues.push({
      code: 'admitted-source-policy-violation',
      path: 'status',
      message: 'admitted source requires commercialOk=true and apiKeyRequired=false',
    });
  }
  if (value.fullTextBytesHeld !== 0) {
    issues.push({ code: 'full-text-bytes-forbidden', path: 'fullTextBytesHeld', message: 'fullTextBytesHeld must be 0' });
  }
  return checkResult<KeshikiSourceAuditEntry>(value, issues);
}

export function validateKeshikiBundle(bundle: unknown): ValidationResult<KeshikiBundle> {
  if (!isPlainRecord(bundle)) {
    return { ok: false, issues: [{ code: 'invalid-bundle', path: '$', message: 'KeshikiBundle must be an object' }] };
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

  const auditsById = checkArray(bundle.sourceAudits, 'sourceAudits', validateKeshikiSourceAuditEntry, (r) => r.auditId);
  const scenesById = checkArray(bundle.scenes, 'scenes', validateImagerySceneObservation, (r) => r.sceneId);
  const objectsById = checkArray(bundle.detectedObjects, 'detectedObjects', validateDetectedObjectHypothesis, (r) => r.objectId);
  const deltasById = checkArray(bundle.changeDeltas, 'changeDeltas', validateChangeDetectionDelta, (r) => r.deltaId);
  checkArray(bundle.reconstructions, 'reconstructions', validateSurfaceReconstructionArtifact, (r) => r.artifactId);
  const linksById = checkArray(bundle.entityLinks, 'entityLinks', validateImageryToEntityLink, (r) => r.linkId);

  const auditsBySourceId = new Map<string, KeshikiSourceAuditEntry[]>();
  for (const audit of auditsById.values()) {
    const existing = auditsBySourceId.get(audit.sourceId);
    if (existing) existing.push(audit);
    else auditsBySourceId.set(audit.sourceId, [audit]);
  }

  for (const scene of scenesById.values()) {
    const matching = auditsBySourceId.get(scene.sourceId);
    if (!matching || matching.length === 0) {
      issues.push({
        code: 'dangling-source-audit-ref',
        path: `scenes[${scene.sceneId}].sourceId`,
        message: `unknown sourceId "${scene.sourceId}" in sourceAudits`,
      });
    } else if (matching.some((entry) => entry.status === 'rejected-pii-gate')) {
      issues.push({
        code: 'scene-source-rejected-pii-gate',
        path: `scenes[${scene.sceneId}].sourceId`,
        message: `scene sourceId "${scene.sourceId}" is rejected by PII gate`,
      });
    }
  }

  for (const obj of objectsById.values()) {
    if (!scenesById.has(obj.sceneId)) {
      issues.push({
        code: 'dangling-scene-ref',
        path: `detectedObjects[${obj.objectId}].sceneId`,
        message: `unknown sceneId "${obj.sceneId}"`,
      });
    }
  }

  for (const delta of deltasById.values()) {
    const beforeScene = scenesById.get(delta.beforeSceneId);
    const afterScene = scenesById.get(delta.afterSceneId);
    if (!beforeScene) {
      issues.push({
        code: 'dangling-scene-ref',
        path: `changeDeltas[${delta.deltaId}].beforeSceneId`,
        message: `unknown beforeSceneId "${delta.beforeSceneId}"`,
      });
    }
    if (!afterScene) {
      issues.push({
        code: 'dangling-scene-ref',
        path: `changeDeltas[${delta.deltaId}].afterSceneId`,
        message: `unknown afterSceneId "${delta.afterSceneId}"`,
      });
    }
    if (beforeScene && afterScene && Date.parse(beforeScene.capturedAt) > Date.parse(afterScene.capturedAt)) {
      issues.push({
        code: 'invalid-delta-chronology',
        path: `changeDeltas[${delta.deltaId}].afterSceneId`,
        message: `beforeScene.capturedAt (${beforeScene.capturedAt}) must be <= afterScene.capturedAt (${afterScene.capturedAt})`,
      });
    }
  }

  for (const link of linksById.values()) {
    if (!objectsById.has(link.objectId)) {
      issues.push({
        code: 'dangling-object-ref',
        path: `entityLinks[${link.linkId}].objectId`,
        message: `unknown objectId "${link.objectId}"`,
      });
    }
  }

  return checkResult<KeshikiBundle>(bundle, issues);
}

// ── Table Schemas, DDL & Snapshot Projection ─────────────────────────────────

export const KESHIKI_PRIMARY_KEYS: Readonly<Record<KeshikiTableName, string>> = Object.freeze({
  ImagerySceneObservation: 'sceneId',
  DetectedObjectHypothesis: 'objectId',
  ChangeDetectionDelta: 'deltaId',
  SurfaceReconstructionArtifact: 'artifactId',
  ImageryToEntityLink: 'linkId',
  KeshikiSourceAuditEntry: 'auditId',
});

export const KESHIKI_TITLE_PROPERTIES: Readonly<Record<KeshikiTableName, string>> = Object.freeze({
  ImagerySceneObservation: 'sceneId',
  DetectedObjectHypothesis: 'objectClass',
  ChangeDetectionDelta: 'changeKind',
  SurfaceReconstructionArtifact: 'sceneGroupId',
  ImageryToEntityLink: 'targetEntityId',
  KeshikiSourceAuditEntry: 'sourceId',
});

const col = (name: string, type: KeshikiColumnDef['type']): KeshikiColumnDef => ({ name, type });

export const KESHIKI_TABLE_SCHEMAS: Readonly<Record<KeshikiTableName, readonly KeshikiColumnDef[]>> = Object.freeze({
  ImagerySceneObservation: Object.freeze([
    col('sceneId', 'string'),
    col('modality', 'string'),
    col('sourceId', 'string'),
    col('sourceLicense', 'string'),
    col('commercialOk', 'boolean'),
    col('licenseVerified', 'boolean'),
    col('scaleLevel', 'string'),
    col('lat', 'double'),
    col('lon', 'double'),
    col('bboxJson', 'string'),
    col('capturedAt', 'timestamp'),
    col('recordedAt', 'timestamp'),
    col('cloudCoverPct', 'double'),
    col('gsdMeters', 'double'),
    col('piiGateStatus', 'string'),
    col('b2PackCid', 'string'),
    col('sha256Digest', 'string'),
    col('dataOrigin', 'string'),
    col('source', 'string'),
  ]),
  DetectedObjectHypothesis: Object.freeze([
    col('objectId', 'string'),
    col('sceneId', 'string'),
    col('objectClass', 'string'),
    col('scaleLevel', 'string'),
    col('lat', 'double'),
    col('lon', 'double'),
    col('bboxJson', 'string'),
    col('confidence', 'double'),
    col('detectorId', 'string'),
    col('epistemicStatus', 'string'),
    col('observedPromotion', 'string'),
    col('verdictProhibited', 'boolean'),
    col('proposalOnly', 'boolean'),
    col('grantsAuthority', 'boolean'),
    col('dataEqualsAuthority', 'boolean'),
    col('executionEnabled', 'boolean'),
    col('piiExcluded', 'boolean'),
    col('fullTextBytesHeld', 'integer'),
    col('falsifiersJson', 'string'),
    col('falsifierCount', 'integer'),
    col('inputsDigest', 'string'),
    col('source', 'string'),
  ]),
  ChangeDetectionDelta: Object.freeze([
    col('deltaId', 'string'),
    col('beforeSceneId', 'string'),
    col('afterSceneId', 'string'),
    col('changeKind', 'string'),
    col('validFrom', 'timestamp'),
    col('validTo', 'timestamp'),
    col('magnitudeScore', 'double'),
    col('spectralDeltaNdvi', 'double'),
    col('spectralDeltaNdbi', 'double'),
    col('spectralDeltaNdwi', 'double'),
    col('epistemicStatus', 'string'),
    col('observedPromotion', 'string'),
    col('verdictProhibited', 'boolean'),
    col('falsifiersJson', 'string'),
    col('falsifierCount', 'integer'),
    col('source', 'string'),
  ]),
  SurfaceReconstructionArtifact: Object.freeze([
    col('artifactId', 'string'),
    col('sceneGroupId', 'string'),
    col('method', 'string'),
    col('splatCount', 'integer'),
    col('format', 'string'),
    col('executionPlane', 'string'),
    col('b2ManifestCid', 'string'),
    col('archiveSha256', 'string'),
    col('piiGateStatus', 'string'),
    col('legacyOriginRef', 'string'),
    col('epistemicStatus', 'string'),
    col('observedPromotion', 'string'),
    col('verdictProhibited', 'boolean'),
    col('falsifiersJson', 'string'),
    col('falsifierCount', 'integer'),
    col('source', 'string'),
  ]),
  ImageryToEntityLink: Object.freeze([
    col('linkId', 'string'),
    col('objectId', 'string'),
    col('targetDomain', 'string'),
    col('targetEntityId', 'string'),
    col('relationKind', 'string'),
    col('epistemicStatus', 'string'),
    col('observedPromotion', 'string'),
    col('verdictProhibited', 'boolean'),
    col('falsifiersJson', 'string'),
    col('falsifierCount', 'integer'),
    col('promptSha256', 'string'),
    col('evidenceDigest', 'string'),
    col('source', 'string'),
  ]),
  KeshikiSourceAuditEntry: Object.freeze([
    col('auditId', 'string'),
    col('sourceId', 'string'),
    col('modality', 'string'),
    col('httpsUrl', 'string'),
    col('licenseTag', 'string'),
    col('commercialOk', 'boolean'),
    col('apiKeyRequired', 'boolean'),
    col('status', 'string'),
    col('checkedAt', 'timestamp'),
    col('fullTextBytesHeld', 'integer'),
    col('source', 'string'),
  ]),
});

function ddlTypeFor(type: KeshikiColumnDef['type']): string {
  if (type === 'boolean') return 'BOOLEAN';
  if (type === 'integer') return 'INT';
  if (type === 'double') return 'DOUBLE';
  if (type === 'timestamp') return 'TIMESTAMP';
  return 'STRING';
}

export const KESHIKI_DDL_STATEMENTS: Readonly<Record<KeshikiTableName, string>> = Object.freeze(
  Object.fromEntries(
    KESHIKI_TABLE_NAMES.map((tableName) => {
      const pk = KESHIKI_PRIMARY_KEYS[tableName];
      const cols = KESHIKI_TABLE_SCHEMAS[tableName].map((c) => {
        const suffix = c.name === pk ? ' NOT NULL' : '';
        return `  ${c.name} ${ddlTypeFor(c.type)}${suffix}`;
      });
      cols.push(`  PRIMARY KEY (${pk})`);
      const ddl = `-- Read-only Yataverse Ontology SQL / B2 snapshot projection (no Durable Objects, L0-earth-surface)\nCREATE TABLE ${tableName} (\n${cols.join(',\n')}\n);`;
      return [tableName, ddl];
    }),
  ) as Record<KeshikiTableName, string>,
);

export const KESHIKI_DDL_SHA256 = sha256Prefixed(
  KESHIKI_TABLE_NAMES.map((name) => KESHIKI_DDL_STATEMENTS[name]).join('\n\n'),
);

export const KESHIKI_RELATIONS: readonly KeshikiRelationSpec[] = Object.freeze([
  {
    apiName: 'keshiki-scene-detected-objects',
    sourceObjectType: 'ImagerySceneObservation',
    sourceRelationApiName: 'detected_objects',
    targetObjectType: 'DetectedObjectHypothesis',
    targetRelationApiName: 'scene',
    backingObjectType: 'ImagerySceneObservation',
    sourceKeyColumn: 'sceneId',
    targetKeyColumn: 'sceneId',
  },
  {
    apiName: 'keshiki-before-scene-deltas',
    sourceObjectType: 'ImagerySceneObservation',
    sourceRelationApiName: 'outgoing_change_deltas',
    targetObjectType: 'ChangeDetectionDelta',
    targetRelationApiName: 'before_scene',
    backingObjectType: 'ImagerySceneObservation',
    sourceKeyColumn: 'sceneId',
    targetKeyColumn: 'beforeSceneId',
  },
  {
    apiName: 'keshiki-after-scene-deltas',
    sourceObjectType: 'ImagerySceneObservation',
    sourceRelationApiName: 'incoming_change_deltas',
    targetObjectType: 'ChangeDetectionDelta',
    targetRelationApiName: 'after_scene',
    backingObjectType: 'ImagerySceneObservation',
    sourceKeyColumn: 'sceneId',
    targetKeyColumn: 'afterSceneId',
  },
  {
    apiName: 'keshiki-object-entity-links',
    sourceObjectType: 'DetectedObjectHypothesis',
    sourceRelationApiName: 'entity_links',
    targetObjectType: 'ImageryToEntityLink',
    targetRelationApiName: 'detected_object',
    backingObjectType: 'DetectedObjectHypothesis',
    sourceKeyColumn: 'objectId',
    targetKeyColumn: 'objectId',
  },
]);

/** Ensures every registered connectorId maps uniquely to a single ObjectType. */
export function keshikiConnectorId(table: KeshikiTableName, sourceTag?: string): string {
  const defaultId = `${KESHIKI_ONTOLOGY_ID}.${table}`;
  if (!sourceTag || sourceTag === defaultId) return defaultId;
  if (sourceTag.endsWith(`.${table}`) || sourceTag.endsWith(`/${table}`)) return sourceTag;
  return `${sourceTag}/${table}`;
}

function collectBundleConnectorEntries(bundle: KeshikiBundle): Array<{ id: string; objectType: KeshikiTableName }> {
  const seen = new Map<string, KeshikiTableName>();
  for (const table of KESHIKI_TABLE_NAMES) {
    seen.set(keshikiConnectorId(table), table);
  }
  const add = (table: KeshikiTableName, sourceTag: string) => {
    const id = keshikiConnectorId(table, sourceTag);
    const existing = seen.get(id);
    if (existing && existing !== table) {
      throw new Error(`Connector ID collision: "${id}" mapped to both "${existing}" and "${table}"`);
    }
    seen.set(id, table);
  };
  for (const r of bundle.scenes) add('ImagerySceneObservation', r.source);
  for (const r of bundle.detectedObjects) add('DetectedObjectHypothesis', r.source);
  for (const r of bundle.changeDeltas) add('ChangeDetectionDelta', r.source);
  for (const r of bundle.reconstructions) add('SurfaceReconstructionArtifact', r.source);
  for (const r of bundle.entityLinks) add('ImageryToEntityLink', r.source);
  for (const r of bundle.sourceAudits) add('KeshikiSourceAuditEntry', r.source);
  return [...seen.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, objectType]) => ({ id, objectType }));
}

export function keshikiAllowedSources(
  input: readonly KeshikiTableName[] | KeshikiBundle = KESHIKI_TABLE_NAMES,
): string[] {
  if (Array.isArray(input)) {
    return input.map((table) => keshikiConnectorId(table));
  }
  return collectBundleConnectorEntries(input as KeshikiBundle).map((entry) => entry.id);
}

export function keshikiObjectTypes() {
  return KESHIKI_TABLE_NAMES.map((tableName) => ({
    id: tableName,
    name: tableName,
    key: [KESHIKI_PRIMARY_KEYS[tableName]],
    titleProperty: KESHIKI_TITLE_PROPERTIES[tableName],
    attributes: Object.fromEntries(KESHIKI_TABLE_SCHEMAS[tableName].map((c) => [c.name, c.type])),
  }));
}

export function keshikiConnectors(bundle?: KeshikiBundle) {
  const entries = bundle
    ? collectBundleConnectorEntries(bundle)
    : KESHIKI_TABLE_NAMES.map((tableName) => ({
      id: keshikiConnectorId(tableName),
      objectType: tableName,
    }));
  return entries.map((entry) => ({
    id: entry.id,
    name: entry.id,
    objectType: entry.objectType,
    status: 'implemented' as const,
  }));
}

export function keshikiSqlTables(): Record<KeshikiTableName, DatasetTable> {
  return Object.fromEntries(
    KESHIKI_TABLE_NAMES.map((tableName) => [
      tableName,
      {
        columns: KESHIKI_TABLE_SCHEMAS[tableName].map((c) => ({ name: c.name, type: c.type })),
        rows: [],
      },
    ]),
  ) as unknown as Record<KeshikiTableName, DatasetTable>;
}

export function keshikiDatasetSqlTables(): Map<string, SqlTable> {
  const tables = keshikiSqlTables();
  return new Map(
    KESHIKI_TABLE_NAMES.map((name) => [name.toLowerCase(), datasetSqlTable(name, tables[name])]),
  );
}

// ── Row Projections (every declared column explicit; null never undefined) ───

function canonicalFalsifiers(raw: string): { json: string; count: number } {
  const parsed = validateFalsifiersJson(raw);
  const items = parsed.ok ? parsed.items : [];
  return {
    json: canonicalJsonStringify(items),
    count: items.length,
  };
}

export function projectSceneToSqlRow(row: ImagerySceneObservation): Record<string, unknown> {
  const bbox = validateBboxJson(row.bboxJson);
  return {
    sceneId: row.sceneId,
    modality: row.modality,
    sourceId: row.sourceId,
    sourceLicense: row.sourceLicense,
    commercialOk: row.commercialOk,
    licenseVerified: row.licenseVerified,
    scaleLevel: row.scaleLevel,
    lat: row.lat,
    lon: row.lon,
    bboxJson: bbox.ok ? JSON.stringify(bbox.bbox) : row.bboxJson,
    capturedAt: row.capturedAt,
    recordedAt: row.recordedAt,
    cloudCoverPct: row.cloudCoverPct ?? null,
    gsdMeters: row.gsdMeters ?? null,
    piiGateStatus: row.piiGateStatus,
    b2PackCid: row.b2PackCid ?? null,
    sha256Digest: row.sha256Digest,
    dataOrigin: row.dataOrigin,
    source: row.source,
  };
}

export function projectDetectedObjectToSqlRow(row: DetectedObjectHypothesis): Record<string, unknown> {
  const bbox = validateBboxJson(row.bboxJson);
  const falsifiers = canonicalFalsifiers(row.falsifiersJson);
  return {
    objectId: row.objectId,
    sceneId: row.sceneId,
    objectClass: row.objectClass,
    scaleLevel: row.scaleLevel,
    lat: row.lat,
    lon: row.lon,
    bboxJson: bbox.ok ? JSON.stringify(bbox.bbox) : row.bboxJson,
    confidence: row.confidence ?? null,
    detectorId: row.detectorId,
    epistemicStatus: row.epistemicStatus,
    observedPromotion: row.observedPromotion,
    verdictProhibited: row.verdictProhibited,
    proposalOnly: row.proposalOnly,
    grantsAuthority: row.grantsAuthority,
    dataEqualsAuthority: row.dataEqualsAuthority,
    executionEnabled: false,
    piiExcluded: true,
    fullTextBytesHeld: 0,
    falsifiersJson: falsifiers.json,
    falsifierCount: falsifiers.count,
    inputsDigest: row.inputsDigest,
    source: row.source,
  };
}

export function projectChangeDeltaToSqlRow(row: ChangeDetectionDelta): Record<string, unknown> {
  const falsifiers = canonicalFalsifiers(row.falsifiersJson);
  return {
    deltaId: row.deltaId,
    beforeSceneId: row.beforeSceneId,
    afterSceneId: row.afterSceneId,
    changeKind: row.changeKind,
    validFrom: row.validFrom,
    validTo: row.validTo,
    magnitudeScore: row.magnitudeScore ?? null,
    spectralDeltaNdvi: row.spectralDeltaNdvi ?? null,
    spectralDeltaNdbi: row.spectralDeltaNdbi ?? null,
    spectralDeltaNdwi: row.spectralDeltaNdwi ?? null,
    epistemicStatus: row.epistemicStatus,
    observedPromotion: row.observedPromotion,
    verdictProhibited: row.verdictProhibited,
    falsifiersJson: falsifiers.json,
    falsifierCount: falsifiers.count,
    source: row.source,
  };
}

export function projectReconstructionToSqlRow(row: SurfaceReconstructionArtifact): Record<string, unknown> {
  const falsifiers = canonicalFalsifiers(row.falsifiersJson);
  return {
    artifactId: row.artifactId,
    sceneGroupId: row.sceneGroupId,
    method: row.method,
    splatCount: row.splatCount ?? null,
    format: row.format,
    executionPlane: row.executionPlane,
    b2ManifestCid: row.b2ManifestCid ?? null,
    archiveSha256: row.archiveSha256,
    piiGateStatus: row.piiGateStatus,
    legacyOriginRef: row.legacyOriginRef ?? null,
    epistemicStatus: row.epistemicStatus,
    observedPromotion: row.observedPromotion,
    verdictProhibited: row.verdictProhibited,
    falsifiersJson: falsifiers.json,
    falsifierCount: falsifiers.count,
    source: row.source,
  };
}

export function projectImageryEntityLinkToSqlRow(row: ImageryToEntityLink): Record<string, unknown> {
  const falsifiers = canonicalFalsifiers(row.falsifiersJson);
  return {
    linkId: row.linkId,
    objectId: row.objectId,
    targetDomain: row.targetDomain,
    targetEntityId: row.targetEntityId,
    relationKind: row.relationKind,
    epistemicStatus: row.epistemicStatus,
    observedPromotion: row.observedPromotion,
    verdictProhibited: row.verdictProhibited,
    falsifiersJson: falsifiers.json,
    falsifierCount: falsifiers.count,
    promptSha256: row.promptSha256 ?? null,
    evidenceDigest: row.evidenceDigest,
    source: row.source,
  };
}

export function projectSourceAuditToSqlRow(row: KeshikiSourceAuditEntry): Record<string, unknown> {
  return {
    auditId: row.auditId,
    sourceId: row.sourceId,
    modality: row.modality,
    httpsUrl: row.httpsUrl,
    licenseTag: row.licenseTag,
    commercialOk: row.commercialOk,
    apiKeyRequired: row.apiKeyRequired,
    status: row.status,
    checkedAt: row.checkedAt,
    fullTextBytesHeld: row.fullTextBytesHeld,
    source: row.source,
  };
}

export function buildKeshikiFacts(bundle: KeshikiBundle): Array<Record<string, unknown>> {
  return [
    ...bundle.sourceAudits.map((row) => ({
      id: `KeshikiSourceAuditEntry:${row.auditId}`,
      connectorId: keshikiConnectorId('KeshikiSourceAuditEntry', row.source),
      ...projectSourceAuditToSqlRow(row),
    })),
    ...bundle.scenes.map((row) => ({
      id: `ImagerySceneObservation:${row.sceneId}`,
      connectorId: keshikiConnectorId('ImagerySceneObservation', row.source),
      ...projectSceneToSqlRow(row),
    })),
    ...bundle.detectedObjects.map((row) => ({
      id: `DetectedObjectHypothesis:${row.objectId}`,
      connectorId: keshikiConnectorId('DetectedObjectHypothesis', row.source),
      ...projectDetectedObjectToSqlRow(row),
    })),
    ...bundle.changeDeltas.map((row) => ({
      id: `ChangeDetectionDelta:${row.deltaId}`,
      connectorId: keshikiConnectorId('ChangeDetectionDelta', row.source),
      ...projectChangeDeltaToSqlRow(row),
    })),
    ...bundle.reconstructions.map((row) => ({
      id: `SurfaceReconstructionArtifact:${row.artifactId}`,
      connectorId: keshikiConnectorId('SurfaceReconstructionArtifact', row.source),
      ...projectReconstructionToSqlRow(row),
    })),
    ...bundle.entityLinks.map((row) => ({
      id: `ImageryToEntityLink:${row.linkId}`,
      connectorId: keshikiConnectorId('ImageryToEntityLink', row.source),
      ...projectImageryEntityLinkToSqlRow(row),
    })),
  ];
}

export interface KeshikiSnapshotBuildResult {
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

/** Validates a KeshikiBundle fail-closed and builds + verifies a DAG-CBOR Yataverse snapshot. */
export function buildKeshikiOntologySnapshot(
  bundle: KeshikiBundle,
  opts: { id?: string; sqlFunctions?: unknown[] } = {},
): KeshikiSnapshotBuildResult {
  const validation = validateKeshikiBundle(bundle);
  if (!validation.ok) {
    const summary = validation.issues.slice(0, 8).map((i) => `${i.path}: ${i.code} (${i.message})`).join('; ');
    throw new Error(`KeshikiBundle validation failed (${validation.issues.length} issue(s)): ${summary}`);
  }
  const connectors = keshikiConnectors(validation.value);
  const built = buildOntologySnapshot({
    id: opts.id ?? 'keshiki-ontology-snapshot',
    includeDefaults: false,
    objectTypes: keshikiObjectTypes(),
    connectors,
    relations: [...KESHIKI_RELATIONS],
    facts: buildKeshikiFacts(validation.value),
    ...(opts.sqlFunctions && opts.sqlFunctions.length > 0 ? { sqlFunctions: opts.sqlFunctions } : {}),
  });
  const verified = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  return {
    built,
    verified,
    basisCid: built.basisCid,
    carBytes: built.carBytes,
    carSha256: sha256Prefixed(built.carBytes),
    schemaDdlSha256: KESHIKI_DDL_SHA256,
    allowedSources: connectors.map((c) => c.id),
    b2Compatible: true,
    durableObjectsUsed: false,
    r2Used: false,
  };
}
