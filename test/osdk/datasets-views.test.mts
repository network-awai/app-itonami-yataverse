import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { assertDatasetsViewsClients } from '../foundry/datasets-views.mts';
import { deleteProbe } from './load.mts';

test('Datasets v2 Views (6 ops) contract matches across three official TypeScript clients on Node', async t => {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  await assertDatasetsViewsClients(t, server.url, token, fetch);
});
