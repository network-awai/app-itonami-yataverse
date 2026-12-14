import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import {
  AuthenticationProviders,
  CbacBanners,
  EnrollmentRoleAssignments,
  Enrollments,
  GroupMembers,
  GroupMembershipExpirationPolicies,
  GroupProviderInfos,
  Groups,
  Hosts,
  Organizations,
  UserProviderInfos,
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
import {
  CAT_AUDIENCE_ID,
  CAT_LEVEL_ID,
  CAT_ORG_ID,
  MARKING_HIGH_ID,
  MARKING_LOW_ID,
  MARKING_ORG_ALPHA_ID,
  MARKING_RELEASE_A_ID,
  MARKING_RELEASE_B_ID,
} from './admin-markings.mts';
import {
  ADMIN_ENROLLMENT_MISSING_RID,
  ADMIN_ENROLLMENT_RID,
  ADMIN_ORG_MISSING,
  MARKING_ORG_BETA_ID,
  ROLE_ENROLLMENT_ADMIN_ID,
  ROLE_MISSING_ID,
  ROLE_ORG_ADMIN_ID,
  ROLE_ORG_EDITOR_ID,
  ROLE_ORG_VIEWER_ID,
} from './admin-organizations.mts';

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

export const ADMIN_ENROLLMENT_SECONDARY_RID = 'ri.control-panel..enrollment.00000000-0000-4000-8000-0000000000e2';
export const AUTH_PROVIDER_OIDC_RID = 'ri.multipass..authentication-provider.00000000-0000-4000-8000-0000000000a1';
export const AUTH_PROVIDER_SAML_RID = 'ri.multipass..authentication-provider.00000000-0000-4000-8000-0000000000a2';
export const AUTH_PROVIDER_MISSING_RID = 'ri.multipass..authentication-provider.00000000-0000-4000-8000-000000000999';

export const ROLE_ENROLLMENT_VIEWER_ID = 'enrollment:viewer';
export const PROTECTED_REALM = 'palantir-protected-realm';
export const USER_PROTECTED_ID = '00000000-0000-4000-8000-000000000099';
export const GROUP_PROTECTED_ID = '00000000-0000-4000-8000-000000000199';
export const GROUP_MISSING_ID = '00000000-0000-4000-8000-000000000998';

export const RESOURCE_DOC_HIGH_RID = 'ri.foundry.main.dataset.00000000-0000-4000-8000-0000000000d1';
export const RESOURCE_DOC_RELEASE_A_RID = 'ri.foundry.main.dataset.00000000-0000-4000-8000-0000000000d2';
export const RESOURCE_DOC_UNCLASSIFIED_RID = 'ri.foundry.main.dataset.00000000-0000-4000-8000-0000000000d3';
export const RESOURCE_MISSING_RID = 'ri.foundry.main.dataset.00000000-0000-4000-8000-000000000999';

const CREATED_TIME = '2026-01-01T00:00:00.000Z';

export function createAdminEnrollmentAuthFixture(): AdminDirectoryConfig {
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
        markings: [MARKING_ORG_ALPHA_ID, MARKING_HIGH_ID, MARKING_RELEASE_A_ID],
        providerId: 'ext-user-alice',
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
        providerId: 'ext-user-bob',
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
          id: USER_PROTECTED_ID,
          username: 'internal.svc',
          realm: PROTECTED_REALM,
          organization: ADMIN_ORG_ALPHA,
          status: 'ACTIVE',
          attributes: {},
        },
        markings: [MARKING_ORG_ALPHA_ID],
        providerId: 'internal-svc-id',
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
          { principalType: 'USER', principalId: USER_ALICE_ID },
        ],
        expirationPolicy: {
          maximumValue: '2028-01-01T00:00:00.000Z',
          maximumDuration: 86400 * 30,
        },
        providerId: 'ext-group-eng',
      },
      {
        id: GROUP_PLATFORM_ID,
        name: 'Platform Infra',
        realm: ADMIN_REALM,
        organizations: [ADMIN_ORG_ALPHA],
        attributes: { team: ['platform'] },
        members: [],
        providerId: 'ext-group-platform',
      },
      {
        id: GROUP_SECURITY_ID,
        name: 'Security Review',
        realm: ADMIN_REALM,
        organizations: [ADMIN_ORG_BETA],
        attributes: { team: ['security'] },
        members: [
          { principalType: 'USER', principalId: USER_CAROL_ID },
        ],
      },
      {
        id: GROUP_PROTECTED_ID,
        name: 'Internal Operators',
        realm: PROTECTED_REALM,
        organizations: [ADMIN_ORG_ALPHA],
        attributes: {},
        members: [],
        providerId: 'internal-group-ops',
      },
    ],
    markingDirectory: {
      defaultCreatedTime: CREATED_TIME,
      categories: [
        {
          id: CAT_LEVEL_ID,
          name: 'Classification Level',
          description: 'CBAC sensitivity levels',
          categoryType: 'CONJUNCTIVE',
          markingType: 'CBAC',
          markings: [MARKING_HIGH_ID, MARKING_LOW_ID],
          deleted: false,
          createdTime: CREATED_TIME,
          createdBy: USER_ALICE_ID,
        },
        {
          id: CAT_AUDIENCE_ID,
          name: 'Release Audience',
          description: 'CBAC disjunctive release channels',
          categoryType: 'DISJUNCTIVE',
          markingType: 'CBAC',
          markings: [MARKING_RELEASE_A_ID, MARKING_RELEASE_B_ID],
          deleted: false,
          createdTime: CREATED_TIME,
          createdBy: USER_ALICE_ID,
        },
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
          id: MARKING_HIGH_ID,
          categoryId: CAT_LEVEL_ID,
          name: 'High',
          prominence: 'COMMON',
          deleted: false,
          createdTime: CREATED_TIME,
          createdBy: USER_ALICE_ID,
        },
        {
          id: MARKING_LOW_ID,
          categoryId: CAT_LEVEL_ID,
          name: 'Low',
          prominence: 'COMMON',
          deleted: false,
          createdTime: CREATED_TIME,
          createdBy: USER_ALICE_ID,
        },
        {
          id: MARKING_RELEASE_A_ID,
          categoryId: CAT_AUDIENCE_ID,
          name: 'Release A',
          prominence: 'COMMON',
          deleted: false,
          createdTime: CREATED_TIME,
          createdBy: USER_ALICE_ID,
        },
        {
          id: MARKING_RELEASE_B_ID,
          categoryId: CAT_AUDIENCE_ID,
          name: 'Release B',
          prominence: 'UNCOMMON',
          deleted: false,
          createdTime: CREATED_TIME,
          createdBy: USER_ALICE_ID,
        },
        {
          id: MARKING_ORG_ALPHA_ID,
          categoryId: CAT_ORG_ID,
          name: 'Alpha Organization',
          organization: ADMIN_ORG_ALPHA,
          deleted: false,
          createdTime: CREATED_TIME,
        },
        {
          id: MARKING_ORG_BETA_ID,
          categoryId: CAT_ORG_ID,
          name: 'Beta Organization',
          organization: ADMIN_ORG_BETA,
          deleted: false,
          createdTime: CREATED_TIME,
        },
      ],
      cbac: {
        implications: {
          [MARKING_HIGH_ID]: [MARKING_LOW_ID],
        },
        restrictions: [
          {
            whenAll: [MARKING_HIGH_ID],
            disallow: [MARKING_LOW_ID],
            requireAny: [[MARKING_RELEASE_A_ID, MARKING_RELEASE_B_ID]],
          },
        ],
        banners: {
          PORTION_MARKING: {
            groups: [
              { categoryId: CAT_LEVEL_ID, labels: { [MARKING_HIGH_ID]: 'H', [MARKING_LOW_ID]: 'L' }, join: ',' },
              { categoryId: CAT_AUDIENCE_ID, labels: { [MARKING_RELEASE_A_ID]: 'A', [MARKING_RELEASE_B_ID]: 'B' }, join: ',' },
            ],
            styles: [
              { whenAll: [MARKING_HIGH_ID], textColor: '#ffffff', backgroundColors: ['#123456'] },
              { whenAll: [], textColor: '#000000', backgroundColors: ['#eeeeee'] },
            ],
            join: '//',
            emptyLabel: 'U',
          },
          BANNER_LINE: {
            groups: [
              { categoryId: CAT_LEVEL_ID, labels: { [MARKING_HIGH_ID]: 'HIGH', [MARKING_LOW_ID]: 'LOW' }, join: ' AND ' },
              { categoryId: CAT_AUDIENCE_ID, labels: { [MARKING_RELEASE_A_ID]: 'TEAM A', [MARKING_RELEASE_B_ID]: 'TEAM B' }, join: ', ', prefix: 'RELEASE TO ' },
            ],
            styles: [
              { whenAll: [MARKING_HIGH_ID], textColor: '#ffffff', backgroundColors: ['#123456'] },
              { whenAll: [], textColor: '#000000', backgroundColors: ['#eeeeee'] },
            ],
            join: ' // ',
            emptyLabel: 'UNCLASSIFIED',
          },
        },
      },
    },
    organizationDirectory: {
      enrollments: [ADMIN_ENROLLMENT_RID, ADMIN_ENROLLMENT_SECONDARY_RID],
      defaultAvailableRoleIds: [ROLE_ORG_ADMIN_ID, ROLE_ORG_EDITOR_ID, ROLE_ORG_VIEWER_ID],
      administratorRoleId: ROLE_ORG_ADMIN_ID,
      roles: [
        {
          id: ROLE_ORG_ADMIN_ID,
          displayName: 'Organization Administrator',
          description: 'Full administrative control over an Organization',
          operations: ['organization:administer', 'organization:read', 'organization:write'],
          canAssigns: [ROLE_ORG_ADMIN_ID, ROLE_ORG_EDITOR_ID, ROLE_ORG_VIEWER_ID],
          isDefault: false,
        },
        {
          id: ROLE_ORG_EDITOR_ID,
          displayName: 'Organization Editor',
          description: 'Manage resources and non-admin settings',
          operations: ['organization:read', 'organization:write'],
          canAssigns: [ROLE_ORG_VIEWER_ID],
          isDefault: false,
        },
        {
          id: ROLE_ORG_VIEWER_ID,
          displayName: 'Organization Viewer',
          description: 'Read-only access to Organization metadata',
          operations: ['organization:read'],
          canAssigns: [],
          isDefault: true,
        },
        {
          id: ROLE_ENROLLMENT_ADMIN_ID,
          displayName: 'Enrollment Administrator',
          description: 'Enrollment-wide administrative authority',
          operations: ['enrollment:administer', 'organization:create'],
          canAssigns: [ROLE_ENROLLMENT_ADMIN_ID, ROLE_ENROLLMENT_VIEWER_ID, ROLE_ORG_ADMIN_ID],
          isDefault: false,
        },
        {
          id: ROLE_ENROLLMENT_VIEWER_ID,
          displayName: 'Enrollment Viewer',
          description: 'Read-only visibility across the Enrollment',
          operations: ['enrollment:read'],
          canAssigns: [],
          isDefault: true,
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
          roleAssignments: [
            { principalType: 'USER', principalId: USER_ALICE_ID, roleId: ROLE_ORG_ADMIN_ID },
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
          roleAssignments: [
            { principalType: 'USER', principalId: USER_CAROL_ID, roleId: ROLE_ORG_ADMIN_ID },
          ],
        },
      ],
    },
    enrollmentDirectory: {
      currentEnrollmentRid: ADMIN_ENROLLMENT_RID,
      defaultAvailableRoleIds: [ROLE_ENROLLMENT_ADMIN_ID, ROLE_ENROLLMENT_VIEWER_ID],
      administratorRoleId: ROLE_ENROLLMENT_ADMIN_ID,
      protectedRealms: [PROTECTED_REALM],
      resourceMarkings: {
        [RESOURCE_DOC_HIGH_RID]: [MARKING_HIGH_ID],
        [RESOURCE_DOC_RELEASE_A_RID]: [MARKING_RELEASE_A_ID],
        [RESOURCE_DOC_UNCLASSIFIED_RID]: [],
      },
      enrollments: [
        {
          rid: ADMIN_ENROLLMENT_RID,
          name: 'Primary Awai Enrollment',
          createdTime: CREATED_TIME,
          hosts: ['gateway.awai.example', 'portal.awai.example'],
          availableRoleIds: [ROLE_ENROLLMENT_ADMIN_ID, ROLE_ENROLLMENT_VIEWER_ID],
          roleAssignments: [
            { principalType: 'USER', principalId: USER_ALICE_ID, roleId: ROLE_ENROLLMENT_ADMIN_ID },
            { principalType: 'GROUP', principalId: GROUP_ENG_ID, roleId: ROLE_ENROLLMENT_VIEWER_ID },
          ],
          authenticationProviders: [
            {
              rid: AUTH_PROVIDER_OIDC_RID,
              name: 'Awai Corporate OIDC',
              realm: ADMIN_REALM,
              enabled: true,
              supportedHosts: ['alpha.awai.example', 'portal.awai.example'],
              supportedUsernamePatterns: ['^[A-Za-z0-9._-]+$'],
              protocol: { type: 'oidc' },
            },
            {
              rid: AUTH_PROVIDER_SAML_RID,
              name: 'Awai Enterprise SAML',
              realm: ADMIN_REALM,
              enabled: true,
              supportedHosts: ['beta.awai.example'],
              supportedUsernamePatterns: ['^[a-z0-9._-]+@example\\.invalid$'],
              protocol: {
                type: 'saml',
                serviceProviderMetadata: {
                  entityId: 'https://portal.awai.example/multipass/saml/sp',
                  metadataUrl: 'https://portal.awai.example/multipass/saml/metadata.xml',
                  acsUrls: ['https://portal.awai.example/multipass/saml/acs'],
                  logoutUrls: ['https://portal.awai.example/multipass/saml/slo'],
                  certificates: [
                    {
                      pemCertificate: '-----BEGIN CERTIFICATE-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A\n-----END CERTIFICATE-----',
                      commonName: 'portal.awai.example',
                      expiryDate: '2029-01-01T00:00:00.000Z',
                      usageType: 'SIGNING',
                    },
                  ],
                },
              },
            },
          ],
        },
        {
          rid: ADMIN_ENROLLMENT_SECONDARY_RID,
          name: 'Secondary Sandbox Enrollment',
          hosts: ['sandbox.awai.example'],
          roleAssignments: [
            { principalType: 'USER', principalId: USER_CAROL_ID, roleId: ROLE_ENROLLMENT_ADMIN_ID },
          ],
          authenticationProviders: [],
        },
      ],
    },
  };
}

function createEnrollmentAuthObserver(base: string, transport: typeof fetch) {
  const origin = new URL(base).origin;
  const pageTokens = new Map<string, string>();
  const observations: string[] = [];
  const counts: Record<string, number> = {};
  let calls = 0;

  const tagPageToken = (token: string) => {
    let tag = pageTokens.get(token);
    if (!tag) {
      tag = `pt${pageTokens.size + 1}`;
      pageTokens.set(token, tag);
    }
    return tag;
  };

  const normalizeSearch = (url: URL) => {
    const entries = [...url.searchParams.entries()].map(([k, v]) => [
      k,
      k === 'pageToken' ? (pageTokens.get(v) ?? v) : v,
    ] as [string, string]);
    entries.sort(([ka, va], [kb, vb]) => ka.localeCompare(kb) || va.localeCompare(vb));
    return entries;
  };

  const normalizeValue = (value: unknown, key?: string): unknown => {
    if (typeof value === 'string') {
      if (key === 'nextPageToken') return tagPageToken(value);
      if (key === 'pageToken') return pageTokens.get(value) ?? value;
      return value;
    }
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
        out[k] = normalizeValue(v, k);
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
      const sortedCounts: Record<string, number> = {};
      for (const k of Object.keys(counts).sort()) sortedCounts[k] = counts[k];
      return {
        calls,
        counts: sortedCounts,
        observations,
        digest: digest(observations.join('\n')),
      };
    },
  };
}

/**
 * Exercises all 17 Admin v2 4/4 operations across all 3 official @osdk/client
 * versions (2.95.0 / 2.96.0 / 2.105.0):
 * - Enrollments (2): get, getCurrent
 * - AuthenticationProviders (4): list, get, preregisterUser, preregisterGroup
 * - EnrollmentRoleAssignments (3): list, add, remove
 * - Hosts (1): list (paged + synced with Organization hosts)
 * - GroupMembershipExpirationPolicies (2): get, replace (synced with GroupMembers.add)
 * - GroupProviderInfos (2): get, replace (protected realm + realm uniqueness)
 * - UserProviderInfos (2): get, replace (protected realm + deleted user + realm uniqueness)
 * - CbacBanners (1): getForResources (synced with CbacBanners.get)
 */
export async function assertAdminEnrollmentAuthClients(
  t: TestContext,
  start: (version: string) => Promise<{
    base: string;
    token: string;
    transport: typeof fetch;
    close(): Promise<void> | void;
  }>,
): Promise<void> {
  const reference: string[] = [];

  for (const [version, pkg] of implementations) {
    await t.test(`OSDK ${version} (${pkg}) admin enrollment/auth/providerInfo/policy/host/cbac (17 ops)`, async sub => {
      const { createPlatformClient } = await import(pkg);
      const env = await start(version);
      sub.after(() => env.close());
      const { observe, summary } = createEnrollmentAuthObserver(env.base, env.transport);
      const platform = createPlatformClient(env.base, async () => env.token, undefined, observe);

      const authed = (path: string, init?: RequestInit) => observe(new URL(path, env.base), {
        ...init,
        headers: { ...init?.headers, authorization: `Bearer ${env.token}` },
      });
      const raw = (path: string, init?: RequestInit) => observe(new URL(path, env.base), init);

      // =========================================================================
      // 1. Enrollment (2 ops): getCurrent, get (@beta -> preview=true)
      // =========================================================================

      await assert.rejects(
        Enrollments.getCurrent(platform),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const currentEnrollment = await Enrollments.getCurrent(platform, { preview: true });
      assert.deepEqual(currentEnrollment, {
        rid: ADMIN_ENROLLMENT_RID,
        name: 'Primary Awai Enrollment',
        createdTime: CREATED_TIME,
      });

      await assert.rejects(
        Enrollments.get(platform, ADMIN_ENROLLMENT_RID),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const fetchedPrimary = await Enrollments.get(platform, ADMIN_ENROLLMENT_RID, { preview: true });
      assert.deepEqual(fetchedPrimary, currentEnrollment);

      const fetchedSecondary = await Enrollments.get(platform, ADMIN_ENROLLMENT_SECONDARY_RID, { preview: true });
      assert.deepEqual(fetchedSecondary, {
        rid: ADMIN_ENROLLMENT_SECONDARY_RID,
        name: 'Secondary Sandbox Enrollment',
      });

      await assert.rejects(
        Enrollments.get(platform, ADMIN_ENROLLMENT_MISSING_RID, { preview: true }),
        { statusCode: 404, errorName: 'EnrollmentNotFound', parameters: { enrollmentRid: ADMIN_ENROLLMENT_MISSING_RID } },
      );

      // =========================================================================
      // 2. AuthenticationProvider (4 ops): list, get, preregisterUser, preregisterGroup
      // =========================================================================

      await assert.rejects(
        AuthenticationProviders.list(platform, ADMIN_ENROLLMENT_RID),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const providersList = await AuthenticationProviders.list(platform, ADMIN_ENROLLMENT_RID, { preview: true });
      assert.deepEqual(providersList.data.map(p => p.rid), [AUTH_PROVIDER_OIDC_RID, AUTH_PROVIDER_SAML_RID]);
      assert.equal(providersList.data[0].protocol.type, 'oidc');
      assert.equal(providersList.data[1].protocol.type, 'saml');

      await assert.rejects(
        AuthenticationProviders.list(platform, ADMIN_ENROLLMENT_MISSING_RID, { preview: true }),
        { statusCode: 404, errorName: 'EnrollmentNotFound', parameters: { enrollmentRid: ADMIN_ENROLLMENT_MISSING_RID } },
      );

      await assert.rejects(
        AuthenticationProviders.get(platform, ADMIN_ENROLLMENT_RID, AUTH_PROVIDER_OIDC_RID),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const oidcProvider = await AuthenticationProviders.get(platform, ADMIN_ENROLLMENT_RID, AUTH_PROVIDER_OIDC_RID, { preview: true });
      assert.deepEqual(oidcProvider, providersList.data[0]);
      const samlProvider = await AuthenticationProviders.get(platform, ADMIN_ENROLLMENT_RID, AUTH_PROVIDER_SAML_RID, { preview: true });
      assert.deepEqual(samlProvider, providersList.data[1]);

      await assert.rejects(
        AuthenticationProviders.get(platform, ADMIN_ENROLLMENT_RID, AUTH_PROVIDER_MISSING_RID, { preview: true }),
        {
          statusCode: 404,
          errorName: 'AuthenticationProviderNotFound',
          parameters: { enrollmentRid: ADMIN_ENROLLMENT_RID, authenticationProviderRid: AUTH_PROVIDER_MISSING_RID },
        },
      );
      await assert.rejects(
        AuthenticationProviders.get(platform, ADMIN_ENROLLMENT_MISSING_RID, AUTH_PROVIDER_OIDC_RID, { preview: true }),
        { statusCode: 404, errorName: 'EnrollmentNotFound', parameters: { enrollmentRid: ADMIN_ENROLLMENT_MISSING_RID } },
      );

      // preregisterUser
      await assert.rejects(
        AuthenticationProviders.preregisterUser(platform, ADMIN_ENROLLMENT_RID, AUTH_PROVIDER_OIDC_RID, {
          username: 'eve.tanaka',
          organization: ADMIN_ORG_ALPHA,
        }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const preregUserId = await AuthenticationProviders.preregisterUser(
        platform,
        ADMIN_ENROLLMENT_RID,
        AUTH_PROVIDER_OIDC_RID,
        {
          username: 'eve.tanaka',
          organization: ADMIN_ORG_ALPHA,
          givenName: 'Eve',
          familyName: 'Tanaka',
          email: 'eve.tanaka@example.invalid',
          attributes: { team: ['awai-core'] },
        },
        { preview: true },
      );
      assert.equal(typeof preregUserId, 'string');
      assert.ok(preregUserId.length > 0);

      // Cross-slice sync: preregistered user is immediately readable via Users.get
      const fetchedPreregUser = await Users.get(platform, preregUserId);
      assert.deepEqual(fetchedPreregUser, {
        id: preregUserId,
        username: 'eve.tanaka',
        givenName: 'Eve',
        familyName: 'Tanaka',
        email: 'eve.tanaka@example.invalid',
        realm: ADMIN_REALM,
        organization: ADMIN_ORG_ALPHA,
        status: 'ACTIVE',
        attributes: { team: ['awai-core'] },
      });

      // Duplicate username in same realm -> 409 CONFLICT
      await assert.rejects(
        AuthenticationProviders.preregisterUser(
          platform,
          ADMIN_ENROLLMENT_RID,
          AUTH_PROVIDER_OIDC_RID,
          { username: 'EVE.TANAKA', organization: ADMIN_ORG_ALPHA },
          { preview: true },
        ),
        { statusCode: 409, errorName: 'UsernameAlreadyExists', parameters: { username: 'EVE.TANAKA', realm: ADMIN_REALM } },
      );
      // Username violating supportedUsernamePatterns -> 400 InvalidUsername
      await assert.rejects(
        AuthenticationProviders.preregisterUser(
          platform,
          ADMIN_ENROLLMENT_RID,
          AUTH_PROVIDER_SAML_RID,
          { username: 'bad-no-domain', organization: ADMIN_ORG_BETA },
          { preview: true },
        ),
        { statusCode: 400, errorName: 'InvalidUsername', parameters: { username: 'bad-no-domain' } },
      );
      // Reserved multipass:* attribute rejected -> 400 AttributesNotEditable
      await assert.rejects(
        AuthenticationProviders.preregisterUser(
          platform,
          ADMIN_ENROLLMENT_RID,
          AUTH_PROVIDER_OIDC_RID,
          { username: 'frank.mp', organization: ADMIN_ORG_ALPHA, attributes: { 'multipass:role': ['admin'] } },
          { preview: true },
        ),
        { statusCode: 400, errorName: 'AttributesNotEditable', parameters: { attributeNames: ['multipass:role'] } },
      );
      // Unknown organization -> 404 OrganizationNotFound
      await assert.rejects(
        AuthenticationProviders.preregisterUser(
          platform,
          ADMIN_ENROLLMENT_RID,
          AUTH_PROVIDER_OIDC_RID,
          { username: 'frank.org', organization: ADMIN_ORG_MISSING },
          { preview: true },
        ),
        { statusCode: 404, errorName: 'OrganizationNotFound', parameters: { organizationRid: ADMIN_ORG_MISSING } },
      );
      // Missing auth provider -> 404 AuthenticationProviderNotFound
      await assert.rejects(
        AuthenticationProviders.preregisterUser(
          platform,
          ADMIN_ENROLLMENT_RID,
          AUTH_PROVIDER_MISSING_RID,
          { username: 'frank.missing', organization: ADMIN_ORG_ALPHA },
          { preview: true },
        ),
        {
          statusCode: 404,
          errorName: 'AuthenticationProviderNotFound',
          parameters: { enrollmentRid: ADMIN_ENROLLMENT_RID, authenticationProviderRid: AUTH_PROVIDER_MISSING_RID },
        },
      );

      // preregisterGroup
      await assert.rejects(
        AuthenticationProviders.preregisterGroup(platform, ADMIN_ENROLLMENT_RID, AUTH_PROVIDER_OIDC_RID, {
          name: 'Preregistered Analysts',
          organizations: [ADMIN_ORG_ALPHA],
        }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const preregGroupId = await AuthenticationProviders.preregisterGroup(
        platform,
        ADMIN_ENROLLMENT_RID,
        AUTH_PROVIDER_OIDC_RID,
        {
          name: 'Preregistered Analysts',
          organizations: [ADMIN_ORG_ALPHA, ADMIN_ORG_BETA],
        },
        { preview: true },
      );
      assert.equal(typeof preregGroupId, 'string');
      assert.ok(preregGroupId.length > 0);

      // Cross-slice sync: preregistered group is immediately readable via Groups.get
      const fetchedPreregGroup = await Groups.get(platform, preregGroupId);
      assert.deepEqual(fetchedPreregGroup, {
        id: preregGroupId,
        name: 'Preregistered Analysts',
        realm: ADMIN_REALM,
        organizations: [ADMIN_ORG_ALPHA, ADMIN_ORG_BETA],
        attributes: {},
      });

      // Duplicate group name -> 400 GroupNameAlreadyExists
      await assert.rejects(
        AuthenticationProviders.preregisterGroup(
          platform,
          ADMIN_ENROLLMENT_RID,
          AUTH_PROVIDER_OIDC_RID,
          { name: 'preregistered analysts', organizations: [ADMIN_ORG_ALPHA] },
          { preview: true },
        ),
        { statusCode: 400, errorName: 'GroupNameAlreadyExists', parameters: { groupName: 'preregistered analysts' } },
      );
      // Empty organizations -> 400 InvalidGroupOrganizations
      await assert.rejects(
        AuthenticationProviders.preregisterGroup(
          platform,
          ADMIN_ENROLLMENT_RID,
          AUTH_PROVIDER_OIDC_RID,
          { name: 'No Org Group', organizations: [] },
          { preview: true },
        ),
        { statusCode: 400, errorName: 'InvalidGroupOrganizations' },
      );
      // Unknown organization -> 404 OrganizationNotFound
      await assert.rejects(
        AuthenticationProviders.preregisterGroup(
          platform,
          ADMIN_ENROLLMENT_RID,
          AUTH_PROVIDER_OIDC_RID,
          { name: 'Missing Org Group', organizations: [ADMIN_ORG_MISSING] },
          { preview: true },
        ),
        { statusCode: 404, errorName: 'OrganizationNotFound', parameters: { organizationRid: ADMIN_ORG_MISSING } },
      );

      // =========================================================================
      // 3. EnrollmentRoleAssignment (3 ops): list, add, remove (@beta -> preview=true)
      // =========================================================================

      await assert.rejects(
        EnrollmentRoleAssignments.list(platform, ADMIN_ENROLLMENT_RID),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const initialEnrollRoles = await EnrollmentRoleAssignments.list(platform, ADMIN_ENROLLMENT_RID, { preview: true });
      assert.deepEqual(initialEnrollRoles.data, [
        { principalType: 'GROUP', principalId: GROUP_ENG_ID, roleId: ROLE_ENROLLMENT_VIEWER_ID },
        { principalType: 'USER', principalId: USER_ALICE_ID, roleId: ROLE_ENROLLMENT_ADMIN_ID },
      ]);

      await assert.rejects(
        EnrollmentRoleAssignments.list(platform, ADMIN_ENROLLMENT_MISSING_RID, { preview: true }),
        { statusCode: 404, errorName: 'EnrollmentNotFound', parameters: { enrollmentRid: ADMIN_ENROLLMENT_MISSING_RID } },
      );

      // add (assign preregistered user + preregistered group + bob as second admin)
      await assert.rejects(
        EnrollmentRoleAssignments.add(platform, ADMIN_ENROLLMENT_RID, {
          roleAssignments: [{ roleId: ROLE_ENROLLMENT_VIEWER_ID, principalId: preregUserId }],
        }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await EnrollmentRoleAssignments.add(
        platform,
        ADMIN_ENROLLMENT_RID,
        {
          roleAssignments: [
            { roleId: ROLE_ENROLLMENT_ADMIN_ID, principalId: USER_BOB_ID },
            { roleId: ROLE_ENROLLMENT_VIEWER_ID, principalId: preregUserId },
            { roleId: ROLE_ENROLLMENT_VIEWER_ID, principalId: preregGroupId },
          ],
        },
        { preview: true },
      );
      assert.deepEqual((await EnrollmentRoleAssignments.list(platform, ADMIN_ENROLLMENT_RID, { preview: true })).data, [
        { principalType: 'GROUP', principalId: preregGroupId, roleId: ROLE_ENROLLMENT_VIEWER_ID },
        { principalType: 'GROUP', principalId: GROUP_ENG_ID, roleId: ROLE_ENROLLMENT_VIEWER_ID },
        { principalType: 'USER', principalId: preregUserId, roleId: ROLE_ENROLLMENT_VIEWER_ID },
        { principalType: 'USER', principalId: USER_ALICE_ID, roleId: ROLE_ENROLLMENT_ADMIN_ID },
        { principalType: 'USER', principalId: USER_BOB_ID, roleId: ROLE_ENROLLMENT_ADMIN_ID },
      ]);

      // add validation & errors
      await assert.rejects(
        EnrollmentRoleAssignments.add(platform, ADMIN_ENROLLMENT_RID, { roleAssignments: [] }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidEnrollmentRoleAssignments' },
      );
      await assert.rejects(
        EnrollmentRoleAssignments.add(
          platform,
          ADMIN_ENROLLMENT_RID,
          { roleAssignments: Array.from({ length: 101 }, () => ({ roleId: ROLE_ENROLLMENT_VIEWER_ID, principalId: USER_BOB_ID })) },
          { preview: true },
        ),
        { statusCode: 400, errorName: 'BatchSizeExceeded', parameters: { maximumBatchSize: 100, providedBatchSize: 101 } },
      );
      await assert.rejects(
        EnrollmentRoleAssignments.add(
          platform,
          ADMIN_ENROLLMENT_RID,
          { roleAssignments: [{ roleId: ROLE_MISSING_ID, principalId: USER_BOB_ID }] },
          { preview: true },
        ),
        { statusCode: 404, errorName: 'EnrollmentRoleNotFound' },
      );
      await assert.rejects(
        EnrollmentRoleAssignments.add(
          platform,
          ADMIN_ENROLLMENT_RID,
          { roleAssignments: [{ roleId: ROLE_ORG_VIEWER_ID, principalId: USER_BOB_ID }] },
          { preview: true },
        ),
        { statusCode: 404, errorName: 'EnrollmentRoleNotFound' },
      );
      await assert.rejects(
        EnrollmentRoleAssignments.add(
          platform,
          ADMIN_ENROLLMENT_RID,
          { roleAssignments: [{ roleId: ROLE_ENROLLMENT_VIEWER_ID, principalId: USER_MISSING_ID }] },
          { preview: true },
        ),
        { statusCode: 404, errorName: 'PrincipalNotFound', parameters: { principalId: USER_MISSING_ID } },
      );
      await assert.rejects(
        EnrollmentRoleAssignments.add(
          platform,
          ADMIN_ENROLLMENT_RID,
          { roleAssignments: [{ roleId: ROLE_ENROLLMENT_VIEWER_ID, principalId: USER_DELETED_ID }] },
          { preview: true },
        ),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );

      // remove
      await assert.rejects(
        EnrollmentRoleAssignments.remove(platform, ADMIN_ENROLLMENT_RID, {
          roleAssignments: [{ roleId: ROLE_ENROLLMENT_ADMIN_ID, principalId: USER_BOB_ID }],
        }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await EnrollmentRoleAssignments.remove(
        platform,
        ADMIN_ENROLLMENT_RID,
        { roleAssignments: [{ roleId: ROLE_ENROLLMENT_ADMIN_ID, principalId: USER_BOB_ID }] },
        { preview: true },
      );

      // Removing the sole remaining enrollment administrator -> 409 CONFLICT
      await assert.rejects(
        EnrollmentRoleAssignments.remove(
          platform,
          ADMIN_ENROLLMENT_RID,
          { roleAssignments: [{ roleId: ROLE_ENROLLMENT_ADMIN_ID, principalId: USER_ALICE_ID }] },
          { preview: true },
        ),
        {
          statusCode: 409,
          errorName: 'EnrollmentAdministratorRequired',
          parameters: { enrollmentRid: ADMIN_ENROLLMENT_RID, currentAdministrators: [USER_ALICE_ID] },
        },
      );
      await assert.rejects(
        EnrollmentRoleAssignments.remove(
          platform,
          ADMIN_ENROLLMENT_RID,
          { roleAssignments: [{ roleId: ROLE_MISSING_ID, principalId: USER_BOB_ID }] },
          { preview: true },
        ),
        { statusCode: 404, errorName: 'EnrollmentRoleNotFound' },
      );

      // Cross-slice sync: deleting preregistered user & group cleans up their enrollment role assignments
      await Users.deleteUser(platform, preregUserId);
      await Groups.deleteGroup(platform, preregGroupId);
      assert.deepEqual((await EnrollmentRoleAssignments.list(platform, ADMIN_ENROLLMENT_RID, { preview: true })).data, [
        { principalType: 'GROUP', principalId: GROUP_ENG_ID, roleId: ROLE_ENROLLMENT_VIEWER_ID },
        { principalType: 'USER', principalId: USER_ALICE_ID, roleId: ROLE_ENROLLMENT_ADMIN_ID },
      ]);

      // =========================================================================
      // 4. Host (1 op): list (@beta -> preview=true, paged + org host sync)
      // =========================================================================

      await assert.rejects(
        Hosts.list(platform, ADMIN_ENROLLMENT_RID),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      // Combined enrollment hosts + organization hosts in sorted order:
      // alpha.awai.example, beta.awai.example, gateway.awai.example, portal.awai.example
      const hostsPage1 = await Hosts.list(platform, ADMIN_ENROLLMENT_RID, { pageSize: 2, preview: true });
      assert.deepEqual(hostsPage1.data, [
        { hostName: 'alpha.awai.example' },
        { hostName: 'beta.awai.example' },
      ]);
      assert.ok(hostsPage1.nextPageToken);

      const hostsPage2 = await Hosts.list(platform, ADMIN_ENROLLMENT_RID, {
        pageSize: 2,
        pageToken: hostsPage1.nextPageToken,
        preview: true,
      });
      assert.deepEqual(hostsPage2.data, [
        { hostName: 'gateway.awai.example' },
        { hostName: 'portal.awai.example' },
      ]);
      assert.equal(hostsPage2.nextPageToken, undefined);

      // Cross-slice sync: creating a new org with a host adds it to Hosts.list
      await Organizations.create(platform, {
        name: 'Gamma Enrollment Org',
        enrollmentRid: ADMIN_ENROLLMENT_RID,
        administrators: [USER_ALICE_ID],
        host: 'gamma.awai.example',
      }, { preview: true });
      const allHostsAfterOrg = await Hosts.list(platform, ADMIN_ENROLLMENT_RID, { preview: true });
      assert.deepEqual(allHostsAfterOrg.data.map(h => h.hostName), [
        'alpha.awai.example',
        'beta.awai.example',
        'gamma.awai.example',
        'gateway.awai.example',
        'portal.awai.example',
      ]);

      await assert.rejects(
        Hosts.list(platform, ADMIN_ENROLLMENT_RID, { pageSize: 0, preview: true }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        Hosts.list(platform, ADMIN_ENROLLMENT_MISSING_RID, { preview: true }),
        { statusCode: 404, errorName: 'EnrollmentNotFound', parameters: { enrollmentRid: ADMIN_ENROLLMENT_MISSING_RID } },
      );

      // =========================================================================
      // 5. GroupMembershipExpirationPolicy (2 ops): get, replace (@beta -> preview=true)
      // =========================================================================

      await assert.rejects(
        GroupMembershipExpirationPolicies.get(platform, GROUP_ENG_ID),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const initialPolicy = await GroupMembershipExpirationPolicies.get(platform, GROUP_ENG_ID, { preview: true });
      assert.deepEqual(initialPolicy, {
        maximumValue: '2028-01-01T00:00:00.000Z',
        maximumDuration: 86400 * 30,
      });

      // Group without expirationPolicy -> 404 GroupMembershipExpirationPolicyNotFound
      await assert.rejects(
        GroupMembershipExpirationPolicies.get(platform, GROUP_PLATFORM_ID, { preview: true }),
        { statusCode: 404, errorName: 'GroupMembershipExpirationPolicyNotFound', parameters: { groupId: GROUP_PLATFORM_ID } },
      );
      // Missing group -> 404 GroupNotFound
      await assert.rejects(
        GroupMembershipExpirationPolicies.get(platform, GROUP_MISSING_ID, { preview: true }),
        { statusCode: 404, errorName: 'GroupNotFound', parameters: { groupId: GROUP_MISSING_ID } },
      );

      // replace
      await assert.rejects(
        GroupMembershipExpirationPolicies.replace(platform, GROUP_ENG_ID, {
          maximumValue: '2027-06-01T00:00:00.000Z',
        }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const replacedPolicy = await GroupMembershipExpirationPolicies.replace(
        platform,
        GROUP_ENG_ID,
        {
          maximumValue: '2027-06-01T00:00:00.000Z',
          maximumDuration: 86400 * 7,
        },
        { preview: true },
      );
      assert.deepEqual(replacedPolicy, {
        maximumValue: '2027-06-01T00:00:00.000Z',
        maximumDuration: 86400 * 7,
      });
      assert.deepEqual(
        await GroupMembershipExpirationPolicies.get(platform, GROUP_ENG_ID, { preview: true }),
        replacedPolicy,
      );

      // Cross-slice sync: GroupMembers.add enforces updated maximumValue!
      await assert.rejects(
        GroupMembers.add(platform, GROUP_ENG_ID, {
          principalIds: [USER_BOB_ID],
          expiration: '2027-09-01T00:00:00.000Z',
        }),
        { statusCode: 400, errorName: 'InvalidGroupMembershipExpiration' },
      );
      await GroupMembers.add(platform, GROUP_ENG_ID, {
        principalIds: [USER_BOB_ID],
        expiration: '2027-05-01T00:00:00.000Z',
      });

      // Replace with empty policy clears limits
      const clearedPolicy = await GroupMembershipExpirationPolicies.replace(platform, GROUP_PLATFORM_ID, {}, { preview: true });
      assert.deepEqual(clearedPolicy, {});
      assert.deepEqual(await GroupMembershipExpirationPolicies.get(platform, GROUP_PLATFORM_ID, { preview: true }), {});

      // Invalid policy values rejected -> 400 InvalidGroupMembershipExpirationPolicy
      await assert.rejects(
        GroupMembershipExpirationPolicies.replace(
          platform,
          GROUP_ENG_ID,
          { maximumValue: 'not-a-timestamp' },
          { preview: true },
        ),
        { statusCode: 400, errorName: 'InvalidGroupMembershipExpirationPolicy' },
      );
      await assert.rejects(
        GroupMembershipExpirationPolicies.replace(
          platform,
          GROUP_ENG_ID,
          { maximumDuration: -5 },
          { preview: true },
        ),
        { statusCode: 400, errorName: 'InvalidGroupMembershipExpirationPolicy' },
      );
      await assert.rejects(
        GroupMembershipExpirationPolicies.replace(
          platform,
          GROUP_MISSING_ID,
          { maximumDuration: 3600 },
          { preview: true },
        ),
        { statusCode: 404, errorName: 'GroupNotFound', parameters: { groupId: GROUP_MISSING_ID } },
      );

      // =========================================================================
      // 6. GroupProviderInfo (2 ops): get, replace (@public — no preview required)
      // =========================================================================

      const initialGroupProviderInfo = await GroupProviderInfos.get(platform, GROUP_ENG_ID);
      assert.deepEqual(initialGroupProviderInfo, { providerId: 'ext-group-eng' });

      // Group without providerInfo -> 404 GroupProviderInfoNotFound
      await assert.rejects(
        GroupProviderInfos.get(platform, GROUP_SECURITY_ID),
        { statusCode: 404, errorName: 'GroupProviderInfoNotFound', parameters: { groupId: GROUP_SECURITY_ID } },
      );
      // Missing group -> 404 GroupNotFound
      await assert.rejects(
        GroupProviderInfos.get(platform, GROUP_MISSING_ID),
        { statusCode: 404, errorName: 'GroupNotFound', parameters: { groupId: GROUP_MISSING_ID } },
      );

      // replace
      const updatedGroupProviderInfo = await GroupProviderInfos.replace(platform, GROUP_SECURITY_ID, {
        providerId: 'ext-group-security-v2',
      });
      assert.deepEqual(updatedGroupProviderInfo, { providerId: 'ext-group-security-v2' });
      assert.deepEqual(await GroupProviderInfos.get(platform, GROUP_SECURITY_ID), updatedGroupProviderInfo);

      // Idempotent self-replace succeeds
      assert.deepEqual(
        await GroupProviderInfos.replace(platform, GROUP_SECURITY_ID, { providerId: 'ext-group-security-v2' }),
        { providerId: 'ext-group-security-v2' },
      );

      // Duplicate providerId in same realm -> 409 CONFLICT
      await assert.rejects(
        GroupProviderInfos.replace(platform, GROUP_SECURITY_ID, { providerId: 'ext-group-eng' }),
        { statusCode: 409, errorName: 'ProviderIdAlreadyExists', parameters: { providerId: 'ext-group-eng', realm: ADMIN_REALM } },
      );

      // Protected realm -> 400 CannotReplaceProviderInfoForPrincipalInProtectedRealm
      await assert.rejects(
        GroupProviderInfos.replace(platform, GROUP_PROTECTED_ID, { providerId: 'attempted-override' }),
        {
          statusCode: 400,
          errorName: 'CannotReplaceProviderInfoForPrincipalInProtectedRealm',
          parameters: { principalId: GROUP_PROTECTED_ID, realm: PROTECTED_REALM },
        },
      );
      // Blank providerId -> 400 InvalidProviderId
      await assert.rejects(
        GroupProviderInfos.replace(platform, GROUP_SECURITY_ID, { providerId: '   ' }),
        { statusCode: 400, errorName: 'InvalidProviderId' },
      );
      // Missing group -> 404 GroupNotFound
      await assert.rejects(
        GroupProviderInfos.replace(platform, GROUP_MISSING_ID, { providerId: 'ext-group-missing' }),
        { statusCode: 404, errorName: 'GroupNotFound', parameters: { groupId: GROUP_MISSING_ID } },
      );

      // =========================================================================
      // 7. UserProviderInfo (2 ops): get, replace (@public — no preview required)
      // =========================================================================

      const initialUserProviderInfo = await UserProviderInfos.get(platform, USER_ALICE_ID);
      assert.deepEqual(initialUserProviderInfo, { providerId: 'ext-user-alice' });

      // User without providerInfo -> 404 UserProviderInfoNotFound
      await assert.rejects(
        UserProviderInfos.get(platform, USER_CAROL_ID),
        { statusCode: 404, errorName: 'UserProviderInfoNotFound', parameters: { userId: USER_CAROL_ID } },
      );
      // Deleted user -> 400 UserDeleted
      await assert.rejects(
        UserProviderInfos.get(platform, USER_DELETED_ID),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      // Missing user -> 404 UserNotFound
      await assert.rejects(
        UserProviderInfos.get(platform, USER_MISSING_ID),
        { statusCode: 404, errorName: 'UserNotFound', parameters: { userId: USER_MISSING_ID } },
      );

      // replace
      const updatedUserProviderInfo = await UserProviderInfos.replace(platform, USER_CAROL_ID, {
        providerId: 'ext-user-carol-v2',
      });
      assert.deepEqual(updatedUserProviderInfo, { providerId: 'ext-user-carol-v2' });
      assert.deepEqual(await UserProviderInfos.get(platform, USER_CAROL_ID), updatedUserProviderInfo);

      // Duplicate providerId in same realm (against another user or group) -> 409 CONFLICT
      await assert.rejects(
        UserProviderInfos.replace(platform, USER_CAROL_ID, { providerId: 'ext-user-bob' }),
        { statusCode: 409, errorName: 'ProviderIdAlreadyExists', parameters: { providerId: 'ext-user-bob', realm: ADMIN_REALM } },
      );
      await assert.rejects(
        UserProviderInfos.replace(platform, USER_CAROL_ID, { providerId: 'ext-group-eng' }),
        { statusCode: 409, errorName: 'ProviderIdAlreadyExists', parameters: { providerId: 'ext-group-eng', realm: ADMIN_REALM } },
      );

      // Protected realm -> 400 CannotReplaceProviderInfoForPrincipalInProtectedRealm
      await assert.rejects(
        UserProviderInfos.replace(platform, USER_PROTECTED_ID, { providerId: 'attempted-override' }),
        {
          statusCode: 400,
          errorName: 'CannotReplaceProviderInfoForPrincipalInProtectedRealm',
          parameters: { principalId: USER_PROTECTED_ID, realm: PROTECTED_REALM },
        },
      );
      // Deleted user -> 400 UserDeleted
      await assert.rejects(
        UserProviderInfos.replace(platform, USER_DELETED_ID, { providerId: 'ext-user-deleted' }),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      // Blank providerId -> 400 InvalidProviderId
      await assert.rejects(
        UserProviderInfos.replace(platform, USER_CAROL_ID, { providerId: '' }),
        { statusCode: 400, errorName: 'InvalidProviderId' },
      );
      // Missing user -> 404 UserNotFound
      await assert.rejects(
        UserProviderInfos.replace(platform, USER_MISSING_ID, { providerId: 'ext-user-missing' }),
        { statusCode: 404, errorName: 'UserNotFound', parameters: { userId: USER_MISSING_ID } },
      );

      // =========================================================================
      // 8. CbacBanner.getForResources (1 op, @alpha -> preview=true) + CbacBanner.get sync
      // =========================================================================

      await assert.rejects(
        CbacBanners.getForResources(platform, { resourceRids: [RESOURCE_DOC_HIGH_RID] }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      const combinedPortion = await CbacBanners.getForResources(
        platform,
        { resourceRids: [RESOURCE_DOC_HIGH_RID, RESOURCE_DOC_RELEASE_A_RID] },
        { preview: true },
      );
      const directPortion = await CbacBanners.get(platform, {
        markingIds: [MARKING_HIGH_ID, MARKING_RELEASE_A_ID],
      });
      assert.deepEqual(combinedPortion, directPortion);
      assert.deepEqual(combinedPortion, {
        classificationString: 'H//A',
        markings: [MARKING_HIGH_ID, MARKING_RELEASE_A_ID],
        textColor: '#ffffff',
        backgroundColors: ['#123456'],
      });

      const combinedBannerLine = await CbacBanners.getForResources(
        platform,
        {
          resourceRids: [RESOURCE_DOC_HIGH_RID, RESOURCE_DOC_RELEASE_A_RID],
          displayType: 'BANNER_LINE',
        },
        { preview: true },
      );
      const directBannerLine = await CbacBanners.get(platform, {
        markingIds: [MARKING_HIGH_ID, MARKING_RELEASE_A_ID],
        displayType: 'BANNER_LINE',
      });
      assert.deepEqual(combinedBannerLine, directBannerLine);
      assert.equal(combinedBannerLine.classificationString, 'HIGH // RELEASE TO TEAM A');

      // Unclassified resource & empty resource list
      const unclassifiedBanner = await CbacBanners.getForResources(
        platform,
        { resourceRids: [RESOURCE_DOC_UNCLASSIFIED_RID], displayType: 'BANNER_LINE' },
        { preview: true },
      );
      assert.deepEqual(unclassifiedBanner, {
        classificationString: 'UNCLASSIFIED',
        markings: [],
        textColor: '#000000',
        backgroundColors: ['#eeeeee'],
      });
      const emptyBanner = await CbacBanners.getForResources(
        platform,
        { resourceRids: [] },
        { preview: true },
      );
      assert.equal(emptyBanner.classificationString, 'U');

      // Invalid displayType -> 400 UnknownClassificationBannerDisplayType
      await assert.rejects(
        CbacBanners.getForResources(
          platform,
          { resourceRids: [RESOURCE_DOC_HIGH_RID], displayType: 'INVALID' as 'BANNER_LINE' },
          { preview: true },
        ),
        { statusCode: 400, errorName: 'UnknownClassificationBannerDisplayType', parameters: { displayType: 'INVALID' } },
      );
      // Unknown resource -> 404 CbacBannerNotFound
      await assert.rejects(
        CbacBanners.getForResources(
          platform,
          { resourceRids: [RESOURCE_MISSING_RID] },
          { preview: true },
        ),
        { statusCode: 404, errorName: 'CbacBannerNotFound' },
      );
      // Malformed resourceRid -> 400 InvalidResourceRids
      await assert.rejects(
        CbacBanners.getForResources(
          platform,
          { resourceRids: ['not-a-rid'] },
          { preview: true },
        ),
        { statusCode: 400, errorName: 'InvalidResourceRids' },
      );

      // =========================================================================
      // 9. Method Validation (405) & Auth (401) across Admin 4/4 routes
      // =========================================================================
      const encEnroll = encodeURIComponent(ADMIN_ENROLLMENT_RID);
      const encAuthProv = encodeURIComponent(AUTH_PROVIDER_OIDC_RID);
      const encGroup = encodeURIComponent(GROUP_ENG_ID);
      const encUser = encodeURIComponent(USER_ALICE_ID);

      for (const [method, path] of [
        ['POST', '/api/v2/admin/enrollments/getCurrent?preview=true'],
        ['DELETE', `/api/v2/admin/enrollments/${encEnroll}?preview=true`],
        ['POST', `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders?preview=true`],
        ['DELETE', `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encAuthProv}?preview=true`],
        ['GET', `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encAuthProv}/preregisterUser?preview=true`],
        ['GET', `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encAuthProv}/preregisterGroup?preview=true`],
        ['POST', `/api/v2/admin/enrollments/${encEnroll}/roleAssignments?preview=true`],
        ['GET', `/api/v2/admin/enrollments/${encEnroll}/roleAssignments/add?preview=true`],
        ['GET', `/api/v2/admin/enrollments/${encEnroll}/roleAssignments/remove?preview=true`],
        ['POST', `/api/v2/admin/enrollments/${encEnroll}/hosts?preview=true`],
        ['DELETE', `/api/v2/admin/groups/${encGroup}/membershipExpirationPolicy?preview=true`],
        ['DELETE', `/api/v2/admin/groups/${encGroup}/providerInfo`],
        ['DELETE', `/api/v2/admin/users/${encUser}/providerInfo`],
        ['GET', '/api/v2/admin/cbacBanner/getForResources?preview=true'],
      ] as const) {
        const res = await authed(path, { method });
        assert.equal(res.status, 405, `${method} ${path}`);
        assert.equal((await res.json()).errorName, 'MethodNotAllowed');
      }

      for (const [method, path] of [
        ['GET', '/api/v2/admin/enrollments/getCurrent?preview=true'],
        ['GET', `/api/v2/admin/enrollments/${encEnroll}?preview=true`],
        ['GET', `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders?preview=true`],
        ['POST', `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encAuthProv}/preregisterUser?preview=true`],
        ['GET', `/api/v2/admin/enrollments/${encEnroll}/roleAssignments?preview=true`],
        ['GET', `/api/v2/admin/enrollments/${encEnroll}/hosts?preview=true`],
        ['GET', `/api/v2/admin/groups/${encGroup}/membershipExpirationPolicy?preview=true`],
        ['GET', `/api/v2/admin/groups/${encGroup}/providerInfo`],
        ['GET', `/api/v2/admin/users/${encUser}/providerInfo`],
        ['POST', '/api/v2/admin/cbacBanner/getForResources?preview=true'],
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
      assert.ok(result.calls >= 95, `expected >= 95 calls, got ${result.calls}`);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((entry, i) => assert.equal(entry, reference[i], `request ${i}`));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_ADMIN_OBSERVED ' + JSON.stringify({
        version,
        suite: 'admin_enrollment_auth',
        calls: result.calls,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
