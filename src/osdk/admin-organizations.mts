// Foundry Admin v2 Organizations, OrganizationGuestMembers,
// OrganizationRoleAssignments & Roles contract (@osdk/foundry.admin) shared by
// Node and workerd.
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
  registerOrganizationRuntimeInitializer,
  resolveAdminRuntimeState,
  type AdminOrganizationRuntimeHook,
  type AdminPrincipal,
  type AdminPrincipalType,
  type AdminRequestIO,
  type AdminRuntimeState,
  type InternalReader,
} from './admin-users-groups.mts';

export type AdminRoleContext = 'ORGANIZATION';

export interface AdminOrganization {
  rid: string;
  name: string;
  description?: string;
  markingId: string;
  host?: string;
}

export interface AdminOrganizationGuestMember {
  principalType: AdminPrincipalType;
  principalId: string;
}

export interface AdminOrganizationRoleAssignment {
  principalType: AdminPrincipalType;
  principalId: string;
  roleId: string;
}

export interface AdminAvailableOrganizationRole {
  id: string;
  roleSetId: string;
  name: string;
  description: string;
  isDefault: boolean;
  type: AdminRoleContext;
  operations: string[];
}

export interface AdminRole {
  id: string;
  displayName: string;
  description: string;
  operations: string[];
  canAssigns: string[];
}

export interface AdminRoleConfigEntry {
  id: string;
  displayName: string;
  description: string;
  operations: string[];
  canAssigns: string[];
  roleSetId?: string;
  name?: string;
  isDefault?: boolean;
  type?: AdminRoleContext;
}

export interface AdminOrganizationConfigEntry {
  rid: string;
  name: string;
  description?: string;
  markingId: string;
  host?: string;
  enrollmentRid?: string;
  availableRoleIds?: string[];
  guestMembers?: AdminOrganizationGuestMember[];
  roleAssignments?: AdminOrganizationRoleAssignment[];
}

export interface AdminOrganizationDirectoryConfig {
  organizations: AdminOrganizationConfigEntry[];
  roles: AdminRoleConfigEntry[];
  enrollments?: string[];
  defaultAvailableRoleIds?: string[];
  administratorRoleId?: string;
}

export type AdminOrganizationRoute =
  | { kind: 'organizations.create' }
  | { kind: 'organizations.item'; encodedRid: string }
  | { kind: 'organizations.listAvailableRoles'; encodedRid: string }
  | { kind: 'organizations.guestMembers'; encodedRid: string }
  | { kind: 'organizations.guestMembers.add'; encodedRid: string }
  | { kind: 'organizations.guestMembers.remove'; encodedRid: string }
  | { kind: 'organizations.roleAssignments'; encodedRid: string }
  | { kind: 'organizations.roleAssignments.add'; encodedRid: string }
  | { kind: 'organizations.roleAssignments.remove'; encodedRid: string }
  | { kind: 'roles.getBatch' }
  | { kind: 'roles.item'; encodedId: string };

export type AdminOrganizationsResult =
  | { kind: 'json'; body: unknown }
  | { kind: 'empty' };

interface InternalRoleEntry {
  role: AdminRole;
  available: AdminAvailableOrganizationRole;
}

interface InternalOrganizationEntry {
  organization: AdminOrganization;
  enrollmentRid?: string;
  availableRoleIds: string[];
  guestMembers: Map<string, AdminOrganizationGuestMember>;
  roleAssignments: Map<string, AdminOrganizationRoleAssignment>;
}

interface OrganizationRuntimeState extends AdminOrganizationRuntimeHook {
  organizations: Map<string, InternalOrganizationEntry>;
  roles: Map<string, InternalRoleEntry>;
  enrollments?: Set<string>;
  defaultAvailableRoleIds: string[];
  administratorRoleId: string;
  nextOrgSeq: number;
}

const ORGANIZATIONS_PATH = '/api/v2/admin/organizations';
const ROLES_PATH = '/api/v2/admin/roles';

const MAX_ROLES_BATCH_SIZE = 500;
const MAX_ROLE_ASSIGNMENTS_BATCH_SIZE = 100;
const MAX_ADMIN_PAGE_SIZE = 500;
const MAX_ADMIN_BODY_BYTES = 1024 * 1024;
const RID_RE = /^ri\.[\w.-]+$/;
const HOST_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const DEFAULT_ORG_ADMIN_ROLE_ID = 'organization:administrator';
const DEFAULT_ROLE_SET_ID = 'organization-roles';

const RESERVED_ROLE_SEGMENTS = new Set(['getBatch']);

// ---------------------------------------------------------------------------
// Route matching, HTTP methods, OAuth scopes, permission errors & templates
// ---------------------------------------------------------------------------

export function adminOrganizationRoute(path: string): AdminOrganizationRoute | undefined {
  if (path === ORGANIZATIONS_PATH) return { kind: 'organizations.create' };

  const orgMatch = /^\/api\/v2\/admin\/organizations\/([^/]+)(?:\/(listAvailableRoles|guestMembers|roleAssignments)(?:\/(add|remove))?)?$/.exec(path);
  if (orgMatch) {
    const [, encodedRid, sub, action] = orgMatch;
    if (!sub) return { kind: 'organizations.item', encodedRid };
    if (sub === 'listAvailableRoles' && !action) {
      return { kind: 'organizations.listAvailableRoles', encodedRid };
    }
    if (sub === 'guestMembers') {
      if (!action) return { kind: 'organizations.guestMembers', encodedRid };
      if (action === 'add') return { kind: 'organizations.guestMembers.add', encodedRid };
      if (action === 'remove') return { kind: 'organizations.guestMembers.remove', encodedRid };
    }
    if (sub === 'roleAssignments') {
      if (!action) return { kind: 'organizations.roleAssignments', encodedRid };
      if (action === 'add') return { kind: 'organizations.roleAssignments.add', encodedRid };
      if (action === 'remove') return { kind: 'organizations.roleAssignments.remove', encodedRid };
    }
  }

  if (path === ROLES_PATH + '/getBatch') return { kind: 'roles.getBatch' };
  const roleMatch = /^\/api\/v2\/admin\/roles\/([^/]+)$/.exec(path);
  if (roleMatch && !RESERVED_ROLE_SEGMENTS.has(roleMatch[1])) {
    return { kind: 'roles.item', encodedId: roleMatch[1] };
  }

  return undefined;
}

export function adminOrganizationsAllowedMethods(route: AdminOrganizationRoute): readonly string[] {
  switch (route.kind) {
    case 'organizations.create':
    case 'organizations.guestMembers.add':
    case 'organizations.guestMembers.remove':
    case 'organizations.roleAssignments.add':
    case 'organizations.roleAssignments.remove':
    case 'roles.getBatch':
      return ['POST'];
    case 'organizations.item':
      return ['GET', 'PUT'];
    case 'organizations.listAvailableRoles':
    case 'organizations.guestMembers':
    case 'organizations.roleAssignments':
    case 'roles.item':
      return ['GET'];
  }
}

export function adminOrganizationsRequiredScopes(route: AdminOrganizationRoute, method: string): readonly string[] {
  switch (route.kind) {
    case 'organizations.create':
    case 'organizations.guestMembers.add':
    case 'organizations.guestMembers.remove':
    case 'organizations.roleAssignments.add':
    case 'organizations.roleAssignments.remove':
      return [ADMIN_WRITE_SCOPE];
    case 'organizations.item':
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

export function adminOrganizationsPermissionError(
  route: AdminOrganizationRoute,
  method: string,
): { errorName: string; parameters: Record<string, unknown> } {
  const rid = 'encodedRid' in route ? safeDecodeId(route.encodedRid) : undefined;
  switch (route.kind) {
    case 'organizations.create':
      return { errorName: 'CreateOrganizationPermissionDenied', parameters: {} };
    case 'organizations.item':
      return method === 'PUT'
        ? { errorName: 'ReplaceOrganizationPermissionDenied', parameters: rid !== undefined ? { organizationRid: rid } : {} }
        : { errorName: 'PermissionDenied', parameters: {} };
    case 'organizations.listAvailableRoles':
      return {
        errorName: 'ListAvailableRolesOrganizationPermissionDenied',
        parameters: rid !== undefined ? { organizationRid: rid } : {},
      };
    case 'organizations.guestMembers':
      return {
        errorName: 'ListOrganizationGuestMembersPermissionDenied',
        parameters: rid !== undefined ? { organizationRid: rid } : {},
      };
    case 'organizations.guestMembers.add':
      return {
        errorName: 'AddOrganizationGuestMembersPermissionDenied',
        parameters: rid !== undefined ? { organizationRid: rid } : {},
      };
    case 'organizations.guestMembers.remove':
      return {
        errorName: 'RemoveOrganizationGuestMembersPermissionDenied',
        parameters: rid !== undefined ? { organizationRid: rid } : {},
      };
    case 'organizations.roleAssignments':
      return {
        errorName: 'ListOrganizationRoleAssignmentsPermissionDenied',
        parameters: rid !== undefined ? { organizationRid: rid } : {},
      };
    case 'organizations.roleAssignments.add':
      return {
        errorName: 'AddOrganizationRoleAssignmentsPermissionDenied',
        parameters: rid !== undefined ? { organizationRid: rid } : {},
      };
    case 'organizations.roleAssignments.remove':
      return {
        errorName: 'RemoveOrganizationRoleAssignmentsPermissionDenied',
        parameters: rid !== undefined ? { organizationRid: rid } : {},
      };
    case 'roles.item':
    case 'roles.getBatch':
      return { errorName: 'PermissionDenied', parameters: {} };
  }
}

export function adminOrganizationsOperationPath(route: AdminOrganizationRoute): string | undefined {
  switch (route.kind) {
    case 'organizations.item':
      return '/api/v2/admin/organizations/{organizationRid}';
    case 'organizations.listAvailableRoles':
      return '/api/v2/admin/organizations/{organizationRid}/listAvailableRoles';
    case 'organizations.guestMembers':
      return '/api/v2/admin/organizations/{organizationRid}/guestMembers';
    case 'organizations.guestMembers.add':
      return '/api/v2/admin/organizations/{organizationRid}/guestMembers/add';
    case 'organizations.guestMembers.remove':
      return '/api/v2/admin/organizations/{organizationRid}/guestMembers/remove';
    case 'organizations.roleAssignments':
      return '/api/v2/admin/organizations/{organizationRid}/roleAssignments';
    case 'organizations.roleAssignments.add':
      return '/api/v2/admin/organizations/{organizationRid}/roleAssignments/add';
    case 'organizations.roleAssignments.remove':
      return '/api/v2/admin/organizations/{organizationRid}/roleAssignments/remove';
    case 'roles.item':
      return '/api/v2/admin/roles/{roleId}';
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// Directory parsing & runtime state initialization (shared with Users/Groups)
// ---------------------------------------------------------------------------

function asRecord(value: unknown, label = 'Invalid organization directory record'): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label);
  return value as Record<string, unknown>;
}

function asList(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Invalid organization directory list');
  return value;
}

function asText(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Invalid organization directory string');
  return value;
}

function asNonempty(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid organization directory identifier');
  return value;
}

function asStrings(value: unknown): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    throw new Error('Invalid organization directory string list');
  }
  return [...value];
}

function asEnum<T extends string>(value: unknown, values: readonly T[]): T {
  if (typeof value !== 'string' || !values.includes(value as T)) {
    throw new Error('Invalid organization directory enum');
  }
  return value as T;
}

function isValidHostName(host: string): boolean {
  if (!host || host.length > 253 || host.startsWith('.') || host.endsWith('.')) return false;
  if (!/^[A-Za-z0-9.-]+$/.test(host)) return false;
  const labels = host.split('.');
  return labels.every(label => HOST_LABEL_RE.test(label));
}

function parseRoleConfig(value: unknown): InternalRoleEntry {
  const row = asRecord(value);
  const id = asNonempty(row.id);
  const displayName = asNonempty(row.displayName);
  const description = asText(row.description);
  const operations = asStrings(row.operations).map(asNonempty);
  const canAssigns = asStrings(row.canAssigns).map(asNonempty);
  const roleSetId = row.roleSetId === undefined ? DEFAULT_ROLE_SET_ID : asNonempty(row.roleSetId);
  const name = row.name === undefined ? displayName : asNonempty(row.name);
  if (row.isDefault !== undefined && typeof row.isDefault !== 'boolean') {
    throw new Error('Invalid role isDefault flag');
  }
  const type = row.type === undefined ? 'ORGANIZATION' : asEnum(row.type, ['ORGANIZATION']);
  const role: AdminRole = {
    id,
    displayName,
    description,
    operations,
    canAssigns,
  };
  const available: AdminAvailableOrganizationRole = {
    id,
    roleSetId,
    name,
    description,
    isDefault: row.isDefault === true,
    type,
    operations: [...operations],
  };
  return { role, available };
}

function parseOrganizationConfig(
  value: unknown,
  roles: ReadonlyMap<string, InternalRoleEntry>,
  defaultAvailableRoleIds: readonly string[],
): InternalOrganizationEntry {
  const row = asRecord(value);
  const rid = asNonempty(row.rid);
  if (!RID_RE.test(rid)) throw new Error('Invalid organization RID');
  const name = asNonempty(row.name);
  const markingId = asNonempty(row.markingId);
  const description = row.description === undefined ? undefined : asText(row.description);
  const host = row.host === undefined ? undefined : asNonempty(row.host);
  if (host !== undefined && !isValidHostName(host)) throw new Error('Invalid organization host');
  const enrollmentRid = row.enrollmentRid === undefined ? undefined : asNonempty(row.enrollmentRid);
  if (enrollmentRid !== undefined && !RID_RE.test(enrollmentRid)) throw new Error('Invalid enrollment RID');

  const availableRoleIds = row.availableRoleIds === undefined
    ? [...defaultAvailableRoleIds]
    : asStrings(row.availableRoleIds).map(asNonempty);
  for (const roleId of availableRoleIds) {
    if (!roles.has(roleId)) throw new Error('Unknown available role ID in organization config');
  }

  const guestMembers = new Map<string, AdminOrganizationGuestMember>();
  if (row.guestMembers !== undefined) {
    for (const item of asList(row.guestMembers)) {
      const m = asRecord(item);
      const principalType = asEnum(m.principalType, ['USER', 'GROUP']);
      const principalId = asNonempty(m.principalId);
      guestMembers.set(principalId, { principalType, principalId });
    }
  }

  const roleAssignments = new Map<string, AdminOrganizationRoleAssignment>();
  if (row.roleAssignments !== undefined) {
    for (const item of asList(row.roleAssignments)) {
      const r = asRecord(item);
      const principalType = asEnum(r.principalType, ['USER', 'GROUP']);
      const principalId = asNonempty(r.principalId);
      const roleId = asNonempty(r.roleId);
      if (!roles.has(roleId)) throw new Error('Unknown role ID in organization role assignment');
      roleAssignments.set(`${principalId}:${roleId}`, { principalType, principalId, roleId });
    }
  }

  const organization: AdminOrganization = {
    rid,
    name,
    markingId,
    ...(description !== undefined ? { description } : {}),
    ...(host !== undefined ? { host } : {}),
  };

  return {
    organization,
    enrollmentRid,
    availableRoleIds,
    guestMembers,
    roleAssignments,
  };
}

function buildOrganizationRuntime(state: AdminRuntimeState): OrganizationRuntimeState {
  const data = asRecord(state.rawOrganizationDirectory);
  const roles = new Map<string, InternalRoleEntry>();
  for (const item of asList(data.roles)) {
    const entry = parseRoleConfig(item);
    if (roles.has(entry.role.id)) throw new Error('Duplicate role ID');
    roles.set(entry.role.id, entry);
  }

  const defaultAvailableRoleIds = data.defaultAvailableRoleIds === undefined
    ? [...roles.keys()].sort()
    : asStrings(data.defaultAvailableRoleIds).map(asNonempty);
  for (const roleId of defaultAvailableRoleIds) {
    if (!roles.has(roleId)) throw new Error('Unknown default available role ID');
  }

  const administratorRoleId = data.administratorRoleId === undefined
    ? (roles.has(DEFAULT_ORG_ADMIN_ROLE_ID) ? DEFAULT_ORG_ADMIN_ROLE_ID : (defaultAvailableRoleIds[0] ?? DEFAULT_ORG_ADMIN_ROLE_ID))
    : asNonempty(data.administratorRoleId);

  let enrollments: Set<string> | undefined;
  if (data.enrollments !== undefined) {
    enrollments = new Set(asStrings(data.enrollments).map(rid => {
      const id = asNonempty(rid);
      if (!RID_RE.test(id)) throw new Error('Invalid enrollment RID');
      return id;
    }));
  }

  const organizations = new Map<string, InternalOrganizationEntry>();
  for (const item of asList(data.organizations)) {
    const entry = parseOrganizationConfig(item, roles, defaultAvailableRoleIds);
    if (organizations.has(entry.organization.rid)) throw new Error('Duplicate organization RID');
    organizations.set(entry.organization.rid, entry);
  }

  const runtime: OrganizationRuntimeState = {
    organizations,
    roles,
    enrollments,
    defaultAvailableRoleIds,
    administratorRoleId,
    nextOrgSeq: 1,

    onPrincipalDeleted(principalType: AdminPrincipalType, principalId: string): void {
      for (const entry of organizations.values()) {
        const guest = entry.guestMembers.get(principalId);
        if (guest && guest.principalType === principalType) {
          entry.guestMembers.delete(principalId);
        }
        for (const [key, assignment] of entry.roleAssignments) {
          if (assignment.principalType === principalType && assignment.principalId === principalId) {
            entry.roleAssignments.delete(key);
          }
        }
      }
    },

    getOrganizationEnrollmentRid(orgRid: string): string | undefined {
      return organizations.get(orgRid)?.enrollmentRid;
    },

    getOrganizationMarkingId(orgRid: string): string | undefined {
      return organizations.get(orgRid)?.organization.markingId;
    },

    hasOrganization(orgRid: string): boolean {
      return organizations.has(orgRid);
    },

    hasRole(roleId: string): boolean {
      return roles.has(roleId);
    },

    listOrganizationHostsForEnrollment(enrollmentRid: string): string[] {
      const hosts: string[] = [];
      for (const entry of organizations.values()) {
        if (entry.enrollmentRid === enrollmentRid && entry.organization.host) {
          hosts.push(entry.organization.host);
        }
      }
      return hosts;
    },
  };

  state.organizationRuntime = runtime;
  return runtime;
}

registerOrganizationRuntimeInitializer(state => {
  if (state.rawOrganizationDirectory === undefined) return undefined;
  return (state.organizationRuntime as OrganizationRuntimeState | undefined) ?? buildOrganizationRuntime(state);
});

function ensureOrganizationRuntime(state: AdminRuntimeState): OrganizationRuntimeState {
  let runtime = state.organizationRuntime as OrganizationRuntimeState | undefined;
  if (!runtime) {
    try {
      runtime = buildOrganizationRuntime(state);
    } catch {
      throw new StoreError(503, 'UNAVAILABLE', 'AdminApiUnavailable');
    }
  }
  return runtime;
}

// ---------------------------------------------------------------------------
// Clones, validation & helpers
// ---------------------------------------------------------------------------

function cloneOrganization(org: AdminOrganization): AdminOrganization {
  const out: AdminOrganization = {
    rid: org.rid,
    name: org.name,
    markingId: org.markingId,
  };
  if (org.description !== undefined) out.description = org.description;
  if (org.host !== undefined) out.host = org.host;
  return out;
}

function cloneRole(role: AdminRole): AdminRole {
  return {
    id: role.id,
    displayName: role.displayName,
    description: role.description,
    operations: [...role.operations],
    canAssigns: [...role.canAssigns],
  };
}

function cloneAvailableRole(role: AdminAvailableOrganizationRole): AdminAvailableOrganizationRole {
  return {
    id: role.id,
    roleSetId: role.roleSetId,
    name: role.name,
    description: role.description,
    isDefault: role.isDefault,
    type: role.type,
    operations: [...role.operations],
  };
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

function validateIgnoredPageSize(raw: string | null): void {
  if (raw === null) return;
  if (!/^-?\d+$/.test(raw)) throw argumentError('InvalidPageSize', { pageSize: raw });
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_ADMIN_PAGE_SIZE) {
    throw argumentError('InvalidPageSize', { pageSize: raw });
  }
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

function allocateOrganizationIds(runtime: OrganizationRuntimeState): { rid: string; markingId: string } {
  while (true) {
    const seq = runtime.nextOrgSeq++;
    const tail = String(seq).padStart(12, '0');
    const rid = `ri.multipass..organization.00000000-0000-4000-8300-${tail}`;
    const markingId = `00000000-0000-4000-8400-${tail}`;
    if (!runtime.organizations.has(rid)) return { rid, markingId };
  }
}

function parsePrincipalIdsArray(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw argumentError('InvalidPrincipalIds');
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) {
      throw argumentError('InvalidPrincipalIds');
    }
    out.push(item);
  }
  return out;
}

function parseRoleAssignmentUpdates(raw: unknown): Array<{ roleId: string; principalId: string }> {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw argumentError('InvalidOrganizationRoleAssignments');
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
      throw argumentError('InvalidOrganizationRoleAssignments');
    }
    const row = item as Record<string, unknown>;
    if (typeof row.roleId !== 'string' || !row.roleId.trim()) {
      throw argumentError('InvalidRoleId');
    }
    if (typeof row.principalId !== 'string' || !row.principalId.trim()) {
      throw argumentError('InvalidPrincipalIds');
    }
    out.push({ roleId: row.roleId, principalId: row.principalId });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Access control helpers
// ---------------------------------------------------------------------------

interface OrganizationAccessContext {
  state: AdminRuntimeState;
  reader?: InternalReader;
  tokenScopeKey: string;
}

function resolveOrganizationAccess(
  route: AdminOrganizationRoute,
  method: string,
  rawOrStore: unknown,
  principal?: AdminPrincipal,
): OrganizationAccessContext {
  const state = resolveAdminRuntimeState(rawOrStore);
  if (!principal) {
    return { state, reader: undefined, tokenScopeKey: 'local' };
  }
  const key = getAdminPrincipalKey(principal);
  const reader = state.readers.get(key);
  if (!reader) {
    const failure = adminOrganizationsPermissionError(route, method);
    throw new StoreError(403, 'PERMISSION_DENIED', failure.errorName, failure.parameters);
  }
  return { state, reader, tokenScopeKey: key };
}

function canSeeOrganization(ctx: OrganizationAccessContext, organizationRid: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.allOrganizations || ctx.reader.organizations.has(organizationRid);
}

function canCreateOrganization(ctx: OrganizationAccessContext): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageOrganizations;
}

function canWriteOrganization(ctx: OrganizationAccessContext, organizationRid: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageOrganizations || ctx.reader.writableOrganizations.has(organizationRid);
}

function canSeeRole(ctx: OrganizationAccessContext, roleId: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.allRoles || ctx.reader.roles.has(roleId);
}

function canSeePrincipal(
  ctx: OrganizationAccessContext,
  principalId: string,
): { principalType: AdminPrincipalType; principalId: string } {
  const userEntry = ctx.state.users.get(principalId);
  if (userEntry && (!ctx.reader || ctx.reader.users.has(principalId))) {
    if (userEntry.user.status === 'DELETED') {
      throw argumentError('UserDeleted', { principalId });
    }
    return { principalType: 'USER', principalId };
  }
  const groupEntry = ctx.state.groups.get(principalId);
  if (groupEntry && (!ctx.reader || ctx.reader.allGroups || ctx.reader.groups.has(principalId))) {
    return { principalType: 'GROUP', principalId };
  }
  throw new StoreError(404, 'NOT_FOUND', 'PrincipalNotFound', { principalId });
}

function isPrimaryMemberOfOrganization(
  state: AdminRuntimeState,
  organizationRid: string,
  principalType: AdminPrincipalType,
  principalId: string,
): boolean {
  if (principalType === 'USER') {
    return state.users.get(principalId)?.user.organization === organizationRid;
  }
  return Boolean(state.groups.get(principalId)?.group.organizations.includes(organizationRid));
}

function isPrincipalActive(
  state: AdminRuntimeState,
  principalType: AdminPrincipalType,
  principalId: string,
): boolean {
  if (principalType === 'USER') {
    const entry = state.users.get(principalId);
    return Boolean(entry && entry.user.status === 'ACTIVE');
  }
  return state.groups.has(principalId);
}

function organizationNotFound(organizationRid: string): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'OrganizationNotFound', { organizationRid });
}

function roleNotFound(roleId: string): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'RoleNotFound', { roleId });
}

function assertUniqueOrganizationName(
  runtime: OrganizationRuntimeState,
  name: string,
  excludeRid?: string,
): void {
  const lowered = name.trim().toLowerCase();
  for (const [rid, entry] of runtime.organizations) {
    if (rid !== excludeRid && entry.organization.name.trim().toLowerCase() === lowered) {
      throw argumentError('OrganizationNameAlreadyExists', { displayName: name });
    }
  }
}

function assertUniqueHostName(
  runtime: OrganizationRuntimeState,
  host: string | undefined,
  excludeRid?: string,
): void {
  if (host === undefined) return;
  const lowered = host.toLowerCase();
  for (const [rid, entry] of runtime.organizations) {
    if (rid !== excludeRid && entry.organization.host?.toLowerCase() === lowered) {
      throw new StoreError(409, 'CONFLICT', 'HostNameAlreadyInUse', { host });
    }
  }
}

// ---------------------------------------------------------------------------
// Main request dispatcher (shared by Node and workerd)
// ---------------------------------------------------------------------------

export async function handleAdminOrganizationsRequest(
  route: AdminOrganizationRoute,
  method: string,
  url: URL,
  io: AdminRequestIO,
  rawOrStore: unknown,
  principal?: AdminPrincipal,
): Promise<AdminOrganizationsResult> {
  const ctx = resolveOrganizationAccess(route, method, rawOrStore, principal);
  const { state, reader, tokenScopeKey } = ctx;
  const runtime = ensureOrganizationRuntime(state);
  const versionStamp = `${state.revision}:${state.mutationVersion}`;

  switch (route.kind) {
    // -------------------- Organization (4 ops) --------------------
    case 'organizations.create': {
      requirePreview(url);
      if (!canCreateOrganization(ctx)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'CreateOrganizationPermissionDenied', {});
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const row = body as Record<string, unknown>;
      if (typeof row.name !== 'string' || !row.name.trim() || /[\x00-\x1f\x7f]/.test(row.name)) {
        throw argumentError('InvalidOrganizationName');
      }
      if (typeof row.enrollmentRid !== 'string' || !RID_RE.test(row.enrollmentRid)) {
        throw argumentError('InvalidEnrollmentRid', { enrollmentRid: row.enrollmentRid });
      }
      if (runtime.enrollments && !runtime.enrollments.has(row.enrollmentRid)) {
        throw new StoreError(404, 'NOT_FOUND', 'EnrollmentNotFound', { enrollmentRid: row.enrollmentRid });
      }
      if (row.description !== undefined && typeof row.description !== 'string') {
        throw argumentError('InvalidJsonBody');
      }
      let host: string | undefined;
      if (row.host !== undefined) {
        if (typeof row.host !== 'string' || !isValidHostName(row.host)) {
          throw argumentError('InvalidHostName', { invalidHostName: row.host });
        }
        host = row.host;
      }
      if (!Array.isArray(row.administrators)) {
        throw argumentError('InvalidPrincipalIds');
      }
      if (row.administrators.length === 0) {
        throw argumentError('CreateOrganizationMissingInitialAdminRole', {});
      }
      const adminIds: string[] = [];
      for (const pid of row.administrators) {
        if (typeof pid !== 'string' || !pid.trim()) {
          throw argumentError('InvalidPrincipalIds');
        }
        adminIds.push(pid);
      }
      // Validate principals atomically before mutating.
      const resolvedAdmins = adminIds.map(pid => canSeePrincipal(ctx, pid));
      assertUniqueOrganizationName(runtime, row.name);
      assertUniqueHostName(runtime, host);

      const { rid, markingId } = allocateOrganizationIds(runtime);
      const organization: AdminOrganization = {
        rid,
        name: row.name,
        markingId,
        ...(row.description !== undefined ? { description: row.description } : {}),
        ...(host !== undefined ? { host } : {}),
      };
      const roleAssignments = new Map<string, AdminOrganizationRoleAssignment>();
      for (const admin of resolvedAdmins) {
        roleAssignments.set(`${admin.principalId}:${runtime.administratorRoleId}`, {
          principalType: admin.principalType,
          principalId: admin.principalId,
          roleId: runtime.administratorRoleId,
        });
      }
      runtime.organizations.set(rid, {
        organization,
        enrollmentRid: row.enrollmentRid,
        availableRoleIds: [...runtime.defaultAvailableRoleIds],
        guestMembers: new Map(),
        roleAssignments,
      });

      // Keep Marking runtime synchronized when a markingDirectory with the
      // 'Organization' category is configured alongside organizations.
      if (state.rawMarkingDirectory !== undefined) {
        let markingRuntime = state.markingRuntime;
        if (!markingRuntime) {
          const init = getMarkingRuntimeInitializer();
          if (init) {
            try {
              markingRuntime = init(state);
            } catch {
              markingRuntime = undefined;
            }
          }
        }
        const createdBy = reader ? reader.currentUserId : state.defaultCurrentUserId;
        markingRuntime?.registerOrganizationMarking?.(rid, markingId, row.name, createdBy);
      }

      if (reader) {
        reader.organizations.add(rid);
        reader.writableOrganizations.add(rid);
      }
      state.mutationVersion++;
      return { kind: 'json', body: cloneOrganization(organization) };
    }

    case 'organizations.item': {
      const rid = decodePathId(route.encodedRid, 'InvalidOrganizationRid');
      if (method === 'PUT') {
        if (!canWriteOrganization(ctx, rid)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'ReplaceOrganizationPermissionDenied', {
            organizationRid: rid,
          });
        }
        const entry = runtime.organizations.get(rid);
        if (!entry || !canSeeOrganization(ctx, rid)) {
          throw organizationNotFound(rid);
        }
        const body = await readJsonBody(io);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw argumentError('InvalidJsonBody');
        }
        const row = body as Record<string, unknown>;
        if (typeof row.name !== 'string' || !row.name.trim() || /[\x00-\x1f\x7f]/.test(row.name)) {
          throw argumentError('InvalidOrganizationName');
        }
        if (row.description !== undefined && typeof row.description !== 'string') {
          throw argumentError('InvalidJsonBody');
        }
        let host: string | undefined;
        if (row.host !== undefined) {
          if (typeof row.host !== 'string' || !isValidHostName(row.host)) {
            throw argumentError('InvalidHostName', { invalidHostName: row.host });
          }
          host = row.host;
        }
        assertUniqueOrganizationName(runtime, row.name, rid);
        assertUniqueHostName(runtime, host, rid);

        entry.organization = {
          rid: entry.organization.rid,
          name: row.name,
          markingId: entry.organization.markingId,
          ...(row.description !== undefined ? { description: row.description } : {}),
          ...(host !== undefined ? { host } : {}),
        };
        state.mutationVersion++;
        return { kind: 'json', body: cloneOrganization(entry.organization) };
      }

      // GET /api/v2/admin/organizations/{organizationRid}
      const entry = runtime.organizations.get(rid);
      if (!entry || !canSeeOrganization(ctx, rid)) {
        throw organizationNotFound(rid);
      }
      return { kind: 'json', body: cloneOrganization(entry.organization) };
    }

    case 'organizations.listAvailableRoles': {
      const rid = decodePathId(route.encodedRid, 'InvalidOrganizationRid');
      const entry = runtime.organizations.get(rid);
      if (!entry || !canSeeOrganization(ctx, rid)) {
        throw organizationNotFound(rid);
      }
      if (reader && reader.availableRolesDeniedOrganizations.has(rid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'ListAvailableRolesOrganizationPermissionDenied', {
          organizationRid: rid,
        });
      }
      validateIgnoredPageSize(url.searchParams.get('pageSize'));
      const data = entry.availableRoleIds
        .map(roleId => runtime.roles.get(roleId)?.available)
        .filter((item): item is AdminAvailableOrganizationRole => Boolean(item))
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(cloneAvailableRole);
      const token = url.searchParams.get('pageToken');
      if (token !== null) {
        page(data, Math.max(data.length, 1), token, ['admin-org-available-roles', versionStamp, tokenScopeKey, rid]);
      }
      return { kind: 'json', body: { data } };
    }

    // -------------------- OrganizationGuestMember (3 ops) --------------------
    case 'organizations.guestMembers': {
      requirePreview(url);
      const rid = decodePathId(route.encodedRid, 'InvalidOrganizationRid');
      const entry = runtime.organizations.get(rid);
      if (!entry || !canSeeOrganization(ctx, rid)) {
        throw organizationNotFound(rid);
      }
      if (reader && reader.guestMembersDeniedOrganizations.has(rid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'ListOrganizationGuestMembersPermissionDenied', {
          organizationRid: rid,
        });
      }
      validateIgnoredPageSize(url.searchParams.get('pageSize'));
      const data = [...entry.guestMembers.values()]
        .filter(member =>
          isPrincipalActive(state, member.principalType, member.principalId)
          && !isPrimaryMemberOfOrganization(state, rid, member.principalType, member.principalId),
        )
        .map(member => ({ principalType: member.principalType, principalId: member.principalId }))
        .sort((a, b) => a.principalType.localeCompare(b.principalType) || a.principalId.localeCompare(b.principalId));
      const token = url.searchParams.get('pageToken');
      if (token !== null) {
        page(data, Math.max(data.length, 1), token, ['admin-org-guest-members', versionStamp, tokenScopeKey, rid]);
      }
      return { kind: 'json', body: { data } };
    }

    case 'organizations.guestMembers.add': {
      requirePreview(url);
      const rid = decodePathId(route.encodedRid, 'InvalidOrganizationRid');
      if (!canWriteOrganization(ctx, rid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'AddOrganizationGuestMembersPermissionDenied', {
          organizationRid: rid,
        });
      }
      const entry = runtime.organizations.get(rid);
      if (!entry || !canSeeOrganization(ctx, rid)) {
        throw organizationNotFound(rid);
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const principalIds = parsePrincipalIdsArray((body as Record<string, unknown>).principalIds);
      // Validate all principals atomically before mutating.
      const resolved = principalIds.map(pid => canSeePrincipal(ctx, pid));
      for (const member of resolved) {
        // Per @osdk/foundry.admin OrganizationGuestMember.add: attempting to add
        // a primary member will not add the principal as a guest, but still succeeds.
        if (isPrimaryMemberOfOrganization(state, rid, member.principalType, member.principalId)) {
          continue;
        }
        entry.guestMembers.set(member.principalId, member);
      }
      state.mutationVersion++;
      return { kind: 'empty' };
    }

    case 'organizations.guestMembers.remove': {
      requirePreview(url);
      const rid = decodePathId(route.encodedRid, 'InvalidOrganizationRid');
      if (!canWriteOrganization(ctx, rid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'RemoveOrganizationGuestMembersPermissionDenied', {
          organizationRid: rid,
        });
      }
      const entry = runtime.organizations.get(rid);
      if (!entry || !canSeeOrganization(ctx, rid)) {
        throw organizationNotFound(rid);
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const principalIds = parsePrincipalIdsArray((body as Record<string, unknown>).principalIds);
      // Per @osdk/foundry.admin OrganizationGuestMember.remove: removing a primary
      // member leaves primary membership untouched and still succeeds.
      for (const pid of principalIds) {
        entry.guestMembers.delete(pid);
      }
      state.mutationVersion++;
      return { kind: 'empty' };
    }

    // -------------------- OrganizationRoleAssignment (3 ops) --------------------
    case 'organizations.roleAssignments': {
      const rid = decodePathId(route.encodedRid, 'InvalidOrganizationRid');
      const entry = runtime.organizations.get(rid);
      if (!entry || !canSeeOrganization(ctx, rid)) {
        throw organizationNotFound(rid);
      }
      if (reader && reader.roleAssignmentsDeniedOrganizations.has(rid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'ListOrganizationRoleAssignmentsPermissionDenied', {
          organizationRid: rid,
        });
      }
      validateIgnoredPageSize(url.searchParams.get('pageSize'));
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
      const token = url.searchParams.get('pageToken');
      if (token !== null) {
        page(data, Math.max(data.length, 1), token, ['admin-org-role-assignments', versionStamp, tokenScopeKey, rid]);
      }
      return { kind: 'json', body: { data } };
    }

    case 'organizations.roleAssignments.add': {
      const rid = decodePathId(route.encodedRid, 'InvalidOrganizationRid');
      if (!canWriteOrganization(ctx, rid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'AddOrganizationRoleAssignmentsPermissionDenied', {
          organizationRid: rid,
        });
      }
      const entry = runtime.organizations.get(rid);
      if (!entry || !canSeeOrganization(ctx, rid)) {
        throw organizationNotFound(rid);
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const updates = parseRoleAssignmentUpdates((body as Record<string, unknown>).roleAssignments);
      const availableSet = new Set(entry.availableRoleIds);
      // Validate roles and principals atomically before mutating.
      const resolved: AdminOrganizationRoleAssignment[] = [];
      for (const u of updates) {
        if (!runtime.roles.has(u.roleId)) {
          throw roleNotFound(u.roleId);
        }
        if (!availableSet.has(u.roleId)) {
          throw argumentError('InvalidOrganizationRole', { organizationRid: rid, roleId: u.roleId });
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

    case 'organizations.roleAssignments.remove': {
      const rid = decodePathId(route.encodedRid, 'InvalidOrganizationRid');
      if (!canWriteOrganization(ctx, rid)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'RemoveOrganizationRoleAssignmentsPermissionDenied', {
          organizationRid: rid,
        });
      }
      const entry = runtime.organizations.get(rid);
      if (!entry || !canSeeOrganization(ctx, rid)) {
        throw organizationNotFound(rid);
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const updates = parseRoleAssignmentUpdates((body as Record<string, unknown>).roleAssignments);
      for (const u of updates) {
        if (!runtime.roles.has(u.roleId)) {
          throw roleNotFound(u.roleId);
        }
      }
      // Guard against removing the last organization administrator.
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
          throw new StoreError(409, 'CONFLICT', 'OrganizationAdministratorRequired', {
            organizationRid: rid,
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

    // -------------------- Role (2 ops) --------------------
    case 'roles.item': {
      requirePreview(url);
      const id = decodePathId(route.encodedId, 'InvalidRoleId');
      const entry = runtime.roles.get(id);
      if (!entry || !canSeeRole(ctx, id)) {
        throw roleNotFound(id);
      }
      return { kind: 'json', body: cloneRole(entry.role) };
    }

    case 'roles.getBatch': {
      requirePreview(url);
      const body = await readJsonBody(io);
      if (!Array.isArray(body)) throw argumentError('InvalidJsonBody');
      if (body.length > MAX_ROLES_BATCH_SIZE) {
        throw argumentError('BatchSizeExceeded', {
          maximumBatchSize: MAX_ROLES_BATCH_SIZE,
          providedBatchSize: body.length,
        });
      }
      const data: Record<string, AdminRole> = {};
      for (const item of body) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          throw argumentError('InvalidJsonBody');
        }
        const elem = item as Record<string, unknown>;
        if (typeof elem.roleId !== 'string' || !elem.roleId.trim()) {
          throw argumentError('InvalidRoleId');
        }
        const entry = runtime.roles.get(elem.roleId);
        if (!entry || !canSeeRole(ctx, elem.roleId)) continue;
        data[elem.roleId] = cloneRole(entry.role);
      }
      return { kind: 'json', body: { data } };
    }
  }
}
