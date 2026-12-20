import assert from 'node:assert/strict';

export const app = 'ri.third-party-applications.main.application.a1';
export const missing = 'ri.third-party-applications.main.application.a2';
export const widget = 'ri.widget.main.widget-set.w1';
export const website = '/api/v2/thirdPartyApplications/' + app + '/website';
export const releases = '/api/v2/widgets/widgetSets/' + widget + '/releases';
export const locator = { repositoryRid: 'ri.stemma.main.repository.r1', repositoryVersion: '37' };
const site = { subdomains: ['app.example.com'], deployedVersion: '1.2.3' };
const first = { widgetSetRid: widget, version: '1.2.3', locator, description: 'entry' };
const second = { widgetSetRid: widget, version: '1.2.4+beta', locator };
const preview = { widgetSetRid: widget, version: '2.0.0-rc.0', locator };
export const catalog = {
  websites: [{ ...site, applicationRid: app, versions: ['1.2.3', '1.1.0'], ignored: 'private' }],
  widgetSets: [{ widgetSetRid: widget, releases: [
    { ...first, locator: { ...locator, privateField: 'hidden' }, internal: true },
    second, { ...preview, branch: 'feature/sample' },
  ] }],
};

type Read = (path: string, method?: string) => Promise<Response>;
export async function checkReleases(read: Read) {
  const get = async (path: string, status = 200) => {
    const response = await read(path);
    assert.equal(response.status, status, path);
    return response.json();
  };
  assert.deepEqual(await get(website + '?preview=true'), site);
  assert.deepEqual(await get(website), site);
  const absent = await get(website.replace(app, missing), 404);
  assert.equal(absent.errorName, 'WebsiteNotFound');
  assert.equal(absent.errorCode, 'NOT_FOUND');
  assert.deepEqual(absent.parameters, { thirdPartyApplicationRid: missing });
  const versions = website + '/versions';
  assert.deepEqual(await get(versions), { data: [{ version: '1.2.3' }, { version: '1.1.0' }] });
  assert.deepEqual(await get(releases + '?preview=true'), { data: [first, second] });
  const branch = '?preview=true&branch=feature%2Fsample';
  assert.deepEqual(await get(releases + branch), { data: [preview] });
  assert.deepEqual(await get(releases + '?branch=missing'), { data: [] });
  assert.deepEqual(await get(releases + '/1.2.4%2Bbeta?preview=true'), second);
  assert.deepEqual(await get(releases + '/2.0.0-rc.0'), preview);
  assert.equal((await get(releases + '/9.9.9', 404)).errorName, 'ReleaseNotFound');
  for (const [path, expected] of [[versions, [{ version: '1.2.3' }, { version: '1.1.0' }]],
    [releases, [first, second]]] as const) {
    const page = await get(path + '?pageSize=1');
    assert.deepEqual(page.data, [expected[0]]);
    assert.ok(page.nextPageToken);
    const query = 'pageToken=' + encodeURIComponent(page.nextPageToken);
    assert.deepEqual(await get(path + '?' + query), { data: [expected[1]] });
    for (const bad of [path + '?' + query + 'x', (path === versions ? releases : versions) + '?' + query,
      releases + branch + '&' + query]) {
      assert.equal((await get(bad, 400)).errorName, 'InvalidPageToken');
    }
  }
  for (const path of [website + '?branch=main', website + '?preview=false', versions + '?pageSize=0',
    versions + '?pageSize=2&pageSize=1', releases + '?branch=a&branch=b', releases + '?branch=',
    releases + '/1.2.3?branch=main', releases + '?scenarioRid=fixture']) await get(path, 400);
  assert.equal((await read(website, 'POST')).status, 405);
}
