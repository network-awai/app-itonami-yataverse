import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);

test('the packed Node preload works under node_modules before either SDK build loads', { timeout: 30000 }, async t => {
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
  await mkdir(join(stage, 'worker/src'), { recursive: true });
  for (const name of ['package.json', '.gitignore', 'scripts/prepare-foundry-codecs.mts',
    'src/osdk/node-subscriptions.mts', 'src/osdk/subscription-connection.mts']) {
    await cp(join(root, name), join(stage, name));
  }
  await symlink(join(root, 'node_modules'), join(stage, 'node_modules'), 'dir');
  const archive = join(dir, 'yataverse.tgz');
  await run('pnpm', ['pack', '--out', archive], { cwd: stage });
  await run('tar', ['-xzf', archive, '--strip-components=1', '-C', installed]);

  // Resolve the bare package name from a consumer, with no TypeScript loader.
  const entry = '@kotoba-lang/yataverse/node-subscriptions.js';
  await run(process.execPath, ['--no-experimental-strip-types', '--import', entry, '--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { createRequire } from 'node:module';
    import { createClient } from '@osdk/client';
    const require = createRequire(import.meta.url);
    const sdk = createRequire(require.resolve('@osdk/client'));
    assert.equal(typeof createClient, 'function');
    assert.equal(typeof require('@osdk/client').createClient, 'function');
    const transport = sdk('isomorphic-ws');
    assert.equal(transport, (await import('${entry}')).default);
    const outside = createRequire(sdk.resolve('isomorphic-ws/package.json'));
    assert.equal(outside('isomorphic-ws'), outside('ws'));
  `], { cwd: dir });
});
