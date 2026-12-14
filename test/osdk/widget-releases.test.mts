import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { exerciseWidgets, registration, widgetRestart } from '../foundry/widget-releases-fixture.mts';
import { releases } from '../foundry/developer-releases-fixture.mts';
import { deleteProbe } from './load.mts';

test('widget releases persist publication and deletion across local restarts', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'widget-'));
  const token = randomBytes(32).toString('base64url');
  let server: Awaited<ReturnType<typeof startOsdkServer>>;
  t.after(async () => {
    await server?.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const boot = async () => {
    await server?.close();
    server = await startOsdkServer({ models: [deleteProbe()], dataDir, token, seed: false,
      developerReleases: { widgetSets: [registration] } });
  };
  const call = (path: string, init?: RequestInit) => fetch(new URL(path, server.url), {
    ...init, headers: { ...init?.headers, authorization: 'Bearer ' + token },
  });
  await boot();
  await exerciseWidgets(call, call);
  await boot();
  await widgetRestart(call);
  await boot();
  assert.equal((await call(releases + '/2.0.0')).status, 404);
});
