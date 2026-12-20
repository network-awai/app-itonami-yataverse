import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createLanNodeServer, type LanNodeMetrics } from '../src/lan-node.mts';
import {
  packDirToFleet,
  type FleetConfig,
  type FleetNodeConfig,
  type NodeProbeResult,
} from '../src/fleet-storage.mts';
import {
  assertSafeChmodRmPath,
  buildFleetLoopPlistXml,
  buildLanStoragePlistXml,
  captureFleetSnapshot,
  deployFleetNodes,
  deployLaunchdPlist,
  executeRemoteOp,
  extractQwen4ReadyNodes,
  installFleetTocLoop,
  isLaunchctlPrintActive,
  parseSwapUsageText,
  recordCatalogToOsdk,
  runOffloadTargets,
  verifyScratchDir,
  verifyThreePlanes,
  type RemoteExecRequest,
  type RemoteExecResult,
} from '../src/fleet-osdk-ops.mts';
import type { OntologyModel } from '../src/osdk/model.mts';
import { OntologyStore, StoreError } from '../src/osdk/store.mts';
import { planEdits, validateAction } from '../src/osdk/actions.mts';

const GIB = 1024 ** 3;
const OSDK_TOKEN = 'osdk_ops_test_token_abcdef0123456789';
const LAN_TOKEN = 'yv_lan_ops_test_token_abcdef0123456789';

async function startCompiledOsdkServer(): Promise<{
  url: string;
  applied: string[];
  close: () => Promise<void>;
}> {
  const loadModel = (name: string) =>
    JSON.parse(
      fs.readFileSync(new URL(`../src/osdk/fixtures/${name}.model.json`, import.meta.url), 'utf8'),
    ) as OntologyModel;

  const models = new Map<string, { model: OntologyModel; store: OntologyStore }>([
    ['storage-worktree', { model: loadModel('storage-worktree'), store: new OntologyStore(loadModel('storage-worktree')) }],
    ['mac-resource-control', { model: loadModel('mac-resource-control'), store: new OntologyStore(loadModel('mac-resource-control')) }],
    ['awai-toc-tps', { model: loadModel('awai-toc-tps'), store: new OntologyStore(loadModel('awai-toc-tps')) }],
  ]);

  const applied: string[] = [];

  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${OSDK_TOKEN}`) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const m = /^\/api\/v2\/ontologies\/([^/]+)\/actions\/([^/]+)\/apply$/.exec(url.pathname);
    if (req.method === 'POST' && m) {
      const ont = decodeURIComponent(m[1]);
      const actName = decodeURIComponent(m[2]);
      const entry = models.get(ont);
      const action = entry?.model.actionTypes[actName];
      if (!entry || !action) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ errorName: 'ActionTypeNotFound', ont, actName }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        parameters?: Record<string, unknown>;
        options?: { mode?: string };
      };
      const { validation, values, omitted } = validateAction(entry.store, action, body.parameters ?? {});
      if (validation.result === 'INVALID' || body.options?.mode === 'VALIDATE_ONLY') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ validation }));
        return;
      }
      try {
        entry.store.commit(planEdits(entry.store, action, { values, omitted }));
        applied.push(`${ont}/${actName}`);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ validation, edits: { type: 'edits', edits: [] } }));
      } catch (err) {
        if (err instanceof StoreError) {
          res.writeHead(err.status, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ errorCode: err.code, errorName: err.name }));
          return;
        }
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: String(err) }));
      }
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    applied,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function makeSafeTestDir(prefix: string): Promise<string> {
  const base = verifyScratchDir();
  await fsp.mkdir(base, { recursive: true });
  return fsp.mkdtemp(path.join(base, prefix));
}

test('zero .sh files and zero sh -c / bash -c / shell: true across PR #274 fleet/storage/TOC/OSDK sources', async () => {
  const files = [
    'src/lan-node.mts',
    'src/fleet-storage.mts',
    'src/fleet-toc.mts',
    'src/fleet-osdk-ops.mts',
    'scripts/lan-storage-node.mts',
    'scripts/fleet-storage-cli.mts',
    'scripts/fleet-toc-loop.mts',
    'scripts/fleet-osdk-ops.mts',
  ];
  for (const rel of files) {
    const content = await fsp.readFile(new URL(`../${rel}`, import.meta.url), 'utf8');
    assert.equal(/\b(?:sh|bash)\s+-c\b/.test(content), false, `${rel} must not invoke sh -c or bash -c`);
    assert.equal(/shell\s*:\s*true/.test(content), false, `${rel} must not use shell: true`);
  }
});

test('plist builders emit exact live launchd XML for LAN storage node and TOC loop', () => {
  const node: FleetNodeConfig = {
    id: 'jacob',
    sshHost: 'jacob',
    lanIp: '10.10.10.11',
    port: 8789,
    role: 'tier1-vault',
    quotaGib: 600,
    safetyFloorGib: 25,
    enabled: true,
    dataDir: '/Volumes/Extreme SSD/yataverse-lan',
    allowInternalDisk: false,
  };
  const nodePlist = buildLanStoragePlistXml(node);
  assert.match(nodePlist, /<string>network\.awai\.yataverse\.lan-storage<\/string>/);
  assert.match(nodePlist, /<string>\/Users\/node\/yataverse-lan-node<\/string>/);
  assert.match(nodePlist, /<string>\/opt\/homebrew\/bin\/node<\/string>/);
  assert.match(nodePlist, /<string>--quota-gib<\/string>\s*<string>600<\/string>/);
  assert.match(nodePlist, /<string>\/Volumes\/Extreme SSD\/yataverse-lan<\/string>/);
  assert.match(nodePlist, /<string>--max-old-space-size=128<\/string>/);
  assert.match(nodePlist, /<key>Nice<\/key>\s*<integer>10<\/integer>/);
  assert.equal(nodePlist.includes('--allow-internal-disk'), false);

  const internalPlist = buildLanStoragePlistXml({ ...node, id: 'joseph', role: 'tier2-replica', allowInternalDisk: true, dataDir: undefined });
  assert.match(internalPlist, /<string>--allow-internal-disk<\/string>/);
  assert.match(internalPlist, /<string>\/Users\/node\/Library\/Application Support\/yataverse-lan\/blocks<\/string>/);

  const loopPlist = buildFleetLoopPlistXml({
    controllerDir: '/Users/test/.local/share/yataverse-fleet-controller',
    configPath: '/Users/test/.config/yataverse/fleet-nodes.json',
    interval: 60,
    homeDir: '/Users/test',
  });
  assert.match(loopPlist, /<string>network\.awai\.fleet-toc-dbr-loop<\/string>/);
  assert.match(loopPlist, /<key>StartInterval<\/key>\s*<integer>60<\/integer>/);
  assert.match(loopPlist, /<string>--record-osdk<\/string>/);
  assert.match(loopPlist, /<string>--auto-rebalance<\/string>/);
  assert.match(loopPlist, /yataverse-fleet-toc-loop\.log/);
});

test('assertSafeChmodRmPath rejects unsafe roots and chmod-rm removes 0555 read-only trees cleanly', async () => {
  const unsafe = [
    '',
    'relative/path',
    '/',
    '/Users',
    '/Users/node',
    os.homedir(),
    '/System/Library/CoreServices',
    '/Applications/Utilities/Terminal.app',
    '/etc/hosts',
    '/usr/local/bin',
    '/var/log',
    '/tmp',
    '/Users/node/../node',
    '/Users/onlytwo',
  ];
  for (const p of unsafe) {
    assert.throws(() => assertSafeChmodRmPath(p), /Unsafe chmod-rm path/, `should reject ${p}`);
  }

  // Create a read-only Go-cache-like 0555 directory + 0444 file under verifyScratchDir (depth >= 3)
  const dir = await makeSafeTestDir('ro-clean-');
  const roSub = path.join(dir, 'pkg', 'mod', 'readonly dir');
  const roFile = path.join(roSub, 'file.go');
  await fsp.mkdir(roSub, { recursive: true });
  await fsp.writeFile(roFile, 'package readonly\n');
  await fsp.chmod(roFile, 0o444);
  await fsp.chmod(roSub, 0o555);

  const res = await executeRemoteOp({ op: 'chmod-rm', path: dir });
  assert.equal(res.ok, true);
  assert.equal((res as { removed: boolean }).removed, true);
  assert.equal(fs.existsSync(dir), false);
});

test('parseSwapUsageText and remote-exec CLI handle JSON stdin/stdout ops cleanly', async () => {
  const parsed = parseSwapUsageText('total = 2048.00M  used = 512.50M  free = 1535.50M  (encrypted)');
  assert.equal(parsed.totalMib, 2048);
  assert.equal(parsed.usedMib, 512.5);
  assert.equal(parsed.freeMib, 1535.5);

  const dir = await makeSafeTestDir('remote-exec-cli-');
  const fileWithSpaces = path.join(dir, 'folder with spaces', 'hello.txt');
  try {
    const runCli = (req: RemoteExecRequest) =>
      new Promise<RemoteExecResult>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ['scripts/fleet-osdk-ops.mts', 'remote-exec'],
          { stdio: ['pipe', 'pipe', 'pipe'], shell: false },
        );
        let out = '';
        let err = '';
        child.stdout.on('data', (d) => { out += String(d); });
        child.stderr.on('data', (d) => { err += String(d); });
        child.once('error', reject);
        child.once('close', (code) => {
          if (code !== 0) reject(new Error(`exit=${code}: ${err}`));
          else resolve(JSON.parse(out.trim()) as RemoteExecResult);
        });
        child.stdin.end(JSON.stringify(req) + '\n');
      });

    const w = await runCli({ op: 'write-file', path: fileWithSpaces, content: 'hello spaces\n', mode: 0o600 });
    assert.equal(w.ok, true);
    const insp = await runCli({ op: 'path-inspect', path: path.dirname(fileWithSpaces) });
    assert.equal(insp.ok, true);
    assert.equal((insp as { exists: boolean }).exists, true);
    assert.equal((insp as { openCount: number }).openCount, 0);
  } finally {
    await executeRemoteOp({ op: 'chmod-rm', path: dir });
  }
});

test('deploy, offload (early-stop, lsof>0 skip, deep-verify fail-closed, 0555 + spaces reclaim), record-catalog, install-loop, verify-3plane, and snapshot all validate & apply against real compiled OSDK models', async () => {
  const osdk = await startCompiledOsdkServer();
  const root = await makeSafeTestDir('ops-e2e-');
  const tokenFile = path.join(root, 'lan.token');
  await fsp.writeFile(tokenFile, LAN_TOKEN + '\n', { mode: 0o600 });

  const makeStatfs = (freeGib: number) => () => ({
    bsize: 4096,
    blocks: Math.floor((250 * GIB) / 4096),
    bavail: Math.floor((freeGib * GIB) / 4096),
  });
  const sysMetrics = () => ({
    ramTotalGb: 16,
    ramWiredGb: 8.5,
    ramSwapUsedMb: 64,
    cpuCores: 10,
    load1m: 1.0,
  });

  const n1 = await createLanNodeServer({
    nodeId: 'vault-1',
    role: 'tier1-vault',
    bind: '127.0.0.1',
    port: 0,
    dataDir: path.join(root, 'n1'),
    allowInternalDisk: true,
    tokenFile,
    quotaGib: 50,
    safetyFloorGib: 25,
    statfsOverride: makeStatfs(180),
    systemMetricsOverride: sysMetrics,
  });
  const n2 = await createLanNodeServer({
    nodeId: 'mini-a',
    role: 'tier2-replica',
    bind: '127.0.0.1',
    port: 0,
    dataDir: path.join(root, 'n2'),
    allowInternalDisk: true,
    tokenFile,
    quotaGib: 50,
    safetyFloorGib: 25,
    statfsOverride: makeStatfs(140),
    systemMetricsOverride: sysMetrics,
  });

  const config: FleetConfig = {
    tokenFile,
    nodes: [
      { id: 'vault-1', sshHost: 'vault-1', lanIp: '127.0.0.1', port: n1.port, role: 'tier1-vault', quotaGib: 50, safetyFloorGib: 25, enabled: true },
      { id: 'mini-a', sshHost: 'mini-a', lanIp: '127.0.0.1', port: n2.port, role: 'tier2-replica', quotaGib: 50, safetyFloorGib: 25, enabled: true },
    ],
  };
  const configPath = path.join(root, 'fleet-nodes.json');
  await fsp.writeFile(configPath, JSON.stringify(config, null, 2));

  // Mock Qwen4 router + public rail HTTP server
  let qwen4Requests = 0;
  const qwenServer = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, model: 'qwen4-35b-a3b', ready_nodes: 8, pool: { max_concurrent: 4, in_flight: 1, queued: 0 } }));
      return;
    }
    if (req.url?.startsWith('/ready')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ready: true }));
      return;
    }
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      qwen4Requests++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: `chat-${qwen4Requests}`, choices: [{ message: { content: 'OK' } }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => qwenServer.listen(0, '127.0.0.1', resolve));
  const qwenUrl = `http://127.0.0.1:${(qwenServer.address() as AddressInfo).port}`;

  try {
    // 1. deploy (mocked SSH sync + launchd-deploy, real LAN /metrics poll, real OSDK recording)
    const deployedPlists: string[] = [];
    const deployRes = await deployFleetNodes({
      config,
      configDir: root,
      runtimeDir: process.cwd(),
      osdkUrl: osdk.url,
      osdkToken: OSDK_TOKEN,
      recordOsdk: true,
      pollTimeoutMs: 5000,
      syncRuntimeFn: async () => {},
      remoteExecFn: async (_host, req) => {
        if (req.op === 'launchd-deploy') {
          deployedPlists.push(req.plistXml);
          return { ok: true, op: 'launchd-deploy', label: req.label, plistPath: '/Users/node/Library/LaunchAgents/network.awai.yataverse.lan-storage.plist', domain: 'gui/501', reloaded: true };
        }
        throw new Error(`unexpected op ${req.op}`);
      },
    });
    assert.equal(deployRes.ok, true);
    assert.equal(deployRes.nodes.length, 2);
    assert.equal(deployRes.osdkRecorded, true);
    assert.equal(deployedPlists.length, 2);

    // 2. offload: test early-stop, lsof>0 skip, deep-verify fail-closed, AND full 0555 + spaces reclaim
    const catalogDir = path.join(root, 'catalog');

    // 2a. Early stop when freeGib >= stopAtFreeGib
    const earlyStopDir = path.join(root, 'early-stop-dir');
    await fsp.mkdir(earlyStopDir, { recursive: true });
    await fsp.writeFile(path.join(earlyStopDir, 'keep.txt'), 'must remain');
    const earlyRes = await runOffloadTargets({
      targets: [{ name: 'early-item', host: 'local', path: earlyStopDir }],
      config,
      configDir: root,
      catalogDir,
      stopAtFreeGib: 50,
      remoteExecFn: async (_host, req) => {
        if (req.op === 'df-free') {
          return { ok: true, op: 'df-free', path: '/', freeGib: 60, totalGib: 250, usedPct: 76, availableBytes: 60 * GIB };
        }
        return executeRemoteOp(req);
      },
    });
    assert.equal(earlyRes.stoppedEarly, true);
    assert.equal(earlyRes.outcomes[0].status, 'skipped-stop-threshold');
    assert.equal(fs.existsSync(earlyStopDir), true, 'early-stopped target must remain untouched');

    // 2b. lsof openCount > 0 skip
    const busyDir = path.join(root, 'busy-dir');
    await fsp.mkdir(busyDir, { recursive: true });
    await fsp.writeFile(path.join(busyDir, 'active.lock'), 'locked');
    const busyRes = await runOffloadTargets({
      targets: [{ name: 'busy-item', host: 'local', path: busyDir, requireLsofZero: true }],
      config,
      configDir: root,
      catalogDir,
      remoteExecFn: async (_host, req) => {
        if (req.op === 'df-free') {
          return { ok: true, op: 'df-free', path: '/', freeGib: 20, totalGib: 250, usedPct: 92, availableBytes: 20 * GIB };
        }
        if (req.op === 'path-inspect') {
          return { ok: true, op: 'path-inspect', path: req.path, exists: true, isDirectory: true, hasGit: false, openCount: 3, sample: ['node 123'], bytes: 4096 };
        }
        return executeRemoteOp(req);
      },
    });
    assert.equal(busyRes.outcomes[0].status, 'skipped-open-files');
    assert.equal(fs.existsSync(busyDir), true, 'open-file target must never be deleted');

    // 2c. Deep-verify fail-closed gate: must NEVER delete if verification fails
    const failClosedDir = path.join(root, 'fail-closed-dir');
    await fsp.mkdir(failClosedDir, { recursive: true });
    await fsp.writeFile(path.join(failClosedDir, 'precious.txt'), 'do not lose');
    const fcRes = await runOffloadTargets({
      targets: [{ name: 'fc-item', host: 'local', path: failClosedDir }],
      config,
      configDir: root,
      catalogDir,
      rf: 2,
      chunkSize: 65536,
      remoteExecFn: async (_host, req) => {
        if (req.op === 'df-free') {
          return { ok: true, op: 'df-free', path: '/', freeGib: 20, totalGib: 250, usedPct: 92, availableBytes: 20 * GIB };
        }
        return executeRemoteOp(req);
      },
      verifyManifestFn: async () => ({
        ok: false,
        rfRequired: 2,
        deep: true,
        rootCid: 'fake',
        totalBlocksChecked: 2,
        minReplicaCount: 1,
        underReplicated: [{ cid: 'fake', replicas: ['vault-1'] }],
        corrupted: [],
        onlineNodes: ['vault-1'],
      }),
    });
    assert.equal(fcRes.ok, false);
    assert.equal(fcRes.outcomes[0].status, 'failed');
    assert.equal(fcRes.outcomes[0].deleted, false);
    assert.equal(fs.existsSync(failClosedDir), true, 'fail-closed gate must preserve source on verify failure');

    // 2d. Full offload happy path: directory WITH spaces AND 0555 read-only Go cache subdir -> RF=2 archive + deep verify + OSDK record + reclaim!
    const coldDir = path.join(root, 'cold cache with spaces');
    const roPkg = path.join(coldDir, 'go', 'mod', 'ro-pkg');
    await fsp.mkdir(roPkg, { recursive: true });
    await fsp.writeFile(path.join(roPkg, 'mod.go'), 'package mod\n');
    await fsp.chmod(path.join(roPkg, 'mod.go'), 0o444);
    await fsp.chmod(roPkg, 0o555);

    const offloadRes = await runOffloadTargets({
      targets: [{ name: 'cold-go-cache', host: 'local', path: coldDir, category: 'go-mod-cache' }],
      config,
      configDir: root,
      catalogDir,
      rf: 2,
      chunkSize: 65536,
      osdkUrl: osdk.url,
      osdkToken: OSDK_TOKEN,
      recordOsdk: true,
      remoteExecFn: async (_host, req) => {
        if (req.op === 'df-free') {
          return { ok: true, op: 'df-free', path: '/', freeGib: 30, totalGib: 250, usedPct: 88, availableBytes: 30 * GIB };
        }
        return executeRemoteOp(req);
      },
    });
    assert.equal(offloadRes.ok, true);
    assert.equal(offloadRes.outcomes[0].status, 'offloaded');
    assert.equal(offloadRes.outcomes[0].deleted, true);
    assert.equal(offloadRes.outcomes[0].verifiedRf, 2);
    assert.equal(fs.existsSync(coldDir), false, 'reclaimed 0555 directory should be removed');
    assert.equal(fs.existsSync(`${coldDir}.yataverse-manifest.json`), true, 'sidecar manifest must exist');
    const catalogManifest = path.join(catalogDir, 'cold-go-cache.yataverse-manifest.json');
    assert.equal(fs.existsSync(catalogManifest), true, 'catalog manifest must exist');

    // 3. record-catalog: first manifest is already in OSDK (alreadyPresent=1), add a second manifest (recorded=1), ignore non-manifest JSON
    const secondDir = path.join(root, 'second-dir');
    await fsp.mkdir(secondDir, { recursive: true });
    await fsp.writeFile(path.join(secondDir, 'note.txt'), 'second archive');
    await packDirToFleet({
      dirPath: secondDir,
      name: 'second-archive',
      config,
      configDir: root,
      rf: 2,
      chunkSize: 65536,
      manifestOut: path.join(catalogDir, 'second-archive.yataverse-manifest.json'),
    });
    await fsp.writeFile(path.join(catalogDir, 'ignore-me.json'), '{"not":"a manifest"}');

    const catRes = await recordCatalogToOsdk({
      catalogDir,
      osdkUrl: osdk.url,
      osdkToken: OSDK_TOKEN,
      recordOsdk: true,
    });
    assert.equal(catRes.ok, true);
    assert.equal(catRes.scanned, 3); // fc-item, cold-go-cache, second-archive
    assert.equal(catRes.alreadyPresent, 1); // cold-go-cache already recorded in step 2d
    assert.equal(catRes.recorded, 2); // fc-item + second-archive newly recorded

    // 4. install-loop: copies all runtime files, deploys plist, verifies first tick, records OSDK receipt
    const controllerDir = path.join(root, 'controller');
    const fakeHome = path.join(root, 'fake-home');
    const installRes = await installFleetTocLoop({
      configPath,
      controllerDir,
      sourceDir: process.cwd(),
      interval: 60,
      osdkUrl: osdk.url,
      osdkToken: OSDK_TOKEN,
      recordOsdk: true,
      homeDir: fakeHome,
      launchdDeployFn: async (req) => ({
        ok: true,
        op: 'launchd-deploy',
        label: req.label,
        plistPath: req.plistPath!,
        domain: 'gui/501',
        reloaded: true,
      }),
      runFirstTickFn: async () => ({ evaluation: { primaryDrum: { kind: 'healthy-balanced' } } }),
    });
    assert.equal(installRes.ok, true);
    assert.equal(installRes.copiedFiles, 17);
    assert.equal(installRes.osdkRecorded, true);
    assert.equal(fs.existsSync(path.join(controllerDir, 'scripts', 'fleet-toc-loop.mts')), true);

    // 5. verify-3plane: happy path + swap-delta guard breach
    let swapStep = 0;
    const v3Ok = await verifyThreePlanes({
      config,
      configDir: root,
      restoreManifestPath: catalogManifest,
      dispatchNodes: 2,
      qwen4Concurrency: 4,
      qwen4Router: qwenUrl,
      qwen4Public: qwenUrl,
      osdkUrl: osdk.url,
      osdkToken: OSDK_TOKEN,
      recordOsdk: true,
      remoteExecFn: async () => ({
        ok: true,
        op: 'swap-stats',
        usedMib: 100 + (swapStep++ >= 2 ? 16 : 0),
        totalMib: 2048,
        freeMib: 1900,
      }),
      dispatchFn: async (p) => ({
        ok: true,
        cmd: p.cmd,
        plan: { kind: 'cpu-job', requestedCount: 2, ramGb: 1.5, diskGb: 1, admitted: [], excluded: [], warnings: [], primaryDrum: 'healthy-balanced' },
        results: [
          { nodeId: 'vault-1', sshHost: 'vault-1', exitCode: 0, timedOut: false, durationMs: 12, stdout: 'vault-1\narm64\n', stderr: '', preMetrics: null, postMetrics: null },
        ],
      }),
    });
    assert.equal(v3Ok.ok, true);
    assert.equal(v3Ok.storagePlane.ok, true);
    assert.equal(v3Ok.storagePlane.tarValid, true);
    assert.equal(v3Ok.computePlane.ok, true);
    assert.equal(v3Ok.inferencePlane.ok, true);
    assert.equal(v3Ok.inferencePlane.completionsOk, 4);
    assert.equal(v3Ok.swapGuard.ok, true);
    assert.equal(v3Ok.osdkRecorded, true);

    // Swap delta guard failure (> 128 MiB jump)
    let spikeCall = 0;
    const v3Spike = await verifyThreePlanes({
      config,
      configDir: root,
      restoreManifestPath: catalogManifest,
      dispatchNodes: 2,
      qwen4Concurrency: 2,
      qwen4Router: qwenUrl,
      qwen4Public: qwenUrl,
      recordOsdk: false,
      remoteExecFn: async () => ({
        ok: true,
        op: 'swap-stats',
        usedMib: spikeCall++ < 2 ? 100 : 350, // +250 MiB > 128 MiB
        totalMib: 2048,
        freeMib: 1698,
      }),
      dispatchFn: async (p) => ({
        ok: true,
        cmd: p.cmd,
        plan: { kind: 'cpu-job', requestedCount: 2, ramGb: 1.5, diskGb: 1, admitted: [], excluded: [], warnings: [], primaryDrum: 'healthy-balanced' },
        results: [
          { nodeId: 'vault-1', sshHost: 'vault-1', exitCode: 0, timedOut: false, durationMs: 10, stdout: 'ok', stderr: '', preMetrics: null, postMetrics: null },
        ],
      }),
    });
    assert.equal(v3Spike.swapGuard.ok, false);
    assert.equal(v3Spike.swapGuard.maxSwapDeltaMib, 250);
    assert.equal(v3Spike.ok, false);

    // 6. snapshot: captures 9-host-style snapshot, writes --out atomically, records mac-resource-control snapshot
    const snapOut = path.join(root, 'snapshot.json');
    const snapRes = await captureFleetSnapshot({
      config,
      configDir: root,
      outPath: snapOut,
      qwen4Router: qwenUrl,
      qwen4Public: qwenUrl,
      osdkUrl: osdk.url,
      osdkToken: OSDK_TOKEN,
      recordOsdk: true,
      remoteExecFn: async (_host, req) => {
        if (req.op === 'df-free') {
          return { ok: true, op: 'df-free', path: '/', freeGib: 120, totalGib: 250, usedPct: 52, availableBytes: 120 * GIB };
        }
        return { ok: true, op: 'swap-stats', usedMib: 64, totalMib: 2048, freeMib: 1984 };
      },
      probeFleetFn: async (): Promise<NodeProbeResult[]> => [
        {
          node: config.nodes[0],
          baseUrl: `http://127.0.0.1:${n1.port}`,
          online: true,
          latencyMs: 2,
          metrics: {
            ok: true, nodeId: 'vault-1', role: 'tier1-vault', mountPoint: '/', fsType: 'apfs',
            diskTotalBytes: 250 * GIB, diskFreeBytes: 180 * GIB, diskFreeGib: 180, safetyFloorGib: 25,
            quotaBytes: 50 * GIB, quotaGib: 50, usedBytes: 1024, availableQuotaBytes: 50 * GIB - 1024,
            blockCount: 2, pinnedCount: 2, ramRssMb: 42, ramTotalGb: 16, ramWiredGb: 8.5, ramSwapUsedMb: 64,
            cpuCores: 10, load1m: 1.0, lastScrubAt: null, lastScrubErrors: 0, acceptingWrites: true,
          } as LanNodeMetrics,
          error: null,
        },
        {
          node: config.nodes[1],
          baseUrl: `http://127.0.0.1:${n2.port}`,
          online: true,
          latencyMs: 2,
          metrics: {
            ok: true, nodeId: 'mini-a', role: 'tier2-replica', mountPoint: '/', fsType: 'apfs',
            diskTotalBytes: 250 * GIB, diskFreeBytes: 140 * GIB, diskFreeGib: 140, safetyFloorGib: 25,
            quotaBytes: 50 * GIB, quotaGib: 50, usedBytes: 1024, availableQuotaBytes: 50 * GIB - 1024,
            blockCount: 2, pinnedCount: 2, ramRssMb: 42, ramTotalGb: 16, ramWiredGb: 8.5, ramSwapUsedMb: 64,
            cpuCores: 10, load1m: 1.0, lastScrubAt: null, lastScrubErrors: 0, acceptingWrites: true,
          } as LanNodeMetrics,
          error: null,
        },
      ],
    });
    assert.equal(snapRes.osdkRecorded, true);
    assert.equal(fs.existsSync(snapOut), true);
    assert.equal(snapRes.nodes.length, 2);

    // Confirm EVERY required compiled OSDK action was validated & applied cleanly!
    for (const expectedAction of [
      'storage-worktree/record-relocation-archive',
      'storage-worktree/execute-safe-storage-reclaim',
      'mac-resource-control/kanji.macresource.create-disk-reclaim-plan',
      'mac-resource-control/kanji.macresource.create-control-execution-receipt',
      'mac-resource-control/kanji.macresource.create-resource-control-snapshot',
      'awai-toc-tps/create-measurement-run',
      'awai-toc-tps/create-resilience-guard',
    ]) {
      assert.ok(
        osdk.applied.includes(expectedAction),
        `expected OSDK action ${expectedAction} to be validated & applied; applied=${JSON.stringify(osdk.applied)}`,
      );
    }
  } finally {
    await new Promise<void>((resolve) => qwenServer.close(() => resolve()));
    await n1.close();
    await n2.close();
    await osdk.close();
    await executeRemoteOp({ op: 'chmod-rm', path: root });
  }
});

test('deployLaunchdPlist skips kickstart -k when RunAtLoad job is already state=running after bootstrap, and uses non-killing kickstart fallback for non-RunAtLoad jobs', async () => {
  assert.equal(isLaunchctlPrintActive('  state = running\n'), true);
  assert.equal(isLaunchctlPrintActive('  active count = 1\n'), true);
  assert.equal(isLaunchctlPrintActive('  pid = 4812\n'), true);
  assert.equal(isLaunchctlPrintActive('  state = not running\n  active count = 0\n'), false);

  const root = await makeSafeTestDir('launchd-race-');
  const plistPath = path.join(root, 'Library', 'LaunchAgents', 'network.awai.yataverse.lan-storage.plist');
  const plistXml = buildLanStoragePlistXml({
    id: 'joseph',
    sshHost: 'joseph',
    lanIp: '10.10.10.12',
    port: 8789,
    role: 'tier2-replica',
    quotaGib: 120,
    safetyFloorGib: 25,
    enabled: true,
    allowInternalDisk: true,
  }).replaceAll('/Users/node/Library/Logs', path.join(root, 'Logs'));

  try {
    // Case 1: RunAtLoad=true — after bootstrap, launchctl print immediately reports state = running.
    // Must NOT invoke kickstart or kickstart -k.
    const callsRunAtLoad: Array<{ file: string; args: string[] }> = [];
    let bootstrapped = false;
    const res1 = await deployLaunchdPlist(
      { op: 'launchd-deploy', label: 'network.awai.yataverse.lan-storage', plistXml, plistPath },
      {
        uid: 501,
        sleepFn: async () => {},
        execCmd: async (file, args) => {
          callsRunAtLoad.push({ file, args });
          if (file === '/usr/bin/plutil') return { stdout: 'OK\n', stderr: '' };
          if (args[0] === 'bootout') return { stdout: '', stderr: '' };
          if (args[0] === 'bootstrap') {
            bootstrapped = true;
            return { stdout: '', stderr: '' };
          }
          if (args[0] === 'print') {
            if (!bootstrapped) throw new Error('Could not find service');
            return { stdout: 'gui/501/network.awai.yataverse.lan-storage = {\n  state = running\n  pid = 9999\n}\n', stderr: '' };
          }
          throw new Error(`Unexpected launchctl command: ${args.join(' ')}`);
        },
      },
    );
    assert.equal(res1.ok, true);
    assert.equal(res1.reloaded, true);
    assert.equal(
      callsRunAtLoad.some((c) => c.args[0] === 'kickstart'),
      false,
      'must NOT call kickstart when launchctl print already shows state = running',
    );

    // Case 2: Non-RunAtLoad job — print shows not running until kickstart (WITHOUT -k) is called.
    const callsKick: Array<{ file: string; args: string[] }> = [];
    let bootstrapped2 = false;
    let kicked2 = false;
    const res2 = await deployLaunchdPlist(
      { op: 'launchd-deploy', label: 'network.awai.yataverse.lan-storage', plistXml, plistPath },
      {
        uid: 501,
        activePollTimeoutMs: 10,
        sleepFn: async () => new Promise((r) => setTimeout(r, 5)),
        execCmd: async (file, args) => {
          callsKick.push({ file, args });
          if (file === '/usr/bin/plutil') return { stdout: 'OK\n', stderr: '' };
          if (args[0] === 'bootout') return { stdout: '', stderr: '' };
          if (args[0] === 'bootstrap') {
            bootstrapped2 = true;
            return { stdout: '', stderr: '' };
          }
          if (args[0] === 'print') {
            if (!bootstrapped2) throw new Error('Could not find service');
            return {
              stdout: kicked2 ? '  active count = 1\n' : '  state = not running\n  active count = 0\n',
              stderr: '',
            };
          }
          if (args[0] === 'kickstart') {
            assert.equal(args.includes('-k'), false, 'must call kickstart WITHOUT -k');
            kicked2 = true;
            // Simulate benign kickstart exit 1 even though job became active
            throw new Error('launchctl kickstart exited 1');
          }
          return { stdout: '', stderr: '' };
        },
      },
    );
    assert.equal(res2.ok, true);
    assert.equal(res2.reloaded, true);
    assert.ok(callsKick.some((c) => c.args[0] === 'kickstart' && !c.args.includes('-k')));
  } finally {
    await executeRemoteOp({ op: 'chmod-rm', path: root });
  }
});

test('verifyThreePlanes extracts live Qwen4 readyNodes from /ready models & /health pool.max_concurrent and fails when < 8', async () => {
  // Unit checks on extractQwen4ReadyNodes precedence
  assert.equal(
    extractQwen4ReadyNodes({
      modelName: 'qwen4-35b-a3b',
      hBody: { ok: true, pool: { max_concurrent: 8, in_flight: 1, queued: 0 } },
      pBody: {
        inference: { 'request-capacity': { configured: 8 } },
        models: { 'qwen4-35b-a3b': { ready: 8, free: 7, busy: 1 } },
      },
    }),
    8,
  );
  assert.equal(
    extractQwen4ReadyNodes({
      modelName: 'qwen4-35b-a3b',
      hBody: { ok: true, pool: { max_concurrent: 8, in_flight: 0, queued: 0 } },
      pBody: null,
    }),
    8,
  );

  const root = await makeSafeTestDir('qwen4-ready-');
  const tokenFile = path.join(root, 'lan.token');
  await fsp.writeFile(tokenFile, LAN_TOKEN + '\n', { mode: 0o600 });

  const makeStatfs = (freeGib: number) => () => ({
    bsize: 4096,
    blocks: Math.floor((250 * GIB) / 4096),
    bavail: Math.floor((freeGib * GIB) / 4096),
  });
  const sysMetrics = () => ({
    ramTotalGb: 16,
    ramWiredGb: 8.5,
    ramSwapUsedMb: 64,
    cpuCores: 10,
    load1m: 1.0,
  });

  const n1 = await createLanNodeServer({
    nodeId: 'q-v1',
    role: 'tier1-vault',
    bind: '127.0.0.1',
    port: 0,
    dataDir: path.join(root, 'n1'),
    allowInternalDisk: true,
    tokenFile,
    quotaGib: 50,
    safetyFloorGib: 25,
    statfsOverride: makeStatfs(180),
    systemMetricsOverride: sysMetrics,
  });
  const n2 = await createLanNodeServer({
    nodeId: 'q-m1',
    role: 'tier2-replica',
    bind: '127.0.0.1',
    port: 0,
    dataDir: path.join(root, 'n2'),
    allowInternalDisk: true,
    tokenFile,
    quotaGib: 50,
    safetyFloorGib: 25,
    statfsOverride: makeStatfs(140),
    systemMetricsOverride: sysMetrics,
  });

  const config: FleetConfig = {
    tokenFile,
    nodes: [
      { id: 'q-v1', sshHost: 'q-v1', lanIp: '127.0.0.1', port: n1.port, role: 'tier1-vault', quotaGib: 50, safetyFloorGib: 25, enabled: true },
      { id: 'q-m1', sshHost: 'q-m1', lanIp: '127.0.0.1', port: n2.port, role: 'tier2-replica', quotaGib: 50, safetyFloorGib: 25, enabled: true },
    ],
  };

  let readyCount = 8;
  const liveLikeQwen = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, pool: { max_concurrent: readyCount, in_flight: 1, queued: 0 } }));
      return;
    }
    if (req.url?.startsWith('/ready')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          inference: { 'request-capacity': { configured: readyCount } },
          models: { 'qwen4-35b-a3b': { ready: readyCount, free: readyCount, busy: 0 } },
        }),
      );
      return;
    }
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => liveLikeQwen.listen(0, '127.0.0.1', resolve));
  const qwenUrl = `http://127.0.0.1:${(liveLikeQwen.address() as AddressInfo).port}`;

  try {
    const sampleDir = path.join(root, 'sample-dir');
    await fsp.mkdir(sampleDir, { recursive: true });
    await fsp.writeFile(path.join(sampleDir, 'hello.txt'), 'verify 3plane live qwen4 payload\n');
    const manifestPath = path.join(root, 'sample.yataverse-manifest.json');
    await packDirToFleet({
      dirPath: sampleDir,
      name: 'qwen-verify',
      config,
      configDir: root,
      rf: 2,
      chunkSize: 65536,
      manifestOut: manifestPath,
    });

    const mockSwap = async (): Promise<RemoteExecResult> => ({
      ok: true,
      op: 'swap-stats',
      usedMib: 64,
      totalMib: 2048,
      freeMib: 1984,
    });
    const mockDispatch = async (p: { cmd: string }) => ({
      ok: true,
      cmd: p.cmd,
      plan: { kind: 'cpu-job' as const, requestedCount: 2, ramGb: 1.5, diskGb: 1, admitted: [], excluded: [], warnings: [], primaryDrum: 'healthy-balanced' as const },
      results: [{ nodeId: 'q-v1', sshHost: 'q-v1', exitCode: 0, timedOut: false, durationMs: 5, stdout: 'ok', stderr: '', preMetrics: null, postMetrics: null }],
    });

    // 8/8 ready -> ok === true, readyNodes === 8, and scrubTimeoutMs defaults to 300_000
    readyCount = 8;
    const observedScrubTimeouts: Array<number | undefined> = [];
    const passRes = await verifyThreePlanes({
      config,
      configDir: root,
      restoreManifestPath: manifestPath,
      dispatchNodes: 2,
      qwen4Concurrency: 2,
      qwen4Router: qwenUrl,
      qwen4Public: qwenUrl,
      recordOsdk: false,
      remoteExecFn: mockSwap,
      dispatchFn: mockDispatch,
      scrubFn: async (p) => {
        observedScrubTimeouts.push(p.scrubTimeoutMs);
        return {
          ok: true,
          rfTarget: p.rf ?? 2,
          repair: Boolean(p.repair),
          scrubResults: [{ nodeId: 'q-v1', online: true, checked: 1, okCount: 1, corrupted: [] }],
          totalUniqueCids: 1,
          underReplicatedBefore: 0,
          repaired: [],
          remainingUnderReplicated: [],
        };
      },
    });
    assert.equal(passRes.inferencePlane.readyNodes, 8);
    assert.equal(passRes.inferencePlane.ok, true);
    assert.equal(passRes.ok, true);
    assert.deepEqual(observedScrubTimeouts, [300_000]);

    // 6/8 ready (< 8) -> ok === false, readyNodes === 6, and custom scrubTimeoutMs is forwarded
    readyCount = 6;
    const degradedRes = await verifyThreePlanes({
      config,
      configDir: root,
      restoreManifestPath: manifestPath,
      dispatchNodes: 2,
      qwen4Concurrency: 2,
      qwen4Router: qwenUrl,
      qwen4Public: qwenUrl,
      scrubTimeoutMs: 420_000,
      recordOsdk: false,
      remoteExecFn: mockSwap,
      dispatchFn: mockDispatch,
      scrubFn: async (p) => {
        observedScrubTimeouts.push(p.scrubTimeoutMs);
        return {
          ok: true,
          rfTarget: p.rf ?? 2,
          repair: Boolean(p.repair),
          scrubResults: [{ nodeId: 'q-v1', online: true, checked: 1, okCount: 1, corrupted: [] }],
          totalUniqueCids: 1,
          underReplicatedBefore: 0,
          repaired: [],
          remainingUnderReplicated: [],
        };
      },
    });
    assert.equal(degradedRes.inferencePlane.readyNodes, 6);
    assert.equal(degradedRes.inferencePlane.ok, false);
    assert.equal(degradedRes.ok, false);
    assert.deepEqual(observedScrubTimeouts, [300_000, 420_000]);
  } finally {
    await new Promise<void>((resolve) => liveLikeQwen.close(() => resolve()));
    await n1.close();
    await n2.close();
    await executeRemoteOp({ op: 'chmod-rm', path: root });
  }
});
