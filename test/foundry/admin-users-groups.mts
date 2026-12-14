import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import { GroupMembers, GroupMemberships, Groups, Users } from '@osdk/foundry.admin';
import type { AdminDirectoryConfig } from '../../src/osdk/admin-users-groups.mts';

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

export const ADMIN_REALM = 'palantir-internal-realm';
export const ADMIN_ORG_ALPHA = 'ri.multipass..organization.00000000-0000-4000-8000-0000000000a1';
export const ADMIN_ORG_BETA = 'ri.multipass..organization.00000000-0000-4000-8000-0000000000b2';

export const USER_ALICE_ID = 'u-alice-001';
export const USER_BOB_ID = 'u-bob-002';
export const USER_CAROL_ID = 'u-carol-003';
export const USER_DELETED_ID = 'u-deleted-004';
export const USER_BADPIC_ID = 'u-badpic-005';
export const USER_MISSING_ID = 'u-missing-999';

export const GROUP_ENG_ID = 'g-eng-001';
export const GROUP_PLATFORM_ID = 'g-platform-002';
export const GROUP_SECURITY_ID = 'g-security-003';
export const GROUP_MISSING_ID = 'g-missing-999';

// Deterministic 1x1 transparent PNG bytes for User.profilePicture verification.
export const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
export const SAMPLE_PNG_BYTES = Uint8Array.from(Buffer.from(SAMPLE_PNG_BASE64, 'base64'));
export const SAMPLE_PNG_SHA256 = digest(SAMPLE_PNG_BYTES);

export function createAdminUsersGroupsFixture(): AdminDirectoryConfig {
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
          attributes: { department: ['Engineering'], role: ['Staff'] },
        },
        markings: ['marking-internal', 'marking-eng'],
        profilePicture: { dataBase64: SAMPLE_PNG_BASE64, contentType: 'image/png' },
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
        markings: ['marking-sec'],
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
      {
        profile: {
          id: USER_BADPIC_ID,
          username: 'eve.badpic',
          givenName: 'Eve',
          familyName: 'Corrupt',
          realm: ADMIN_REALM,
          organization: ADMIN_ORG_ALPHA,
          status: 'ACTIVE',
          attributes: { department: ['QA'] },
        },
        markings: [],
        profilePicture: { invalid: true, contentType: 'image/png' },
      },
    ],
    groups: [
      {
        id: GROUP_ENG_ID,
        name: 'Engineering Core',
        description: 'Top-level engineering group',
        realm: ADMIN_REALM,
        organizations: [ADMIN_ORG_ALPHA],
        attributes: {
          'multipass:organization': [ADMIN_ORG_ALPHA],
          team: ['core'],
        },
        members: [
          { principalType: 'GROUP', principalId: GROUP_PLATFORM_ID },
          { principalType: 'USER', principalId: USER_CAROL_ID, expiration: '2027-06-01T00:00:00Z' },
        ],
        expirationPolicy: {
          maximumValue: '2028-01-01T00:00:00Z',
          maximumDuration: 31536000,
        },
      },
      {
        id: GROUP_PLATFORM_ID,
        name: 'Platform Runtime',
        description: 'Runtime sub-group nested under Engineering Core',
        realm: ADMIN_REALM,
        organizations: [ADMIN_ORG_ALPHA],
        attributes: {
          'multipass:realm': [ADMIN_REALM],
          tier: ['infra'],
        },
        members: [
          { principalType: 'USER', principalId: USER_ALICE_ID, expiration: '2027-03-15T00:00:00Z' },
          { principalType: 'USER', principalId: USER_BOB_ID },
        ],
      },
      {
        id: GROUP_SECURITY_ID,
        name: 'Security Review',
        description: 'Security reviewers',
        realm: ADMIN_REALM,
        organizations: [ADMIN_ORG_BETA],
        attributes: {
          team: ['security'],
        },
        members: [
          { principalType: 'USER', principalId: USER_CAROL_ID },
        ],
      },
    ],
  };
}

function createAdminObserver(base: string, transport: typeof fetch) {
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

export interface AdminUsersGroupsTarget {
  base: string;
  token: string;
  transport: typeof fetch;
  close?: () => void | Promise<void>;
}

/**
 * Verifies all 21 operations of Admin v2 Slice 1/4 (17 newly added + 4 existing
 * User read operations unified across Node and workerd) across all 3 official
 * @osdk/client versions (2.95.0 / 2.96.0 / 2.105.0):
 *   Users (9):            getCurrent, list, get, getMarkings, getBatch, search,
 *                         profilePicture, revokeAllTokens, deleteUser
 *   Groups (8):           create, list, get, getBatch, replace, deleteGroup,
 *                         listCurrent, search
 *   GroupMembers (3):     list, add, remove
 *   GroupMemberships (1): list
 */
export async function assertAdminUsersGroupsClients(
  t: TestContext,
  createTarget: (version: string) => Promise<AdminUsersGroupsTarget>,
) {
  const reference: string[] = [];
  for (const [version, specifier] of implementations) {
    await t.test('Admin v2 Users/Groups/GroupMembers/GroupMemberships (21 ops) with OSDK ' + version, async sub => {
      const target = await createTarget(version);
      sub.after(() => target.close?.());
      const { base, token, transport } = target;
      const { createPlatformClient } = await import(specifier);
      const { observe, summary } = createAdminObserver(base, transport);
      const platform = createPlatformClient(base, async () => token, undefined, observe);

      const raw = (path: string, init: RequestInit = {}) => observe(new URL(path, base), init);
      const authed = (path: string, init: RequestInit = {}) => raw(path, {
        ...init,
        headers: { authorization: 'Bearer ' + token, ...init.headers },
      });

      // =========================================================================
      // 1. Users (9 ops): getCurrent, list, get, getMarkings, getBatch, search,
      //    profilePicture, revokeAllTokens, deleteUser
      // =========================================================================
      const current = await Users.getCurrent(platform);
      assert.equal(current.id, USER_ALICE_ID);
      assert.equal(current.username, 'alice.chen');
      assert.equal(current.status, 'ACTIVE');

      // Users.list (active pagination + deleted filter + validation)
      const usersPage1 = await Users.list(platform, { pageSize: 2 });
      assert.deepEqual(usersPage1.data.map(u => u.id), [USER_ALICE_ID, USER_BADPIC_ID]);
      assert.ok(usersPage1.nextPageToken);
      const usersPage2 = await Users.list(platform, { pageSize: 2, pageToken: usersPage1.nextPageToken });
      assert.deepEqual(usersPage2.data.map(u => u.id), [USER_BOB_ID, USER_CAROL_ID]);
      assert.equal(usersPage2.nextPageToken, undefined);

      const deletedUsers = await Users.list(platform, { include: 'DELETED' });
      assert.deepEqual(deletedUsers.data.map(u => u.id), [USER_DELETED_ID]);

      await assert.rejects(
        Users.list(platform, { pageSize: 0 }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        Users.list(platform, { pageSize: 2, pageToken: usersPage1.nextPageToken, include: 'DELETED' }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );
      const invalidInclude = await authed('/api/v2/admin/users?include=UNKNOWN');
      assert.equal(invalidInclude.status, 400);
      assert.equal((await invalidInclude.json()).errorName, 'InvalidUserStatus');

      // Users.get (active, deleted, status mismatch, not found)
      const bob = await Users.get(platform, USER_BOB_ID);
      assert.equal(bob.username, 'bob.sato');
      const dave = await Users.get(platform, USER_DELETED_ID, { status: 'DELETED' });
      assert.equal(dave.status, 'DELETED');
      await assert.rejects(
        Users.get(platform, USER_DELETED_ID),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      await assert.rejects(
        Users.get(platform, USER_ALICE_ID, { status: 'DELETED' }),
        { statusCode: 400, errorName: 'UserIsActive', parameters: { principalId: USER_ALICE_ID } },
      );
      await assert.rejects(
        Users.get(platform, USER_MISSING_ID),
        { statusCode: 404, errorName: 'UserNotFound', parameters: { userId: USER_MISSING_ID } },
      );

      // Users.getMarkings
      assert.deepEqual(await Users.getMarkings(platform, USER_ALICE_ID), { view: ['marking-internal', 'marking-eng'] });
      assert.deepEqual(await Users.getMarkings(platform, USER_BOB_ID), { view: [] });
      await assert.rejects(
        Users.getMarkings(platform, USER_DELETED_ID),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      await assert.rejects(
        Users.getMarkings(platform, USER_MISSING_ID),
        { statusCode: 404, errorName: 'UserNotFound', parameters: { userId: USER_MISSING_ID } },
      );

      // Users.getBatch
      const userBatch = await Users.getBatch(platform, [
        { userId: USER_ALICE_ID },
        { userId: USER_DELETED_ID, status: 'DELETED' },
        { userId: USER_DELETED_ID }, // status mismatch -> omitted
        { userId: USER_MISSING_ID }, // missing -> omitted
      ]);
      assert.deepEqual(Object.keys(userBatch.data).sort(), [USER_ALICE_ID, USER_DELETED_ID]);
      assert.equal(userBatch.data[USER_ALICE_ID].username, 'alice.chen');
      assert.equal(userBatch.data[USER_DELETED_ID].status, 'DELETED');

      const oversizedUserBatch = await authed('/api/v2/admin/users/getBatch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Array.from({ length: 501 }, (_, i) => ({ userId: `u-${i}` }))),
      });
      assert.equal(oversizedUserBatch.status, 400);
      assert.equal((await oversizedUserBatch.json()).errorName, 'BatchSizeExceeded');

      // Users.search (prefix match on givenName/familyName/username, excludes deleted, paged)
      const searchAl = await Users.search(platform, {
        where: { type: 'queryString', value: 'al' },
        pageSize: 1,
      });
      // Matches Alice (givenName/username) and Carol Alvarez (familyName)
      assert.deepEqual(searchAl.data.map(u => u.id), [USER_ALICE_ID]);
      assert.ok(searchAl.nextPageToken);
      const searchAlPage2 = await Users.search(platform, {
        where: { type: 'queryString', value: 'al' },
        pageSize: 1,
        pageToken: searchAl.nextPageToken,
      });
      assert.deepEqual(searchAlPage2.data.map(u => u.id), [USER_CAROL_ID]);
      assert.equal(searchAlPage2.nextPageToken, undefined);

      // Deleted users must not appear in Users.search
      const searchDeleted = await Users.search(platform, {
        where: { type: 'queryString', value: 'dave' },
      });
      assert.deepEqual(searchDeleted.data, []);

      const badUserSearch = await authed('/api/v2/admin/users/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ where: { type: 'unknown', value: 'a' } }),
      });
      assert.equal(badUserSearch.status, 400);
      assert.equal((await badUserSearch.json()).errorName, 'InvalidSearchFilter');

      // Users.profilePicture (binary, not found, invalid image, deleted user, missing user)
      const picResponse = await Users.profilePicture(platform, USER_ALICE_ID);
      assert.equal(picResponse.status, 200);
      const picBytes = new Uint8Array(await picResponse.arrayBuffer());
      assert.equal(digest(picBytes), SAMPLE_PNG_SHA256);

      await assert.rejects(
        Users.profilePicture(platform, USER_BOB_ID),
        { statusCode: 404, errorName: 'ProfilePictureNotFound', parameters: { userId: USER_BOB_ID } },
      );
      await assert.rejects(
        Users.profilePicture(platform, USER_BADPIC_ID),
        { statusCode: 400, errorName: 'InvalidProfilePicture', parameters: { userId: USER_BADPIC_ID } },
      );
      await assert.rejects(
        Users.profilePicture(platform, USER_DELETED_ID),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      await assert.rejects(
        Users.profilePicture(platform, USER_MISSING_ID),
        { statusCode: 404, errorName: 'UserNotFound', parameters: { userId: USER_MISSING_ID } },
      );

      // Users.revokeAllTokens (204 on active, 400 on deleted, 404 on missing)
      assert.equal(await Users.revokeAllTokens(platform, USER_BOB_ID), undefined);
      await assert.rejects(
        Users.revokeAllTokens(platform, USER_DELETED_ID),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      await assert.rejects(
        Users.revokeAllTokens(platform, USER_MISSING_ID),
        { statusCode: 404, errorName: 'UserNotFound', parameters: { userId: USER_MISSING_ID } },
      );

      // =========================================================================
      // 2. Groups (8 ops): list, get, getBatch, listCurrent, search, create,
      //    replace, deleteGroup
      // =========================================================================
      const groupsPage1 = await Groups.list(platform, { pageSize: 2 });
      assert.deepEqual(groupsPage1.data.map(g => g.id), [GROUP_ENG_ID, GROUP_PLATFORM_ID]);
      assert.ok(groupsPage1.nextPageToken);
      const groupsPage2 = await Groups.list(platform, { pageSize: 2, pageToken: groupsPage1.nextPageToken });
      assert.deepEqual(groupsPage2.data.map(g => g.id), [GROUP_SECURITY_ID]);
      assert.equal(groupsPage2.nextPageToken, undefined);

      const engGroup = await Groups.get(platform, GROUP_ENG_ID);
      assert.equal(engGroup.name, 'Engineering Core');
      assert.deepEqual(engGroup.organizations, [ADMIN_ORG_ALPHA]);
      await assert.rejects(
        Groups.get(platform, GROUP_MISSING_ID),
        { statusCode: 404, errorName: 'GroupNotFound', parameters: { groupId: GROUP_MISSING_ID } },
      );

      const groupBatch = await Groups.getBatch(platform, [
        { groupId: GROUP_ENG_ID },
        { groupId: GROUP_SECURITY_ID },
        { groupId: GROUP_MISSING_ID },
      ]);
      assert.deepEqual(Object.keys(groupBatch.data).sort(), [GROUP_ENG_ID, GROUP_SECURITY_ID]);

      // Groups.listCurrent (@beta preview=true required; Alice is in Platform -> nested in Engineering Core)
      const currentGroups = await Groups.listCurrent(platform, { preview: true });
      assert.deepEqual(currentGroups.data.map(g => g.id), [GROUP_ENG_ID, GROUP_PLATFORM_ID]);
      await assert.rejects(
        Groups.listCurrent(platform),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // Groups.search
      const searchPlat = await Groups.search(platform, {
        where: { type: 'queryString', value: 'plat' },
      });
      assert.deepEqual(searchPlat.data.map(g => g.id), [GROUP_PLATFORM_ID]);

      // Groups.create (happy path + duplicate name + missing orgs + multipass attribute rejection)
      const created = await Groups.create(platform, {
        name: 'Data Science',
        organizations: [ADMIN_ORG_ALPHA],
        description: 'Data science team',
        attributes: { domain: ['analytics'] },
      });
      assert.equal(created.name, 'Data Science');
      assert.equal(created.realm, ADMIN_REALM);
      assert.deepEqual(created.organizations, [ADMIN_ORG_ALPHA]);
      assert.deepEqual(created.attributes, { domain: ['analytics'] });

      // Stale pageToken from before mutation must now be rejected.
      await assert.rejects(
        Groups.list(platform, { pageSize: 2, pageToken: groupsPage1.nextPageToken }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );

      await assert.rejects(
        Groups.create(platform, {
          name: 'data science', // case-insensitive collision
          organizations: [ADMIN_ORG_ALPHA],
          attributes: {},
        }),
        { statusCode: 400, errorName: 'GroupNameAlreadyExists', parameters: { groupName: 'data science' } },
      );
      await assert.rejects(
        Groups.create(platform, {
          name: 'No Org Group',
          organizations: [],
          attributes: {},
        }),
        { statusCode: 400, errorName: 'InvalidGroupOrganizations' },
      );
      await assert.rejects(
        Groups.create(platform, {
          name: 'Multipass Reserved',
          organizations: [ADMIN_ORG_ALPHA],
          attributes: { 'multipass:realm': [ADMIN_REALM] },
        }),
        { statusCode: 400, errorName: 'AttributesNotEditable', parameters: { attributeNames: ['multipass:realm'] } },
      );

      // Groups.replace (preserve multipass:* vs reject modifying/dropping multipass:*, collision, not found)
      const replacedEng = await Groups.replace(platform, GROUP_ENG_ID, {
        name: 'Engineering Core Updated',
        organizations: [ADMIN_ORG_ALPHA, ADMIN_ORG_BETA],
        description: 'Updated description',
        attributes: {
          'multipass:organization': [ADMIN_ORG_ALPHA],
          team: ['core', 'v2'],
        },
      });
      assert.equal(replacedEng.name, 'Engineering Core Updated');
      assert.deepEqual(replacedEng.organizations, [ADMIN_ORG_ALPHA, ADMIN_ORG_BETA]);
      assert.deepEqual(replacedEng.attributes, {
        'multipass:organization': [ADMIN_ORG_ALPHA],
        team: ['core', 'v2'],
      });

      await assert.rejects(
        Groups.replace(platform, GROUP_ENG_ID, {
          name: 'Engineering Core Updated',
          organizations: [ADMIN_ORG_ALPHA],
          attributes: { team: ['missing-multipass'] },
        }),
        { statusCode: 400, errorName: 'AttributesNotEditable', parameters: { attributeNames: ['multipass:organization'] } },
      );
      await assert.rejects(
        Groups.replace(platform, GROUP_ENG_ID, {
          name: 'Platform Runtime',
          organizations: [ADMIN_ORG_ALPHA],
          attributes: { 'multipass:organization': [ADMIN_ORG_ALPHA] },
        }),
        { statusCode: 400, errorName: 'GroupNameAlreadyExists', parameters: { groupName: 'Platform Runtime' } },
      );
      await assert.rejects(
        Groups.replace(platform, GROUP_MISSING_ID, {
          name: 'Ghost Group',
          organizations: [ADMIN_ORG_ALPHA],
          attributes: {},
        }),
        { statusCode: 404, errorName: 'GroupNotFound', parameters: { groupId: GROUP_MISSING_ID } },
      );

      // =========================================================================
      // 3. GroupMembers (3 ops): list, add, remove
      // =========================================================================
      const directNoExp = await GroupMembers.list(platform, GROUP_ENG_ID);
      assert.deepEqual(directNoExp.data, [
        { principalType: 'GROUP', principalId: GROUP_PLATFORM_ID },
        { principalType: 'USER', principalId: USER_CAROL_ID },
      ]);

      const directWithExp = await GroupMembers.list(platform, GROUP_ENG_ID, { includeExpirations: true });
      assert.deepEqual(directWithExp.data, [
        { principalType: 'GROUP', principalId: GROUP_PLATFORM_ID },
        { principalType: 'USER', principalId: USER_CAROL_ID, expiration: '2027-06-01T00:00:00Z' },
      ]);

      const transitiveMembers = await GroupMembers.list(platform, GROUP_ENG_ID, { transitive: true, pageSize: 2 });
      assert.deepEqual(transitiveMembers.data, [
        { principalType: 'GROUP', principalId: GROUP_PLATFORM_ID },
        { principalType: 'USER', principalId: USER_ALICE_ID },
      ]);
      assert.ok(transitiveMembers.nextPageToken);
      const transitiveMembersPage2 = await GroupMembers.list(platform, GROUP_ENG_ID, {
        transitive: true,
        pageSize: 2,
        pageToken: transitiveMembers.nextPageToken,
      });
      assert.deepEqual(transitiveMembersPage2.data, [
        { principalType: 'USER', principalId: USER_BOB_ID },
        { principalType: 'USER', principalId: USER_CAROL_ID },
      ]);
      assert.equal(transitiveMembersPage2.nextPageToken, undefined);

      // Invalid combination: transitive=true + includeExpirations=true
      await assert.rejects(
        GroupMembers.list(platform, GROUP_ENG_ID, { transitive: true, includeExpirations: true }),
        { statusCode: 400, errorName: 'ExpirationForTransitiveGroupMembersNotSupported' },
      );
      await assert.rejects(
        GroupMembers.list(platform, GROUP_MISSING_ID),
        { statusCode: 404, errorName: 'GroupNotFound', parameters: { groupId: GROUP_MISSING_ID } },
      );

      // GroupMembers.add (add USER + GROUP, expiration policy check, 409 cycle conflict, 404 principal, 400 deleted user)
      assert.equal(
        await GroupMembers.add(platform, created.id, {
          principalIds: [USER_ALICE_ID, GROUP_SECURITY_ID],
          expiration: '2027-12-31T00:00:00Z',
        }),
        undefined,
      );
      const createdMembers = await GroupMembers.list(platform, created.id, { includeExpirations: true });
      assert.deepEqual(createdMembers.data, [
        { principalType: 'GROUP', principalId: GROUP_SECURITY_ID, expiration: '2027-12-31T00:00:00Z' },
        { principalType: 'USER', principalId: USER_ALICE_ID, expiration: '2027-12-31T00:00:00Z' },
      ]);

      // Exceeding expirationPolicy.maximumValue (2028-01-01T00:00:00Z) on GROUP_ENG_ID -> 400
      await assert.rejects(
        GroupMembers.add(platform, GROUP_ENG_ID, {
          principalIds: [USER_ALICE_ID],
          expiration: '2029-01-01T00:00:00Z',
        }),
        { statusCode: 400, errorName: 'InvalidGroupMembershipExpiration' },
      );

      // 409 CONFLICT: cyclic group membership (GROUP_PLATFORM_ID is a member of GROUP_ENG_ID; adding GROUP_ENG_ID into GROUP_PLATFORM_ID forms a cycle)
      await assert.rejects(
        GroupMembers.add(platform, GROUP_PLATFORM_ID, { principalIds: [GROUP_ENG_ID] }),
        { statusCode: 409, errorName: 'GroupMembershipCycleConflict', parameters: { groupId: GROUP_PLATFORM_ID, principalId: GROUP_ENG_ID } },
      );
      await assert.rejects(
        GroupMembers.add(platform, GROUP_ENG_ID, { principalIds: [GROUP_ENG_ID] }),
        { statusCode: 409, errorName: 'GroupMembershipCycleConflict', parameters: { groupId: GROUP_ENG_ID, principalId: GROUP_ENG_ID } },
      );

      await assert.rejects(
        GroupMembers.add(platform, GROUP_ENG_ID, { principalIds: [USER_MISSING_ID] }),
        { statusCode: 404, errorName: 'PrincipalNotFound', parameters: { principalId: USER_MISSING_ID } },
      );
      await assert.rejects(
        GroupMembers.add(platform, GROUP_ENG_ID, { principalIds: [USER_DELETED_ID] }),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );

      // =========================================================================
      // 4. GroupMemberships (1 op): list (direct vs transitive + pagination)
      // =========================================================================
      const aliceDirect = await GroupMemberships.list(platform, USER_ALICE_ID);
      assert.deepEqual(aliceDirect.data.map(m => m.groupId), [created.id, GROUP_PLATFORM_ID]);

      const aliceTransitive1 = await GroupMemberships.list(platform, USER_ALICE_ID, { transitive: true, pageSize: 2 });
      assert.deepEqual(aliceTransitive1.data.map(m => m.groupId), [created.id, GROUP_ENG_ID]);
      assert.ok(aliceTransitive1.nextPageToken);
      const aliceTransitive2 = await GroupMemberships.list(platform, USER_ALICE_ID, {
        transitive: true,
        pageSize: 2,
        pageToken: aliceTransitive1.nextPageToken,
      });
      assert.deepEqual(aliceTransitive2.data.map(m => m.groupId), [GROUP_PLATFORM_ID]);
      assert.equal(aliceTransitive2.nextPageToken, undefined);

      // Carol is direct in Engineering Core & Security Review, and transitive in Data Science (via Security Review)
      const carolTransitive = await GroupMemberships.list(platform, USER_CAROL_ID, { transitive: true });
      assert.deepEqual(carolTransitive.data.map(m => m.groupId), [created.id, GROUP_ENG_ID, GROUP_SECURITY_ID]);

      await assert.rejects(
        GroupMemberships.list(platform, USER_DELETED_ID),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_DELETED_ID } },
      );
      await assert.rejects(
        GroupMemberships.list(platform, USER_MISSING_ID),
        { statusCode: 404, errorName: 'UserNotFound', parameters: { userId: USER_MISSING_ID } },
      );

      // GroupMembers.remove + verify membership update
      assert.equal(
        await GroupMembers.remove(platform, created.id, { principalIds: [GROUP_SECURITY_ID] }),
        undefined,
      );
      const carolAfterRemove = await GroupMemberships.list(platform, USER_CAROL_ID, { transitive: true });
      assert.deepEqual(carolAfterRemove.data.map(m => m.groupId), [GROUP_ENG_ID, GROUP_SECURITY_ID]);

      // Groups.deleteGroup + verify cascade
      assert.equal(await Groups.deleteGroup(platform, created.id), undefined);
      await assert.rejects(
        Groups.get(platform, created.id),
        { statusCode: 404, errorName: 'GroupNotFound', parameters: { groupId: created.id } },
      );
      await assert.rejects(
        Groups.deleteGroup(platform, created.id),
        { statusCode: 404, errorName: 'GroupNotFound', parameters: { groupId: created.id } },
      );

      // Users.deleteUser + verify status transition & removal from group memberships
      assert.equal(await Users.deleteUser(platform, USER_BOB_ID), undefined);
      const bobDeleted = await Users.get(platform, USER_BOB_ID, { status: 'DELETED' });
      assert.equal(bobDeleted.status, 'DELETED');
      await assert.rejects(
        Users.deleteUser(platform, USER_BOB_ID),
        { statusCode: 400, errorName: 'UserDeleted', parameters: { principalId: USER_BOB_ID } },
      );
      await assert.rejects(
        Users.deleteUser(platform, USER_MISSING_ID),
        { statusCode: 404, errorName: 'UserNotFound', parameters: { userId: USER_MISSING_ID } },
      );
      const platformAfterBobDelete = await GroupMembers.list(platform, GROUP_PLATFORM_ID);
      assert.deepEqual(platformAfterBobDelete.data, [{ principalType: 'USER', principalId: USER_ALICE_ID }]);

      // =========================================================================
      // 5. Method Validation (405) & Auth (401) across Admin 1/4 routes
      // =========================================================================
      for (const [method, path] of [
        ['POST', '/api/v2/admin/users'],
        ['POST', '/api/v2/admin/users/getCurrent'],
        ['GET', '/api/v2/admin/users/getBatch'],
        ['GET', '/api/v2/admin/users/search'],
        ['PUT', `/api/v2/admin/users/${USER_ALICE_ID}`],
        ['POST', `/api/v2/admin/users/${USER_ALICE_ID}/getMarkings`],
        ['POST', `/api/v2/admin/users/${USER_ALICE_ID}/profilePicture`],
        ['GET', `/api/v2/admin/users/${USER_ALICE_ID}/revokeAllTokens`],
        ['POST', `/api/v2/admin/users/${USER_ALICE_ID}/groupMemberships`],
        ['DELETE', '/api/v2/admin/groups'],
        ['GET', '/api/v2/admin/groups/getBatch'],
        ['POST', '/api/v2/admin/groups/listCurrent?preview=true'],
        ['GET', '/api/v2/admin/groups/search'],
        ['POST', `/api/v2/admin/groups/${GROUP_ENG_ID}`],
        ['POST', `/api/v2/admin/groups/${GROUP_ENG_ID}/groupMembers`],
        ['GET', `/api/v2/admin/groups/${GROUP_ENG_ID}/groupMembers/add`],
        ['GET', `/api/v2/admin/groups/${GROUP_ENG_ID}/groupMembers/remove`],
      ] as const) {
        const res = await authed(path, { method });
        assert.equal(res.status, 405, `${method} ${path}`);
        assert.equal((await res.json()).errorName, 'MethodNotAllowed');
      }

      for (const [method, path] of [
        ['GET', '/api/v2/admin/users/getCurrent'],
        ['POST', '/api/v2/admin/users/getBatch'],
        ['GET', '/api/v2/admin/groups'],
        ['GET', '/api/v2/admin/groups/listCurrent?preview=true'],
        ['POST', `/api/v2/admin/groups/${GROUP_ENG_ID}/groupMembers/add`],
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
        suite: 'admin_users_groups',
        calls: result.calls,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
