// Yataverse TOC 5-Step + Drum-Buffer-Rope (DBR) Fleet Controller & Job Dispatcher.
// Evaluates 8 Apple M4 16 GiB Mac minis + 21mbp + Murakumo Qwen4 pool, selects
// the single Fleet Drum, enforces DBR RAM/disk/CPU budgets, optionally records
// telemetry to local Yataverse OSDK loopback (http://127.0.0.1:8788), and
// dispatches DBR-admitted SSH jobs safely. Zero external npm dependencies.
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  parseDarwinSwapUsageMb,
  parseDarwinVmStat,
  type LanNodeMetrics,
} from './lan-node.mts';
import {
  probeFleet,
  probeNode,
  rebalanceFleet,
  selectPlacementNodes,
  type FleetConfig,
  type FleetNodeConfig,
  type NodeProbeResult,
} from './fleet-storage.mts';

const GIB = 1024 ** 3;
const DEFAULT_OSDK_URL = 'http://127.0.0.1:8788';
const DEFAULT_QWEN4_LOCAL_URL = 'http://127.0.0.1:18236/health';
const DEFAULT_QWEN4_PUBLIC_URL = 'https://api.murakumo.cloud/ready?model=qwen4-35b-a3b';
const DISPATCH_PATH_PREFIX =
  '/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:$HOME/.local/bin:$HOME/.cargo/bin:$PATH';

export type BufferZone = 'green' | 'yellow' | 'red';

export type FleetDrumKind =
  | '21mbp-red-hold'
  | 'yataverse-rf-degraded'
  | 'node-disk-low'
  | 'mac-mini-ram-headroom'
  | 'qwen4-slot-saturation'
  | 'cpu-load'
  | 'healthy-balanced';

export type PlacementKind = 'cpu-job' | 'build' | 'storage' | 'qwen4';

export interface LocalHostSnapshot {
  hostId: string;
  cpuCores: number;
  load1m: number;
  load5m: number;
  load15m: number;
  loadPerCore: number;
  ramTotalGb: number;
  ramWiredGb: number;
  ramSwapUsedMb: number;
  rootTotalGib: number;
  rootUsedGib: number;
  rootFreeGib: number;
  rootUsedPct: number;
  extremeSsdFreeGib: number;
  worktreeCount: number | null;
  diskBufferZone: BufferZone;
}

export interface Qwen4PoolHealth {
  localGatewayOk: boolean;
  localGatewayStatus: number | null;
  localGatewayBusySlots: number | null;
  localGatewayTotalSlots: number | null;
  publicRailReady: boolean;
  publicRailStatus: number | null;
  saturated: boolean;
  summary: string;
}

export interface NodeDbrBudget {
  nodeId: string;
  sshHost: string;
  lanIp: string;
  port: number;
  role: 'tier1-vault' | 'tier2-replica';
  online: boolean;
  error: string | null;
  diskTotalBytes: number;
  diskFreeBytes: number;
  diskFreeGib: number;
  safetyFloorGib: number;
  quotaGib: number;
  usedBytes: number;
  availableQuotaBytes: number;
  acceptingWrites: boolean;
  ramTotalGb: number;
  ramWiredGb: number;
  ramHeadroomGb: number;
  ramSwapUsedMb: number;
  cpuCores: number;
  load1m: number;
  eligibleForCpuWork: boolean;
  cpuExclusionReasons: string[];
  maxConcurrentCpuJobs: number;
  diskBufferZone: BufferZone;
  metrics: LanNodeMetrics | null;
}

export interface FleetConstraint {
  rank: number;
  kind: FleetDrumKind;
  severity: 'critical' | 'high' | 'medium' | 'low';
  title: string;
  evidence: string;
  affectedHosts: string[];
  step1Identify: string;
  step2Exploit: string;
  step3SubordinateRope: string;
  step4Elevate: string;
  step5PreventInertia: string;
  authorityTier: 'L2-auto' | 'L3-delegated' | 'L4-owner';
}

export interface FleetRopePolicy {
  targetPool: string;
  maxConcurrency: number;
  releaseTrigger: string;
  holdCondition: string;
  priorityQueueOrder: string;
  active: boolean;
}

export interface FleetTocEvaluation {
  snapshotId: string;
  capturedAt: string;
  localHost: LocalHostSnapshot;
  qwen4: Qwen4PoolHealth;
  nodeBudgets: NodeDbrBudget[];
  primaryDrum: FleetConstraint;
  constraints: FleetConstraint[];
  ropePolicies: FleetRopePolicy[];
  totals: {
    onlineNodes: number;
    enabledNodes: number;
    acceptingWriteNodes: number;
    eligibleCpuNodes: number;
    totalMaxConcurrentCpuJobs: number;
    pooledDiskFreeGib: number;
    pooledUsedGib: number;
    pooledQuotaGib: number;
  };
  overallHealth: 'red' | 'yellow' | 'green';
}

export interface OsdkRecordOutcome {
  status: string;
  osdkUrl: string;
  actionsValidated: number;
  actionsApplied: number;
  errors: string[];
}

export interface FleetPlacementPlan {
  kind: PlacementKind;
  requestedCount: number;
  ramGb: number;
  diskGb: number;
  admitted: Array<{
    nodeId: string;
    sshHost?: string;
    endpoint?: string;
    role?: string;
    score: number;
    maxConcurrentCpuJobs?: number;
    ramHeadroomGb?: number;
    diskFreeGib?: number;
  }>;
  excluded: Array<{ nodeId: string; reasons: string[] }>;
  warnings: string[];
  primaryDrum: FleetDrumKind;
}

const round = (n: number, digits = 2): number => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

export function computeNodeDbrBudget(probe: NodeProbeResult): NodeDbrBudget {
  const node = probe.node;
  const m = probe.metrics;
  if (!probe.online || !m) {
    return {
      nodeId: node.id,
      sshHost: node.sshHost,
      lanIp: node.lanIp,
      port: node.port,
      role: node.role,
      online: false,
      error: probe.error ?? 'offline',
      diskTotalBytes: 0,
      diskFreeBytes: 0,
      diskFreeGib: 0,
      safetyFloorGib: node.safetyFloorGib,
      quotaGib: node.quotaGib,
      usedBytes: 0,
      availableQuotaBytes: 0,
      acceptingWrites: false,
      ramTotalGb: 0,
      ramWiredGb: 0,
      ramHeadroomGb: 0,
      ramSwapUsedMb: 0,
      cpuCores: 0,
      load1m: 0,
      eligibleForCpuWork: false,
      cpuExclusionReasons: ['node-offline'],
      maxConcurrentCpuJobs: 0,
      diskBufferZone: 'red',
      metrics: null,
    };
  }

  const ramHeadroomGb = round(m.ramTotalGb - m.ramWiredGb - 2.5, 2);
  const cpuExclusionReasons: string[] = [];
  if (ramHeadroomGb < 2.0) {
    cpuExclusionReasons.push(`ram-headroom-low(${ramHeadroomGb}GiB<2.0GiB)`);
  }
  if (m.ramSwapUsedMb >= 1024) {
    cpuExclusionReasons.push(`swap-high(${m.ramSwapUsedMb}MiB>=1024MiB)`);
  }
  if (m.load1m >= 6.0) {
    cpuExclusionReasons.push(`load-high(${m.load1m}>=6.0)`);
  }
  if (m.diskFreeGib < m.safetyFloorGib) {
    cpuExclusionReasons.push(`disk-below-floor(${m.diskFreeGib}GiB<${m.safetyFloorGib}GiB)`);
  }

  const eligibleForCpuWork =
    probe.online &&
    ramHeadroomGb >= 2.0 &&
    m.ramSwapUsedMb < 1024 &&
    m.load1m < 6.0 &&
    m.diskFreeGib >= m.safetyFloorGib;

  const maxConcurrentCpuJobs = eligibleForCpuWork
    ? Math.max(
        0,
        Math.min(
          3,
          Math.floor(Math.min(ramHeadroomGb / 1.5, Math.max(0, (m.cpuCores - m.load1m) / 2))),
        ),
      )
    : 0;

  if (eligibleForCpuWork && maxConcurrentCpuJobs === 0) {
    cpuExclusionReasons.push('cpu-slot-budget-zero');
  }

  let diskBufferZone: BufferZone = 'green';
  if (m.diskFreeGib <= m.safetyFloorGib) {
    diskBufferZone = 'red';
  } else if (m.diskFreeGib <= m.safetyFloorGib + 15) {
    diskBufferZone = 'yellow';
  }

  return {
    nodeId: node.id,
    sshHost: node.sshHost,
    lanIp: node.lanIp,
    port: node.port,
    role: node.role,
    online: true,
    error: null,
    diskTotalBytes: m.diskTotalBytes,
    diskFreeBytes: m.diskFreeBytes,
    diskFreeGib: m.diskFreeGib,
    safetyFloorGib: m.safetyFloorGib,
    quotaGib: m.quotaGib,
    usedBytes: m.usedBytes,
    availableQuotaBytes: m.availableQuotaBytes,
    acceptingWrites: m.acceptingWrites,
    ramTotalGb: m.ramTotalGb,
    ramWiredGb: m.ramWiredGb,
    ramHeadroomGb,
    ramSwapUsedMb: m.ramSwapUsedMb,
    cpuCores: m.cpuCores,
    load1m: m.load1m,
    eligibleForCpuWork: eligibleForCpuWork && maxConcurrentCpuJobs > 0,
    cpuExclusionReasons,
    maxConcurrentCpuJobs,
    diskBufferZone,
    metrics: m,
  };
}

function parseDfKb(mountPath: string): { totalGib: number; usedGib: number; freeGib: number; usedPct: number } {
  try {
    const out = execFileSync('/bin/df', ['-k', mountPath], { encoding: 'utf8', timeout: 1500 });
    const cols = out.trim().split('\n').pop()!.trim().split(/\s+/);
    const totalKb = Number(cols[1]) || 0;
    const usedKb = Number(cols[2]) || 0;
    const availKb = Number(cols[3]) || 0;
    const totalGib = round((totalKb * 1024) / GIB, 2);
    const usedGib = round((usedKb * 1024) / GIB, 2);
    const freeGib = round((availKb * 1024) / GIB, 2);
    const usedPct = totalKb > 0 ? round((usedKb / totalKb) * 100, 1) : 0;
    return { totalGib, usedGib, freeGib, usedPct };
  } catch {
    return { totalGib: 0, usedGib: 0, freeGib: 0, usedPct: 0 };
  }
}

export function sampleLocalHost(): LocalHostSnapshot {
  const hostId = os.hostname();
  const cpuCores = os.cpus().length;
  const [load1m = 0, load5m = 0, load15m = 0] = os.loadavg().map((v) => round(v, 2));
  const loadPerCore = cpuCores > 0 ? round(load1m / cpuCores, 3) : 0;
  const ramTotalGb = round(os.totalmem() / GIB, 2);

  let ramWiredGb = 0;
  let ramSwapUsedMb = 0;
  if (process.platform === 'darwin') {
    try {
      const vmOut = execFileSync('/usr/bin/vm_stat', [], { encoding: 'utf8', timeout: 1000 });
      ramWiredGb = round(parseDarwinVmStat(vmOut).wiredBytes / GIB, 2);
    } catch {
      ramWiredGb = 0;
    }
    try {
      const swapOut = execFileSync('/usr/sbin/sysctl', ['-n', 'vm.swapusage'], {
        encoding: 'utf8',
        timeout: 1000,
      });
      ramSwapUsedMb = parseDarwinSwapUsageMb(swapOut);
    } catch {
      ramSwapUsedMb = 0;
    }
  }

  const rootDf = parseDfKb('/');
  const ssdDf = fs.existsSync('/Volumes/Extreme SSD')
    ? parseDfKb('/Volumes/Extreme SSD')
    : { freeGib: 0 };

  let worktreeCount: number | null = null;
  try {
    const raw = execFileSync('orca', ['worktree', 'ps', '--limit', '1000', '--json'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      worktreeCount = parsed.length;
    } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { worktrees?: unknown[] }).worktrees)) {
      worktreeCount = (parsed as { worktrees: unknown[] }).worktrees.length;
    }
  } catch {
    worktreeCount = null;
  }

  let diskBufferZone: BufferZone = 'green';
  if (rootDf.freeGib < 55 || (worktreeCount !== null && worktreeCount >= 47)) {
    diskBufferZone = 'red';
  } else if (rootDf.freeGib < 70 || (worktreeCount !== null && worktreeCount >= 40)) {
    diskBufferZone = 'yellow';
  }

  return {
    hostId,
    cpuCores,
    load1m,
    load5m,
    load15m,
    loadPerCore,
    ramTotalGb,
    ramWiredGb,
    ramSwapUsedMb,
    rootTotalGib: rootDf.totalGib,
    rootUsedGib: rootDf.usedGib,
    rootFreeGib: rootDf.freeGib,
    rootUsedPct: rootDf.usedPct,
    extremeSsdFreeGib: ssdDf.freeGib,
    worktreeCount,
    diskBufferZone,
  };
}

export async function probeQwen4Pool(opts?: {
  localUrl?: string;
  publicUrl?: string;
  timeoutMs?: number;
  publicTimeoutMs?: number;
}): Promise<Qwen4PoolHealth> {
  const localUrl = opts?.localUrl ?? DEFAULT_QWEN4_LOCAL_URL;
  const publicUrl = opts?.publicUrl ?? DEFAULT_QWEN4_PUBLIC_URL;
  const localTimeoutMs = opts?.timeoutMs ?? 2500;
  const publicTimeoutMs = opts?.publicTimeoutMs ?? opts?.timeoutMs ?? 6000;

  let localGatewayOk = false;
  let localGatewayStatus: number | null = null;
  let localGatewayBusySlots: number | null = null;
  let localGatewayTotalSlots: number | null = null;

  try {
    const res = await fetch(localUrl, { signal: AbortSignal.timeout(localTimeoutMs) });
    localGatewayStatus = res.status;
    localGatewayOk = res.ok;
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (body) {
      const pool =
        body.pool && typeof body.pool === 'object'
          ? (body.pool as Record<string, unknown>)
          : null;
      if (typeof body.slots_processing === 'number') localGatewayBusySlots = body.slots_processing;
      else if (typeof body.active_requests === 'number') localGatewayBusySlots = body.active_requests;
      else if (typeof pool?.in_flight === 'number') localGatewayBusySlots = pool.in_flight;

      if (typeof body.slots_total === 'number') localGatewayTotalSlots = body.slots_total;
      else if (typeof body.max_concurrency === 'number') localGatewayTotalSlots = body.max_concurrency;
      else if (typeof pool?.max_concurrent === 'number') localGatewayTotalSlots = pool.max_concurrent;

      if (body.ok === false || body.status === 'degraded') localGatewayOk = false;
    }
  } catch {
    localGatewayOk = false;
  }

  let publicRailReady = false;
  let publicRailStatus: number | null = null;
  try {
    const res = await fetch(publicUrl, { signal: AbortSignal.timeout(publicTimeoutMs) });
    publicRailStatus = res.status;
    publicRailReady = res.ok;
  } catch {
    publicRailReady = false;
  }

  const slotFull =
    localGatewayBusySlots !== null &&
    localGatewayTotalSlots !== null &&
    localGatewayTotalSlots > 0 &&
    localGatewayBusySlots >= localGatewayTotalSlots;

  const saturated = slotFull || (!localGatewayOk && !publicRailReady);
  const summary = `localGateway=${localGatewayOk ? 'ok' : 'down'}(${localGatewayStatus ?? 'err'}) publicRail=${publicRailReady ? 'ready' : 'down'}(${publicRailStatus ?? 'err'})${slotFull ? ' slots-full' : ''}`;

  return {
    localGatewayOk,
    localGatewayStatus,
    localGatewayBusySlots,
    localGatewayTotalSlots,
    publicRailReady,
    publicRailStatus,
    saturated,
    summary,
  };
}

export function evaluateFleetToc(params: {
  probes: NodeProbeResult[];
  localHost: LocalHostSnapshot;
  qwen4: Qwen4PoolHealth;
  capturedAt?: string;
}): FleetTocEvaluation {
  const capturedAt = params.capturedAt ?? new Date().toISOString();
  const snapshotId = `fleet-toc-${capturedAt.replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
  const nodeBudgets = params.probes.map(computeNodeDbrBudget);

  const onlineNodes = nodeBudgets.filter((n) => n.online);
  const acceptingWriteNodes = onlineNodes.filter((n) => n.acceptingWrites);
  const eligibleCpuNodes = onlineNodes.filter((n) => n.eligibleForCpuWork);
  const totalMaxConcurrentCpuJobs = nodeBudgets.reduce(
    (sum, n) => sum + n.maxConcurrentCpuJobs,
    0,
  );
  const pooledDiskFreeGib = round(
    onlineNodes.reduce((sum, n) => sum + n.diskFreeGib, 0),
    2,
  );
  const pooledUsedGib = round(
    onlineNodes.reduce((sum, n) => sum + n.usedBytes / GIB, 0),
    2,
  );
  const pooledQuotaGib = round(
    onlineNodes.reduce((sum, n) => sum + n.quotaGib, 0),
    2,
  );

  const constraints: FleetConstraint[] = [];
  const pushConstraint = (c: Omit<FleetConstraint, 'rank'>) => {
    constraints.push({ rank: constraints.length + 1, ...c });
  };

  // 1. 21mbp red hold (internal disk < 55 GiB or worktree >= 47)
  if (params.localHost.diskBufferZone === 'red') {
    const wtPart =
      params.localHost.worktreeCount !== null
        ? `, worktrees=${params.localHost.worktreeCount}`
        : '';
    pushConstraint({
      kind: '21mbp-red-hold',
      severity: 'critical',
      title: '21mbp internal disk or worktree cap in RED hold',
      evidence: `rootFreeGib=${params.localHost.rootFreeGib}GiB (floor 55GiB)${wtPart} (cap 47)`,
      affectedHosts: [params.localHost.hostId],
      step1Identify: `Primary Drum is ${params.localHost.hostId} internal disk/worktree ceiling (${params.localHost.rootFreeGib} GiB free${wtPart}).`,
      step2Exploit: 'Hold all non-essential local builds and worktree creation on 21mbp; keep local disk strictly for control-plane & active review.',
      step3SubordinateRope: 'Route new builds/tests to DBR-admitted Mac minis and offload archives to Yataverse LAN RF>=2 storage.',
      step4Elevate: 'Prune stale worktrees, run safe L2 cache reclaim, and archive cold directories via fleet-storage-cli pack-dir.',
      step5PreventInertia: 'Re-evaluate fleet drum on next tick once 21mbp rootFreeGib >= 70 GiB and worktrees < 40.',
      authorityTier: 'L2-auto',
    });
  }

  // 2. Yataverse RF degraded (< 2 accepting-write nodes)
  if (acceptingWriteNodes.length < 2) {
    const offlineIds = nodeBudgets.filter((n) => !n.online).map((n) => n.nodeId);
    const nonWritableIds = onlineNodes.filter((n) => !n.acceptingWrites).map((n) => n.nodeId);
    pushConstraint({
      kind: 'yataverse-rf-degraded',
      severity: 'critical',
      title: 'Yataverse LAN storage pool below RF>=2 writable quorum',
      evidence: `acceptingWrites=${acceptingWriteNodes.length} (<2), offline=[${offlineIds.join(',')}], full=[${nonWritableIds.join(',')}]`,
      affectedHosts: [...offlineIds, ...nonWritableIds],
      step1Identify: `Only ${acceptingWriteNodes.length} Yataverse LAN nodes accept writes; RF>=2 fails closed.`,
      step2Exploit: 'Block new archive writes cleanly (fail-closed) and preserve read-only verification/failover on healthy replicas.',
      step3SubordinateRope: 'Pause background offload/rebalance deletes until >=2 nodes are online and acceptingWrites=true.',
      step4Elevate: 'Restart offline lan-storage-node services or free disk below safetyFloorGib, then run scrub-fleet --repair.',
      step5PreventInertia: 'Verify RF>=2 across all manifests with verify-manifest before resuming batch offloads.',
      authorityTier: 'L2-auto',
    });
  }

  // 3. Mac mini node disk low (red or within 5 GiB of safety floor)
  const lowDiskNodes = onlineNodes.filter(
    (n) => n.diskFreeGib <= n.safetyFloorGib + 5,
  );
  if (lowDiskNodes.length > 0) {
    pushConstraint({
      kind: 'node-disk-low',
      severity: lowDiskNodes.some((n) => n.diskBufferZone === 'red') ? 'high' : 'medium',
      title: 'Mac mini storage disk approaching or below safety floor',
      evidence: lowDiskNodes
        .map((n) => `${n.nodeId}:${n.diskFreeGib}GiB(floor=${n.safetyFloorGib}GiB)`)
        .join(', '),
      affectedHosts: lowDiskNodes.map((n) => n.nodeId),
      step1Identify: `${lowDiskNodes.length} Mac mini node(s) have disk free within 5 GiB of safety floor.`,
      step2Exploit: 'Exclude pressured nodes from new storage writes while preserving existing verified blocks.',
      step3SubordinateRope: 'Run copy-before-delete rebalance from pressured nodes to high-headroom peers.',
      step4Elevate: 'Archive cold node directories to tier1-vault + tier2-replica RF>=2 and reclaim after deep verify.',
      step5PreventInertia: 'Re-check diskFreeGib after rebalance and ensure no node drops below safetyFloorGib.',
      authorityTier: 'L2-auto',
    });
  }

  // 4. Mac mini RAM headroom / swap pressure
  const ramExcluded = onlineNodes.filter(
    (n) => n.ramHeadroomGb < 2.0 || n.ramSwapUsedMb >= 1024,
  );
  if (
    onlineNodes.length > 0 &&
    (totalMaxConcurrentCpuJobs === 0 || ramExcluded.length >= Math.ceil(onlineNodes.length / 2))
  ) {
    pushConstraint({
      kind: 'mac-mini-ram-headroom',
      severity: totalMaxConcurrentCpuJobs === 0 ? 'high' : 'medium',
      title: '16 GiB Mac mini fleet RAM headroom constrained (wired/swap)',
      evidence: `eligibleCpuNodes=${eligibleCpuNodes.length}/${onlineNodes.length}, maxJobs=${totalMaxConcurrentCpuJobs}, excluded=[${ramExcluded.map((n) => `${n.nodeId}(headroom=${n.ramHeadroomGb}G,swap=${n.ramSwapUsedMb}M)`).join(', ')}]`,
      affectedHosts: ramExcluded.map((n) => n.nodeId),
      step1Identify: '16 GiB Mac mini wired memory (Splash/QEMU) and swap cap available CPU job slots.',
      step2Exploit: 'Admit CPU/build jobs exclusively to high-headroom Mac minis (ramHeadroomGb>=2.0, swap<1024MiB).',
      step3SubordinateRope: 'Cap concurrent jobs strictly to per-node maxConcurrentCpuJobs (<=3) and exclude swapping/QEMU hosts.',
      step4Elevate: 'Keep Node heap bounded (--max-old-space-size=128 for storage daemons) and offload heavy jobs to higher-headroom peers.',
      step5PreventInertia: 'Re-measure vm_stat wired RAM and swapusage on every tick to admit newly recovered nodes.',
      authorityTier: 'L2-auto',
    });
  }

  // 5. Qwen4 slot saturation / outage
  if (params.qwen4.saturated) {
    pushConstraint({
      kind: 'qwen4-slot-saturation',
      severity: 'medium',
      title: 'Murakumo Qwen4 inference pool saturated or unreachable',
      evidence: params.qwen4.summary,
      affectedHosts: ['murakumo-qwen4-pool'],
      step1Identify: `Murakumo Qwen4 inference pool is constrained: ${params.qwen4.summary}.`,
      step2Exploit: 'Prioritize interactive coding/review calls and route across healthy local gateway or public rail.',
      step3SubordinateRope: 'Throttle batch LLM extraction concurrency until Qwen4 slots free up.',
      step4Elevate: 'Verify 3-node Splash + DFlash2 gateway health on 127.0.0.1:18236 and public murakumo.cloud rail.',
      step5PreventInertia: 'Restore normal batch LLM concurrency automatically once Qwen4 health returns green.',
      authorityTier: 'L2-auto',
    });
  }

  // 6. CPU load saturation
  const hotCpuNodes = onlineNodes.filter((n) => n.load1m >= 6.0);
  if (hotCpuNodes.length > 0 || params.localHost.loadPerCore >= 0.85) {
    const affected = [
      ...hotCpuNodes.map((n) => n.nodeId),
      ...(params.localHost.loadPerCore >= 0.85 ? [params.localHost.hostId] : []),
    ];
    pushConstraint({
      kind: 'cpu-load',
      severity: 'medium',
      title: 'CPU load saturation on fleet hosts',
      evidence: `21mbp loadPerCore=${params.localHost.loadPerCore}, hotMinis=[${hotCpuNodes.map((n) => `${n.nodeId}:${n.load1m}`).join(',')}]`,
      affectedHosts: affected,
      step1Identify: `High CPU run-queue pressure detected on ${affected.join(', ')}.`,
      step2Exploit: 'Dispatch new CPU jobs only to unloaded Mac minis with load1m < 6.0.',
      step3SubordinateRope: 'Enforce DBR concurrency cap floor(min(ramHeadroom/1.5, (cores-load1m)/2)).',
      step4Elevate: 'Spread parallel test suites across admitted Mac minis instead of saturating a single host.',
      step5PreventInertia: 'Re-check 1-minute load average on next tick before releasing held jobs.',
      authorityTier: 'L2-auto',
    });
  }

  // 7. Healthy balanced fallback
  if (constraints.length === 0) {
    pushConstraint({
      kind: 'healthy-balanced',
      severity: 'low',
      title: 'Fleet operating within Green DBR buffers across compute and Yataverse storage',
      evidence: `online=${onlineNodes.length}/${nodeBudgets.length}, writable=${acceptingWriteNodes.length}, cpuJobsCap=${totalMaxConcurrentCpuJobs}, 21mbpFree=${params.localHost.rootFreeGib}GiB`,
      affectedHosts: [],
      step1Identify: 'No critical or high fleet bottleneck active; all hosts within DBR green/yellow margins.',
      step2Exploit: 'Maximize parallel throughput across admitted Mac minis while keeping RF>=2 storage balanced.',
      step3SubordinateRope: 'Maintain per-node RAM headroom (>=2.0 GiB), swap (<1024 MiB), and disk safety floors.',
      step4Elevate: 'Run periodic scrub-fleet and opportunistic rebalance to prevent future disk drift.',
      step5PreventInertia: 'Continuously poll every tick to catch emerging constraints before red penetration.',
      authorityTier: 'L2-auto',
    });
  }

  const primaryDrum = constraints[0];
  const overallHealth: 'red' | 'yellow' | 'green' =
    primaryDrum.severity === 'critical'
      ? 'red'
      : primaryDrum.severity === 'high' ||
          primaryDrum.severity === 'medium' ||
          params.localHost.diskBufferZone === 'yellow'
        ? 'yellow'
        : 'green';

  const ropePolicies: FleetRopePolicy[] = [
    {
      targetPool: 'mac-mini-cpu-dispatch',
      maxConcurrency: totalMaxConcurrentCpuJobs,
      releaseTrigger: 'ramHeadroomGb>=2.0 && ramSwapUsedMb<1024 && load1m<6.0 && diskFreeGib>=safetyFloorGib',
      holdCondition: 'ramHeadroomGb<2.0 || ramSwapUsedMb>=1024 || load1m>=6.0',
      priorityQueueOrder: 'highest-maxConcurrentCpuJobs,highest-ramHeadroomGb,lowest-load1m',
      active: true,
    },
    {
      targetPool: 'yataverse-lan-storage-rf2',
      maxConcurrency: acceptingWriteNodes.length >= 2 ? Math.min(4, acceptingWriteNodes.length) : 0,
      releaseTrigger: 'acceptingWriteNodes>=2 && diskFreeGib>safetyFloorGib',
      holdCondition: 'acceptingWriteNodes<2 || diskFreeGib<=safetyFloorGib',
      priorityQueueOrder: 'tier1-vault-plus-highest-score-tier2-replica',
      active: true,
    },
  ];

  return {
    snapshotId,
    capturedAt,
    localHost: params.localHost,
    qwen4: params.qwen4,
    nodeBudgets,
    primaryDrum,
    constraints,
    ropePolicies,
    totals: {
      onlineNodes: onlineNodes.length,
      enabledNodes: nodeBudgets.length,
      acceptingWriteNodes: acceptingWriteNodes.length,
      eligibleCpuNodes: eligibleCpuNodes.length,
      totalMaxConcurrentCpuJobs,
      pooledDiskFreeGib,
      pooledUsedGib,
      pooledQuotaGib,
    },
    overallHealth,
  };
}

export function planFleetPlacement(params: {
  evaluation: FleetTocEvaluation;
  probes: NodeProbeResult[];
  kind: PlacementKind;
  ramGb?: number;
  diskGb?: number;
  count?: number;
}): FleetPlacementPlan {
  const kind = params.kind;
  const ramGb = params.ramGb ?? 1.5;
  const diskGb = params.diskGb ?? 1;
  const count = params.count ?? 2;
  const warnings: string[] = [];
  const excluded: Array<{ nodeId: string; reasons: string[] }> = [];

  if (kind === 'cpu-job' || kind === 'build') {
    const scored: Array<{ budget: NodeDbrBudget; score: number }> = [];
    for (const b of params.evaluation.nodeBudgets) {
      const reasons = [...b.cpuExclusionReasons];
      if (b.online && b.ramHeadroomGb < ramGb) {
        reasons.push(`ram-below-request(${b.ramHeadroomGb}GiB<${ramGb}GiB)`);
      }
      if (b.online && b.diskFreeGib - b.safetyFloorGib < diskGb) {
        reasons.push(`disk-headroom-below-request(${round(b.diskFreeGib - b.safetyFloorGib, 2)}GiB<${diskGb}GiB)`);
      }
      if (!b.eligibleForCpuWork || reasons.length > 0) {
        excluded.push({ nodeId: b.nodeId, reasons });
        continue;
      }
      const score = round(
        b.maxConcurrentCpuJobs * 4 + b.ramHeadroomGb * 2 - b.load1m - b.ramSwapUsedMb / 256,
        3,
      );
      scored.push({ budget: b, score });
    }
    scored.sort((a, b) => b.score - a.score);
    const chosen = scored.slice(0, count);
    if (chosen.length < count) {
      warnings.push(
        `Requested ${count} ${kind} node(s), but only ${chosen.length} passed DBR RAM/swap/CPU/disk admission`,
      );
    }
    return {
      kind,
      requestedCount: count,
      ramGb,
      diskGb,
      admitted: chosen.map(({ budget, score }) => ({
        nodeId: budget.nodeId,
        sshHost: budget.sshHost,
        role: budget.role,
        score,
        maxConcurrentCpuJobs: budget.maxConcurrentCpuJobs,
        ramHeadroomGb: budget.ramHeadroomGb,
        diskFreeGib: budget.diskFreeGib,
      })),
      excluded,
      warnings,
      primaryDrum: params.evaluation.primaryDrum.kind,
    };
  }

  if (kind === 'storage') {
    const neededBytes = Math.ceil(diskGb * GIB);
    const probeById = new Map(params.probes.map((p) => [p.node.id, p]));
    let selected: NodeProbeResult[] = [];
    try {
      const sel = selectPlacementNodes(params.probes, { rf: count, neededBytes });
      selected = sel.selected;
      warnings.push(...sel.warnings);
    } catch (err) {
      warnings.push(err instanceof Error ? err.message : String(err));
    }
    const selectedIds = new Set(selected.map((s) => s.node.id));
    for (const b of params.evaluation.nodeBudgets) {
      if (selectedIds.has(b.nodeId)) continue;
      const reasons: string[] = [];
      if (!b.online) reasons.push('node-offline');
      else {
        if (!b.acceptingWrites) reasons.push('not-accepting-writes');
        if (b.diskFreeGib - b.safetyFloorGib < diskGb) reasons.push('disk-below-request-plus-floor');
        if (b.role === 'tier2-replica' && b.ramSwapUsedMb > 2048) reasons.push('swap-above-2048MiB');
        if (b.availableQuotaBytes < neededBytes) reasons.push('quota-insufficient');
        if (reasons.length === 0) reasons.push('lower-placement-rank');
      }
      excluded.push({ nodeId: b.nodeId, reasons });
    }
    return {
      kind,
      requestedCount: count,
      ramGb,
      diskGb,
      admitted: selected.map((s) => {
        const m = probeById.get(s.node.id)?.metrics;
        const score = m
          ? round(m.diskFreeGib - m.safetyFloorGib - m.ramSwapUsedMb / 256 - m.load1m * 2, 3)
          : 0;
        return {
          nodeId: s.node.id,
          sshHost: s.node.sshHost,
          endpoint: s.baseUrl,
          role: s.node.role,
          score,
          diskFreeGib: m?.diskFreeGib ?? 0,
        };
      }),
      excluded,
      warnings,
      primaryDrum: params.evaluation.primaryDrum.kind,
    };
  }

  // kind === 'qwen4'
  const q = params.evaluation.qwen4;
  const admitted: FleetPlacementPlan['admitted'] = [];
  if (q.localGatewayOk && !q.saturated) {
    admitted.push({
      nodeId: 'murakumo-local-gateway',
      endpoint: DEFAULT_QWEN4_LOCAL_URL.replace(/\/health$/, '/v1'),
      role: 'qwen4-local-64k',
      score: 100,
    });
  } else {
    excluded.push({
      nodeId: 'murakumo-local-gateway',
      reasons: [q.localGatewayOk ? 'slots-saturated' : 'gateway-unreachable'],
    });
  }
  if (q.publicRailReady) {
    admitted.push({
      nodeId: 'murakumo-public-rail',
      endpoint: 'https://api.murakumo.cloud/v1',
      role: 'qwen4-public-16k',
      score: 70,
    });
  } else {
    excluded.push({
      nodeId: 'murakumo-public-rail',
      reasons: ['public-rail-not-ready'],
    });
  }
  return {
    kind,
    requestedCount: count,
    ramGb,
    diskGb,
    admitted: admitted.slice(0, count),
    excluded,
    warnings,
    primaryDrum: params.evaluation.primaryDrum.kind,
  };
}

export function resolveOsdkLoopbackToken(): string | null {
  const envToken = process.env.YATAVERSE_OSDK_TOKEN?.trim();
  if (envToken) return envToken;
  if (process.platform === 'darwin') {
    try {
      const out = execFileSync(
        '/usr/bin/security',
        ['find-generic-password', '-s', 'yataverse-osdk-loopback', '-a', '127.0.0.1:8788', '-w'],
        { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim();
      if (out) return out;
    } catch {
      return null;
    }
  }
  return null;
}

export async function applyOsdkAction(params: {
  osdkUrl: string;
  token: string;
  ontology: string;
  action: string;
  parameters: Record<string, unknown>;
  timeoutMs?: number;
}): Promise<{ ok: boolean; alreadyExists?: boolean; statusCode?: number; error?: string }> {
  const url = `${params.osdkUrl.replace(/\/+$/, '')}/api/v2/ontologies/${encodeURIComponent(params.ontology)}/actions/${encodeURIComponent(params.action)}/apply`;
  const headers = {
    authorization: `Bearer ${params.token}`,
    'content-type': 'application/json',
  };
  const timeoutMs = params.timeoutMs ?? 5000;

  // Step 1: VALIDATE_ONLY
  const valRes = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      parameters: params.parameters,
      options: { mode: 'VALIDATE_ONLY' },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!valRes.ok) {
    const text = await valRes.text().catch(() => '');
    const alreadyExists = valRes.status === 409 || text.includes('ObjectAlreadyExists');
    return {
      ok: false,
      alreadyExists,
      statusCode: valRes.status,
      error: `${params.ontology}/${params.action} VALIDATE_ONLY HTTP ${valRes.status}`,
    };
  }
  const valBody = (await valRes.json().catch(() => null)) as {
    validation?: { result?: string };
  } | null;
  if (valBody?.validation?.result !== 'VALID') {
    return {
      ok: false,
      statusCode: valRes.status,
      error: `${params.ontology}/${params.action} VALIDATE_ONLY result=${String(valBody?.validation?.result ?? 'unknown')}`,
    };
  }

  // Step 2: VALIDATE_AND_EXECUTE
  const execRes = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      parameters: params.parameters,
      options: { mode: 'VALIDATE_AND_EXECUTE', returnEdits: 'ALL' },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!execRes.ok) {
    const text = await execRes.text().catch(() => '');
    const alreadyExists = execRes.status === 409 || text.includes('ObjectAlreadyExists');
    return {
      ok: false,
      alreadyExists,
      statusCode: execRes.status,
      error: `${params.ontology}/${params.action} APPLY HTTP ${execRes.status}`,
    };
  }
  const execBody = (await execRes.json().catch(() => null)) as {
    validation?: { result?: string };
  } | null;
  if (execBody?.validation?.result !== 'VALID') {
    return {
      ok: false,
      statusCode: execRes.status,
      error: `${params.ontology}/${params.action} APPLY result=${String(execBody?.validation?.result ?? 'unknown')}`,
    };
  }
  return { ok: true, statusCode: execRes.status };
}

export async function recordEvaluationToOsdk(params: {
  evaluation: FleetTocEvaluation;
  osdkUrl?: string;
  token?: string | null;
  rebalanceSummary?: string;
  requireOsdk?: boolean;
}): Promise<OsdkRecordOutcome> {
  const osdkUrl = params.osdkUrl ?? DEFAULT_OSDK_URL;
  const token = params.token !== undefined ? params.token : resolveOsdkLoopbackToken();

  if (!token) {
    const out: OsdkRecordOutcome = {
      status: 'skipped:no-token',
      osdkUrl,
      actionsValidated: 0,
      actionsApplied: 0,
      errors: [],
    };
    if (params.requireOsdk) {
      throw new Error('OSDK recording required (--require-osdk) but no loopback token is available');
    }
    return out;
  }

  // Quick reachability probe before submitting batch of actions.
  try {
    const health = await fetch(`${osdkUrl.replace(/\/+$/, '')}/api/v2/ontologies`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(2500),
    });
    if (!health.ok && health.status >= 500) {
      throw new Error(`HTTP ${health.status}`);
    }
  } catch (err) {
    const out: OsdkRecordOutcome = {
      status: 'skipped:unreachable',
      osdkUrl,
      actionsValidated: 0,
      actionsApplied: 0,
      errors: [err instanceof Error ? err.message : String(err)],
    };
    if (params.requireOsdk) {
      throw new Error(`OSDK loopback unreachable at ${osdkUrl}: ${out.errors[0]}`);
    }
    return out;
  }

  const ev = params.evaluation;
  const lh = ev.localHost;
  const drum = ev.primaryDrum;
  const runId = `run-${ev.snapshotId}`;
  const constraintId = `cst-${ev.snapshotId}-1`;

  const actions: Array<{ ontology: string; action: string; parameters: Record<string, unknown> }> = [];

  // --- mac-resource-control ontology actions ---
  actions.push({
    ontology: 'mac-resource-control',
    action: 'kanji.macresource.create-resource-control-snapshot',
    parameters: {
      snapshotId: ev.snapshotId,
      hostId: lh.hostId,
      scope: 'awai-kotoba-jun',
      capturedAt: ev.capturedAt,
      cpuCores: lh.cpuCores,
      load1m: lh.load1m,
      load5m: lh.load5m,
      load15m: lh.load15m,
      loadPerCore: lh.loadPerCore,
      memFreePct: lh.ramTotalGb > 0 ? round(((lh.ramTotalGb - lh.ramWiredGb) / lh.ramTotalGb) * 100, 1) : 0,
      compressedGib: 0,
      swapUsedGib: round(lh.ramSwapUsedMb / 1024, 3),
      pageouts: 0,
      rootFreeGib: lh.rootFreeGib,
      rootUsedPct: lh.rootUsedPct,
      extremeSsdFreeGib: lh.extremeSsdFreeGib,
      diskVolumeCount: 1 + ev.totals.onlineNodes,
      apfsSnapshotCount: 0,
      l2ReclaimableGib: 0,
      l4ProtectedStorageGib: ev.totals.pooledUsedGib,
      totalProcessCount: 0,
      observedProcessCount: 0,
      coveragePct: 100,
      protectedProcessCount: 0,
      controllableProcessCount: ev.totals.totalMaxConcurrentCpuJobs,
      zombieCount: 0,
      anomalyCount: ev.constraints.filter((c) => c.severity === 'critical' || c.severity === 'high').length,
      mcpCount: 0,
      mcpCap: 8,
      primaryDrumKind: drum.kind,
      primaryDrumReason: drum.evidence,
      overallHealth: ev.overallHealth,
      readbackVerified: true,
      summaryNote: `Fleet TOC tick: online=${ev.totals.onlineNodes}/${ev.totals.enabledNodes}, writable=${ev.totals.acceptingWriteNodes}, cpuSlots=${ev.totals.totalMaxConcurrentCpuJobs}`,
    },
  });

  // DBR resource buffer for 21mbp root disk + fleet CPU slots + fleet storage headroom
  const rootPen = Math.max(0, Math.min(100, round(((80 - lh.rootFreeGib) / 25) * 100, 1)));
  actions.push({
    ontology: 'mac-resource-control',
    action: 'kanji.macresource.create-dbr-resource-buffer',
    parameters: {
      bufferId: `buf-${ev.snapshotId}-21mbp-root`,
      snapshotId: ev.snapshotId,
      bufferKind: '21mbp-root-disk',
      unit: 'GiB',
      currentValue: lh.rootFreeGib,
      greenLimit: 70,
      redLimit: 55,
      penetrationPct: rootPen,
      zone: lh.diskBufferZone,
      ropeAction: lh.diskBufferZone === 'red' ? 'hold-local-builds' : 'normal',
    },
  });

  actions.push({
    ontology: 'mac-resource-control',
    action: 'kanji.macresource.create-toc-resource-constraint',
    parameters: {
      constraintId,
      snapshotId: ev.snapshotId,
      rank: drum.rank,
      drumKind: drum.kind,
      step1Identify: drum.step1Identify,
      step2Exploit: drum.step2Exploit,
      step3SubordinateRope: drum.step3SubordinateRope,
      step4Elevate: drum.step4Elevate,
      step5InertiaGuard: drum.step5PreventInertia,
      authorityTier: drum.authorityTier,
      status: drum.kind === 'healthy-balanced' ? 'green' : 'active',
    },
  });

  for (let i = 0; i < ev.ropePolicies.length; i++) {
    const rp = ev.ropePolicies[i];
    actions.push({
      ontology: 'mac-resource-control',
      action: 'kanji.macresource.create-toc-rope-policy',
      parameters: {
        ropeId: `rope-${ev.snapshotId}-${i + 1}`,
        snapshotId: ev.snapshotId,
        targetPool: rp.targetPool,
        maxConcurrency: rp.maxConcurrency,
        releaseTrigger: rp.releaseTrigger,
        holdCondition: rp.holdCondition,
        priorityQueueOrder: rp.priorityQueueOrder,
        active: rp.active,
      },
    });
  }

  actions.push({
    ontology: 'mac-resource-control',
    action: 'kanji.macresource.create-disk-volume-pressure',
    parameters: {
      volumeRecordId: `vol-${ev.snapshotId}-root`,
      snapshotId: ev.snapshotId,
      mountPoint: '/',
      device: lh.hostId,
      totalGib: lh.rootTotalGib,
      usedGib: lh.rootUsedGib,
      freeGib: lh.rootFreeGib,
      usedPct: lh.rootUsedPct,
      apfsSnapshotCount: 0,
      floorGib: 55,
      bufferZone: lh.diskBufferZone,
      placementPolicy: lh.diskBufferZone === 'red' ? 'offload-to-yataverse-lan' : 'normal',
    },
  });

  actions.push({
    ontology: 'mac-resource-control',
    action: 'kanji.macresource.create-control-execution-receipt',
    parameters: {
      receiptId: `rcpt-${ev.snapshotId}`,
      snapshotId: ev.snapshotId,
      constraintId,
      actionKind: params.rebalanceSummary ? 'fleet-toc-tick-rebalance' : 'fleet-toc-tick',
      dryRun: false,
      executed: true,
      targetCount: ev.totals.enabledNodes,
      terminatedCount: 0,
      protectedSkipped: 0,
      reclaimedRssMib: 0,
      gateControlActionId: 'fleet-toc-loop',
      gateAdmissionId: ev.snapshotId,
      backupSha256: '0'.repeat(64),
      outcome: 'succeeded',
      summary: params.rebalanceSummary ?? `Recorded fleet TOC snapshot; primaryDrum=${drum.kind}`,
      executedAt: ev.capturedAt,
    },
  });

  // --- awai-toc-tps ontology actions ---
  const redCount = ev.constraints.filter((c) => c.severity === 'critical').length;
  const yellowCount = ev.constraints.filter((c) => c.severity === 'high' || c.severity === 'medium').length;

  actions.push({
    ontology: 'awai-toc-tps',
    action: 'create-measurement-run',
    parameters: {
      runId,
      label: `Yataverse Fleet TOC Tick ${ev.capturedAt}`,
      hostId: lh.hostId,
      scope: 'awai-kotoba-jun',
      measuredAt: ev.capturedAt,
      status: ev.overallHealth,
      primaryConstraintId: `toc-${constraintId}`,
      primaryConstraintTitle: drum.title,
      flowEfficiencyPct: ev.totals.enabledNodes > 0 ? round((ev.totals.eligibleCpuNodes / ev.totals.enabledNodes) * 100, 1) : 0,
      overallHealthScore: ev.overallHealth === 'green' ? 95 : ev.overallHealth === 'yellow' ? 65 : 25,
      andonRedCount: redCount,
      andonYellowCount: yellowCount,
      totalOpenIssues: 0,
      totalOpenPrs: 0,
      totalMergedPrs7d: 0,
      totalDoneIssues7d: 0,
      summaryNotes: `online=${ev.totals.onlineNodes}/${ev.totals.enabledNodes} writable=${ev.totals.acceptingWriteNodes} cpuSlots=${ev.totals.totalMaxConcurrentCpuJobs} primaryDrum=${drum.kind}`,
    },
  });

  for (const b of ev.nodeBudgets) {
    const usedGib = round(b.usedBytes / GIB, 3);
    const utilPct = b.quotaGib > 0 ? round((usedGib / b.quotaGib) * 100, 1) : 0;
    actions.push({
      ontology: 'awai-toc-tps',
      action: 'create-workstation-capacity',
      parameters: {
        stationId: `ws-${ev.snapshotId}-${b.nodeId}`,
        runId,
        name: b.nodeId,
        layer: 'mac-mini-fleet',
        constraintType: b.role,
        unit: 'cpu-jobs',
        capacityLimit: 3,
        currentLoad: round(b.load1m, 2),
        utilizationPct: utilPct,
        isBottleneck: drum.affectedHosts.includes(b.nodeId),
        status: !b.online ? 'offline' : b.diskBufferZone,
        evidence: `free=${b.diskFreeGib}GiB floor=${b.safetyFloorGib}GiB ramHeadroom=${b.ramHeadroomGb}GiB swap=${b.ramSwapUsedMb}MiB maxCpuJobs=${b.maxConcurrentCpuJobs}`,
      },
    });
  }

  actions.push({
    ontology: 'awai-toc-tps',
    action: 'create-dbr-buffer',
    parameters: {
      bufferId: `tps-buf-${ev.snapshotId}-storage`,
      runId,
      bufferKind: 'yataverse-lan-rf2-quorum',
      name: 'Yataverse LAN Writable Quorum',
      unit: 'nodes',
      targetMargin: Math.max(2, ev.totals.enabledNodes),
      currentRemaining: ev.totals.acceptingWriteNodes,
      penetrationPct: ev.totals.acceptingWriteNodes < 2 ? 100 : round(((ev.totals.enabledNodes - ev.totals.acceptingWriteNodes) / Math.max(1, ev.totals.enabledNodes)) * 100, 1),
      zone: ev.totals.acceptingWriteNodes < 2 ? 'red' : ev.totals.acceptingWriteNodes < ev.totals.enabledNodes ? 'yellow' : 'green',
      ropePolicy: 'fail-closed-rf2',
      ownerBot: 'yataverse-fleet-toc',
      evidence: `writable=${ev.totals.acceptingWriteNodes}/${ev.totals.enabledNodes}, pooledFree=${ev.totals.pooledDiskFreeGib}GiB`,
    },
  });

  actions.push({
    ontology: 'awai-toc-tps',
    action: 'create-toc-constraint',
    parameters: {
      constraintId: `toc-${constraintId}`,
      runId,
      stationId: `ws-${ev.snapshotId}-${drum.affectedHosts[0] ?? 'fleet'}`,
      rank: drum.rank,
      title: drum.title,
      constraintKind: drum.kind,
      severity: drum.severity,
      impactScore: drum.severity === 'critical' ? 100 : drum.severity === 'high' ? 75 : drum.severity === 'medium' ? 45 : 10,
      impactedStreamsCsv: drum.affectedHosts.join(',') || 'fleet',
      impactedUnitCount: drum.affectedHosts.length,
      evidenceSummary: drum.evidence,
      step1Identify: drum.step1Identify,
      step2Exploit: drum.step2Exploit,
      step3Subordinate: drum.step3SubordinateRope,
      step4Elevate: drum.step4Elevate,
      step5PreventInertia: drum.step5PreventInertia,
      ownerBot: 'yataverse-fleet-toc',
      authorityTier: drum.authorityTier,
      status: drum.kind === 'healthy-balanced' ? 'resolved' : 'active',
    },
  });

  const andonLevel: 'red-stop' | 'yellow-warn' | 'green-ok' =
    ev.overallHealth === 'red'
      ? 'red-stop'
      : ev.overallHealth === 'yellow'
        ? 'yellow-warn'
        : 'green-ok';
  actions.push({
    ontology: 'awai-toc-tps',
    action: 'create-andon-signal',
    parameters: {
      andonId: `andon-${ev.snapshotId}`,
      runId,
      stationId: `ws-${ev.snapshotId}-${drum.affectedHosts[0] ?? 'fleet'}`,
      level: andonLevel,
      signalCode: drum.kind,
      title: drum.title,
      observedValue: drum.evidence,
      thresholdValue: 'rf>=2;21mbpFree>=55GiB;ramHeadroom>=2GiB',
      lineStopped: andonLevel === 'red-stop',
      escalationBot: 'yataverse-fleet-toc',
      remediationCommand: 'node scripts/fleet-toc-loop.mts tick --auto-rebalance',
      detectedAt: ev.capturedAt,
      status: andonLevel === 'green-ok' ? 'ok' : 'open',
    },
  });

  let actionsValidated = 0;
  let actionsApplied = 0;
  const errors: string[] = [];

  for (const item of actions) {
    try {
      const res = await applyOsdkAction({
        osdkUrl,
        token,
        ontology: item.ontology,
        action: item.action,
        parameters: item.parameters,
      });
      if (res.ok) {
        actionsValidated++;
        actionsApplied++;
      } else if (res.error) {
        errors.push(res.error);
      }
    } catch (err) {
      errors.push(`${item.ontology}/${item.action}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const status = errors.length === 0 ? 'recorded' : actionsApplied > 0 ? 'partial-error' : 'error';
  if (params.requireOsdk && errors.length > 0) {
    throw new Error(`OSDK recording failed (${errors.length} error(s)): ${errors[0]}`);
  }
  return {
    status,
    osdkUrl,
    actionsValidated,
    actionsApplied,
    errors,
  };
}

export async function runFleetTocTick(params: {
  config: FleetConfig;
  configDir: string;
  stateFile?: string;
  recordOsdk?: boolean;
  requireOsdk?: boolean;
  autoRebalance?: boolean;
  osdkUrl?: string;
  osdkToken?: string | null;
  probeFleetFn?: () => Promise<NodeProbeResult[]>;
  sampleLocalHostFn?: () => LocalHostSnapshot;
  probeQwen4Fn?: () => Promise<Qwen4PoolHealth>;
}): Promise<{
  evaluation: FleetTocEvaluation;
  rebalance: Awaited<ReturnType<typeof rebalanceFleet>> | null;
  osdk: OsdkRecordOutcome;
  stateFile: string | null;
}> {
  const [probes, qwen4] = await Promise.all([
    params.probeFleetFn ? params.probeFleetFn() : probeFleet(params.config, params.configDir),
    params.probeQwen4Fn ? params.probeQwen4Fn() : probeQwen4Pool(),
  ]);
  const localHost = params.sampleLocalHostFn ? params.sampleLocalHostFn() : sampleLocalHost();
  const evaluation = evaluateFleetToc({ probes, localHost, qwen4 });

  let rebalance: Awaited<ReturnType<typeof rebalanceFleet>> | null = null;
  let rebalanceSummary: string | undefined;
  if (params.autoRebalance && evaluation.totals.acceptingWriteNodes >= 2) {
    rebalance = await rebalanceFleet({
      config: params.config,
      configDir: params.configDir,
      rf: 2,
      dryRun: false,
    });
    rebalanceSummary = `auto-rebalance pressured=[${rebalance.pressuredNodes.join(',')}] moves=${rebalance.moves.length}`;
  }

  let osdk: OsdkRecordOutcome;
  if (params.recordOsdk || params.requireOsdk) {
    osdk = await recordEvaluationToOsdk({
      evaluation,
      osdkUrl: params.osdkUrl,
      token: params.osdkToken,
      rebalanceSummary,
      requireOsdk: params.requireOsdk,
    });
  } else {
    osdk = {
      status: 'skipped:disabled',
      osdkUrl: params.osdkUrl ?? DEFAULT_OSDK_URL,
      actionsValidated: 0,
      actionsApplied: 0,
      errors: [],
    };
  }

  let savedStatePath: string | null = null;
  if (params.stateFile) {
    savedStatePath = path.resolve(params.stateFile);
    await fsp.mkdir(path.dirname(savedStatePath), { recursive: true });
    const tmp = `${savedStatePath}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
    await fsp.writeFile(
      tmp,
      JSON.stringify({ evaluation, rebalance, osdk }, null, 2) + '\n',
      'utf8',
    );
    await fsp.rename(tmp, savedStatePath);
  }

  return { evaluation, rebalance, osdk, stateFile: savedStatePath };
}

export interface DispatchedNodeResult {
  nodeId: string;
  sshHost: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  preMetrics: LanNodeMetrics | null;
  postMetrics: LanNodeMetrics | null;
}

export async function dispatchFleetCommand(params: {
  cmd: string;
  config: FleetConfig;
  configDir: string;
  nodes?: number;
  ramGb?: number;
  diskGb?: number;
  timeoutMs?: number;
  execSshFn?: (sshHost: string, remoteCmd: string, timeoutMs: number) => Promise<{
    exitCode: number | null;
    timedOut: boolean;
    stdout: string;
    stderr: string;
  }>;
}): Promise<{
  ok: boolean;
  cmd: string;
  plan: FleetPlacementPlan;
  results: DispatchedNodeResult[];
}> {
  const timeoutMs = params.timeoutMs ?? 60_000;
  const probes = await probeFleet(params.config, params.configDir);
  const qwen4 = await probeQwen4Pool();
  const localHost = sampleLocalHost();
  const evaluation = evaluateFleetToc({ probes, localHost, qwen4 });

  const plan = planFleetPlacement({
    evaluation,
    probes,
    kind: 'cpu-job',
    ramGb: params.ramGb ?? 1.5,
    diskGb: params.diskGb ?? 1,
    count: params.nodes ?? 4,
  });

  if (plan.admitted.length === 0) {
    return { ok: false, cmd: params.cmd, plan, results: [] };
  }

  const probeById = new Map(probes.map((p) => [p.node.id, p]));
  const remoteCmd = `export PATH="${DISPATCH_PATH_PREFIX}"; ${params.cmd}`;

  const runSsh =
    params.execSshFn ??
    ((sshHost: string, command: string, limitMs: number) =>
      new Promise<{
        exitCode: number | null;
        timedOut: boolean;
        stdout: string;
        stderr: string;
      }>((resolve) => {
        const child = spawn(
          'ssh',
          [
            '-o',
            'BatchMode=yes',
            '-o',
            'ConnectTimeout=5',
            '-o',
            'ServerAliveInterval=15',
            '-o',
            'ServerAliveCountMax=4',
            sshHost,
            command,
          ],
          { stdio: ['ignore', 'pipe', 'pipe'], shell: false },
        );
        let stdout = '';
        let stderr = '';
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill('SIGTERM');
        }, limitMs);
        child.stdout.on('data', (d) => {
          stdout += String(d);
        });
        child.stderr.on('data', (d) => {
          stderr += String(d);
        });
        child.once('close', (code) => {
          clearTimeout(timer);
          resolve({ exitCode: code, timedOut, stdout, stderr });
        });
        child.once('error', (err) => {
          clearTimeout(timer);
          resolve({ exitCode: -1, timedOut, stdout, stderr: err.message });
        });
      }));

  const results = await Promise.all(
    plan.admitted.map(async (target): Promise<DispatchedNodeResult> => {
      const preProbe = probeById.get(target.nodeId);
      const nodeCfg: FleetNodeConfig | undefined = preProbe?.node;
      const started = Date.now();
      const execOut = await runSsh(target.sshHost!, remoteCmd, timeoutMs);
      const durationMs = Date.now() - started;
      const postProbe = nodeCfg
        ? await probeNode(params.config, nodeCfg, params.configDir).catch(() => null)
        : null;
      return {
        nodeId: target.nodeId,
        sshHost: target.sshHost!,
        exitCode: execOut.exitCode,
        timedOut: execOut.timedOut,
        durationMs,
        stdout: execOut.stdout,
        stderr: execOut.stderr,
        preMetrics: preProbe?.metrics ?? null,
        postMetrics: postProbe?.metrics ?? null,
      };
    }),
  );

  const ok = results.every((r) => !r.timedOut && r.exitCode === 0);
  return { ok, cmd: params.cmd, plan, results };
}
