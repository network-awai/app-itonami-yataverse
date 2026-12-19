import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fsp from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const execFileAsync = promisify(execFile);
import os from 'node:os';
import path from 'node:path';
import { createLanNodeServer, type LanNodeServerHandle, type StatFsSnapshot } from '../src/lan-node.mts';
import {
  getFleetStatus,
  getFromFleet,
  packDirToFleet,
  putFileToFleet,
  rebalanceFleet,
  scrubFleet,
  validateChunkSize,
  verifyManifestAcrossFleet,
  type FleetConfig,
} from '../src/fleet-storage.mts';

const TOKEN = 'yv_fleet_storage_test_token_9876543210';
const GIB = 1024 ** 3;

function statfsForGib(totalGib: number, freeGib: number): () => StatFsSnapshot {
  return () => ({
    bsize: 4096,
    blocks: Math.floor((totalGib * GIB) / 4096),
    bavail: Math.floor((freeGib * GIB) / 4096),
  });
}

test('fleet-storage RF=2 put, pack-dir, verify-manifest, failover get, scrub-fleet --repair, and copy-before-delete rebalance', async t => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'yv-fleet-test-'));
  const tokenFile = path.join(root, 'fleet.token');
  await fsp.writeFile(tokenFile, TOKEN + '\n', { mode: 0o600 });

  // Dynamic free disk per node so we can simulate disk pressure for rebalance test!
  const freeGibByNode: Record<string, number> = {
    'vault-1': 180,
    'mini-a': 120,
    'mini-b': 90,
  };

  const makeNode = async (id: string, role: 'tier1-vault' | 'tier2-replica', dataSubdir: string) =>
    createLanNodeServer({
      nodeId: id,
      role,
      bind: '127.0.0.1',
      port: 0,
      dataDir: path.join(root, dataSubdir),
      allowInternalDisk: true,
      tokenFile,
      quotaGib: 50,
      safetyFloorGib: 25,
      statfsOverride: () => ({
        bsize: 4096,
        blocks: Math.floor((250 * GIB) / 4096),
        bavail: Math.floor((freeGibByNode[id] * GIB) / 4096),
      }),
      systemMetricsOverride: () => ({
        ramTotalGb: 16,
        ramWiredGb: 9.5,
        ramSwapUsedMb: 128,
        cpuCores: 10,
        load1m: 1.0,
      }),
    });

  let n1: LanNodeServerHandle | null = await makeNode('vault-1', 'tier1-vault', 'n1-data');
  let n2: LanNodeServerHandle | null = await makeNode('mini-a', 'tier2-replica', 'n2-data');
  let n3: LanNodeServerHandle | null = await makeNode('mini-b', 'tier2-replica', 'n3-data');

  const buildConfig = (): FleetConfig => ({
    tokenFile,
    nodes: [
      {
        id: 'vault-1',
        sshHost: 'vault-1',
        lanIp: '127.0.0.1',
        port: n1!.port,
        role: 'tier1-vault',
        quotaGib: 50,
        safetyFloorGib: 25,
        enabled: true,
      },
      {
        id: 'mini-a',
        sshHost: 'mini-a',
        lanIp: '127.0.0.1',
        port: n2!.port,
        role: 'tier2-replica',
        quotaGib: 50,
        safetyFloorGib: 25,
        enabled: true,
      },
      {
        id: 'mini-b',
        sshHost: 'mini-b',
        lanIp: '127.0.0.1',
        port: n3!.port,
        role: 'tier2-replica',
        quotaGib: 50,
        safetyFloorGib: 25,
        enabled: true,
      },
    ],
  });

  try {
    const config = buildConfig();

    // 1. Fleet status
    const status = await getFleetStatus(config, root);
    assert.equal(status.totals.onlineNodes, 3);
    assert.equal(status.totals.acceptingWriteNodes, 3);

    // 2. Multi-chunk put (using 64 KiB chunk size to exercise multi-chunk DAG-CBOR manifest)
    const sampleFile = path.join(root, 'sample.bin');
    const rawData = crypto.randomBytes(150 * 1024); // 3 chunks at 64 KiB
    const expectedFileSha = crypto.createHash('sha256').update(rawData).digest('hex');
    await fsp.writeFile(sampleFile, rawData);

    const fileManifestPath = path.join(root, 'sample.yataverse-manifest.json');
    const fileManifest = await putFileToFleet({
      filePath: sampleFile,
      config,
      configDir: root,
      rf: 2,
      name: 'sample-bin',
      chunkSize: 64 * 1024,
      manifestOut: fileManifestPath,
    });
    assert.equal(fileManifest.rf, 2);
    assert.equal(fileManifest.chunkCids.length, 3);
    assert.equal(fileManifest.archiveSha256, expectedFileSha);
    assert.equal(fileManifest.readbackVerified, true);
    // Should prefer tier1-vault + highest-headroom tier2-replica (vault-1 + mini-a)
    assert.deepEqual(fileManifest.nodeIds, ['vault-1', 'mini-a']);

    // 3. Streaming pack-dir (zero temp tarball on disk)
    const srcDir = path.join(root, 'my-project');
    await fsp.mkdir(path.join(srcDir, 'nested'), { recursive: true });
    await fsp.writeFile(path.join(srcDir, 'hello.txt'), 'yataverse lossless archive\n');
    await fsp.writeFile(path.join(srcDir, 'nested', 'data.bin'), crypto.randomBytes(90 * 1024));

    const dirManifestPath = path.join(root, 'project.yataverse-manifest.json');
    const fetchNode = globalThis.fetch;
    // Make the local tar producer finish while placement is still querying the fleet.
    const slowPlacement = t.mock.method(globalThis, 'fetch', async (input, init) => {
      if (typeof input === 'string' && input.endsWith('/metrics')) await delay(400);
      return fetchNode(input, init);
    });
    const dirManifest = await packDirToFleet({
      dirPath: srcDir,
      name: 'my-project-tar',
      config,
      configDir: root,
      rf: 2,
      chunkSize: 64 * 1024,
      manifestOut: dirManifestPath,
    }).finally(() => slowPlacement.mock.restore());
    assert.equal(dirManifest.compression, 'gzip');
    assert.equal(dirManifest.rf, 2);
    assert.equal(dirManifest.readbackVerified, true);
    assert.ok(dirManifest.chunkCids.length >= 2);

    // 4. verify-manifest (fast + deep)
    const verifyFast = await verifyManifestAcrossFleet({
      manifestPath: fileManifestPath,
      rf: 2,
      deep: false,
      config,
      configDir: root,
    });
    assert.equal(verifyFast.ok, true);
    assert.equal(verifyFast.minReplicaCount, 2);

    const verifyDeep = await verifyManifestAcrossFleet({
      manifestPath: dirManifestPath,
      rf: 2,
      deep: true,
      config,
      configDir: root,
    });
    assert.equal(verifyDeep.ok, true);
    assert.equal(verifyDeep.corrupted.length, 0);

    // 5. Kill primary node (vault-1) -> prove automatic failover get returns exact SHA-256 bytes!
    await n1.close();
    const deadVaultPort = n1.port;
    n1 = null;

    const restoredPath = path.join(root, 'restored-sample.bin');
    const getResult = await getFromFleet({
      manifestOrRootCid: fileManifestPath,
      outPath: restoredPath,
      config,
      configDir: root,
    });
    assert.equal(getResult.ok, true);
    assert.equal(getResult.archiveSha256, expectedFileSha);
    assert.deepEqual(getResult.sourcesUsed, ['mini-a']);
    const restoredBytes = await fsp.readFile(restoredPath);
    assert.deepEqual(restoredBytes, rawData);

    // Also verify-manifest now reports under-replicated (minRF = 1 < 2)
    const verifyDegraded = await verifyManifestAcrossFleet({
      manifestPath: fileManifestPath,
      rf: 2,
      config,
      configDir: root,
    });
    assert.equal(verifyDegraded.ok, false);
    assert.equal(verifyDegraded.minReplicaCount, 1);

    // 6. scrub-fleet --repair restores RF=2 onto healthy peer (mini-b) while vault-1 is still down!
    const scrubRepair = await scrubFleet({
      rf: 2,
      repair: true,
      config,
      configDir: root,
    });
    assert.equal(scrubRepair.ok, true);
    assert.ok(scrubRepair.repaired.length >= 4);
    assert.equal(scrubRepair.remainingUnderReplicated.length, 0);
    assert.ok(scrubRepair.repaired.every((r) => r.toNode === 'mini-b'));

    const verifyRepaired = await verifyManifestAcrossFleet({
      manifestPath: fileManifestPath,
      rf: 2,
      config,
      configDir: root,
    });
    assert.equal(verifyRepaired.ok, true);
    assert.equal(verifyRepaired.minReplicaCount, 2);

    // 7. Revive vault-1 (clean data dir) & put mini-a into yellow/red disk pressure -> rebalance copy-before-delete!
    n1 = await createLanNodeServer({
      nodeId: 'vault-1',
      role: 'tier1-vault',
      bind: '127.0.0.1',
      port: deadVaultPort,
      dataDir: path.join(root, 'n1-data-fresh'),
      allowInternalDisk: true,
      tokenFile,
      quotaGib: 50,
      safetyFloorGib: 25,
      statfsOverride: statfsForGib(250, 180),
      systemMetricsOverride: () => ({
        ramTotalGb: 16,
        ramWiredGb: 9.5,
        ramSwapUsedMb: 128,
        cpuCores: 10,
        load1m: 1.0,
      }),
    });

    // Simulate mini-a dropping to 28 GiB free (< safetyFloorGib 25 + 5 = 30 GiB)
    freeGibByNode['mini-a'] = 28;
    const rebal = await rebalanceFleet({
      rf: 2,
      dryRun: false,
      config,
      configDir: root,
    });
    assert.equal(rebal.ok, true);
    assert.deepEqual(rebal.pressuredNodes, ['mini-a']);
    assert.ok(rebal.moves.length >= 4);
    assert.ok(rebal.moves.every((m) => m.fromNode === 'mini-a' && m.toNode === 'vault-1' && m.executed && m.deletedFromSource));

    // Confirm RF=2 STILL holds across vault-1 + mini-b after mini-a was drained!
    const verifyPostRebalance = await verifyManifestAcrossFleet({
      manifestPath: fileManifestPath,
      rf: 2,
      deep: true,
      config,
      configDir: root,
    });
    assert.equal(verifyPostRebalance.ok, true);
    assert.equal(verifyPostRebalance.minReplicaCount, 2);
  } finally {
    if (n1) await n1.close();
    if (n2) await n2.close();
    if (n3) await n3.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('fleet-storage fails closed when fewer than RF eligible nodes exist', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'yv-fleet-failclosed-'));
  const n1 = await createLanNodeServer({
    nodeId: 'solo-node',
    role: 'tier2-replica',
    bind: '127.0.0.1',
    port: 0,
    dataDir: path.join(root, 'solo'),
    allowInternalDisk: true,
    token: TOKEN,
    quotaGib: 10,
    safetyFloorGib: 1,
    statfsOverride: statfsForGib(100, 80),
  });
  const sampleFile = path.join(root, 'a.txt');
  await fsp.writeFile(sampleFile, 'hello');

  try {
    const config: FleetConfig = {
      nodes: [
        {
          id: 'solo-node',
          sshHost: 'solo-node',
          lanIp: '127.0.0.1',
          port: n1.port,
          role: 'tier2-replica',
          quotaGib: 10,
          safetyFloorGib: 1,
          enabled: true,
        },
      ],
    };
    process.env.YATAVERSE_LAN_TOKEN = TOKEN;
    await assert.rejects(
      putFileToFleet({ filePath: sampleFile, config, configDir: root, rf: 2 }),
      /Fail-closed placement: need RF=2/,
    );
  } finally {
    delete process.env.YATAVERSE_LAN_TOKEN;
    await n1.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('validateChunkSize enforces 65536..16777216 bounds and CLI wires --chunk-size on put', async () => {
  assert.equal(validateChunkSize(undefined), 1024 * 1024);
  assert.equal(validateChunkSize(65536), 65536);
  assert.equal(validateChunkSize(16777216), 16777216);
  assert.throws(() => validateChunkSize(65535), /Invalid chunk size/);
  assert.throws(() => validateChunkSize(16777217), /Invalid chunk size/);
  assert.throws(() => validateChunkSize(100000.5), /Invalid chunk size/);

  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'yv-chunk-cli-'));
  const tokenFile = path.join(root, 'token');
  await fsp.writeFile(tokenFile, TOKEN + '\n', { mode: 0o600 });

  const n1 = await createLanNodeServer({
    nodeId: 'cli-n1',
    role: 'tier1-vault',
    bind: '127.0.0.1',
    port: 0,
    dataDir: path.join(root, 'n1'),
    allowInternalDisk: true,
    tokenFile,
    quotaGib: 10,
    safetyFloorGib: 1,
    statfsOverride: statfsForGib(100, 80),
    systemMetricsOverride: () => ({
      ramTotalGb: 16,
      ramWiredGb: 9.0,
      ramSwapUsedMb: 128,
      cpuCores: 10,
      load1m: 1.0,
    }),
  });
  const n2 = await createLanNodeServer({
    nodeId: 'cli-n2',
    role: 'tier2-replica',
    bind: '127.0.0.1',
    port: 0,
    dataDir: path.join(root, 'n2'),
    allowInternalDisk: true,
    tokenFile,
    quotaGib: 10,
    safetyFloorGib: 1,
    statfsOverride: statfsForGib(100, 80),
    systemMetricsOverride: () => ({
      ramTotalGb: 16,
      ramWiredGb: 9.0,
      ramSwapUsedMb: 128,
      cpuCores: 10,
      load1m: 1.0,
    }),
  });

  try {
    const cfgPath = path.join(root, 'fleet.json');
    await fsp.writeFile(
      cfgPath,
      JSON.stringify({
        tokenFile,
        nodes: [
          { id: 'cli-n1', sshHost: 'cli-n1', lanIp: '127.0.0.1', port: n1.port, role: 'tier1-vault', quotaGib: 10, safetyFloorGib: 1, enabled: true },
          { id: 'cli-n2', sshHost: 'cli-n2', lanIp: '127.0.0.1', port: n2.port, role: 'tier2-replica', quotaGib: 10, safetyFloorGib: 1, enabled: true },
        ],
      }),
    );
    const dataFile = path.join(root, 'payload.bin');
    await fsp.writeFile(dataFile, crypto.randomBytes(140 * 1024));

    const { stdout: out } = await execFileAsync(
      process.execPath,
      [
        'scripts/fleet-storage-cli.mts',
        'put',
        dataFile,
        '--rf',
        '2',
        '--chunk-size',
        '65536',
        '--config',
        cfgPath,
        '--json',
      ],
      { encoding: 'utf8' },
    );
    const manifest = JSON.parse(out);
    assert.equal(manifest.chunkSize, 65536);
    assert.equal(manifest.chunkCids.length, 3);
    assert.equal(manifest.readbackVerified, true);
  } finally {
    await n1.close();
    await n2.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});
