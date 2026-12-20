import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { startOsdkServer } from '../../src/osdk/server.mts';
import {
  assertAdminMarkingsClients,
  createAdminMarkingsFixture,
} from '../foundry/admin-markings.mts';
import { deleteProbe } from './load.mts';

test('Admin v2 Markings/MarkingCategories/MarkingMembers/MarkingRoleAssignments (18 ops) contract matches across three official TypeScript clients on Node', async t => {
  await assertAdminMarkingsClients(t, async () => {
    const token = randomBytes(32).toString('base64url');
    const server = await startOsdkServer({
      models: [deleteProbe()],
      token,
      seed: false,
      adminDirectory: createAdminMarkingsFixture(),
    });
    return {
      base: server.url,
      token,
      transport: fetch,
      close: () => server.close(),
    };
  });
});
