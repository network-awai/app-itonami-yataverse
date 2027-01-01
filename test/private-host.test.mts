// The one check for private hosts, src/private-host.mts: every place that asks it is asked here about the same hosts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fetchChecked } from '../src/fetch-checked.mts';
import { isPrivateOrLoopbackHost } from '../src/private-host.mts';
import { assertSafeUpstreamUrl } from '../ontology/app-store-sync/app-store-sync.mts';
import { resolveSameOriginCatalogUrl } from '../ontology/cosmic-frame/cosmic-catalog-manifest.mts';
import { resolveSameOriginBasemapUrl } from '../ontology/geo-basemap/basemap-manifest.mts';
import { resolveSameOriginShardUrl } from '../ontology/geo-domains/l0-domain-shards-manifest.mts';
import { assertAllowlistedRealtimeUrl } from '../ontology/realtime/realtime-telemetry-ontology.mts';
import { assertAllowlistedOpenMeteoUrl } from '../ontology/sub-earth/global-building-twin-ontology.mts';
import { assertAllowlistedJmaUrl } from '../ontology/sub-earth/seamless-mobility-ontology.mts';
import { resolveSameOriginSubEarthTileUrl } from '../ontology/sub-earth/tokyo-station-ontology.mts';
import { runVerifyLive } from '../scripts/geo-basemap-ingest.mts';
import { createB2PackRangeReader } from '../src/b2-decrypt-adapter.mts';
import { validateB2Endpoint } from '../src/git-mirror-b2.mts';
import { createReadOnlyR2S3Bucket } from '../src/mail-hozon-adapter.mts';
import { validateB2TargetEndpoint } from '../src/mail-snapshot-bridge.mts';
import { validatePublicHttpsUrl as kensho } from '../src/ontology/kensho-schema.mts';
import { validatePublicHttpsUrl as keshiki } from '../src/ontology/keshiki-schema.mts';
import { validatePublicHttpsUrl as latentEntity } from '../src/ontology/latent-entity-schema.mts';
import { guardedFetch } from '../src/sekai-hokan.mts';
import { fetchWebSeedRange } from '../src/torrent-peer-sync.mts';
import { validatePublicHttpsUrl as worldTwin, worldTwinForecastModel } from '../src/world-twin-forecast-ontology.mts';
import { resolveSameOriginBuildingsIndexUrl } from '../web/src/earth-map/building-bim-loader.mts';
import { resolveSameOriginDynamicSnapshotUrl } from '../web/src/earth-map/dynamic-mobility-loader.mts';
import { resolveSameOriginGlobalRegionIndexUrl } from '../web/src/earth-map/global-region-loader.mts';
import { resolveSameOriginOverlayUrl } from '../web/src/earth-map/hojin-shijo-overlay.mts';
import { loadL0DomainShards } from '../web/src/earth-map/l0-domain-shards-loader.mts';
import { resolveSameOriginRealtimeSnapshotUrl } from '../web/src/earth-map/realtime-telemetry-loader.mts';
import { resolveSameOriginSubEarthManifestUrl } from '../web/src/earth-map/sub-earth-loader.mts';
import { validateApiBaseUrl } from '../web/src/spa/platform-adapter.mts';
import { assertPublicRangeUrl } from '../web/src/sql-worker/client-sql-engine.mts';
import { isPublicHttpsRangeUrl } from '../web/src/sql-worker/range-url.mts';
import { filesWithOwnCheck, ownCheckLines } from './private-host-scan.mts';

const root = new URL('..', import.meta.url).pathname;
const hosts = JSON.parse(readFileSync(new URL('./fixtures/private-hosts.json', import.meta.url), 'utf8')) as Record<'private' | 'translated' | 'public', string[]>;
const never = [...hosts.private, ...hosts.translated];
const CID_PATH = '/ipfs/bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy';
const noNetwork = (async () => { throw new Error('asked the network'); }) as unknown as typeof fetch;

/** What an ontology rule answers: it sees the text of the address, not the parsed host. */
const rules = Object.values(worldTwinForecastModel().actionTypes).find((a) => a.apiName === 'ingest-world-twin-snapshot');
const patterns = [...JSON.stringify(rules).matchAll(/"(https:\/\/(?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string);
const syntax = patterns.find((p) => p.startsWith('https://(([A-Za-z0-9_-]'))!;
const refusedByRule = patterns.filter((p) => p !== syntax);

/** Every place that asks, called the way its own callers call it. */
const places: Record<string, (host: string) => unknown> = {
  'src/private-host.mts': (h) => isPrivateOrLoopbackHost(new URL(`https://${h}/`).hostname),
  'src/private-host.mts, as written': (h) => isPrivateOrLoopbackHost(h),
  'ontology/app-store-sync': (h) => assertSafeUpstreamUrl(`https://${h}/`),
  'ontology/cosmic-frame': (h) => resolveSameOriginCatalogUrl(CID_PATH, `https://${h}`),
  'ontology/geo-basemap': (h) => resolveSameOriginBasemapUrl(CID_PATH, `https://${h}`),
  'ontology/geo-domains': (h) => resolveSameOriginShardUrl(CID_PATH, `https://${h}`),
  'ontology/realtime': (h) => assertAllowlistedRealtimeUrl(`https://${h}/`),
  'ontology/sub-earth, weather': (h) => assertAllowlistedOpenMeteoUrl(`https://${h}/`),
  'ontology/sub-earth, mobility': (h) => assertAllowlistedJmaUrl(`https://${h}/`),
  'ontology/sub-earth, tiles': (h) => resolveSameOriginSubEarthTileUrl(CID_PATH, `https://${h}`),
  'ontology/world-twin-forecast': (h) => new RegExp(`^(?:${syntax})$`).test(`https://${h}/`) && !refusedByRule.some((p) => new RegExp(`^(?:${p})$`).test(`https://${h}/`)),
  'scripts/geo-basemap-ingest': (h) => runVerifyLive(`https://${h}/`, noNetwork),
  'src/b2-decrypt-adapter': (h) => createB2PackRangeReader({ packCid: 'x' }, { pageKeyBytes32: new Uint8Array(32), b2: { endpoint: `https://${h}`, bucket: 'bucket-name', prefix: '', keyId: 'k', secret: 's', region: 'r' } as never }, 1),
  'src/git-mirror-b2': (h) => validateB2Endpoint(`https://${h}`),
  'src/mail-hozon-adapter': (h) => createReadOnlyR2S3Bucket({ endpoint: `https://${h}`, bucket: 'bucket-name', keyId: 'k', secret: 's' } as never),
  'src/mail-snapshot-bridge': (h) => validateB2TargetEndpoint(`https://${h}`),
  'src/ontology/kensho-schema': (h) => kensho(`https://${h}/`),
  'src/ontology/keshiki-schema': (h) => keshiki(`https://${h}/`),
  'src/ontology/latent-entity-schema': (h) => latentEntity(`https://${h}/`),
  'src/world-twin-forecast-ontology': (h) => worldTwin(`https://${h}/`),
  'web earth-map, buildings': (h) => resolveSameOriginBuildingsIndexUrl(`https://${h}`),
  'web earth-map, mobility': (h) => resolveSameOriginDynamicSnapshotUrl('live', `https://${h}`),
  'web earth-map, regions': (h) => resolveSameOriginGlobalRegionIndexUrl('us-nyc-midtown', `https://${h}`),
  'web earth-map, overlay': (h) => resolveSameOriginOverlayUrl(CID_PATH, `https://${h}`),
  'web earth-map, shards': (h) => loadL0DomainShards({ scale: 'earth', temporalLayer: 'domains', baseUrl: `https://${h}`, fetchImpl: noNetwork } as never),
  'web earth-map, realtime': (h) => resolveSameOriginRealtimeSnapshotUrl('L0', `https://${h}`),
  'web earth-map, tiles': (h) => resolveSameOriginSubEarthManifestUrl('L-1', undefined, false, `https://${h}`),
  'web spa, API base': (h) => validateApiBaseUrl(`https://${h}`),
  'web sql-worker, engine': (h) => assertPublicRangeUrl(`https://${h}/`),
  'web sql-worker, page': (h) => isPublicHttpsRangeUrl(`https://${h}/`),
};

/** The answer with the host taken out, so that two hosts treated alike give the same text. */
async function answer(ask: (host: string) => unknown, host: string): Promise<string> {
  let text: string;
  try {
    const value = await ask(host);
    text = JSON.stringify(value, (_key, v) => (v instanceof URL ? v.href : v)) ?? String(value);
  } catch (error) {
    text = `throws ${(error as Error).message}`;
  }
  const name = new URL(`https://${host}/`).hostname;
  for (const spelling of [name, name.replace(/\.$/, ''), host]) text = text.replaceAll(spelling, 'H');
  return text;
}

for (const [place, ask] of Object.entries(places)) {
  test(`private hosts are refused and public ones are not: ${place}`, async () => {
    const refusal = await answer(ask, '10.1.2.3');
    const refused = async (list: string[]) => { const out: string[] = []; for (const h of list) if ((await answer(ask, h)) === refusal) out.push(h); return out; };
    assert.deepEqual(await refused(never), never);
    // An ontology rule accepts no IPv6 address at all.
    assert.deepEqual(await refused(hosts.public), place === 'ontology/world-twin-forecast' ? hosts.public.filter((h) => h.startsWith('[')) : []);
  });
}

test('the address a name resolved to is asked about too', async () => {
  const ask = async (address: string) => (await guardedFetch('https://www.imf.org/en/Data', { lookup: async () => [address], fetchImpl: noNetwork })).outcome;
  const addresses = (list: string[]) => list.filter((h) => /^\d+(?:\.\d+){3}$|^\[/.test(h)).map((h) => h.replace(/^\[|\]$/g, ''));
  for (const a of [...addresses(never), '::ffff:127.0.0.1', 'fe80::1%en0']) assert.equal(await ask(a), 'guard-refused:private-address', a);
  for (const a of addresses(hosts.public)) assert.notEqual(await ask(a), 'guard-refused:private-address', a);
});

test('the check at the edges of each range, and for what is no host', () => {
  for (const h of ['10.0.0.0', '10.255.255.255', '100.64.0.0', '100.127.255.255', '172.16.0.0', '172.31.255.255', '224.0.0.1', '255.255.255.255', '0177.0.0.1', '[ff02::1]', '[::ffff:0:7f00:1]', 'printer.local', 'localhost.localdomain', '', '.', '10..', 'a b', 'user@example.com', '[::1', '300.1.1.1']) assert.equal(isPrivateOrLoopbackHost(h), true, h);
  for (const h of ['9.255.255.255', '11.0.0.0', '126.255.255.255', '128.0.0.1', '169.253.1.1', '192.167.1.1', '192.169.1.1', '223.255.255.255', 'fda.gov', 'fcc.gov', 'EXAMPLE.com.', 'mylocalhost.com', '[::ffff:8.8.8.8]', '[64:ff9b::808:808]', '[2002:808:808::]']) assert.equal(isPrivateOrLoopbackHost(h), false, h);
});

test('each address of a redirect is asked about before it is requested', async () => {
  const asked: string[] = [];
  const to = (location: string) => async (address: string) => { asked.push(address); return asked.length === 1 ? new Response(null, { status: 302, headers: { location } }) : new Response('ok'); };
  for (const h of never) {
    asked.length = 0;
    await assert.rejects(fetchChecked('https://example.com/', {}, undefined, to(`https://${h}/x`)), /address refused/, h);
    assert.deepEqual(asked, ['https://example.com/'], h);
  }
  for (const h of hosts.public) {
    asked.length = 0;
    assert.equal(await (await fetchChecked('https://example.com/', {}, undefined, to(`https://${h}/x`))).text(), 'ok', h);
  }
  asked.length = 0;
  await assert.rejects(fetchChecked('https://example.com/', {}, undefined, to('http://example.com/x')), /address refused/);
  asked.length = 0;
  await assert.rejects(fetchChecked('https://example.com/', { method: 'POST' }, undefined, to('/x')), /not followed/);
  await assert.rejects(fetchChecked('https://example.com/', {}, undefined, async () => new Response(null, { status: 302, headers: { location: '/again' } })), /too many/);
  let sent: RequestInit = {};
  asked.length = 0;
  await fetchChecked('https://example.com/', { headers: { authorization: 'x', accept: 'y' } }, undefined, async (address, init) => { sent = init; return to('https://example.org/')(address); });
  assert.deepEqual([...new Headers(sent.headers)], [['accept', 'y']]);
});

test('redirects are checked with the shared definition: web seeds of a torrent', async () => {
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const file = { path: 'a.bin', length: 4, offset: 0 } as never;
  const fetchFrom = async (seed: string, location?: string) => {
    const asked: string[] = [];
    const fetchFn = (async (address: string) => { asked.push(address); return location && asked.length === 1 ? new Response(null, { status: 302, headers: { location } }) : new Response(bytes); }) as unknown as typeof fetch;
    const got = await fetchWebSeedRange({} as never, [seed], file, 0, 0, 4, { fetchFn }).then((b) => [...b], (e) => (e as Error).message);
    return { asked: asked.length, got };
  };
  for (const scheme of ['http', 'https']) {
    for (const h of never) {
      assert.deepEqual(await fetchFrom('https://seed.example/', `${scheme}://${h}/a.bin`), { asked: 1, got: `address refused: ${scheme}://${new URL(`https://${h}/`).hostname}` }, h);
      assert.equal((await fetchFrom(`${scheme}://${h}/`)).asked, 0, h);
    }
    for (const h of hosts.public) assert.deepEqual(await fetchFrom('https://seed.example/', `${scheme}://${h}/a.bin`), { asked: 2, got: [1, 2, 3, 4] }, h);
  }
});

test('no program leaves the following of redirects to fetch', () => {
  const follow = new RegExp("redirect: ?['\"]" + 'follow');
  const files = ['src', 'scripts', 'worker/src'].flatMap((d) => (readdirSync(new URL(`../${d}/`, import.meta.url), { recursive: true }) as string[]).filter((f) => /\.m?[jt]s$/.test(f) && !f.includes('node_modules')).map((f) => `${d}/${f}`));
  assert.ok(files.length > 50);
  assert.deepEqual(files.filter((f) => follow.test(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/^ \*.*$/gm, ''))), []);
});

test('no file has a check of its own: ask isPrivateOrLoopbackHost of src/private-host.mts', () => {
  const stays = [
    // Patterns for `localhost` and number ranges of a model of another program; nothing is requested.
    'ontology/arm-d/awai-client-runtime/ontology.mts',
    'ontology/arm-d/awai-client-runtime/review/synthetic.mts',
    // An ontology rule is a text pattern and can call nothing; it is asked about the same hosts above.
    'ontology/world-twin-forecast/ontology.mts',
  ];
  assert.deepEqual(Object.keys(filesWithOwnCheck(root)), stays);
  const seen = (text: string) => ownCheckLines(text).length > 0;
  assert.equal(seen("if (host === 'localhost' || host.endsWith('.local')) return false;"), true);
  assert.equal(seen('const PRIVATE = /^(127\\.|10\\.|192\\.168\\.)/;'), true);
  assert.equal(seen('return a === 10 || (a === 192 && b === 168);'), true);
  assert.equal(seen("const own = host === 'localhost' || host === '127.0.0.1';"), false);
});
