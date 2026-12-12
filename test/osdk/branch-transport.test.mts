import assert from 'node:assert/strict';
import { test } from 'node:test';
import { branchClientArgs } from '../../src/osdk/branch-transport.mts';

const base = 'https://stack.invalid/nested';
const rid = 'ri.ontology.yataverse.ontology.SensorLab';
const path = base + '/api/v2/ontologies/' + rid + '/objects/Station/a%2Fb/timeseries/value/';
const lab = 'test/branch';
const auth = async () => 'unused';

function client(branch: string | null = lab) {
  const calls: Request[] = [];
  const options = { UNSTABLE_DO_NOT_USE_BRANCH: branch, headers: { 'x-test': 'A' } };
  const args = branchClientArgs(base, Promise.resolve(rid), auth, options, async (input, init) => {
    calls.push(new Request(input, init));
    return new Response('ok');
  });
  options.UNSTABLE_DO_NOT_USE_BRANCH = 'changed';
  assert.equal(args[3]?.UNSTABLE_DO_NOT_USE_BRANCH, branch);
  assert.equal(args[3]?.headers?.['x-test'], 'A');
  assert.equal(args[2], auth);
  return { calls, send: args[4] };
}

test('branch selection keeps query bytes, path, Request body, headers and cancellation intact', async () => {
  const { send, calls } = client();
  const start = path + 'streamPoints?format=JSON&sdkVersion=a%20b';
  const abort = new AbortController();
  const request = new Request(start, {
    method: 'POST', headers: { 'x-test': 'ok', 'content-type': 'application/json' },
    body: '{"range":{}}', signal: abort.signal,
  });
  await send(request);
  assert.equal(request.url, start);
  assert.equal(calls[0].url, start + '&branch=test%2Fbranch');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.get('x-test'), 'ok');
  assert.equal(await calls[0].text(), '{"range":{}}');
  abort.abort();
  assert.ok(calls[0].signal.aborted);

  const next = new URL(path + 'firstPoint');
  await send(next);
  assert.equal(next.search, '');
  assert.equal(calls[1].url, next.href + '?branch=test%2Fbranch');
  await send(path + 'latestValue?branch=test%2Fbranch');
  assert.equal(calls[2].url, path + 'latestValue?branch=test%2Fbranch');
});

test('conflicting, empty and repeated branch selectors fail before dispatch', async () => {
  const { send, calls } = client();
  for (const query of ['branch=other', 'branch=', 'branch=test%2Fbranch&branch=test%2Fbranch']) {
    await assert.rejects(send(path + 'lastPoint?' + query), /Conflicting time series branch/);
  }
  assert.equal(calls.length, 0);
  const main = client(null);
  await assert.rejects(main.send(path + 'latestValue?branch=lab'), /Conflicting time series branch/);
  await main.send(path + 'lastPoint');
  assert.deepEqual(main.calls.map(r => r.url), [path + 'lastPoint']);
  assert.throws(() => client('  '), /explicit branch/);
});

test('the selected branch stays on the configured stack, base path, ontology and read operation', async () => {
  const { send, calls } = client();
  const first = path + 'firstPoint';
  const inputs = [
    first.replace('stack.invalid', 'second.invalid'), first.replace('/nested/', '/nested2/'),
    first.replace(rid, rid + '2'), first + '/more', first.replace('timeseries', 'attachments'),
    path + 'streamPoints', base + '/api/v2/ontologies/' + rid + '/objectSets/loadObjects',
  ];
  for (const input of inputs) await send(input);
  await send(first, { method: 'POST' });
  assert.deepEqual(calls.map(r => r.url), [...inputs, first]);
});
