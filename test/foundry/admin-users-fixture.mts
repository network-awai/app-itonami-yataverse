import assert from 'node:assert/strict';
import { createPlatformClient } from '@osdk/client';
import { Users } from '@osdk/foundry.admin';

const origin = 'https://yataverse.com';
const issuer = 'https://auth.awai.network';
const subject = 'admin-fixture-subject';
export const adminReader = { issuer, subject, clientId: 'admin-view' };
export const alternateAdminReader = { issuer, subject, clientId: 'other-admin-view' };

const profile = (id: string, username: string, status: 'ACTIVE' | 'DELETED' = 'ACTIVE') => ({
  id, username, realm: 'fixture-realm', status, attributes: { department: ['Test'] },
});
const first = { ...profile('user-a', 'first'), givenName: 'First', email: 'first@example.invalid' };
const second = profile('user-b', 'second');
const third = profile('user-c', 'third');
const deleted = profile('user-d', 'deleted', 'DELETED');
const hidden = profile('hidden-user', 'hidden');

export function adminDirectoryFixture() {
  return {
    users: [
      { profile: first, markings: ['visible-marking'] },
      { profile: second, markings: [] },
      { profile: third, markings: ['hidden-membership'] },
      { profile: deleted, markings: [] },
      { profile: hidden, markings: ['hidden-user-marking'] },
    ],
    readers: [
      { ...adminReader, currentUserId: first.id, users: [deleted.id, third.id, second.id, first.id], markingUsers: [first.id, second.id, deleted.id] },
      { ...alternateAdminReader, currentUserId: third.id, users: [third.id], markingUsers: [] },
    ],
  };
}

export async function assertAdminUsers(fetcher: typeof fetch, bearer: string, alternate: string, ontologyOnly: string) {
  const client = (access: string) => createPlatformClient(origin, async () => access, undefined, fetcher);
  const sdk = client(bearer);
  const other = client(alternate);
  assert.deepEqual(await Users.getCurrent(sdk), first);
  assert.deepEqual(await Users.getCurrent(other), third);
  assert.deepEqual(await Users.get(sdk, second.id), second);
  assert.deepEqual(await Users.get(sdk, deleted.id, { status: 'DELETED' }), deleted);
  assert.deepEqual(await Users.list(sdk, { include: 'DELETED' }), { data: [deleted] });
  assert.deepEqual(await Users.getMarkings(sdk, first.id), { view: ['visible-marking'] });
  assert.deepEqual(await Users.getMarkings(sdk, second.id), { view: [] });

  const firstPage = await Users.list(sdk, { pageSize: 2 });
  assert.deepEqual(firstPage.data, [first, second]);
  assert.ok(firstPage.nextPageToken);
  const next = { pageSize: 2, pageToken: firstPage.nextPageToken };
  assert.deepEqual(await Users.list(sdk, next), { data: [third] });
  await assert.rejects(Users.list(other, next), { errorName: 'InvalidPageToken' });
  await assert.rejects(Users.list(sdk, { ...next, include: 'DELETED' }), { errorName: 'InvalidPageToken' });
  await assert.rejects(Users.list(sdk, { pageSize: 0 }), { errorName: 'InvalidPageSize' });
  await assert.rejects(Users.get(sdk, deleted.id), { errorName: 'UserDeleted' });
  await assert.rejects(Users.get(sdk, first.id, { status: 'DELETED' }), { errorName: 'UserIsActive' });
  await assert.rejects(Users.get(sdk, hidden.id), { errorName: 'UserNotFound' });
  await assert.rejects(Users.getMarkings(sdk, hidden.id), { errorName: 'UserNotFound' });
  await assert.rejects(Users.getMarkings(sdk, third.id), { errorName: 'GetMarkingsUserPermissionDenied' });
  await assert.rejects(Users.getMarkings(sdk, deleted.id), { errorName: 'UserDeleted' });
  await assert.rejects(Users.getCurrent(client(ontologyOnly)), { errorName: 'PermissionDenied' });
}
