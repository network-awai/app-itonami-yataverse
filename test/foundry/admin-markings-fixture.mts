import assert from 'node:assert/strict';
import { createPlatformClient } from '@osdk/client';
import { CbacBanners, CbacMarkingRestrictionsObjects, MarkingCategories, Markings } from '@osdk/foundry.admin';
import { adminDirectoryFixture } from './admin-users-fixture.mts';

const origin = 'https://yataverse.com';
const createdTime = '2026-01-01T00:00:00.000Z';
const mark = (id: string, categoryId: string, deleted = false) => ({ id, categoryId, name: id, deleted, createdTime });
const category = (
  id: string, markings: string[], markingType: 'CBAC' | 'MANDATORY',
  categoryType: 'CONJUNCTIVE' | 'DISJUNCTIVE', deleted = false,
) => ({ id, name: id, markings, categoryType, markingType, description: '', createdTime, deleted });

const level = category('level', ['high', 'low', 'trigger'], 'CBAC', 'CONJUNCTIVE');
const audience = category('audience', ['release-a', 'release-b'], 'CBAC', 'DISJUNCTIVE');
const mandatory = category('mandatory', ['mandatory-mark'], 'MANDATORY', 'CONJUNCTIVE');
const retired = category('retired', ['deleted'], 'MANDATORY', 'CONJUNCTIVE', true);
const hidden = category('hidden', ['hidden-cbac'], 'CBAC', 'CONJUNCTIVE');

const high = mark('high', level.id);
const low = mark('low', level.id);
const trigger = mark('trigger', level.id);
const releaseA = mark('release-a', audience.id);
const releaseB = mark('release-b', audience.id);
const mandatoryMark = mark('mandatory-mark', mandatory.id);
const removed = mark('deleted', retired.id, true);
const hiddenMark = mark('hidden-cbac', hidden.id);
const primaryStyle = { whenAll: [high.id], textColor: '#ffffff', backgroundColors: ['#123456'] };
const fallbackStyle = { whenAll: [], textColor: '#000000', backgroundColors: ['#eeeeee'] };

export function adminMarkingFixture() {
  const directory = adminDirectoryFixture();
  const { users, readers: [firstReader, alternateReader] } = directory;
  users[0].markings = [high.id, releaseA.id];
  users[2].markings = [releaseB.id];
  return {
    users,
    readers: [
      { ...firstReader, markingCategories: [level.id, audience.id, mandatory.id, retired.id], cbac: true },
      { ...alternateReader, markingCategories: [level.id], cbac: true },
    ],
    markingDirectory: {
      categories: [retired, level, mandatory, hidden, audience],
      markings: [removed, high, low, trigger, releaseA, releaseB, mandatoryMark, hiddenMark],
      cbac: {
        implications: { [high.id]: [low.id] },
        restrictions: [
          { whenAll: [high.id], disallow: [low.id], requireAny: [[releaseA.id, releaseB.id]] },
          { whenAll: [trigger.id], disallow: [hiddenMark.id], requireAny: [] },
        ],
        banners: {
          PORTION_MARKING: {
            groups: [
              { categoryId: level.id, labels: { [high.id]: 'H', [low.id]: 'L', [trigger.id]: 'T' }, join: ',' },
              { categoryId: audience.id, labels: { [releaseA.id]: 'A', [releaseB.id]: 'B' }, join: ',' },
            ],
            styles: [primaryStyle, fallbackStyle], join: '//', emptyLabel: 'U',
          },
          BANNER_LINE: {
            groups: [
              { categoryId: level.id, labels: { [high.id]: 'HIGH', [low.id]: 'LOW', [trigger.id]: 'TRIGGER' }, join: ' AND ' },
              { categoryId: audience.id, labels: { [releaseA.id]: 'TEAM A', [releaseB.id]: 'TEAM B' }, join: ', ', prefix: 'RELEASE TO ' },
            ],
            styles: [primaryStyle, fallbackStyle], join: ' // ', emptyLabel: 'UNCLASSIFIED',
          },
        },
      },
    },
  };
}

export async function assertAdminMarkings(fetcher: typeof fetch, bearer: string, alternate: string, ontologyOnly: string) {
  const client = (access: string) => createPlatformClient(origin, async () => access, undefined, fetcher);
  const sdk = client(bearer);
  const other = client(alternate);
  const firstPage = await MarkingCategories.list(sdk, { pageSize: 2 });
  assert.deepEqual(firstPage.data, [audience, level]);
  assert.ok(firstPage.nextPageToken);
  assert.deepEqual(await MarkingCategories.list(sdk, { pageSize: 2, pageToken: firstPage.nextPageToken }), { data: [mandatory, retired] });
  await assert.rejects(MarkingCategories.list(other, { pageSize: 2, pageToken: firstPage.nextPageToken }), { errorName: 'InvalidPageToken' });
  await assert.rejects(MarkingCategories.list(sdk, { pageSize: 2, pageToken: firstPage.nextPageToken, includeDeleted: false }), { errorName: 'InvalidPageToken' });
  assert.deepEqual(await MarkingCategories.list(sdk, { includeDeleted: false, markingType: 'MANDATORY' }), { data: [mandatory] });
  assert.deepEqual(await Markings.list(sdk, { markingType: 'MANDATORY' }), { data: [removed, mandatoryMark] });
  assert.deepEqual(await Markings.list(sdk, { markingType: 'MANDATORY', includeDeleted: false }), { data: [mandatoryMark] });
  assert.deepEqual(await Markings.list(other, { markingType: 'CBAC' }), { data: [high, low, trigger] });
  await assert.rejects(Markings.list(sdk, { pageSize: 101 }), { errorName: 'InvalidPageSize' });
  await assert.rejects(MarkingCategories.list(sdk, { markingType: 'unknown' as 'CBAC' }), { errorName: 'UnknownMarkingType' });
  await assert.rejects(Markings.list(client(ontologyOnly)), { errorName: 'PermissionDenied' });

  const chosen = [releaseB.id, high.id, high.id, 'unknown'];
  assert.deepEqual(await CbacBanners.get(sdk, { markingIds: chosen }), {
    classificationString: 'H//B', markings: [high.id, releaseB.id],
    textColor: primaryStyle.textColor, backgroundColors: primaryStyle.backgroundColors,
  });
  assert.deepEqual(await CbacBanners.get(sdk, { markingIds: chosen, displayType: 'BANNER_LINE' }), {
    classificationString: 'HIGH // RELEASE TO TEAM B', markings: [high.id, releaseB.id],
    textColor: primaryStyle.textColor, backgroundColors: primaryStyle.backgroundColors,
  });
  assert.deepEqual(await CbacBanners.get(sdk, { markingIds: [] }), {
    classificationString: 'U', markings: [], textColor: fallbackStyle.textColor, backgroundColors: fallbackStyle.backgroundColors,
  });
  await assert.rejects(CbacBanners.get(sdk, { markingIds: [hiddenMark.id] }), { errorName: 'GetCbacBannerPermissionDenied' });
  await assert.rejects(CbacBanners.get(sdk, { markingIds: [], displayType: 'INVALID' as 'BANNER_LINE' }), { errorName: 'UnknownClassificationBannerDisplayType' });

  const restrictions = (markingIds: string[]) => CbacMarkingRestrictionsObjects.get(sdk, { markingIds, preview: true });
  assert.deepEqual(await restrictions([high.id, releaseA.id, releaseB.id, high.id]), {
    disallowedMarkings: [low.id], impliedMarkings: [low.id], requiredMarkings: [[releaseA.id, releaseB.id]], userSatisfiesMarkings: true, isValid: true,
  });
  const incomplete = await restrictions([high.id]);
  assert.equal(incomplete.userSatisfiesMarkings, true);
  assert.equal(incomplete.isValid, false);
  const excluded = await restrictions([high.id, low.id, releaseB.id]);
  assert.equal(excluded.userSatisfiesMarkings, false);
  assert.equal(excluded.isValid, false);
  assert.deepEqual(excluded.impliedMarkings, [low.id]);
  const implied = await restrictions([low.id, releaseA.id]);
  assert.equal(implied.userSatisfiesMarkings, true);
  assert.equal(implied.isValid, true);
  await assert.rejects(restrictions([trigger.id]), { errorName: 'GetCbacMarkingRestrictionInfoPermissionDenied' });
  await assert.rejects(restrictions(['unknown']), { errorName: 'CbacMarkingRestrictionsNotFound' });
  await assert.rejects(CbacMarkingRestrictionsObjects.get(sdk, { markingIds: [high.id] }), { errorName: 'PreviewModeRequired' });
}
