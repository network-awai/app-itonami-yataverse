import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import {
  MarkingCategories,
  MarkingMembers,
  MarkingRoleAssignments,
  Markings,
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

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

export const CAT_LEVEL_ID = 'cat-level';
export const CAT_AUDIENCE_ID = 'cat-audience';
export const CAT_MANDATORY_ID = 'cat-mandatory';
export const CAT_ORG_ID = 'Organization';
export const CAT_RETIRED_ID = 'cat-retired';
export const CAT_MISSING_ID = 'cat-missing-999';

export const MARKING_HIGH_ID = 'm-high';
export const MARKING_LOW_ID = 'm-low';
export const MARKING_RELEASE_A_ID = 'm-rel-a';
export const MARKING_RELEASE_B_ID = 'm-rel-b';
export const MARKING_INTERNAL_ID = 'm-internal';
export const MARKING_ORG_ALPHA_ID = 'm-org-alpha';
export const MARKING_DELETED_ID = 'm-deleted';
export const MARKING_MISSING_ID = 'm-missing-999';

const CREATED_TIME = '2026-01-01T00:00:00.000Z';

export function createAdminMarkingsFixture(): AdminDirectoryConfig {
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
        markings: [MARKING_HIGH_ID, MARKING_RELEASE_A_ID],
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
        markings: [],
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
        markings: [MARKING_RELEASE_B_ID],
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
          id: CAT_MANDATORY_ID,
          name: 'Mandatory Controls',
          description: 'Internal mandatory access controls',
          categoryType: 'CONJUNCTIVE',
          markingType: 'MANDATORY',
          markings: [MARKING_INTERNAL_ID],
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
          markings: [MARKING_ORG_ALPHA_ID],
          deleted: false,
          createdTime: CREATED_TIME,
        },
        {
          id: CAT_RETIRED_ID,
          name: 'Retired Category',
          description: 'Deleted legacy category',
          categoryType: 'CONJUNCTIVE',
          markingType: 'MANDATORY',
          markings: [MARKING_DELETED_ID],
          deleted: true,
          createdTime: CREATED_TIME,
        },
      ],
      markings: [
        {
          id: MARKING_HIGH_ID,
          categoryId: CAT_LEVEL_ID,
          name: 'High',
          description: 'High sensitivity',
          prominence: 'COMMON',
          deleted: false,
          createdTime: CREATED_TIME,
          createdBy: USER_ALICE_ID,
          roleAssignments: [
            { principalType: 'USER', principalId: USER_ALICE_ID, role: 'ADMINISTER' },
          ],
        },
        {
          id: MARKING_LOW_ID,
          categoryId: CAT_LEVEL_ID,
          name: 'Low',
          description: 'Low sensitivity',
          prominence: 'COMMON',
          deleted: false,
          createdTime: CREATED_TIME,
          createdBy: USER_ALICE_ID,
          roleAssignments: [
            { principalType: 'USER', principalId: USER_ALICE_ID, role: 'ADMINISTER' },
          ],
        },
        {
          id: MARKING_RELEASE_A_ID,
          categoryId: CAT_AUDIENCE_ID,
          name: 'Release A',
          prominence: 'COMMON',
          deleted: false,
          createdTime: CREATED_TIME,
          createdBy: USER_ALICE_ID,
          roleAssignments: [
            { principalType: 'USER', principalId: USER_ALICE_ID, role: 'ADMINISTER' },
          ],
        },
        {
          id: MARKING_RELEASE_B_ID,
          categoryId: CAT_AUDIENCE_ID,
          name: 'Release B',
          prominence: 'UNCOMMON',
          deleted: false,
          createdTime: CREATED_TIME,
          createdBy: USER_ALICE_ID,
          roleAssignments: [
            { principalType: 'USER', principalId: USER_ALICE_ID, role: 'ADMINISTER' },
          ],
        },
        {
          id: MARKING_INTERNAL_ID,
          categoryId: CAT_MANDATORY_ID,
          name: 'Internal Only',
          description: 'Baseline mandatory marking',
          deleted: false,
          createdTime: CREATED_TIME,
          createdBy: USER_ALICE_ID,
          members: [
            { principalType: 'USER', principalId: USER_ALICE_ID },
          ],
          roleAssignments: [
            { principalType: 'USER', principalId: USER_ALICE_ID, role: 'ADMINISTER' },
            { principalType: 'USER', principalId: USER_BOB_ID, role: 'USE' },
          ],
        },
        {
          id: MARKING_ORG_ALPHA_ID,
          categoryId: CAT_ORG_ID,
          name: 'Alpha Organization',
          organization: ADMIN_ORG_ALPHA,
          deleted: false,
          createdTime: CREATED_TIME,
          members: [
            { principalType: 'USER', principalId: USER_ALICE_ID },
          ],
          roleAssignments: [
            { principalType: 'USER', principalId: USER_ALICE_ID, role: 'USE' },
          ],
        },
        {
          id: MARKING_DELETED_ID,
          categoryId: CAT_RETIRED_ID,
          name: 'Legacy Retired',
          deleted: true,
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
  };
}

function createMarkingsObserver(base: string, transport: typeof fetch) {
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
      reqType: reqBytes.byteLength > 0 ? reqType : '',
      req: reqSummary,
      status: res.status,
      resType,
      res: resSummary,
    }));
    return res;
  };

  return {
    observe,
    summary: () => ({ calls, counts, observations, digest: digest(observations.join('\n')) }),
  };
}

export interface AdminMarkingsTarget {
  base: string;
  token: string;
  transport: typeof fetch;
  close?: () => void | Promise<void>;
}

/**
 * Verifies all 18 operations of Admin v2 Slice 2/4 (16 newly added + 2 existing
 * list operations unified across Node and workerd) across all 3 official
 * @osdk/client versions (2.95.0 / 2.96.0 / 2.105.0):
 *   Marking (8):               list, create, get, getBatch, replace,
 *                              canonicalize, flatten, parseClassifications
 *   MarkingCategory (4):       list, create, get, replace
 *   MarkingMember (3):         list, add, remove
 *   MarkingRoleAssignment (3): list, add, remove
 */
export async function assertAdminMarkingsClients(
  t: TestContext,
  createTarget: (version: string) => Promise<AdminMarkingsTarget>,
) {
  const reference: string[] = [];
  for (const [version, specifier] of implementations) {
    await t.test('Admin v2 Markings/Categories/Members/RoleAssignments (18 ops) with OSDK ' + version, async sub => {
      const target = await createTarget(version);
      sub.after(() => target.close?.());
      const { base, token, transport } = target;
      const { createPlatformClient } = await import(specifier);
      const { observe, summary } = createMarkingsObserver(base, transport);
      const platform = createPlatformClient(base, async () => token, undefined, observe);

      const raw = (path: string, init: RequestInit = {}) => observe(new URL(path, base), init);
      const authed = (path: string, init: RequestInit = {}) => raw(path, {
        ...init,
        headers: { authorization: 'Bearer ' + token, ...init.headers },
      });

      // =========================================================================
      // 1. MarkingCategory (4 ops): list, get, create, replace
      // =========================================================================
      const catPage1 = await MarkingCategories.list(platform, { pageSize: 2 });
      assert.equal(catPage1.data.length, 2);
      assert.ok(catPage1.nextPageToken);
      const catPage2 = await MarkingCategories.list(platform, { pageSize: 2, pageToken: catPage1.nextPageToken });
      assert.equal(catPage2.data.length, 2);
      assert.ok(catPage2.nextPageToken);
      const catPage3 = await MarkingCategories.list(platform, { pageSize: 2, pageToken: catPage2.nextPageToken });
      assert.equal(catPage3.data.length, 1);
      assert.equal(catPage3.nextPageToken, undefined);

      const activeCats = await MarkingCategories.list(platform, { includeDeleted: false });
      assert.equal(activeCats.data.some(c => c.id === CAT_RETIRED_ID), false);
      const cbacCats = await MarkingCategories.list(platform, { markingType: 'CBAC' });
      assert.deepEqual(cbacCats.data.map(c => c.id), [CAT_AUDIENCE_ID, CAT_LEVEL_ID]);
      const mandatoryActiveCats = await MarkingCategories.list(platform, { markingType: 'MANDATORY', includeDeleted: false });
      assert.deepEqual(mandatoryActiveCats.data.map(c => c.id), [CAT_MANDATORY_ID, CAT_ORG_ID]);

      await assert.rejects(
        MarkingCategories.list(platform, { pageSize: 101 }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        MarkingCategories.list(platform, { pageSize: 0 }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        MarkingCategories.list(platform, { pageSize: 2, pageToken: catPage1.nextPageToken, includeDeleted: false }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );
      await assert.rejects(
        MarkingCategories.list(platform, { markingType: 'INVALID' as 'CBAC' }),
        { statusCode: 400, errorName: 'UnknownMarkingType' },
      );

      // MarkingCategories.get
      const levelCat = await MarkingCategories.get(platform, CAT_LEVEL_ID);
      assert.equal(levelCat.name, 'Classification Level');
      assert.equal(levelCat.markingType, 'CBAC');
      assert.equal(levelCat.categoryType, 'CONJUNCTIVE');
      await assert.rejects(
        MarkingCategories.get(platform, CAT_MISSING_ID),
        { statusCode: 404, errorName: 'MarkingCategoryNotFound', parameters: { markingCategoryId: CAT_MISSING_ID } },
      );

      // MarkingCategories.create (@beta -> preview=true required)
      await assert.rejects(
        MarkingCategories.create(platform, {
          name: 'Missing Preview Category',
          description: 'Should fail without preview',
          initialPermissions: {
            organizationRids: [ADMIN_ORG_ALPHA],
            roles: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
            isPublic: false,
          },
        }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        MarkingCategories.create(platform, {
          name: 'No Org Category',
          description: 'Missing org',
          initialPermissions: {
            organizationRids: [],
            roles: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
            isPublic: false,
          },
        }, { preview: true }),
        { statusCode: 400, errorName: 'CreateMarkingCategoryMissingOrganization' },
      );
      await assert.rejects(
        MarkingCategories.create(platform, {
          name: 'No Admin Category',
          description: 'Missing initial admin role',
          initialPermissions: {
            organizationRids: [ADMIN_ORG_ALPHA],
            roles: [{ role: 'VIEW', principalId: USER_ALICE_ID }],
            isPublic: true,
          },
        }, { preview: true }),
        { statusCode: 400, errorName: 'CreateMarkingCategoryMissingInitialAdminRole' },
      );
      await assert.rejects(
        MarkingCategories.create(platform, {
          name: 'Missing Principal Category',
          description: 'Unknown admin principal',
          initialPermissions: {
            organizationRids: [ADMIN_ORG_ALPHA],
            roles: [{ role: 'ADMINISTER', principalId: USER_MISSING_ID }],
            isPublic: false,
          },
        }, { preview: true }),
        { statusCode: 404, errorName: 'PrincipalNotFound', parameters: { principalId: USER_MISSING_ID } },
      );
      await assert.rejects(
        MarkingCategories.create(platform, {
          name: 'Deleted Principal Category',
          description: 'Deleted user cannot administer',
          initialPermissions: {
            organizationRids: [ADMIN_ORG_ALPHA],
            roles: [{ role: 'ADMINISTER', principalId: USER_DELETED_ID }],
            isPublic: false,
          },
        }, { preview: true }),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      await assert.rejects(
        MarkingCategories.create(platform, {
          name: 'Mandatory Controls',
          description: 'Duplicate active category name',
          initialPermissions: {
            organizationRids: [ADMIN_ORG_ALPHA],
            roles: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
            isPublic: false,
          },
        }, { preview: true }),
        { statusCode: 409, errorName: 'MarkingCategoryNameAlreadyExists' },
      );

      const createdCat = await MarkingCategories.create(platform, {
        name: 'Project Compartments',
        description: 'Compartmentalized project controls',
        initialPermissions: {
          organizationRids: [ADMIN_ORG_ALPHA],
          roles: [
            { role: 'ADMINISTER', principalId: USER_ALICE_ID },
            { role: 'VIEW', principalId: GROUP_ENG_ID },
          ],
          isPublic: false,
        },
      }, { preview: true });
      assert.equal(createdCat.id, '00000000-0000-4000-8100-000000000001');
      assert.equal(createdCat.name, 'Project Compartments');
      assert.equal(createdCat.markingType, 'MANDATORY');
      assert.equal(createdCat.categoryType, 'CONJUNCTIVE');
      assert.equal(createdCat.deleted, false);
      assert.equal(createdCat.createdBy, USER_ALICE_ID);
      assert.deepEqual(createdCat.markings, []);

      // Stale page token rejected after mutation
      await assert.rejects(
        MarkingCategories.list(platform, { pageSize: 2, pageToken: catPage1.nextPageToken }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );

      // MarkingCategories.replace (@beta -> preview=true required)
      await assert.rejects(
        MarkingCategories.replace(platform, createdCat.id, {
          name: 'Missing Preview Replace',
          description: 'No preview',
        }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        MarkingCategories.replace(platform, CAT_MISSING_ID, {
          name: 'Missing',
          description: 'Missing',
        }, { preview: true }),
        { statusCode: 404, errorName: 'MarkingCategoryNotFound', parameters: { markingCategoryId: CAT_MISSING_ID } },
      );
      await assert.rejects(
        MarkingCategories.replace(platform, CAT_RETIRED_ID, {
          name: 'Cannot Replace Deleted',
          description: 'Deleted conflict',
        }, { preview: true }),
        { statusCode: 409, errorName: 'MarkingCategoryDeleted', parameters: { markingCategoryId: CAT_RETIRED_ID } },
      );
      await assert.rejects(
        MarkingCategories.replace(platform, createdCat.id, {
          name: 'Mandatory Controls',
          description: 'Collides with active category',
        }, { preview: true }),
        { statusCode: 409, errorName: 'MarkingCategoryNameAlreadyExists' },
      );

      const replacedCat = await MarkingCategories.replace(platform, createdCat.id, {
        name: 'Project Compartments v2',
        description: 'Updated compartmentalized controls',
      }, { preview: true });
      assert.equal(replacedCat.id, createdCat.id);
      assert.equal(replacedCat.name, 'Project Compartments v2');
      assert.equal(replacedCat.description, 'Updated compartmentalized controls');
      assert.deepEqual(await MarkingCategories.get(platform, createdCat.id), replacedCat);

      // =========================================================================
      // 2. Marking (8 ops): list, get, getBatch, create, replace,
      //    canonicalize, flatten, parseClassifications
      // =========================================================================
      const markPage1 = await Markings.list(platform, { pageSize: 3 });
      assert.equal(markPage1.data.length, 3);
      assert.ok(markPage1.nextPageToken);
      const markPage2 = await Markings.list(platform, { pageSize: 3, pageToken: markPage1.nextPageToken });
      assert.equal(markPage2.data.length, 3);
      assert.ok(markPage2.nextPageToken);
      const markPage3 = await Markings.list(platform, { pageSize: 3, pageToken: markPage2.nextPageToken });
      assert.equal(markPage3.data.length, 1);
      assert.equal(markPage3.nextPageToken, undefined);

      const activeMarkings = await Markings.list(platform, { includeDeleted: false });
      assert.equal(activeMarkings.data.some(m => m.id === MARKING_DELETED_ID), false);
      const cbacMarkings = await Markings.list(platform, { markingType: 'CBAC' });
      assert.deepEqual(
        cbacMarkings.data.map(m => m.id),
        [MARKING_HIGH_ID, MARKING_LOW_ID, MARKING_RELEASE_A_ID, MARKING_RELEASE_B_ID],
      );
      await assert.rejects(
        Markings.list(platform, { pageSize: 101 }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );

      // Markings.get
      const orgMarking = await Markings.get(platform, MARKING_ORG_ALPHA_ID);
      assert.equal(orgMarking.organization, ADMIN_ORG_ALPHA);
      assert.equal(orgMarking.categoryId, CAT_ORG_ID);
      await assert.rejects(
        Markings.get(platform, MARKING_MISSING_ID),
        { statusCode: 404, errorName: 'MarkingNotFound', parameters: { markingId: MARKING_MISSING_ID } },
      );

      // Markings.getBatch
      const batch = await Markings.getBatch(platform, [
        { markingId: MARKING_HIGH_ID },
        { markingId: MARKING_INTERNAL_ID },
        { markingId: MARKING_MISSING_ID },
      ]);
      assert.deepEqual(Object.keys(batch.data).sort(), [MARKING_HIGH_ID, MARKING_INTERNAL_ID]);
      assert.equal(batch.data[MARKING_HIGH_ID].prominence, 'COMMON');
      assert.deepEqual(await Markings.getBatch(platform, []), { data: {} });
      const overBatch = await authed('/api/v2/admin/markings/getBatch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Array.from({ length: 501 }, () => ({ markingId: MARKING_HIGH_ID }))),
      });
      assert.equal(overBatch.status, 400);
      assert.equal((await overBatch.json()).errorName, 'BatchSizeExceeded');

      // Markings.create (validation + happy path + Users.getMarkings sync)
      await assert.rejects(
        Markings.create(platform, {
          categoryId: createdCat.id,
          name: '   ',
          initialMembers: [],
          initialRoleAssignments: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
        }),
        { statusCode: 400, errorName: 'MarkingNameIsEmpty' },
      );
      await assert.rejects(
        Markings.create(platform, {
          categoryId: createdCat.id,
          name: 'No Admin Marking',
          initialMembers: [],
          initialRoleAssignments: [{ role: 'USE', principalId: USER_ALICE_ID }],
        }),
        { statusCode: 400, errorName: 'CreateMarkingMissingInitialAdminRole' },
      );
      await assert.rejects(
        Markings.create(platform, {
          categoryId: CAT_MISSING_ID,
          name: 'Unknown Category Marking',
          initialMembers: [],
          initialRoleAssignments: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
        }),
        { statusCode: 404, errorName: 'MarkingCategoryNotFound', parameters: { markingCategoryId: CAT_MISSING_ID } },
      );
      await assert.rejects(
        Markings.create(platform, {
          categoryId: CAT_RETIRED_ID,
          name: 'In Deleted Category',
          initialMembers: [],
          initialRoleAssignments: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
        }),
        { statusCode: 409, errorName: 'MarkingCategoryDeleted', parameters: { markingCategoryId: CAT_RETIRED_ID } },
      );
      await assert.rejects(
        Markings.create(platform, {
          categoryId: CAT_MANDATORY_ID,
          name: 'Internal Only',
          initialMembers: [],
          initialRoleAssignments: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
        }),
        {
          statusCode: 400,
          errorName: 'MarkingNameInCategoryAlreadyExists',
          parameters: { displayName: 'Internal Only', categoryId: CAT_MANDATORY_ID },
        },
      );
      await assert.rejects(
        Markings.create(platform, {
          categoryId: createdCat.id,
          name: 'Bad Initial Member',
          initialMembers: [USER_MISSING_ID],
          initialRoleAssignments: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
        }),
        { statusCode: 404, errorName: 'PrincipalNotFound', parameters: { principalId: USER_MISSING_ID } },
      );
      await assert.rejects(
        Markings.create(platform, {
          categoryId: createdCat.id,
          name: 'Deleted Initial Member',
          initialMembers: [USER_DELETED_ID],
          initialRoleAssignments: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
        }),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );

      const createdMarking = await Markings.create(platform, {
        categoryId: createdCat.id,
        name: 'Apollo Compartment',
        description: 'Restricted to Apollo program',
        initialMembers: [USER_CAROL_ID],
        initialRoleAssignments: [
          { role: 'ADMINISTER', principalId: USER_ALICE_ID },
          { role: 'USE', principalId: GROUP_SECURITY_ID },
        ],
      });
      assert.equal(createdMarking.id, '00000000-0000-4000-8200-000000000001');
      assert.equal(createdMarking.categoryId, createdCat.id);
      assert.equal(createdMarking.name, 'Apollo Compartment');
      assert.equal(createdMarking.description, 'Restricted to Apollo program');
      assert.equal(createdMarking.deleted, false);
      assert.equal(createdMarking.createdBy, USER_ALICE_ID);

      // Verify parent category includes the newly created marking
      const updatedParentCat = await MarkingCategories.get(platform, createdCat.id);
      assert.deepEqual(updatedParentCat.markings, [createdMarking.id]);

      // Verify cross-integration with Users.getMarkings (Slice #8)
      const carolMarkingsAfterCreate = await Users.getMarkings(platform, USER_CAROL_ID);
      assert.deepEqual(carolMarkingsAfterCreate.view, [createdMarking.id, MARKING_RELEASE_B_ID]);

      // Create second sibling marking to verify replace duplicate-name check
      const siblingMarking = await Markings.create(platform, {
        categoryId: createdCat.id,
        name: 'Gemini Compartment',
        initialMembers: [],
        initialRoleAssignments: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
      });
      assert.equal(siblingMarking.id, '00000000-0000-4000-8200-000000000002');

      // Markings.replace
      await assert.rejects(
        Markings.replace(platform, createdMarking.id, { name: '' }),
        { statusCode: 400, errorName: 'MarkingNameIsEmpty' },
      );
      await assert.rejects(
        Markings.replace(platform, MARKING_MISSING_ID, { name: 'Missing' }),
        { statusCode: 404, errorName: 'MarkingNotFound', parameters: { markingId: MARKING_MISSING_ID } },
      );
      await assert.rejects(
        Markings.replace(platform, MARKING_DELETED_ID, { name: 'Cannot Replace Deleted' }),
        { statusCode: 409, errorName: 'MarkingDeleted', parameters: { markingId: MARKING_DELETED_ID } },
      );
      await assert.rejects(
        Markings.replace(platform, createdMarking.id, { name: 'Gemini Compartment' }),
        {
          statusCode: 400,
          errorName: 'MarkingNameInCategoryAlreadyExists',
          parameters: { displayName: 'Gemini Compartment', categoryId: createdCat.id },
        },
      );

      const replacedMarking = await Markings.replace(platform, createdMarking.id, {
        name: 'Apollo Compartment v2',
        description: 'Updated description',
      });
      assert.equal(replacedMarking.name, 'Apollo Compartment v2');
      assert.equal(replacedMarking.description, 'Updated description');

      // PUT without description removes optional description
      const clearedDescMarking = await Markings.replace(platform, createdMarking.id, {
        name: 'Apollo Compartment v3',
      });
      assert.equal(clearedDescMarking.name, 'Apollo Compartment v3');
      assert.equal(clearedDescMarking.description, undefined);

      // Markings.canonicalize (@alpha -> preview=true required)
      await assert.rejects(
        Markings.canonicalize(platform, { markingIds: [MARKING_HIGH_ID, MARKING_LOW_ID] }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        Markings.canonicalize(platform, { markingIds: [MARKING_MISSING_ID] }, { preview: true }),
        { statusCode: 404, errorName: 'MarkingNotFound', parameters: { markingId: MARKING_MISSING_ID } },
      );
      await assert.rejects(
        Markings.canonicalize(platform, { markingIds: [MARKING_INTERNAL_ID] }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidCbacMarking', parameters: { markingId: MARKING_INTERNAL_ID } },
      );
      const canonicalized = await Markings.canonicalize(
        platform,
        { markingIds: [MARKING_LOW_ID, MARKING_HIGH_ID, MARKING_RELEASE_A_ID, MARKING_HIGH_ID] },
        { preview: true },
      );
      assert.deepEqual(canonicalized, { markingIds: [MARKING_HIGH_ID, MARKING_RELEASE_A_ID] });
      assert.deepEqual(
        await Markings.canonicalize(platform, { markingIds: [] }, { preview: true }),
        { markingIds: [] },
      );

      // Markings.flatten (@alpha -> preview=true required)
      await assert.rejects(
        Markings.flatten(platform, { markingExpressions: [] }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        Markings.flatten(platform, {
          markingExpressions: [{ and: [{ or: [MARKING_MISSING_ID] }] }],
        }, { preview: true }),
        { statusCode: 404, errorName: 'MarkingNotFound', parameters: { markingId: MARKING_MISSING_ID } },
      );
      await assert.rejects(
        Markings.flatten(platform, {
          markingExpressions: [{ and: [{ or: [MARKING_HIGH_ID, MARKING_RELEASE_A_ID] }] }],
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidMarkingClause' },
      );
      await assert.rejects(
        Markings.flatten(platform, {
          markingExpressions: [{ and: [{ or: [MARKING_HIGH_ID, MARKING_LOW_ID] }] }],
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidMarkingClause' },
      );
      const overFlatten = await authed('/api/v2/admin/markings/flatten?preview=true', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          markingExpressions: Array.from({ length: 1001 }, () => ({ and: [] })),
        }),
      });
      assert.equal(overFlatten.status, 400);
      assert.equal((await overFlatten.json()).errorName, 'FlattenMarkingExpressionsBatchLimitExceeded');

      const flattened = await Markings.flatten(platform, {
        markingExpressions: [
          { and: [{ or: [MARKING_HIGH_ID] }, { or: [MARKING_RELEASE_A_ID, MARKING_RELEASE_B_ID] }] },
          { and: [{ or: [MARKING_RELEASE_A_ID, MARKING_RELEASE_B_ID] }, { or: [MARKING_RELEASE_B_ID] }] },
          { and: [{ or: [MARKING_RELEASE_A_ID] }, { or: [MARKING_RELEASE_B_ID] }] },
          { and: [] },
        ],
      }, { preview: true });
      assert.deepEqual(flattened, {
        results: [
          { type: 'flattened', markingIds: [MARKING_HIGH_ID, MARKING_RELEASE_A_ID, MARKING_RELEASE_B_ID] },
          { type: 'flattened', markingIds: [MARKING_RELEASE_B_ID] },
          { type: 'unflattenable' },
          { type: 'flattened', markingIds: [] },
        ],
      });

      // Markings.parseClassifications
      const parsed = await Markings.parseClassifications(platform, {
        classificationStrings: [
          'H//A',
          'H//A,B',
          'HIGH // RELEASE TO TEAM B',
          'U',
          'UNCLASSIFIED',
          'INVALID//XYZ',
          '',
        ],
      });
      assert.deepEqual(parsed.parsed, {
        'H//A': [MARKING_HIGH_ID, MARKING_RELEASE_A_ID],
        'H//A,B': [MARKING_HIGH_ID, MARKING_RELEASE_A_ID, MARKING_RELEASE_B_ID],
        'HIGH // RELEASE TO TEAM B': [MARKING_HIGH_ID, MARKING_RELEASE_B_ID],
        U: [],
        UNCLASSIFIED: [],
      });
      assert.deepEqual(Object.keys(parsed.errors).sort(), ['', 'INVALID//XYZ']);

      // =========================================================================
      // 3. MarkingMember (3 ops): list, add, remove + Users.getMarkings sync
      // =========================================================================
      const initialMembers = await MarkingMembers.list(platform, createdMarking.id);
      assert.deepEqual(initialMembers.data, [{ principalType: 'USER', principalId: USER_CAROL_ID }]);

      await assert.rejects(
        MarkingMembers.list(platform, MARKING_MISSING_ID),
        { statusCode: 404, errorName: 'MarkingNotFound', parameters: { markingId: MARKING_MISSING_ID } },
      );
      await assert.rejects(
        MarkingMembers.list(platform, createdMarking.id, { pageSize: 0 }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        MarkingMembers.list(platform, createdMarking.id, { pageToken: 'bogus-token' }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );

      // MarkingMembers.add validation
      await assert.rejects(
        MarkingMembers.add(platform, createdMarking.id, { principalIds: [] }),
        { statusCode: 400, errorName: 'InvalidPrincipalIds' },
      );
      await assert.rejects(
        MarkingMembers.add(platform, createdMarking.id, { principalIds: [USER_MISSING_ID] }),
        { statusCode: 404, errorName: 'PrincipalNotFound', parameters: { principalId: USER_MISSING_ID } },
      );
      await assert.rejects(
        MarkingMembers.add(platform, createdMarking.id, { principalIds: [USER_DELETED_ID] }),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      await assert.rejects(
        MarkingMembers.add(platform, MARKING_DELETED_ID, { principalIds: [USER_BOB_ID] }),
        { statusCode: 409, errorName: 'MarkingDeleted', parameters: { markingId: MARKING_DELETED_ID } },
      );
      await assert.rejects(
        MarkingMembers.add(platform, MARKING_MISSING_ID, { principalIds: [USER_BOB_ID] }),
        { statusCode: 404, errorName: 'MarkingNotFound', parameters: { markingId: MARKING_MISSING_ID } },
      );

      // Add GROUP_PLATFORM_ID (contains Alice & Bob) -> verify direct vs transitive & Users.getMarkings!
      await MarkingMembers.add(platform, createdMarking.id, { principalIds: [GROUP_PLATFORM_ID] });
      const directMembers = await MarkingMembers.list(platform, createdMarking.id, { pageSize: 1 });
      // pageSize is ignored per @osdk/foundry.admin MarkingMember.list contract
      assert.deepEqual(directMembers.data, [
        { principalType: 'GROUP', principalId: GROUP_PLATFORM_ID },
        { principalType: 'USER', principalId: USER_CAROL_ID },
      ]);
      const transitiveMembers = await MarkingMembers.list(platform, createdMarking.id, { transitive: true });
      assert.deepEqual(transitiveMembers.data, [
        { principalType: 'GROUP', principalId: GROUP_PLATFORM_ID },
        { principalType: 'USER', principalId: USER_ALICE_ID },
        { principalType: 'USER', principalId: USER_BOB_ID },
        { principalType: 'USER', principalId: USER_CAROL_ID },
      ]);

      // Users.getMarkings reflects transitive group membership!
      const bobMarkingsWithGroup = await Users.getMarkings(platform, USER_BOB_ID);
      assert.deepEqual(bobMarkingsWithGroup.view, [createdMarking.id]);
      const aliceMarkingsWithGroup = await Users.getMarkings(platform, USER_ALICE_ID);
      assert.equal(aliceMarkingsWithGroup.view.includes(createdMarking.id), true);

      // MarkingMembers.remove
      await assert.rejects(
        MarkingMembers.remove(platform, MARKING_MISSING_ID, { principalIds: [GROUP_PLATFORM_ID] }),
        { statusCode: 404, errorName: 'MarkingNotFound', parameters: { markingId: MARKING_MISSING_ID } },
      );
      await assert.rejects(
        MarkingMembers.remove(platform, MARKING_DELETED_ID, { principalIds: [GROUP_PLATFORM_ID] }),
        { statusCode: 409, errorName: 'MarkingDeleted', parameters: { markingId: MARKING_DELETED_ID } },
      );
      await MarkingMembers.remove(platform, createdMarking.id, { principalIds: [GROUP_PLATFORM_ID] });
      const membersAfterRemove = await MarkingMembers.list(platform, createdMarking.id, { transitive: true });
      assert.deepEqual(membersAfterRemove.data, [{ principalType: 'USER', principalId: USER_CAROL_ID }]);
      const bobMarkingsAfterRemove = await Users.getMarkings(platform, USER_BOB_ID);
      assert.deepEqual(bobMarkingsAfterRemove.view, []);

      // =========================================================================
      // 4. MarkingRoleAssignment (3 ops): list, add, remove
      // =========================================================================
      const initialRoles = await MarkingRoleAssignments.list(platform, createdMarking.id);
      assert.deepEqual(initialRoles.data, [
        { principalType: 'GROUP', principalId: GROUP_SECURITY_ID, role: 'USE' },
        { principalType: 'USER', principalId: USER_ALICE_ID, role: 'ADMINISTER' },
      ]);
      await assert.rejects(
        MarkingRoleAssignments.list(platform, MARKING_MISSING_ID),
        { statusCode: 404, errorName: 'MarkingNotFound', parameters: { markingId: MARKING_MISSING_ID } },
      );
      await assert.rejects(
        MarkingRoleAssignments.list(platform, createdMarking.id, { pageSize: 0 }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        MarkingRoleAssignments.list(platform, createdMarking.id, { pageToken: 'bogus-token' }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );

      // MarkingRoleAssignments.add
      await assert.rejects(
        MarkingRoleAssignments.add(platform, createdMarking.id, { roleAssignments: [] }),
        { statusCode: 400, errorName: 'InvalidMarkingRoleAssignments' },
      );
      await assert.rejects(
        MarkingRoleAssignments.add(platform, createdMarking.id, {
          roleAssignments: [{ role: 'USE', principalId: USER_MISSING_ID }],
        }),
        { statusCode: 404, errorName: 'PrincipalNotFound', parameters: { principalId: USER_MISSING_ID } },
      );
      await assert.rejects(
        MarkingRoleAssignments.add(platform, createdMarking.id, {
          roleAssignments: [{ role: 'USE', principalId: USER_DELETED_ID }],
        }),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      await assert.rejects(
        MarkingRoleAssignments.add(platform, MARKING_MISSING_ID, {
          roleAssignments: [{ role: 'USE', principalId: USER_BOB_ID }],
        }),
        { statusCode: 404, errorName: 'MarkingNotFound', parameters: { markingId: MARKING_MISSING_ID } },
      );
      await assert.rejects(
        MarkingRoleAssignments.add(platform, MARKING_DELETED_ID, {
          roleAssignments: [{ role: 'USE', principalId: USER_BOB_ID }],
        }),
        { statusCode: 409, errorName: 'MarkingDeleted', parameters: { markingId: MARKING_DELETED_ID } },
      );
      // Organization marking rejects ADMINISTER, permits DECLASSIFY/USE
      await assert.rejects(
        MarkingRoleAssignments.add(platform, MARKING_ORG_ALPHA_ID, {
          roleAssignments: [{ role: 'ADMINISTER', principalId: USER_BOB_ID }],
        }),
        {
          statusCode: 400,
          errorName: 'OrganizationMarkingAdministerRoleNotSupported',
          parameters: { markingId: MARKING_ORG_ALPHA_ID, organizationRid: ADMIN_ORG_ALPHA },
        },
      );
      await MarkingRoleAssignments.add(platform, MARKING_ORG_ALPHA_ID, {
        roleAssignments: [{ role: 'DECLASSIFY', principalId: USER_BOB_ID }],
      });
      const orgRolesAfterAdd = await MarkingRoleAssignments.list(platform, MARKING_ORG_ALPHA_ID);
      assert.deepEqual(orgRolesAfterAdd.data, [
        { principalType: 'USER', principalId: USER_ALICE_ID, role: 'USE' },
        { principalType: 'USER', principalId: USER_BOB_ID, role: 'DECLASSIFY' },
      ]);

      // Multiple roles for same principal on createdMarking
      await MarkingRoleAssignments.add(platform, createdMarking.id, {
        roleAssignments: [
          { role: 'ADMINISTER', principalId: USER_BOB_ID },
          { role: 'DECLASSIFY', principalId: USER_BOB_ID },
        ],
      });
      const rolesAfterAdd = await MarkingRoleAssignments.list(platform, createdMarking.id, { pageSize: 1 });
      // pageSize ignored per contract
      assert.deepEqual(rolesAfterAdd.data, [
        { principalType: 'GROUP', principalId: GROUP_SECURITY_ID, role: 'USE' },
        { principalType: 'USER', principalId: USER_ALICE_ID, role: 'ADMINISTER' },
        { principalType: 'USER', principalId: USER_BOB_ID, role: 'ADMINISTER' },
        { principalType: 'USER', principalId: USER_BOB_ID, role: 'DECLASSIFY' },
      ]);

      // MarkingRoleAssignments.remove
      await assert.rejects(
        MarkingRoleAssignments.remove(platform, MARKING_ORG_ALPHA_ID, {
          roleAssignments: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
        }),
        {
          statusCode: 400,
          errorName: 'OrganizationMarkingAdministerRoleNotSupported',
          parameters: { markingId: MARKING_ORG_ALPHA_ID, organizationRid: ADMIN_ORG_ALPHA },
        },
      );
      await MarkingRoleAssignments.remove(platform, MARKING_ORG_ALPHA_ID, {
        roleAssignments: [{ role: 'DECLASSIFY', principalId: USER_BOB_ID }],
      });

      await MarkingRoleAssignments.remove(platform, createdMarking.id, {
        roleAssignments: [
          { role: 'ADMINISTER', principalId: USER_BOB_ID },
          { role: 'DECLASSIFY', principalId: USER_BOB_ID },
        ],
      });
      // Removing the sole remaining administrator is rejected
      await assert.rejects(
        MarkingRoleAssignments.remove(platform, createdMarking.id, {
          roleAssignments: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
        }),
        {
          statusCode: 400,
          errorName: 'RemoveMarkingRoleAssignmentsRemoveAllAdministratorsNotAllowed',
          parameters: { markingId: createdMarking.id, currentAdministrators: [USER_ALICE_ID] },
        },
      );
      await assert.rejects(
        MarkingRoleAssignments.remove(platform, MARKING_MISSING_ID, {
          roleAssignments: [{ role: 'USE', principalId: USER_BOB_ID }],
        }),
        { statusCode: 404, errorName: 'MarkingNotFound', parameters: { markingId: MARKING_MISSING_ID } },
      );
      await assert.rejects(
        MarkingRoleAssignments.remove(platform, MARKING_DELETED_ID, {
          roleAssignments: [{ role: 'USE', principalId: USER_BOB_ID }],
        }),
        { statusCode: 409, errorName: 'MarkingDeleted', parameters: { markingId: MARKING_DELETED_ID } },
      );

      // =========================================================================
      // 5. Method Validation (405) & Auth (401) across Admin 2/4 routes
      // =========================================================================
      for (const [method, path] of [
        ['DELETE', '/api/v2/admin/markings'],
        ['GET', '/api/v2/admin/markings/getBatch'],
        ['GET', '/api/v2/admin/markings/canonicalize?preview=true'],
        ['GET', '/api/v2/admin/markings/flatten?preview=true'],
        ['GET', '/api/v2/admin/markings/parseClassifications'],
        ['DELETE', `/api/v2/admin/markings/${MARKING_HIGH_ID}`],
        ['POST', `/api/v2/admin/markings/${MARKING_HIGH_ID}/markingMembers`],
        ['GET', `/api/v2/admin/markings/${MARKING_HIGH_ID}/markingMembers/add`],
        ['GET', `/api/v2/admin/markings/${MARKING_HIGH_ID}/markingMembers/remove`],
        ['POST', `/api/v2/admin/markings/${MARKING_HIGH_ID}/roleAssignments`],
        ['GET', `/api/v2/admin/markings/${MARKING_HIGH_ID}/roleAssignments/add`],
        ['GET', `/api/v2/admin/markings/${MARKING_HIGH_ID}/roleAssignments/remove`],
        ['DELETE', '/api/v2/admin/markingCategories'],
        ['DELETE', `/api/v2/admin/markingCategories/${CAT_LEVEL_ID}`],
      ] as const) {
        const res = await authed(path, { method });
        assert.equal(res.status, 405, `${method} ${path}`);
        assert.equal((await res.json()).errorName, 'MethodNotAllowed');
      }

      for (const [method, path] of [
        ['GET', '/api/v2/admin/markings'],
        ['POST', '/api/v2/admin/markings/getBatch'],
        ['GET', '/api/v2/admin/markingCategories'],
        ['GET', `/api/v2/admin/markings/${MARKING_HIGH_ID}/markingMembers`],
        ['GET', `/api/v2/admin/markings/${MARKING_HIGH_ID}/roleAssignments`],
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
      assert.ok(result.calls >= 85, `expected >= 85 calls, got ${result.calls}`);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((entry, i) => assert.equal(entry, reference[i], `request ${i}`));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_ADMIN_OBSERVED ' + JSON.stringify({
        version,
        suite: 'admin_markings',
        calls: result.calls,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
