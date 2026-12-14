// Foundry Admin v2 Markings, MarkingCategories, MarkingMembers,
// MarkingRoleAssignments & CBAC contract (@osdk/foundry.admin) shared by Node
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
  collectGroupMembers,
  collectUserGroupIds,
  getAdminPrincipalKey,
  registerMarkingRuntimeInitializer,
  resolveAdminRuntimeState,
  type AdminMarkingRuntimeHook,
  type AdminPrincipal,
  type AdminPrincipalType,
  type AdminRequestIO,
  type AdminRuntimeState,
  type InternalReader,
} from './admin-users-groups.mts';

export type MarkingCategoryType = 'CONJUNCTIVE' | 'DISJUNCTIVE';
export type MarkingType = 'MANDATORY' | 'CBAC';
export type MarkingProminence = 'COMMON' | 'UNCOMMON';
export type MarkingRole = 'ADMINISTER' | 'DECLASSIFY' | 'USE';
export type MarkingCategoryRole = 'ADMINISTER' | 'VIEW';
export type ClassificationBannerDisplayType = 'BANNER_LINE' | 'PORTION_MARKING';

export interface AdminMarkingCategory {
  id: string;
  name: string;
  description: string;
  categoryType: MarkingCategoryType;
  markingType: MarkingType;
  priority?: string;
  markings: string[];
  deleted: boolean;
  createdTime: string;
  createdBy?: string;
}

export interface AdminMarking {
  id: string;
  categoryId: string;
  name: string;
  description?: string;
  organization?: string;
  priority?: string;
  prominence?: MarkingProminence;
  deleted: boolean;
  createdTime: string;
  createdBy?: string;
}

export interface AdminMarkingMember {
  principalType: AdminPrincipalType;
  principalId: string;
}

export interface AdminMarkingRoleAssignment {
  principalType: AdminPrincipalType;
  principalId: string;
  role: MarkingRole;
}

export interface AdminMarkingCategoryPermissions {
  organizationRids: string[];
  roles: Array<{ role: MarkingCategoryRole; principalId: string }>;
  isPublic: boolean;
}

export type AdminMarkingRoute =
  | { kind: 'markings.collection' }
  | { kind: 'markings.getBatch' }
  | { kind: 'markings.canonicalize' }
  | { kind: 'markings.flatten' }
  | { kind: 'markings.parseClassifications' }
  | { kind: 'markings.item'; encodedId: string }
  | { kind: 'markings.members'; encodedId: string }
  | { kind: 'markings.members.add'; encodedId: string }
  | { kind: 'markings.members.remove'; encodedId: string }
  | { kind: 'markings.roleAssignments'; encodedId: string }
  | { kind: 'markings.roleAssignments.add'; encodedId: string }
  | { kind: 'markings.roleAssignments.remove'; encodedId: string }
  | { kind: 'categories.collection' }
  | { kind: 'categories.item'; encodedId: string }
  | { kind: 'cbac.banner' }
  | { kind: 'cbac.restrictions' };

export type AdminMarkingsResult =
  | { kind: 'json'; body: unknown }
  | { kind: 'empty' };

interface BannerGroup {
  categoryId: string;
  labels: Array<{ id: string; label: string }>;
  join: string;
  prefix: string;
  suffix: string;
}

interface BannerStyle {
  whenAll: string[];
  textColor: string;
  backgroundColors: string[];
}

interface BannerLayout {
  groups: BannerGroup[];
  styles: BannerStyle[];
  join: string;
  emptyLabel: string;
  declared: Set<string>;
}

interface ClassificationPolicy {
  implications: Map<string, string[]>;
  restrictions: Array<{ whenAll: string[]; disallow: string[]; requireAny: string[][] }>;
  banners: Map<ClassificationBannerDisplayType, BannerLayout>;
}

interface InternalMarkingCategoryEntry {
  category: AdminMarkingCategory;
  permissions?: AdminMarkingCategoryPermissions;
}

interface InternalMarkingEntry {
  marking: AdminMarking;
  members: Map<string, AdminMarkingMember>;
  roleAssignments: Map<string, AdminMarkingRoleAssignment>;
}

interface MarkingRuntimeState extends AdminMarkingRuntimeHook {
  categories: Map<string, InternalMarkingCategoryEntry>;
  markings: Map<string, InternalMarkingEntry>;
  knownCbac: Map<string, string>;
  policy?: ClassificationPolicy;
  defaultCreatedTime: string;
  nextCategorySeq: number;
  nextMarkingSeq: number;
}

const MARKINGS_PATH = '/api/v2/admin/markings';
const CATEGORIES_PATH = '/api/v2/admin/markingCategories';
const CBAC_BANNER_PATH = '/api/v2/admin/cbacBanner';
const CBAC_RESTRICTIONS_PATH = '/api/v2/admin/cbacMarkingRestrictions';

const MAX_BATCH_SIZE = 500;
const MAX_FLATTEN_EXPRESSIONS = 1000;
const MAX_MARKING_PAGE_SIZE = 100;
const MAX_ADMIN_PAGE_SIZE = 500;
const MAX_ADMIN_BODY_BYTES = 1024 * 1024;
const ORG_RID_RE = /^ri\.[\w.-]+$/;
const DEFAULT_CREATED_TIME = '2026-01-01T00:00:00.000Z';

const RESERVED_MARKING_SEGMENTS = new Set([
  'getBatch',
  'canonicalize',
  'flatten',
  'parseClassifications',
]);

// ---------------------------------------------------------------------------
// Route matching, HTTP methods, OAuth scopes, permission errors & templates
// ---------------------------------------------------------------------------

export function adminMarkingRoute(path: string): AdminMarkingRoute | undefined {
  if (path === MARKINGS_PATH) return { kind: 'markings.collection' };
  if (path === MARKINGS_PATH + '/getBatch') return { kind: 'markings.getBatch' };
  if (path === MARKINGS_PATH + '/canonicalize') return { kind: 'markings.canonicalize' };
  if (path === MARKINGS_PATH + '/flatten') return { kind: 'markings.flatten' };
  if (path === MARKINGS_PATH + '/parseClassifications') return { kind: 'markings.parseClassifications' };

  const markingMatch = /^\/api\/v2\/admin\/markings\/([^/]+)(?:\/(markingMembers|roleAssignments)(?:\/(add|remove))?)?$/.exec(path);
  if (markingMatch && !RESERVED_MARKING_SEGMENTS.has(markingMatch[1])) {
    const [, encodedId, sub, action] = markingMatch;
    if (!sub) return { kind: 'markings.item', encodedId };
    if (sub === 'markingMembers') {
      if (!action) return { kind: 'markings.members', encodedId };
      if (action === 'add') return { kind: 'markings.members.add', encodedId };
      if (action === 'remove') return { kind: 'markings.members.remove', encodedId };
    }
    if (sub === 'roleAssignments') {
      if (!action) return { kind: 'markings.roleAssignments', encodedId };
      if (action === 'add') return { kind: 'markings.roleAssignments.add', encodedId };
      if (action === 'remove') return { kind: 'markings.roleAssignments.remove', encodedId };
    }
  }

  if (path === CATEGORIES_PATH) return { kind: 'categories.collection' };
  const categoryMatch = /^\/api\/v2\/admin\/markingCategories\/([^/]+)$/.exec(path);
  if (categoryMatch) {
    return { kind: 'categories.item', encodedId: categoryMatch[1] };
  }

  if (path === CBAC_BANNER_PATH) return { kind: 'cbac.banner' };
  if (path === CBAC_RESTRICTIONS_PATH) return { kind: 'cbac.restrictions' };
  return undefined;
}

export function adminMarkingsAllowedMethods(route: AdminMarkingRoute): readonly string[] {
  switch (route.kind) {
    case 'markings.collection':
    case 'categories.collection':
      return ['GET', 'POST'];
    case 'markings.item':
    case 'categories.item':
      return ['GET', 'PUT'];
    case 'markings.getBatch':
    case 'markings.canonicalize':
    case 'markings.flatten':
    case 'markings.parseClassifications':
    case 'markings.members.add':
    case 'markings.members.remove':
    case 'markings.roleAssignments.add':
    case 'markings.roleAssignments.remove':
      return ['POST'];
    case 'markings.members':
    case 'markings.roleAssignments':
    case 'cbac.banner':
    case 'cbac.restrictions':
      return ['GET'];
  }
}

export function adminMarkingsRequiredScopes(route: AdminMarkingRoute, method: string): readonly string[] {
  switch (route.kind) {
    case 'markings.collection':
    case 'categories.collection':
      return method === 'POST' ? [ADMIN_WRITE_SCOPE] : [ADMIN_READ_SCOPE];
    case 'markings.item':
    case 'categories.item':
      return method === 'PUT' ? [ADMIN_WRITE_SCOPE] : [ADMIN_READ_SCOPE];
    // Per @osdk/foundry.admin MarkingMember.list: requires api:admin-write
    // because only marking administrators can view marking members.
    case 'markings.members':
    case 'markings.members.add':
    case 'markings.members.remove':
    case 'markings.roleAssignments.add':
    case 'markings.roleAssignments.remove':
      return [ADMIN_WRITE_SCOPE];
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

export function adminMarkingsPermissionError(
  route: AdminMarkingRoute,
  method: string,
): { errorName: string; parameters: Record<string, unknown> } {
  const id = 'encodedId' in route ? safeDecodeId(route.encodedId) : undefined;
  switch (route.kind) {
    case 'markings.collection':
      return method === 'POST'
        ? { errorName: 'CreateMarkingPermissionDenied', parameters: {} }
        : { errorName: 'PermissionDenied', parameters: {} };
    case 'markings.item':
      return method === 'PUT'
        ? { errorName: 'ReplaceMarkingPermissionDenied', parameters: id !== undefined ? { markingId: id } : {} }
        : { errorName: 'GetMarkingPermissionDenied', parameters: id !== undefined ? { markingId: id } : {} };
    case 'markings.canonicalize':
      return { errorName: 'CanonicalizeMarkingsPermissionDenied', parameters: {} };
    case 'markings.flatten':
      return { errorName: 'FlattenMarkingExpressionsPermissionDenied', parameters: { markingIds: [] } };
    case 'markings.parseClassifications':
      return { errorName: 'ParseClassificationsPermissionDenied', parameters: { classificationStrings: [] } };
    case 'markings.members':
      return { errorName: 'ListMarkingMembersPermissionDenied', parameters: id !== undefined ? { markingId: id } : {} };
    case 'markings.members.add':
      return { errorName: 'AddMarkingMembersPermissionDenied', parameters: id !== undefined ? { markingId: id } : {} };
    case 'markings.members.remove':
      return { errorName: 'RemoveMarkingMembersPermissionDenied', parameters: id !== undefined ? { markingId: id } : {} };
    case 'markings.roleAssignments':
      return { errorName: 'ListMarkingRoleAssignmentsPermissionDenied', parameters: id !== undefined ? { markingId: id } : {} };
    case 'markings.roleAssignments.add':
      return { errorName: 'AddMarkingRoleAssignmentsPermissionDenied', parameters: id !== undefined ? { markingId: id } : {} };
    case 'markings.roleAssignments.remove':
      return { errorName: 'RemoveMarkingRoleAssignmentsPermissionDenied', parameters: id !== undefined ? { markingId: id } : {} };
    case 'categories.collection':
      return method === 'POST'
        ? { errorName: 'CreateMarkingCategoryPermissionDenied', parameters: {} }
        : { errorName: 'PermissionDenied', parameters: {} };
    case 'categories.item':
      return method === 'PUT'
        ? { errorName: 'ReplaceMarkingCategoryPermissionDenied', parameters: id !== undefined ? { markingCategoryId: id } : {} }
        : { errorName: 'GetMarkingCategoryPermissionDenied', parameters: id !== undefined ? { markingCategoryId: id } : {} };
    case 'cbac.banner':
      return { errorName: 'GetCbacBannerPermissionDenied', parameters: {} };
    case 'cbac.restrictions':
      return { errorName: 'GetCbacMarkingRestrictionInfoPermissionDenied', parameters: {} };
    default:
      return { errorName: 'PermissionDenied', parameters: {} };
  }
}

export function adminMarkingsOperationPath(route: AdminMarkingRoute): string | undefined {
  switch (route.kind) {
    case 'markings.item':
      return '/api/v2/admin/markings/{markingId}';
    case 'markings.members':
      return '/api/v2/admin/markings/{markingId}/markingMembers';
    case 'markings.members.add':
      return '/api/v2/admin/markings/{markingId}/markingMembers/add';
    case 'markings.members.remove':
      return '/api/v2/admin/markings/{markingId}/markingMembers/remove';
    case 'markings.roleAssignments':
      return '/api/v2/admin/markings/{markingId}/roleAssignments';
    case 'markings.roleAssignments.add':
      return '/api/v2/admin/markings/{markingId}/roleAssignments/add';
    case 'markings.roleAssignments.remove':
      return '/api/v2/admin/markings/{markingId}/roleAssignments/remove';
    case 'categories.item':
      return '/api/v2/admin/markingCategories/{markingCategoryId}';
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// Directory parsing & runtime state initialization (shared with Users/Groups)
// ---------------------------------------------------------------------------

function asRecord(value: unknown, label = 'Invalid marking directory record'): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label);
  return value as Record<string, unknown>;
}

function asList(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Invalid marking directory list');
  return value;
}

function asText(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Invalid marking directory string');
  return value;
}

function asNonempty(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid marking directory identifier');
  return value;
}

function asStrings(value: unknown): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    throw new Error('Invalid marking directory string list');
  }
  return [...value];
}

function asEnum<T extends string>(value: unknown, values: readonly T[]): T {
  if (typeof value !== 'string' || !values.includes(value as T)) {
    throw new Error('Invalid marking directory enum');
  }
  return value as T;
}

function optionalTextFields<T extends string>(row: Record<string, unknown>, names: readonly T[]): Partial<Record<T, string>> {
  return Object.fromEntries(
    names.filter(name => row[name] !== undefined).map(name => [name, asText(row[name])]),
  ) as Partial<Record<T, string>>;
}

function parseMetadata(row: Record<string, unknown>) {
  if (typeof row.deleted !== 'boolean') throw new Error('Invalid marking status');
  return {
    id: asNonempty(row.id),
    name: asNonempty(row.name),
    deleted: row.deleted,
    createdTime: asNonempty(row.createdTime),
  };
}

function parseCategoryConfig(value: unknown): InternalMarkingCategoryEntry {
  const row = asRecord(value);
  const category: AdminMarkingCategory = {
    ...parseMetadata(row),
    ...optionalTextFields(row, ['priority', 'createdBy']),
    description: asText(row.description),
    categoryType: asEnum(row.categoryType, ['CONJUNCTIVE', 'DISJUNCTIVE']),
    markingType: asEnum(row.markingType, ['MANDATORY', 'CBAC']),
    markings: asStrings(row.markings).map(asNonempty),
  };
  return { category };
}

function parseMarkingConfig(value: unknown): InternalMarkingEntry {
  const row = asRecord(value);
  const prominence = row.prominence === undefined
    ? {}
    : { prominence: asEnum(row.prominence, ['COMMON', 'UNCOMMON']) };
  const marking: AdminMarking = {
    ...parseMetadata(row),
    ...optionalTextFields(row, ['description', 'organization', 'priority', 'createdBy']),
    ...prominence,
    categoryId: asNonempty(row.categoryId),
  };

  const members = new Map<string, AdminMarkingMember>();
  if (row.members !== undefined) {
    for (const item of asList(row.members)) {
      const m = asRecord(item);
      const principalType = asEnum(m.principalType, ['USER', 'GROUP']);
      const principalId = asNonempty(m.principalId);
      members.set(principalId, { principalType, principalId });
    }
  }

  const roleAssignments = new Map<string, AdminMarkingRoleAssignment>();
  if (row.roleAssignments !== undefined) {
    for (const item of asList(row.roleAssignments)) {
      const r = asRecord(item);
      const principalType = asEnum(r.principalType, ['USER', 'GROUP']);
      const principalId = asNonempty(r.principalId);
      const role = asEnum(r.role, ['ADMINISTER', 'DECLASSIFY', 'USE']);
      roleAssignments.set(`${principalId}:${role}`, { principalType, principalId, role });
    }
  }

  return { marking, members, roleAssignments };
}

function parseColor(value: unknown): string {
  const result = asText(value);
  if (!/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(result)) {
    throw new Error('Invalid classification color');
  }
  return result;
}

function parseClassificationPolicy(value: unknown, known: ReadonlyMap<string, string>): ClassificationPolicy {
  const policy = asRecord(value);
  const ids = (read: unknown) => {
    const result = asStrings(read);
    if (result.some(id => !known.has(id))) throw new Error('Unknown classification marking in policy');
    return [...new Set(result)].sort();
  };
  const implications = new Map(Object.entries(asRecord(policy.implications)).map(([from, targets]) => {
    if (!known.has(from)) throw new Error('Unknown classification implication');
    return [from, ids(targets)];
  }));
  const restrictions = asList(policy.restrictions).map(input => {
    const rule = asRecord(input);
    const requireAny = asList(rule.requireAny).map(ids);
    if (requireAny.some(group => !group.length)) throw new Error('Empty classification requirement');
    return { whenAll: ids(rule.whenAll), disallow: ids(rule.disallow), requireAny };
  });
  const banners = new Map(Object.entries(asRecord(policy.banners)).map(([mode, input]) => {
    const displayType = asEnum(mode, ['BANNER_LINE', 'PORTION_MARKING']);
    const layout = asRecord(input);
    const declared = new Set<string>();
    const groups = asList(layout.groups).map(entry => {
      const group = asRecord(entry);
      const categoryId = asNonempty(group.categoryId);
      const labels = Object.entries(asRecord(group.labels)).map(([id, label]) => {
        if (known.get(id) !== categoryId || declared.has(id)) throw new Error('Invalid classification banner label');
        declared.add(id);
        return { id, label: asNonempty(label) };
      });
      return {
        categoryId,
        labels,
        join: asText(group.join),
        prefix: asText(group.prefix ?? ''),
        suffix: asText(group.suffix ?? ''),
      };
    });
    const styles = asList(layout.styles).map(entry => {
      const style = asRecord(entry);
      return {
        whenAll: ids(style.whenAll),
        textColor: parseColor(style.textColor),
        backgroundColors: asList(style.backgroundColors).map(parseColor),
      };
    });
    if (styles.some(style => !style.backgroundColors.length)) {
      throw new Error('Missing classification background color');
    }
    return [
      displayType,
      { groups, styles, join: asText(layout.join), emptyLabel: asText(layout.emptyLabel), declared },
    ] as const;
  }));
  return { implications, restrictions, banners };
}

function buildMarkingRuntime(state: AdminRuntimeState): MarkingRuntimeState {
  const data = asRecord(state.rawMarkingDirectory);
  const categoryList = asList(data.categories).map(parseCategoryConfig);
  const categories = new Map<string, InternalMarkingCategoryEntry>();
  for (const entry of categoryList) {
    if (categories.has(entry.category.id)) throw new Error('Duplicate marking directory identifier');
    categories.set(entry.category.id, entry);
  }

  const markingList = asList(data.markings).map(parseMarkingConfig);
  const markings = new Map<string, InternalMarkingEntry>();
  for (const entry of markingList) {
    if (markings.has(entry.marking.id)) throw new Error('Duplicate marking directory identifier');
    markings.set(entry.marking.id, entry);
  }

  const knownCbac = new Map<string, string>();
  for (const entry of markings.values()) {
    const parent = categories.get(entry.marking.categoryId)?.category;
    if (!parent?.markings.includes(entry.marking.id)) {
      throw new Error('Unknown marking category or missing category member');
    }
    if (!entry.marking.deleted && !parent.deleted && parent.markingType === 'CBAC') {
      knownCbac.set(entry.marking.id, parent.id);
    }
  }
  for (const entry of categories.values()) {
    if (entry.category.markings.some(id => markings.get(id)?.marking.categoryId !== entry.category.id)) {
      throw new Error('Invalid category member');
    }
  }

  // Seed direct user marking memberships from initial user.markings so Users.getMarkings,
  // MarkingMembers.list, and CbacMarkingRestrictions stay synchronized.
  for (const [userId, userEntry] of state.users) {
    if (!userEntry.markings) continue;
    for (const markingId of userEntry.markings) {
      const mEntry = markings.get(markingId);
      if (mEntry && !mEntry.members.has(userId)) {
        mEntry.members.set(userId, { principalType: 'USER', principalId: userId });
      }
    }
  }

  const policy = data.cbac === undefined ? undefined : parseClassificationPolicy(data.cbac, knownCbac);
  const defaultCreatedTime = data.defaultCreatedTime === undefined
    ? DEFAULT_CREATED_TIME
    : asNonempty(data.defaultCreatedTime);

  const runtime: MarkingRuntimeState = {
    categories,
    markings,
    knownCbac,
    policy,
    defaultCreatedTime,
    nextCategorySeq: 1,
    nextMarkingSeq: 1,

    getUserEffectiveMarkings(userId: string, staticMarkings?: string[]): string[] {
      const userGroupIds = new Set(collectUserGroupIds(state, userId, true));
      const effective = new Set<string>();

      // Preserve any static marking IDs not managed in markingDirectory.
      for (const id of staticMarkings ?? []) {
        if (!markings.has(id)) effective.add(id);
      }

      // Compute live memberships (direct user or transitive via any group).
      for (const entry of markings.values()) {
        if (entry.marking.deleted) continue;
        const direct = entry.members.get(userId);
        if (direct && direct.principalType === 'USER') {
          effective.add(entry.marking.id);
          continue;
        }
        for (const member of entry.members.values()) {
          if (member.principalType === 'GROUP' && userGroupIds.has(member.principalId)) {
            effective.add(entry.marking.id);
            break;
          }
        }
      }
      return [...effective].sort();
    },

    onPrincipalDeleted(principalType: AdminPrincipalType, principalId: string): void {
      for (const entry of markings.values()) {
        const existingMember = entry.members.get(principalId);
        if (existingMember && existingMember.principalType === principalType) {
          entry.members.delete(principalId);
        }
      }
    },

    registerOrganizationMarking(orgRid: string, markingId: string, name: string, createdBy?: string): void {
      const orgCategory = categories.get('Organization');
      if (!orgCategory || orgCategory.category.deleted || markings.has(markingId)) return;
      const marking: AdminMarking = {
        id: markingId,
        categoryId: 'Organization',
        name,
        organization: orgRid,
        deleted: false,
        createdTime: defaultCreatedTime,
        ...(createdBy !== undefined ? { createdBy } : {}),
      };
      markings.set(markingId, {
        marking,
        members: new Map(),
        roleAssignments: new Map(),
      });
      if (!orgCategory.category.markings.includes(markingId)) {
        orgCategory.category.markings.push(markingId);
      }
    },

    hasCbacPolicy(): boolean {
      return runtime.policy !== undefined;
    },

    renderCbacBannerForMarkings(
      markingIds: readonly string[],
      displayType: ClassificationBannerDisplayType,
      reader: InternalReader | undefined,
      deniedErrorName: string,
      deniedParameters: Record<string, unknown> = {},
    ) {
      if (reader && !reader.cbac) {
        throw new StoreError(403, 'PERMISSION_DENIED', deniedErrorName, deniedParameters);
      }
      if (!runtime.policy) throw argumentError('CbacUnavailable');
      const requested = [...new Set(markingIds)].sort();
      const marks = new Set(requested.filter(id => runtime.knownCbac.has(id)));
      const ctx: MarkingAccessContext = { state, runtime, reader };
      if ([...marks].some(id => !canSeeCategory(ctx, runtime.knownCbac.get(id)!))) {
        throw new StoreError(403, 'PERMISSION_DENIED', deniedErrorName, deniedParameters);
      }
      return renderBanner(marks, runtime.policy, displayType);
    },
  };

  state.markingRuntime = runtime;
  return runtime;
}

registerMarkingRuntimeInitializer(state => {
  if (state.rawMarkingDirectory === undefined) return undefined;
  return (state.markingRuntime as MarkingRuntimeState | undefined) ?? buildMarkingRuntime(state);
});

function ensureMarkingRuntime(state: AdminRuntimeState, reader?: InternalReader): MarkingRuntimeState {
  let runtime = state.markingRuntime as MarkingRuntimeState | undefined;
  if (!runtime) {
    try {
      runtime = buildMarkingRuntime(state);
    } catch {
      throw new StoreError(503, 'UNAVAILABLE', 'AdminApiUnavailable');
    }
  }
  if (reader?.markingCategories) {
    if ([...reader.markingCategories].some(id => !runtime!.categories.has(id))) {
      throw new StoreError(503, 'UNAVAILABLE', 'AdminApiUnavailable');
    }
  }
  return runtime;
}

// ---------------------------------------------------------------------------
// Clones, validation & helpers
// ---------------------------------------------------------------------------

function cloneCategory(cat: AdminMarkingCategory): AdminMarkingCategory {
  const out: AdminMarkingCategory = {
    id: cat.id,
    name: cat.name,
    description: cat.description,
    categoryType: cat.categoryType,
    markingType: cat.markingType,
    markings: [...cat.markings],
    deleted: cat.deleted,
    createdTime: cat.createdTime,
  };
  if (cat.priority !== undefined) out.priority = cat.priority;
  if (cat.createdBy !== undefined) out.createdBy = cat.createdBy;
  return out;
}

function cloneMarking(m: AdminMarking): AdminMarking {
  const out: AdminMarking = {
    id: m.id,
    categoryId: m.categoryId,
    name: m.name,
    deleted: m.deleted,
    createdTime: m.createdTime,
  };
  if (m.description !== undefined) out.description = m.description;
  if (m.organization !== undefined) out.organization = m.organization;
  if (m.priority !== undefined) out.priority = m.priority;
  if (m.prominence !== undefined) out.prominence = m.prominence;
  if (m.createdBy !== undefined) out.createdBy = m.createdBy;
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

function parseBoolParam(url: URL, name: string): boolean {
  const values = url.searchParams.getAll(name);
  if (values.length === 0) return false;
  if (values.length > 1) throw argumentError('InvalidArgument', { parameter: name });
  if (values[0] === 'true') return true;
  if (values[0] === 'false') return false;
  throw argumentError('InvalidArgument', { parameter: name });
}

function validateIgnoredPageSize(raw: string | null): void {
  if (raw === null) return;
  if (!/^-?\d+$/.test(raw)) throw argumentError('InvalidPageSize', { pageSize: raw });
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_ADMIN_PAGE_SIZE) {
    throw argumentError('InvalidPageSize', { pageSize: raw });
  }
}

function parseCatalogOptions(search: URLSearchParams) {
  const includeDeleted = search.get('includeDeleted');
  if (includeDeleted !== null && includeDeleted !== 'true' && includeDeleted !== 'false') {
    throw argumentError('InvalidIncludeDeleted', { includeDeleted });
  }
  const markingType = search.get('markingType');
  if (markingType !== null && markingType !== 'MANDATORY' && markingType !== 'CBAC') {
    throw argumentError('UnknownMarkingType', { markingType });
  }
  const rawPageSize = search.get('pageSize');
  let pageSize = MAX_MARKING_PAGE_SIZE;
  if (rawPageSize !== null) {
    if (!/^-?\d+$/.test(rawPageSize)) throw argumentError('InvalidPageSize', { pageSize: rawPageSize });
    pageSize = Number(rawPageSize);
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_MARKING_PAGE_SIZE) {
      throw argumentError('InvalidPageSize', { pageSize });
    }
  }
  return { includeDeleted: includeDeleted !== 'false', markingType, pageSize };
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

function allocateCategoryId(runtime: MarkingRuntimeState): string {
  while (true) {
    const seq = runtime.nextCategorySeq++;
    const candidate = `00000000-0000-4000-8100-${String(seq).padStart(12, '0')}`;
    if (!runtime.categories.has(candidate)) return candidate;
  }
}

function allocateMarkingId(runtime: MarkingRuntimeState): string {
  while (true) {
    const seq = runtime.nextMarkingSeq++;
    const candidate = `00000000-0000-4000-8200-${String(seq).padStart(12, '0')}`;
    if (!runtime.markings.has(candidate)) return candidate;
  }
}

// ---------------------------------------------------------------------------
// Access control helpers
// ---------------------------------------------------------------------------

interface MarkingAccessContext {
  state: AdminRuntimeState;
  reader?: InternalReader;
  tokenScopeKey: string;
}

function resolveMarkingAccess(
  route: AdminMarkingRoute,
  method: string,
  rawOrStore: unknown,
  principal?: AdminPrincipal,
): MarkingAccessContext {
  const state = resolveAdminRuntimeState(rawOrStore);
  if (!principal) {
    return { state, reader: undefined, tokenScopeKey: 'local' };
  }
  const key = getAdminPrincipalKey(principal);
  const reader = state.readers.get(key);
  if (!reader) {
    const failure = adminMarkingsPermissionError(route, method);
    throw new StoreError(403, 'PERMISSION_DENIED', failure.errorName, failure.parameters);
  }
  if (!reader.markingCategories) {
    const failure = adminMarkingsPermissionError(route, method);
    throw new StoreError(403, 'PERMISSION_DENIED', failure.errorName, failure.parameters);
  }
  return { state, reader, tokenScopeKey: key };
}

function canSeeCategory(ctx: MarkingAccessContext, categoryId: string): boolean {
  return !ctx.reader || Boolean(ctx.reader.markingCategories?.has(categoryId));
}

function canCreateCategory(ctx: MarkingAccessContext): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageMarkingCategories;
}

function canWriteCategory(ctx: MarkingAccessContext, categoryId: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageMarkingCategories || ctx.reader.writableMarkingCategories.has(categoryId);
}

function canCreateMarking(ctx: MarkingAccessContext, categoryId: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageMarkings || ctx.reader.writableMarkingCategories.has(categoryId);
}

function canAdministerMarking(ctx: MarkingAccessContext, markingId: string, categoryId: string): boolean {
  if (!ctx.reader) return true;
  return ctx.reader.manageMarkings
    || ctx.reader.writableMarkings.has(markingId)
    || ctx.reader.writableMarkingCategories.has(categoryId);
}

function canSeePrincipal(ctx: MarkingAccessContext, principalId: string): { principalType: AdminPrincipalType; principalId: string } {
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

// ---------------------------------------------------------------------------
// CBAC & Classification helpers (shared by Banner, Restrictions, Canonicalize,
// Flatten, ParseClassifications)
// ---------------------------------------------------------------------------

function reachable(marks: string[], implications: ReadonlyMap<string, string[]>): Set<string> {
  const result = new Set(marks);
  for (const id of result) {
    for (const target of implications.get(id) ?? []) result.add(target);
  }
  return result;
}

function hasAll(set: ReadonlySet<string>, values: string[]): boolean {
  return values.every(id => set.has(id));
}

function renderBanner(marks: Set<string>, policy: ClassificationPolicy, mode: ClassificationBannerDisplayType) {
  const layout = policy.banners.get(mode);
  const style = layout?.styles.find(item => hasAll(marks, item.whenAll));
  if (!layout || !style || !hasAll(layout.declared, [...marks])) {
    throw new StoreError(404, 'NOT_FOUND', 'CbacBannerNotFound');
  }
  const components: string[] = [];
  for (const group of layout.groups) {
    const labels = group.labels.filter(item => marks.has(item.id)).map(item => item.label);
    if (labels.length) components.push(group.prefix + labels.join(group.join) + group.suffix);
  }
  return {
    classificationString: components.length ? components.join(layout.join) : layout.emptyLabel,
    markings: [...marks],
    textColor: style.textColor,
    backgroundColors: style.backgroundColors,
  };
}

function evaluateMarkingRestrictions(
  marks: Set<string>,
  memberships: string[],
  runtime: MarkingRuntimeState,
  policy: ClassificationPolicy,
  ctx: MarkingAccessContext,
) {
  const triggered = policy.restrictions.filter(rule => hasAll(marks, rule.whenAll));
  const disallowedMarkings = [...new Set(triggered.flatMap(rule => rule.disallow))].sort();
  const requiredMarkings = [
    ...new Map(triggered.flatMap(rule => rule.requireAny).map(group => [JSON.stringify(group), group])).values(),
  ];
  const implied = [...marks].flatMap(id => policy.implications.get(id) ?? []);
  const impliedMarkings = [...reachable(implied, policy.implications)].sort();
  const returned = [...disallowedMarkings, ...requiredMarkings.flat(), ...impliedMarkings];
  if (returned.some(id => !canSeeCategory(ctx, runtime.knownCbac.get(id)!))) {
    throw new StoreError(403, 'PERMISSION_DENIED', 'GetCbacMarkingRestrictionInfoPermissionDenied', {
      markingIds: [...marks],
    });
  }

  const grants = reachable(memberships, policy.implications);
  const disjunctions = new Map<string, boolean>();
  let matchesConjunctive = true;
  for (const id of marks) {
    const categoryId = runtime.knownCbac.get(id)!;
    if (runtime.categories.get(categoryId)?.category.categoryType === 'DISJUNCTIVE') {
      disjunctions.set(categoryId, Boolean(disjunctions.get(categoryId) || grants.has(id)));
    } else {
      matchesConjunctive &&= grants.has(id);
    }
  }
  return {
    disallowedMarkings,
    requiredMarkings,
    impliedMarkings,
    userSatisfiesMarkings: matchesConjunctive && [...disjunctions.values()].every(Boolean),
    isValid: !disallowedMarkings.some(id => marks.has(id))
      && requiredMarkings.every(group => group.some(id => marks.has(id))),
  };
}

function tryParseWithLayout(raw: string, layout: BannerLayout): string[] | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (layout.emptyLabel && trimmed.toLowerCase() === layout.emptyLabel.trim().toLowerCase()) {
    return [];
  }
  const delimiter = layout.join.trim();
  const segments = delimiter
    ? trimmed.split(delimiter).map(part => part.trim())
    : [trimmed];
  if (segments.some(part => !part)) return undefined;

  const matchedIds = new Set<string>();
  let groupCursor = 0;

  for (const segment of segments) {
    let matchedSegment = false;
    for (let gi = groupCursor; gi < layout.groups.length; gi++) {
      const group = layout.groups[gi];
      let body = segment;
      if (group.prefix) {
        if (!body.toLowerCase().startsWith(group.prefix.toLowerCase())) continue;
        body = body.slice(group.prefix.length);
      }
      if (group.suffix) {
        if (!body.toLowerCase().endsWith(group.suffix.toLowerCase())) continue;
        body = body.slice(0, body.length - group.suffix.length);
      }
      const tokenDelim = group.join.trim();
      const tokens = tokenDelim
        ? body.split(tokenDelim).map(t => t.trim()).filter(Boolean)
        : [body.trim()];
      if (tokens.length === 0) continue;

      const labelLookup = new Map(group.labels.map(entry => [entry.label.trim().toLowerCase(), entry.id]));
      const segmentIds: string[] = [];
      let allMatched = true;
      for (const token of tokens) {
        const id = labelLookup.get(token.toLowerCase());
        if (!id) {
          allMatched = false;
          break;
        }
        segmentIds.push(id);
      }
      if (allMatched) {
        for (const id of segmentIds) matchedIds.add(id);
        groupCursor = gi + 1;
        matchedSegment = true;
        break;
      }
    }
    if (!matchedSegment) return undefined;
  }

  return [...matchedIds].sort();
}

function parseRoleUpdates(raw: unknown): Array<{ role: MarkingRole; principalId: string }> {
  if (!Array.isArray(raw)) throw argumentError('InvalidMarkingRoleAssignments');
  const result: Array<{ role: MarkingRole; principalId: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw argumentError('InvalidMarkingRoleAssignments');
    }
    const row = item as Record<string, unknown>;
    if (row.role !== 'ADMINISTER' && row.role !== 'DECLASSIFY' && row.role !== 'USE') {
      throw argumentError('InvalidMarkingRole', { role: row.role });
    }
    if (typeof row.principalId !== 'string' || !row.principalId.trim()) {
      throw argumentError('InvalidPrincipalIds');
    }
    result.push({ role: row.role, principalId: row.principalId });
  }
  return result;
}

function parsePrincipalIdsArray(raw: unknown, allowEmpty: boolean): string[] {
  if (!Array.isArray(raw) || (!allowEmpty && raw.length === 0)) {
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

function collectMarkingMembers(
  state: AdminRuntimeState,
  entry: InternalMarkingEntry,
  transitive: boolean,
): AdminMarkingMember[] {
  if (!transitive) {
    const out: AdminMarkingMember[] = [];
    for (const member of entry.members.values()) {
      if (member.principalType === 'USER') {
        const userEntry = state.users.get(member.principalId);
        if (!userEntry || userEntry.user.status === 'DELETED') continue;
      } else if (!state.groups.has(member.principalId)) {
        continue;
      }
      out.push({ principalType: member.principalType, principalId: member.principalId });
    }
    return out.sort((a, b) => a.principalType.localeCompare(b.principalType) || a.principalId.localeCompare(b.principalId));
  }

  const collected = new Map<string, AdminMarkingMember>();
  for (const member of entry.members.values()) {
    if (member.principalType === 'USER') {
      const userEntry = state.users.get(member.principalId);
      if (!userEntry || userEntry.user.status === 'DELETED') continue;
      collected.set(`USER:${member.principalId}`, { principalType: 'USER', principalId: member.principalId });
      continue;
    }
    if (!state.groups.has(member.principalId)) continue;
    collected.set(`GROUP:${member.principalId}`, { principalType: 'GROUP', principalId: member.principalId });
    for (const nested of collectGroupMembers(state, member.principalId, true, false)) {
      if (nested.principalType === 'USER') {
        const userEntry = state.users.get(nested.principalId);
        if (!userEntry || userEntry.user.status === 'DELETED') continue;
      }
      collected.set(`${nested.principalType}:${nested.principalId}`, {
        principalType: nested.principalType,
        principalId: nested.principalId,
      });
    }
  }
  return [...collected.values()].sort(
    (a, b) => a.principalType.localeCompare(b.principalType) || a.principalId.localeCompare(b.principalId),
  );
}

// ---------------------------------------------------------------------------
// Main request handler (18 Marking/Category/Member/RoleAssignment ops + 2 CBAC)
// ---------------------------------------------------------------------------

export async function handleAdminMarkingsRequest(
  route: AdminMarkingRoute,
  method: string,
  url: URL,
  io: AdminRequestIO,
  rawOrStore: unknown,
  principal?: AdminPrincipal,
): Promise<AdminMarkingsResult> {
  const ctx = resolveMarkingAccess(route, method, rawOrStore, principal);
  const { state, reader, tokenScopeKey } = ctx;
  const runtime = ensureMarkingRuntime(state, reader);
  const versionStamp = `${state.revision}:${state.mutationVersion}`;

  switch (route.kind) {
    // -------------------- MarkingCategory (4 ops) --------------------
    case 'categories.collection': {
      if (method === 'POST') {
        requirePreview(url);
        if (!canCreateCategory(ctx)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'CreateMarkingCategoryPermissionDenied', {});
        }
        const body = await readJsonBody(io);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw argumentError('InvalidJsonBody');
        }
        const row = body as Record<string, unknown>;
        if (typeof row.name !== 'string' || !row.name.trim() || /[\x00-\x1f\x7f]/.test(row.name)) {
          throw argumentError('InvalidMarkingCategoryName');
        }
        if (typeof row.description !== 'string') {
          throw argumentError('InvalidMarkingCategoryDescription');
        }
        if (!row.initialPermissions || typeof row.initialPermissions !== 'object' || Array.isArray(row.initialPermissions)) {
          throw argumentError('InvalidMarkingCategoryPermissions');
        }
        const perms = row.initialPermissions as Record<string, unknown>;
        if (typeof perms.isPublic !== 'boolean') {
          throw argumentError('InvalidMarkingCategoryPermissions');
        }
        if (!Array.isArray(perms.organizationRids) || perms.organizationRids.length === 0) {
          throw argumentError('CreateMarkingCategoryMissingOrganization', {});
        }
        const organizationRids: string[] = [];
        for (const orgRid of perms.organizationRids) {
          if (typeof orgRid !== 'string' || !ORG_RID_RE.test(orgRid)) {
            throw argumentError('InvalidOrganizationRid', { organizationRid: orgRid });
          }
          if (!organizationRids.includes(orgRid)) organizationRids.push(orgRid);
        }
        if (!Array.isArray(perms.roles)) {
          throw argumentError('InvalidMarkingCategoryPermissions');
        }
        const parsedRoles: Array<{ role: MarkingCategoryRole; principalId: string }> = [];
        let hasAdmin = false;
        for (const item of perms.roles) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw argumentError('InvalidMarkingCategoryPermissions');
          }
          const r = item as Record<string, unknown>;
          if (r.role !== 'ADMINISTER' && r.role !== 'VIEW') {
            throw argumentError('InvalidMarkingCategoryRole', { role: r.role });
          }
          if (typeof r.principalId !== 'string' || !r.principalId.trim()) {
            throw argumentError('InvalidPrincipalIds');
          }
          if (r.role === 'ADMINISTER') hasAdmin = true;
          parsedRoles.push({ role: r.role, principalId: r.principalId });
        }
        if (!hasAdmin) {
          throw argumentError('CreateMarkingCategoryMissingInitialAdminRole', {});
        }
        // Validate principals atomically.
        for (const r of parsedRoles) {
          canSeePrincipal(ctx, r.principalId);
        }
        // Reject duplicate name among active categories.
        const lowered = row.name.trim().toLowerCase();
        for (const existing of runtime.categories.values()) {
          if (!existing.category.deleted && existing.category.name.trim().toLowerCase() === lowered) {
            throw new StoreError(409, 'CONFLICT', 'MarkingCategoryNameAlreadyExists', { displayName: row.name });
          }
        }
        const id = allocateCategoryId(runtime);
        const createdBy = reader ? reader.currentUserId : state.defaultCurrentUserId;
        const created: AdminMarkingCategory = {
          id,
          name: row.name,
          description: row.description,
          categoryType: 'CONJUNCTIVE',
          markingType: 'MANDATORY',
          markings: [],
          deleted: false,
          createdTime: runtime.defaultCreatedTime,
          ...(createdBy !== undefined ? { createdBy } : {}),
        };
        runtime.categories.set(id, {
          category: created,
          permissions: { organizationRids, roles: parsedRoles, isPublic: perms.isPublic },
        });
        if (reader) {
          reader.markingCategories?.add(id);
          reader.writableMarkingCategories.add(id);
        }
        state.mutationVersion++;
        return { kind: 'json', body: cloneCategory(created) };
      }

      // GET /api/v2/admin/markingCategories
      const options = parseCatalogOptions(url.searchParams);
      const items = [...runtime.categories.values()]
        .map(entry => entry.category)
        .filter(cat =>
          canSeeCategory(ctx, cat.id)
          && (!options.markingType || options.markingType === cat.markingType)
          && (options.includeDeleted || !cat.deleted),
        )
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(cloneCategory);
      return {
        kind: 'json',
        body: page(
          items,
          options.pageSize,
          url.searchParams.get('pageToken'),
          ['admin-markings', 'categories', versionStamp, tokenScopeKey, options],
        ),
      };
    }

    case 'categories.item': {
      const id = decodePathId(route.encodedId, 'InvalidMarkingCategoryId');
      if (method === 'PUT') {
        requirePreview(url);
        const entry = runtime.categories.get(id);
        if (!entry) {
          if (!canWriteCategory(ctx, id)) {
            throw new StoreError(403, 'PERMISSION_DENIED', 'ReplaceMarkingCategoryPermissionDenied', { markingCategoryId: id });
          }
          throw new StoreError(404, 'NOT_FOUND', 'MarkingCategoryNotFound', { markingCategoryId: id });
        }
        if (!canSeeCategory(ctx, id) || !canWriteCategory(ctx, id)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'ReplaceMarkingCategoryPermissionDenied', { markingCategoryId: id });
        }
        if (entry.category.deleted) {
          throw new StoreError(409, 'CONFLICT', 'MarkingCategoryDeleted', { markingCategoryId: id });
        }
        const body = await readJsonBody(io);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw argumentError('InvalidJsonBody');
        }
        const row = body as Record<string, unknown>;
        if (typeof row.name !== 'string' || !row.name.trim() || /[\x00-\x1f\x7f]/.test(row.name)) {
          throw argumentError('InvalidMarkingCategoryName');
        }
        if (typeof row.description !== 'string') {
          throw argumentError('InvalidMarkingCategoryDescription');
        }
        const lowered = row.name.trim().toLowerCase();
        for (const [otherId, other] of runtime.categories) {
          if (otherId !== id && !other.category.deleted && other.category.name.trim().toLowerCase() === lowered) {
            throw new StoreError(409, 'CONFLICT', 'MarkingCategoryNameAlreadyExists', { displayName: row.name });
          }
        }
        entry.category.name = row.name;
        entry.category.description = row.description;
        state.mutationVersion++;
        return { kind: 'json', body: cloneCategory(entry.category) };
      }

      // GET /api/v2/admin/markingCategories/{markingCategoryId}
      const entry = runtime.categories.get(id);
      if (!entry) {
        throw new StoreError(404, 'NOT_FOUND', 'MarkingCategoryNotFound', { markingCategoryId: id });
      }
      if (!canSeeCategory(ctx, id)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'GetMarkingCategoryPermissionDenied', { markingCategoryId: id });
      }
      return { kind: 'json', body: cloneCategory(entry.category) };
    }

    // -------------------- Marking (8 ops) --------------------
    case 'markings.collection': {
      if (method === 'POST') {
        const body = await readJsonBody(io);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw argumentError('InvalidJsonBody');
        }
        const row = body as Record<string, unknown>;
        if (typeof row.categoryId !== 'string' || !row.categoryId.trim()) {
          throw argumentError('InvalidMarkingCategoryId');
        }
        const categoryId = row.categoryId;
        if (!canCreateMarking(ctx, categoryId)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'CreateMarkingPermissionDenied', {});
        }
        if (typeof row.name !== 'string' || !row.name.trim()) {
          throw argumentError('MarkingNameIsEmpty', {});
        }
        if (/[\x00-\x1f\x7f]/.test(row.name)) {
          throw argumentError('InvalidMarkingName');
        }
        let description: string | undefined;
        if (row.description !== undefined) {
          if (typeof row.description !== 'string') throw argumentError('InvalidMarkingDescription');
          description = row.description;
        }
        const initialMemberIds = parsePrincipalIdsArray(row.initialMembers, true);
        const initialRoleUpdates = parseRoleUpdates(row.initialRoleAssignments);
        if (!initialRoleUpdates.some(r => r.role === 'ADMINISTER')) {
          throw argumentError('CreateMarkingMissingInitialAdminRole', {});
        }

        const parentEntry = runtime.categories.get(categoryId);
        if (!parentEntry) {
          throw new StoreError(404, 'NOT_FOUND', 'MarkingCategoryNotFound', { markingCategoryId: categoryId });
        }
        if (!canSeeCategory(ctx, categoryId)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'CreateMarkingPermissionDenied', {});
        }
        if (parentEntry.category.deleted) {
          throw new StoreError(409, 'CONFLICT', 'MarkingCategoryDeleted', { markingCategoryId: categoryId });
        }

        const lowered = row.name.trim().toLowerCase();
        for (const existingId of parentEntry.category.markings) {
          const existing = runtime.markings.get(existingId);
          if (existing && !existing.marking.deleted && existing.marking.name.trim().toLowerCase() === lowered) {
            throw argumentError('MarkingNameInCategoryAlreadyExists', { displayName: row.name, categoryId });
          }
        }

        // Validate all principals atomically before mutating.
        const resolvedMembers = initialMemberIds.map(pid => canSeePrincipal(ctx, pid));
        const resolvedRoles = initialRoleUpdates.map(update => ({
          ...canSeePrincipal(ctx, update.principalId),
          role: update.role,
        }));

        const id = allocateMarkingId(runtime);
        const createdBy = reader ? reader.currentUserId : state.defaultCurrentUserId;
        const created: AdminMarking = {
          id,
          categoryId,
          name: row.name,
          ...(description !== undefined ? { description } : {}),
          deleted: false,
          createdTime: runtime.defaultCreatedTime,
          ...(createdBy !== undefined ? { createdBy } : {}),
        };
        const members = new Map<string, AdminMarkingMember>();
        for (const m of resolvedMembers) members.set(m.principalId, m);
        const roleAssignments = new Map<string, AdminMarkingRoleAssignment>();
        for (const r of resolvedRoles) roleAssignments.set(`${r.principalId}:${r.role}`, r);

        runtime.markings.set(id, { marking: created, members, roleAssignments });
        parentEntry.category.markings.push(id);
        if (parentEntry.category.markingType === 'CBAC') {
          runtime.knownCbac.set(id, categoryId);
        }
        if (reader) {
          reader.writableMarkings.add(id);
        }
        state.mutationVersion++;
        return { kind: 'json', body: cloneMarking(created) };
      }

      // GET /api/v2/admin/markings
      const options = parseCatalogOptions(url.searchParams);
      const items = [...runtime.markings.values()]
        .map(entry => entry.marking)
        .filter(m => {
          const parent = runtime.categories.get(m.categoryId)?.category;
          if (!parent) return false;
          return canSeeCategory(ctx, parent.id)
            && (!options.markingType || options.markingType === parent.markingType)
            && (options.includeDeleted || !m.deleted);
        })
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(cloneMarking);
      return {
        kind: 'json',
        body: page(
          items,
          options.pageSize,
          url.searchParams.get('pageToken'),
          ['admin-markings', 'markings', versionStamp, tokenScopeKey, options],
        ),
      };
    }

    case 'markings.getBatch': {
      const body = await readJsonBody(io);
      if (!Array.isArray(body)) throw argumentError('InvalidJsonBody');
      if (body.length > MAX_BATCH_SIZE) {
        throw argumentError('BatchSizeExceeded', {
          maximumBatchSize: MAX_BATCH_SIZE,
          providedBatchSize: body.length,
        });
      }
      const data: Record<string, AdminMarking> = {};
      for (const item of body) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          throw argumentError('InvalidJsonBody');
        }
        const elem = item as Record<string, unknown>;
        if (typeof elem.markingId !== 'string' || !elem.markingId.trim()) {
          throw argumentError('InvalidMarkingId');
        }
        const entry = runtime.markings.get(elem.markingId);
        if (!entry || !canSeeCategory(ctx, entry.marking.categoryId)) continue;
        data[elem.markingId] = cloneMarking(entry.marking);
      }
      return { kind: 'json', body: { data } };
    }

    case 'markings.item': {
      const id = decodePathId(route.encodedId, 'InvalidMarkingId');
      const entry = runtime.markings.get(id);
      if (method === 'PUT') {
        if (!entry) {
          if (reader && !reader.manageMarkings && !reader.writableMarkings.has(id)) {
            throw new StoreError(403, 'PERMISSION_DENIED', 'ReplaceMarkingPermissionDenied', { markingId: id });
          }
          throw new StoreError(404, 'NOT_FOUND', 'MarkingNotFound', { markingId: id });
        }
        if (!canSeeCategory(ctx, entry.marking.categoryId) || !canAdministerMarking(ctx, id, entry.marking.categoryId)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'ReplaceMarkingPermissionDenied', { markingId: id });
        }
        if (entry.marking.deleted) {
          throw new StoreError(409, 'CONFLICT', 'MarkingDeleted', { markingId: id });
        }
        const body = await readJsonBody(io);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw argumentError('InvalidJsonBody');
        }
        const row = body as Record<string, unknown>;
        if (typeof row.name !== 'string' || !row.name.trim()) {
          throw argumentError('MarkingNameIsEmpty', {});
        }
        if (/[\x00-\x1f\x7f]/.test(row.name)) {
          throw argumentError('InvalidMarkingName');
        }
        let description: string | undefined;
        if (row.description !== undefined) {
          if (typeof row.description !== 'string') throw argumentError('InvalidMarkingDescription');
          description = row.description;
        }
        const parent = runtime.categories.get(entry.marking.categoryId)?.category;
        const lowered = row.name.trim().toLowerCase();
        for (const siblingId of parent?.markings ?? []) {
          if (siblingId === id) continue;
          const sibling = runtime.markings.get(siblingId);
          if (sibling && !sibling.marking.deleted && sibling.marking.name.trim().toLowerCase() === lowered) {
            throw argumentError('MarkingNameInCategoryAlreadyExists', {
              displayName: row.name,
              categoryId: entry.marking.categoryId,
            });
          }
        }
        entry.marking.name = row.name;
        if (description !== undefined) {
          entry.marking.description = description;
        } else {
          delete entry.marking.description;
        }
        state.mutationVersion++;
        return { kind: 'json', body: cloneMarking(entry.marking) };
      }

      // GET /api/v2/admin/markings/{markingId}
      if (!entry) {
        throw new StoreError(404, 'NOT_FOUND', 'MarkingNotFound', { markingId: id });
      }
      if (!canSeeCategory(ctx, entry.marking.categoryId)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'GetMarkingPermissionDenied', { markingId: id });
      }
      return { kind: 'json', body: cloneMarking(entry.marking) };
    }

    case 'markings.canonicalize': {
      requirePreview(url);
      if (reader && !reader.cbac) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'CanonicalizeMarkingsPermissionDenied', {});
      }
      if (!runtime.policy) throw argumentError('CbacUnavailable');
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const row = body as Record<string, unknown>;
      if (!Array.isArray(row.markingIds)) throw argumentError('InvalidMarkingIds');
      const requested: string[] = [];
      for (const item of row.markingIds) {
        if (typeof item !== 'string' || !item.trim()) throw argumentError('InvalidMarkingIds');
        requested.push(item);
      }

      const unique = [...new Set(requested)].sort();
      for (const id of unique) {
        const entry = runtime.markings.get(id);
        if (!entry) throw new StoreError(404, 'NOT_FOUND', 'MarkingNotFound', { markingId: id });
        if (!canSeeCategory(ctx, entry.marking.categoryId)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'CanonicalizeMarkingsPermissionDenied', {});
        }
        if (!runtime.knownCbac.has(id)) {
          throw argumentError('InvalidCbacMarking', { markingId: id });
        }
      }

      // Remove markings strictly implied by another marking in the supplied set.
      const impliedMap = new Map<string, Set<string>>();
      for (const id of unique) {
        const direct = runtime.policy.implications.get(id) ?? [];
        const closure = reachable(direct, runtime.policy.implications);
        closure.delete(id);
        impliedMap.set(id, closure);
      }
      const canonical = unique.filter(candidate => {
        for (const other of unique) {
          if (other === candidate) continue;
          const otherImpliesCandidate = impliedMap.get(other)!.has(candidate);
          if (!otherImpliesCandidate) continue;
          const candidateImpliesOther = impliedMap.get(candidate)!.has(other);
          if (!candidateImpliesOther || other < candidate) return false;
        }
        return true;
      });
      return { kind: 'json', body: { markingIds: canonical } };
    }

    case 'markings.flatten': {
      requirePreview(url);
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const row = body as Record<string, unknown>;
      if (!Array.isArray(row.markingExpressions)) {
        throw argumentError('InvalidJsonBody');
      }
      if (row.markingExpressions.length > MAX_FLATTEN_EXPRESSIONS) {
        throw argumentError('FlattenMarkingExpressionsBatchLimitExceeded', {
          maximumMarkingExpressionCount: MAX_FLATTEN_EXPRESSIONS,
          providedMarkingExpressionCount: row.markingExpressions.length,
        });
      }

      const parsedExpressions: Array<Array<string[]>> = [];
      const referencedIds = new Set<string>();
      for (const expr of row.markingExpressions) {
        if (!expr || typeof expr !== 'object' || Array.isArray(expr)) {
          throw argumentError('InvalidMarkingExpression');
        }
        const andVal = (expr as Record<string, unknown>).and;
        if (!Array.isArray(andVal)) throw argumentError('InvalidMarkingExpression');
        const clauses: Array<string[]> = [];
        for (const clause of andVal) {
          if (!clause || typeof clause !== 'object' || Array.isArray(clause)) {
            throw argumentError('InvalidMarkingExpression');
          }
          const orVal = (clause as Record<string, unknown>).or;
          if (!Array.isArray(orVal) || orVal.length === 0) {
            throw argumentError('InvalidMarkingExpression');
          }
          const clauseIds: string[] = [];
          for (const id of orVal) {
            if (typeof id !== 'string' || !id.trim()) throw argumentError('InvalidMarkingExpression');
            clauseIds.push(id);
            referencedIds.add(id);
          }
          clauses.push([...new Set(clauseIds)].sort());
        }
        parsedExpressions.push(clauses);
      }

      // Check existence and visibility of all referenced markings.
      const unauthorized: string[] = [];
      for (const id of [...referencedIds].sort()) {
        const entry = runtime.markings.get(id);
        if (!entry) throw new StoreError(404, 'NOT_FOUND', 'MarkingNotFound', { markingId: id });
        if (!canSeeCategory(ctx, entry.marking.categoryId)) unauthorized.push(id);
      }
      if (unauthorized.length > 0) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'FlattenMarkingExpressionsPermissionDenied', {
          markingIds: unauthorized,
        });
      }

      const implications = runtime.policy?.implications ?? new Map<string, string[]>();
      const results: Array<{ type: 'flattened'; markingIds: string[] } | { type: 'unflattenable' }> = [];

      for (const clauses of parsedExpressions) {
        const conjunctiveIds = new Set<string>();
        const disjunctiveByCategory = new Map<string, string[][]>();

        for (const clause of clauses) {
          const firstCategoryId = runtime.markings.get(clause[0])!.marking.categoryId;
          for (const id of clause) {
            if (runtime.markings.get(id)!.marking.categoryId !== firstCategoryId) {
              throw argumentError('InvalidMarkingClause', { reason: 'MultipleCategoriesInClause' });
            }
          }
          const category = runtime.categories.get(firstCategoryId)!.category;
          if (category.categoryType === 'CONJUNCTIVE') {
            if (clause.length > 1) {
              throw argumentError('InvalidMarkingClause', {
                reason: 'MultipleMarkingsInConjunctiveClause',
                categoryId: firstCategoryId,
              });
            }
            conjunctiveIds.add(clause[0]);
          } else {
            const list = disjunctiveByCategory.get(firstCategoryId) ?? [];
            list.push(clause);
            disjunctiveByCategory.set(firstCategoryId, list);
          }
        }

        let flattenable = true;
        const flatSet = new Set<string>(conjunctiveIds);
        for (const [, categoryClauses] of disjunctiveByCategory) {
          if (categoryClauses.length === 1) {
            for (const id of categoryClauses[0]) flatSet.add(id);
            continue;
          }
          // Find markings from these clauses that satisfy every clause in this disjunctive category
          // (accounting for implications when present).
          const universe = [...new Set(categoryClauses.flat())].sort();
          const satisfying = universe.filter(candidate => {
            const granted = reachable([candidate], implications);
            return categoryClauses.every(clause => clause.some(id => granted.has(id)));
          });
          if (satisfying.length === 0) {
            flattenable = false;
            break;
          }
          for (const id of satisfying) flatSet.add(id);
        }

        if (!flattenable) {
          results.push({ type: 'unflattenable' });
        } else {
          results.push({ type: 'flattened', markingIds: [...flatSet].sort() });
        }
      }

      return { kind: 'json', body: { results } };
    }

    case 'markings.parseClassifications': {
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const row = body as Record<string, unknown>;
      if (!Array.isArray(row.classificationStrings) || row.classificationStrings.some(s => typeof s !== 'string')) {
        throw argumentError('InvalidJsonBody');
      }
      const classificationStrings = row.classificationStrings as string[];
      if (reader && !reader.cbac) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'ParseClassificationsPermissionDenied', {
          classificationStrings,
        });
      }
      if (!runtime.policy) throw argumentError('CbacUnavailable');

      const layouts = [
        runtime.policy.banners.get('PORTION_MARKING'),
        runtime.policy.banners.get('BANNER_LINE'),
      ].filter((item): item is BannerLayout => Boolean(item));

      const parsed: Record<string, string[]> = {};
      const errors: Record<string, string> = {};

      for (const rawStr of classificationStrings) {
        if (!rawStr.trim()) {
          errors[rawStr] = 'Classification string cannot be empty';
          continue;
        }
        let matched: string[] | undefined;
        for (const layout of layouts) {
          matched = tryParseWithLayout(rawStr, layout);
          if (matched !== undefined) break;
        }
        if (matched === undefined) {
          errors[rawStr] = `Unable to parse classification string: ${rawStr}`;
          continue;
        }
        if (matched.some(id => !canSeeCategory(ctx, runtime.knownCbac.get(id)!))) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'ParseClassificationsPermissionDenied', {
            classificationStrings,
          });
        }
        parsed[rawStr] = matched;
      }

      return { kind: 'json', body: { parsed, errors } };
    }

    // -------------------- MarkingMember (3 ops) --------------------
    case 'markings.members': {
      const id = decodePathId(route.encodedId, 'InvalidMarkingId');
      const entry = runtime.markings.get(id);
      if (!entry) {
        if (reader && (!reader.manageMarkings && !reader.writableMarkings.has(id))) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'ListMarkingMembersPermissionDenied', { markingId: id });
        }
        throw new StoreError(404, 'NOT_FOUND', 'MarkingNotFound', { markingId: id });
      }
      if (
        !canSeeCategory(ctx, entry.marking.categoryId)
        || !canAdministerMarking(ctx, id, entry.marking.categoryId)
        || (reader && reader.markingMembersDenied.has(id))
      ) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'ListMarkingMembersPermissionDenied', { markingId: id });
      }
      const transitive = parseBoolParam(url, 'transitive');
      // Per @osdk/foundry.admin MarkingMember.list: ignores pageSize (still validates malformed values & pageToken).
      validateIgnoredPageSize(url.searchParams.get('pageSize'));
      const members = collectMarkingMembers(state, entry, transitive);
      const token = url.searchParams.get('pageToken');
      if (token !== null) {
        page(members, Math.max(members.length, 1), token, ['admin-marking-members', versionStamp, tokenScopeKey, id, transitive]);
      }
      return { kind: 'json', body: { data: members } };
    }

    case 'markings.members.add': {
      const id = decodePathId(route.encodedId, 'InvalidMarkingId');
      const entry = runtime.markings.get(id);
      if (!entry) {
        if (reader && !reader.manageMarkings && !reader.writableMarkings.has(id)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'AddMarkingMembersPermissionDenied', { markingId: id });
        }
        throw new StoreError(404, 'NOT_FOUND', 'MarkingNotFound', { markingId: id });
      }
      if (!canSeeCategory(ctx, entry.marking.categoryId) || !canAdministerMarking(ctx, id, entry.marking.categoryId)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'AddMarkingMembersPermissionDenied', { markingId: id });
      }
      if (entry.marking.deleted) {
        throw new StoreError(409, 'CONFLICT', 'MarkingDeleted', { markingId: id });
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const principalIds = parsePrincipalIdsArray((body as Record<string, unknown>).principalIds, false);
      // Validate atomically before mutating.
      const resolved = principalIds.map(pid => canSeePrincipal(ctx, pid));
      for (const member of resolved) {
        entry.members.set(member.principalId, member);
      }
      state.mutationVersion++;
      return { kind: 'empty' };
    }

    case 'markings.members.remove': {
      const id = decodePathId(route.encodedId, 'InvalidMarkingId');
      const entry = runtime.markings.get(id);
      if (!entry) {
        if (reader && !reader.manageMarkings && !reader.writableMarkings.has(id)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'RemoveMarkingMembersPermissionDenied', { markingId: id });
        }
        throw new StoreError(404, 'NOT_FOUND', 'MarkingNotFound', { markingId: id });
      }
      if (!canSeeCategory(ctx, entry.marking.categoryId) || !canAdministerMarking(ctx, id, entry.marking.categoryId)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'RemoveMarkingMembersPermissionDenied', { markingId: id });
      }
      if (entry.marking.deleted) {
        throw new StoreError(409, 'CONFLICT', 'MarkingDeleted', { markingId: id });
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const principalIds = parsePrincipalIdsArray((body as Record<string, unknown>).principalIds, false);
      for (const pid of principalIds) {
        entry.members.delete(pid);
      }
      state.mutationVersion++;
      return { kind: 'empty' };
    }

    // -------------------- MarkingRoleAssignment (3 ops) --------------------
    case 'markings.roleAssignments': {
      const id = decodePathId(route.encodedId, 'InvalidMarkingId');
      const entry = runtime.markings.get(id);
      if (!entry) {
        throw new StoreError(404, 'NOT_FOUND', 'MarkingNotFound', { markingId: id });
      }
      if (
        !canSeeCategory(ctx, entry.marking.categoryId)
        || (reader && reader.markingRoleAssignmentsDenied.has(id))
      ) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'ListMarkingRoleAssignmentsPermissionDenied', { markingId: id });
      }
      // Per @osdk/foundry.admin MarkingRoleAssignment.list: ignores pageSize (validates malformed values & pageToken).
      validateIgnoredPageSize(url.searchParams.get('pageSize'));
      const data = [...entry.roleAssignments.values()]
        .map(r => ({ principalType: r.principalType, principalId: r.principalId, role: r.role }))
        .sort((a, b) =>
          a.principalType.localeCompare(b.principalType)
          || a.principalId.localeCompare(b.principalId)
          || a.role.localeCompare(b.role),
        );
      const token = url.searchParams.get('pageToken');
      if (token !== null) {
        page(data, Math.max(data.length, 1), token, ['admin-marking-roles', versionStamp, tokenScopeKey, id]);
      }
      return { kind: 'json', body: { data } };
    }

    case 'markings.roleAssignments.add': {
      const id = decodePathId(route.encodedId, 'InvalidMarkingId');
      const entry = runtime.markings.get(id);
      if (!entry) {
        if (reader && !reader.manageMarkings && !reader.writableMarkings.has(id)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'AddMarkingRoleAssignmentsPermissionDenied', { markingId: id });
        }
        throw new StoreError(404, 'NOT_FOUND', 'MarkingNotFound', { markingId: id });
      }
      if (!canSeeCategory(ctx, entry.marking.categoryId) || !canAdministerMarking(ctx, id, entry.marking.categoryId)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'AddMarkingRoleAssignmentsPermissionDenied', { markingId: id });
      }
      if (entry.marking.deleted) {
        throw new StoreError(409, 'CONFLICT', 'MarkingDeleted', { markingId: id });
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const updates = parseRoleUpdates((body as Record<string, unknown>).roleAssignments);
      if (updates.length === 0) throw argumentError('InvalidMarkingRoleAssignments');
      if (entry.marking.organization !== undefined && updates.some(u => u.role === 'ADMINISTER')) {
        throw argumentError('OrganizationMarkingAdministerRoleNotSupported', {
          markingId: id,
          organizationRid: entry.marking.organization,
        });
      }
      // Validate principals atomically.
      const resolved = updates.map(u => ({
        ...canSeePrincipal(ctx, u.principalId),
        role: u.role,
      }));
      for (const assignment of resolved) {
        entry.roleAssignments.set(`${assignment.principalId}:${assignment.role}`, assignment);
      }
      state.mutationVersion++;
      return { kind: 'empty' };
    }

    case 'markings.roleAssignments.remove': {
      const id = decodePathId(route.encodedId, 'InvalidMarkingId');
      const entry = runtime.markings.get(id);
      if (!entry) {
        if (reader && !reader.manageMarkings && !reader.writableMarkings.has(id)) {
          throw new StoreError(403, 'PERMISSION_DENIED', 'RemoveMarkingRoleAssignmentsPermissionDenied', { markingId: id });
        }
        throw new StoreError(404, 'NOT_FOUND', 'MarkingNotFound', { markingId: id });
      }
      if (!canSeeCategory(ctx, entry.marking.categoryId) || !canAdministerMarking(ctx, id, entry.marking.categoryId)) {
        throw new StoreError(403, 'PERMISSION_DENIED', 'RemoveMarkingRoleAssignmentsPermissionDenied', { markingId: id });
      }
      if (entry.marking.deleted) {
        throw new StoreError(409, 'CONFLICT', 'MarkingDeleted', { markingId: id });
      }
      const body = await readJsonBody(io);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw argumentError('InvalidJsonBody');
      }
      const updates = parseRoleUpdates((body as Record<string, unknown>).roleAssignments);
      if (updates.length === 0) throw argumentError('InvalidMarkingRoleAssignments');
      if (entry.marking.organization !== undefined && updates.some(u => u.role === 'ADMINISTER')) {
        throw argumentError('OrganizationMarkingAdministerRoleNotSupported', {
          markingId: id,
          organizationRid: entry.marking.organization,
        });
      }
      // Guard against removing all administrators from a non-Organization marking.
      if (entry.marking.organization === undefined) {
        const currentAdmins = [...entry.roleAssignments.values()]
          .filter(r => r.role === 'ADMINISTER')
          .map(r => r.principalId)
          .sort();
        if (currentAdmins.length > 0) {
          const removingAdmins = new Set(updates.filter(u => u.role === 'ADMINISTER').map(u => u.principalId));
          const remaining = currentAdmins.filter(pid => !removingAdmins.has(pid));
          if (remaining.length === 0) {
            throw argumentError('RemoveMarkingRoleAssignmentsRemoveAllAdministratorsNotAllowed', {
              markingId: id,
              currentAdministrators: currentAdmins,
            });
          }
        }
      }
      for (const u of updates) {
        entry.roleAssignments.delete(`${u.principalId}:${u.role}`);
      }
      state.mutationVersion++;
      return { kind: 'empty' };
    }

    // -------------------- Existing CBAC (2 ops, preserved) --------------------
    case 'cbac.banner':
    case 'cbac.restrictions': {
      const search = url.searchParams;
      const requested = [...new Set(search.getAll('markingIds').flatMap(value => (value ? value.split(',') : [])))].sort();
      const deniedError = route.kind === 'cbac.banner'
        ? 'GetCbacBannerPermissionDenied'
        : 'GetCbacMarkingRestrictionInfoPermissionDenied';
      if (reader && !reader.cbac) {
        throw new StoreError(403, 'PERMISSION_DENIED', deniedError, { markingIds: requested });
      }
      if (route.kind === 'cbac.restrictions') {
        requirePreview(url);
      }
      if (!runtime.policy) throw argumentError('CbacUnavailable');
      const marks = new Set(requested.filter(id => runtime.knownCbac.has(id)));
      if ([...marks].some(id => !canSeeCategory(ctx, runtime.knownCbac.get(id)!))) {
        throw new StoreError(403, 'PERMISSION_DENIED', deniedError, { markingIds: requested });
      }
      if (route.kind === 'cbac.banner') {
        const displayType = search.get('displayType') ?? 'PORTION_MARKING';
        if (displayType !== 'PORTION_MARKING' && displayType !== 'BANNER_LINE') {
          throw argumentError('UnknownClassificationBannerDisplayType', { displayType });
        }
        return { kind: 'json', body: renderBanner(marks, runtime.policy, displayType) };
      }
      if (marks.size !== requested.length) {
        throw new StoreError(404, 'NOT_FOUND', 'CbacMarkingRestrictionsNotFound');
      }
      const currentUserId = reader ? reader.currentUserId : state.defaultCurrentUserId;
      const current = currentUserId ? state.users.get(currentUserId) : undefined;
      if (!current || current.user.status !== 'ACTIVE' || !current.markings) {
        throw new StoreError(403, 'PERMISSION_DENIED', deniedError, { markingIds: requested });
      }
      const effectiveMemberships = runtime.getUserEffectiveMarkings(current.user.id, current.markings);
      return { kind: 'json', body: evaluateMarkingRestrictions(marks, effectiveMemberships, runtime, runtime.policy, ctx) };
    }
  }
}
