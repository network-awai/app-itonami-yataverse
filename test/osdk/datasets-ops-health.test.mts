import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { assertDatasetsOpsHealthClients } from '../foundry/datasets-ops-health.mts';
import { deleteProbe } from './load.mts';

test('Datasets v2 Ops/Health (6 ops) contract matches across three official TypeScript clients on Node', async t => {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  await assertDatasetsOpsHealthClients(t, server.url, token, fetch, (datasetRid, ops) => {
    server.datasets!.putOpsMetadata(datasetRid, ops);
  });
});
