// The served models in src/osdk/fixtures change only through
// `pnpm osdk:compile` in a task worktree (Yataverse item 521). Starting the
// server, backup, verify, restore and import read them and never write them,
// and compile refuses to write in the resident server's checkout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModels } from '../../src/osdk/models.mts';
import { residentCheckoutFor, residentCheckouts } from '../../src/osdk/resident.mts';
import { syntheticRows } from '../../src/osdk/seed.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { OntologyStore } from '../../src/osdk/store.mts';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const fixtures = path.join(root, 'src', 'osdk', 'fixtures');
const scratch = () => {
  const dir = path.join(root, '.agent-output', 'osdk-test-data', randomBytes(6).toString('hex'));
  mkdirSync(dir, { recursive: true });
  return dir;
};
const fingerprint = () => Object.fromEntries(readdirSync(fixtures).sort().map((name) => {
  const file = path.join(fixtures, name);
  return [name, { sha256: createHash('sha256').update(readFileSync(file)).digest('hex'), mtimeMs: statSync(file).mtimeMs }];
}));
const run = (script: string, args: string[], env: Record<string, string> = {}) => spawnSync(
  process.execPath,
  ['--import', './scripts/osdk/deps-fallback.mts', `scripts/osdk/${script}`, ...args],
  { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } },
);

// Render the real template the way ops/launchd/osdk-resident.sh install does.
const renderPlist = (dir: string, checkout: string, port: string) => {
  const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const text = readFileSync(path.join(root, 'ops/launchd/com.yataverse.osdk-loopback.plist.template'), 'utf8')
    .replaceAll('@LABEL@', `com.yataverse.osdk-loopback.${port}`).replaceAll('@REPO@', escape(checkout))
    .replaceAll('@PORT@', port).replaceAll('@DATA_DIR@', '/nowhere').replaceAll('@NODE@', '/usr/bin/false').replaceAll('@LOG@', '/nowhere/log');
  writeFileSync(path.join(dir, `com.yataverse.osdk-loopback.${port}.plist`), text);
};

test('server start, backup, verify, restore and import leave src/osdk/fixtures untouched', async () => {
  const dir = scratch();
  try {
    const before = fingerprint();
    const models = loadModels();
    const dataDir = path.join(dir, 'data');
    for (const model of models) new OntologyStore(model, dataDir).replaceAll(syntheticRows(model, 2));

    const server = await startOsdkServer({ models, token: randomBytes(24).toString('hex'), dataDir, seed: false });
    const port = String(server.port);
    try {
      assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status, 200);
    } finally {
      await server.close();
    }
    assert.deepEqual(fingerprint(), before, 'starting and stopping the server');

    const out = path.join(dir, 'backup');
    const backup = run('backup.mts', ['backup', '--data-dir', dataDir, '--out', out]);
    assert.equal(backup.status, 0, backup.stderr);
    assert.deepEqual(fingerprint(), before, 'osdk:backup');

    const verify = run('backup.mts', ['verify', '--from', out]);
    assert.equal(verify.status, 0, verify.stderr);
    assert.deepEqual(fingerprint(), before, 'osdk:verify-backup');

    const restored = path.join(dir, 'restored');
    const restore = run('restore.mts', ['--from', out, '--data-dir', restored, '--port', port]);
    assert.equal(restore.status, 0, restore.stderr);
    assert.deepEqual(fingerprint(), before, 'osdk:restore');

    const model = models.find((item) => item.id === 'storage-worktree')!;
    const rows = JSON.parse(readFileSync(path.join(dataDir, model.id, 'objects.json'), 'utf8')).objects;
    const file = path.join(dir, 'rows.json');
    writeFileSync(file, JSON.stringify(rows));
    // import checks the data dir's volume with macOS tools (/sbin/mount), so
    // it only runs on macOS, where the resident server lives.
    for (const extra of process.platform === 'darwin' ? [['--dry-run'], []] : []) {
      const imported = run('import.mts', ['--ontology', model.id, '--file', file, '--data-dir', restored, '--port', port, '--allow-internal-disk', ...extra]);
      assert.equal(imported.status, 0, imported.stderr);
      assert.deepEqual(fingerprint(), before, `osdk:import ${extra.join(' ')}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the resident checkout is read from the rendered LaunchAgent plist', () => {
  const dir = scratch();
  try {
    renderPlist(dir, '/Users/someone/github/wt/a & b/osdk-resident', '8788');
    renderPlist(dir, root, '18788');
    writeFileSync(path.join(dir, 'com.example.other.plist'), '<key>WorkingDirectory</key><string>/elsewhere</string>');
    assert.deepEqual(residentCheckouts(dir).map((entry) => entry.checkout).sort(), ['/Users/someone/github/wt/a & b/osdk-resident', root].sort());
    assert.equal(residentCheckoutFor(root, dir)?.plist, path.join(dir, 'com.yataverse.osdk-loopback.18788.plist'));
    assert.equal(residentCheckoutFor(path.join(root, 'src'), dir), undefined);
    assert.deepEqual(residentCheckouts(path.join(dir, 'missing')), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('osdk:compile refuses to write models in the resident checkout', () => {
  const dir = scratch();
  try {
    renderPlist(dir, root, '8788');
    const before = fingerprint();
    const head = execFileSync('git', ['status', '--porcelain', '--', 'src/osdk/fixtures', 'test/osdk/fixtures', 'examples'], { cwd: root, encoding: 'utf8' });
    const compiled = run('compile-ontologies.mts', [], { YATAVERSE_OSDK_LAUNCH_AGENTS: dir });
    assert.equal(compiled.status, 2, compiled.stderr);
    assert.match(compiled.stderr, /refuses to write models .* resident server's checkout/);
    assert.deepEqual(fingerprint(), before);
    assert.equal(execFileSync('git', ['status', '--porcelain', '--', 'src/osdk/fixtures', 'test/osdk/fixtures', 'examples'], { cwd: root, encoding: 'utf8' }), head);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
