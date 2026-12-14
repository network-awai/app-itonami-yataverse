import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import {
  Groups,
  Markings,
  OrganizationGuestMembers,
  OrganizationRoleAssignments,
  Organizations,
  Roles,
  Users,
} from '@osdk/foundry.admin';
import type { AdminDirectoryConfig } from '../../src/osdk/admin-users-groups.mts';
import {
  ADMIN_ORG_ALPHA,
  ADMIN_ORG_BETA,
  ADMIN_REALM,
  GROUP_ENG_ID,
  GROUP_PLATFORM_ID,
  GROUP_SECURITY_ID,
  USER_ALICE_ID,
  USER_BOB_ID,
  USER_CAROL_ID,
  USER_DELETED_ID,
  USER_MISSING_ID,
} from './admin-users-groups.mts';
import { CAT_ORG_ID, MARKING_ORG_ALPHA_ID } from './admin-markings.mts';

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

export const ADMIN_ENROLLMENT_RID = 'ri.control-panel..enrollment.00000000-0000-4000-8000-0000000000e1';
export const ADMIN_ENROLLMENT_MISSING_RID = 'ri.control-panel..enrollment.00000000-0000-4000-8000-000000000999';
export const ADMIN_ORG_MISSING = 'ri.multipass..organization.00000000-0000-4000-8000-000000000999';

export const MARKING_ORG_BETA_ID = 'm-org-beta';

export const ROLE_ORG_ADMIN_ID = 'organization:administrator';
export const ROLE_ORG_EDITOR_ID = 'organization:editor';
export const ROLE_ORG_VIEWER_ID = 'organization:viewer';
export const ROLE_ENROLLMENT_ADMIN_ID = 'enrollment:administrator';
export const ROLE_MISSING_ID = 'organization:nonexistent-999';

const CREATED_TIME = '2026-01-01T00:00:00.000Z';

export function createAdminOrganizationsFixture(): AdminDirectoryConfig {
  return {
    defaultRealm: ADMIN_REALM,
    currentUserId: USER_ALICE_ID,
    users: [
      {
        profile: {
          id: USER_ALICE_ID,
          username: 'alice.chen',
          givenName: 'Alice',
          familyName: 'Chen',
          email: 'alice.chen@example.invalid',
          realm: ADMIN_REALM,
          organization: ADMIN_ORG_ALPHA,
          status: 'ACTIVE',
          attributes: { department: ['Engineering'] },
        },
        markings: [MARKING_ORG_ALPHA_ID],
      },
      {
        profile: {
          id: USER_BOB_ID,
          username: 'bob.sato',
          givenName: 'Bob',
          familyName: 'Sato',
          email: 'bob.sato@example.invalid',
          realm: ADMIN_REALM,
          organization: ADMIN_ORG_ALPHA,
          status: 'ACTIVE',
          attributes: { department: ['Platform'] },
        },
        markings: [MARKING_ORG_ALPHA_ID],
      },
      {
        profile: {
          id: USER_CAROL_ID,
          username: 'carol.alvarez',
          givenName: 'Carol',
          familyName: 'Alvarez',
          email: 'carol.alvarez@example.invalid',
          realm: ADMIN_REALM,
          organization: ADMIN_ORG_BETA,
          status: 'ACTIVE',
          attributes: { department: ['Security'] },
        },
        markings: [MARKING_ORG_BETA_ID],
      },
      {
        profile: {
          id: USER_DELETED_ID,
          username: 'dave.deleted',
          givenName: 'Dave',
          familyName: 'Deleted',
          realm: ADMIN_REALM,
          organization: ADMIN_ORG_ALPHA,
          status: 'DELETED',
          attributes: {},
        },
        markings: [],
      },
    ],
    groups: [
      {
        id: GROUP_ENG_ID,
        name: 'Engineering Core',
        description: 'Top-level engineering group',
        realm: ADMIN_REALM,
        organizations: [ADMIN_ORG_ALPHA],
        attributes: { team: ['core'] },
        members: [
          { principalType: 'GROUP', principalId: GROUP_PLATFORM_ID },
          { principalType: 'USER', principalId: USER_CAROL_ID },
        ],
      },
      {
        id: GROUP_PLATFORM_ID,
        name: 'Platform Runtime',
        description: 'Runtime sub-group nested under Engineering Core',
        realm: ADMIN_REALM,
        organizations: [ADMIN_ORG_ALPHA],
        attributes: { tier: ['infra'] },
        members: [
          { principalType: 'USER', principalId: USER_ALICE_ID },
          { principalType: 'USER', principalId: USER_BOB_ID },
        ],
      },
      {
        id: GROUP_SECURITY_ID,
        name: 'Security Review',
        description: 'Security reviewers',
        realm: ADMIN_REALM,
        organizations: [ADMIN_ORG_BETA],
        attributes: { team: ['security'] },
        members: [
          { principalType: 'USER', principalId: USER_CAROL_ID },
        ],
      },
    ],
    markingDirectory: {
      defaultCreatedTime: CREATED_TIME,
      categories: [
        {
          id: CAT_ORG_ID,
          name: 'Organization',
          description: 'Organization boundary markings',
          categoryType: 'CONJUNCTIVE',
          markingType: 'MANDATORY',
          markings: [MARKING_ORG_ALPHA_ID, MARKING_ORG_BETA_ID],
          deleted: false,
          createdTime: CREATED_TIME,
        },
      ],
      markings: [
        {
          id: MARKING_ORG_ALPHA_ID,
          categoryId: CAT_ORG_ID,
          name: 'Alpha Organization',
          organization: ADMIN_ORG_ALPHA,
          deleted: false,
          createdTime: CREATED_TIME,
          members: [{ principalType: 'USER', principalId: USER_ALICE_ID }],
          roleAssignments: [{ principalType: 'USER', principalId: USER_ALICE_ID, role: 'USE' }],
        },
        {
          id: MARKING_ORG_BETA_ID,
          categoryId: CAT_ORG_ID,
          name: 'Beta Organization',
          organization: ADMIN_ORG_BETA,
          deleted: false,
          createdTime: CREATED_TIME,
          members: [{ principalType: 'USER', principalId: USER_CAROL_ID }],
          roleAssignments: [{ principalType: 'USER', principalId: USER_CAROL_ID, role: 'USE' }],
        },
      ],
    },
    organizationDirectory: {
      enrollments: [ADMIN_ENROLLMENT_RID],
      administratorRoleId: ROLE_ORG_ADMIN_ID,
      defaultAvailableRoleIds: [ROLE_ORG_ADMIN_ID, ROLE_ORG_EDITOR_ID, ROLE_ORG_VIEWER_ID],
      roles: [
        {
          id: ROLE_ORG_ADMIN_ID,
          displayName: 'Organization Administrator',
          description: 'Full administrative control over an Organization',
          operations: ['organization:administer', 'organization:read', 'organization:write'],
          canAssigns: [ROLE_ORG_ADMIN_ID, ROLE_ORG_EDITOR_ID, ROLE_ORG_VIEWER_ID],
          roleSetId: 'organization-roles',
          name: 'Organization Administrator',
          isDefault: true,
          type: 'ORGANIZATION',
        },
        {
          id: ROLE_ORG_EDITOR_ID,
          displayName: 'Organization Editor',
          description: 'Edit metadata and memberships within an Organization',
          operations: ['organization:read', 'organization:write'],
          canAssigns: [ROLE_ORG_VIEWER_ID],
          roleSetId: 'organization-roles',
          name: 'Organization Editor',
          isDefault: false,
          type: 'ORGANIZATION',
        },
        {
          id: ROLE_ORG_VIEWER_ID,
          displayName: 'Organization Viewer',
          description: 'Read-only access to Organization metadata',
          operations: ['organization:read'],
          canAssigns: [],
          roleSetId: 'organization-roles',
          name: 'Organization Viewer',
          isDefault: true,
          type: 'ORGANIZATION',
        },
        {
          id: ROLE_ENROLLMENT_ADMIN_ID,
          displayName: 'Enrollment Administrator',
          description: 'Enrollment-level administrative role',
          operations: ['enrollment:administer'],
          canAssigns: [ROLE_ORG_ADMIN_ID],
          roleSetId: 'enrollment-roles',
          name: 'Enrollment Administrator',
          isDefault: false,
          type: 'ORGANIZATION',
        },
      ],
      organizations: [
        {
          rid: ADMIN_ORG_ALPHA,
          name: 'Alpha Organization',
          description: 'Primary engineering organization',
          markingId: MARKING_ORG_ALPHA_ID,
          host: 'alpha.awai.example',
          enrollmentRid: ADMIN_ENROLLMENT_RID,
          availableRoleIds: [ROLE_ORG_ADMIN_ID, ROLE_ORG_EDITOR_ID, ROLE_ORG_VIEWER_ID],
          guestMembers: [
            { principalType: 'USER', principalId: USER_CAROL_ID },
          ],
          roleAssignments: [
            { principalType: 'USER', principalId: USER_ALICE_ID, roleId: ROLE_ORG_ADMIN_ID },
            { principalType: 'GROUP', principalId: GROUP_ENG_ID, roleId: ROLE_ORG_VIEWER_ID },
          ],
        },
        {
          rid: ADMIN_ORG_BETA,
          name: 'Beta Organization',
          description: 'Security review organization',
          markingId: MARKING_ORG_BETA_ID,
          host: 'beta.awai.example',
          enrollmentRid: ADMIN_ENROLLMENT_RID,
          availableRoleIds: [ROLE_ORG_ADMIN_ID, ROLE_ORG_VIEWER_ID],
          guestMembers: [],
          roleAssignments: [
            { principalType: 'USER', principalId: USER_CAROL_ID, roleId: ROLE_ORG_ADMIN_ID },
          ],
        },
      ],
    },
  };
}

function createOrganizationsObserver(base: string, transport: typeof fetch) {
  const origin = new URL(base).origin;
  const observations: string[] = [];
  const counts: Record<string, number> = {};
  let calls = 0;

  const normalizeSearch = (url: URL) => {
    const entries = [...url.searchParams.entries()];
    entries.sort(([ka, va], [kb, vb]) => ka.localeCompare(kb) || va.localeCompare(vb));
    return entries;
  };

  const normalizeValue = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(item => normalizeValue(item));
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) {
        if (k === 'errorInstanceId') {
          assert.equal(typeof v, 'string');
          assert.ok((v as string).length > 0);
          continue;
        }
        if (k === 'errorDescription') continue;
        out[k] = normalizeValue(v);
      }
      return out;
    }
    return value;
  };

  const observe: typeof fetch = async (input, init) => {
    const req = new Request(input instanceof Request ? input.clone() : input, init);
    const url = new URL(req.url);
    assert.equal(url.origin, origin, 'unexpected outbound host: ' + url.origin);
    const reqBytes = new Uint8Array(await req.clone().arrayBuffer());
    const reqType = req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    let reqSummary: unknown = null;
    if (reqBytes.byteLength > 0) {
      if (reqType === 'application/json') {
        try {
          reqSummary = normalizeValue(JSON.parse(new TextDecoder().decode(reqBytes)));
        } catch {
          reqSummary = { rawText: new TextDecoder().decode(reqBytes) };
        }
      } else {
        reqSummary = { bytes: reqBytes.byteLength, sha256: digest(reqBytes) };
      }
    }

    const res = await transport(input, init);
    const resBytes = new Uint8Array(await res.clone().arrayBuffer());
    const resType = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    let resSummary: unknown = null;
    if (res.status !== 204 && resBytes.byteLength > 0) {
      if (resType === 'application/json') {
        resSummary = normalizeValue(JSON.parse(new TextDecoder().decode(resBytes)));
      } else {
        resSummary = { bytes: resBytes.byteLength, sha256: digest(resBytes) };
      }
    }

    const signature = `${req.method} ${url.pathname}`;
    calls++;
    counts[signature] = (counts[signature] ?? 0) + 1;
    observations.push(JSON.stringify({
      method: req.method,
      path: url.pathname,
      search: normalizeSearch(url),
      req: reqSummary,
      status: res.status,
      contentType: resType,
      allow: res.headers.get('allow') ?? null,
      res: resSummary,
    }));
    return res;
  };

  return {
    observe,
    summary() {
      return {
        calls,
        counts: Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))),
        digest: digest(observations.join('\n')),
        observations: [...observations],
      };
    },
  };
}

export interface AdminOrganizationsTarget {
  base: string;
  token: string;
  transport: typeof fetch;
  close(): Promise<void>;
}

export async function assertAdminOrganizationsClients(
  t: TestContext,
  open: (version: string) => Promise<AdminOrganizationsTarget>,
): Promise<void> {
  const reference: string[] = [];

  for (const [version, pkg] of implementations) {
    await t.test(`admin organizations/roles client ${version}`, async sub => {
      const target = await open(version);
      sub.after(() => target.close());

      const { createPlatformClient } = await import(pkg) as typeof import('@osdk/client');
      const { observe, summary } = createOrganizationsObserver(target.base, target.transport);
      const platform = createPlatformClient(target.base, async () => target.token, undefined, observe);

      const raw = (path: string, init: RequestInit = {}) =>
        observe(new URL(path, target.base), init);
      const authed = (path: string, init: RequestInit = {}) =>
        raw(path, {
          ...init,
          headers: {
            authorization: `Bearer ${target.token}`,
            ...(init.headers as Record<string, string> | undefined),
          },
        });

      // =========================================================================
      // 1. Organization (4 ops): get, listAvailableRoles, create, replace
      // =========================================================================

      // Organizations.get
      const alpha = await Organizations.get(platform, ADMIN_ORG_ALPHA);
      assert.deepEqual(alpha, {
        rid: ADMIN_ORG_ALPHA,
        name: 'Alpha Organization',
        description: 'Primary engineering organization',
        markingId: MARKING_ORG_ALPHA_ID,
        host: 'alpha.awai.example',
      });
      const beta = await Organizations.get(platform, ADMIN_ORG_BETA);
      assert.equal(beta.name, 'Beta Organization');
      assert.equal(beta.markingId, MARKING_ORG_BETA_ID);
      await assert.rejects(
        Organizations.get(platform, ADMIN_ORG_MISSING),
        { statusCode: 404, errorName: 'OrganizationNotFound', parameters: { organizationRid: ADMIN_ORG_MISSING } },
      );

      // Organizations.listAvailableRoles (returns _Core.Role shape)
      const alphaRoles = await Organizations.listAvailableRoles(platform, ADMIN_ORG_ALPHA);
      assert.deepEqual(alphaRoles.data, [
        {
          id: ROLE_ORG_ADMIN_ID,
          roleSetId: 'organization-roles',
          name: 'Organization Administrator',
          description: 'Full administrative control over an Organization',
          isDefault: true,
          type: 'ORGANIZATION',
          operations: ['organization:administer', 'organization:read', 'organization:write'],
        },
        {
          id: ROLE_ORG_EDITOR_ID,
          roleSetId: 'organization-roles',
          name: 'Organization Editor',
          description: 'Edit metadata and memberships within an Organization',
          isDefault: false,
          type: 'ORGANIZATION',
          operations: ['organization:read', 'organization:write'],
        },
        {
          id: ROLE_ORG_VIEWER_ID,
          roleSetId: 'organization-roles',
          name: 'Organization Viewer',
          description: 'Read-only access to Organization metadata',
          isDefault: true,
          type: 'ORGANIZATION',
          operations: ['organization:read'],
        },
      ]);
      const betaRoles = await Organizations.listAvailableRoles(platform, ADMIN_ORG_BETA);
      assert.deepEqual(betaRoles.data.map(r => r.id), [ROLE_ORG_ADMIN_ID, ROLE_ORG_VIEWER_ID]);
      await assert.rejects(
        Organizations.listAvailableRoles(platform, ADMIN_ORG_MISSING),
        { statusCode: 404, errorName: 'OrganizationNotFound', parameters: { organizationRid: ADMIN_ORG_MISSING } },
      );

      // Raw pageSize / pageToken validation on listAvailableRoles
      const badAvailPageSize = await authed(`/api/v2/admin/organizations/${encodeURIComponent(ADMIN_ORG_ALPHA)}/listAvailableRoles?pageSize=0`);
      assert.equal(badAvailPageSize.status, 400);
      assert.equal((await badAvailPageSize.json()).errorName, 'InvalidPageSize');
      const badAvailToken = await authed(`/api/v2/admin/organizations/${encodeURIComponent(ADMIN_ORG_ALPHA)}/listAvailableRoles?pageToken=invalid-token`);
      assert.equal(badAvailToken.status, 400);
      assert.equal((await badAvailToken.json()).errorName, 'InvalidPageToken');

      // Organizations.create (@beta -> preview=true required)
      await assert.rejects(
        Organizations.create(platform, {
          name: 'Gamma Organization',
          enrollmentRid: ADMIN_ENROLLMENT_RID,
          administrators: [USER_ALICE_ID],
        }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        Organizations.create(platform, {
          name: 'Gamma Organization',
          enrollmentRid: ADMIN_ENROLLMENT_RID,
          administrators: [],
        }, { preview: true }),
        { statusCode: 400, errorName: 'CreateOrganizationMissingInitialAdminRole' },
      );
      await assert.rejects(
        Organizations.create(platform, {
          name: '   ',
          enrollmentRid: ADMIN_ENROLLMENT_RID,
          administrators: [USER_ALICE_ID],
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidOrganizationName' },
      );
      await assert.rejects(
        Organizations.create(platform, {
          name: 'Gamma Organization',
          enrollmentRid: 'not-a-rid',
          administrators: [USER_ALICE_ID],
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidEnrollmentRid' },
      );
      await assert.rejects(
        Organizations.create(platform, {
          name: 'Gamma Organization',
          enrollmentRid: ADMIN_ENROLLMENT_MISSING_RID,
          administrators: [USER_ALICE_ID],
        }, { preview: true }),
        { statusCode: 404, errorName: 'EnrollmentNotFound', parameters: { enrollmentRid: ADMIN_ENROLLMENT_MISSING_RID } },
      );
      await assert.rejects(
        Organizations.create(platform, {
          name: 'Gamma Organization',
          enrollmentRid: ADMIN_ENROLLMENT_RID,
          administrators: [USER_ALICE_ID],
          host: 'invalid host!name',
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidHostName', parameters: { invalidHostName: 'invalid host!name' } },
      );
      await assert.rejects(
        Organizations.create(platform, {
          name: 'Gamma Organization',
          enrollmentRid: ADMIN_ENROLLMENT_RID,
          administrators: [USER_MISSING_ID],
        }, { preview: true }),
        { statusCode: 404, errorName: 'PrincipalNotFound', parameters: { principalId: USER_MISSING_ID } },
      );
      await assert.rejects(
        Organizations.create(platform, {
          name: 'Gamma Organization',
          enrollmentRid: ADMIN_ENROLLMENT_RID,
          administrators: [USER_DELETED_ID],
        }, { preview: true }),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      await assert.rejects(
        Organizations.create(platform, {
          name: 'alpha organization',
          enrollmentRid: ADMIN_ENROLLMENT_RID,
          administrators: [USER_ALICE_ID],
        }, { preview: true }),
        { statusCode: 400, errorName: 'OrganizationNameAlreadyExists', parameters: { displayName: 'alpha organization' } },
      );
      await assert.rejects(
        Organizations.create(platform, {
          name: 'Gamma Organization',
          enrollmentRid: ADMIN_ENROLLMENT_RID,
          administrators: [USER_ALICE_ID],
          host: 'ALPHA.AWAI.EXAMPLE',
        }, { preview: true }),
        { statusCode: 409, errorName: 'HostNameAlreadyInUse', parameters: { host: 'ALPHA.AWAI.EXAMPLE' } },
      );

      const createdOrg = await Organizations.create(platform, {
        name: 'Gamma Organization',
        description: 'Autonomous research org',
        enrollmentRid: ADMIN_ENROLLMENT_RID,
        host: 'gamma.awai.example',
        administrators: [USER_ALICE_ID],
      }, { preview: true });
      assert.equal(createdOrg.name, 'Gamma Organization');
      assert.equal(createdOrg.description, 'Autonomous research org');
      assert.equal(createdOrg.host, 'gamma.awai.example');
      assert.ok(createdOrg.rid.startsWith('ri.multipass..organization.'));
      assert.ok(createdOrg.markingId.length > 0);

      // Verify created org is immediately readable and cross-synced with Markings + RoleAssignments
      assert.deepEqual(await Organizations.get(platform, createdOrg.rid), createdOrg);
      const createdOrgMarking = await Markings.get(platform, createdOrg.markingId);
      assert.equal(createdOrgMarking.categoryId, CAT_ORG_ID);
      assert.equal(createdOrgMarking.organization, createdOrg.rid);
      assert.equal(createdOrgMarking.name, 'Gamma Organization');
      const createdOrgRoles = await OrganizationRoleAssignments.list(platform, createdOrg.rid);
      assert.deepEqual(createdOrgRoles.data, [
        { principalType: 'USER', principalId: USER_ALICE_ID, roleId: ROLE_ORG_ADMIN_ID },
      ]);

      // Organizations.replace
      const replacedOrg = await Organizations.replace(platform, createdOrg.rid, {
        name: 'Gamma Research Organization',
        description: 'Updated description',
        host: 'gamma-v2.awai.example',
      });
      assert.deepEqual(replacedOrg, {
        rid: createdOrg.rid,
        name: 'Gamma Research Organization',
        description: 'Updated description',
        markingId: createdOrg.markingId,
        host: 'gamma-v2.awai.example',
      });
      assert.deepEqual(await Organizations.get(platform, createdOrg.rid), replacedOrg);

      // Replace clearing optional host & description
      const clearedOrg = await Organizations.replace(platform, createdOrg.rid, {
        name: 'Gamma Minimal',
      });
      assert.deepEqual(clearedOrg, {
        rid: createdOrg.rid,
        name: 'Gamma Minimal',
        markingId: createdOrg.markingId,
      });

      await assert.rejects(
        Organizations.replace(platform, createdOrg.rid, { name: 'Alpha Organization' }),
        { statusCode: 400, errorName: 'OrganizationNameAlreadyExists', parameters: { displayName: 'Alpha Organization' } },
      );
      await assert.rejects(
        Organizations.replace(platform, createdOrg.rid, { name: 'Gamma Minimal', host: 'beta.awai.example' }),
        { statusCode: 409, errorName: 'HostNameAlreadyInUse', parameters: { host: 'beta.awai.example' } },
      );
      await assert.rejects(
        Organizations.replace(platform, createdOrg.rid, { name: 'Gamma Minimal', host: '-bad.host' }),
        { statusCode: 400, errorName: 'InvalidHostName', parameters: { invalidHostName: '-bad.host' } },
      );
      await assert.rejects(
        Organizations.replace(platform, ADMIN_ORG_MISSING, { name: 'Missing Org' }),
        { statusCode: 404, errorName: 'OrganizationNotFound', parameters: { organizationRid: ADMIN_ORG_MISSING } },
      );

      // =========================================================================
      // 2. OrganizationGuestMember (3 ops): list, add, remove (@alpha -> preview=true)
      // =========================================================================

      // list
      await assert.rejects(
        OrganizationGuestMembers.list(platform, ADMIN_ORG_ALPHA),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const initialGuests = await OrganizationGuestMembers.list(platform, ADMIN_ORG_ALPHA, { preview: true });
      assert.deepEqual(initialGuests.data, [
        { principalType: 'USER', principalId: USER_CAROL_ID },
      ]);
      await assert.rejects(
        OrganizationGuestMembers.list(platform, ADMIN_ORG_MISSING, { preview: true }),
        { statusCode: 404, errorName: 'OrganizationNotFound', parameters: { organizationRid: ADMIN_ORG_MISSING } },
      );
      const badGuestPageSize = await authed(`/api/v2/admin/organizations/${encodeURIComponent(ADMIN_ORG_ALPHA)}/guestMembers?preview=true&pageSize=abc`);
      assert.equal(badGuestPageSize.status, 400);
      assert.equal((await badGuestPageSize.json()).errorName, 'InvalidPageSize');
      const badGuestToken = await authed(`/api/v2/admin/organizations/${encodeURIComponent(ADMIN_ORG_ALPHA)}/guestMembers?preview=true&pageToken=bad-token`);
      assert.equal(badGuestToken.status, 400);
      assert.equal((await badGuestToken.json()).errorName, 'InvalidPageToken');

      // add: primary members (USER_ALICE_ID, GROUP_ENG_ID) succeed without being added as guests
      await assert.rejects(
        OrganizationGuestMembers.add(platform, ADMIN_ORG_ALPHA, { principalIds: [GROUP_SECURITY_ID] }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await OrganizationGuestMembers.add(platform, ADMIN_ORG_ALPHA, {
        principalIds: [GROUP_SECURITY_ID, USER_ALICE_ID, GROUP_ENG_ID],
      }, { preview: true });
      const guestsAfterAdd = await OrganizationGuestMembers.list(platform, ADMIN_ORG_ALPHA, { preview: true });
      assert.deepEqual(guestsAfterAdd.data, [
        { principalType: 'GROUP', principalId: GROUP_SECURITY_ID },
        { principalType: 'USER', principalId: USER_CAROL_ID },
      ]);

      await assert.rejects(
        OrganizationGuestMembers.add(platform, ADMIN_ORG_ALPHA, { principalIds: [] }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidPrincipalIds' },
      );
      await assert.rejects(
        OrganizationGuestMembers.add(platform, ADMIN_ORG_ALPHA, { principalIds: [USER_MISSING_ID] }, { preview: true }),
        { statusCode: 404, errorName: 'PrincipalNotFound', parameters: { principalId: USER_MISSING_ID } },
      );
      await assert.rejects(
        OrganizationGuestMembers.add(platform, ADMIN_ORG_ALPHA, { principalIds: [USER_DELETED_ID] }, { preview: true }),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      await assert.rejects(
        OrganizationGuestMembers.add(platform, ADMIN_ORG_MISSING, { principalIds: [USER_CAROL_ID] }, { preview: true }),
        { statusCode: 404, errorName: 'OrganizationNotFound', parameters: { organizationRid: ADMIN_ORG_MISSING } },
      );

      // remove: removing a primary member leaves primary membership untouched and succeeds
      await assert.rejects(
        OrganizationGuestMembers.remove(platform, ADMIN_ORG_ALPHA, { principalIds: [GROUP_SECURITY_ID] }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await OrganizationGuestMembers.remove(platform, ADMIN_ORG_ALPHA, {
        principalIds: [GROUP_SECURITY_ID, USER_ALICE_ID],
      }, { preview: true });
      const guestsAfterRemove = await OrganizationGuestMembers.list(platform, ADMIN_ORG_ALPHA, { preview: true });
      assert.deepEqual(guestsAfterRemove.data, [
        { principalType: 'USER', principalId: USER_CAROL_ID },
      ]);
      // Verify Alice is still a primary member of Alpha
      const aliceAfterGuestRemove = await Users.get(platform, USER_ALICE_ID);
      assert.equal(aliceAfterGuestRemove.organization, ADMIN_ORG_ALPHA);

      await assert.rejects(
        OrganizationGuestMembers.remove(platform, ADMIN_ORG_ALPHA, { principalIds: [] }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidPrincipalIds' },
      );
      await assert.rejects(
        OrganizationGuestMembers.remove(platform, ADMIN_ORG_MISSING, { principalIds: [USER_CAROL_ID] }, { preview: true }),
        { statusCode: 404, errorName: 'OrganizationNotFound', parameters: { organizationRid: ADMIN_ORG_MISSING } },
      );

      // =========================================================================
      // 3. OrganizationRoleAssignment (3 ops): list, add, remove (@public)
      // =========================================================================

      const initialRoleAssignments = await OrganizationRoleAssignments.list(platform, ADMIN_ORG_ALPHA);
      assert.deepEqual(initialRoleAssignments.data, [
        { principalType: 'GROUP', principalId: GROUP_ENG_ID, roleId: ROLE_ORG_VIEWER_ID },
        { principalType: 'USER', principalId: USER_ALICE_ID, roleId: ROLE_ORG_ADMIN_ID },
      ]);
      await assert.rejects(
        OrganizationRoleAssignments.list(platform, ADMIN_ORG_MISSING),
        { statusCode: 404, errorName: 'OrganizationNotFound', parameters: { organizationRid: ADMIN_ORG_MISSING } },
      );
      const badRoleAssignPageSize = await authed(`/api/v2/admin/organizations/${encodeURIComponent(ADMIN_ORG_ALPHA)}/roleAssignments?pageSize=-1`);
      assert.equal(badRoleAssignPageSize.status, 400);
      assert.equal((await badRoleAssignPageSize.json()).errorName, 'InvalidPageSize');
      const badRoleAssignToken = await authed(`/api/v2/admin/organizations/${encodeURIComponent(ADMIN_ORG_ALPHA)}/roleAssignments?pageToken=bad-token`);
      assert.equal(badRoleAssignToken.status, 400);
      assert.equal((await badRoleAssignToken.json()).errorName, 'InvalidPageToken');

      // add
      await OrganizationRoleAssignments.add(platform, ADMIN_ORG_ALPHA, {
        roleAssignments: [
          { roleId: ROLE_ORG_EDITOR_ID, principalId: USER_BOB_ID },
          { roleId: ROLE_ORG_ADMIN_ID, principalId: USER_BOB_ID },
          { roleId: ROLE_ORG_VIEWER_ID, principalId: GROUP_SECURITY_ID },
        ],
      });
      const rolesAfterAdd = await OrganizationRoleAssignments.list(platform, ADMIN_ORG_ALPHA);
      assert.deepEqual(rolesAfterAdd.data, [
        { principalType: 'GROUP', principalId: GROUP_ENG_ID, roleId: ROLE_ORG_VIEWER_ID },
        { principalType: 'GROUP', principalId: GROUP_SECURITY_ID, roleId: ROLE_ORG_VIEWER_ID },
        { principalType: 'USER', principalId: USER_ALICE_ID, roleId: ROLE_ORG_ADMIN_ID },
        { principalType: 'USER', principalId: USER_BOB_ID, roleId: ROLE_ORG_ADMIN_ID },
        { principalType: 'USER', principalId: USER_BOB_ID, roleId: ROLE_ORG_EDITOR_ID },
      ]);

      await assert.rejects(
        OrganizationRoleAssignments.add(platform, ADMIN_ORG_ALPHA, { roleAssignments: [] }),
        { statusCode: 400, errorName: 'InvalidOrganizationRoleAssignments' },
      );
      await assert.rejects(
        OrganizationRoleAssignments.add(platform, ADMIN_ORG_ALPHA, {
          roleAssignments: Array.from({ length: 101 }, () => ({ roleId: ROLE_ORG_VIEWER_ID, principalId: USER_BOB_ID })),
        }),
        { statusCode: 400, errorName: 'BatchSizeExceeded', parameters: { maximumBatchSize: 100, providedBatchSize: 101 } },
      );
      await assert.rejects(
        OrganizationRoleAssignments.add(platform, ADMIN_ORG_ALPHA, {
          roleAssignments: [{ roleId: ROLE_MISSING_ID, principalId: USER_BOB_ID }],
        }),
        { statusCode: 404, errorName: 'RoleNotFound', parameters: { roleId: ROLE_MISSING_ID } },
      );
      await assert.rejects(
        OrganizationRoleAssignments.add(platform, ADMIN_ORG_ALPHA, {
          roleAssignments: [{ roleId: ROLE_ENROLLMENT_ADMIN_ID, principalId: USER_BOB_ID }],
        }),
        {
          statusCode: 400,
          errorName: 'InvalidOrganizationRole',
          parameters: { organizationRid: ADMIN_ORG_ALPHA, roleId: ROLE_ENROLLMENT_ADMIN_ID },
        },
      );
      await assert.rejects(
        OrganizationRoleAssignments.add(platform, ADMIN_ORG_BETA, {
          roleAssignments: [{ roleId: ROLE_ORG_EDITOR_ID, principalId: USER_BOB_ID }],
        }),
        {
          statusCode: 400,
          errorName: 'InvalidOrganizationRole',
          parameters: { organizationRid: ADMIN_ORG_BETA, roleId: ROLE_ORG_EDITOR_ID },
        },
      );
      await assert.rejects(
        OrganizationRoleAssignments.add(platform, ADMIN_ORG_ALPHA, {
          roleAssignments: [{ roleId: ROLE_ORG_VIEWER_ID, principalId: USER_MISSING_ID }],
        }),
        { statusCode: 404, errorName: 'PrincipalNotFound', parameters: { principalId: USER_MISSING_ID } },
      );
      await assert.rejects(
        OrganizationRoleAssignments.add(platform, ADMIN_ORG_ALPHA, {
          roleAssignments: [{ roleId: ROLE_ORG_VIEWER_ID, principalId: USER_DELETED_ID }],
        }),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      await assert.rejects(
        OrganizationRoleAssignments.add(platform, ADMIN_ORG_MISSING, {
          roleAssignments: [{ roleId: ROLE_ORG_VIEWER_ID, principalId: USER_BOB_ID }],
        }),
        { statusCode: 404, errorName: 'OrganizationNotFound', parameters: { organizationRid: ADMIN_ORG_MISSING } },
      );

      // remove
      await OrganizationRoleAssignments.remove(platform, ADMIN_ORG_ALPHA, {
        roleAssignments: [
          { roleId: ROLE_ORG_ADMIN_ID, principalId: USER_BOB_ID },
          { roleId: ROLE_ORG_EDITOR_ID, principalId: USER_BOB_ID },
          { roleId: ROLE_ORG_VIEWER_ID, principalId: GROUP_SECURITY_ID },
        ],
      });
      assert.deepEqual((await OrganizationRoleAssignments.list(platform, ADMIN_ORG_ALPHA)).data, [
        { principalType: 'GROUP', principalId: GROUP_ENG_ID, roleId: ROLE_ORG_VIEWER_ID },
        { principalType: 'USER', principalId: USER_ALICE_ID, roleId: ROLE_ORG_ADMIN_ID },
      ]);

      // Removing the sole remaining organization administrator returns 409 CONFLICT
      await assert.rejects(
        OrganizationRoleAssignments.remove(platform, ADMIN_ORG_ALPHA, {
          roleAssignments: [{ roleId: ROLE_ORG_ADMIN_ID, principalId: USER_ALICE_ID }],
        }),
        {
          statusCode: 409,
          errorName: 'OrganizationAdministratorRequired',
          parameters: { organizationRid: ADMIN_ORG_ALPHA, currentAdministrators: [USER_ALICE_ID] },
        },
      );
      await assert.rejects(
        OrganizationRoleAssignments.remove(platform, ADMIN_ORG_ALPHA, { roleAssignments: [] }),
        { statusCode: 400, errorName: 'InvalidOrganizationRoleAssignments' },
      );
      await assert.rejects(
        OrganizationRoleAssignments.remove(platform, ADMIN_ORG_ALPHA, {
          roleAssignments: Array.from({ length: 101 }, () => ({ roleId: ROLE_ORG_VIEWER_ID, principalId: USER_BOB_ID })),
        }),
        { statusCode: 400, errorName: 'BatchSizeExceeded', parameters: { maximumBatchSize: 100, providedBatchSize: 101 } },
      );
      await assert.rejects(
        OrganizationRoleAssignments.remove(platform, ADMIN_ORG_ALPHA, {
          roleAssignments: [{ roleId: ROLE_MISSING_ID, principalId: USER_BOB_ID }],
        }),
        { statusCode: 404, errorName: 'RoleNotFound', parameters: { roleId: ROLE_MISSING_ID } },
      );
      await assert.rejects(
        OrganizationRoleAssignments.remove(platform, ADMIN_ORG_MISSING, {
          roleAssignments: [{ roleId: ROLE_ORG_VIEWER_ID, principalId: USER_BOB_ID }],
        }),
        { statusCode: 404, errorName: 'OrganizationNotFound', parameters: { organizationRid: ADMIN_ORG_MISSING } },
      );

      // Cross-slice sync: deleting a Group removes it from both org guestMembers and roleAssignments
      const ephemeralGroup = await Groups.create(platform, {
        name: 'Ephemeral Guest Group',
        organizations: [ADMIN_ORG_BETA],
        attributes: {},
      });
      await OrganizationGuestMembers.add(platform, createdOrg.rid, {
        principalIds: [ephemeralGroup.id],
      }, { preview: true });
      await OrganizationRoleAssignments.add(platform, createdOrg.rid, {
        roleAssignments: [{ roleId: ROLE_ORG_VIEWER_ID, principalId: ephemeralGroup.id }],
      });
      assert.deepEqual((await OrganizationGuestMembers.list(platform, createdOrg.rid, { preview: true })).data, [
        { principalType: 'GROUP', principalId: ephemeralGroup.id },
      ]);
      await Groups.deleteGroup(platform, ephemeralGroup.id);
      assert.deepEqual((await OrganizationGuestMembers.list(platform, createdOrg.rid, { preview: true })).data, []);
      assert.deepEqual((await OrganizationRoleAssignments.list(platform, createdOrg.rid)).data, [
        { principalType: 'USER', principalId: USER_ALICE_ID, roleId: ROLE_ORG_ADMIN_ID },
      ]);

      // =========================================================================
      // 4. Role (2 ops): get, getBatch (@alpha -> preview=true)
      // =========================================================================

      // Roles.get
      await assert.rejects(
        Roles.get(platform, ROLE_ORG_ADMIN_ID),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const adminRole = await Roles.get(platform, ROLE_ORG_ADMIN_ID, { preview: true });
      assert.deepEqual(adminRole, {
        id: ROLE_ORG_ADMIN_ID,
        displayName: 'Organization Administrator',
        description: 'Full administrative control over an Organization',
        operations: ['organization:administer', 'organization:read', 'organization:write'],
        canAssigns: [ROLE_ORG_ADMIN_ID, ROLE_ORG_EDITOR_ID, ROLE_ORG_VIEWER_ID],
      });
      const enrollmentRole = await Roles.get(platform, ROLE_ENROLLMENT_ADMIN_ID, { preview: true });
      assert.equal(enrollmentRole.displayName, 'Enrollment Administrator');
      assert.deepEqual(enrollmentRole.canAssigns, [ROLE_ORG_ADMIN_ID]);
      await assert.rejects(
        Roles.get(platform, ROLE_MISSING_ID, { preview: true }),
        { statusCode: 404, errorName: 'RoleNotFound', parameters: { roleId: ROLE_MISSING_ID } },
      );

      // Roles.getBatch
      await assert.rejects(
        Roles.getBatch(platform, [{ roleId: ROLE_ORG_ADMIN_ID }]),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const roleBatch = await Roles.getBatch(platform, [
        { roleId: ROLE_ORG_ADMIN_ID },
        { roleId: ROLE_ORG_VIEWER_ID },
        { roleId: ROLE_MISSING_ID },
      ], { preview: true });
      assert.deepEqual(Object.keys(roleBatch.data).sort(), [ROLE_ORG_ADMIN_ID, ROLE_ORG_VIEWER_ID]);
      assert.deepEqual(roleBatch.data[ROLE_ORG_ADMIN_ID], adminRole);
      assert.equal(roleBatch.data[ROLE_ORG_VIEWER_ID].displayName, 'Organization Viewer');

      // Over 500 items rejected
      await assert.rejects(
        Roles.getBatch(
          platform,
          Array.from({ length: 501 }, () => ({ roleId: ROLE_ORG_VIEWER_ID })),
          { preview: true },
        ),
        { statusCode: 400, errorName: 'BatchSizeExceeded', parameters: { maximumBatchSize: 500, providedBatchSize: 501 } },
      );
      // Invalid element rejected
      const badBatchElem = await authed('/api/v2/admin/roles/getBatch?preview=true', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify([{ roleId: '   ' }]),
      });
      assert.equal(badBatchElem.status, 400);
      assert.equal((await badBatchElem.json()).errorName, 'InvalidRoleId');

      // =========================================================================
      // 5. Method Validation (405) & Auth (401) across Admin 3/4 routes
      // =========================================================================
      const encAlpha = encodeURIComponent(ADMIN_ORG_ALPHA);
      const encAdminRole = encodeURIComponent(ROLE_ORG_ADMIN_ID);

      for (const [method, path] of [
        ['GET', '/api/v2/admin/organizations'],
        ['DELETE', `/api/v2/admin/organizations/${encAlpha}`],
        ['POST', `/api/v2/admin/organizations/${encAlpha}/listAvailableRoles`],
        ['POST', `/api/v2/admin/organizations/${encAlpha}/guestMembers?preview=true`],
        ['GET', `/api/v2/admin/organizations/${encAlpha}/guestMembers/add?preview=true`],
        ['GET', `/api/v2/admin/organizations/${encAlpha}/guestMembers/remove?preview=true`],
        ['POST', `/api/v2/admin/organizations/${encAlpha}/roleAssignments`],
        ['GET', `/api/v2/admin/organizations/${encAlpha}/roleAssignments/add`],
        ['GET', `/api/v2/admin/organizations/${encAlpha}/roleAssignments/remove`],
        ['POST', `/api/v2/admin/roles/${encAdminRole}?preview=true`],
        ['GET', '/api/v2/admin/roles/getBatch?preview=true'],
      ] as const) {
        const res = await authed(path, { method });
        assert.equal(res.status, 405, `${method} ${path}`);
        assert.equal((await res.json()).errorName, 'MethodNotAllowed');
      }

      for (const [method, path] of [
        ['POST', '/api/v2/admin/organizations?preview=true'],
        ['GET', `/api/v2/admin/organizations/${encAlpha}`],
        ['GET', `/api/v2/admin/organizations/${encAlpha}/listAvailableRoles`],
        ['GET', `/api/v2/admin/organizations/${encAlpha}/guestMembers?preview=true`],
        ['GET', `/api/v2/admin/organizations/${encAlpha}/roleAssignments`],
        ['GET', `/api/v2/admin/roles/${encAdminRole}?preview=true`],
        ['POST', '/api/v2/admin/roles/getBatch?preview=true'],
      ] as const) {
        const missingAuth = await raw(path, { method });
        assert.equal(missingAuth.status, 401, `missing auth ${method} ${path}`);
        assert.equal((await missingAuth.json()).errorName, 'MissingCredentials');

        const badAuth = await raw(path, {
          method,
          headers: { authorization: 'Bearer invalid-token' },
        });
        assert.equal(badAuth.status, 401, `bad auth ${method} ${path}`);
        assert.equal((await badAuth.json()).errorName, 'Default:Unauthorized');
      }

      const result = summary();
      assert.ok(result.calls >= 80, `expected >= 80 calls, got ${result.calls}`);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((entry, i) => assert.equal(entry, reference[i], `request ${i}`));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_ADMIN_OBSERVED ' + JSON.stringify({
        version,
        suite: 'admin_organizations_roles',
        calls: result.calls,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
