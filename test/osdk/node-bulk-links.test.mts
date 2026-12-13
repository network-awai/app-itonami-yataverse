import '../../src/osdk/node-bulk-links.mts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { loadModels } from '../../src/osdk/models.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';

const require = createRequire(import.meta.url);

test('getBulkLinks scopes the ontology list to each client, even for a shared origin or RID', async t => {
  async function endpoint(suffix: string) {
    const [base] = loadModels(['itonami-ui']);
    const model = { ...base, rid: base.rid + suffix };
    const token = randomBytes(32).toString('base64url');
    const server = await startOsdkServer({ models: [model], token, seed: false });
    t.after(() => server.close());
    server.stores.get(model.id)!.replaceAll({
      ItonamiAppScreen: [{ screenId: 'same' }],
      ItonamiReviewItem: [{ reviewId: suffix, screenId: 'same' }],
    });
    return { url: server.url, token, rid: model.rid, expected: suffix };
  }
  const a = await endpoint('a');
  const b = await endpoint('b');
  for (const pkg of ['osdk-client-295', '@osdk/client', 'osdk-client-2105']) {
    for (const load of [(name: string) => import(name), (name: string) => require(name)]) {
      const { createClient } = await load(pkg);
      const { __EXPERIMENTAL__NOT_SUPPORTED_YET__getBulkLinks: bulk } = await load('@osdk/api/unstable');
      async function connect({ url, token, rid, expected }: typeof a, deny = false) {
        const statuses: number[] = [];
        const client = createClient(url, rid, async () => token, undefined, async (input: RequestInfo, init?: RequestInit) => {
          const request = new Request(input, init);
          const list = new URL(request.url).pathname.endsWith('/ontologies/load/all');
          if (list && deny) request.headers.delete('authorization');
          const response = await fetch(request);
          if (list) statuses.push(response.status);
          return response;
        });
        const screen = await client({ type: 'object', apiName: 'ItonamiAppScreen' }).fetchOne('same');
        async function read() {
          const keys = [];
          for await (const edge of client(bulk).getBulkLinks([screen], ['reviews'])) keys.push(edge.otherObjectPk);
          assert.deepEqual(keys, [expected]);
        }
        return { read, statuses };
      }
      const first = await connect(a);
      const second = await connect(b);
      await first.read();
      await second.read();
      await Promise.all([first.read(), second.read()]);
      assert.deepEqual(first.statuses, [200]);
      assert.deepEqual(second.statuses, [200]);

      // Same URL and RID as the first client. Even here, reusing its list
      // would bypass the denied metadata request of this separate client.
      const denied = await connect(a, true);
      await assert.rejects(denied.read);
      assert.deepEqual(denied.statuses, [401]);
      await first.read();
      assert.deepEqual(first.statuses, [200]);
    }
  }
});

test('the bulk preload leaves an unrecognized build of a known SDK version alone', async t => {
  const output = join(import.meta.dirname, '../../.agent-output');
  await mkdir(output, { recursive: true });
  const root = await mkdtemp(join(output, 'bulk-preload-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: '@osdk/client', version: '2.105.0', type: 'module' }));
  for (const path of ['build/esm/__unstable/ConjureSupport.js', 'build/cjs/createBulkLinksAsyncIterFactory-UPIRI4OE.cjs']) {
    const file = join(root, path);
    await mkdir(dirname(file), { recursive: true });
    const code = 'let cachedAllOntologies; function read(n) { cachedAllOntologies ??= n; return cachedAllOntologies; }';
    const esm = path.endsWith('.js');
    await writeFile(file, code + (esm ? ' export { read };' : ' module.exports = { read };'));
    const { read } = esm ? await import(pathToFileURL(file).href) : require(file);
    assert.equal(read(1), 1);
    assert.equal(read(2), 1);
  }
});
