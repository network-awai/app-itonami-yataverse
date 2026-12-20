import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { afterRestart, exerciseWebsite, managed, upload, zip, versions } from '../foundry/website-versions-fixture.mts';
import { deleteProbe } from './load.mts';

test('website versions commit together with deployment metadata in the full server', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'website-'));
  const token = randomBytes(32).toString('base64url');
  const servers = new Set<Awaited<ReturnType<typeof startOsdkServer>>>();
  t.after(async () => {
    for (const server of servers) await server.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const start = async (enabled = true) => {
    const server = await startOsdkServer({ models: [deleteProbe()], dataDir, token, seed: false,
      developerReleases: { websites: [{ ...managed, managed: enabled }] } });
    servers.add(server);
    return (path: string, init?: RequestInit) => fetch(new URL(path, server.url), {
      ...init, headers: { ...init?.headers, authorization: 'Bearer ' + token },
    });
  };
  const restart = async () => {
    for (const server of servers) await server.close();
    servers.clear();
    return start();
  };
  assert.equal((await (await start(false))(upload('1.0.0'), zip())).status, 403);
  // The local server holds an exclusive data-directory lease.
  const writer = await restart();
  const disabled = await startOsdkServer({ models: [deleteProbe()], token, seed: false, developerReleases: { websites: [managed] } });
  servers.add(disabled);
  assert.equal((await fetch(new URL(versions, disabled.url), { headers: { authorization: 'Bearer ' + token } })).status, 503);
  await exerciseWebsite(writer, writer);
  await afterRestart(await restart());
  const last = await restart();
  assert.deepEqual(await (await last(versions)).json(), { data: [{ version: '1.1.0' }] });
});
