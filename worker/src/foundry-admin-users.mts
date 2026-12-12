import { page } from '../../src/osdk/query.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { readAdminView, type AdminPrincipal, type UserStatus, type User } from './foundry-admin-view.mts';

const usersPath = '/api/v2/admin/users';

export function adminUserRoute(path: string) {
  if (path === usersPath) return { kind: 'list' } as const;
  if (path === usersPath + '/getCurrent') return { kind: 'current' } as const;
  const match = /^\/api\/v2\/admin\/users\/([^/]+)(\/getMarkings)?$/.exec(path);
  if (!match || ['getBatch', 'search'].includes(match[1])) return undefined;
  return { kind: match[2] ? 'markings' : 'get', encodedId: match[1] } as const;
}

type UserRoute = NonNullable<ReturnType<typeof adminUserRoute>>;

export function adminUserPermissionError(route: UserRoute): string {
  return route.kind === 'markings' ? 'GetMarkingsUserPermissionDenied' : 'PermissionDenied';
}

function notFound(userId?: string): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'UserNotFound', userId === undefined ? {} : { userId });
}

function requestedStatus(url: URL, key: string): UserStatus {
  const value = url.searchParams.get(key);
  if (value === null || value === 'ACTIVE') return 'ACTIVE';
  if (value === 'DELETED') return 'DELETED';
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidUserStatus');
}

function requireStatus(user: User, status: UserStatus): User {
  if (user.status === status) return user;
  throw new StoreError(400, 'INVALID_ARGUMENT', user.status === 'DELETED' ? 'UserDeleted' : 'UserIsActive', { principalId: user.id });
}

function userId(encoded: string): string {
  try {
    return decodeURIComponent(encoded);
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidUserId');
  }
}

export function readAdminUser(route: UserRoute, url: URL, rawDirectory: unknown, principal: AdminPrincipal) {
  const { catalog, reader, key } = readAdminView(rawDirectory, principal, adminUserPermissionError(route));
  if (route.kind === 'current') {
    const current = reader.currentUserId && catalog.users.get(reader.currentUserId);
    if (!current) throw notFound();
    return requireStatus(current.user, 'ACTIVE');
  }
  if (route.kind === 'list') {
    const status = requestedStatus(url, 'include');
    const visible = Array.from(reader.users).sort().map(id => catalog.users.get(id)!.user).filter(user => user.status === status);
    const size = url.searchParams.get('pageSize');
    return page(visible, size, url.searchParams.get('pageToken'), ['admin-users', catalog.revision, key, status, size]);
  }
  const id = userId(route.encodedId);
  if (route.kind === 'markings') {
    if (!reader.markingUsers.has(id)) {
      if (reader.users.has(id)) throw new StoreError(403, 'PERMISSION_DENIED', adminUserPermissionError(route), { userId: id });
      throw notFound(id);
    }
    const entry = catalog.users.get(id)!;
    requireStatus(entry.user, 'ACTIVE');
    return { view: entry.markings! };
  }
  if (!reader.users.has(id)) throw notFound(id);
  return requireStatus(catalog.users.get(id)!.user, requestedStatus(url, 'status'));
}
