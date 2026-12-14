// Foundry Admin v2 Users, Groups, GroupMembers & GroupMemberships contract
// (@osdk/foundry.admin) shared by Node and workerd.
//
// Zero Durable Objects: mutations operate on an isolated in-memory runtime state
// per Node server instance or per Worker directory revision (bounded LRU cache),
// with zero external egress (Green-Cross ADR-2608130100).
import { createHash } from 'node:crypto';
import { page } from './query.mts';
import { StoreError } from './store.mts';

export const ADMIN_READ_SCOPE = 'api:admin-read';
export const ADMIN_WRITE_SCOPE = 'api:admin-write';

export type AdminUserStatus = 'ACTIVE' | 'DELETED';
export type AdminPrincipalType = 'USER' | 'GROUP';

export interface AdminPrincipal {
  issuer: string;
  subject: string;
  clientId?: string;
}

export interface AdminUser {
  id: string;
  username: string;
  realm: string;
  status: AdminUserStatus;
  attributes: Record<string, string[]>;
  givenName?: string;
  familyName?: string;
  email?: string;
  organization?: string;
}

export interface AdminProfilePictureConfig {
  dataBase64?: string;
  contentType?: string;
  invalid?: boolean;
}

export interface AdminUserConfigEntry {
  profile: AdminUser;
  markings?: string[];
  profilePicture?: AdminProfilePictureConfig | null;
  providerId?: string;
}

export interface AdminGroup {
  id: string;
  name: string;
  description?: string;
  realm: string;
  organizations: string[];
  attributes: Record<string, string[]>;
}

export interface AdminGroupMember {
  principalType: AdminPrincipalType;
  principalId: string;
  expiration?: string;
}

export interface AdminGroupMembership {
  groupId: string;
}

export interface AdminGroupExpirationPolicy {
  maximumValue?: string;
  maximumDuration?: number;
}

export interface AdminGroupConfigEntry {
  id: string;
  name: string;
  description?: string;
  realm: string;
  organizations: string[];
  attributes: Record<string, string[]>;
  members?: AdminGroupMember[];
  expirationPolicy?: AdminGroupExpirationPolicy;
  providerId?: string;
}

export interface AdminReaderConfig {
  issuer: string;
  subject: string;
  clientId: string;
  currentUserId?: string;
  users: string[];
  markingUsers: string[];
  markingCategories?: string[];
  cbac?: boolean;
  groups?: string[];
  allGroups?: boolean;
  manageUsers?: boolean;
  manageGroups?: boolean;
  writableUsers?: string[];
  writableGroups?: string[];
  profilePictureDeniedUsers?: string[];
  groupMembersDenied?: string[];
  manageMarkingCategories?: boolean;
  manageMarkings?: boolean;
  writableMarkingCategories?: string[];
  writableMarkings?: string[];
  markingMembersDenied?: string[];
  markingRoleAssignmentsDenied?: string[];
  organizations?: string[];
  allOrganizations?: boolean;
  manageOrganizations?: boolean;
  writableOrganizations?: string[];
  availableRolesDeniedOrganizations?: string[];
  guestMembersDeniedOrganizations?: string[];
  roleAssignmentsDeniedOrganizations?: string[];
  roles?: string[];
  allRoles?: boolean;
  enrollments?: string[];
  allEnrollments?: boolean;
  manageEnrollments?: boolean;
  writableEnrollments?: string[];
  getCurrentEnrollmentDenied?: boolean;
  roleAssignmentsDeniedEnrollments?: string[];
  hostsDeniedEnrollments?: string[];
  authProviders?: string[];
  allAuthProviders?: boolean;
  writableAuthProviders?: string[];
  providerInfoDeniedUsers?: string[];
  providerInfoDeniedGroups?: string[];
  writableUserProviderInfos?: string[];
  writableGroupProviderInfos?: string[];
  cbacDeniedResources?: string[];
}

export interface AdminDirectoryConfig {
  users: AdminUserConfigEntry[];
  readers?: AdminReaderConfig[];
  groups?: AdminGroupConfigEntry[];
  defaultRealm?: string;
  currentUserId?: string;
  markingDirectory?: unknown;
  organizationDirectory?: unknown;
  enrollmentDirectory?: unknown;
}

export type AdminUsersGroupsRoute =
  | { kind: 'users.list' }
  | { kind: 'users.getCurrent' }
  | { kind: 'users.getBatch' }
  | { kind: 'users.search' }
  | { kind: 'users.item'; encodedId: string }
  | { kind: 'users.getMarkings'; encodedId: string }
  | { kind: 'users.profilePicture'; encodedId: string }
  | { kind: 'users.revokeAllTokens'; encodedId: string }
  | { kind: 'users.groupMemberships'; encodedId: string }
  | { kind: 'groups.collection' }
  | { kind: 'groups.getBatch' }
  | { kind: 'groups.listCurrent' }
  | { kind: 'groups.search' }
  | { kind: 'groups.item'; encodedId: string }
  | { kind: 'groups.members'; encodedId: string }
  | { kind: 'groups.members.add'; encodedId: string }
  | { kind: 'groups.members.remove'; encodedId: string };

export interface AdminRequestIO {
  contentType?: string;
  body(max: number): Promise<Uint8Array | null>;
}

export type AdminUsersGroupsResult =
  | { kind: 'json'; body: unknown }
  | { kind: 'empty' }
  | { kind: 'binary'; bytes: Uint8Array; contentType: string };

export interface InternalUserEntry {
  user: AdminUser;
  markings?: string[];
  profilePicture?: { bytes?: Uint8Array; contentType: string; invalid?: boolean };
  revokedCount: number;
  providerId?: string;
}

export interface InternalGroupEntry {
  group: AdminGroup;
  members: Map<string, AdminGroupMember>;
  expirationPolicy?: AdminGroupExpirationPolicy;
  providerId?: string;
}

export interface InternalReader {
  currentUserId?: string;
  users: Set<string>;
  markingUsers: Set<string>;
  markingCategories?: Set<string>;
  cbac: boolean;
  groups: Set<string>;
  allGroups: boolean;
  manageUsers: boolean;
  manageGroups: boolean;
  writableUsers: Set<string>;
  writableGroups: Set<string>;
  profilePictureDeniedUsers: Set<string>;
  groupMembersDenied: Set<string>;
  manageMarkingCategories: boolean;
  manageMarkings: boolean;
  writableMarkingCategories: Set<string>;
  writableMarkings: Set<string>;
  markingMembersDenied: Set<string>;
  markingRoleAssignmentsDenied: Set<string>;
  organizations: Set<string>;
  allOrganizations: boolean;
  manageOrganizations: boolean;
  writableOrganizations: Set<string>;
  availableRolesDeniedOrganizations: Set<string>;
  guestMembersDeniedOrganizations: Set<string>;
  roleAssignmentsDeniedOrganizations: Set<string>;
  roles: Set<string>;
  allRoles: boolean;
  enrollments: Set<string>;
  allEnrollments: boolean;
  manageEnrollments: boolean;
  writableEnrollments: Set<string>;
  getCurrentEnrollmentDenied: boolean;
  roleAssignmentsDeniedEnrollments: Set<string>;
  hostsDeniedEnrollments: Set<string>;
  authProviders: Set<string>;
  allAuthProviders: boolean;
  writableAuthProviders: Set<string>;
  providerInfoDeniedUsers: Set<string>;
  providerInfoDeniedGroups: Set<string>;
  writableUserProviderInfos: Set<string>;
  writableGroupProviderInfos: Set<string>;
  cbacDeniedResources: Set<string>;
}

export interface AdminCbacBanner {
  classificationString: string;
  markings: string[];
  textColor: string;
  backgroundColors: string[];
}

export interface AdminMarkingRuntimeHook {
  getUserEffectiveMarkings(userId: string, staticMarkings?: string[]): string[];
  onPrincipalDeleted(principalType: AdminPrincipalType, principalId: string): void;
  registerOrganizationMarking?(orgRid: string, markingId: string, name: string, createdBy?: string): void;
  hasCbacPolicy?(): boolean;
  renderCbacBannerForMarkings?(
    markingIds: readonly string[],
    displayType: 'PORTION_MARKING' | 'BANNER_LINE',
    reader: InternalReader | undefined,
    deniedErrorName: string,
    deniedParameters?: Record<string, unknown>,
  ): AdminCbacBanner;
}

export interface AdminOrganizationRuntimeHook {
  onPrincipalDeleted(principalType: AdminPrincipalType, principalId: string): void;
  getOrganizationEnrollmentRid?(orgRid: string): string | undefined;
  getOrganizationMarkingId?(orgRid: string): string | undefined;
  hasOrganization?(orgRid: string): boolean;
  hasRole?(roleId: string): boolean;
  listOrganizationHostsForEnrollment?(enrollmentRid: string): string[];
}

export interface AdminEnrollmentRuntimeHook {
  onPrincipalDeleted(principalType: AdminPrincipalType, principalId: string): void;
}

export interface AdminRuntimeState {
  revision: string;
  mutationVersion: number;
  nextGroupSeq: number;
  nextPreregUserSeq: number;
  nextPreregGroupSeq: number;
  defaultRealm: string;
  defaultCurrentUserId?: string;
  users: Map<string, InternalUserEntry>;
  groups: Map<string, InternalGroupEntry>;
  readers: Map<string, InternalReader>;
  rawMarkingDirectory?: unknown;
  markingRuntime?: AdminMarkingRuntimeHook;
  rawOrganizationDirectory?: unknown;
  organizationRuntime?: AdminOrganizationRuntimeHook;
  rawEnrollmentDirectory?: unknown;
  enrollmentRuntime?: AdminEnrollmentRuntimeHook;
}

export interface AdminUsersGroupsStore {
  readonly state: AdminRuntimeState;
}

const USERS_PATH = '/api/v2/admin/users';
const GROUPS_PATH = '/api/v2/admin/groups';
const MAX_BATCH_SIZE = 500;
const MAX_ADMIN_PAGE_SIZE = 500;
const MAX_ADMIN_BODY_BYTES = 512 * 1024;
const MAX_CACHED_WORKER_STATES = 32;
const RESERVED_USER_SEGMENTS = new Set(['getCurrent', 'getBatch', 'search']);
const RESERVED_GROUP_SEGMENTS = new Set(['getBatch', 'listCurrent', 'search']);
const ORG_RID_RE = /^ri\.[\w.-]+$/;

const workerStateCache = new Map<string, AdminRuntimeState>();
let markingRuntimeInitializer: ((state: AdminRuntimeState) => AdminMarkingRuntimeHook | undefined) | undefined;
let organizationRuntimeInitializer: ((state: AdminRuntimeState) => AdminOrganizationRuntimeHook | undefined) | undefined;
let enrollmentRuntimeInitializer: ((state: AdminRuntimeState) => AdminEnrollmentRuntimeHook | undefined) | undefined;

export function registerMarkingRuntimeInitializer(
  initializer: (state: AdminRuntimeState) => AdminMarkingRuntimeHook | undefined,
): void {
  markingRuntimeInitializer = initializer;
}

export function getMarkingRuntimeInitializer(): ((state: AdminRuntimeState) => AdminMarkingRuntimeHook | undefined) | undefined {
  return markingRuntimeInitializer;
}

export function registerOrganizationRuntimeInitializer(
  initializer: (state: AdminRuntimeState) => AdminOrganizationRuntimeHook | undefined,
): void {
  organizationRuntimeInitializer = initializer;
}

export function getOrganizationRuntimeInitializer(): ((state: AdminRuntimeState) => AdminOrganizationRuntimeHook | undefined) | undefined {
  return organizationRuntimeInitializer;
}

export function registerEnrollmentRuntimeInitializer(
  initializer: (state: AdminRuntimeState) => AdminEnrollmentRuntimeHook | undefined,
): void {
  enrollmentRuntimeInitializer = initializer;
}

export function getEnrollmentRuntimeInitializer(): ((state: AdminRuntimeState) => AdminEnrollmentRuntimeHook | undefined) | undefined {
  return enrollmentRuntimeInitializer;
}

export function adminUsersGroupsRoute(path: string): AdminUsersGroupsRoute | undefined {
  if (path === USERS_PATH) return { kind: 'users.list' };
  if (path === USERS_PATH + '/getCurrent') return { kind: 'users.getCurrent' };
  if (path === USERS_PATH + '/getBatch') return { kind: 'users.getBatch' };
  if (path === USERS_PATH + '/search') return { kind: 'users.search' };

  const userMatch = /^\/api\/v2\/admin\/users\/([^/]+)(?:\/(getMarkings|profilePicture|revokeAllTokens|groupMemberships))?$/.exec(path);
  if (userMatch && !RESERVED_USER_SEGMENTS.has(userMatch[1])) {
    const [, encodedId, sub] = userMatch;
    if (!sub) return { kind: 'users.item', encodedId };
    if (sub === 'getMarkings') return { kind: 'users.getMarkings', encodedId };
    if (sub === 'profilePicture') return { kind: 'users.profilePicture', encodedId };
    if (sub === 'revokeAllTokens') return { kind: 'users.revokeAllTokens', encodedId };
    if (sub === 'groupMemberships') return { kind: 'users.groupMemberships', encodedId };
  }

  if (path === GROUPS_PATH) return { kind: 'groups.collection' };
  if (path === GROUPS_PATH + '/getBatch') return { kind: 'groups.getBatch' };
  if (path === GROUPS_PATH + '/listCurrent') return { kind: 'groups.listCurrent' };
  if (path === GROUPS_PATH + '/search') return { kind: 'groups.search' };

  const groupMatch = /^\/api\/v2\/admin\/groups\/([^/]+)(?:\/(groupMembers)(?:\/(add|remove))?)?$/.exec(path);
  if (groupMatch && !RESERVED_GROUP_SEGMENTS.has(groupMatch[1])) {
    const [, encodedId, sub, action] = groupMatch;
    if (!sub) return { kind: 'groups.item', encodedId };
    if (!action) return { kind: 'groups.members', encodedId };
    if (action === 'add') return { kind: 'groups.members.add', encodedId };
    if (action === 'remove') return { kind: 'groups.members.remove', encodedId };
  }

  return undefined;
}

export function adminUsersGroupsAllowedMethods(route: AdminUsersGroupsRoute): readonly string[] {
  switch (route.kind) {
    case 'users.list':
    case 'users.getCurrent':
    case 'users.getMarkings':
    case 'users.profilePicture':
    case 'users.groupMemberships':
    case 'groups.listCurrent':
    case 'groups.members':
      return ['GET'];
    case 'users.getBatch':
    case 'users.search':
    case 'users.revokeAllTokens':
    case 'groups.getBatch':
    case 'groups.search':
    case 'groups.members.add':
    case 'groups.members.remove':
      return ['POST'];
    case 'users.item':
      return ['GET', 'DELETE'];
    case 'groups.collection':
      return ['GET', 'POST'];
    case 'groups.item':
      return ['GET', 'PUT', 'DELETE'];
  }
}

export function adminUsersGroupsRequiredScopes(route: AdminUsersGroupsRoute, method: string): readonly string[] {
  switch (route.kind) {
    case 'groups.listCurrent':
      return [];
    case 'users.item':
      return method === 'DELETE' ? [ADMIN_WRITE_SCOPE] : [ADMIN_READ_SCOPE];
    case 'users.revokeAllTokens':
    case 'groups.members.add':
    case 'groups.members.remove':
      return [ADMIN_WRITE_SCOPE];
    case 'groups.collection':
      return method === 'POST' ? [ADMIN_WRITE_SCOPE] : [ADMIN_READ_SCOPE];
    case 'groups.item':
      return method === 'PUT' || method === 'DELETE' ? [ADMIN_WRITE_SCOPE] : [ADMIN_READ_SCOPE];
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

export function adminUsersGroupsPermissionError(
  route: AdminUsersGroupsRoute,
  method: string,
): { errorName: string; parameters: Record<string, unknown> } {
  const id = 'encodedId' in route ? safeDecodeId(route.encodedId) : undefined;
  switch (route.kind) {
    case 'users.getMarkings':
      return { errorName: 'GetMarkingsUserPermissionDenied', parameters: id !== undefined ? { userId: id } : {} };
    case 'users.profilePicture':
      return { errorName: 'GetProfilePictureOfUserPermissionDenied', parameters: id !== undefined ? { userId: id } : {} };
    case 'users.search':
      return { errorName: 'SearchUsersPermissionDenied', parameters: {} };
    case 'users.item':
      if (method === 'DELETE') {
        return { errorName: 'DeleteUserPermissionDenied', parameters: id !== undefined ? { userId: id } : {} };
      }
      return { errorName: 'PermissionDenied', parameters: {} };
    case 'users.revokeAllTokens':
      return { errorName: 'RevokeAllTokensUserPermissionDenied', parameters: id !== undefined ? { userId: id } : {} };
    case 'groups.collection':
      if (method === 'POST') return { errorName: 'CreateGroupPermissionDenied', parameters: {} };
      return { errorName: 'PermissionDenied', parameters: {} };
    case 'groups.item':
      if (method === 'PUT') return { errorName: 'ReplaceGroupPermissionDenied', parameters: id !== undefined ? { groupId: id } : {} };
      if (method === 'DELETE') return { errorName: 'DeleteGroupPermissionDenied', parameters: id !== undefined ? { groupId: id } : {} };
      return { errorName: 'PermissionDenied', parameters: {} };
    case 'groups.listCurrent':
      return { errorName: 'ListCurrentGroupsPermissionDenied', parameters: {} };
    case 'groups.search':
      return { errorName: 'SearchGroupsPermissionDenied', parameters: {} };
    case 'groups.members':
      return { errorName: 'ListGroupMembersPermissionDenied', parameters: id !== undefined ? { groupId: id } : {} };
    case 'groups.members.add':
      return { errorName: 'AddGroupMembersPermissionDenied', parameters: id !== undefined ? { groupId: id } : {} };
    case 'groups.members.remove':
      return { errorName: 'RemoveGroupMembersPermissionDenied', parameters: id !== undefined ? { groupId: id } : {} };
    default:
      return { errorName: 'PermissionDenied', parameters: {} };
  }
}

export function adminUsersGroupsOperationPath(route: AdminUsersGroupsRoute): string | undefined {
  switch (route.kind) {
    case 'users.item':
      return '/api/v2/admin/users/{userId}';
    case 'users.getMarkings':
      return '/api/v2/admin/users/{userId}/getMarkings';
    case 'users.profilePicture':
      return '/api/v2/admin/users/{userId}/profilePicture';
    case 'users.revokeAllTokens':
      return '/api/v2/admin/users/{userId}/revokeAllTokens';
    case 'users.groupMemberships':
      return '/api/v2/admin/users/{userId}/groupMemberships';
    case 'groups.item':
      return '/api/v2/admin/groups/{groupId}';
    case 'groups.members':
      return '/api/v2/admin/groups/{groupId}/groupMembers';
    case 'groups.members.add':
      return '/api/v2/admin/groups/{groupId}/groupMembers/add';
    case 'groups.members.remove':
      return '/api/v2/admin/groups/{groupId}/groupMembers/remove';
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// Directory parsing & normalization
// ---------------------------------------------------------------------------

function asRecord(value: unknown, label = 'Invalid directory record'): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label);
  return value as Record<string, unknown>;
}

function asNonempty(value: unknown, label = 'Invalid directory identifier'): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(label);
  return value;
}

function asStringArray(value: unknown, label = 'Invalid directory string list'): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new Error(label);
  return [...value];
}

function asAttributes(value: unknown): Record<string, string[]> {
  const row = asRecord(value, 'Invalid attributes map');
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = asStringArray(v);
  }
  return out;
}

function asUserStatus(value: unknown): AdminUserStatus {
  if (value !== 'ACTIVE' && value !== 'DELETED') throw new Error('Invalid directory user status');
  return value;
}

function parseUserEntry(input: unknown): InternalUserEntry {
  const row = asRecord(input);
  const profile = asRecord(row.profile);
  const attributes = asAttributes(profile.attributes);
  const user: AdminUser = {
    id: asNonempty(profile.id),
    username: asNonempty(profile.username),
    realm: asNonempty(profile.realm),
    status: asUserStatus(profile.status),
    attributes,
  };
  for (const field of ['givenName', 'familyName', 'email', 'organization'] as const) {
    const val = profile[field];
    if (val === undefined) continue;
    if (typeof val !== 'string') throw new Error('Invalid directory user field');
    user[field] = val;
  }
  const markings = row.markings === undefined ? undefined : asStringArray(row.markings).map(item => asNonempty(item));
  let profilePicture: InternalUserEntry['profilePicture'];
  if (row.profilePicture !== undefined && row.profilePicture !== null) {
    const pic = asRecord(row.profilePicture);
    const contentType = pic.contentType === undefined ? 'application/octet-stream' : asNonempty(pic.contentType);
    if (pic.invalid === true) {
      profilePicture = { contentType, invalid: true };
    } else {
      const b64 = asNonempty(pic.dataBase64);
      profilePicture = { bytes: Uint8Array.from(Buffer.from(b64, 'base64')), contentType };
    }
  }
  const providerId = row.providerId === undefined ? undefined : asNonempty(row.providerId);
  return { user, markings, profilePicture, revokedCount: 0, ...(providerId !== undefined ? { providerId } : {}) };
}

function parseGroupEntry(input: unknown): InternalGroupEntry {
  const row = asRecord(input);
  const id = asNonempty(row.id);
  const name = asNonempty(row.name);
  const realm = asNonempty(row.realm);
  const organizations = asStringArray(row.organizations).map(org => asNonempty(org));
  const attributes = asAttributes(row.attributes);
  const group: AdminGroup = { id, name, realm, organizations, attributes };
  if (row.description !== undefined) {
    if (typeof row.description !== 'string') throw new Error('Invalid group description');
    group.description = row.description;
  }
  const members = new Map<string, AdminGroupMember>();
  if (row.members !== undefined) {
    if (!Array.isArray(row.members)) throw new Error('Invalid group members');
    for (const item of row.members) {
      const m = asRecord(item);
      const principalType = m.principalType;
      if (principalType !== 'USER' && principalType !== 'GROUP') throw new Error('Invalid principalType');
      const principalId = asNonempty(m.principalId);
      const member: AdminGroupMember = { principalType, principalId };
      if (m.expiration !== undefined) {
        if (typeof m.expiration !== 'string' || !Number.isFinite(Date.parse(m.expiration))) {
          throw new Error('Invalid member expiration');
        }
        member.expiration = m.expiration;
      }
      members.set(principalId, member);
    }
  }
  let expirationPolicy: AdminGroupExpirationPolicy | undefined;
  if (row.expirationPolicy !== undefined) {
    const ep = asRecord(row.expirationPolicy);
    expirationPolicy = {};
    if (ep.maximumValue !== undefined) {
      if (typeof ep.maximumValue !== 'string' || !Number.isFinite(Date.parse(ep.maximumValue))) {
        throw new Error('Invalid expirationPolicy.maximumValue');
      }
      expirationPolicy.maximumValue = ep.maximumValue;
    }
    if (ep.maximumDuration !== undefined) {
      if (typeof ep.maximumDuration !== 'number' || !Number.isInteger(ep.maximumDuration) || ep.maximumDuration < 0) {
        throw new Error('Invalid expirationPolicy.maximumDuration');
      }
      expirationPolicy.maximumDuration = ep.maximumDuration;
    }
  }
  const providerId = row.providerId === undefined ? undefined : asNonempty(row.providerId);
  return { group, members, expirationPolicy, ...(providerId !== undefined ? { providerId } : {}) };
}

export function getAdminPrincipalKey(principal: AdminPrincipal): string {
  return JSON.stringify([principal.issuer, principal.subject, principal.clientId]);
}

function principalKey(principal: AdminPrincipal): string {
  return getAdminPrincipalKey(principal);
}

function buildRuntimeState(configInput: unknown, revision: string, requireReaders: boolean): AdminRuntimeState {
  const config = asRecord(configInput);
  if (!Array.isArray(config.users)) throw new Error('Invalid directory users');
  if (requireReaders && !Array.isArray(config.readers)) throw new Error('Invalid directory readers');
  if (config.readers !== undefined && !Array.isArray(config.readers)) throw new Error('Invalid directory readers');

  const users = new Map<string, InternalUserEntry>();
  for (const row of config.users) {
    const entry = parseUserEntry(row);
    if (users.has(entry.user.id)) throw new Error('Duplicate directory user');
    users.set(entry.user.id, entry);
  }

  const groups = new Map<string, InternalGroupEntry>();
  if (config.groups !== undefined) {
    if (!Array.isArray(config.groups)) throw new Error('Invalid directory groups');
    for (const row of config.groups) {
      const entry = parseGroupEntry(row);
      if (groups.has(entry.group.id)) throw new Error('Duplicate directory group');
      groups.set(entry.group.id, entry);
    }
  }

  const readers = new Map<string, InternalReader>();
  for (const input of (config.readers as unknown[] | undefined) ?? []) {
    const row = asRecord(input);
    const key = principalKey({
      issuer: asNonempty(row.issuer),
      subject: asNonempty(row.subject),
      clientId: asNonempty(row.clientId),
    });
    const currentUserId = row.currentUserId === undefined ? undefined : asNonempty(row.currentUserId);
    const visibleUsers = asStringArray(row.users);
    const markingUsers = asStringArray(row.markingUsers);
    if (
      readers.has(key)
      || (currentUserId !== undefined && !users.has(currentUserId))
      || visibleUsers.some(id => !users.has(id))
      || markingUsers.some(id => users.get(id)?.markings === undefined)
    ) {
      throw new Error('Invalid directory reader');
    }
    const markingCategories = row.markingCategories === undefined
      ? undefined
      : new Set(asStringArray(row.markingCategories).map(item => asNonempty(item)));
    if (row.cbac !== undefined && typeof row.cbac !== 'boolean') throw new Error('Invalid CBAC reader grant');
    const visibleGroups = row.groups === undefined ? [] : asStringArray(row.groups);
    if (visibleGroups.some(id => !groups.has(id))) throw new Error('Invalid directory reader group');
    const writableUsers = row.writableUsers === undefined ? [] : asStringArray(row.writableUsers);
    const writableGroups = row.writableGroups === undefined ? [] : asStringArray(row.writableGroups);
    const profilePictureDeniedUsers = row.profilePictureDeniedUsers === undefined ? [] : asStringArray(row.profilePictureDeniedUsers);
    const groupMembersDenied = row.groupMembersDenied === undefined ? [] : asStringArray(row.groupMembersDenied);
    const writableMarkingCategories = row.writableMarkingCategories === undefined ? [] : asStringArray(row.writableMarkingCategories);
    const writableMarkings = row.writableMarkings === undefined ? [] : asStringArray(row.writableMarkings);
    const markingMembersDenied = row.markingMembersDenied === undefined ? [] : asStringArray(row.markingMembersDenied);
    const markingRoleAssignmentsDenied = row.markingRoleAssignmentsDenied === undefined ? [] : asStringArray(row.markingRoleAssignmentsDenied);
    const visibleOrganizations = row.organizations === undefined ? [] : asStringArray(row.organizations);
    const writableOrganizations = row.writableOrganizations === undefined ? [] : asStringArray(row.writableOrganizations);
    const availableRolesDeniedOrganizations = row.availableRolesDeniedOrganizations === undefined ? [] : asStringArray(row.availableRolesDeniedOrganizations);
    const guestMembersDeniedOrganizations = row.guestMembersDeniedOrganizations === undefined ? [] : asStringArray(row.guestMembersDeniedOrganizations);
    const roleAssignmentsDeniedOrganizations = row.roleAssignmentsDeniedOrganizations === undefined ? [] : asStringArray(row.roleAssignmentsDeniedOrganizations);
    const visibleRoles = row.roles === undefined ? [] : asStringArray(row.roles);
    const visibleEnrollments = row.enrollments === undefined ? [] : asStringArray(row.enrollments);
    const writableEnrollments = row.writableEnrollments === undefined ? [] : asStringArray(row.writableEnrollments);
    const roleAssignmentsDeniedEnrollments = row.roleAssignmentsDeniedEnrollments === undefined ? [] : asStringArray(row.roleAssignmentsDeniedEnrollments);
    const hostsDeniedEnrollments = row.hostsDeniedEnrollments === undefined ? [] : asStringArray(row.hostsDeniedEnrollments);
    const visibleAuthProviders = row.authProviders === undefined ? [] : asStringArray(row.authProviders);
    const writableAuthProviders = row.writableAuthProviders === undefined ? [] : asStringArray(row.writableAuthProviders);
    const providerInfoDeniedUsers = row.providerInfoDeniedUsers === undefined ? [] : asStringArray(row.providerInfoDeniedUsers);
    const providerInfoDeniedGroups = row.providerInfoDeniedGroups === undefined ? [] : asStringArray(row.providerInfoDeniedGroups);
    const writableUserProviderInfos = row.writableUserProviderInfos === undefined ? [] : asStringArray(row.writableUserProviderInfos);
    const writableGroupProviderInfos = row.writableGroupProviderInfos === undefined ? [] : asStringArray(row.writableGroupProviderInfos);
    const cbacDeniedResources = row.cbacDeniedResources === undefined ? [] : asStringArray(row.cbacDeniedResources);
    readers.set(key, {
      currentUserId,
      users: new Set(visibleUsers),
      markingUsers: new Set(markingUsers),
      markingCategories,
      cbac: row.cbac === true,
      groups: new Set(visibleGroups),
      allGroups: row.allGroups === true,
      manageUsers: row.manageUsers === true,
      manageGroups: row.manageGroups === true,
      writableUsers: new Set(writableUsers),
      writableGroups: new Set(writableGroups),
      profilePictureDeniedUsers: new Set(profilePictureDeniedUsers),
      groupMembersDenied: new Set(groupMembersDenied),
      manageMarkingCategories: row.manageMarkingCategories === true,
      manageMarkings: row.manageMarkings === true,
      writableMarkingCategories: new Set(writableMarkingCategories),
      writableMarkings: new Set(writableMarkings),
      markingMembersDenied: new Set(markingMembersDenied),
      markingRoleAssignmentsDenied: new Set(markingRoleAssignmentsDenied),
      organizations: new Set(visibleOrganizations),
      allOrganizations: row.allOrganizations === true,
      manageOrganizations: row.manageOrganizations === true,
      writableOrganizations: new Set(writableOrganizations),
      availableRolesDeniedOrganizations: new Set(availableRolesDeniedOrganizations),
      guestMembersDeniedOrganizations: new Set(guestMembersDeniedOrganizations),
      roleAssignmentsDeniedOrganizations: new Set(roleAssignmentsDeniedOrganizations),
      roles: new Set(visibleRoles),
      allRoles: row.allRoles === true,
      enrollments: new Set(visibleEnrollments),
      allEnrollments: row.allEnrollments === true,
      manageEnrollments: row.manageEnrollments === true,
      writableEnrollments: new Set(writableEnrollments),
      getCurrentEnrollmentDenied: row.getCurrentEnrollmentDenied === true,
      roleAssignmentsDeniedEnrollments: new Set(roleAssignmentsDeniedEnrollments),
      hostsDeniedEnrollments: new Set(hostsDeniedEnrollments),
      authProviders: new Set(visibleAuthProviders),
      allAuthProviders: row.allAuthProviders === true,
      writableAuthProviders: new Set(writableAuthProviders),
      providerInfoDeniedUsers: new Set(providerInfoDeniedUsers),
      providerInfoDeniedGroups: new Set(providerInfoDeniedGroups),
      writableUserProviderInfos: new Set(writableUserProviderInfos),
      writableGroupProviderInfos: new Set(writableGroupProviderInfos),
      cbacDeniedResources: new Set(cbacDeniedResources),
    });
  }

  const defaultRealm = typeof config.defaultRealm === 'string' && config.defaultRealm.trim()
    ? config.defaultRealm
    : (users.values().next().value?.user.realm ?? groups.values().next().value?.group.realm ?? 'palantir-internal-realm');
  let defaultCurrentUserId: string | undefined;
  if (config.currentUserId !== undefined) {
    defaultCurrentUserId = asNonempty(config.currentUserId);
  } else if (readers.size > 0) {
    defaultCurrentUserId = readers.values().next().value?.currentUserId;
  } else {
    for (const entry of users.values()) {
      if (entry.user.status === 'ACTIVE') {
        defaultCurrentUserId = entry.user.id;
        break;
      }
    }
  }

  return {
    revision,
    mutationVersion: 0,
    nextGroupSeq: 1,
    nextPreregUserSeq: 1,
    nextPreregGroupSeq: 1,
    defaultRealm,
    defaultCurrentUserId,
    users,
    groups,
    readers,
    rawMarkingDirectory: config.markingDirectory,
    rawOrganizationDirectory: config.organizationDirectory,
    rawEnrollmentDirectory: config.enrollmentDirectory,
  };
}

export function createAdminUsersGroupsStore(config: AdminDirectoryConfig): AdminUsersGroupsStore {
  const serialized = JSON.stringify(config);
  const revision = createHash('sha256').update(serialized).digest('base64url');
  return { state: buildRuntimeState(config, revision, false) };
}

function loadWorkerRuntimeState(raw: unknown): AdminRuntimeState {
  if (typeof raw !== 'string') throw new StoreError(503, 'UNAVAILABLE', 'AdminApiUnavailable');
  const revision = createHash('sha256').update(raw).digest('base64url');
  const cached = workerStateCache.get(revision);
  if (cached) {
    // Refresh LRU order.
    workerStateCache.delete(revision);
    workerStateCache.set(revision, cached);
    return cached;
  }
  let state: AdminRuntimeState;
  try {
    state = buildRuntimeState(JSON.parse(raw), revision, true);
  } catch {
    throw new StoreError(503, 'UNAVAILABLE', 'AdminApiUnavailable');
  }
  if (workerStateCache.size >= MAX_CACHED_WORKER_STATES) {
    const oldest = workerStateCache.keys().next().value;
    if (oldest !== undefined) workerStateCache.delete(oldest);
  }
  workerStateCache.set(revision, state);
  return state;
}

// ---------------------------------------------------------------------------
// Request validation & error helpers
// ---------------------------------------------------------------------------

function cloneUser(user: AdminUser): AdminUser {
  const attributes: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(user.attributes)) attributes[k] = [...v];
  const out: AdminUser = {
    id: user.id,
    username: user.username,
    realm: user.realm,
    status: user.status,
    attributes,
  };
  if (user.givenName !== undefined) out.givenName = user.givenName;
  if (user.familyName !== undefined) out.familyName = user.familyName;
  if (user.email !== undefined) out.email = user.email;
  if (user.organization !== undefined) out.organization = user.organization;
  return out;
}

function cloneGroup(group: AdminGroup): AdminGroup {
  const attributes: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(group.attributes)) attributes[k] = [...v];
  const out: AdminGroup = {
    id: group.id,
    name: group.name,
    realm: group.realm,
    organizations: [...group.organizations],
    attributes,
  };
  if (group.description !== undefined) out.description = group.description;
  return out;
}

function decodePathId(encoded: string, errorName: string): string {
  try {
    const decoded = decodeURIComponent(encoded);
    if (!decoded.trim() || /[\x00-\x1f\x7f]/.test(decoded)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', errorName);
    }
    return decoded;
  } catch (err) {
    if (err instanceof StoreError) throw err;
    throw new StoreError(400, 'INVALID_ARGUMENT', errorName);
  }
}

function userNotFound(userId?: string): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'UserNotFound', userId === undefined ? {} : { userId });
}

function groupNotFound(groupId: string): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'GroupNotFound', { groupId });
}

function requestedStatus(raw: string | null): AdminUserStatus {
  if (raw === null || raw === 'ACTIVE') return 'ACTIVE';
  if (raw === 'DELETED') return 'DELETED';
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidUserStatus');
}

function requireUserStatus(user: AdminUser, status: AdminUserStatus): AdminUser {
  if (user.status === status) return cloneUser(user);
  throw new StoreError(
    400,
    'INVALID_ARGUMENT',
    user.status === 'DELETED' ? 'UserDeleted' : 'UserIsActive',
    { principalId: user.id },
  );
}

function parseBoolParam(url: URL, name: string): boolean {
  const values = url.searchParams.getAll(name);
  if (values.length === 0) return false;
  if (values.length > 1) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument', { parameter: name });
  if (values[0] === 'true') return true;
  if (values[0] === 'false') return false;
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument', { parameter: name });
}

function requirePreview(url: URL): void {
  const values = url.searchParams.getAll('preview');
  if (values.length !== 1 || values[0] !== 'true') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
  }
}

function parseAdminPageSize(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'string') {
    if (!/^-?\d+$/.test(raw)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize', { pageSize: raw });
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > MAX_ADMIN_PAGE_SIZE) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize', { pageSize: raw });
    }
    return n;
  }
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 1 || raw > MAX_ADMIN_PAGE_SIZE) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize', { pageSize: raw });
    }
    return raw;
  }
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize', { pageSize: raw });
}

async function readJsonBody(io: AdminRequestIO): Promise<unknown> {
  const media = io.contentType?.split(';')[0].trim().toLowerCase();
  if (media !== undefined && media !== '' && media !== 'application/json') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
  const bytes = await io.body(MAX_ADMIN_BODY_BYTES);
  if (bytes === null) throw new StoreError(413, 'INVALID_ARGUMENT', 'RequestBodyTooLarge');
  if (bytes.byteLength === 0) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
}

function parseAttributesInput(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidGroupAttributes');
  }
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!k.trim() || !Array.isArray(v) || v.some(item => typeof item !== 'string')) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidGroupAttributes');
    }
    out[k] = [...(v as string[])];
  }
  return out;
}

function parseGroupPayload(body: unknown): {
  name: string;
  organizations: string[];
  description?: string;
  attributes: Record<string, string[]>;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
  const row = body as Record<string, unknown>;
  if (typeof row.name !== 'string' || !row.name.trim() || /[\x00-\x1f\x7f]/.test(row.name)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidGroupName');
  }
  if (!Array.isArray(row.organizations) || row.organizations.length === 0) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidGroupOrganizations');
  }
  const organizations: string[] = [];
  const seenOrgs = new Set<string>();
  for (const org of row.organizations) {
    if (typeof org !== 'string' || !ORG_RID_RE.test(org)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidGroupOrganizations');
    }
    if (!seenOrgs.has(org)) {
      seenOrgs.add(org);
      organizations.push(org);
    }
  }
  let description: string | undefined;
  if (row.description !== undefined) {
    if (typeof row.description !== 'string') {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidGroupDescription');
    }
    description = row.description;
  }
  const attributes = parseAttributesInput(row.attributes);
  return { name: row.name, organizations, description, attributes };
}

function equalStringArrays(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function validateMultipassAttributesOnCreate(attributes: Record<string, string[]>): void {
  const disallowed = Object.keys(attributes).filter(key => key.startsWith('multipass:')).sort();
  if (disallowed.length > 0) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'AttributesNotEditable', { attributeNames: disallowed });
  }
}

function validateMultipassAttributesOnReplace(
  existing: Record<string, string[]>,
  incoming: Record<string, string[]>,
): void {
  const allMultipassKeys = new Set([
    ...Object.keys(existing).filter(k => k.startsWith('multipass:')),
    ...Object.keys(incoming).filter(k => k.startsWith('multipass:')),
  ]);
  const changed: string[] = [];
  for (const key of allMultipassKeys) {
    if (!equalStringArrays(existing[key], incoming[key])) changed.push(key);
  }
  if (changed.length > 0) {
    changed.sort();
    throw new StoreError(400, 'INVALID_ARGUMENT', 'AttributesNotEditable', { attributeNames: changed });
  }
}

function parseSearchRequest(body: unknown): { query: string; pageSize?: number; pageToken?: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
  const row = body as Record<string, unknown>;
  const where = row.where;
  if (!where || typeof where !== 'object' || Array.isArray(where)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSearchFilter');
  }
  const filter = where as Record<string, unknown>;
  if (filter.type !== 'queryString' || typeof filter.value !== 'string') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSearchFilter');
  }
  const pageSize = parseAdminPageSize(row.pageSize);
  let pageToken: string | undefined;
  if (row.pageToken !== undefined) {
    if (typeof row.pageToken !== 'string') throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageToken');
    pageToken = row.pageToken;
  }
  return { query: filter.value, pageSize, pageToken };
}

function parsePrincipalIdsBody(body: unknown): { principalIds: string[]; expiration?: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
  const row = body as Record<string, unknown>;
  if (!Array.isArray(row.principalIds) || row.principalIds.length === 0) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPrincipalIds');
  }
  const principalIds: string[] = [];
  for (const item of row.principalIds) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPrincipalIds');
    }
    principalIds.push(item);
  }
  let expiration: string | undefined;
  if (row.expiration !== undefined) {
    if (typeof row.expiration !== 'string' || !Number.isFinite(Date.parse(row.expiration))) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidGroupMembershipExpiration', {
        groupId: null,
        earliestExpiration: null,
        maximumDuration: null,
        maximumValue: null,
      });
    }
    expiration = row.expiration;
  }
  return { principalIds, expiration };
}

// ---------------------------------------------------------------------------
// Graph traversal helpers (cycle-safe)
// ---------------------------------------------------------------------------

function wouldCreateGroupCycle(state: AdminRuntimeState, targetGroupId: string, candidateGroupId: string): boolean {
  if (targetGroupId === candidateGroupId) return true;
  // Check if targetGroupId is reachable as a descendant of candidateGroupId.
  const visited = new Set<string>([candidateGroupId]);
  const queue = [candidateGroupId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const entry = state.groups.get(current);
    if (!entry) continue;
    for (const member of entry.members.values()) {
      if (member.principalType !== 'GROUP') continue;
      if (member.principalId === targetGroupId) return true;
      if (!visited.has(member.principalId)) {
        visited.add(member.principalId);
        queue.push(member.principalId);
      }
    }
  }
  return false;
}

export function resolveAdminRuntimeState(rawOrStore: unknown): AdminRuntimeState {
  const isStore = Boolean(
    rawOrStore && typeof rawOrStore === 'object' && 'state' in (rawOrStore as Record<string, unknown>),
  );
  return isStore
    ? (rawOrStore as AdminUsersGroupsStore).state
    : loadWorkerRuntimeState(rawOrStore);
}

export function collectGroupMembers(
  state: AdminRuntimeState,
  groupId: string,
  transitive: boolean,
  includeExpirations: boolean,
): AdminGroupMember[] {
  const root = state.groups.get(groupId)!;
  if (!transitive) {
    return [...root.members.values()]
      .map(m => (includeExpirations && m.expiration !== undefined
        ? { principalType: m.principalType, principalId: m.principalId, expiration: m.expiration }
        : { principalType: m.principalType, principalId: m.principalId }))
      .sort((a, b) => a.principalType.localeCompare(b.principalType) || a.principalId.localeCompare(b.principalId));
  }
  const visitedGroups = new Set<string>([groupId]);
  const collected = new Map<string, AdminGroupMember>();
  const queue = [groupId];
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const entry = state.groups.get(currentId);
    if (!entry) continue;
    for (const member of entry.members.values()) {
      const key = `${member.principalType}:${member.principalId}`;
      if (!collected.has(key)) {
        collected.set(key, { principalType: member.principalType, principalId: member.principalId });
      }
      if (member.principalType === 'GROUP' && !visitedGroups.has(member.principalId)) {
        visitedGroups.add(member.principalId);
        queue.push(member.principalId);
      }
    }
  }
  return [...collected.values()].sort(
    (a, b) => a.principalType.localeCompare(b.principalType) || a.principalId.localeCompare(b.principalId),
  );
}

export function collectUserGroupIds(state: AdminRuntimeState, userId: string, transitive: boolean): string[] {
  const direct: string[] = [];
  for (const [gid, entry] of state.groups) {
    const m = entry.members.get(userId);
    if (m && m.principalType === 'USER') direct.push(gid);
  }
  if (!transitive) return direct.sort();

  // Reverse traversal: find all groups containing any already-reached groupId as a GROUP member.
  const reached = new Set<string>(direct);
  const queue = [...direct];
  while (queue.length > 0) {
    const childGroupId = queue.shift()!;
    for (const [parentGroupId, entry] of state.groups) {
      if (reached.has(parentGroupId)) continue;
      const m = entry.members.get(childGroupId);
      if (m && m.principalType === 'GROUP') {
        reached.add(parentGroupId);
        queue.push(parentGroupId);
      }
    }
  }
  return [...reached].sort();
}

// ---------------------------------------------------------------------------
// Access control helpers
// ---------------------------------------------------------------------------

interface AccessContext {
  state: AdminRuntimeState;
  reader?: InternalReader;
  tokenScopeKey: string;
}

function resolveAccess(
  route: AdminUsersGroupsRoute,
  method: string,
  rawOrStore: unknown,
  principal?: AdminPrincipal,
): AccessContext {
  const isStore = Boolean(
    rawOrStore && typeof rawOrStore === 'object' && 'state' in (rawOrStore as Record<string, unknown>),
  );
  const state = isStore
    ? (rawOrStore as AdminUsersGroupsStore).state
    : loadWorkerRuntimeState(rawOrStore);

  if (!principal) {
    return { state, reader: undefined, tokenScopeKey: 'local' };
  }
  const key = principalKey(principal);
  const reader = state.readers.get(key);
  if (!reader) {
    const denied = adminUsersGroupsPermissionError(route, method);
    throw new StoreError(403, 'PERMISSION_DENIED', denied.errorName, denied.parameters);
  }
  return { state, reader, tokenScopeKey: key };
}

function canSeeUser(ctx: AccessContext, userId: string): boolean {
  if (!ctx.state.users.has(userId)) return false;
  return !ctx.reader || ctx.reader.users.has(userId);
}

function canWriteUser(ctx: AccessContext, userId: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageUsers || ctx.reader.writableUsers.has(userId);
}

function canSeeGroup(ctx: AccessContext, groupId: string): boolean {
  if (!ctx.state.groups.has(groupId)) return false;
  return !ctx.reader || ctx.reader.allGroups || ctx.reader.groups.has(groupId);
}

function canCreateGroup(ctx: AccessContext): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageGroups;
}

function canWriteGroup(ctx: AccessContext, groupId: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageGroups || ctx.reader.writableGroups.has(groupId);
}

function visibleUserIds(ctx: AccessContext): string[] {
  const ids = ctx.reader
    ? [...ctx.reader.users].filter(id => ctx.state.users.has(id))
    : [...ctx.state.users.keys()];
  return ids.sort();
}

function visibleGroupIds(ctx: AccessContext): string[] {
  const ids = ctx.reader && !ctx.reader.allGroups
    ? [...ctx.reader.groups].filter(id => ctx.state.groups.has(id))
    : [...ctx.state.groups.keys()];
  return ids.sort();
}

function matchesUserQuery(user: AdminUser, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const candidates = [
    user.username,
    user.givenName ?? '',
    user.familyName ?? '',
    `${user.givenName ?? ''} ${user.familyName ?? ''}`.trim(),
  ];
  return candidates.some(field => field.toLowerCase().startsWith(needle));
}

function matchesGroupQuery(group: AdminGroup, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return group.name.toLowerCase().startsWith(needle);
}

function allocateGroupId(state: AdminRuntimeState): string {
  while (true) {
    const seq = state.nextGroupSeq++;
    const candidate = `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
    if (!state.groups.has(candidate)) return candidate;
  }
}

// ---------------------------------------------------------------------------
// Main request handler (21 operations across Users / Groups / Members / Memberships)
// ---------------------------------------------------------------------------

export async function handleAdminUsersGroupsRequest(
  route: AdminUsersGroupsRoute,
  method: string,
  url: URL,
  io: AdminRequestIO,
  rawOrStore: unknown,
  principal?: AdminPrincipal,
): Promise<AdminUsersGroupsResult> {
  const ctx = resolveAccess(route, method, rawOrStore, principal);
  const { state, reader, tokenScopeKey } = ctx;
  const versionStamp = `${state.revision}:${state.mutationVersion}`;

  switch (route.kind) {
    // -------------------- Users (9 ops) --------------------
    case 'users.getCurrent': {
      const currentId = reader ? reader.currentUserId : state.defaultCurrentUserId;
      const entry = currentId ? state.users.get(currentId) : undefined;
      if (!entry) throw userNotFound();
      return { kind: 'json', body: requireUserStatus(entry.user, 'ACTIVE') };
    }

    case 'users.list': {
      const status = requestedStatus(url.searchParams.get('include'));
      const size = url.searchParams.get('pageSize');
      const visible = visibleUserIds(ctx)
        .map(id => cloneUser(state.users.get(id)!.user))
        .filter(u => u.status === status);
      return {
        kind: 'json',
        body: page(visible, size, url.searchParams.get('pageToken'), ['admin-users', versionStamp, tokenScopeKey, status, size]),
      };
    }

    case 'users.getBatch': {
      const body = await readJsonBody(io);
      if (!Array.isArray(body)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
      if (body.length > MAX_BATCH_SIZE) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'BatchSizeExceeded', {
          maximumBatchSize: MAX_BATCH_SIZE,
          providedBatchSize: body.length,
        });
      }
      const data: Record<string, AdminUser> = {};
      for (const item of body) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
        }
        const elem = item as Record<string, unknown>;
        if (typeof elem.userId !== 'string' || !elem.userId.trim()) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidUserId');
        }
        const expectedStatus = elem.status === undefined
          ? 'ACTIVE'
          : (elem.status === 'ACTIVE' || elem.status === 'DELETED' ? elem.status : (() => {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidUserStatus');
          })());
        if (!canSeeUser(ctx, elem.userId)) continue;
        const entry = state.users.get(elem.userId)!;
        if (entry.user.status !== expectedStatus) continue;
        data[elem.userId] = cloneUser(entry.user);
      }
      return { kind: 'json', body: { data } };
    }

    case 'users.search': {
      const { query, pageSize, pageToken } = parseSearchRequest(await readJsonBody(io));
      const matched = visibleUserIds(ctx)
        .map(id => state.users.get(id)!.user)
        .filter(u => u.status === 'ACTIVE' && matchesUserQuery(u, query))
        .map(cloneUser);
      return {
        kind: 'json',
        body: page(matched, pageSize, pageToken, ['admin-users-search', versionStamp, tokenScopeKey, query.trim().toLowerCase(), pageSize ?? null]),
      };
    }

    case 'users.item': {
      const id = decodePathId(route.encodedId, 'InvalidUserId');
      if (method === 'DELETE') {
        if (!canWriteUser(ctx, id)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'DeleteUserPermissionDenied', { userId: id });
        }
        if (!canSeeUser(ctx, id)) throw userNotFound(id);
        const entry = state.users.get(id)!;
        if (entry.user.status === 'DELETED') {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'UserDeleted', { principalId: entry.user.id });
        }
        entry.user.status = 'DELETED';
        // Remove deleted user from group memberships and marking memberships.
        for (const groupEntry of state.groups.values()) {
          const member = groupEntry.members.get(id);
          if (member && member.principalType === 'USER') groupEntry.members.delete(id);
        }
        state.markingRuntime?.onPrincipalDeleted('USER', id);
        state.organizationRuntime?.onPrincipalDeleted('USER', id);
        state.enrollmentRuntime?.onPrincipalDeleted('USER', id);
        state.mutationVersion++;
        return { kind: 'empty' };
      }
      // GET /api/v2/admin/users/{userId}
      if (!canSeeUser(ctx, id)) throw userNotFound(id);
      return { kind: 'json', body: requireUserStatus(state.users.get(id)!.user, requestedStatus(url.searchParams.get('status'))) };
    }

    case 'users.getMarkings': {
      const id = decodePathId(route.encodedId, 'InvalidUserId');
      if (reader) {
        if (!reader.markingUsers.has(id)) {
          if (reader.users.has(id)) {
            throw new StoreError(403, 'PERMISSION_DENIED', 'GetMarkingsUserPermissionDenied', { userId: id });
          }
          throw userNotFound(id);
        }
      } else if (!state.users.has(id)) {
        throw userNotFound(id);
      }
      const entry = state.users.get(id)!;
      requireUserStatus(entry.user, 'ACTIVE');
      let view: string[];
      if (state.rawMarkingDirectory !== undefined) {
        let runtime = state.markingRuntime;
        if (!runtime && markingRuntimeInitializer) {
          try {
            runtime = markingRuntimeInitializer(state);
          } catch {
            runtime = undefined;
          }
        }
        view = runtime
          ? runtime.getUserEffectiveMarkings(id, entry.markings)
          : [...(entry.markings ?? [])];
      } else {
        view = [...(entry.markings ?? [])];
      }
      return { kind: 'json', body: { view } };
    }

    case 'users.profilePicture': {
      const id = decodePathId(route.encodedId, 'InvalidUserId');
      if (!canSeeUser(ctx, id)) throw userNotFound(id);
      if (reader && reader.profilePictureDeniedUsers.has(id)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'GetProfilePictureOfUserPermissionDenied', { userId: id });
      }
      const entry = state.users.get(id)!;
      requireUserStatus(entry.user, 'ACTIVE');
      if (!entry.profilePicture) {
        throw new StoreError(404, 'NOT_FOUND', 'ProfilePictureNotFound', { userId: id });
      }
      if (entry.profilePicture.invalid || !entry.profilePicture.bytes) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidProfilePicture', { userId: id });
      }
      return {
        kind: 'binary',
        bytes: Uint8Array.from(entry.profilePicture.bytes),
        contentType: entry.profilePicture.contentType,
      };
    }

    case 'users.revokeAllTokens': {
      const id = decodePathId(route.encodedId, 'InvalidUserId');
      if (!canWriteUser(ctx, id)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'RevokeAllTokensUserPermissionDenied', { userId: id });
      }
      if (!canSeeUser(ctx, id)) throw userNotFound(id);
      const entry = state.users.get(id)!;
      requireUserStatus(entry.user, 'ACTIVE');
      entry.revokedCount++;
      state.mutationVersion++;
      return { kind: 'empty' };
    }

    // -------------------- GroupMemberships (1 op) --------------------
    case 'users.groupMemberships': {
      const id = decodePathId(route.encodedId, 'InvalidUserId');
      if (!canSeeUser(ctx, id)) throw userNotFound(id);
      const entry = state.users.get(id)!;
      requireUserStatus(entry.user, 'ACTIVE');
      const transitive = parseBoolParam(url, 'transitive');
      const pageSize = parseAdminPageSize(url.searchParams.get('pageSize'));
      const memberships: AdminGroupMembership[] = collectUserGroupIds(state, id, transitive)
        .filter(gid => canSeeGroup(ctx, gid))
        .map(groupId => ({ groupId }));
      return {
        kind: 'json',
        body: page(
          memberships,
          pageSize,
          url.searchParams.get('pageToken'),
          ['admin-user-memberships', versionStamp, tokenScopeKey, id, transitive, pageSize ?? null],
        ),
      };
    }

    // -------------------- Groups (8 ops) --------------------
    case 'groups.collection': {
      if (method === 'POST') {
        if (!canCreateGroup(ctx)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'CreateGroupPermissionDenied', {});
        }
        const payload = parseGroupPayload(await readJsonBody(io));
        validateMultipassAttributesOnCreate(payload.attributes);
        const lowered = payload.name.toLowerCase();
        for (const existing of state.groups.values()) {
          if (existing.group.name.toLowerCase() === lowered) {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'GroupNameAlreadyExists', { groupName: payload.name });
          }
        }
        const id = allocateGroupId(state);
        const group: AdminGroup = {
          id,
          name: payload.name,
          realm: state.defaultRealm,
          organizations: payload.organizations,
          attributes: payload.attributes,
          ...(payload.description !== undefined ? { description: payload.description } : {}),
        };
        state.groups.set(id, { group, members: new Map() });
        if (reader) {
          reader.groups.add(id);
          reader.writableGroups.add(id);
        }
        state.mutationVersion++;
        return { kind: 'json', body: cloneGroup(group) };
      }
      // GET /api/v2/admin/groups
      const pageSize = parseAdminPageSize(url.searchParams.get('pageSize'));
      const groups = visibleGroupIds(ctx).map(id => cloneGroup(state.groups.get(id)!.group));
      return {
        kind: 'json',
        body: page(groups, pageSize, url.searchParams.get('pageToken'), ['admin-groups', versionStamp, tokenScopeKey, pageSize ?? null]),
      };
    }

    case 'groups.getBatch': {
      const body = await readJsonBody(io);
      if (!Array.isArray(body)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
      if (body.length > MAX_BATCH_SIZE) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'BatchSizeExceeded', {
          maximumBatchSize: MAX_BATCH_SIZE,
          providedBatchSize: body.length,
        });
      }
      const data: Record<string, AdminGroup> = {};
      for (const item of body) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
        }
        const elem = item as Record<string, unknown>;
        if (typeof elem.groupId !== 'string' || !elem.groupId.trim()) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidGroupId');
        }
        if (!canSeeGroup(ctx, elem.groupId)) continue;
        data[elem.groupId] = cloneGroup(state.groups.get(elem.groupId)!.group);
      }
      return { kind: 'json', body: { data } };
    }

    case 'groups.listCurrent': {
      requirePreview(url);
      const currentId = reader ? reader.currentUserId : state.defaultCurrentUserId;
      const entry = currentId ? state.users.get(currentId) : undefined;
      if (!entry) throw userNotFound();
      requireUserStatus(entry.user, 'ACTIVE');
      const groupIds = collectUserGroupIds(state, entry.user.id, true);
      const data = groupIds.map(gid => cloneGroup(state.groups.get(gid)!.group));
      return { kind: 'json', body: { data } };
    }

    case 'groups.search': {
      const { query, pageSize, pageToken } = parseSearchRequest(await readJsonBody(io));
      const matched = visibleGroupIds(ctx)
        .map(id => state.groups.get(id)!.group)
        .filter(g => matchesGroupQuery(g, query))
        .map(cloneGroup);
      return {
        kind: 'json',
        body: page(matched, pageSize, pageToken, ['admin-groups-search', versionStamp, tokenScopeKey, query.trim().toLowerCase(), pageSize ?? null]),
      };
    }

    case 'groups.item': {
      const id = decodePathId(route.encodedId, 'InvalidGroupId');
      if (method === 'PUT') {
        if (!canWriteGroup(ctx, id)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'ReplaceGroupPermissionDenied', { groupId: id });
        }
        if (!canSeeGroup(ctx, id)) throw groupNotFound(id);
        const existingEntry = state.groups.get(id)!;
        const payload = parseGroupPayload(await readJsonBody(io));
        validateMultipassAttributesOnReplace(existingEntry.group.attributes, payload.attributes);
        const lowered = payload.name.toLowerCase();
        for (const [otherId, other] of state.groups) {
          if (otherId !== id && other.group.name.toLowerCase() === lowered) {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'GroupNameAlreadyExists', { groupName: payload.name });
          }
        }
        existingEntry.group = {
          id,
          name: payload.name,
          realm: existingEntry.group.realm,
          organizations: payload.organizations,
          attributes: payload.attributes,
          ...(payload.description !== undefined ? { description: payload.description } : {}),
        };
        state.mutationVersion++;
        return { kind: 'json', body: cloneGroup(existingEntry.group) };
      }
      if (method === 'DELETE') {
        if (!canWriteGroup(ctx, id)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'DeleteGroupPermissionDenied', { groupId: id });
        }
        if (!canSeeGroup(ctx, id)) throw groupNotFound(id);
        state.groups.delete(id);
        for (const other of state.groups.values()) {
          const member = other.members.get(id);
          if (member && member.principalType === 'GROUP') other.members.delete(id);
        }
        for (const r of state.readers.values()) {
          r.groups.delete(id);
          r.writableGroups.delete(id);
        }
        state.markingRuntime?.onPrincipalDeleted('GROUP', id);
        state.organizationRuntime?.onPrincipalDeleted('GROUP', id);
        state.enrollmentRuntime?.onPrincipalDeleted('GROUP', id);
        state.mutationVersion++;
        return { kind: 'empty' };
      }
      // GET /api/v2/admin/groups/{groupId}
      if (!canSeeGroup(ctx, id)) throw groupNotFound(id);
      return { kind: 'json', body: cloneGroup(state.groups.get(id)!.group) };
    }

    // -------------------- GroupMembers (3 ops) --------------------
    case 'groups.members': {
      const id = decodePathId(route.encodedId, 'InvalidGroupId');
      if (!canSeeGroup(ctx, id)) throw groupNotFound(id);
      if (reader && reader.groupMembersDenied.has(id)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'ListGroupMembersPermissionDenied', { groupId: id });
      }
      const transitive = parseBoolParam(url, 'transitive');
      const includeExpirations = parseBoolParam(url, 'includeExpirations');
      if (transitive && includeExpirations) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'ExpirationForTransitiveGroupMembersNotSupported');
      }
      const pageSize = parseAdminPageSize(url.searchParams.get('pageSize'));
      const members = collectGroupMembers(state, id, transitive, includeExpirations);
      return {
        kind: 'json',
        body: page(
          members,
          pageSize,
          url.searchParams.get('pageToken'),
          ['admin-group-members', versionStamp, tokenScopeKey, id, transitive, includeExpirations, pageSize ?? null],
        ),
      };
    }

    case 'groups.members.add': {
      const id = decodePathId(route.encodedId, 'InvalidGroupId');
      if (!canWriteGroup(ctx, id)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'AddGroupMembersPermissionDenied', { groupId: id });
      }
      if (!canSeeGroup(ctx, id)) throw groupNotFound(id);
      const groupEntry = state.groups.get(id)!;
      const { principalIds, expiration } = parsePrincipalIdsBody(await readJsonBody(io));
      if (expiration !== undefined && groupEntry.expirationPolicy?.maximumValue !== undefined) {
        if (Date.parse(expiration) > Date.parse(groupEntry.expirationPolicy.maximumValue)) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidGroupMembershipExpiration', {
            groupId: id,
            earliestExpiration: null,
            maximumDuration: groupEntry.expirationPolicy.maximumDuration ?? null,
            maximumValue: groupEntry.expirationPolicy.maximumValue,
          });
        }
      }
      // Validate all principals atomically before mutating.
      const resolved: AdminGroupMember[] = [];
      for (const principalId of principalIds) {
        const userEntry = state.users.get(principalId);
        if (userEntry && canSeeUser(ctx, principalId)) {
          if (userEntry.user.status === 'DELETED') {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'UserDeleted', { principalId });
          }
          resolved.push({
            principalType: 'USER',
            principalId,
            ...(expiration !== undefined ? { expiration } : {}),
          });
          continue;
        }
        const subGroup = state.groups.get(principalId);
        if (subGroup && canSeeGroup(ctx, principalId)) {
          if (wouldCreateGroupCycle(state, id, principalId)) {
            throw new StoreError(409, 'CONFLICT', 'GroupMembershipCycleConflict', { groupId: id, principalId });
          }
          resolved.push({
            principalType: 'GROUP',
            principalId,
            ...(expiration !== undefined ? { expiration } : {}),
          });
          continue;
        }
        throw new StoreError(404, 'NOT_FOUND', 'PrincipalNotFound', { principalId });
      }
      for (const member of resolved) {
        groupEntry.members.set(member.principalId, member);
      }
      state.mutationVersion++;
      return { kind: 'empty' };
    }

    case 'groups.members.remove': {
      const id = decodePathId(route.encodedId, 'InvalidGroupId');
      if (!canWriteGroup(ctx, id)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'RemoveGroupMembersPermissionDenied', { groupId: id });
      }
      if (!canSeeGroup(ctx, id)) throw groupNotFound(id);
      const groupEntry = state.groups.get(id)!;
      const { principalIds } = parsePrincipalIdsBody(await readJsonBody(io));
      for (const principalId of principalIds) {
        groupEntry.members.delete(principalId);
      }
      state.mutationVersion++;
      return { kind: 'empty' };
    }
  }
}
