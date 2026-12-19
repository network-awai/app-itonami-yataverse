// Foundry Admin v2 Enrollments, AuthenticationProviders, EnrollmentRoleAssignments,
// Hosts, GroupMembershipExpirationPolicies, GroupProviderInfos, UserProviderInfos
// & CbacBanners.getForResources contract (@osdk/foundry.admin) shared by Node
// and workerd.
//
// Zero Durable Objects: mutations share the isolated in-memory AdminRuntimeState
// per Node server instance or per Worker directory revision (bounded LRU cache),
// with zero external egress (Green-Cross ADR-2608130100).
import { page } from './query.mts';
import { StoreError } from './store.mts';
import {
  ADMIN_READ_SCOPE,
  ADMIN_WRITE_SCOPE,
  getAdminPrincipalKey,
  getMarkingRuntimeInitializer,
  getOrganizationRuntimeInitializer,
  registerEnrollmentRuntimeInitializer,
  resolveAdminRuntimeState,
  type AdminCbacBanner,
  type AdminEnrollmentRuntimeHook,
  type AdminGroup,
  type AdminGroupExpirationPolicy,
  type AdminPrincipal,
  type AdminPrincipalType,
  type AdminRequestIO,
  type AdminRuntimeState,
  type AdminUser,
  type InternalReader,
} from './admin-users-groups.mts';

export type AdminCertificateUsageType = 'ENCRYPTION' | 'SIGNING' | 'UNSPECIFIED';

export interface AdminCertificateInfo {
  pemCertificate: string;
  commonName?: string;
  expiryDate: string;
  usageType: AdminCertificateUsageType;
}

export interface AdminSamlServiceProviderMetadata {
  entityId: string;
  metadataUrl: string;
  acsUrls: string[];
  logoutUrls: string[];
  certificates: AdminCertificateInfo[];
}

export type AdminAuthenticationProtocol =
  | { type: 'oidc' }
  | { type: 'saml'; serviceProviderMetadata: AdminSamlServiceProviderMetadata };

export interface AdminAuthenticationProvider {
  rid: string;
  name: string;
  realm: string;
  enabled: boolean;
  supportedHosts: string[];
  supportedUsernamePatterns: string[];
  protocol: AdminAuthenticationProtocol;
}

export interface AdminEnrollment {
  rid: string;
  name: string;
  createdTime?: string;
}

export interface AdminEnrollmentRoleAssignment {
  principalType: AdminPrincipalType;
  principalId: string;
  roleId: string;
}

export interface AdminHost {
  hostName: string;
}

export interface AdminProviderInfo {
  providerId: string;
}

export interface AdminEnrollmentConfigEntry {
  rid: string;
  name: string;
  createdTime?: string;
  authenticationProviders?: AdminAuthenticationProvider[];
  roleAssignments?: AdminEnrollmentRoleAssignment[];
  availableRoleIds?: string[];
  hosts?: string[];
}

export interface AdminEnrollmentDirectoryConfig {
  enrollments: AdminEnrollmentConfigEntry[];
  currentEnrollmentRid?: string;
  defaultAvailableRoleIds?: string[];
  administratorRoleId?: string;
  protectedRealms?: string[];
  resourceMarkings?: Record<string, string[]>;
}

export type AdminEnrollmentAuthRoute =
  | { kind: 'enrollments.getCurrent' }
  | { kind: 'enrollments.item'; encodedRid: string }
  | { kind: 'authProviders.list'; encodedEnrollmentRid: string }
  | { kind: 'authProviders.item'; encodedEnrollmentRid: string; encodedProviderRid: string }
  | { kind: 'authProviders.preregisterUser'; encodedEnrollmentRid: string; encodedProviderRid: string }
  | { kind: 'authProviders.preregisterGroup'; encodedEnrollmentRid: string; encodedProviderRid: string }
  | { kind: 'enrollments.roleAssignments'; encodedRid: string }
  | { kind: 'enrollments.roleAssignments.add'; encodedRid: string }
  | { kind: 'enrollments.roleAssignments.remove'; encodedRid: string }
  | { kind: 'enrollments.hosts'; encodedRid: string }
  | { kind: 'groups.expirationPolicy'; encodedId: string }
  | { kind: 'groups.providerInfo'; encodedId: string }
  | { kind: 'users.providerInfo'; encodedId: string }
  | { kind: 'cbac.getForResources' };

export type AdminEnrollmentAuthResult =
  | { kind: 'json'; body: unknown }
  | { kind: 'empty' };

interface InternalEnrollmentEntry {
  enrollment: AdminEnrollment;
  authenticationProviders: Map<string, AdminAuthenticationProvider>;
  roleAssignments: Map<string, AdminEnrollmentRoleAssignment>;
  availableRoleIds?: Set<string>;
  hosts: Set<string>;
}

interface EnrollmentRuntimeState extends AdminEnrollmentRuntimeHook {
  enrollments: Map<string, InternalEnrollmentEntry>;
  currentEnrollmentRid?: string;
  defaultAvailableRoleIds?: Set<string>;
  administratorRoleId: string;
  protectedRealms: Set<string>;
  resourceMarkings: Map<string, string[]>;
}

const ENROLLMENTS_PATH = '/api/v2/admin/enrollments';
const CBAC_BANNER_RESOURCES_PATH = '/api/v2/admin/cbacBanner/getForResources';

const MAX_ROLE_ASSIGNMENTS_BATCH_SIZE = 100;
const MAX_ADMIN_PAGE_SIZE = 500;
const MAX_ADMIN_BODY_BYTES = 1024 * 1024;
const RID_RE = /^ri\.[\w.-]+$/;
const HOST_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const DEFAULT_ENROLLMENT_ADMIN_ROLE_ID = 'enrollment:administrator';
const DEFAULT_PROTECTED_REALMS: readonly string[] = [];

const RESERVED_ENROLLMENT_SEGMENTS = new Set(['getCurrent']);
const RESERVED_USER_SEGMENTS = new Set(['getCurrent', 'getBatch', 'search']);
const RESERVED_GROUP_SEGMENTS = new Set(['getBatch', 'listCurrent', 'search']);

// ---------------------------------------------------------------------------
// Route matching, HTTP methods, OAuth scopes, permission errors & templates
// ---------------------------------------------------------------------------

export function adminEnrollmentAuthRoute(path: string): AdminEnrollmentAuthRoute | undefined {
  if (path === CBAC_BANNER_RESOURCES_PATH) return { kind: 'cbac.getForResources' };

  if (path === ENROLLMENTS_PATH + '/getCurrent') return { kind: 'enrollments.getCurrent' };

  const authProviderActionMatch = /^\/api\/v2\/admin\/enrollments\/([^/]+)\/authenticationProviders\/([^/]+)\/(preregisterUser|preregisterGroup)$/.exec(path);
  if (authProviderActionMatch && !RESERVED_ENROLLMENT_SEGMENTS.has(authProviderActionMatch[1])) {
    const [, encodedEnrollmentRid, encodedProviderRid, action] = authProviderActionMatch;
    return action === 'preregisterUser'
      ? { kind: 'authProviders.preregisterUser', encodedEnrollmentRid, encodedProviderRid }
      : { kind: 'authProviders.preregisterGroup', encodedEnrollmentRid, encodedProviderRid };
  }

  const authProviderItemMatch = /^\/api\/v2\/admin\/enrollments\/([^/]+)\/authenticationProviders\/([^/]+)$/.exec(path);
  if (authProviderItemMatch && !RESERVED_ENROLLMENT_SEGMENTS.has(authProviderItemMatch[1])) {
    const [, encodedEnrollmentRid, encodedProviderRid] = authProviderItemMatch;
    return { kind: 'authProviders.item', encodedEnrollmentRid, encodedProviderRid };
  }

  const enrollmentMatch = /^\/api\/v2\/admin\/enrollments\/([^/]+)(?:\/(authenticationProviders|hosts|roleAssignments)(?:\/(add|remove))?)?$/.exec(path);
  if (enrollmentMatch && !RESERVED_ENROLLMENT_SEGMENTS.has(enrollmentMatch[1])) {
    const [, encodedRid, sub, action] = enrollmentMatch;
    if (!sub) return { kind: 'enrollments.item', encodedRid };
    if (sub === 'authenticationProviders' && !action) {
      return { kind: 'authProviders.list', encodedEnrollmentRid: encodedRid };
    }
    if (sub === 'hosts' && !action) {
      return { kind: 'enrollments.hosts', encodedRid };
    }
    if (sub === 'roleAssignments') {
      if (!action) return { kind: 'enrollments.roleAssignments', encodedRid };
      if (action === 'add') return { kind: 'enrollments.roleAssignments.add', encodedRid };
      if (action === 'remove') return { kind: 'enrollments.roleAssignments.remove', encodedRid };
    }
  }

  const groupSubMatch = /^\/api\/v2\/admin\/groups\/([^/]+)\/(membershipExpirationPolicy|providerInfo)$/.exec(path);
  if (groupSubMatch && !RESERVED_GROUP_SEGMENTS.has(groupSubMatch[1])) {
    const [, encodedId, sub] = groupSubMatch;
    return sub === 'membershipExpirationPolicy'
      ? { kind: 'groups.expirationPolicy', encodedId }
      : { kind: 'groups.providerInfo', encodedId };
  }

  const userProviderMatch = /^\/api\/v2\/admin\/users\/([^/]+)\/providerInfo$/.exec(path);
  if (userProviderMatch && !RESERVED_USER_SEGMENTS.has(userProviderMatch[1])) {
    return { kind: 'users.providerInfo', encodedId: userProviderMatch[1] };
  }

  return undefined;
}

export function adminEnrollmentAuthAllowedMethods(route: AdminEnrollmentAuthRoute): readonly string[] {
  switch (route.kind) {
    case 'enrollments.getCurrent':
    case 'enrollments.item':
    case 'authProviders.list':
    case 'authProviders.item':
    case 'enrollments.roleAssignments':
    case 'enrollments.hosts':
      return ['GET'];
    case 'authProviders.preregisterUser':
    case 'authProviders.preregisterGroup':
    case 'enrollments.roleAssignments.add':
    case 'enrollments.roleAssignments.remove':
    case 'cbac.getForResources':
      return ['POST'];
    case 'groups.expirationPolicy':
    case 'groups.providerInfo':
    case 'users.providerInfo':
      return ['GET', 'PUT'];
  }
}

export function adminEnrollmentAuthRequiredScopes(route: AdminEnrollmentAuthRoute, method: string): readonly string[] {
  switch (route.kind) {
    case 'authProviders.preregisterUser':
    case 'authProviders.preregisterGroup':
    case 'enrollments.roleAssignments.add':
    case 'enrollments.roleAssignments.remove':
      return [ADMIN_WRITE_SCOPE];
    case 'groups.expirationPolicy':
    case 'groups.providerInfo':
    case 'users.providerInfo':
      return method === 'PUT' ? [ADMIN_WRITE_SCOPE] : [ADMIN_READ_SCOPE];
    default:
      return [ADMIN_READ_SCOPE];
  }
}

function safeDecodeId(encoded: string): string | undefined {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
}

export function adminEnrollmentAuthPermissionError(
  route: AdminEnrollmentAuthRoute,
  method: string,
): { errorName: string; parameters: Record<string, unknown> } {
  switch (route.kind) {
    case 'enrollments.getCurrent':
      return { errorName: 'GetCurrentEnrollmentPermissionDenied', parameters: {} };
    case 'enrollments.item':
    case 'authProviders.list':
    case 'authProviders.item':
      return { errorName: 'PermissionDenied', parameters: {} };
    case 'authProviders.preregisterUser': {
      const enrollmentRid = safeDecodeId(route.encodedEnrollmentRid);
      const authenticationProviderRid = safeDecodeId(route.encodedProviderRid);
      return {
        errorName: 'PreregisterUserPermissionDenied',
        parameters: {
          ...(enrollmentRid !== undefined ? { enrollmentRid } : {}),
          ...(authenticationProviderRid !== undefined ? { authenticationProviderRid } : {}),
        },
      };
    }
    case 'authProviders.preregisterGroup': {
      const enrollmentRid = safeDecodeId(route.encodedEnrollmentRid);
      const authenticationProviderRid = safeDecodeId(route.encodedProviderRid);
      return {
        errorName: 'PreregisterGroupPermissionDenied',
        parameters: {
          ...(enrollmentRid !== undefined ? { enrollmentRid } : {}),
          ...(authenticationProviderRid !== undefined ? { authenticationProviderRid } : {}),
        },
      };
    }
    case 'enrollments.roleAssignments': {
      const enrollmentRid = safeDecodeId(route.encodedRid);
      return {
        errorName: 'ListEnrollmentRoleAssignmentsPermissionDenied',
        parameters: enrollmentRid !== undefined ? { enrollmentRid } : {},
      };
    }
    case 'enrollments.roleAssignments.add': {
      const enrollmentRid = safeDecodeId(route.encodedRid);
      return {
        errorName: 'AddEnrollmentRoleAssignmentsPermissionDenied',
        parameters: enrollmentRid !== undefined ? { enrollmentRid } : {},
      };
    }
    case 'enrollments.roleAssignments.remove': {
      const enrollmentRid = safeDecodeId(route.encodedRid);
      return {
        errorName: 'RemoveEnrollmentRoleAssignmentsPermissionDenied',
        parameters: enrollmentRid !== undefined ? { enrollmentRid } : {},
      };
    }
    case 'enrollments.hosts': {
      const enrollmentRid = safeDecodeId(route.encodedRid);
      return {
        errorName: 'ListHostsPermissionDenied',
        parameters: enrollmentRid !== undefined ? { enrollmentRid } : {},
      };
    }
    case 'groups.expirationPolicy': {
      const groupId = safeDecodeId(route.encodedId);
      return method === 'PUT'
        ? {
            errorName: 'ReplaceGroupMembershipExpirationPolicyPermissionDenied',
            parameters: groupId !== undefined ? { groupId } : {},
          }
        : { errorName: 'PermissionDenied', parameters: {} };
    }
    case 'groups.providerInfo': {
      const groupId = safeDecodeId(route.encodedId);
      return method === 'PUT'
        ? {
            errorName: 'ReplaceGroupProviderInfoPermissionDenied',
            parameters: groupId !== undefined ? { groupId } : {},
          }
        : {
            errorName: 'GetGroupProviderInfoPermissionDenied',
            parameters: groupId !== undefined ? { groupId } : {},
          };
    }
    case 'users.providerInfo': {
      const userId = safeDecodeId(route.encodedId);
      return method === 'PUT'
        ? {
            errorName: 'ReplaceUserProviderInfoPermissionDenied',
            parameters: userId !== undefined ? { userId } : {},
          }
        : {
            errorName: 'GetUserProviderInfoPermissionDenied',
            parameters: userId !== undefined ? { userId } : {},
          };
    }
    case 'cbac.getForResources':
      return { errorName: 'GetForResourcesPermissionDenied', parameters: {} };
  }
}

export function adminEnrollmentAuthOperationPath(route: AdminEnrollmentAuthRoute): string {
  switch (route.kind) {
    case 'enrollments.getCurrent':
      return '/api/v2/admin/enrollments/getCurrent';
    case 'enrollments.item':
      return '/api/v2/admin/enrollments/{enrollmentRid}';
    case 'authProviders.list':
      return '/api/v2/admin/enrollments/{enrollmentRid}/authenticationProviders';
    case 'authProviders.item':
      return '/api/v2/admin/enrollments/{enrollmentRid}/authenticationProviders/{authenticationProviderRid}';
    case 'authProviders.preregisterUser':
      return '/api/v2/admin/enrollments/{enrollmentRid}/authenticationProviders/{authenticationProviderRid}/preregisterUser';
    case 'authProviders.preregisterGroup':
      return '/api/v2/admin/enrollments/{enrollmentRid}/authenticationProviders/{authenticationProviderRid}/preregisterGroup';
    case 'enrollments.roleAssignments':
      return '/api/v2/admin/enrollments/{enrollmentRid}/roleAssignments';
    case 'enrollments.roleAssignments.add':
      return '/api/v2/admin/enrollments/{enrollmentRid}/roleAssignments/add';
    case 'enrollments.roleAssignments.remove':
      return '/api/v2/admin/enrollments/{enrollmentRid}/roleAssignments/remove';
    case 'enrollments.hosts':
      return '/api/v2/admin/enrollments/{enrollmentRid}/hosts';
    case 'groups.expirationPolicy':
      return '/api/v2/admin/groups/{groupId}/membershipExpirationPolicy';
    case 'groups.providerInfo':
      return '/api/v2/admin/groups/{groupId}/providerInfo';
    case 'users.providerInfo':
      return '/api/v2/admin/users/{userId}/providerInfo';
    case 'cbac.getForResources':
      return '/api/v2/admin/cbacBanner/getForResources';
  }
}

// ---------------------------------------------------------------------------
// Directory parsing & runtime state construction
// ---------------------------------------------------------------------------

function asRecord(value: unknown, label = 'Invalid enrollment directory'): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label);
  return value as Record<string, unknown>;
}

function asNonempty(value: unknown, label = 'Invalid enrollment directory field'): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(label);
  return value;
}

function asList(value: unknown, label = 'Invalid enrollment directory list'): unknown[] {
  if (!Array.isArray(value)) throw new Error(label);
  return value;
}

function asStringArray(value: unknown, label = 'Invalid enrollment directory string list'): string[] {
  const list = asList(value, label);
  if (list.some(item => typeof item !== 'string')) throw new Error(label);
  return [...(list as string[])];
}

function isValidHostName(value: string): boolean {
  if (!value || value.length > 253 || value.startsWith('.') || value.endsWith('.')) return false;
  const labels = value.split('.');
  return labels.every(label => HOST_LABEL_RE.test(label));
}

function parseCertificateInfo(input: unknown): AdminCertificateInfo {
  const row = asRecord(input, 'Invalid SAML certificate');
  const pemCertificate = asNonempty(row.pemCertificate, 'Invalid pemCertificate');
  const expiryDate = asNonempty(row.expiryDate, 'Invalid expiryDate');
  const usageType = row.usageType;
  if (usageType !== 'ENCRYPTION' && usageType !== 'SIGNING' && usageType !== 'UNSPECIFIED') {
    throw new Error('Invalid certificate usageType');
  }
  const out: AdminCertificateInfo = { pemCertificate, expiryDate, usageType };
  if (row.commonName !== undefined) {
    if (typeof row.commonName !== 'string') throw new Error('Invalid certificate commonName');
    out.commonName = row.commonName;
  }
  return out;
}

function parseAuthenticationProtocol(input: unknown): AdminAuthenticationProtocol {
  const row = asRecord(input, 'Invalid authentication protocol');
  if (row.type === 'oidc') return { type: 'oidc' };
  if (row.type === 'saml') {
    const meta = asRecord(row.serviceProviderMetadata, 'Invalid SAML serviceProviderMetadata');
    return {
      type: 'saml',
      serviceProviderMetadata: {
        entityId: asNonempty(meta.entityId, 'Invalid SAML entityId'),
        metadataUrl: asNonempty(meta.metadataUrl, 'Invalid SAML metadataUrl'),
        acsUrls: asStringArray(meta.acsUrls, 'Invalid SAML acsUrls'),
        logoutUrls: asStringArray(meta.logoutUrls, 'Invalid SAML logoutUrls'),
        certificates: asList(meta.certificates, 'Invalid SAML certificates').map(parseCertificateInfo),
      },
    };
  }
  throw new Error('Unknown authentication protocol type');
}

function parseAuthenticationProvider(input: unknown): AdminAuthenticationProvider {
  const row = asRecord(input, 'Invalid authentication provider');
  const rid = asNonempty(row.rid, 'Invalid authentication provider rid');
  const name = asNonempty(row.name, 'Invalid authentication provider name');
  const realm = asNonempty(row.realm, 'Invalid authentication provider realm');
  if (typeof row.enabled !== 'boolean') throw new Error('Invalid authentication provider enabled flag');
  const supportedHosts = asStringArray(row.supportedHosts, 'Invalid supportedHosts');
  const supportedUsernamePatterns = asStringArray(row.supportedUsernamePatterns, 'Invalid supportedUsernamePatterns');
  const protocol = parseAuthenticationProtocol(row.protocol);
  return {
    rid,
    name,
    realm,
    enabled: row.enabled,
    supportedHosts,
    supportedUsernamePatterns,
    protocol,
  };
}

function parseEnrollmentConfig(input: unknown): InternalEnrollmentEntry {
  const row = asRecord(input, 'Invalid enrollment entry');
  const rid = asNonempty(row.rid, 'Invalid enrollment rid');
  const name = asNonempty(row.name, 'Invalid enrollment name');
  let createdTime: string | undefined;
  if (row.createdTime !== undefined) {
    createdTime = asNonempty(row.createdTime, 'Invalid enrollment createdTime');
  }
  const enrollment: AdminEnrollment = {
    rid,
    name,
    ...(createdTime !== undefined ? { createdTime } : {}),
  };

  const authenticationProviders = new Map<string, AdminAuthenticationProvider>();
  if (row.authenticationProviders !== undefined) {
    for (const item of asList(row.authenticationProviders, 'Invalid authenticationProviders')) {
      const provider = parseAuthenticationProvider(item);
      if (authenticationProviders.has(provider.rid)) {
        throw new Error('Duplicate authenticationProvider rid');
      }
      authenticationProviders.set(provider.rid, provider);
    }
  }

  const roleAssignments = new Map<string, AdminEnrollmentRoleAssignment>();
  if (row.roleAssignments !== undefined) {
    for (const item of asList(row.roleAssignments, 'Invalid enrollment roleAssignments')) {
      const a = asRecord(item, 'Invalid enrollment role assignment');
      const principalType = a.principalType;
      if (principalType !== 'USER' && principalType !== 'GROUP') {
        throw new Error('Invalid enrollment role assignment principalType');
      }
      const principalId = asNonempty(a.principalId, 'Invalid enrollment role assignment principalId');
      const roleId = asNonempty(a.roleId, 'Invalid enrollment role assignment roleId');
      roleAssignments.set(`${principalId}:${roleId}`, { principalType, principalId, roleId });
    }
  }

  let availableRoleIds: Set<string> | undefined;
  if (row.availableRoleIds !== undefined) {
    availableRoleIds = new Set(asStringArray(row.availableRoleIds, 'Invalid enrollment availableRoleIds'));
  }

  const hosts = new Set<string>();
  if (row.hosts !== undefined) {
    for (const host of asStringArray(row.hosts, 'Invalid enrollment hosts')) {
      if (!isValidHostName(host)) throw new Error('Invalid enrollment host');
      hosts.add(host);
    }
  }

  return {
    enrollment,
    authenticationProviders,
    roleAssignments,
    availableRoleIds,
    hosts,
  };
}

function buildEnrollmentRuntime(state: AdminRuntimeState): EnrollmentRuntimeState {
  const data = asRecord(state.rawEnrollmentDirectory, 'Invalid enrollmentDirectory');

  const enrollments = new Map<string, InternalEnrollmentEntry>();
  for (const item of asList(data.enrollments, 'Invalid enrollments list')) {
    const entry = parseEnrollmentConfig(item);
    if (enrollments.has(entry.enrollment.rid)) throw new Error('Duplicate enrollment RID');
    enrollments.set(entry.enrollment.rid, entry);
  }

  const currentEnrollmentRid = data.currentEnrollmentRid === undefined
    ? undefined
    : asNonempty(data.currentEnrollmentRid, 'Invalid currentEnrollmentRid');

  const defaultAvailableRoleIds = data.defaultAvailableRoleIds === undefined
    ? undefined
    : new Set(asStringArray(data.defaultAvailableRoleIds, 'Invalid defaultAvailableRoleIds'));

  const administratorRoleId = data.administratorRoleId === undefined
    ? DEFAULT_ENROLLMENT_ADMIN_ROLE_ID
    : asNonempty(data.administratorRoleId, 'Invalid administratorRoleId');

  const protectedRealms = new Set(
    data.protectedRealms === undefined
      ? DEFAULT_PROTECTED_REALMS
      : asStringArray(data.protectedRealms, 'Invalid protectedRealms'),
  );

  const resourceMarkings = new Map<string, string[]>();
  if (data.resourceMarkings !== undefined) {
    const mapObj = asRecord(data.resourceMarkings, 'Invalid resourceMarkings');
    for (const [rid, marks] of Object.entries(mapObj)) {
      if (!RID_RE.test(rid)) throw new Error('Invalid resourceMarkings RID');
      resourceMarkings.set(rid, asStringArray(marks, 'Invalid resourceMarkings marking list'));
    }
  }

  const runtime: EnrollmentRuntimeState = {
    enrollments,
    currentEnrollmentRid,
    defaultAvailableRoleIds,
    administratorRoleId,
    protectedRealms,
    resourceMarkings,

    onPrincipalDeleted(principalType: AdminPrincipalType, principalId: string): void {
      for (const entry of enrollments.values()) {
        for (const [key, assignment] of entry.roleAssignments) {
          if (assignment.principalType === principalType && assignment.principalId === principalId) {
            entry.roleAssignments.delete(key);
          }
        }
      }
    },
  };

  state.enrollmentRuntime = runtime;
  return runtime;
}

registerEnrollmentRuntimeInitializer(state => {
  if (state.rawEnrollmentDirectory === undefined) return undefined;
  return (state.enrollmentRuntime as EnrollmentRuntimeState | undefined) ?? buildEnrollmentRuntime(state);
});

function ensureEnrollmentRuntime(state: AdminRuntimeState): EnrollmentRuntimeState {
  let runtime = state.enrollmentRuntime as EnrollmentRuntimeState | undefined;
  if (!runtime) {
    try {
      runtime = buildEnrollmentRuntime(state);
    } catch {
      throw new StoreError(503, 'UNAVAILABLE', 'AdminApiUnavailable');
    }
  }
  return runtime;
}

function tryGetEnrollmentRuntime(state: AdminRuntimeState): EnrollmentRuntimeState | undefined {
  if (state.enrollmentRuntime) return state.enrollmentRuntime as EnrollmentRuntimeState;
  if (state.rawEnrollmentDirectory === undefined) return undefined;
  try {
    return buildEnrollmentRuntime(state);
  } catch {
    return undefined;
  }
}

function tryGetOrganizationRuntime(state: AdminRuntimeState) {
  if (state.organizationRuntime) return state.organizationRuntime;
  if (state.rawOrganizationDirectory === undefined) return undefined;
  const init = getOrganizationRuntimeInitializer();
  if (!init) return undefined;
  try {
    return init(state);
  } catch {
    return undefined;
  }
}

function tryGetMarkingRuntime(state: AdminRuntimeState) {
  if (state.markingRuntime) return state.markingRuntime;
  if (state.rawMarkingDirectory === undefined) return undefined;
  const init = getMarkingRuntimeInitializer();
  if (!init) return undefined;
  try {
    return init(state);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Clones, validation & helpers
// ---------------------------------------------------------------------------

function cloneEnrollment(enrollment: AdminEnrollment): AdminEnrollment {
  return {
    rid: enrollment.rid,
    name: enrollment.name,
    ...(enrollment.createdTime !== undefined ? { createdTime: enrollment.createdTime } : {}),
  };
}

function cloneProtocol(protocol: AdminAuthenticationProtocol): AdminAuthenticationProtocol {
  if (protocol.type === 'oidc') return { type: 'oidc' };
  const m = protocol.serviceProviderMetadata;
  return {
    type: 'saml',
    serviceProviderMetadata: {
      entityId: m.entityId,
      metadataUrl: m.metadataUrl,
      acsUrls: [...m.acsUrls],
      logoutUrls: [...m.logoutUrls],
      certificates: m.certificates.map(cert => ({
        pemCertificate: cert.pemCertificate,
        expiryDate: cert.expiryDate,
        usageType: cert.usageType,
        ...(cert.commonName !== undefined ? { commonName: cert.commonName } : {}),
      })),
    },
  };
}

function cloneAuthenticationProvider(provider: AdminAuthenticationProvider): AdminAuthenticationProvider {
  return {
    rid: provider.rid,
    name: provider.name,
    realm: provider.realm,
    enabled: provider.enabled,
    supportedHosts: [...provider.supportedHosts],
    supportedUsernamePatterns: [...provider.supportedUsernamePatterns],
    protocol: cloneProtocol(provider.protocol),
  };
}

function cloneExpirationPolicy(policy: AdminGroupExpirationPolicy): AdminGroupExpirationPolicy {
  const out: AdminGroupExpirationPolicy = {};
  if (policy.maximumValue !== undefined) out.maximumValue = policy.maximumValue;
  if (policy.maximumDuration !== undefined) out.maximumDuration = policy.maximumDuration;
  return out;
}

function argumentError(name: string, parameters: Record<string, unknown> = {}): StoreError {
  return new StoreError(400, 'INVALID_ARGUMENT', name, parameters);
}

function requirePreview(url: URL): void {
  const values = url.searchParams.getAll('preview');
  if (values.length !== 1 || values[0] !== 'true') {
    throw argumentError('PreviewModeRequired');
  }
}

function parseAdminPageSize(raw: string | null): number | undefined {
  if (raw === null) return undefined;
  if (!/^-?\d+$/.test(raw)) throw argumentError('InvalidPageSize', { pageSize: raw });
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_ADMIN_PAGE_SIZE) {
    throw argumentError('InvalidPageSize', { pageSize: raw });
  }
  return n;
}

function decodePathId(encoded: string, errorName: string): string {
  try {
    const decoded = decodeURIComponent(encoded);
    if (!decoded.trim() || /[\x00-\x1f\x7f]/.test(decoded)) {
      throw argumentError(errorName);
    }
    return decoded;
  } catch (err) {
    if (err instanceof StoreError) throw err;
    throw argumentError(errorName);
  }
}

async function readJsonBody(io: AdminRequestIO): Promise<unknown> {
  const media = io.contentType?.split(';')[0].trim().toLowerCase();
  if (media !== undefined && media !== '' && media !== 'application/json') {
    throw argumentError('InvalidJsonBody');
  }
  const bytes = await io.body(MAX_ADMIN_BODY_BYTES);
  if (bytes === null) throw new StoreError(413, 'INVALID_ARGUMENT', 'RequestBodyTooLarge');
  if (bytes.byteLength === 0) throw argumentError('InvalidJsonBody');
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw argumentError('InvalidJsonBody');
  }
}

function enrollmentNotFound(enrollmentRid: string): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'EnrollmentNotFound', { enrollmentRid });
}

function authProviderNotFound(enrollmentRid: string, authenticationProviderRid: string): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'AuthenticationProviderNotFound', {
    enrollmentRid,
    authenticationProviderRid,
  });
}

function groupNotFound(groupId: string): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'GroupNotFound', { groupId });
}

function userNotFound(userId: string): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'UserNotFound', { userId });
}

function parseAttributesInput(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw argumentError('InvalidUserAttributes');
  }
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!k.trim() || !Array.isArray(v) || v.some(item => typeof item !== 'string')) {
      throw argumentError('InvalidUserAttributes');
    }
    out[k] = [...(v as string[])];
  }
  const disallowed = Object.keys(out).filter(key => key.startsWith('multipass:')).sort();
  if (disallowed.length > 0) {
    throw argumentError('AttributesNotEditable', { attributeNames: disallowed });
  }
  return out;
}

function parseRoleAssignmentUpdates(raw: unknown): Array<{ roleId: string; principalId: string }> {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw argumentError('InvalidEnrollmentRoleAssignments');
  }
  if (raw.length > MAX_ROLE_ASSIGNMENTS_BATCH_SIZE) {
    throw argumentError('BatchSizeExceeded', {
      maximumBatchSize: MAX_ROLE_ASSIGNMENTS_BATCH_SIZE,
      providedBatchSize: raw.length,
    });
  }
  const out: Array<{ roleId: string; principalId: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw argumentError('InvalidEnrollmentRoleAssignments');
    }
    const row = item as Record<string, unknown>;
    if (typeof row.roleId !== 'string' || !row.roleId.trim()) {
      throw argumentError('InvalidRoleId');
    }
    if (typeof row.principalId !== 'string' || !row.principalId.trim()) {
      throw argumentError('InvalidPrincipalId');
    }
    out.push({ roleId: row.roleId, principalId: row.principalId });
  }
  return out;
}

function matchesSupportedUsernamePatterns(username: string, patterns: readonly string[]): boolean {
  if (patterns.length === 0) return true;
  for (const pattern of patterns) {
    try {
      if (new RegExp(pattern).test(username)) return true;
    } catch {
      if (username === pattern) return true;
    }
  }
  return false;
}

function allocatePreregisteredUserId(state: AdminRuntimeState): string {
  while (true) {
    const seq = state.nextPreregUserSeq++;
    const id = `50000000-0000-4000-8500-${String(seq).padStart(12, '0')}`;
    if (!state.users.has(id) && !state.groups.has(id)) return id;
  }
}

function allocatePreregisteredGroupId(state: AdminRuntimeState): string {
  while (true) {
    const seq = state.nextPreregGroupSeq++;
    const id = `60000000-0000-4000-8600-${String(seq).padStart(12, '0')}`;
    if (!state.groups.has(id) && !state.users.has(id)) return id;
  }
}

// ---------------------------------------------------------------------------
// Access control helpers
// ---------------------------------------------------------------------------

interface EnrollmentAccessContext {
  state: AdminRuntimeState;
  reader?: InternalReader;
  tokenScopeKey: string;
}

function resolveEnrollmentAccess(
  route: AdminEnrollmentAuthRoute,
  method: string,
  rawOrStore: unknown,
  principal?: AdminPrincipal,
): EnrollmentAccessContext {
  const state = resolveAdminRuntimeState(rawOrStore);
  if (!principal) {
    return { state, reader: undefined, tokenScopeKey: 'local' };
  }
  const key = getAdminPrincipalKey(principal);
  const reader = state.readers.get(key);
  if (!reader) {
    const failure = adminEnrollmentAuthPermissionError(route, method);
    throw new StoreError(403, 'PERMISSION_DENIED', failure.errorName, failure.parameters);
  }
  return { state, reader, tokenScopeKey: key };
}

function canSeeUser(ctx: EnrollmentAccessContext, userId: string): boolean {
  if (!ctx.state.users.has(userId)) return false;
  return !ctx.reader || ctx.reader.users.has(userId);
}

function canSeeGroup(ctx: EnrollmentAccessContext, groupId: string): boolean {
  if (!ctx.state.groups.has(groupId)) return false;
  return !ctx.reader || ctx.reader.allGroups || ctx.reader.groups.has(groupId);
}

function canWriteGroup(ctx: EnrollmentAccessContext, groupId: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageGroups || ctx.reader.writableGroups.has(groupId);
}

function canWriteUserProviderInfo(ctx: EnrollmentAccessContext, userId: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageUsers || ctx.reader.writableUsers.has(userId) || ctx.reader.writableUserProviderInfos.has(userId);
}

function canWriteGroupProviderInfo(ctx: EnrollmentAccessContext, groupId: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageGroups || ctx.reader.writableGroups.has(groupId) || ctx.reader.writableGroupProviderInfos.has(groupId);
}

function canSeeEnrollment(ctx: EnrollmentAccessContext, enrollmentRid: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.allEnrollments || ctx.reader.enrollments.has(enrollmentRid);
}

function canWriteEnrollment(ctx: EnrollmentAccessContext, enrollmentRid: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageEnrollments || ctx.reader.writableEnrollments.has(enrollmentRid);
}

function canSeeAuthProvider(ctx: EnrollmentAccessContext, enrollmentRid: string, providerRid: string): boolean {
  if (!canSeeEnrollment(ctx, enrollmentRid)) return false;
  if (!ctx.reader) return true;
  return ctx.reader.allAuthProviders || ctx.reader.authProviders.has(providerRid);
}

function canWriteAuthProvider(ctx: EnrollmentAccessContext, enrollmentRid: string, providerRid: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageEnrollments
    || ctx.reader.writableEnrollments.has(enrollmentRid)
    || ctx.reader.writableAuthProviders.has(providerRid);
}

function canSeePrincipal(
  ctx: EnrollmentAccessContext,
  principalId: string,
): { principalType: AdminPrincipalType; principalId: string } {
  const userEntry = ctx.state.users.get(principalId);
  if (userEntry && canSeeUser(ctx, principalId)) {
    if (userEntry.user.status === 'DELETED') {
      throw argumentError('UserDeleted', { principalId });
    }
    return { principalType: 'USER', principalId };
  }
  const groupEntry = ctx.state.groups.get(principalId);
  if (groupEntry && canSeeGroup(ctx, principalId)) {
    return { principalType: 'GROUP', principalId };
  }
  throw new StoreError(404, 'NOT_FOUND', 'PrincipalNotFound', { principalId });
}

function isPrincipalActive(state: AdminRuntimeState, principalType: AdminPrincipalType, principalId: string): boolean {
  if (principalType === 'USER') {
    const user = state.users.get(principalId);
    return Boolean(user && user.user.status === 'ACTIVE');
  }
  return state.groups.has(principalId);
}

function isKnownEnrollmentRole(
  state: AdminRuntimeState,
  runtime: EnrollmentRuntimeState,
  entry: InternalEnrollmentEntry,
  roleId: string,
): boolean {
  if (entry.availableRoleIds !== undefined) return entry.availableRoleIds.has(roleId);
  if (runtime.defaultAvailableRoleIds !== undefined) return runtime.defaultAvailableRoleIds.has(roleId);
  const orgRuntime = tryGetOrganizationRuntime(state);
  if (orgRuntime?.hasRole) return orgRuntime.hasRole(roleId);
  return true;
}

function assertUniqueProviderIdInRealm(
  state: AdminRuntimeState,
  realm: string,
  providerId: string,
  excludeKind: 'USER' | 'GROUP',
  excludeId: string,
): void {
  for (const [uid, uEntry] of state.users) {
    if (excludeKind === 'USER' && uid === excludeId) continue;
    if (uEntry.user.realm === realm && uEntry.providerId === providerId) {
      throw new StoreError(409, 'CONFLICT', 'ProviderIdAlreadyExists', { providerId, realm });
    }
  }
  for (const [gid, gEntry] of state.groups) {
    if (excludeKind === 'GROUP' && gid === excludeId) continue;
    if (gEntry.group.realm === realm && gEntry.providerId === providerId) {
      throw new StoreError(409, 'CONFLICT', 'ProviderIdAlreadyExists', { providerId, realm });
    }
  }
}

// ---------------------------------------------------------------------------
// Main request handler (17 Admin 4/4 operations)
// ---------------------------------------------------------------------------

export async function handleAdminEnrollmentAuthRequest(
  route: AdminEnrollmentAuthRoute,
  method: string,
  url: URL,
  io: AdminRequestIO,
  rawOrStore: unknown,
  principal?: AdminPrincipal,
): Promise<AdminEnrollmentAuthResult> {
  const ctx = resolveEnrollmentAccess(route, method, rawOrStore, principal);
  const { state, reader, tokenScopeKey } = ctx;
  const versionStamp = `${state.revision}:${state.mutationVersion}`;

  switch (route.kind) {
    // -------------------- Enrollment (2 ops) --------------------
    case 'enrollments.getCurrent': {
      requirePreview(url);
      const runtime = ensureEnrollmentRuntime(state);
      if (reader?.getCurrentEnrollmentDenied) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'GetCurrentEnrollmentPermissionDenied', {});
      }
      const currentUserId = reader ? reader.currentUserId : state.defaultCurrentUserId;
      const currentUser = currentUserId ? state.users.get(currentUserId) : undefined;
      if (!currentUser || currentUser.user.status !== 'ACTIVE') {
        throw new StoreError(403, 'PERMISSION_DENIED', 'GetCurrentEnrollmentPermissionDenied', {});
      }
      const orgRuntime = tryGetOrganizationRuntime(state);
      const primaryOrgRid = currentUser.user.organization;
      const enrollmentRid = (primaryOrgRid && orgRuntime?.getOrganizationEnrollmentRid?.(primaryOrgRid))
        ?? runtime.currentEnrollmentRid;
      if (!enrollmentRid) {
        throw new StoreError(404, 'NOT_FOUND', 'EnrollmentNotFound', { enrollmentRid: '' });
      }
      const entry = runtime.enrollments.get(enrollmentRid);
      if (!entry || !canSeeEnrollment(ctx, enrollmentRid)) {
        throw enrollmentNotFound(enrollmentRid);
      }
      return { kind: 'json', body: cloneEnrollment(entry.enrollment) };
    }

    case 'enrollments.item': {
      requirePreview(url);
      const runtime = ensureEnrollmentRuntime(state);
      const rid = decodePathId(route.encodedRid, 'InvalidEnrollmentRid');
      const entry = runtime.enrollments.get(rid);
      if (!entry || !canSeeEnrollment(ctx, rid)) {
        throw enrollmentNotFound(rid);
      }
      return { kind: 'json', body: cloneEnrollment(entry.enrollment) };
    }

    // -------------------- AuthenticationProvider (4 ops) --------------------
    case 'authProviders.list': {
      requirePreview(url);
      const runtime = ensureEnrollmentRuntime(state);
      const enrollmentRid = decodePathId(route.encodedEnrollmentRid, 'InvalidEnrollmentRid');
      const entry = runtime.enrollments.get(enrollmentRid);
      if (!entry || !canSeeEnrollment(ctx, enrollmentRid)) {
        throw enrollmentNotFound(enrollmentRid);
      }
      const data = [...entry.authenticationProviders.values()]
        .filter(provider => canSeeAuthProvider(ctx, enrollmentRid, provider.rid))
        .sort((a, b) => a.rid.localeCompare(b.rid))
        .map(cloneAuthenticationProvider);
      return { kind: 'json', body: { data } };
    }

    case 'authProviders.item': {
      requirePreview(url);
      const runtime = ensureEnrollmentRuntime(state);
      const enrollmentRid = decodePathId(route.encodedEnrollmentRid, 'InvalidEnrollmentRid');
      const providerRid = decodePathId(route.encodedProviderRid, 'InvalidAuthenticationProviderRid');
      const entry = runtime.enrollments.get(enrollmentRid);
      if (!entry || !canSeeEnrollment(ctx, enrollmentRid)) {
        throw enrollmentNotFound(enrollmentRid);
      }
      const provider = entry.authenticationProviders.get(providerRid);
      if (!provider || !canSeeAuthProvider(ctx, enrollmentRid, providerRid)) {
        throw authProviderNotFound(enrollmentRid, providerRid);
      }
      return { kind: 'json', body: cloneAuthenticationProvider(provider) };
    }

    case 'authProviders.preregisterUser': {
      requirePreview(url);
      const runtime = ensureEnrollmentRuntime(state);
      const enrollmentRid = decodePathId(route.encodedEnrollmentRid, 'InvalidEnrollmentRid');
      const providerRid = decodePathId(route.encodedProviderRid, 'InvalidAuthenticationProviderRid');
      if (!canWriteAuthProvider(ctx, enrollmentRid, providerRid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'PreregisterUserPermissionDenied', {
          enrollmentRid,
          authenticationProviderRid: providerRid,
        });
      }
      const entry = runtime.enrollments.get(enrollmentRid);
      if (!entry || !canSeeEnrollment(ctx, enrollmentRid)) {
        throw enrollmentNotFound(enrollmentRid);
      }
      const provider = entry.authenticationProviders.get(providerRid);
      if (!provider || !canSeeAuthProvider(ctx, enrollmentRid, providerRid)) {
        throw authProviderNotFound(enrollmentRid, providerRid);
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const row = body as Record<string, unknown>;
      if (typeof row.username !== 'string' || !row.username.trim() || /[\x00-\x1f\x7f]/.test(row.username)) {
        throw argumentError('InvalidUsername');
      }
      if (!matchesSupportedUsernamePatterns(row.username, provider.supportedUsernamePatterns)) {
        throw argumentError('InvalidUsername', { username: row.username });
      }
      if (typeof row.organization !== 'string' || !RID_RE.test(row.organization)) {
        throw argumentError('InvalidOrganizationRid');
      }
      const orgRuntime = tryGetOrganizationRuntime(state);
      if (orgRuntime?.hasOrganization && !orgRuntime.hasOrganization(row.organization)) {
        throw new StoreError(404, 'NOT_FOUND', 'OrganizationNotFound', { organizationRid: row.organization });
      }
      const givenName = row.givenName === undefined ? undefined : row.givenName;
      const familyName = row.familyName === undefined ? undefined : row.familyName;
      const email = row.email === undefined ? undefined : row.email;
      if (
        (givenName !== undefined && typeof givenName !== 'string')
        || (familyName !== undefined && typeof familyName !== 'string')
        || (email !== undefined && typeof email !== 'string')
      ) {
        throw argumentError('InvalidJsonBody');
      }
      const attributes = row.attributes === undefined ? {} : parseAttributesInput(row.attributes);

      const lowered = row.username.toLowerCase();
      for (const existing of state.users.values()) {
        if (existing.user.realm === provider.realm && existing.user.username.toLowerCase() === lowered) {
          throw new StoreError(409, 'CONFLICT', 'UsernameAlreadyExists', {
            username: row.username,
            realm: provider.realm,
          });
        }
      }

      const id = allocatePreregisteredUserId(state);
      const user: AdminUser = {
        id,
        username: row.username,
        realm: provider.realm,
        organization: row.organization,
        status: 'ACTIVE',
        attributes,
        ...(givenName !== undefined ? { givenName } : {}),
        ...(familyName !== undefined ? { familyName } : {}),
        ...(email !== undefined ? { email } : {}),
      };
      const orgMarkingId = orgRuntime?.getOrganizationMarkingId?.(row.organization);
      const markings = orgMarkingId ? [orgMarkingId] : [];
      state.users.set(id, { user, markings, revokedCount: 0 });
      if (reader) {
        reader.users.add(id);
        reader.markingUsers.add(id);
        reader.writableUsers.add(id);
        reader.writableUserProviderInfos.add(id);
      }
      state.mutationVersion++;
      return { kind: 'json', body: id };
    }

    case 'authProviders.preregisterGroup': {
      requirePreview(url);
      const runtime = ensureEnrollmentRuntime(state);
      const enrollmentRid = decodePathId(route.encodedEnrollmentRid, 'InvalidEnrollmentRid');
      const providerRid = decodePathId(route.encodedProviderRid, 'InvalidAuthenticationProviderRid');
      if (!canWriteAuthProvider(ctx, enrollmentRid, providerRid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'PreregisterGroupPermissionDenied', {
          enrollmentRid,
          authenticationProviderRid: providerRid,
        });
      }
      const entry = runtime.enrollments.get(enrollmentRid);
      if (!entry || !canSeeEnrollment(ctx, enrollmentRid)) {
        throw enrollmentNotFound(enrollmentRid);
      }
      const provider = entry.authenticationProviders.get(providerRid);
      if (!provider || !canSeeAuthProvider(ctx, enrollmentRid, providerRid)) {
        throw authProviderNotFound(enrollmentRid, providerRid);
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const row = body as Record<string, unknown>;
      if (typeof row.name !== 'string' || !row.name.trim() || /[\x00-\x1f\x7f]/.test(row.name)) {
        throw argumentError('InvalidGroupName');
      }
      if (!Array.isArray(row.organizations) || row.organizations.length === 0) {
        throw argumentError('InvalidGroupOrganizations');
      }
      const organizations: string[] = [];
      const seenOrgs = new Set<string>();
      const orgRuntime = tryGetOrganizationRuntime(state);
      for (const org of row.organizations) {
        if (typeof org !== 'string' || !RID_RE.test(org)) {
          throw argumentError('InvalidGroupOrganizations');
        }
        if (orgRuntime?.hasOrganization && !orgRuntime.hasOrganization(org)) {
          throw new StoreError(404, 'NOT_FOUND', 'OrganizationNotFound', { organizationRid: org });
        }
        if (!seenOrgs.has(org)) {
          seenOrgs.add(org);
          organizations.push(org);
        }
      }

      const lowered = row.name.toLowerCase();
      for (const existing of state.groups.values()) {
        if (existing.group.name.toLowerCase() === lowered) {
          throw argumentError('GroupNameAlreadyExists', { groupName: row.name });
        }
      }

      const id = allocatePreregisteredGroupId(state);
      const group: AdminGroup = {
        id,
        name: row.name,
        realm: provider.realm,
        organizations,
        attributes: {},
      };
      state.groups.set(id, { group, members: new Map() });
      if (reader) {
        reader.groups.add(id);
        reader.writableGroups.add(id);
        reader.writableGroupProviderInfos.add(id);
      }
      state.mutationVersion++;
      return { kind: 'json', body: id };
    }

    // -------------------- EnrollmentRoleAssignment (3 ops) --------------------
    case 'enrollments.roleAssignments': {
      requirePreview(url);
      const runtime = ensureEnrollmentRuntime(state);
      const rid = decodePathId(route.encodedRid, 'InvalidEnrollmentRid');
      const entry = runtime.enrollments.get(rid);
      if (!entry || !canSeeEnrollment(ctx, rid)) {
        throw enrollmentNotFound(rid);
      }
      if (reader?.roleAssignmentsDeniedEnrollments.has(rid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'ListEnrollmentRoleAssignmentsPermissionDenied', {
          enrollmentRid: rid,
        });
      }
      const data = [...entry.roleAssignments.values()]
        .filter(item => isPrincipalActive(state, item.principalType, item.principalId))
        .map(item => ({
          principalType: item.principalType,
          principalId: item.principalId,
          roleId: item.roleId,
        }))
        .sort((a, b) =>
          a.principalType.localeCompare(b.principalType)
          || a.principalId.localeCompare(b.principalId)
          || a.roleId.localeCompare(b.roleId),
        );
      return { kind: 'json', body: { data } };
    }

    case 'enrollments.roleAssignments.add': {
      requirePreview(url);
      const runtime = ensureEnrollmentRuntime(state);
      const rid = decodePathId(route.encodedRid, 'InvalidEnrollmentRid');
      if (!canWriteEnrollment(ctx, rid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'AddEnrollmentRoleAssignmentsPermissionDenied', {
          enrollmentRid: rid,
        });
      }
      const entry = runtime.enrollments.get(rid);
      if (!entry || !canSeeEnrollment(ctx, rid)) {
        throw enrollmentNotFound(rid);
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const updates = parseRoleAssignmentUpdates((body as Record<string, unknown>).roleAssignments);
      // Validate roles and principals atomically before mutating.
      const resolved: AdminEnrollmentRoleAssignment[] = [];
      for (const u of updates) {
        if (!isKnownEnrollmentRole(state, runtime, entry, u.roleId)) {
          throw new StoreError(404, 'NOT_FOUND', 'EnrollmentRoleNotFound', {});
        }
        const member = canSeePrincipal(ctx, u.principalId);
        resolved.push({
          principalType: member.principalType,
          principalId: member.principalId,
          roleId: u.roleId,
        });
      }
      for (const assignment of resolved) {
        entry.roleAssignments.set(`${assignment.principalId}:${assignment.roleId}`, assignment);
      }
      state.mutationVersion++;
      return { kind: 'empty' };
    }

    case 'enrollments.roleAssignments.remove': {
      requirePreview(url);
      const runtime = ensureEnrollmentRuntime(state);
      const rid = decodePathId(route.encodedRid, 'InvalidEnrollmentRid');
      if (!canWriteEnrollment(ctx, rid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'RemoveEnrollmentRoleAssignmentsPermissionDenied', {
          enrollmentRid: rid,
        });
      }
      const entry = runtime.enrollments.get(rid);
      if (!entry || !canSeeEnrollment(ctx, rid)) {
        throw enrollmentNotFound(rid);
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const updates = parseRoleAssignmentUpdates((body as Record<string, unknown>).roleAssignments);
      for (const u of updates) {
        if (!isKnownEnrollmentRole(state, runtime, entry, u.roleId)) {
          throw new StoreError(404, 'NOT_FOUND', 'EnrollmentRoleNotFound', {});
        }
      }
      const currentAdmins = [...entry.roleAssignments.values()]
        .filter(item =>
          item.roleId === runtime.administratorRoleId
          && isPrincipalActive(state, item.principalType, item.principalId),
        )
        .map(item => item.principalId)
        .sort();
      if (currentAdmins.length > 0) {
        const removingAdmins = new Set(
          updates.filter(u => u.roleId === runtime.administratorRoleId).map(u => u.principalId),
        );
        const remaining = currentAdmins.filter(pid => !removingAdmins.has(pid));
        if (remaining.length === 0) {
          throw new StoreError(409, 'CONFLICT', 'EnrollmentAdministratorRequired', {
            enrollmentRid: rid,
            currentAdministrators: currentAdmins,
          });
        }
      }
      for (const u of updates) {
        entry.roleAssignments.delete(`${u.principalId}:${u.roleId}`);
      }
      state.mutationVersion++;
      return { kind: 'empty' };
    }

    // -------------------- Host (1 op) --------------------
    case 'enrollments.hosts': {
      requirePreview(url);
      const runtime = ensureEnrollmentRuntime(state);
      const rid = decodePathId(route.encodedRid, 'InvalidEnrollmentRid');
      const entry = runtime.enrollments.get(rid);
      if (!entry || !canSeeEnrollment(ctx, rid)) {
        throw enrollmentNotFound(rid);
      }
      if (reader?.hostsDeniedEnrollments.has(rid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'ListHostsPermissionDenied', {
          enrollmentRid: rid,
        });
      }
      const pageSize = parseAdminPageSize(url.searchParams.get('pageSize'));
      const hostNames = new Set<string>(entry.hosts);
      const orgRuntime = tryGetOrganizationRuntime(state);
      for (const orgHost of orgRuntime?.listOrganizationHostsForEnrollment?.(rid) ?? []) {
        hostNames.add(orgHost);
      }
      const hosts: AdminHost[] = [...hostNames]
        .sort((a, b) => a.localeCompare(b))
        .map(hostName => ({ hostName }));
      return {
        kind: 'json',
        body: page(
          hosts,
          pageSize,
          url.searchParams.get('pageToken'),
          ['admin-enrollment-hosts', versionStamp, tokenScopeKey, rid, pageSize ?? null],
        ),
      };
    }

    // -------------------- GroupMembershipExpirationPolicy (2 ops) --------------------
    case 'groups.expirationPolicy': {
      requirePreview(url);
      const id = decodePathId(route.encodedId, 'InvalidGroupId');
      if (method === 'PUT') {
        if (!canWriteGroup(ctx, id)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'ReplaceGroupMembershipExpirationPolicyPermissionDenied', {
            groupId: id,
          });
        }
        if (!canSeeGroup(ctx, id)) throw groupNotFound(id);
        const body = await readJsonBody(io);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw argumentError('InvalidJsonBody');
        }
        const row = body as Record<string, unknown>;
        const nextPolicy: AdminGroupExpirationPolicy = {};
        if (row.maximumValue !== undefined) {
          if (typeof row.maximumValue !== 'string' || !Number.isFinite(Date.parse(row.maximumValue))) {
            throw argumentError('InvalidGroupMembershipExpirationPolicy');
          }
          nextPolicy.maximumValue = row.maximumValue;
        }
        if (row.maximumDuration !== undefined) {
          if (
            typeof row.maximumDuration !== 'number'
            || !Number.isInteger(row.maximumDuration)
            || row.maximumDuration < 0
          ) {
            throw argumentError('InvalidGroupMembershipExpirationPolicy');
          }
          nextPolicy.maximumDuration = row.maximumDuration;
        }
        const groupEntry = state.groups.get(id)!;
        groupEntry.expirationPolicy = nextPolicy;
        state.mutationVersion++;
        return { kind: 'json', body: cloneExpirationPolicy(nextPolicy) };
      }

      // GET /api/v2/admin/groups/{groupId}/membershipExpirationPolicy
      if (!canSeeGroup(ctx, id)) throw groupNotFound(id);
      const groupEntry = state.groups.get(id)!;
      if (groupEntry.expirationPolicy === undefined) {
        throw new StoreError(404, 'NOT_FOUND', 'GroupMembershipExpirationPolicyNotFound', { groupId: id });
      }
      return { kind: 'json', body: cloneExpirationPolicy(groupEntry.expirationPolicy) };
    }

    // -------------------- GroupProviderInfo (2 ops, @public — no preview) --------------------
    case 'groups.providerInfo': {
      const id = decodePathId(route.encodedId, 'InvalidGroupId');
      const runtime = tryGetEnrollmentRuntime(state);
      const protectedRealms = runtime?.protectedRealms ?? new Set(DEFAULT_PROTECTED_REALMS);
      if (method === 'PUT') {
        if (!canWriteGroupProviderInfo(ctx, id)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'ReplaceGroupProviderInfoPermissionDenied', {
            groupId: id,
          });
        }
        if (!canSeeGroup(ctx, id)) throw groupNotFound(id);
        const groupEntry = state.groups.get(id)!;
        if (protectedRealms.has(groupEntry.group.realm)) {
          throw argumentError('CannotReplaceProviderInfoForPrincipalInProtectedRealm', {
            principalId: id,
            realm: groupEntry.group.realm,
          });
        }
        const body = await readJsonBody(io);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw argumentError('InvalidJsonBody');
        }
        const row = body as Record<string, unknown>;
        if (typeof row.providerId !== 'string' || !row.providerId.trim() || /[\x00-\x1f\x7f]/.test(row.providerId)) {
          throw argumentError('InvalidProviderId');
        }
        assertUniqueProviderIdInRealm(state, groupEntry.group.realm, row.providerId, 'GROUP', id);
        groupEntry.providerId = row.providerId;
        state.mutationVersion++;
        return { kind: 'json', body: { providerId: row.providerId } satisfies AdminProviderInfo };
      }

      // GET /api/v2/admin/groups/{groupId}/providerInfo
      if (reader?.providerInfoDeniedGroups.has(id)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'GetGroupProviderInfoPermissionDenied', { groupId: id });
      }
      if (!canSeeGroup(ctx, id)) throw groupNotFound(id);
      const groupEntry = state.groups.get(id)!;
      if (groupEntry.providerId === undefined) {
        throw new StoreError(404, 'NOT_FOUND', 'GroupProviderInfoNotFound', { groupId: id });
      }
      return { kind: 'json', body: { providerId: groupEntry.providerId } satisfies AdminProviderInfo };
    }

    // -------------------- UserProviderInfo (2 ops, @public — no preview) --------------------
    case 'users.providerInfo': {
      const id = decodePathId(route.encodedId, 'InvalidUserId');
      const runtime = tryGetEnrollmentRuntime(state);
      const protectedRealms = runtime?.protectedRealms ?? new Set(DEFAULT_PROTECTED_REALMS);
      if (method === 'PUT') {
        if (!canWriteUserProviderInfo(ctx, id)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'ReplaceUserProviderInfoPermissionDenied', {
            userId: id,
          });
        }
        if (!canSeeUser(ctx, id)) throw userNotFound(id);
        const userEntry = state.users.get(id)!;
        if (userEntry.user.status === 'DELETED') {
          throw argumentError('UserDeleted', { principalId: id });
        }
        if (protectedRealms.has(userEntry.user.realm)) {
          throw argumentError('CannotReplaceProviderInfoForPrincipalInProtectedRealm', {
            principalId: id,
            realm: userEntry.user.realm,
          });
        }
        const body = await readJsonBody(io);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw argumentError('InvalidJsonBody');
        }
        const row = body as Record<string, unknown>;
        if (typeof row.providerId !== 'string' || !row.providerId.trim() || /[\x00-\x1f\x7f]/.test(row.providerId)) {
          throw argumentError('InvalidProviderId');
        }
        assertUniqueProviderIdInRealm(state, userEntry.user.realm, row.providerId, 'USER', id);
        userEntry.providerId = row.providerId;
        state.mutationVersion++;
        return { kind: 'json', body: { providerId: row.providerId } satisfies AdminProviderInfo };
      }

      // GET /api/v2/admin/users/{userId}/providerInfo
      if (reader?.providerInfoDeniedUsers.has(id)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'GetUserProviderInfoPermissionDenied', { userId: id });
      }
      if (!canSeeUser(ctx, id)) throw userNotFound(id);
      const userEntry = state.users.get(id)!;
      if (userEntry.user.status === 'DELETED') {
        throw argumentError('UserDeleted', { principalId: id });
      }
      if (userEntry.providerId === undefined) {
        throw new StoreError(404, 'NOT_FOUND', 'UserProviderInfoNotFound', { userId: id });
      }
      return { kind: 'json', body: { providerId: userEntry.providerId } satisfies AdminProviderInfo };
    }

    // -------------------- CbacBanner.getForResources (1 op) --------------------
    case 'cbac.getForResources': {
      requirePreview(url);
      if (reader && !reader.cbac) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'GetForResourcesPermissionDenied', {});
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const row = body as Record<string, unknown>;
      if (!Array.isArray(row.resourceRids)) {
        throw argumentError('InvalidResourceRids');
      }
      const resourceRids: string[] = [];
      for (const item of row.resourceRids) {
        if (typeof item !== 'string' || !RID_RE.test(item)) {
          throw argumentError('InvalidResourceRids');
        }
        resourceRids.push(item);
      }
      const displayType = row.displayType === undefined ? 'PORTION_MARKING' : row.displayType;
      if (displayType !== 'PORTION_MARKING' && displayType !== 'BANNER_LINE') {
        throw argumentError('UnknownClassificationBannerDisplayType', { displayType });
      }

      const markingRuntime = tryGetMarkingRuntime(state);
      if (!markingRuntime?.hasCbacPolicy?.() || !markingRuntime.renderCbacBannerForMarkings) {
        throw argumentError('CbacUnavailable');
      }

      const runtime = tryGetEnrollmentRuntime(state);
      const combinedMarkings: string[] = [];
      for (const resourceRid of resourceRids) {
        if (reader?.cbacDeniedResources.has(resourceRid)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'GetForResourcesPermissionDenied', {});
        }
        const marks = runtime?.resourceMarkings.get(resourceRid);
        if (!marks) {
          throw new StoreError(404, 'NOT_FOUND', 'CbacBannerNotFound', {});
        }
        combinedMarkings.push(...marks);
      }

      const banner: AdminCbacBanner = markingRuntime.renderCbacBannerForMarkings(
        combinedMarkings,
        displayType,
        reader,
        'GetForResourcesPermissionDenied',
        {},
      );
      return { kind: 'json', body: banner };
    }
  }
}
