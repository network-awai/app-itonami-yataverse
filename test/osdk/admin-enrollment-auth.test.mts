import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { startOsdkServer } from '../../src/osdk/server.mts';
import {
  assertAdminEnrollmentAuthClients,
  createAdminEnrollmentAuthFixture,
} from '../foundry/admin-enrollment-auth.mts';
import { deleteProbe } from './load.mts';

test('Admin v2 Enrollments/AuthenticationProviders/EnrollmentRoleAssignments/Hosts/ExpirationPolicy/ProviderInfos/CbacBanner.getForResources (17 ops) contract matches across three official TypeScript clients on Node', async t => {
  await assertAdminEnrollmentAuthClients(t, async () => {
    const token = randomBytes(32).toString('base64url');
    const server = await startOsdkServer({
      models: [deleteProbe()],
      token,
      seed: false,
      adminDirectory: createAdminEnrollmentAuthFixture(),
    });
    return {
      base: server.url,
      token,
      transport: fetch,
      close: () => server.close(),
    };
  });
});
