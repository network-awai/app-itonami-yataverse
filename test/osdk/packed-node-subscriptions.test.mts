import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { promisify } from 'node:util';

import { build } from 'esbuild';
import { deleteProbe } from './load.mts';

const run = promisify(execFile);

async function exerciseInstalled(t: import('node:test').TestContext, archive: string) {
  // Outside the checkout so Node cannot satisfy imports via the repo's dependencies.
  const consumer = await mkdtemp(join(tmpdir(), 'yataverse-consumer-'));
  t.after(() => rm(consumer, { recursive: true, force: true }));
  await cp(archive, join(consumer, 'yataverse.tgz'));
  await writeFile(join(consumer, 'package.json'), JSON.stringify({
    name: 'osdk-test-consumer', private: true, type: 'module',
    dependencies: {
      '@kotoba-lang/yataverse': 'file:./yataverse.tgz',
      '@osdk/client': '2.105.0', '@osdk/api': '2.105.0',
    },
  }));
  // This is a new consumer with no pre-existing lockfile. Install only the
  // archive and the public client. Do not run dependency lifecycle scripts.
  await run('pnpm', ['install', '--ignore-scripts', '--prefer-offline', '--no-frozen-lockfile'], {
    cwd: consumer, timeout: 90000,
  });
  const require = createRequire(join(consumer, 'package.json'));
  const entry = require.resolve('@kotoba-lang/yataverse/src/osdk/loopback.js');
  assert.ok(entry.startsWith(join(consumer, 'node_modules') + '/'));
  const { startOsdkServer } = await import(pathToFileURL(entry).href) as typeof import('../../src/osdk/server.mts');
  const { createClient } = require('@osdk/client');
  const { transformAndWait } = require('@osdk/api/unstable');
  const model = deleteProbe(), ontology = model.rid;
  const token = randomBytes(32).toString('base64url');
  const directory = join(consumer, 'data');
  const principal = { subject: 'typed-client', clientId: 'example' };
  const agent = { type: 'agent', apiName: 'packCounter', version: '1.0.0' };
  const integer = { type: 'integer' };
  const type = { type: 'object', apiName: 'ProbeItem' };
  const add = { type: 'action', apiName: 'add-picture' };
  model.objectTypes.ProbeItem.properties.media = { displayName: 'Picture', dataType: { type: 'mediaReference' } };
  model.actionTypes[add.apiName] = {
    apiName: add.apiName, displayName: 'Add picture', criteria: [], parameterOrdering: ['id', 'media'],
    parameters: { id: { dataType: { type: 'string' }, required: true }, media: { dataType: { type: 'mediaReference' }, required: true } },
    rules: [{ type: 'addObject', objectType: type.apiName, propertyValues: {
      itemId: { type: 'parameterId', parameterId: 'id' }, media: { type: 'parameterId', parameterId: 'media' },
    } }],
  };
  const server = await startOsdkServer({
    token, models: [model], seed: false,
    agents: {
      ontologyRid: ontology, principal, scopes: ['api:agents-read', 'api:agents-write'],
      definitions: JSON.stringify([{ ontology, apiName: agent.apiName, readers: [principal], writers: [principal],
        versions: [{ version: agent.version, createdTime: '2026-12-12T00:00:00Z', createdBy: 'test',
          agentStateType: integer, eventDefinitions: [{ eventType: 'add', payloadType: integer }] }] }]),
      sessions: { key: randomBytes(32).toString('base64url'), directory, agents: [{
        ...agent, ontology, execution: 'queued', rid: 'ri.agent-engine.main.agent-definition.consumer',
        initialize() { return { data: 0 }; },
        receive(state, event) { return { data: Number(state.data) + Number(event.payload) }; },
      }] },
    },
    media: { ontologyRid: ontology, ...principal, directory, uploadKey: randomBytes(32).toString('base64url'),
      transformKey: randomBytes(32).toString('base64url'),
      scopes: ['api:mediasets-read', 'api:mediasets-transform', 'api:ontologies-read', 'api:ontologies-write'] },
  });
  try {
    const client = createClient(server.url, ontology, async () => token);
    const session = await client(agent).experimental_createSession({});
    const options = { $pollIntervalMs: 10, $timeoutMs: 4000 };
    await session.experimental_sendEvent({ add: 8 }, options);
    assert.equal((await session.experimental_getState(options)).agentState.data, 8);
    const wav = Buffer.alloc(44 + 8000 * 2);
    wav.write('RIFF');
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(wav.length - 44, 40);
    await client(add).applyAction({ id: 'source', media: { fileName: 'audio.wav', data: new Blob([wav]) } });
    const { media } = await client(type).fetchOne('source');
    const encoded = await client(transformAndWait).transformAndWait({
      media, transformation: { $audio: { $operation: { $channel: { $encodeFormat: 'mp3', $channel: 0 } } } },
    });
    const mp3 = new Uint8Array(await encoded.arrayBuffer());
    assert.ok(mp3.length > 0);
    await client(add).applyAction({ id: 'result', media: { fileName: 'audio.mp3', data: new Blob([mp3]) } });
    const result = await client(type).fetchOne('result');
    assert.equal(result.media.getMediaReference().mimeType, 'audio/mpeg');
  } finally { await server.close(); }
}

test('the packed browser adapter and Node preload work with installed SDK builds', { timeout: 150000 }, async t => {
  // Pack in isolation so the test neither writes a bundle to the checkout nor
  // succeeds because of an old bundle left by an earlier pack.
  const root = join(import.meta.dirname, '../..');
  const scratch = join(root, '.agent-output');
  await mkdir(scratch, { recursive: true });
  const dir = await mkdtemp(join(scratch, 'node-preload-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stage = join(dir, 'package');
  const installed = join(dir, 'node_modules/@kotoba-lang/yataverse');
  await mkdir(installed, { recursive: true });
  for (const name of ['package.json', '.gitignore', 'scripts/prepare-foundry-codecs.mts',
    'interface-subscriptions.d.ts', 'bulk-links-plugin.d.ts', 'bin', 'src', 'worker/src']) {
    await cp(join(root, name), join(stage, name), {
      recursive: true, filter: path => !path.endsWith('.wasm') && path !== join(root, 'src/osdk/loopback.js'),
    });
  }
  await symlink(join(root, 'node_modules'), join(stage, 'node_modules'), 'dir');
  const archive = join(dir, 'yataverse.tgz');
  await run('pnpm', ['pack', '--out', archive], { cwd: stage });
  await run('tar', ['-xzf', archive, '--strip-components=1', '-C', installed]);

  const loopback = join(installed, 'src/osdk/loopback.js');
  await access(join(installed, 'src/osdk/loopback.d.ts'));
  const { startOsdkServer } = await import(pathToFileURL(loopback).href) as typeof import('../../src/osdk/server.mts');
  if (process.env.GITHUB_ACTIONS === 'true' || process.env.YATAVERSE_TEST_INSTALL === '1') {
    await t.test('fresh pnpm consumer runs queued Agent and WASM media via official OSDK 2.105.0', t => exerciseInstalled(t, archive));
  }

  // Import the same published entry a browser bundler resolves, without the
  // Node preload. Bundling must not require polyfills or another SDK instance.
  await access(join(installed, 'bulk-links-plugin.d.ts'));
  const { bulkLinksPlugin } = await import(pathToFileURL(join(installed, 'bulk-links-plugin.js')).href);
  const bulk = await build({
    stdin: { contents: 'export { createClient } from "@osdk/client"', resolveDir: root },
    platform: 'browser', format: 'esm', bundle: true, plugins: [bulkLinksPlugin()], write: false,
  });
  assert.doesNotMatch(bulk.outputFiles[0].text, /cachedAllOntologies \?\?=/);

  const browserEntry = '@kotoba-lang/yataverse/interface-subscriptions.js';
  const result = await build({
    absWorkingDir: dir, entryPoints: [browserEntry], bundle: true, platform: 'browser', format: 'esm',
    write: false, metafile: true,
  });
  assert.equal(Object.keys(result.metafile.inputs).length, 1);
  assert.deepEqual(Object.values(result.metafile.outputs)[0].imports, []);
  await access(join(installed, 'interface-subscriptions.d.ts'));
  const { withInterfaceSubscriptions, withCheckedInterfaces } = await import(pathToFileURL(join(installed, 'interface-subscriptions.js')).href);
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const part = { type: 'interface', apiName: 'ops.test.Part' } as const;
  const server = await startOsdkServer({
    models: [model], token, seed: false, interfaces: [{
      id: part.apiName, implementingTypes: ['ProbeItem'],
      properties: { 'ops.test.name': 'string', 'ops.test.quantity': 'integer', key: 'string' },
      propertyMapping: { ProbeItem: { 'ops.test.name': 'label', 'ops.test.quantity': 'weight', key: 'itemId' } },
    }],
  });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.replaceAll({ ProbeItem: [{ itemId: 'k', label: 'Label', weight: 0 }] });
  let weight = 0;
  for (const pkg of ['osdk-client-295', '@osdk/client', 'osdk-client-2105']) {
    const sdk = await import(pkg);
    const original = sdk.createClient(server.url, model.rid, async () => token);
    const client = withCheckedInterfaces(original, {
      interfaceTypes: { [part.apiName]: { apiName: part.apiName, properties: { 'ops.test.quantity': {}, 'ops.test.name': {}, key: {} } } },
    });
    assert.ok(sdk.isObjectSet(withInterfaceSubscriptions(original)(part)));
    const base = client(part);
    const filtered = base.where({ name: 'Label' });
    assert.ok(sdk.isObjectSet(filtered));
    assert.deepEqual(sdk.getWireObjectSet(base.union(filtered)).objectSets, [
      sdk.getWireObjectSet(base), sdk.getWireObjectSet(filtered),
    ]);
    for (const selection of [['quantity'], ['name', 'ops.test.quantity'], ['ops.test.key', 'quantity']]) {
      const ready = Promise.withResolvers<void>();
      const changed = Promise.withResolvers<Record<string, unknown>>();
      const sub = filtered.subscribe({
        onSuccessfulSubscription: () => ready.resolve(),
        onError: (event: unknown) => ready.reject(event),
        onChange: ({ object }: { object: Record<string, unknown> }) => changed.resolve(object),
      }, Object.freeze({ properties: Object.freeze(selection) }));
      try {
        await ready.promise;
        store.commit([{ type: 'modifyObject', objectType: 'ProbeItem', primaryKey: 'k', values: { weight: ++weight } }]);
        const row = await changed.promise;
        assert.equal(row.quantity, weight);
        if (selection.includes('ops.test.key')) assert.equal(row.key, 'k');
        assert.equal(row.name, selection.includes('name') ? 'Label' : undefined);
      } finally {
        await sub.unsubscribe();
      }
    }
  }

  // Resolve the bare package name from a consumer, with no TypeScript loader.
  const entry = '@kotoba-lang/yataverse/node-subscriptions.js';
  await run(process.execPath, ['--no-experimental-strip-types', '--import', entry,
    '--import', '@kotoba-lang/yataverse/node-bulk-links.js', '--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { createRequire } from 'node:module';
    import { createClient } from '@osdk/client';
    const require = createRequire(import.meta.url);
    const runtime = createRequire(require.resolve('${entry}'));
    assert.ok(runtime('./package.json').dependencies.ws);
    assert.equal(typeof runtime('ws'), 'function');
    const sdk = createRequire(require.resolve('@osdk/client'));
    assert.equal(typeof createClient, 'function');
    assert.equal(typeof require('@osdk/client').createClient, 'function');
    const transport = sdk('isomorphic-ws');
    assert.equal(transport, (await import('${entry}')).default);
    const outside = createRequire(sdk.resolve('isomorphic-ws/package.json'));
    assert.equal(outside('isomorphic-ws'), outside('ws'));

    // 2.105.0 uses a lifecycle facade as well as the transport. Neither the
    // facade nor its connection factory may load TypeScript from node_modules.
    const { __EXPERIMENTAL__NOT_SUPPORTED_YET__subscribeToNoTypeObjectSet: untyped } = await import('@osdk/api/unstable');
    for (const sdk of [await import('osdk-client-2105'), require('osdk-client-2105')]) {
      let calls = 0;
      const client = sdk.createClient('http://127.0.0.1', 'ri.example', async () => {
        calls++;
        throw new Error('private token details');
      });
      const log = [];
      const failed = Promise.withResolvers();
      const sub = client(untyped).subscribeToNoTypeObjectSet('ri.example.set', {
        EXPERIMENTAL__websocketLifecycleCbs: {
          onOpen() { log.push('open'); },
          onError() { log.push('error'); },
          onClose(event) { log.push(event.code); },
        },
        onError(event) { failed.resolve(event); },
      });
      assert.deepEqual(await failed.promise, {
        subscriptionClosed: true, error: [{ error: 'SubscriptionConnectionFailed', args: [] }],
      });
      await sub.unsubscribe();
      assert.deepEqual(log, ['error', 1006]);
      assert.equal(calls, 1);
    }
  `], { cwd: dir });
});
