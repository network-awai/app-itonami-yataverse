// JUN-1882 (parent JUN-1843, Bot item 1629): Pure browser-safe client-memory policy,
// local JOIN engine, encrypted pack storage planner, and 5-pattern view helpers for
// shiteki-jinmyaku-e2ee (osdk.v1).
//
// Zero node:* imports, zero Buffer, zero network I/O, zero real PII, zero key material.
// Mirrors network-awai/network-awai-apex docs/shiteki-jinmyaku-e2ee-osdk/functions.mts.
import {
  PRIVATE_TWIN_DATA,
  PRIVATE_TWIN_PROVENANCE,
  type DangoDelegationSqlRow,
  type KeyCustodySqlRow,
  type MarkingDefSqlRow,
  type MikakuninSqlRow,
  type OspRuleSqlRow,
  type PrivateAffiliationLinkSqlRow,
  type PspRuleSqlRow,
  type StorageProfileSqlRow,
} from '../../../ontology/shiteki-jinmyaku-e2ee/dataset.generated.mts';

export const SHITEKI_JINMYAKU_E2EE_POLICY_VERSION = 'shiteki-jinmyaku-e2ee.v1' as const;
export const REVOCATION_CAVEAT = 'rekey-fresh-root-required' as const;
export const REVOCATION_CAVEAT_DETAIL =
  'rekey-fresh-root-required: awai-fs WNFS 0.3.0 fresh-root re-keying isolates future writes in a new forest and is NOT itself a distributed revocation protocol; revoking a dango delegate requires DEK rotation and a new root/pack epoch, and previously obtained plaintext or keys cannot be recalled.';

export const DEFAULT_SIMULATION_NOW_ISO = '2026-12-27T13:00:00Z' as const;
export const POST_EXPIRY_SIMULATION_NOW_ISO = '2027-02-01T00:00:00Z' as const;

const canonicalDelegateDid = (id: string): string => {
  const row = PRIVATE_TWIN_DATA.dangoDelegationContract.find((d) => d.delegationId === id);
  if (!row) throw new Error('missing canonical delegation: ' + id);
  return row.delegateDid;
};
export const OWNER_DID: string = PRIVATE_TWIN_DATA.privateContact[0]!.ownerDid;
export const TEAM_DELEGATE_DID: string = canonicalDelegateDid('dango-synth-team-read-001');
export const REVOKED_DELEGATE_DID: string = canonicalDelegateDid('dango-synth-revoked-002');
export const EXPIRED_DELEGATE_DID: string = canonicalDelegateDid('dango-synth-expired-003');
export const PUBLIC_ANON_DID = 'did:key:zSynthPublicAnonymous00000000000000000000' as const;

export type Kakunin = 'observed' | 'hypothesis' | 'unknown' | 'refuted';
export type TargetDomain = 'keishicho-sosa-twin' | 'kokusai-cyber-sousa' | 'keiji-tetsuzuki';
export type StoragePlane = 'wnfs-private-tree' | 'snapshot-v2-private-packs';
export type PrivateObjectType =
  | 'PrivateContact'
  | 'BusinessCardRecord'
  | 'PrivateMeetingNote'
  | 'PrivateAffiliationLink';
export type PrincipalPresetId =
  | 'owner-full'
  | 'dango-valid'
  | 'dango-revoked'
  | 'dango-expired'
  | 'public-no-key';

export interface MarkingDef {
  readonly markingId: string;
  readonly label: string;
  readonly dekKeyRefPattern: string;
  readonly propagatesOnJoin: true;
  readonly defaultStoragePlane: StoragePlane;
  readonly severity: 'owner-root' | 'restricted-pii' | 'privileged' | 'confidential' | 'team-scoped';
  readonly description: string;
  readonly jotai: Kakunin;
}

export interface OspRule {
  readonly ospId: string;
  readonly objectType: PrivateObjectType;
  readonly requireOwnerOrDango: true;
  readonly requiredMarkings: readonly string[];
  readonly failClosed: true;
  readonly enforcedAt: 'client-after-decrypt' | 'dek-unwrapped';
  readonly description: string;
  readonly jotai: Kakunin;
}

export interface PspRule {
  readonly pspId: string;
  readonly objectType: PrivateObjectType;
  readonly propertyName: string;
  readonly requiredMarkings: readonly string[];
  readonly fallbackValue: 'null';
  readonly separateDek: boolean;
  readonly description: string;
  readonly jotai: Kakunin;
}

export interface DangoDelegationContract {
  readonly delegationId: string;
  readonly issuerDid: string;
  readonly delegateDid: string;
  readonly grantedMarkings: readonly string[];
  readonly allowedObjectTypes: readonly string[];
  readonly allowedProperties: readonly string[];
  readonly expiresAt: string;
  readonly revoked: boolean;
  readonly revocationNote: string;
  readonly specRef: string;
  readonly jotai: Kakunin;
}

export interface KeyCustodyProfile {
  readonly custodyId: string;
  readonly provider: 'kagitaba-android-keystore' | 'kagitaba-macos-keychain' | 'kagitaba-hybrid-pq-vault';
  readonly deviceKeyAccount: string;
  readonly doubleWrapRef: string;
  readonly zeroKeyExport: true;
  readonly adrRefs: readonly string[];
  readonly repoRef: string;
  readonly summary: string;
  readonly jotai: Kakunin;
}

export interface StorageProfile {
  readonly storageId: string;
  readonly plane: StoragePlane;
  readonly formatId: 'wnfs-0.3.0-carv1' | 'snapshot-v2-private-packs';
  readonly repoRef: string;
  readonly accessPattern: string;
  readonly encryptionScheme: string;
  readonly revocationCaveat: string;
  readonly defaultCustodyId: string;
  readonly jotai: Kakunin;
}

export interface PrivateAffiliationLink {
  readonly linkId: string;
  readonly contactId: string;
  readonly targetDomain: TargetDomain;
  readonly targetObjectId: string;
  readonly relationKind: string;
  readonly requiredMarkings: readonly string[];
  readonly jotai: Kakunin;
}

export interface MikakuninItem {
  readonly mikakuninId: string;
  readonly koumoku: string;
  readonly riyu: string;
  readonly kanrenIds: readonly string[];
  readonly jotai: 'hypothesis' | 'unknown' | 'refuted';
}

const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const EPOCH_RE = /^[A-Za-z0-9._-]{1,64}$/;
const TEXT_ENCODER = new TextEncoder();

// FIPS 180-4 SHA-256 constants (pure JS, zero node:crypto dependency).
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function utf8ByteLength(text: string): number {
  return TEXT_ENCODER.encode(text).length;
}

export function sha256Hex(text: string): string {
  const bytes = TEXT_ENCODER.encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  view.setUint32(paddedLen - 8, hi, false);
  view.setUint32(paddedLen - 4, lo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, '0')).join('');
}

const cmpAscii = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const canonical = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  const keys = Object.keys(v as Record<string, unknown>).sort(cmpAscii);
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical((v as Record<string, unknown>)[k])).join(',') + '}';
};

const digestOf = (v: unknown): string => sha256Hex(canonical(v));

const parseIsoMs = (value: unknown): number | null => {
  if (typeof value !== 'string' || !ISO_TIMESTAMP_RE.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};

const isDid = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith('did:') && value.length > 8;

const sortUnique = (xs: readonly string[]): readonly string[] => [...new Set(xs)].sort(cmpAscii);

const cloneValue = <T,>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

export function splitCsvList(value: string | null | undefined): readonly string[] {
  if (typeof value !== 'string' || value.trim().length === 0) return [];
  return value.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
}

export function asBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.trim().toLowerCase() === 'true';
  return false;
}

// Normalize raw SQL snapshot rows (comma-joined lists) into typed domain contracts.
export const CANONICAL_MARKINGS: readonly MarkingDef[] = Object.freeze(
  PRIVATE_TWIN_DATA.markingDef.map((r: MarkingDefSqlRow): MarkingDef => ({
    markingId: r.markingId,
    label: r.label,
    dekKeyRefPattern: r.dekKeyRefPattern,
    propagatesOnJoin: true,
    defaultStoragePlane: r.defaultStoragePlane as StoragePlane,
    severity: r.severity as MarkingDef['severity'],
    description: r.description,
    jotai: r.jotai as Kakunin,
  })),
);

export const CANONICAL_OSP_RULES: readonly OspRule[] = Object.freeze(
  PRIVATE_TWIN_DATA.ospRule.map((r: OspRuleSqlRow): OspRule => ({
    ospId: r.ospId,
    objectType: r.objectType as PrivateObjectType,
    requireOwnerOrDango: true,
    requiredMarkings: splitCsvList(r.requiredMarkings),
    failClosed: true,
    enforcedAt: r.enforcedAt as OspRule['enforcedAt'],
    description: r.description,
    jotai: r.jotai as Kakunin,
  })),
);

export const CANONICAL_PSP_RULES: readonly PspRule[] = Object.freeze(
  PRIVATE_TWIN_DATA.pspRule.map((r: PspRuleSqlRow): PspRule => ({
    pspId: r.pspId,
    objectType: r.objectType as PrivateObjectType,
    propertyName: r.propertyName,
    requiredMarkings: splitCsvList(r.requiredMarkings),
    fallbackValue: 'null',
    separateDek: asBool(r.separateDek),
    description: r.description,
    jotai: r.jotai as Kakunin,
  })),
);

export const CANONICAL_DANGO_DELEGATIONS: readonly DangoDelegationContract[] = Object.freeze(
  PRIVATE_TWIN_DATA.dangoDelegationContract.map((r: DangoDelegationSqlRow): DangoDelegationContract => ({
    delegationId: r.delegationId,
    issuerDid: r.issuerDid,
    delegateDid: r.delegateDid,
    grantedMarkings: splitCsvList(r.grantedMarkings),
    allowedObjectTypes: splitCsvList(r.allowedObjectTypes),
    allowedProperties: splitCsvList(r.allowedProperties),
    expiresAt: r.expiresAt,
    revoked: asBool(r.revoked),
    revocationNote: r.revocationNote,
    specRef: r.specRef,
    jotai: r.jotai as Kakunin,
  })),
);

export const CANONICAL_KEY_CUSTODY: readonly KeyCustodyProfile[] = Object.freeze(
  PRIVATE_TWIN_DATA.keyCustodyProfile.map((r: KeyCustodySqlRow): KeyCustodyProfile => ({
    custodyId: r.custodyId,
    provider: r.provider as KeyCustodyProfile['provider'],
    deviceKeyAccount: r.deviceKeyAccount,
    doubleWrapRef: r.doubleWrapRef,
    zeroKeyExport: true,
    adrRefs: splitCsvList(r.adrRefs),
    repoRef: r.repoRef,
    summary: r.summary,
    jotai: r.jotai as Kakunin,
  })),
);

export const CANONICAL_STORAGE_PROFILES: readonly StorageProfile[] = Object.freeze(
  PRIVATE_TWIN_DATA.storageProfile.map((r: StorageProfileSqlRow): StorageProfile => ({
    storageId: r.storageId,
    plane: r.plane as StoragePlane,
    formatId: r.formatId as StorageProfile['formatId'],
    repoRef: r.repoRef,
    accessPattern: r.accessPattern,
    encryptionScheme: r.encryptionScheme,
    revocationCaveat: r.revocationCaveat,
    defaultCustodyId: r.defaultCustodyId,
    jotai: r.jotai as Kakunin,
  })),
);

export const CANONICAL_LINKS: readonly PrivateAffiliationLink[] = Object.freeze(
  PRIVATE_TWIN_DATA.privateAffiliationLink.map((r: PrivateAffiliationLinkSqlRow): PrivateAffiliationLink => ({
    linkId: r.linkId,
    contactId: r.contactId,
    targetDomain: r.targetDomain as TargetDomain,
    targetObjectId: r.targetObjectId,
    relationKind: r.relationKind,
    requiredMarkings: splitCsvList(r.requiredMarkings),
    jotai: r.jotai as Kakunin,
  })),
);

export const CANONICAL_MIKAKUNIN: readonly MikakuninItem[] = Object.freeze(
  PRIVATE_TWIN_DATA.mikakunin.map((r: MikakuninSqlRow): MikakuninItem => ({
    mikakuninId: r.mikakuninId,
    koumoku: r.koumoku,
    riyu: r.riyu,
    kanrenIds: splitCsvList(r.kanrenIds),
    jotai: r.jotai as MikakuninItem['jotai'],
  })),
);

/** Mandatory cryptographic Marking propagation: deterministic sorted deduplicated union. */
export function propagateJoinMarkings(
  leftMarkings: readonly string[],
  rightMarkings: readonly string[],
): readonly string[] {
  const out = new Set<string>();
  for (const m of leftMarkings) if (typeof m === 'string' && m.length > 0) out.add(m);
  for (const m of rightMarkings) if (typeof m === 'string' && m.length > 0) out.add(m);
  return [...out].sort(cmpAscii);
}

export interface AccessPrincipal {
  readonly principalDid: string;
  readonly heldMarkings: readonly string[];
}

export interface AccessPolicyRecord {
  readonly objectType: PrivateObjectType;
  readonly recordId: string;
  readonly ownerDid: string;
  readonly requiredMarkings: readonly string[];
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface EvaluateAccessPolicyInput {
  readonly principal: AccessPrincipal;
  readonly record: AccessPolicyRecord;
  readonly ospRules?: readonly OspRule[];
  readonly pspRules?: readonly PspRule[];
  readonly nowIso: string;
  readonly dangoDelegations?: readonly DangoDelegationContract[];
  readonly knownMarkings?: readonly MarkingDef[];
}

export type AccessBasis = 'owner' | 'dango-delegation' | 'denied';

export interface EvaluateAccessPolicyResult {
  readonly kind: 'evaluate-access-policy';
  readonly visible: boolean;
  readonly accessBasis: AccessBasis;
  readonly matchedDelegationId: string | null;
  readonly effectiveMarkings: readonly string[];
  readonly projectedFields: Readonly<Record<string, unknown>> | null;
  readonly maskedProperties: readonly string[];
  readonly maskedFieldCount: number;
  readonly denyReasons: readonly string[];
  readonly failClosed: true;
  readonly proposalOnly: true;
  readonly piiExcluded: true;
  readonly policyVersion: typeof SHITEKI_JINMYAKU_E2EE_POLICY_VERSION;
  readonly inputsDigest: string;
}

/** Pure fail-closed Marking + OSP (row) + PSP (property -> null) evaluator. */
export function evaluateAccessPolicy(input: EvaluateAccessPolicyInput): EvaluateAccessPolicyResult {
  const ospRules = input.ospRules ?? CANONICAL_OSP_RULES;
  const pspRules = input.pspRules ?? CANONICAL_PSP_RULES;
  const delegations = input.dangoDelegations ?? [];
  const knownMarkings = input.knownMarkings ?? CANONICAL_MARKINGS;
  const knownSet = new Set(knownMarkings.map((m) => m.markingId));
  const denyReasons: string[] = [];

  const principalDid = input.principal?.principalDid;
  const heldMarkings = Array.isArray(input.principal?.heldMarkings) ? input.principal.heldMarkings : [];
  const ownerDid = input.record?.ownerDid;
  const objectType = input.record?.objectType;
  const recordRequired = Array.isArray(input.record?.requiredMarkings) ? input.record.requiredMarkings : [];
  const matchingOsp = ospRules.filter((r) => r.objectType === objectType);
  const matchingPsp = pspRules.filter((r) => r.objectType === objectType);

  const rowRequiredMarkings = propagateJoinMarkings(
    recordRequired,
    matchingOsp.flatMap((r) => r.requiredMarkings),
  );

  const baseDigestPayload = {
    policyVersion: SHITEKI_JINMYAKU_E2EE_POLICY_VERSION,
    principalDid: typeof principalDid === 'string' ? principalDid : null,
    heldMarkings: sortUnique(heldMarkings),
    objectType: typeof objectType === 'string' ? objectType : null,
    recordId: typeof input.record?.recordId === 'string' ? input.record.recordId : null,
    ownerDid: typeof ownerDid === 'string' ? ownerDid : null,
    recordRequired: sortUnique(recordRequired),
    fieldNames:
      input.record?.fields && typeof input.record.fields === 'object'
        ? Object.keys(input.record.fields).sort(cmpAscii)
        : [],
    nowIso: typeof input.nowIso === 'string' ? input.nowIso : null,
    ospIds: sortUnique(matchingOsp.map((r) => r.ospId)),
    pspIds: sortUnique(matchingPsp.map((r) => r.pspId)),
    delegationIds: sortUnique(delegations.map((d) => d.delegationId)),
  };

  const deny = (reasons: readonly string[]): EvaluateAccessPolicyResult => ({
    kind: 'evaluate-access-policy',
    visible: false,
    accessBasis: 'denied',
    matchedDelegationId: null,
    effectiveMarkings: [],
    projectedFields: null,
    maskedProperties: [],
    maskedFieldCount: 0,
    denyReasons: sortUnique(reasons),
    failClosed: true,
    proposalOnly: true,
    piiExcluded: true,
    policyVersion: SHITEKI_JINMYAKU_E2EE_POLICY_VERSION,
    inputsDigest: digestOf(baseDigestPayload),
  });

  const nowMs = parseIsoMs(input.nowIso);
  if (nowMs === null) denyReasons.push('invalid-or-missing-now-iso');
  if (!isDid(principalDid)) denyReasons.push('invalid-principal-did');
  if (!isDid(ownerDid)) denyReasons.push('invalid-owner-did');

  for (const m of heldMarkings) {
    if (!knownSet.has(m)) denyReasons.push('unknown-marking:' + m);
  }
  for (const m of recordRequired) {
    if (!knownSet.has(m)) denyReasons.push('unknown-marking:' + m);
  }
  for (const rule of matchingOsp) {
    for (const m of rule.requiredMarkings) {
      if (!knownSet.has(m)) denyReasons.push('unknown-marking:' + m);
    }
    if (rule.failClosed !== true) denyReasons.push('osp-not-fail-closed:' + rule.ospId);
    if (rule.requireOwnerOrDango !== true) denyReasons.push('osp-missing-owner-or-dango-gate:' + rule.ospId);
  }
  for (const rule of matchingPsp) {
    for (const m of rule.requiredMarkings) {
      if (!knownSet.has(m)) denyReasons.push('unknown-marking:' + m);
    }
    if (rule.fallbackValue !== 'null') denyReasons.push('psp-fallback-not-null:' + rule.pspId);
  }
  if (matchingOsp.length === 0) denyReasons.push('missing-osp-rule');
  if (rowRequiredMarkings.length === 0) denyReasons.push('empty-required-markings');

  if (denyReasons.length > 0 || nowMs === null) return deny(denyReasons);

  const heldSet = new Set(heldMarkings);
  let accessBasis: AccessBasis = 'denied';
  let matchedDelegation: DangoDelegationContract | null = null;
  let effectivePrincipalMarkings = new Set<string>();

  if (principalDid === ownerDid) {
    const missing = rowRequiredMarkings.filter((m) => !heldSet.has(m));
    if (missing.length > 0) {
      return deny(missing.map((m) => 'missing-marking:' + m));
    }
    accessBasis = 'owner';
    effectivePrincipalMarkings = heldSet;
  } else {
    const candidates = delegations
      .filter((d) => d.issuerDid === ownerDid && d.delegateDid === principalDid)
      .slice()
      .sort((a, b) => cmpAscii(a.delegationId, b.delegationId));

    if (candidates.length === 0) return deny(['not-owner-and-no-dango-delegation']);

    const dangoReasons: string[] = [];
    for (const d of candidates) {
      if (d.revoked === true) {
        dangoReasons.push('dango-delegation-revoked');
        continue;
      }
      const expiresMs = parseIsoMs(d.expiresAt);
      if (expiresMs === null) {
        dangoReasons.push('dango-delegation-invalid-expiry');
        continue;
      }
      if (expiresMs <= nowMs) {
        dangoReasons.push('dango-delegation-expired');
        continue;
      }
      if (!d.allowedObjectTypes.includes(objectType)) {
        dangoReasons.push('dango-object-type-not-allowed');
        continue;
      }
      const unknownGranted = d.grantedMarkings.filter((m) => !knownSet.has(m));
      if (unknownGranted.length > 0) {
        for (const m of unknownGranted) dangoReasons.push('unknown-marking:' + m);
        continue;
      }
      const delegatedSet = new Set(d.grantedMarkings.filter((m) => heldSet.has(m)));
      const missing = rowRequiredMarkings.filter((m) => !delegatedSet.has(m));
      if (missing.length > 0) {
        for (const m of missing) dangoReasons.push('missing-marking:' + m);
        continue;
      }
      matchedDelegation = d;
      accessBasis = 'dango-delegation';
      effectivePrincipalMarkings = delegatedSet;
      break;
    }

    if (matchedDelegation === null) {
      return deny(dangoReasons.length > 0 ? dangoReasons : ['no-valid-dango-delegation']);
    }
  }

  const sourceFields = input.record.fields ?? {};
  const sortedFieldKeys = Object.keys(sourceFields).sort(cmpAscii);
  const projectedFields: Record<string, unknown> = {};
  const maskedProperties: string[] = [];
  const retainedPspMarkings: string[] = [];
  const allowedProps = matchedDelegation ? new Set(matchedDelegation.allowedProperties) : null;

  for (const prop of sortedFieldKeys) {
    const propRules = matchingPsp.filter((r) => r.propertyName === prop);
    const propReqMarkings = propRules.flatMap((r) => r.requiredMarkings);
    const lacksMarking = propReqMarkings.some((m) => !effectivePrincipalMarkings.has(m));
    const disallowedByDelegation = allowedProps !== null && !allowedProps.has(prop);

    if (lacksMarking || disallowedByDelegation) {
      projectedFields[prop] = null;
      maskedProperties.push(prop);
    } else {
      projectedFields[prop] = cloneValue(sourceFields[prop]);
      for (const m of propReqMarkings) retainedPspMarkings.push(m);
    }
  }

  const effectiveMarkings = propagateJoinMarkings(rowRequiredMarkings, retainedPspMarkings);
  const inputsDigest = digestOf({
    ...baseDigestPayload,
    accessBasis,
    matchedDelegationId: matchedDelegation?.delegationId ?? null,
    maskedProperties,
    effectiveMarkings,
  });

  return {
    kind: 'evaluate-access-policy',
    visible: true,
    accessBasis,
    matchedDelegationId: matchedDelegation?.delegationId ?? null,
    effectiveMarkings,
    projectedFields,
    maskedProperties,
    maskedFieldCount: maskedProperties.length,
    denyReasons: [],
    failClosed: true,
    proposalOnly: true,
    piiExcluded: true,
    policyVersion: SHITEKI_JINMYAKU_E2EE_POLICY_VERSION,
    inputsDigest,
  };
}

export interface PublicTwinNode {
  readonly domain: TargetDomain;
  readonly nodeId: string;
  readonly label: string;
  readonly markings?: readonly string[];
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface PrivateContactInput {
  readonly contactId: string;
  readonly ownerDid: string;
  readonly requiredMarkings: readonly string[];
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface PrivateCardInput {
  readonly cardId: string;
  readonly contactId: string;
  readonly ownerDid?: string;
  readonly requiredMarkings: readonly string[];
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface PrivateNoteInput {
  readonly noteId: string;
  readonly contactId: string;
  readonly ownerDid?: string;
  readonly requiredMarkings: readonly string[];
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface LocalJoinInput {
  readonly principal: AccessPrincipal;
  readonly publicNodes: readonly PublicTwinNode[];
  readonly privateContacts: readonly PrivateContactInput[];
  readonly privateLinks: readonly PrivateAffiliationLink[];
  readonly privateCards?: readonly PrivateCardInput[];
  readonly privateNotes?: readonly PrivateNoteInput[];
  readonly dangoDelegations?: readonly DangoDelegationContract[];
  readonly nowIso: string;
  readonly ospRules?: readonly OspRule[];
  readonly pspRules?: readonly PspRule[];
  readonly knownMarkings?: readonly MarkingDef[];
}

export interface AuthorizedJoinedRow {
  readonly joinId: string;
  readonly accessBasis: Exclude<AccessBasis, 'denied'>;
  readonly matchedDelegationId: string | null;
  readonly publicNode: PublicTwinNode;
  readonly link: Readonly<Record<string, unknown>>;
  readonly contact: Readonly<Record<string, unknown>>;
  readonly cards: readonly Readonly<Record<string, unknown>>[];
  readonly notes: readonly Readonly<Record<string, unknown>>[];
  readonly maskedProperties: readonly string[];
  readonly effectiveMarkings: readonly string[];
}

export interface LocalJoinResult {
  readonly kind: 'local-join-private-with-public-twin';
  readonly valid: boolean;
  readonly publicNodes: readonly PublicTwinNode[];
  readonly authorizedJoinedRows: readonly AuthorizedJoinedRow[];
  readonly droppedRowCount: number;
  readonly maskedFieldCount: number;
  readonly unmatchedLinkCount: number;
  readonly publicSideLeakedBytes: number;
  readonly localClientMemoryOnly: true;
  readonly proposalOnly: true;
  readonly piiExcluded: true;
  readonly policyVersion: typeof SHITEKI_JINMYAKU_E2EE_POLICY_VERSION;
  readonly inputsDigest: string;
  readonly reasons: readonly string[];
}

/**
 * Joins synthetic private records strictly in client memory against immutable public twin nodes.
 * Zero mutation or leakage into publicNodes; denied rows increment droppedRowCount ONLY and
 * never emit denied IDs, titles, or fields.
 */
export function localJoinPrivateWithPublicTwin(input: LocalJoinInput): LocalJoinResult {
  const ospRules = input.ospRules ?? CANONICAL_OSP_RULES;
  const pspRules = input.pspRules ?? CANONICAL_PSP_RULES;
  const delegations = input.dangoDelegations ?? [];
  const knownMarkings = input.knownMarkings ?? CANONICAL_MARKINGS;
  const privateCards = input.privateCards ?? [];
  const privateNotes = input.privateNotes ?? [];

  const beforePublicCanonical = canonical(input.publicNodes);
  const publicNodesSnapshot = cloneValue(input.publicNodes);
  const knownSet = new Set(knownMarkings.map((m) => m.markingId));
  const globalReasons: string[] = [];

  if (parseIsoMs(input.nowIso) === null) globalReasons.push('invalid-or-missing-now-iso');
  if (!isDid(input.principal?.principalDid)) globalReasons.push('invalid-principal-did');
  for (const m of input.principal?.heldMarkings ?? []) {
    if (!knownSet.has(m)) globalReasons.push('unknown-marking:' + m);
  }

  const publicKey = (domain: string, nodeId: string): string => domain + '\0' + nodeId;
  const publicMap = new Map<string, PublicTwinNode>();
  for (const node of publicNodesSnapshot) {
    publicMap.set(publicKey(node.domain, node.nodeId), node);
  }

  const computePublicLeakBytes = (): number => {
    const afterInputCanonical = canonical(input.publicNodes);
    const afterSnapCanonical = canonical(publicNodesSnapshot);
    const inputDiff =
      afterInputCanonical === beforePublicCanonical
        ? 0
        : Math.max(1, Math.abs(utf8ByteLength(afterInputCanonical) - utf8ByteLength(beforePublicCanonical)));
    const snapDiff =
      afterSnapCanonical === beforePublicCanonical
        ? 0
        : Math.max(1, Math.abs(utf8ByteLength(afterSnapCanonical) - utf8ByteLength(beforePublicCanonical)));
    return inputDiff + snapDiff;
  };

  if (globalReasons.length > 0) {
    const publicSideLeakedBytes = computePublicLeakBytes();
    return {
      kind: 'local-join-private-with-public-twin',
      valid: false,
      publicNodes: publicNodesSnapshot,
      authorizedJoinedRows: [],
      droppedRowCount:
        input.privateContacts.length + input.privateLinks.length + privateCards.length + privateNotes.length,
      maskedFieldCount: 0,
      unmatchedLinkCount: 0,
      publicSideLeakedBytes,
      localClientMemoryOnly: true,
      proposalOnly: true,
      piiExcluded: true,
      policyVersion: SHITEKI_JINMYAKU_E2EE_POLICY_VERSION,
      inputsDigest: digestOf({
        policyVersion: SHITEKI_JINMYAKU_E2EE_POLICY_VERSION,
        valid: false,
        nowIso: typeof input.nowIso === 'string' ? input.nowIso : null,
        publicNodeCount: publicNodesSnapshot.length,
        privateContactCount: input.privateContacts.length,
        privateLinkCount: input.privateLinks.length,
        reasons: sortUnique(globalReasons),
      }),
      reasons: sortUnique(globalReasons),
    };
  }

  let droppedRowCount = 0;
  let unmatchedLinkCount = 0;
  let maskedFieldCount = 0;

  interface AuthorizedItem {
    readonly accessBasis: Exclude<AccessBasis, 'denied'>;
    readonly matchedDelegationId: string | null;
    readonly ownerDid: string;
    readonly effectiveMarkings: readonly string[];
    readonly projectedFields: Readonly<Record<string, unknown>>;
    readonly maskedProperties: readonly string[];
  }

  const authorizedContacts = new Map<string, AuthorizedItem>();
  const countedMaskedIds = new Set<string>();

  for (const contact of input.privateContacts) {
    const res = evaluateAccessPolicy({
      principal: input.principal,
      record: {
        objectType: 'PrivateContact',
        recordId: contact.contactId,
        ownerDid: contact.ownerDid,
        requiredMarkings: contact.requiredMarkings,
        fields: contact.fields,
      },
      ospRules,
      pspRules,
      nowIso: input.nowIso,
      dangoDelegations: delegations,
      knownMarkings,
    });
    if (!res.visible || res.accessBasis === 'denied' || res.projectedFields === null) {
      droppedRowCount += 1;
      continue;
    }
    authorizedContacts.set(contact.contactId, {
      accessBasis: res.accessBasis,
      matchedDelegationId: res.matchedDelegationId,
      ownerDid: contact.ownerDid,
      effectiveMarkings: res.effectiveMarkings,
      projectedFields: res.projectedFields,
      maskedProperties: res.maskedProperties,
    });
    if (!countedMaskedIds.has('contact:' + contact.contactId)) {
      countedMaskedIds.add('contact:' + contact.contactId);
      maskedFieldCount += res.maskedFieldCount;
    }
  }

  const authorizedCardsByContact = new Map<string, AuthorizedItem[]>();
  for (const card of privateCards) {
    const parent = authorizedContacts.get(card.contactId);
    if (!parent) {
      droppedRowCount += 1;
      continue;
    }
    const res = evaluateAccessPolicy({
      principal: input.principal,
      record: {
        objectType: 'BusinessCardRecord',
        recordId: card.cardId,
        ownerDid: card.ownerDid ?? parent.ownerDid,
        requiredMarkings: propagateJoinMarkings(parent.effectiveMarkings, card.requiredMarkings),
        fields: card.fields,
      },
      ospRules,
      pspRules,
      nowIso: input.nowIso,
      dangoDelegations: delegations,
      knownMarkings,
    });
    if (!res.visible || res.accessBasis === 'denied' || res.projectedFields === null) {
      droppedRowCount += 1;
      continue;
    }
    const bucket = authorizedCardsByContact.get(card.contactId) ?? [];
    bucket.push({
      accessBasis: res.accessBasis,
      matchedDelegationId: res.matchedDelegationId,
      ownerDid: card.ownerDid ?? parent.ownerDid,
      effectiveMarkings: res.effectiveMarkings,
      projectedFields: res.projectedFields,
      maskedProperties: res.maskedProperties,
    });
    authorizedCardsByContact.set(card.contactId, bucket);
    if (!countedMaskedIds.has('card:' + card.cardId)) {
      countedMaskedIds.add('card:' + card.cardId);
      maskedFieldCount += res.maskedFieldCount;
    }
  }

  const authorizedNotesByContact = new Map<string, AuthorizedItem[]>();
  for (const note of privateNotes) {
    const parent = authorizedContacts.get(note.contactId);
    if (!parent) {
      droppedRowCount += 1;
      continue;
    }
    const res = evaluateAccessPolicy({
      principal: input.principal,
      record: {
        objectType: 'PrivateMeetingNote',
        recordId: note.noteId,
        ownerDid: note.ownerDid ?? parent.ownerDid,
        requiredMarkings: propagateJoinMarkings(parent.effectiveMarkings, note.requiredMarkings),
        fields: note.fields,
      },
      ospRules,
      pspRules,
      nowIso: input.nowIso,
      dangoDelegations: delegations,
      knownMarkings,
    });
    if (!res.visible || res.accessBasis === 'denied' || res.projectedFields === null) {
      droppedRowCount += 1;
      continue;
    }
    const bucket = authorizedNotesByContact.get(note.contactId) ?? [];
    bucket.push({
      accessBasis: res.accessBasis,
      matchedDelegationId: res.matchedDelegationId,
      ownerDid: note.ownerDid ?? parent.ownerDid,
      effectiveMarkings: res.effectiveMarkings,
      projectedFields: res.projectedFields,
      maskedProperties: res.maskedProperties,
    });
    authorizedNotesByContact.set(note.contactId, bucket);
    if (!countedMaskedIds.has('note:' + note.noteId)) {
      countedMaskedIds.add('note:' + note.noteId);
      maskedFieldCount += res.maskedFieldCount;
    }
  }

  const authorizedJoinedRows: AuthorizedJoinedRow[] = [];
  for (const link of input.privateLinks) {
    const parent = authorizedContacts.get(link.contactId);
    if (!parent) {
      droppedRowCount += 1;
      continue;
    }
    const linkRes = evaluateAccessPolicy({
      principal: input.principal,
      record: {
        objectType: 'PrivateAffiliationLink',
        recordId: link.linkId,
        ownerDid: parent.ownerDid,
        requiredMarkings: propagateJoinMarkings(parent.effectiveMarkings, link.requiredMarkings),
        fields: {
          linkId: link.linkId,
          contactId: link.contactId,
          targetDomain: link.targetDomain,
          targetObjectId: link.targetObjectId,
          relationKind: link.relationKind,
        },
      },
      ospRules,
      pspRules,
      nowIso: input.nowIso,
      dangoDelegations: delegations,
      knownMarkings,
    });
    if (!linkRes.visible || linkRes.accessBasis === 'denied' || linkRes.projectedFields === null) {
      droppedRowCount += 1;
      continue;
    }
    const publicNode = publicMap.get(publicKey(link.targetDomain, link.targetObjectId));
    if (!publicNode) {
      unmatchedLinkCount += 1;
      continue;
    }
    if (!countedMaskedIds.has('link:' + link.linkId)) {
      countedMaskedIds.add('link:' + link.linkId);
      maskedFieldCount += linkRes.maskedFieldCount;
    }

    const cards = authorizedCardsByContact.get(link.contactId) ?? [];
    const notes = authorizedNotesByContact.get(link.contactId) ?? [];
    const combinedMarkings = propagateJoinMarkings(
      propagateJoinMarkings(parent.effectiveMarkings, linkRes.effectiveMarkings),
      propagateJoinMarkings(
        [...cards.flatMap((c) => c.effectiveMarkings), ...notes.flatMap((n) => n.effectiveMarkings)],
        publicNode.markings ?? [],
      ),
    );
    const rowMaskedProps = sortUnique([
      ...parent.maskedProperties.map((p) => 'contact.' + p),
      ...linkRes.maskedProperties.map((p) => 'link.' + p),
      ...cards.flatMap((c) => c.maskedProperties.map((p) => 'card.' + p)),
      ...notes.flatMap((n) => n.maskedProperties.map((p) => 'note.' + p)),
    ]);

    authorizedJoinedRows.push({
      joinId: link.linkId + '::' + publicNode.domain + ':' + publicNode.nodeId,
      accessBasis: linkRes.accessBasis,
      matchedDelegationId: linkRes.matchedDelegationId ?? parent.matchedDelegationId,
      publicNode: cloneValue(publicNode),
      link: linkRes.projectedFields,
      contact: cloneValue(parent.projectedFields),
      cards: cards.map((c) => cloneValue(c.projectedFields)),
      notes: notes.map((n) => cloneValue(n.projectedFields)),
      maskedProperties: rowMaskedProps,
      effectiveMarkings: combinedMarkings,
    });
  }

  authorizedJoinedRows.sort((a, b) => cmpAscii(a.joinId, b.joinId));
  const publicSideLeakedBytes = computePublicLeakBytes();

  const inputsDigest = digestOf({
    policyVersion: SHITEKI_JINMYAKU_E2EE_POLICY_VERSION,
    principalDid: input.principal.principalDid,
    heldMarkings: sortUnique(input.principal.heldMarkings),
    nowIso: input.nowIso,
    publicNodeCount: publicNodesSnapshot.length,
    authorizedJoinIds: authorizedJoinedRows.map((r) => ({
      joinId: r.joinId,
      effectiveMarkings: r.effectiveMarkings,
      maskedProperties: r.maskedProperties,
      accessBasis: r.accessBasis,
    })),
    droppedRowCount,
    maskedFieldCount,
    unmatchedLinkCount,
    publicSideLeakedBytes,
  });

  return {
    kind: 'local-join-private-with-public-twin',
    valid: publicSideLeakedBytes === 0,
    publicNodes: publicNodesSnapshot,
    authorizedJoinedRows,
    droppedRowCount,
    maskedFieldCount,
    unmatchedLinkCount,
    publicSideLeakedBytes,
    localClientMemoryOnly: true,
    proposalOnly: true,
    piiExcluded: true,
    policyVersion: SHITEKI_JINMYAKU_E2EE_POLICY_VERSION,
    inputsDigest,
    reasons: publicSideLeakedBytes === 0 ? [] : ['public-side-mutation-detected'],
  };
}

export type StorageWorkloadKind = 'range-indexed-contacts' | 'private-document-tree' | 'mixed-cards-and-notes';
export type CustodyPlatform = 'android' | 'macos' | 'hybrid-pq';

export interface BuildPrivatePackStoragePlanInput {
  readonly requiredMarkings: readonly string[];
  readonly workloadKind: StorageWorkloadKind;
  readonly platform?: CustodyPlatform;
  readonly epoch: string;
  readonly hasDangoDelegates?: boolean;
  readonly knownMarkings?: readonly MarkingDef[];
}

export interface PrivatePackStoragePlanResult {
  readonly kind: 'private-pack-storage-plan';
  readonly valid: boolean;
  readonly selectedFormat: 'wnfs-0.3.0-carv1' | 'snapshot-v2-private-packs' | null;
  readonly selectedPlane: StoragePlane | null;
  readonly repoRef: string | null;
  readonly accessPattern: string | null;
  readonly encryptionScheme: string | null;
  readonly custodyProfileId: string | null;
  readonly custodyDeviceKeyAccount: 'device-key-v1' | null;
  readonly doubleWrapRef: string | null;
  readonly zeroKeyExport: true;
  readonly dekKeyLabels: readonly string[];
  readonly requiredMarkings: readonly string[];
  readonly epoch: string;
  readonly hasDangoDelegates: boolean;
  readonly revocationCaveat: typeof REVOCATION_CAVEAT;
  readonly revocationCaveatDetail: string;
  readonly dangoDistributedRevocationLive: false;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly proposalOnly: true;
  readonly piiExcluded: true;
  readonly policyVersion: typeof SHITEKI_JINMYAKU_E2EE_POLICY_VERSION;
  readonly inputsDigest: string;
  readonly reasons: readonly string[];
}

/** Deterministic encrypted pack storage & kagitaba key-custody planner (fail-closed, zero secrets). */
export function buildPrivatePackStoragePlan(
  input: BuildPrivatePackStoragePlanInput,
): PrivatePackStoragePlanResult {
  const knownMarkings = input.knownMarkings ?? CANONICAL_MARKINGS;
  const markingMap = new Map(knownMarkings.map((m) => [m.markingId, m]));
  const reasons: string[] = [];

  if (typeof input.epoch !== 'string' || !EPOCH_RE.test(input.epoch)) {
    reasons.push('invalid-epoch');
  }
  if (!Array.isArray(input.requiredMarkings) || input.requiredMarkings.length === 0) {
    reasons.push('empty-required-markings');
  }
  const normalizedMarkings = sortUnique(Array.isArray(input.requiredMarkings) ? input.requiredMarkings : []);
  for (const m of normalizedMarkings) {
    if (!markingMap.has(m)) reasons.push('unknown-marking:' + m);
  }
  const workload = input.workloadKind;
  if (
    workload !== 'range-indexed-contacts' &&
    workload !== 'private-document-tree' &&
    workload !== 'mixed-cards-and-notes'
  ) {
    reasons.push('invalid-workload-kind');
  }
  const platform: CustodyPlatform = input.platform ?? 'android';
  if (platform !== 'android' && platform !== 'macos' && platform !== 'hybrid-pq') {
    reasons.push('invalid-custody-platform');
  }

  const baseDigest = {
    policyVersion: SHITEKI_JINMYAKU_E2EE_POLICY_VERSION,
    requiredMarkings: normalizedMarkings,
    workloadKind: workload,
    platform,
    epoch: typeof input.epoch === 'string' ? input.epoch : null,
    hasDangoDelegates: Boolean(input.hasDangoDelegates),
  };

  if (reasons.length > 0) {
    return {
      kind: 'private-pack-storage-plan',
      valid: false,
      selectedFormat: null,
      selectedPlane: null,
      repoRef: null,
      accessPattern: null,
      encryptionScheme: null,
      custodyProfileId: null,
      custodyDeviceKeyAccount: null,
      doubleWrapRef: null,
      zeroKeyExport: true,
      dekKeyLabels: [],
      requiredMarkings: normalizedMarkings,
      epoch: typeof input.epoch === 'string' ? input.epoch : '',
      hasDangoDelegates: Boolean(input.hasDangoDelegates),
      revocationCaveat: REVOCATION_CAVEAT,
      revocationCaveatDetail: REVOCATION_CAVEAT_DETAIL,
      dangoDistributedRevocationLive: false,
      b2BackedOnly: true,
      r2Used: false,
      proposalOnly: true,
      piiExcluded: true,
      policyVersion: SHITEKI_JINMYAKU_E2EE_POLICY_VERSION,
      inputsDigest: digestOf({ ...baseDigest, valid: false, reasons: sortUnique(reasons) }),
      reasons: sortUnique(reasons),
    };
  }

  const hasHighSeverity = normalizedMarkings.some((m) => {
    const def = markingMap.get(m);
    return def?.severity === 'privileged' || def?.severity === 'confidential';
  });

  const selectedFormat: 'wnfs-0.3.0-carv1' | 'snapshot-v2-private-packs' =
    workload === 'private-document-tree'
      ? 'wnfs-0.3.0-carv1'
      : workload === 'range-indexed-contacts'
        ? 'snapshot-v2-private-packs'
        : hasHighSeverity
          ? 'wnfs-0.3.0-carv1'
          : 'snapshot-v2-private-packs';

  const storage = CANONICAL_STORAGE_PROFILES.find((s) => s.formatId === selectedFormat)!;
  const custodyId =
    platform === 'macos'
      ? 'kagitaba-macos-device-key-v1'
      : platform === 'hybrid-pq'
        ? 'kagitaba-hybrid-pq-vault-v1'
        : 'kagitaba-android-device-key-v1';
  const custody = CANONICAL_KEY_CUSTODY.find((c) => c.custodyId === custodyId)!;

  const dekKeyLabels = normalizedMarkings.map((m) =>
    markingMap.get(m)!.dekKeyRefPattern.replace('{epoch}', input.epoch),
  );

  return {
    kind: 'private-pack-storage-plan',
    valid: true,
    selectedFormat: storage.formatId,
    selectedPlane: storage.plane,
    repoRef: storage.repoRef,
    accessPattern: storage.accessPattern,
    encryptionScheme: storage.encryptionScheme,
    custodyProfileId: custody.custodyId,
    custodyDeviceKeyAccount: 'device-key-v1',
    doubleWrapRef: custody.doubleWrapRef,
    zeroKeyExport: true,
    dekKeyLabels,
    requiredMarkings: normalizedMarkings,
    epoch: input.epoch,
    hasDangoDelegates: Boolean(input.hasDangoDelegates),
    revocationCaveat: REVOCATION_CAVEAT,
    revocationCaveatDetail: REVOCATION_CAVEAT_DETAIL,
    dangoDistributedRevocationLive: false,
    b2BackedOnly: true,
    r2Used: false,
    proposalOnly: true,
    piiExcluded: true,
    policyVersion: SHITEKI_JINMYAKU_E2EE_POLICY_VERSION,
    inputsDigest: digestOf({
      ...baseDigest,
      valid: true,
      selectedFormat: storage.formatId,
      custodyProfileId: custody.custodyId,
      dekKeyLabels,
    }),
    reasons: [],
  };
}

// --- Synthetic-Only Fixtures (ZERO real names, cards, phones, emails, or keys) ---

export const SYNTHETIC_PUBLIC_TWIN_ANCHORS: readonly PublicTwinNode[] = Object.freeze([
  Object.freeze({
    domain: 'keishicho-sosa-twin' as const,
    nodeId: 'akasaka',
    label: '赤坂警察署',
    markings: Object.freeze([]),
    metadata: Object.freeze({ homenId: 'homen-1', area: '港区', publicOnly: true }),
  }),
  Object.freeze({
    domain: 'keishicho-sosa-twin' as const,
    nodeId: 'mpd-keijibu',
    label: '警視庁 刑事部',
    markings: Object.freeze([]),
    metadata: Object.freeze({ tier: 'department', publicOnly: true }),
  }),
  Object.freeze({
    domain: 'kokusai-cyber-sousa' as const,
    nodeId: 'jp-npa',
    label: '警察庁 国際・サイバー捜査当局 (NPA)',
    markings: Object.freeze([]),
    metadata: Object.freeze({ kokkaId: 'jp', publicOnly: true }),
  }),
  Object.freeze({
    domain: 'keiji-tetsuzuki' as const,
    nodeId: 'moj',
    label: '法務省 (MOJ)',
    markings: Object.freeze([]),
    metadata: Object.freeze({ kokkaId: 'jp', publicOnly: true }),
  }),
]);

export const SYNTHETIC_PRIVATE_CONTACTS: readonly PrivateContactInput[] = Object.freeze([
  {
    contactId: 'contact-synth-001',
    ownerDid: OWNER_DID,
    requiredMarkings: ['mk:private-owner', 'mk:business-card-pii'],
    fields: {
      contactId: 'contact-synth-001',
      classification: 'case-liaison',
      publicJoinRefs: ['akasaka', 'mpd-keijibu'],
      roleLabel: 'Synthetic Liaison Slot A',
      mobilePhone: 'SYNTH-000-0000-0001',
      privateMemo: 'SYNTH-PRIVILEGED-MEMO-ALPHA',
      introducerRef: 'SYNTH-INTRODUCER-REF-001',
    },
  },
  {
    contactId: 'contact-synth-002',
    ownerDid: OWNER_DID,
    requiredMarkings: ['mk:private-owner', 'mk:legal-privileged', 'mk:case-confidential'],
    fields: {
      contactId: 'contact-synth-002',
      classification: 'privileged-counsel',
      publicJoinRefs: ['tokyo-chiken', 'moj'],
      roleLabel: 'Synthetic Denied Counsel Slot B',
      mobilePhone: 'SYNTH-000-0000-0002',
      privateMemo: 'SYNTH-SECRET-COUNSEL-MEMO-BETA',
      introducerRef: 'SYNTH-INTRODUCER-REF-002',
    },
  },
  {
    contactId: 'contact-synth-003',
    ownerDid: OWNER_DID,
    requiredMarkings: ['mk:private-owner', 'mk:shareable-team-summary'],
    fields: {
      contactId: 'contact-synth-003',
      classification: 'team-shareable-summary',
      publicJoinRefs: ['jp-npa', 'mpd-cyber-hanzai-ka'],
      roleLabel: 'Synthetic Team Summary Slot C',
    },
  },
]);

export const SYNTHETIC_PRIVATE_CARDS: readonly PrivateCardInput[] = Object.freeze([
  {
    cardId: 'card-synth-001',
    contactId: 'contact-synth-001',
    requiredMarkings: ['mk:private-owner', 'mk:business-card-pii'],
    fields: {
      cardId: 'card-synth-001',
      exchangeDateIso: '2026-12-10',
      publicOrgJoinKey: 'akasaka',
      directEmail: 'synth-placeholder-card-001.invalid',
      mobilePhone: 'SYNTH-000-0000-1001',
    },
  },
  {
    cardId: 'card-synth-002',
    contactId: 'contact-synth-002',
    requiredMarkings: ['mk:private-owner', 'mk:business-card-pii', 'mk:legal-privileged'],
    fields: {
      cardId: 'card-synth-002',
      exchangeDateIso: '2026-12-15',
      publicOrgJoinKey: 'mpd-keijibu',
      directEmail: 'synth-placeholder-card-002.invalid',
      mobilePhone: 'SYNTH-000-0000-1002',
    },
  },
]);

export const SYNTHETIC_PRIVATE_NOTES: readonly PrivateNoteInput[] = Object.freeze([
  {
    noteId: 'note-synth-001',
    contactId: 'contact-synth-001',
    requiredMarkings: ['mk:private-owner', 'mk:case-confidential'],
    fields: {
      noteId: 'note-synth-001',
      meetingDateIso: '2026-12-12',
      summaryCiphertextCid: 'bafybeisynthnote0000000000000000000000000000000000000001',
    },
  },
  {
    noteId: 'note-synth-002',
    contactId: 'contact-synth-002',
    requiredMarkings: ['mk:private-owner', 'mk:legal-privileged', 'mk:case-confidential'],
    fields: {
      noteId: 'note-synth-002',
      meetingDateIso: '2026-12-18',
      summaryCiphertextCid: 'bafybeisynthnote0000000000000000000000000000000000000002',
    },
  },
]);

export interface PrincipalPreset {
  readonly id: PrincipalPresetId;
  readonly label: string;
  readonly shortLabel: string;
  readonly principalDid: string;
  readonly defaultMarkings: readonly string[];
  readonly delegationId: string | null;
  readonly summary: string;
  readonly expectedTone: 'ok' | 'cobalt' | 'warn';
}

export const PRINCIPAL_PRESETS: readonly PrincipalPreset[] = Object.freeze([
  {
    id: 'owner-full',
    label: 'Owner key (all Markings)',
    shortLabel: 'Owner (all 5)',
    principalDid: OWNER_DID,
    defaultMarkings: [
      'mk:private-owner',
      'mk:business-card-pii',
      'mk:legal-privileged',
      'mk:case-confidential',
      'mk:shareable-team-summary',
    ],
    delegationId: null,
    summary: 'Holds synthetic owner root key and all 5 cryptographic Markings; all 4 JOIN rows visible, 0 masked fields.',
    expectedTone: 'ok',
  },
  {
    id: 'dango-valid',
    label: 'dango scoped delegate (limited Markings, valid)',
    shortLabel: 'dango (valid)',
    principalDid: TEAM_DELEGATE_DID,
    defaultMarkings: ['mk:private-owner', 'mk:business-card-pii', 'mk:shareable-team-summary'],
    delegationId: 'dango-synth-team-read-001',
    summary: 'Active AWAI-2815 delegation (expires 2027-01-31); privileged rows dropped by OSP, privileged fields masked to null by PSP.',
    expectedTone: 'cobalt',
  },
  {
    id: 'dango-revoked',
    label: 'dango delegate (revoked)',
    shortLabel: 'dango (revoked)',
    principalDid: REVOKED_DELEGATE_DID,
    defaultMarkings: ['mk:private-owner', 'mk:business-card-pii'],
    delegationId: 'dango-synth-revoked-002',
    summary: 'Local revoked=true flag fails closed immediately; note WNFS 0.3.0 rekey-fresh-root-required caveat.',
    expectedTone: 'warn',
  },
  {
    id: 'dango-expired',
    label: 'dango delegate (expired)',
    shortLabel: 'dango (expired)',
    principalDid: EXPIRED_DELEGATE_DID,
    defaultMarkings: ['mk:private-owner', 'mk:business-card-pii'],
    delegationId: 'dango-synth-expired-003',
    summary: 'Delegation expired 2026-12-01T00:00:00Z; fails closed against current nowIso with 0 joined rows.',
    expectedTone: 'warn',
  },
  {
    id: 'public-no-key',
    label: 'Public / no key',
    shortLabel: 'Public (no key)',
    principalDid: PUBLIC_ANON_DID,
    defaultMarkings: [],
    delegationId: null,
    summary: 'Zero held Markings and no delegation; public twin anchors remain visible and untouched (0 leaked bytes).',
    expectedTone: 'warn',
  },
]);

export function runPrincipalPresetSimulation(
  presetId: PrincipalPresetId,
  opts: {
    readonly heldMarkingsOverride?: readonly string[];
    readonly nowIso?: string;
  } = {},
): {
  readonly preset: PrincipalPreset;
  readonly nowIso: string;
  readonly activeMarkings: readonly string[];
  readonly joinResult: LocalJoinResult;
} {
  const preset = PRINCIPAL_PRESETS.find((p) => p.id === presetId) ?? PRINCIPAL_PRESETS[0]!;
  const nowIso = opts.nowIso ?? DEFAULT_SIMULATION_NOW_ISO;
  const activeMarkings = sortUnique(opts.heldMarkingsOverride ?? preset.defaultMarkings);
  const joinResult = localJoinPrivateWithPublicTwin({
    principal: {
      principalDid: preset.principalDid,
      heldMarkings: activeMarkings,
    },
    publicNodes: SYNTHETIC_PUBLIC_TWIN_ANCHORS,
    privateContacts: SYNTHETIC_PRIVATE_CONTACTS,
    privateLinks: CANONICAL_LINKS,
    privateCards: SYNTHETIC_PRIVATE_CARDS,
    privateNotes: SYNTHETIC_PRIVATE_NOTES,
    dangoDelegations: CANONICAL_DANGO_DELEGATIONS,
    nowIso,
    ospRules: CANONICAL_OSP_RULES,
    pspRules: CANONICAL_PSP_RULES,
    knownMarkings: CANONICAL_MARKINGS,
  });
  return { preset, nowIso, activeMarkings, joinResult };
}

export interface PresetSummaryRow {
  readonly id: PrincipalPresetId;
  readonly label: string;
  readonly shortLabel: string;
  readonly delegationId: string | null;
  readonly authorizedJoinCount: number;
  readonly droppedRowCount: number;
  readonly maskedFieldCount: number;
  readonly publicSideLeakedBytes: number;
  readonly valid: boolean;
  readonly inputsDigest: string;
}

/** Zero-leak summary table across all 5 principal presets (no denied IDs or titles). */
export function summarizeAllPresets(nowIso: string = DEFAULT_SIMULATION_NOW_ISO): readonly PresetSummaryRow[] {
  return PRINCIPAL_PRESETS.map((preset) => {
    const { joinResult } = runPrincipalPresetSimulation(preset.id, { nowIso });
    return {
      id: preset.id,
      label: preset.label,
      shortLabel: preset.shortLabel,
      delegationId: preset.delegationId,
      authorizedJoinCount: joinResult.authorizedJoinedRows.length,
      droppedRowCount: joinResult.droppedRowCount,
      maskedFieldCount: joinResult.maskedFieldCount,
      publicSideLeakedBytes: joinResult.publicSideLeakedBytes,
      valid: joinResult.valid,
      inputsDigest: joinResult.inputsDigest,
    };
  });
}

// --- Pure SVG Bipartite Local JOIN Graph Layout (Vertex pattern) ---

export interface GraphNodeBox {
  readonly id: string;
  readonly label: string;
  readonly sub: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly side: 'private' | 'public';
  readonly markings: readonly string[];
}

export interface GraphEdgeLine {
  readonly id: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly relationKind: string;
  readonly accessBasis: Exclude<AccessBasis, 'denied'>;
  readonly maskedCount: number;
  readonly propagatedMarkings: readonly string[];
}

export function computeBipartiteJoinGraphLayout(joinResult: LocalJoinResult): {
  readonly width: number;
  readonly height: number;
  readonly boundaryX: number;
  readonly privateNodes: readonly GraphNodeBox[];
  readonly publicNodes: readonly GraphNodeBox[];
  readonly edges: readonly GraphEdgeLine[];
  readonly droppedRowCount: number;
  readonly publicSideLeakedBytes: number;
} {
  const width = 920;
  const nodeW = 250;
  const nodeH = 56;
  const gapY = 26;
  const leftX = 36;
  const rightX = width - nodeW - 36;
  const boundaryX = width / 2;

  const uniqueContactIds = [...new Set(joinResult.authorizedJoinedRows.map((r) => String(r.contact.contactId)))].sort(cmpAscii);
  const publicAnchors = joinResult.publicNodes;
  const maxRows = Math.max(uniqueContactIds.length, publicAnchors.length, 1);
  const topY = 74;
  const height = Math.max(330, topY + maxRows * (nodeH + gapY) + 52);

  const privateNodes: GraphNodeBox[] = uniqueContactIds.map((cid, idx) => {
    const sample = joinResult.authorizedJoinedRows.find((r) => String(r.contact.contactId) === cid)!;
    const roleLabel = typeof sample.contact.roleLabel === 'string' ? sample.contact.roleLabel : cid;
    return {
      id: cid,
      label: cid,
      sub: roleLabel,
      x: leftX,
      y: topY + idx * (nodeH + gapY),
      w: nodeW,
      h: nodeH,
      side: 'private',
      markings: sample.effectiveMarkings,
    };
  });

  const publicNodes: GraphNodeBox[] = publicAnchors.map((n, idx) => ({
    id: n.domain + ':' + n.nodeId,
    label: n.nodeId + ' · ' + n.label,
    sub: n.domain + ' (publicOnly=true)',
    x: rightX,
    y: topY + idx * (nodeH + gapY),
    w: nodeW,
    h: nodeH,
    side: 'public',
    markings: n.markings ?? [],
  }));

  const privMap = new Map(privateNodes.map((n) => [n.id, n]));
  const pubMap = new Map(publicNodes.map((n) => [n.id, n]));

  const edges: GraphEdgeLine[] = joinResult.authorizedJoinedRows
    .map((row) => {
      const from = privMap.get(String(row.contact.contactId));
      const to = pubMap.get(row.publicNode.domain + ':' + row.publicNode.nodeId);
      if (!from || !to) return null;
      return {
        id: row.joinId,
        x1: from.x + from.w,
        y1: from.y + from.h / 2,
        x2: to.x,
        y2: to.y + to.h / 2,
        relationKind: String(row.link.relationKind ?? 'link'),
        accessBasis: row.accessBasis,
        maskedCount: row.maskedProperties.length,
        propagatedMarkings: row.effectiveMarkings,
      };
    })
    .filter((e): e is GraphEdgeLine => e !== null);

  return {
    width,
    height,
    boundaryX,
    privateNodes,
    publicNodes,
    edges,
    droppedRowCount: joinResult.droppedRowCount,
    publicSideLeakedBytes: joinResult.publicSideLeakedBytes,
  };
}

// --- Living Research Notebook SQL Cells (B2 /ontology/sql read-only) ---

export interface NotebookCellDef {
  readonly id: string;
  readonly idx: string;
  readonly title: string;
  readonly sql: string;
  readonly purpose: string;
}

export const PRIVATE_TWIN_NOTEBOOK_CELLS: readonly NotebookCellDef[] = Object.freeze([
  {
    id: 'markings-and-osp',
    idx: '[01]',
    title: 'Cryptographic Markings & Default Storage Planes',
    sql: 'SELECT markingId, severity, defaultStoragePlane, propagatesOnJoin, jotai FROM MarkingDef ORDER BY markingId',
    purpose: 'Lists all 5 mandatory access Markings persisted in B2 Ontology SQL (zero keys or secrets).',
  },
  {
    id: 'psp-rules',
    idx: '[02]',
    title: 'Property Security Policy (PSP) Null-Mask Rules',
    sql: 'SELECT pspId, objectType, propertyName, requiredMarkings, fallbackValue, separateDek FROM PspRule ORDER BY objectType, propertyName',
    purpose: 'Audits column-level masking rules enforcing strict JSON null fallback.',
  },
  {
    id: 'local-join-fk',
    idx: '[03]',
    title: 'PrivateAffiliationLink JOIN PrivateContact (Synthetic FK Check)',
    sql: 'SELECT l.linkId, l.contactId, l.targetDomain, l.targetObjectId, l.relationKind, c.storagePlane FROM PrivateAffiliationLink l JOIN PrivateContact c ON c.contactId = l.contactId ORDER BY l.linkId',
    purpose: 'Verifies the 4 synthetic private-to-public anchor links joining cleanly inside the B2 snapshot.',
  },
  {
    id: 'mikakunin-gaps',
    idx: '[04]',
    title: 'Open Integration Gaps (Mikakunin — never observed)',
    sql: 'SELECT mikakuninId, koumoku, jotai FROM Mikakunin ORDER BY mikakuninId',
    purpose: 'Surfaces unverified gaps honestly (distributed dango revocation, rs-wnfs oracle, hybrid PQ cutover).',
  },
]);

const FORBIDDEN_SQL_RE = /\b(insert|update|delete|drop|alter|create|replace|truncate|attach|detach|pragma|vacuum)\b/i;

export function assertReadOnlySelectSql(raw: string): string {
  const trimmed = String(raw ?? '').trim().replace(/;+\s*$/, '');
  if (!trimmed) throw new Error('SQL query must not be empty');
  if (trimmed.includes(';')) throw new Error('Multi-statement SQL is not permitted');
  if (!/^select\b/i.test(trimmed)) throw new Error('Only read-only SELECT queries are permitted');
  if (FORBIDDEN_SQL_RE.test(trimmed)) throw new Error('Write or DDL SQL keywords are forbidden');
  return trimmed;
}

export function normalizeSqlRows(body: Record<string, unknown> | null): Record<string, unknown>[] {
  if (!body || typeof body !== 'object') return [];
  const target =
    body.result && typeof body.result === 'object'
      ? (body.result as Record<string, unknown>)
      : body;
  const rawRows = target.rows;
  if (!Array.isArray(rawRows) || rawRows.length === 0) return [];
  if (Array.isArray(rawRows[0]) && Array.isArray(target.columns)) {
    const cols = target.columns.map((c) =>
      typeof c === 'string' ? c : String((c as Record<string, unknown>)?.name ?? ''),
    );
    return (rawRows as unknown[][]).map((r) =>
      Object.fromEntries(cols.map((col, idx) => [col, r[idx] ?? null])),
    );
  }
  return rawRows as Record<string, unknown>[];
}

export { PRIVATE_TWIN_PROVENANCE };
