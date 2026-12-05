// Reproductions of the spec gaps listed in docs/osdk-react-spec-gaps.md
// (Yataverse item 538). Each case pins today's behavior of the loopback
// server for a request that @osdk/react or @osdk/react-components makes. When
// one of them starts to pass through, close the gap in the document and turn
// the case into a conformance test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { loadModels } from '../../src/osdk/models.mts';

type Json = any;

test('documented React spec gaps still reproduce (update docs/osdk-react-spec-gaps.md when one closes)', async () => {
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: loadModels(['itonami-ui']), token, seed: false });
  server.stores.get('itonami-ui')!.replaceAll({ ItonamiReviewItem: [{ reviewId: 'r1', screenId: 's1', summary: 'one', recordedAt: '2026-12-03T00:00:00.000Z' }] });
  const base = `${server.url}api/v2/ontologies/itonami-ui`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const call = async (method: string, path: string, body?: Json) => {
    const response = await fetch(path.startsWith('http') ? path : base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => undefined) as Json };
  };
  const set = { type: 'base', objectType: 'ItonamiReviewItem' };
  try {
    // G1 interfaces: metadata lists none; interface object sets are refused.
    assert.deepEqual((await call('GET', '/interfaceTypes')).body, { data: [] });
    assert.equal((await call('GET', '/interfaceTypes/Reviewable')).status, 404);
    const iface = await call('POST', '/objectSets/loadObjects', { objectSet: { type: 'interfaceBase', interfaceType: 'Reviewable' } });
    assert.equal(iface.body.errorName, 'UnsupportedObjectSetType');

    // G2 queries (useOsdkFunction, ObjectTable function columns).
    assert.deepEqual((await call('GET', '/queryTypes')).body, { data: [] });
    assert.equal((await call('POST', '/queries/anyQuery/execute', { parameters: {} })).status, 404);

    // G3 attachments and media (DocumentViewer, PdfViewer, ImageViewer, ...).
    assert.equal((await call('POST', `${server.url}api/v2/ontologies/attachments/upload`)).status, 404);
    assert.equal((await call('GET', '/objects/ItonamiReviewItem/r1/attachments/summary')).status, 404);
    assert.equal((await call('GET', '/objects/ItonamiReviewItem/r1/media/summary/content')).status, 404);
    assert.equal((await call('GET', `${server.url}api/v2/mediasets/x/items/y`)).status, 404);

    // G4 derived properties (ObjectTable withProperties / function-backed columns).
    const derived = await call('POST', '/objectSets/loadObjects', { objectSet: { type: 'withProperties', objectSet: set, derivedProperties: {} } });
    assert.equal(derived.body.errorName, 'UnsupportedObjectSetType');

    // G5 time-bucketed aggregation (FilterList TIMELINE / date histograms).
    const duration = await call('POST', '/objectSets/aggregate', {
      objectSet: set, aggregation: [{ type: 'count', name: 'count' }], groupBy: [{ type: 'duration', field: 'recordedAt', value: 1, unit: 'DAYS' }],
    });
    assert.equal(duration.body.errorName, 'UnsupportedGroupByType');
    const interval = await call('POST', '/objectSets/loadObjects', { objectSet: { type: 'filter', objectSet: set, where: { type: 'interval', field: 'summary', rule: {} } } });
    assert.equal(interval.body.errorName, 'UnsupportedFilterType');

    // G6 link subscriptions (useLinks with streamUpdates).
    const linkSocket = await new Promise<string>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${server.port}/api/v2/ontologySubscriptions/ontologies/itonami-ui/linkTypeSubscriptions`, [`Bearer-${token}`]);
      ws.on('open', () => { ws.close(); resolve('open'); });
      ws.on('unexpected-response', (_request, response) => resolve(String(response.statusCode)));
      ws.on('error', () => resolve('error'));
    });
    assert.equal(linkSocket, '404');

    // G7 property display names: sources that share one `{ type: "string" }`
    // object across properties get the first property's name from maker for
    // all of them, so ObjectTable headers and ActionForm labels repeat it.
    const meta = await call('GET', '/objectTypes/ItonamiReviewItem/fullMetadata');
    assert.equal(meta.body.objectType.properties.summary.displayName, 'ScreenId');
    assert.equal(meta.body.objectType.properties.recordedAt.displayName, 'UpdatedAt');
  } finally {
    await server.close();
  }
});
