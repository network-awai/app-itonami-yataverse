import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { startOsdkServer } from '../../src/osdk/server.mts';
import {
  assertAdminOrganizationsClients,
  createAdminOrganizationsFixture,
} from '../foundry/admin-organizations.mts';
import { deleteProbe } from './load.mts';

test('Admin v2 Organizations/OrganizationGuestMembers/OrganizationRoleAssignments/Roles (12 ops) contract matches across three official TypeScript clients on Node', async t => {
  await assertAdminOrganizationsClients(t, async () => {
    const token = randomBytes(32).toString('base64url');
    const server = await startOsdkServer({
      models: [deleteProbe()],
      token,
      seed: false,
      adminDirectory: createAdminOrganizationsFixture(),
    });
    return {
      base: server.url,
      token,
      transport: fetch,
      close: () => server.close(),
    };
  });
});
