// Official @osdk/client 2.95.0 conformance against an in-process loopback
// server seeded with synthetic rows (no host data, no data directory).
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { runConformance } from './conformance-cases.mts';
import { conformanceModels, loadOverlay } from './load.mts';

test('official @osdk/client conformance (synthetic seed)', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const overlay = loadOverlay();
  const models = conformanceModels(overlay);
  const server = await startOsdkServer({ models, token });
  try {
    const results = await runConformance({ baseUrl: server.url, token, models, overlay });
    for (const result of results) {
      await t.test(`${result.ontology} ${result.operation}`, (sub) => {
        if (result.status === 'skip') { sub.skip(result.detail); return; }
        assert.equal(result.status, 'pass', result.detail);
      });
    }
    // Every operation the three pinned ontologies can express must pass.
    const required = ['list', 'pagination', 'get', 'where', 'aggregate', 'link', 'action-create', 'reject-params', 'reject-missing-pk', 'reject-duplicate', 'reject-criteria', 'subscribe'];
    for (const id of ['pc-7735hs-shipment', 'bot-execution', 'storage-worktree']) {
      for (const operation of required) {
        assert.equal(results.find((r) => r.ontology === id && r.operation === operation)?.status, 'pass', `${id} ${operation}`);
      }
    }
    assert.equal(results.find((r) => r.ontology === 'bot-execution' && r.operation === 'action-modify')?.status, 'pass');
    assert.equal(results.find((r) => r.ontology === 'delete-probe' && r.operation === 'action-delete')?.status, 'pass');
  } finally {
    await server.close();
  }
});
