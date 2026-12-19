import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareSql, IncompleteSqlComparison, localSqlCases, referenceSqlCases } from '../../scripts/osdk/sql-comparison.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';

const env = {
  FOUNDRY_BASE_URL: 'https://example.invalid',
  FOUNDRY_TOKEN: randomBytes(32).toString('hex'),
  FOUNDRY_ONTOLOGY_RID: deleteProbe().rid,
};
let local: Awaited<ReturnType<typeof localSqlCases>>;
const responses: Response[] = [];
before(async () => {
  local = await localSqlCases();
  // Exercise the configured transport without contacting any reference tenant.
  const server = await startOsdkServer({ models: [deleteProbe()], token: env.FOUNDRY_TOKEN, seed: false });
  try {
    const reference = await referenceSqlCases(env, async input => {
      const request = new Request(input);
      const path = '/api/v2/sqlQueries/executeOntology?preview=true';
      assert.equal(request.url, env.FOUNDRY_BASE_URL + path);
      assert.equal(request.method, 'POST');
      assert.equal(request.redirect, 'error');
      assert.equal(request.headers.get('authorization'), 'Bearer ' + env.FOUNDRY_TOKEN);
      const text = await request.text();
      const body = JSON.parse(text);
      assert.match(body.query, /^SELECT /);
      assert.doesNotMatch(body.query, /;|\b(?:INSERT|UPDATE|DELETE|MERGE|CREATE|DROP)\b/i);
      assert.equal(body.dryRun, responses.length % 2 === 0);
      assert.equal(body.ontologyIdentifier, env.FOUNDRY_ONTOLOGY_RID);
      const response = await fetch(new URL(path, server.url), { method: 'POST', headers: request.headers, body: text });
      responses.push(response.clone());
      return response;
    });
    assert.deepEqual(reference, local);
  } finally { await server.close(); }
});

test('fixed SQL requests and replay compare dry run, IPC schema, values and documented errors', () => {
  assert.equal(local.length, 28);
  assert.equal(responses.length, 28);
  assert.equal(local.filter(row => row.status === 200).length, 24);
  assert.deepEqual(local.filter(row => row.status === 400).map(row => row.id), ['parse-dry', 'parse-run']);
  assert.deepEqual(local.filter(row => row.status === 500).map(row => row.id), ['overflow-run', 'zero-run']);
  assert.equal(local.find(row => row.id === 'empty-run')?.rows, 0);
  assert.notEqual(local.find(row => row.id === 'decimal-run')?.schema, local.find(row => row.id === 'decimal-cast-run')?.schema);
  assert.ok(compareSql(local, local.slice().reverse()).every(result => !result.different.length));
  assert.ok(!JSON.stringify(local).includes(env.FOUNDRY_TOKEN));
  assert.doesNotMatch(JSON.stringify(local), /\.invalid|delete-probe|SELECT|errorMessage|9007199254740993/);
});

test('opt-in conversions compare executed casts, ordered set results and dry runs without changing default requests', async () => {
  const data = await localSqlCases('conversions');
  assert.equal(data.length, 48);
  assert.equal(data.find(r => r.id === 'set-integer-first-run')?.status, 500);
  assert.equal(data.find(r => r.id === 'set-integer-first-dry')?.status, 200);
  assert.equal(data.find(r => r.id === 'set-double-first-run')?.rows, 3);
  assert.equal(data.find(r => r.id === 'wide-empty-run')?.rows, 0);
  const server = await startOsdkServer({ models: [deleteProbe()], token: env.FOUNDRY_TOKEN, seed: false });
  let count = 0;
  try {
    const reference = await referenceSqlCases(env, async input => {
      const request = new Request(input);
      const path = '/api/v2/sqlQueries/executeOntology?preview=true';
      assert.equal(request.url, env.FOUNDRY_BASE_URL + path);
      assert.equal(request.method, 'POST');
      assert.equal(request.redirect, 'error');
      const body = await request.json();
      assert.equal(body.dryRun, count++ % 2 === 0);
      assert.equal(body.ontologyIdentifier, env.FOUNDRY_ONTOLOGY_RID);
      assert.deepEqual(Object.keys(body).sort(), body.parameters
        ? ['dryRun', 'ontologyIdentifier', 'parameters', 'query'] : ['dryRun', 'ontologyIdentifier', 'query']);
      assert.match(body.query, /^SELECT /);
      assert.doesNotMatch(body.query, /;|\b(?:FROM|INSERT|UPDATE|DELETE|MERGE|CREATE|DROP)\b/i);
      // Model a permissive integer conversion and a changed sort order on the peer.
      if (!body.dryRun) {
        if (body.query === "SELECT CAST('1.5' AS INT) AS n") body.query = 'SELECT 1 AS n';
        body.query = body.query.replace('ORDER BY 1 DESC', 'ORDER BY 1 ASC');
      }
      return fetch(new URL(path, server.url), { method: 'POST', headers: request.headers, body: JSON.stringify(body) });
    }, 'conversions');
    assert.equal(count, 48);
    const diff = compareSql(data, reference, 'conversions').filter(r => r.different.length);
    assert.deepEqual(diff.map(r => r.id), ['integer-text-int-run', 'set-order-run']);
    assert.ok(diff[0].different.includes('status'));
    assert.deepEqual(diff[1].different, ['values']);
    assert.throws(() => compareSql(data, reference));
    assert.throws(() => compareSql(data, local, 'conversions'));
    const duplicate = [data[1], ...data.slice(1)];
    assert.throws(() => compareSql(duplicate, reference, 'conversions'));
    assert.doesNotMatch(JSON.stringify({ data, reference }), /\.invalid|delete-probe|SELECT|errorMessage|9223372036854775807/);
  } finally { await server.close(); }
});

test('changed HTTP, schema, values and rejection contracts are differences even with the same input', async () => {
  let n = 0;
  const reference = await referenceSqlCases(env, async () => {
    const i = n++;
    const id = local[i].id;
    if (id === 'decimal-run') return responses[local.findIndex(row => row.id === 'decimal-cast-run')].clone();
    if (id === 'if-run') return responses[local.findIndex(row => row.id === 'parse-run')].clone();
    if (id === 'case-run') {
      const response = responses[i].clone();
      return new Response(response.body, { headers: { 'Content-Type': 'application/vnd.apache.arrow.stream' } });
    }
    if (id === 'zero-run') return Response.json({ errorCode: 'INTERNAL', errorName: 'OntologyQueryFailed',
      errorInstanceId: 'private-id', parameters: { errorMessage: 'private-message', extra: 'private-value' } }, { status: 500 });
    return responses[i].clone();
  });
  const diff = compareSql(local, reference).filter(r => r.different.length);
  assert.deepEqual(diff.map(r => r.id), ['case-run', 'if-run', 'decimal-run', 'zero-run']);
  assert.deepEqual(diff[0].different, ['media']);
  assert.ok(diff[1].different.includes('status'));
  assert.deepEqual(diff[2].different, ['schema', 'values']);
  assert.deepEqual(diff[3].different, ['parameters']);
  assert.doesNotMatch(JSON.stringify({ reference, diff }), /private/);
});

test('replay rejects missing, additional, duplicate and changed samples', () => {
  assert.throws(() => compareSql(local, local.slice(1)));
  assert.throws(() => compareSql(local, [...local, local[0]]));
  assert.throws(() => compareSql(local, [local[1], ...local.slice(1)]));
  assert.throws(() => compareSql(local, [{ ...local[0], request: 'different' }, ...local.slice(1)]));
});

test('no requests to invalid origins, no followups on transport, oversized or malformed responses', async () => {
  let count = 0;
  const denied = async () => { count++; return new Response(null, { status: 403 }); };
  for (const base of ['http://example.invalid', 'https://user@example.invalid', 'https://example.invalid/path',
    'https://example.invalid?x', 'https://example.invalid/#x']) {
    await assert.rejects(referenceSqlCases({ ...env, FOUNDRY_BASE_URL: base }, denied));
  }
  await assert.rejects(referenceSqlCases({ ...env, FOUNDRY_ONTOLOGY_RID: '../' }, denied));
  await assert.rejects(referenceSqlCases({ ...env, FOUNDRY_TOKEN: '' }, denied));
  assert.equal(count, 0);
  for (const response of [Response.redirect('https://example.invalid'), new Response('bad'), new Response(new Uint8Array(262145)),
    ...[401, 403, 429, 500, 503].map(status => Response.json({ errorName: 'Private' }, { status }))]) {
    count = 0;
    await assert.rejects(referenceSqlCases(env, async () => { count++; return response; }), IncompleteSqlComparison);
    assert.equal(count, 1);
  }
});

test('CLI local snapshot and offline replay cannot certify Foundry or echo a private reference', () => {
  const script = fileURLToPath(new URL('../../scripts/osdk/compare-sql.mts', import.meta.url));
  const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], {
    env: { ...env, FOUNDRY_BASE_URL: 'http://example.invalid' }, encoding: 'utf8',
  });
  const dir = mkdtempSync(join(tmpdir(), 'sql-replay-'));
  try {
    const path = join(dir, 'reference.json');
    const snapshot = run();
    assert.equal(snapshot.status, 0);
    assert.deepEqual(JSON.parse(snapshot.stdout), { source: 'local', foundryComparison: 'unverified', data: local });
    writeFileSync(path, snapshot.stdout);
    const replay = run('--reference', path);
    assert.equal(replay.status, 0);
    assert.deepEqual(JSON.parse(replay.stdout), {
      source: 'offline', foundryComparison: 'unverified', cases: 28, match: 28, differences: [],
    });
    assert.equal(run('--conversions', '--reference', path).status, 1);
    const conversions = run('--conversions');
    assert.equal(conversions.status, 0);
    assert.equal(JSON.parse(conversions.stdout).foundryComparison, 'unverified');
    writeFileSync(path, conversions.stdout);
    assert.equal(run('--reference', path).status, 1);
    const replayConversions = run('--conversions', '--reference', path);
    assert.equal(replayConversions.status, 0);
    assert.deepEqual(JSON.parse(replayConversions.stdout), {
      source: 'offline', foundryComparison: 'unverified', cases: 48, match: 48, differences: [],
    });
    const changed = structuredClone(local);
    changed[1].values = 'private-value';
    writeFileSync(path, JSON.stringify({ data: changed }));
    const different = run('--reference', path);
    assert.equal(different.status, 1);
    assert.equal(JSON.parse(different.stdout).match, 27);
    assert.doesNotMatch(different.stdout + different.stderr, /private-value/);
    for (const args of [['--foundry'], ['--foundry', '--reference', path], ['--query', 'private-query']]) {
      const failure = run(...args);
      assert.equal(failure.status, 1);
      assert.deepEqual(JSON.parse(failure.stderr), { foundryComparison: 'incomplete' });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
