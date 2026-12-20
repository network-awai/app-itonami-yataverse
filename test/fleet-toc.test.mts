import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { LanNodeMetrics } from '../src/lan-node.mts';
import type { FleetNodeConfig, NodeProbeResult } from '../src/fleet-storage.mts';
import {
  dispatchFleetCommand,
  evaluateFleetToc,
  planFleetPlacement,
  probeQwen4Pool,
  recordEvaluationToOsdk,
  runFleetTocTick,
  type LocalHostSnapshot,
  type Qwen4PoolHealth,
} from '../src/fleet-toc.mts';
import { createLanNodeServer } from '../src/lan-node.mts';
import type { OntologyModel } from '../src/osdk/model.mts';
import { OntologyStore } from '../src/osdk/store.mts';
import { planEdits, validateAction } from '../src/osdk/actions.mts';

const GIB = 1024 ** 3;

function mockProbe(opts: {
  id: string;
  role: 'tier1-vault' | 'tier2-replica';
  online?: boolean;
  diskFreeGib?: number;
  safetyFloorGib?: number;
  quotaGib?: number;
  usedGib?: number;
  ramTotalGb?: number;
  ramWiredGb?: number;
  ramSwapUsedMb?: number;
  cpuCores?: number;
  load1m?: number;
}): NodeProbeResult {
  const node: FleetNodeConfig = {
    id: opts.id,
    sshHost: opts.id,
    lanIp: '10.10.10.20',
    port: 8789,
    role: opts.role,
    quotaGib: opts.quotaGib ?? 100,
    safetyFloorGib: opts.safetyFloorGib ?? 25,
    enabled: true,
  };
  if (opts.online === false) {
    return {
      node,
      baseUrl: `http://${node.lanIp}:${node.port}`,
      online: false,
      latencyMs: 3000,
      metrics: null,
      error: 'timeout',
    };
  }
  const diskFreeGib = opts.diskFreeGib ?? 100;
  const safetyFloorGib = opts.safetyFloorGib ?? 25;
  const quotaGib = opts.quotaGib ?? 100;
  const usedBytes = Math.floor((opts.usedGib ?? 5) * GIB);
  const quotaBytes = Math.floor(quotaGib * GIB);
  const metrics: LanNodeMetrics = {
    ok: true,
    nodeId: opts.id,
    role: opts.role,
    mountPoint: '/',
    fsType: 'apfs',
    diskTotalBytes: 256 * GIB,
    diskFreeBytes: Math.floor(diskFreeGib * GIB),
    diskFreeGib,
    safetyFloorGib,
    quotaBytes,
    quotaGib,
    usedBytes,
    availableQuotaBytes: Math.max(0, quotaBytes - usedBytes),
    blockCount: 10,
    pinnedCount: 10,
    ramRssMb: 48,
    ramTotalGb: opts.ramTotalGb ?? 16,
    ramWiredGb: opts.ramWiredGb ?? 9.5,
    ramSwapUsedMb: opts.ramSwapUsedMb ?? 128,
    cpuCores: opts.cpuCores ?? 10,
    load1m: opts.load1m ?? 1.2,
    lastScrubAt: null,
    lastScrubErrors: 0,
    acceptingWrites: diskFreeGib > safetyFloorGib && usedBytes < quotaBytes,
  };
  return {
    node,
    baseUrl: `http://${node.lanIp}:${node.port}`,
    online: true,
    latencyMs: 5,
    metrics,
    error: null,
  };
}

const HEALTHY_21MBP: LocalHostSnapshot = {
  hostId: '21mbp',
  cpuCores: 16,
  load1m: 2.4,
  load5m: 2.2,
  load15m: 2.0,
  loadPerCore: 0.15,
  ramTotalGb: 64,
  ramWiredGb: 18,
  ramSwapUsedMb: 256,
  rootTotalGib: 926,
  rootUsedGib: 800,
  rootFreeGib: 126,
  rootUsedPct: 86.4,
  extremeSsdFreeGib: 500,
  worktreeCount: 18,
  diskBufferZone: 'green',
};

const HEALTHY_QWEN4: Qwen4PoolHealth = {
  localGatewayOk: true,
  localGatewayStatus: 200,
  localGatewayBusySlots: 1,
  localGatewayTotalSlots: 6,
  publicRailReady: true,
  publicRailStatus: 200,
  saturated: false,
  summary: 'localGateway=ok(200) publicRail=ready(200)',
};

test('TOC DBR caps 16 GiB Mac mini RAM headroom: excludes judah (QEMU wired) and jacob (high swap) while admitting joseph and zebulun', () => {
  const probes: NodeProbeResult[] = [
    // judah: QEMU wired 12.6 GiB -> headroom = 16 - 12.6 - 2.5 = 0.9 < 2.0 -> excluded
    mockProbe({ id: 'judah', role: 'tier2-replica', ramTotalGb: 16, ramWiredGb: 12.6, ramSwapUsedMb: 256, load1m: 1.5, diskFreeGib: 120 }),
    // jacob: high swap 2400 MiB (>= 1024 MiB) -> excluded from CPU dispatch
    mockProbe({ id: 'jacob', role: 'tier1-vault', ramTotalGb: 16, ramWiredGb: 9.0, ramSwapUsedMb: 2400, load1m: 1.8, diskFreeGib: 400 }),
    // joseph: healthy high headroom (16 - 8.5 - 2.5 = 5.0 GiB), low swap, low load -> admitted
    mockProbe({ id: 'joseph', role: 'tier2-replica', ramTotalGb: 16, ramWiredGb: 8.5, ramSwapUsedMb: 64, load1m: 1.0, diskFreeGib: 140 }),
    // zebulun: healthy high headroom (16 - 9.0 - 2.5 = 4.5 GiB), low swap, low load -> admitted
    mockProbe({ id: 'zebulun', role: 'tier2-replica', ramTotalGb: 16, ramWiredGb: 9.0, ramSwapUsedMb: 128, load1m: 1.2, diskFreeGib: 130 }),
  ];

  const evaluation = evaluateFleetToc({
    probes,
    localHost: HEALTHY_21MBP,
    qwen4: HEALTHY_QWEN4,
  });

  const byId = new Map(evaluation.nodeBudgets.map((b) => [b.nodeId, b]));
  assert.equal(byId.get('judah')!.eligibleForCpuWork, false);
  assert.equal(byId.get('judah')!.maxConcurrentCpuJobs, 0);
  assert.equal(byId.get('jacob')!.eligibleForCpuWork, false);
  assert.equal(byId.get('jacob')!.maxConcurrentCpuJobs, 0);
  assert.equal(byId.get('joseph')!.eligibleForCpuWork, true);
  assert.equal(byId.get('joseph')!.maxConcurrentCpuJobs, 3);
  assert.equal(byId.get('zebulun')!.eligibleForCpuWork, true);
  assert.equal(byId.get('zebulun')!.maxConcurrentCpuJobs, 3);

  // CPU job placement must admit joseph & zebulun and exclude judah & jacob
  const cpuPlan = planFleetPlacement({
    evaluation,
    probes,
    kind: 'cpu-job',
    ramGb: 1.5,
    diskGb: 1,
    count: 4,
  });
  assert.deepEqual(
    cpuPlan.admitted.map((a) => a.nodeId),
    ['joseph', 'zebulun'],
  );
  const excludedIds = cpuPlan.excluded.map((e) => e.nodeId).sort();
  assert.deepEqual(excludedIds, ['jacob', 'judah']);

  // Storage placement (RF=2): jacob has swap > 2048 so healthy tier2 nodes joseph & zebulun are preferred over swap-warned tier1!
  const storagePlan = planFleetPlacement({
    evaluation,
    probes,
    kind: 'storage',
    diskGb: 5,
    count: 2,
  });
  assert.equal(storagePlan.admitted.length, 2);
  assert.deepEqual(
    storagePlan.admitted.map((a) => a.nodeId),
    ['joseph', 'zebulun'],
  );

  // Qwen4 placement prefers local gateway first, then public rail
  const qwenPlan = planFleetPlacement({
    evaluation,
    probes,
    kind: 'qwen4',
    count: 2,
  });
  assert.deepEqual(
    qwenPlan.admitted.map((a) => a.nodeId),
    ['murakumo-local-gateway', 'murakumo-public-rail'],
  );
});

test('TOC Drum detection ranks 21mbp-red-hold and yataverse-rf-degraded above secondary constraints', () => {
  const red21mbp: LocalHostSnapshot = {
    ...HEALTHY_21MBP,
    rootFreeGib: 48,
    worktreeCount: 49,
    diskBufferZone: 'red',
  };
  const probes = [
    mockProbe({ id: 'joseph', role: 'tier2-replica', diskFreeGib: 120 }),
    mockProbe({ id: 'zebulun', role: 'tier2-replica', diskFreeGib: 110 }),
  ];

  const ev1 = evaluateFleetToc({ probes, localHost: red21mbp, qwen4: HEALTHY_QWEN4 });
  assert.equal(ev1.primaryDrum.kind, '21mbp-red-hold');
  assert.equal(ev1.overallHealth, 'red');
  assert.ok(ev1.primaryDrum.step1Identify.length > 0);
  assert.ok(ev1.primaryDrum.step3SubordinateRope.length > 0);

  // When 21mbp is green but only 1 node accepts writes -> yataverse-rf-degraded
  const rfDegradedProbes = [
    mockProbe({ id: 'joseph', role: 'tier2-replica', diskFreeGib: 120 }),
    mockProbe({ id: 'zebulun', role: 'tier2-replica', online: false }),
  ];
  const ev2 = evaluateFleetToc({ probes: rfDegradedProbes, localHost: HEALTHY_21MBP, qwen4: HEALTHY_QWEN4 });
  assert.equal(ev2.primaryDrum.kind, 'yataverse-rf-degraded');
  assert.equal(ev2.overallHealth, 'red');

  // When Qwen4 is saturated and everything else is healthy -> qwen4-slot-saturation
  const busyQwen4: Qwen4PoolHealth = {
    ...HEALTHY_QWEN4,
    localGatewayBusySlots: 6,
    localGatewayTotalSlots: 6,
    saturated: true,
    summary: 'localGateway=ok(200) publicRail=ready(200) slots-full',
  };
  const ev3 = evaluateFleetToc({ probes, localHost: HEALTHY_21MBP, qwen4: busyQwen4 });
  assert.equal(ev3.primaryDrum.kind, 'qwen4-slot-saturation');
  assert.equal(ev3.overallHealth, 'yellow');
});

test('OSDK control-plane recording validates and applies every action against real mac-resource-control and awai-toc-tps compiled models', async () => {
  const macModel = JSON.parse(
    fs.readFileSync(new URL('../src/osdk/fixtures/mac-resource-control.model.json', import.meta.url), 'utf8'),
  ) as OntologyModel;
  const tpsModel = JSON.parse(
    fs.readFileSync(new URL('../src/osdk/fixtures/awai-toc-tps.model.json', import.meta.url), 'utf8'),
  ) as OntologyModel;

  const models = new Map<string, { model: OntologyModel; store: OntologyStore }>([
    ['mac-resource-control', { model: macModel, store: new OntologyStore(macModel) }],
    ['awai-toc-tps', { model: tpsModel, store: new OntologyStore(tpsModel) }],
  ]);

  const appliedActions: string[] = [];
  const osdkToken = 'osdk_loopback_test_token_000111222';

  const server = http.createServer(async (req, res) => {
    const auth = req.headers.authorization;
    if (auth !== `Bearer ${osdkToken}`) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/api/v2/ontologies') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [...models.keys()] }));
      return;
    }
    const m = /^\/api\/v2\/ontologies\/([^/]+)\/actions\/([^/]+)\/apply$/.exec(url.pathname);
    if (req.method === 'POST' && m) {
      const ont = decodeURIComponent(m[1]);
      const actName = decodeURIComponent(m[2]);
      const entry = models.get(ont);
      const action = entry?.model.actionTypes[actName];
      if (!entry || !action) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'ActionTypeNotFound', ont, actName }));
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
      entry.store.commit(planEdits(entry.store, action, { values, omitted }));
      appliedActions.push(`${ont}/${actName}`);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ validation, edits: { type: 'edits', edits: [] } }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const osdkUrl = `http://127.0.0.1:${port}`;
  const stateDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'yv-toc-state-'));
  const stateFile = path.join(stateDir, 'fleet-state.json');

  try {
    const probes = [
      mockProbe({ id: 'jacob', role: 'tier1-vault', diskFreeGib: 400, ramSwapUsedMb: 120 }),
      mockProbe({ id: 'joseph', role: 'tier2-replica', diskFreeGib: 140, ramSwapUsedMb: 64 }),
    ];
    const tick = await runFleetTocTick({
      config: { nodes: probes.map((p) => p.node) },
      configDir: stateDir,
      stateFile,
      recordOsdk: true,
      requireOsdk: true,
      osdkUrl,
      osdkToken,
      probeFleetFn: async () => probes,
      sampleLocalHostFn: () => HEALTHY_21MBP,
      probeQwen4Fn: async () => HEALTHY_QWEN4,
    });

    assert.equal(tick.osdk.status, 'recorded');
    assert.deepEqual(tick.osdk.errors, []);
    assert.ok(tick.osdk.actionsApplied >= 12);
    assert.ok(appliedActions.includes('mac-resource-control/kanji.macresource.create-resource-control-snapshot'));
    assert.ok(appliedActions.includes('mac-resource-control/kanji.macresource.create-dbr-resource-buffer'));
    assert.ok(appliedActions.includes('mac-resource-control/kanji.macresource.create-toc-resource-constraint'));
    assert.ok(appliedActions.includes('mac-resource-control/kanji.macresource.create-toc-rope-policy'));
    assert.ok(appliedActions.includes('mac-resource-control/kanji.macresource.create-disk-volume-pressure'));
    assert.ok(appliedActions.includes('mac-resource-control/kanji.macresource.create-control-execution-receipt'));
    assert.ok(appliedActions.includes('awai-toc-tps/create-measurement-run'));
    assert.ok(appliedActions.includes('awai-toc-tps/create-workstation-capacity'));
    assert.ok(appliedActions.includes('awai-toc-tps/create-dbr-buffer'));
    assert.ok(appliedActions.includes('awai-toc-tps/create-toc-constraint'));
    assert.ok(appliedActions.includes('awai-toc-tps/create-andon-signal'));

    // Verify atomic state file was persisted without leaking token
    const persisted = await fsp.readFile(stateFile, 'utf8');
    assert.equal(persisted.includes(osdkToken), false, 'state file must never contain OSDK token');
    const parsed = JSON.parse(persisted);
    assert.equal(parsed.osdk.status, 'recorded');

    // Graceful degradation when OSDK is unreachable and requireOsdk is false
    const skipped = await recordEvaluationToOsdk({
      evaluation: tick.evaluation,
      osdkUrl: 'http://127.0.0.1:1',
      token: osdkToken,
      requireOsdk: false,
    });
    assert.equal(skipped.status, 'skipped:unreachable');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fsp.rm(stateDir, { recursive: true, force: true });
  }
});

test('dispatchFleetCommand admits only DBR-eligible Mac minis, prepends Homebrew PATH, and returns pre/post metrics', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'yv-dispatch-test-'));
  const token = 'yv_dispatch_test_token_1234567890';
  const tokenFile = path.join(root, 'token');
  await fsp.writeFile(tokenFile, token + '\n', { mode: 0o600 });

  const healthyNode = await createLanNodeServer({
    nodeId: 'joseph',
    role: 'tier2-replica',
    bind: '127.0.0.1',
    port: 0,
    dataDir: path.join(root, 'joseph'),
    allowInternalDisk: true,
    tokenFile,
    quotaGib: 50,
    safetyFloorGib: 25,
    statfsOverride: () => ({ bsize: 4096, blocks: Math.floor((250 * GIB) / 4096), bavail: Math.floor((140 * GIB) / 4096) }),
    systemMetricsOverride: () => ({
      ramTotalGb: 16,
      ramWiredGb: 8.5,
      ramSwapUsedMb: 64,
      cpuCores: 10,
      load1m: 1.0,
    }),
  });

  const swappingNode = await createLanNodeServer({
    nodeId: 'jacob',
    role: 'tier1-vault',
    bind: '127.0.0.1',
    port: 0,
    dataDir: path.join(root, 'jacob'),
    allowInternalDisk: true,
    tokenFile,
    quotaGib: 100,
    safetyFloorGib: 25,
    statfsOverride: () => ({ bsize: 4096, blocks: Math.floor((500 * GIB) / 4096), bavail: Math.floor((400 * GIB) / 4096) }),
    systemMetricsOverride: () => ({
      ramTotalGb: 16,
      ramWiredGb: 9.0,
      ramSwapUsedMb: 2048,
      cpuCores: 10,
      load1m: 1.5,
    }),
  });

  try {
    const dispatchedCalls: Array<{ host: string; cmd: string }> = [];
    const res = await dispatchFleetCommand({
      cmd: 'node -v',
      config: {
        tokenFile,
        nodes: [
          {
            id: 'joseph',
            sshHost: 'joseph',
            lanIp: '127.0.0.1',
            port: healthyNode.port,
            role: 'tier2-replica',
            quotaGib: 50,
            safetyFloorGib: 25,
            enabled: true,
          },
          {
            id: 'jacob',
            sshHost: 'jacob',
            lanIp: '127.0.0.1',
            port: swappingNode.port,
            role: 'tier1-vault',
            quotaGib: 100,
            safetyFloorGib: 25,
            enabled: true,
          },
        ],
      },
      configDir: root,
      nodes: 4,
      ramGb: 1.5,
      timeoutMs: 10_000,
      execSshFn: async (sshHost, remoteCmd) => {
        dispatchedCalls.push({ host: sshHost, cmd: remoteCmd });
        return { exitCode: 0, timedOut: false, stdout: 'v24.14.0\n', stderr: '' };
      },
    });

    assert.equal(res.ok, true);
    assert.equal(dispatchedCalls.length, 1);
    assert.equal(dispatchedCalls[0].host, 'joseph');
    assert.match(dispatchedCalls[0].cmd, /\/opt\/homebrew\/opt\/node@24\/bin/);
    assert.match(dispatchedCalls[0].cmd, /node -v/);
    assert.equal(res.results.length, 1);
    assert.equal(res.results[0].nodeId, 'joseph');
    assert.ok(res.results[0].preMetrics);
    assert.ok(res.results[0].postMetrics);
  } finally {
    await healthyNode.close();
    await swappingNode.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('probeQwen4Pool parses body.pool.{max_concurrent, in_flight, queued} for healthy and saturated pools', async () => {
  let poolPayload = { ok: true, pool: { max_concurrent: 4, in_flight: 1, queued: 0 } };
  let publicOk = true;

  const srv = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(poolPayload));
      return;
    }
    if (req.url?.startsWith('/ready')) {
      res.writeHead(publicOk ? 200 : 503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ready: publicOk }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = (srv.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const healthy = await probeQwen4Pool({
      localUrl: `${base}/health`,
      publicUrl: `${base}/ready?model=qwen4-35b-a3b`,
    });
    assert.equal(healthy.localGatewayOk, true);
    assert.equal(healthy.localGatewayBusySlots, 1);
    assert.equal(healthy.localGatewayTotalSlots, 4);
    assert.equal(healthy.publicRailReady, true);
    assert.equal(healthy.saturated, false);

    poolPayload = { ok: true, pool: { max_concurrent: 4, in_flight: 4, queued: 2 } };
    const saturated = await probeQwen4Pool({
      localUrl: `${base}/health`,
      publicUrl: `${base}/ready?model=qwen4-35b-a3b`,
    });
    assert.equal(saturated.localGatewayBusySlots, 4);
    assert.equal(saturated.localGatewayTotalSlots, 4);
    assert.equal(saturated.saturated, true);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
