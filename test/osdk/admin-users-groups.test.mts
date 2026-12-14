import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { startOsdkServer } from '../../src/osdk/server.mts';
import {
  assertAdminUsersGroupsClients,
  createAdminUsersGroupsFixture,
} from '../foundry/admin-users-groups.mts';
import { deleteProbe } from './load.mts';

test('Admin v2 Users/Groups/GroupMembers/GroupMemberships (21 ops) contract matches across three official TypeScript clients on Node', async t => {
  await assertAdminUsersGroupsClients(t, async () => {
    const token = randomBytes(32).toString('base64url');
    const server = await startOsdkServer({
      models: [deleteProbe()],
      token,
      seed: false,
      adminDirectory: createAdminUsersGroupsFixture(),
    });
    return {
      base: server.url,
      token,
      transport: fetch,
      close: () => server.close(),
    };
  });
});
