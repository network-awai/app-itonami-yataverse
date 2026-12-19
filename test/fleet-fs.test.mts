import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isPrivatePath, walkVolume, type ProbeResult } from '../src/fleet-fs-probe.mts';
import {
  FleetFsStore, MANIFEST_SCHEMA, OBJECT_TYPES, fact, buildShard, classifyFile, classifyFolder, decideImage, diffSizes, evaluateDisks,
  fleetSql, folderSizes, hostRecords, issueKeyOf, repoFullNameFor, worktreeIdFor,
} from '../src/fleet-fs.mts';

const MiB = 1024 * 1024, GiB = 1024 * MiB;

/** A small tree: a repo with node_modules, a worktree, a private Documents folder and a disk image. */
function fixtureTree(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-fs-'));
  const w = (p: string, bytes: number) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), Buffer.alloc(bytes, 1)); };
  w('Users/u/github/network-awai/app/.git/HEAD', 10);
  w('Users/u/github/network-awai/app/node_modules/x/index.js', 2 * MiB);
  w('Users/u/github/wt/dev/task/.git', 10);
  w('Users/u/github/wt/dev/task/src/a.ts', 100);
  w('Users/u/Documents/secret-plan/notes.txt', 3 * MiB);
  w('Users/u/Documents/other/b.txt', 10);
  w('images/awai-4240-aosp.ext4', 5 * MiB);
  w('Users/u/Library/CloudStorage/GoogleDrive-x/big.bin', 3 * MiB);
  return root;
}

function probeOf(root: string, host = 'mac', now = Date.now()): ProbeResult {
  const mount = { mountPoint: root, displayRoot: '/', fsType: 'apfs' };
  const scan = walkVolume(mount, { host, maxDepth: 3, minBytes: 1 * MiB, largeFileBytes: 4 * MiB, fullEveryHours: 24, cacheDir: path.join(root, '..', path.basename(root) + '-cache'), deadlineMs: 60_000, tccDeny: [], now }, new Set(), new Map());
  return {
    schema: 'yataverse.fleet-fs.probe/v1', host, platform: 'darwin', scannedAt: new Date(now).toISOString(),
    disks: [{ device: '/dev/disk0', model: 'APPLE SSD', serial: null, transport: 'Apple Fabric', sizeBytes: 100 * GiB, removable: false, solidState: true, internal: true }],
    partitions: [{ device: '/dev/disk0s2', disk: '/dev/disk0', sizeBytes: 100 * GiB, fsType: 'apfs-store', label: null, content: 'Apple_APFS' }],
    blockDevices: [{ device: '/dev/disk3', kind: 'apfs-container', sizeBytes: 100 * GiB, readOnly: null, backingFile: null, backingDevices: ['/dev/disk0s2'], exportHost: null, exportPort: null, exportName: null, clientPid: null, connected: true, note: null }],
    mounts: [{ device: '/dev/disk3s5', mountPoint: root, displayRoot: '/', fsType: 'apfs', readOnly: false, sizeBytes: 100 * GiB, freeBytes: 40 * GiB, usedBytes: 60 * GiB, walked: true, skipReason: null }],
    volumes: [scan], errors: [],
  };
}

test('walk: sizes, depth, git markers, large files; never lists a private area', () => {
  const root = fixtureTree();
  const p = probeOf(root);
  const rows = p.volumes[0].folders;
  const byPath = new Map(rows.map((r) => [r.path, r]));
  assert.ok(byPath.get('/')!.sizeBytes >= 10 * MiB);
  assert.equal(byPath.get('/Users/u/github/network-awai/app')!.git, 'repo');
  assert.equal(byPath.get('/Users/u/github/wt/dev/task')!.git, 'worktree');
  assert.equal(byPath.get('/Users/u/github/network-awai/app/node_modules')!.depth, 6);
  const docs = byPath.get('/Users/u/Documents')!;
  assert.equal(docs.private, true);
  assert.ok(docs.sizeBytes >= 3 * MiB);
  assert.ok(!rows.some((r) => r.path.startsWith('/Users/u/Documents/')), 'no child names of a private area');
  assert.deepEqual(p.volumes[0].largeFiles.map((f) => f.path), ['/images/awai-4240-aosp.ext4']);
  // FileProvider roots (Google Drive, iCloud) are never descended into: one unmeasured row.
  const cloud = byPath.get('/Users/u/Library/CloudStorage')!;
  assert.equal(cloud.private, true);
  assert.equal(cloud.denied, 1);
  assert.ok(cloud.sizeBytes < 1 * MiB, 'no lstat below a FileProvider root');
  assert.ok(!rows.some((r) => r.path.startsWith('/Users/u/Library/CloudStorage/')));
  // The incremental cache never holds private names either.
  const cache = fs.readdirSync(root + '-cache');
  assert.equal(cache.length, 1);
  const again = probeOf(root);
  assert.ok(again.volumes[0].stats.cachedDirs > 0, 'second scan reuses unchanged directories');
  assert.equal(again.volumes[0].folders.find((r) => r.path === '/')!.sizeBytes, byPath.get('/')!.sizeBytes);
  assert.equal(isPrivatePath('/Users/u/Library/Mail'), true);
  assert.equal(isPrivatePath('/Users/u/Library/Caches'), false);
});

test('classification, ids and rules', () => {
  assert.equal(classifyFolder({ path: '/Users/u/github/a/b/node_modules', git: null, private: false, tccRestricted: false }, null).kind, 'build-output');
  assert.equal(classifyFolder({ path: '/Users/u/Library/Caches/com.x', git: null, private: false, tccRestricted: false }, null).kind, 'cache');
  assert.equal(classifyFolder({ path: '/Users/u/.android/avd', git: null, private: false, tccRestricted: false }, null).protectedBy, 'owner: VM images and disks stay');
  assert.equal(classifyFolder({ path: '/x/y', git: null, private: false, tccRestricted: false }, 'cache').kind, 'cache');
  assert.equal(classifyFile('/mnt/x/awai-4240-aosp.ext4'), 'build-image');
  assert.equal(classifyFile('/mnt/x/disk.qcow2'), 'vm-image');
  assert.equal(issueKeyOf('/mnt/x/awai-4240-aosp.ext4'), 'AWAI-4240');
  assert.equal(worktreeIdFor('mac', '/Users/u/github/wt/awai-os/kelp'), 'local:wt/awai-os/kelp');
  assert.equal(repoFullNameFor('/Users/u/github/network-awai/app'), 'network-awai/app');
  assert.equal(decideImage({ inUse: true, copies: 3, receipt: false, idleHours: 9999, workspaces: 0, issue: null }).action, 'keep');
  assert.equal(decideImage({ inUse: false, copies: 0, receipt: false, idleHours: 9999, workspaces: 0, issue: null }).rule, 'only-copy');
  assert.equal(decideImage({ inUse: false, copies: 1, receipt: false, idleHours: 9999, workspaces: 0, issue: null }).action, 'release');
  assert.equal(decideImage({ inUse: false, copies: 1, receipt: false, idleHours: 24, workspaces: 0, issue: null }).rule, 'recent');
  assert.equal(decideImage({ inUse: false, copies: 6, receipt: false, idleHours: 9999, workspaces: 0, issue: null, keeper: true }).rule, 'keeper-copy', 'the last copy is never released');
});

test('Ontology SQL over pinned CARv2 shards: filters, joins, evaluation, diff', () => {
  const root = fixtureTree();
  const old = Date.now() - 30 * 864e5;
  fs.utimesSync(path.join(root, 'images/awai-4240-aosp.ext4'), old / 1000, old / 1000);
  const probe = probeOf(root);
  const consumers = [{ id: 'mac:/Users/u/github/network-awai/app/node_modules', host: 'mac', volume: 'mac', path: '/Users/u/github/network-awai/app/node_modules', kind: 'build', bytes: 2 * MiB, ageHours: 1, score: 10, safe: false, protectedBy: null, decision: { action: 'keep', rule: 'recent', reason: 'r' } }];
  const rec = hostRecords(probe, { consumers });
  const evals = evaluateDisks([rec], probe.scannedAt);
  assert.equal(evals.length, 1);
  assert.equal(evals[0].diskId, 'mac:/dev/disk0');
  assert.equal(evals[0].usedBytes, 60 * GiB);

  const store = new FleetFsStore(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-fs-cas-')));
  const shard = buildShard('fixture', [...rec.facts, ...evals]);
  const car = shard.car;
  assert.deepEqual([...car.subarray(1, 11)], [0xa1, 0x67, 0x76, 0x65, 0x72, 0x73, 0x69, 0x6f, 0x6e, 0x02], 'CARv2 pragma');
  store.putCar(shard.basisCid, car);
  const counts: Record<string, number> = {};
  for (const f of [...rec.facts, ...evals]) { const t = f.id.slice(0, f.id.indexOf(':')); counts[t] = (counts[t] ?? 0) + 1; }
  const m1 = store.putManifest({ schema: MANIFEST_SCHEMA, at: probe.scannedAt, prev: null, hosts: [{ host: 'mac', reachable: true, scannedAt: probe.scannedAt, error: null }], shards: [{ host: 'mac', basisCid: shard.basisCid, facts: shard.facts, counts }], evaluation: null });

  const top = fleetSql(store, "SELECT host, path, sizeBytes FROM Folder WHERE kind = 'build-output' ORDER BY sizeBytes DESC LIMIT 20");
  assert.equal(top.manifestCid, m1);
  assert.deepEqual(top.rows.map((r) => r.path), ['/Users/u/github/network-awai/app/node_modules', '/Users/u/github/network-awai/app/node_modules/x']);

  const join = fleetSql(store, 'SELECT f.path, c.kind AS consumerKind, c.decisionRule FROM Folder f JOIN DiskConsumer c ON c.consumerId = f.consumerId WHERE c.source = \'tanaoroshi\'');
  assert.deepEqual(join.rows, [{ path: '/Users/u/github/network-awai/app/node_modules', consumerKind: 'build', decisionRule: 'recent' }]);

  const wt = fleetSql(store, 'SELECT w.worktreeId, f.sizeBytes FROM Worktree w JOIN Folder f ON f.folderId = w.folderId');
  assert.deepEqual(wt.rows.map((r) => r.worktreeId), ['local:wt/dev/task']);

  const parent = fleetSql(store, "SELECT p.path AS parentPath FROM Folder c JOIN Folder p ON p.folderId = c.parentId WHERE c.path = '/Users/u/github/network-awai/app/node_modules'");
  assert.deepEqual(parent.rows, [{ parentPath: '/Users/u/github/network-awai/app' }]);

  const zones = fleetSql(store, 'SELECT zoneId, shipState, SUM(sizeBytes) AS bytes FROM Folder GROUP BY zoneId, shipState ORDER BY zoneId, shipState');
  const z = new Map(zones.rows.map((r) => [`${r.zoneId}/${r.shipState}`, r.bytes]));
  assert.ok(z.has('personal/not-applicable'));
  assert.ok(z.has('task-worktree/unknown'));
  assert.ok(z.has('canonical-checkout/regenerable'), 'node_modules in a checkout is regenerable inventory');
  const zrow = fleetSql(store, "SELECT f.path, z.releasable FROM Folder f JOIN Zone z ON z.zoneId = f.zoneId WHERE f.path = '/Users/u/Documents'");
  assert.deepEqual(zrow.rows, [{ path: '/Users/u/Documents', releasable: false }]);

  const priv = fleetSql(store, "SELECT COUNT(*) AS n FROM Folder WHERE path LIKE '/Users/u/Documents/%'");
  assert.equal(priv.rows[0].n, 0);

  const img = fleetSql(store, "SELECT d.action, d.rule, l.issue, l.kind FROM Decision d JOIN LargeFile l ON l.fileId = d.subjectId");
  assert.deepEqual(img.rows, [{ action: 'keep', rule: 'only-copy', issue: 'AWAI-4240', kind: 'build-image' }]);

  const chain = fleetSql(store, 'SELECT h.hostId, d.model, v.volumeId FROM Host h JOIN PhysicalDisk d ON d.hostId = h.hostId JOIN DiskVolume v ON v.diskId = d.diskId');
  assert.deepEqual(chain.rows, [{ hostId: 'mac', model: 'APPLE SSD', volumeId: 'mac' }]);

  // Growth: a second run after node_modules grew.
  fs.writeFileSync(path.join(root, 'Users/u/github/network-awai/app/node_modules/x/more.bin'), Buffer.alloc(3 * MiB, 2));
  const probe2 = probeOf(root);
  const prevSizes = folderSizes(store, m1);
  const rec2 = hostRecords(probe2, { prevSizes });
  const shard2 = buildShard('fixture-2', rec2.facts);
  store.putCar(shard2.basisCid, shard2.car);
  const m2 = store.putManifest({ schema: MANIFEST_SCHEMA, at: probe2.scannedAt, prev: m1, hosts: [], shards: [{ host: 'mac', basisCid: shard2.basisCid, facts: shard2.facts, counts: rec2.counts }], evaluation: null });
  const growth = fleetSql(store, 'SELECT path, growthBytes FROM Folder WHERE growthBytes > 0 ORDER BY growthBytes DESC LIMIT 1');
  assert.equal(growth.rows[0].path, '/');
  const d = diffSizes(folderSizes(store, m1), folderSizes(store, m2));
  assert.ok(d.grew.some((r) => r.folderId === 'mac:mac:/Users/u/github/network-awai/app/node_modules' && r.growthBytes >= 3 * MiB));
  assert.equal(store.gc(1, 0).manifests, 1);
});

test('shards fail closed when a CAR is altered', () => {
  const store = new FleetFsStore(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-fs-cas-')));
  const shard = buildShard('t', [fact('Host', 'x', { hostId: 'x', reachable: true })]);
  const bad = Uint8Array.from(shard.car);
  bad[Math.floor(bad.length / 2)] ^= 0xff;
  store.putCar(shard.basisCid, bad);
  assert.throws(() => store.loadShard(shard.basisCid));
  assert.ok(OBJECT_TYPES.some((o) => o.id === 'Folder'));
});

test('zones and ship states use the canonical handan-work.kotoba names (network-awai-apex#458)', async () => {
  const { ZONES, shipStateOf, zoneOf } = await import('../src/fleet-fs.mts');
  assert.deepEqual(new Set(ZONES.map((z) => z.zoneId)), new Set(['canonical-checkout', 'task-worktree', 'workspace', 'evidence', 'cache', 'build-output', 'vm-build-image', 'archive', 'model', 'personal', 'agent-state', 'app-data', 'system', 'container', 'misplaced']));
  assert.equal(new Set(ZONES.map((z) => z.zoneId)).size, 15);
  assert.equal(ZONES.find((z) => z.zoneId === 'misplaced')!.releasable, false);
  assert.equal(zoneOf('/Users/u/random-dir', 'other', false, 3, null), 'misplaced');
  assert.equal(zoneOf('/Users/u/github/wt/dev/task/node_modules', 'build-output', false, 7, null), 'task-worktree');
  assert.equal(zoneOf('/Users/u/Library/Caches/x', 'cache', false, 5, null), 'cache');
  assert.equal(shipStateOf('task-worktree', 'worktree', { merged: true, uniqueWip: false }), 'shipped');
  assert.equal(shipStateOf('task-worktree', 'worktree', { merged: false, uniqueWip: true }), 'wip');
  assert.equal(shipStateOf('task-worktree', 'worktree', null), 'unknown');
  assert.equal(shipStateOf('cache', 'cache', null), 'regenerable');
});
