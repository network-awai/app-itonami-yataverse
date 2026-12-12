import { createHash } from 'node:crypto';
import { StoreError } from '../../src/osdk/store.mts';

export const ADMIN_READ_SCOPE = 'api:admin-read';

export type UserStatus = 'ACTIVE' | 'DELETED';
export type AdminPrincipal = { issuer: string; subject: string; clientId?: string };
export type User = {
  id: string;
  username: string;
  realm: string;
  status: UserStatus;
  attributes: Record<string, string[]>;
  givenName?: string;
  familyName?: string;
  email?: string;
  organization?: string;
};
type RecordEntry = { user: User; markings?: string[] };
type Reader = {
  currentUserId?: string;
  users: Set<string>;
  markingUsers: Set<string>;
  markingCategories?: Set<string>;
  cbac: boolean;
};

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid directory record');
  return value as Record<string, unknown>;
}

export function nonempty(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid directory identifier');
  return value;
}

export function strings(value: unknown): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new Error('Invalid directory string list');
  return value;
}

function userStatus(value: unknown): UserStatus {
  if (value !== 'ACTIVE' && value !== 'DELETED') throw new Error('Invalid directory user status');
  return value;
}

function userRecord(input: unknown): RecordEntry {
  const { profile, markings } = record(input);
  const row = record(profile);
  const attributes = Object.fromEntries(Object.entries(record(row.attributes)).map(([key, value]) => [key, strings(value)]));
  const user: User = { id: nonempty(row.id), username: nonempty(row.username), realm: nonempty(row.realm), status: userStatus(row.status), attributes };
  for (const field of ['givenName', 'familyName', 'email', 'organization'] as const) {
    const value = row[field];
    if (value === undefined) continue;
    if (typeof value !== 'string') throw new Error('Invalid directory user field');
    user[field] = value;
  }
  return { user, markings: markings === undefined ? undefined : strings(markings).map(nonempty) };
}

function principalKey(principal: AdminPrincipal): string {
  return JSON.stringify([principal.issuer, principal.subject, principal.clientId]);
}

function directory(raw: unknown) {
  if (typeof raw !== 'string') throw new Error('Missing directory');
  const config = record(JSON.parse(raw));
  if (!Array.isArray(config.users) || !Array.isArray(config.readers)) throw new Error('Invalid directory');

  const users = new Map<string, RecordEntry>();
  for (const row of config.users) {
    const entry = userRecord(row);
    if (users.has(entry.user.id)) throw new Error('Duplicate directory user');
    users.set(entry.user.id, entry);
  }

  const readers = new Map<string, Reader>();
  for (const input of config.readers) {
    const row = record(input);
    const key = principalKey({ issuer: nonempty(row.issuer), subject: nonempty(row.subject), clientId: nonempty(row.clientId) });
    const currentUserId = row.currentUserId === undefined ? undefined : nonempty(row.currentUserId);
    const visibleUsers = strings(row.users);
    const markingUsers = strings(row.markingUsers);
    if (readers.has(key)
        || (currentUserId !== undefined && !users.has(currentUserId))
        || visibleUsers.some(id => !users.has(id))
        || markingUsers.some(id => users.get(id)?.markings === undefined)) {
      throw new Error('Invalid directory reader');
    }
    const markingCategories = row.markingCategories === undefined ? undefined : new Set(strings(row.markingCategories).map(nonempty));
    if (row.cbac !== undefined && typeof row.cbac !== 'boolean') throw new Error('Invalid CBAC reader grant');
    readers.set(key, {
      currentUserId, users: new Set(visibleUsers), markingUsers: new Set(markingUsers),
      markingCategories, cbac: row.cbac === true,
    });
  }
  return { users, readers, markingDirectory: config.markingDirectory, revision: createHash('sha256').update(raw).digest('base64url') };
}

export function readAdminView(raw: unknown, principal: AdminPrincipal, permissionError: string) {
  let catalog;
  try {
    catalog = directory(raw);
  } catch {
    throw new StoreError(503, 'UNAVAILABLE', 'AdminApiUnavailable');
  }
  const key = principalKey(principal);
  const reader = catalog.readers.get(key);
  if (!reader) throw new StoreError(403, 'PERMISSION_DENIED', permissionError);
  return { catalog, reader, key };
}
