import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [flag, version, device, scope, root, snapshotPath, source] = process.argv.slice(2);
assert.equal(flag, '--wire');
assert.equal(version, 'device-app-ontology/wire/v0.1');
const { origin, snapshots } = JSON.parse(await readFile(new URL('./gateway.json', import.meta.url)));
const entry = snapshots.find(({ path }) => path === snapshotPath);
assert.ok(entry, 'snapshot input is outside the pinned fixture');

function refusal(error) {
  console.log([version, 'error', error].join('\t'));
}

async function get(path) {
  const response = await fetch(origin + path, { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200, path);
  return response.json();
}

async function installedApps() {
  // Native inputs carry basis and observation information the Foundry GET subset does not expose.
  if (root !== entry.dataRootCid) return refusal('basis-mismatch');
  if (source !== entry.sourceBlockCid) return refusal('provenance-mismatch');

  const fixture = JSON.parse(await readFile(snapshotPath));
  const inventory = fixture.inventories.find((item) => item.device === device && item.scope === scope);
  const encoded = encodeURIComponent(device);
  const base = `/api/v2/ontologies/${entry.apiName}/objects`;
  const { issuer } = await get(`${base}/device/${encoded}?select=issuer`);
  const endpoint = `${base}/device/${encoded}/links/hasInstallation?pageSize=1&select=installationId,scopeId,appId,releaseCid`;
  const rows = [];
  let next = endpoint;
  while (next) {
    const page = await get(next);
    rows.push(...page.data.filter((item) => item.scopeId === scope));
    next = page.nextPageToken ? `${endpoint}&pageToken=${encodeURIComponent(page.nextPageToken)}` : null;
  }
  if (!inventory) {
    assert.equal(rows.length, 0, 'unobserved scope returned installation rows');
    return refusal('unobserved');
  }

  const lines = rows.sort((a, b) => a.appId < b.appId ? -1 : Number(a.appId !== b.appId)).map((row) => [
    'row', ...[row.appId, row.releaseCid, row.installationId, source, `/assertions/${inventory.assertionIndex}`,
      issuer, device, scope, root].map((value) => Buffer.from(value).toString('hex')),
  ].join('\t'));
  console.log([[version, 'ok'].join('\t'), ...lines].join('\n'));
}

await installedApps();
