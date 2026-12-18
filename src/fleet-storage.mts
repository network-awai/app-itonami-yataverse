// Yataverse TOC Fleet Storage Router, Replicator & Lossless Archiver.
// Zero external npm dependencies: uses Node 22.18+/24+ built-ins + local Yataverse modules.
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  CODEC_DAG_CBOR,
  cidFromBytes,
  cidToBytes,
  cidFor,
  parseCid,
  rawCid,
  verifyBlock,
} from './cid.mts';
import { decodeDagCbor, encodeDagCbor } from './dag-cbor.mts';
import {
  KIND,
  envelopeFromJson,
  verifyReceipt,
} from './receipt.mts';
import type { LanNodeMetrics, NodeRole, PublishedNodeKeySet } from './lan-node.mts';

export const DEFAULT_CHUNK_SIZE = 1024 * 1024; // 1 MiB
export const MIN_CHUNK_SIZE = 65536; // 64 KiB
export const MAX_CHUNK_SIZE = 16777216; // 16 MiB

export function validateChunkSize(chunkSize?: number): number {
  if (chunkSize === undefined) return DEFAULT_CHUNK_SIZE;
  if (!Number.isInteger(chunkSize) || chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) {
    throw new RangeError(
      `Invalid chunk size ${chunkSize}: must be an integer between ${MIN_CHUNK_SIZE} and ${MAX_CHUNK_SIZE} bytes`,
    );
  }
  return chunkSize;
}
const GIB = 1024 ** 3;
const DEFAULT_PROBE_TIMEOUT_MS = 3000;
const DEFAULT_TRANSFER_TIMEOUT_MS = 30_000;

export interface FleetNodeConfig {
  id: string;
  sshHost: string;
  lanIp: string;
  port: number;
  role: NodeRole;
  quotaGib: number;
  safetyFloorGib: number;
  enabled: boolean;
  tokenFile?: string;
  dataDir?: string;
  allowInternalDisk?: boolean;
}

export interface FleetConfig {
  tokenFile?: string;
  nodes: FleetNodeConfig[];
}

export interface NodeProbeResult {
  node: FleetNodeConfig;
  baseUrl: string;
  online: boolean;
  latencyMs: number;
  metrics: LanNodeMetrics | null;
  error: string | null;
}

export interface PlacementSelection {
  selected: NodeProbeResult[];
  warnings: string[];
  candidatesConsidered: number;
}

export interface ArchiveChunkRef {
  cid: string;
  size: number;
}

export interface ArchiveManifestBlock {
  v: 1;
  kind: 'yataverse-fleet-archive';
  name: string;
  originalPath: string;
  totalBytes: number;
  archiveSha256: string;
  compression: 'none' | 'gzip';
  chunkSize: number;
  chunks: ArchiveChunkRef[];
  createdAt: string;
}

export interface StoredReceiptRecord {
  nodeId: string;
  cid: string;
  size: number;
  receipt: Record<string, unknown>;
}

export interface YataverseFleetManifest {
  v: 1;
  kind: 'yataverse-fleet-archive-manifest';
  name: string;
  rootCid: string;
  chunkCids: string[];
  chunks: ArchiveChunkRef[];
  nodeIds: string[];
  rf: number;
  totalBytes: number;
  archiveSha256: string;
  compression: 'none' | 'gzip';
  chunkSize: number;
  originalPath: string;
  remoteHost: string | null;
  createdAt: string;
  rootReceipts: StoredReceiptRecord[];
  chunkReceipts: StoredReceiptRecord[];
  readbackVerified: boolean;
  warnings: string[];
}

export interface FleetStatusReport {
  timestamp: string;
  nodes: Array<{
    id: string;
    role: NodeRole;
    lanIp: string;
    port: number;
    enabled: boolean;
    online: boolean;
    latencyMs: number;
    error: string | null;
    metrics: LanNodeMetrics | null;
  }>;
  totals: {
    configuredNodes: number;
    enabledNodes: number;
    onlineNodes: number;
    acceptingWriteNodes: number;
    pooledQuotaBytes: number;
    pooledUsedBytes: number;
    pooledAvailableQuotaBytes: number;
    pooledDiskFreeBytes: number;
    pooledBlockCount: number;
  };
}

export function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function resolveDefaultConfigPath(explicitPath?: string): string {
  if (explicitPath) return path.resolve(expandHome(explicitPath));
  const homeCfg = path.join(os.homedir(), '.config', 'yataverse', 'fleet-nodes.json');
  if (fs.existsSync(homeCfg)) return homeCfg;
  return path.resolve('./fleet-nodes.json');
}

export function loadFleetConfig(configPath?: string): {
  config: FleetConfig;
  configDir: string;
  resolvedPath: string;
} {
  const resolvedPath = resolveDefaultConfigPath(configPath);
  const raw = fs.readFileSync(resolvedPath, 'utf8');
  const parsed = JSON.parse(raw) as FleetConfig;
  if (!parsed || !Array.isArray(parsed.nodes)) {
    throw new Error(`Invalid fleet config at ${resolvedPath}: missing nodes array`);
  }
  return {
    config: parsed,
    configDir: path.dirname(resolvedPath),
    resolvedPath,
  };
}

export function resolveNodeToken(
  config: FleetConfig,
  node: FleetNodeConfig,
  configDir: string,
): string {
  const fileRef = node.tokenFile ?? config.tokenFile;
  if (fileRef) {
    const expanded = expandHome(fileRef);
    const resolved = path.isAbsolute(expanded) ? expanded : path.resolve(configDir, expanded);
    const token = fs.readFileSync(resolved, 'utf8').trim();
    if (!token) throw new Error(`Empty bearer token file for node ${node.id}: ${resolved}`);
    return token;
  }
  const envToken = process.env.YATAVERSE_LAN_TOKEN?.trim() ?? '';
  if (envToken) return envToken;
  throw new Error(
    `No bearer token configured for node ${node.id} (set tokenFile in fleet-nodes.json or YATAVERSE_LAN_TOKEN)`,
  );
}

export function nodeBaseUrl(node: FleetNodeConfig): string {
  const host = node.lanIp.includes(':') ? `[${node.lanIp}]` : node.lanIp;
  return `http://${host}:${node.port}`;
}

export function scoreNodeForStorage(metrics: LanNodeMetrics): number {
  return (
    metrics.diskFreeGib -
    metrics.safetyFloorGib -
    metrics.ramSwapUsedMb / 256 -
    metrics.load1m * 2
  );
}

export function selectPlacementNodes(
  probes: NodeProbeResult[],
  opts: {
    rf: number;
    neededBytes?: number;
    excludeNodeIds?: Set<string>;
    minBufferAboveFloorGib?: number;
  },
): PlacementSelection {
  const rf = opts.rf;
  if (!Number.isInteger(rf) || rf < 1) {
    throw new Error(`Invalid replication factor rf=${rf}`);
  }
  const neededBytes = opts.neededBytes ?? 0;
  const neededGib = neededBytes / GIB;
  const minExtraFloor = opts.minBufferAboveFloorGib ?? 0;
  const exclude = opts.excludeNodeIds ?? new Set<string>();
  const warnings: string[] = [];

  const onlineWritable = probes.filter((p) => {
    if (!p.online || !p.metrics) return false;
    if (exclude.has(p.node.id)) return false;
    const m = p.metrics;
    if (!m.acceptingWrites) return false;
    if (m.diskFreeGib - m.safetyFloorGib < neededGib + minExtraFloor) return false;
    if (m.availableQuotaBytes < neededBytes) return false;
    return true;
  });

  const healthyTier1 = onlineWritable
    .filter((p) => p.node.role === 'tier1-vault' && p.metrics!.ramSwapUsedMb <= 2048)
    .sort((a, b) => scoreNodeForStorage(b.metrics!) - scoreNodeForStorage(a.metrics!));

  const swapWarnTier1 = onlineWritable
    .filter((p) => p.node.role === 'tier1-vault' && p.metrics!.ramSwapUsedMb > 2048)
    .sort((a, b) => scoreNodeForStorage(b.metrics!) - scoreNodeForStorage(a.metrics!));

  const healthyTier2 = onlineWritable
    .filter((p) => p.node.role === 'tier2-replica' && p.metrics!.ramSwapUsedMb <= 2048)
    .sort((a, b) => scoreNodeForStorage(b.metrics!) - scoreNodeForStorage(a.metrics!));

  const selected: NodeProbeResult[] = [];
  const pickedIds = new Set<string>();

  const pick = (p: NodeProbeResult) => {
    if (pickedIds.has(p.node.id)) return;
    pickedIds.add(p.node.id);
    selected.push(p);
  };

  if (rf >= 2) {
    // Prefer 1 healthy tier1-vault + (rf - 1) tier2-replica nodes.
    if (healthyTier1.length > 0) {
      pick(healthyTier1[0]);
    } else if (swapWarnTier1.length > 0 && healthyTier2.length < rf) {
      pick(swapWarnTier1[0]);
      warnings.push(
        `tier1-vault ${swapWarnTier1[0].node.id} selected with elevated swap (${swapWarnTier1[0].metrics!.ramSwapUsedMb} MiB > 2048 MiB)`,
      );
    }

    for (const candidate of healthyTier2) {
      if (selected.length >= rf) break;
      pick(candidate);
    }

    // If still short of rf, fill from remaining healthy tier1, then swap-warned tier1.
    for (const candidate of healthyTier1) {
      if (selected.length >= rf) break;
      pick(candidate);
    }
    for (const candidate of swapWarnTier1) {
      if (selected.length >= rf) break;
      pick(candidate);
      warnings.push(
        `tier1-vault ${candidate.node.id} selected with elevated swap (${candidate.metrics!.ramSwapUsedMb} MiB > 2048 MiB)`,
      );
    }
  } else {
    // rf === 1: pick highest-scoring healthy node overall (tier1 or tier2), falling back to swapWarnTier1.
    const allHealthy = [...healthyTier1, ...healthyTier2].sort(
      (a, b) => scoreNodeForStorage(b.metrics!) - scoreNodeForStorage(a.metrics!),
    );
    if (allHealthy.length > 0) {
      pick(allHealthy[0]);
    } else if (swapWarnTier1.length > 0) {
      pick(swapWarnTier1[0]);
      warnings.push(
        `tier1-vault ${swapWarnTier1[0].node.id} selected with elevated swap (${swapWarnTier1[0].metrics!.ramSwapUsedMb} MiB > 2048 MiB)`,
      );
    }
  }

  if (selected.length < rf) {
    throw new Error(
      `Fail-closed placement: need RF=${rf} eligible nodes for ${neededBytes} bytes, but only ${selected.length} available`,
    );
  }

  return {
    selected,
    warnings,
    candidatesConsidered: onlineWritable.length,
  };
}

export async function probeNode(
  config: FleetConfig,
  node: FleetNodeConfig,
  configDir: string,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
): Promise<NodeProbeResult> {
  const baseUrl = nodeBaseUrl(node);
  const started = Date.now();
  try {
    const token = resolveNodeToken(config, node, configDir);
    const res = await fetch(`${baseUrl}/metrics`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return {
        node,
        baseUrl,
        online: false,
        latencyMs: Date.now() - started,
        metrics: null,
        error: `HTTP ${res.status}`,
      };
    }
    const metrics = (await res.json()) as LanNodeMetrics;
    return {
      node,
      baseUrl,
      online: true,
      latencyMs: Date.now() - started,
      metrics,
      error: null,
    };
  } catch (err) {
    return {
      node,
      baseUrl,
      online: false,
      latencyMs: Date.now() - started,
      metrics: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function probeFleet(
  config: FleetConfig,
  configDir: string,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
): Promise<NodeProbeResult[]> {
  const enabledNodes = config.nodes.filter((n) => n.enabled);
  return Promise.all(
    enabledNodes.map((node) => probeNode(config, node, configDir, timeoutMs)),
  );
}

export async function getFleetStatus(
  config: FleetConfig,
  configDir: string,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
): Promise<FleetStatusReport> {
  const enabledProbes = await probeFleet(config, configDir, timeoutMs);
  const probeById = new Map(enabledProbes.map((p) => [p.node.id, p]));

  let onlineNodes = 0;
  let acceptingWriteNodes = 0;
  let pooledQuotaBytes = 0;
  let pooledUsedBytes = 0;
  let pooledAvailableQuotaBytes = 0;
  let pooledDiskFreeBytes = 0;
  let pooledBlockCount = 0;

  const nodes = config.nodes.map((node) => {
    const probe = probeById.get(node.id);
    if (!node.enabled || !probe) {
      return {
        id: node.id,
        role: node.role,
        lanIp: node.lanIp,
        port: node.port,
        enabled: node.enabled,
        online: false,
        latencyMs: 0,
        error: node.enabled ? 'not-probed' : 'disabled',
        metrics: null,
      };
    }
    if (probe.online && probe.metrics) {
      onlineNodes++;
      if (probe.metrics.acceptingWrites) acceptingWriteNodes++;
      pooledQuotaBytes += probe.metrics.quotaBytes;
      pooledUsedBytes += probe.metrics.usedBytes;
      pooledAvailableQuotaBytes += probe.metrics.availableQuotaBytes;
      pooledDiskFreeBytes += probe.metrics.diskFreeBytes;
      pooledBlockCount += probe.metrics.blockCount;
    }
    return {
      id: node.id,
      role: node.role,
      lanIp: node.lanIp,
      port: node.port,
      enabled: node.enabled,
      online: probe.online,
      latencyMs: probe.latencyMs,
      error: probe.error,
      metrics: probe.metrics,
    };
  });

  return {
    timestamp: new Date().toISOString(),
    nodes,
    totals: {
      configuredNodes: config.nodes.length,
      enabledNodes: config.nodes.filter((n) => n.enabled).length,
      onlineNodes,
      acceptingWriteNodes,
      pooledQuotaBytes,
      pooledUsedBytes,
      pooledAvailableQuotaBytes,
      pooledDiskFreeBytes,
      pooledBlockCount,
    },
  };
}

export class NodeKeyCache {
  private readonly cache = new Map<string, PublishedNodeKeySet>();

  async getKeySet(baseUrl: string, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS): Promise<PublishedNodeKeySet> {
    const cached = this.cache.get(baseUrl);
    if (cached) return cached;
    const res = await fetch(`${baseUrl}/.well-known/yataverse-node-key.json`, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch node public key from ${baseUrl}: HTTP ${res.status}`);
    }
    const keySet = (await res.json()) as PublishedNodeKeySet;
    if (!keySet || !Array.isArray(keySet.keys) || keySet.keys.length === 0) {
      throw new Error(`Invalid key set from ${baseUrl}`);
    }
    this.cache.set(baseUrl, keySet);
    return keySet;
  }
}

export async function putBlockVerifiedOnNode(params: {
  node: FleetNodeConfig;
  token: string;
  keyCache: NodeKeyCache;
  cid: string;
  bytes: Uint8Array;
  timeoutMs?: number;
}): Promise<StoredReceiptRecord> {
  const baseUrl = nodeBaseUrl(params.node);
  const keySet = await params.keyCache.getKeySet(baseUrl);
  const res = await fetch(`${baseUrl}/ipfs/${encodeURIComponent(params.cid)}`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${params.token}`,
      'content-type': 'application/vnd.ipld.raw',
    },
    body: Buffer.from(params.bytes.buffer, params.bytes.byteOffset, params.bytes.byteLength),
    signal: AbortSignal.timeout(params.timeoutMs ?? DEFAULT_TRANSFER_TIMEOUT_MS),
  });
  const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !payload?.ok || !payload.receipt) {
    throw new Error(
      `PUT /ipfs/${params.cid} to ${params.node.id} failed: HTTP ${res.status} ${String(payload?.error ?? '')}`,
    );
  }
  const parsedCid = parseCid(params.cid);
  if (!parsedCid) throw new Error(`Invalid CID ${params.cid}`);
  const env = envelopeFromJson(payload.receipt);
  await verifyReceipt(env, keySet, {
    kind: KIND.block,
    subject: cidToBytes(params.cid)!,
    contentDigest: parsedCid.digest,
    size: params.bytes.length,
  });
  return {
    nodeId: params.node.id,
    cid: params.cid,
    size: params.bytes.length,
    receipt: payload.receipt as Record<string, unknown>,
  };
}

export async function headBlockOnNode(params: {
  node: FleetNodeConfig;
  token: string;
  cid: string;
  timeoutMs?: number;
}): Promise<boolean> {
  const baseUrl = nodeBaseUrl(params.node);
  try {
    const res = await fetch(`${baseUrl}/ipfs/${encodeURIComponent(params.cid)}`, {
      method: 'HEAD',
      headers: { authorization: `Bearer ${params.token}` },
      signal: AbortSignal.timeout(params.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function getBlockVerifiedFromNode(params: {
  node: FleetNodeConfig;
  token: string;
  cid: string;
  timeoutMs?: number;
}): Promise<Uint8Array> {
  const baseUrl = nodeBaseUrl(params.node);
  const res = await fetch(`${baseUrl}/ipfs/${encodeURIComponent(params.cid)}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${params.token}` },
    signal: AbortSignal.timeout(params.timeoutMs ?? DEFAULT_TRANSFER_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`GET /ipfs/${params.cid} from ${params.node.id} failed: HTTP ${res.status}`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!verifyBlock(params.cid, bytes)) {
    throw new Error(`Readback digest mismatch for ${params.cid} from ${params.node.id}`);
  }
  return bytes;
}

export async function getBlockWithFailover(params: {
  nodes: FleetNodeConfig[];
  config: FleetConfig;
  configDir: string;
  cid: string;
  timeoutMs?: number;
}): Promise<{ bytes: Uint8Array; nodeId: string }> {
  const errors: string[] = [];
  for (const node of params.nodes) {
    try {
      const token = resolveNodeToken(params.config, node, params.configDir);
      const bytes = await getBlockVerifiedFromNode({
        node,
        token,
        cid: params.cid,
        timeoutMs: params.timeoutMs,
      });
      return { bytes, nodeId: node.id };
    } catch (err) {
      errors.push(`${node.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(`All replicas failed for ${params.cid}: ${errors.join('; ')}`);
}

export async function deleteBlockOnNode(params: {
  node: FleetNodeConfig;
  token: string;
  cid: string;
  timeoutMs?: number;
}): Promise<boolean> {
  const baseUrl = nodeBaseUrl(params.node);
  const res = await fetch(`${baseUrl}/ipfs/${encodeURIComponent(params.cid)}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${params.token}` },
    signal: AbortSignal.timeout(params.timeoutMs ?? DEFAULT_TRANSFER_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`DELETE /ipfs/${params.cid} on ${params.node.id} failed: HTTP ${res.status}`);
  }
  const body = (await res.json()) as { deleted?: boolean };
  return Boolean(body.deleted);
}

export async function listAllBlocksOnNode(params: {
  node: FleetNodeConfig;
  token: string;
  timeoutMs?: number;
}): Promise<Array<{ cid: string; size: number; pinned: boolean }>> {
  const baseUrl = nodeBaseUrl(params.node);
  const all: Array<{ cid: string; size: number; pinned: boolean }> = [];
  let cursor: number | null = 0;
  while (cursor !== null) {
    const res = await fetch(`${baseUrl}/blocks?cursor=${cursor}&limit=1000`, {
      method: 'GET',
      headers: { authorization: `Bearer ${params.token}` },
      signal: AbortSignal.timeout(params.timeoutMs ?? DEFAULT_TRANSFER_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`GET /blocks on ${params.node.id} failed: HTTP ${res.status}`);
    }
    const page = (await res.json()) as {
      blocks: Array<{ cid: string; size: number; pinned: boolean }>;
      nextCursor: number | null;
    };
    all.push(...page.blocks);
    cursor = page.nextCursor;
  }
  return all;
}

export function encodeArchiveManifestBlock(manifest: ArchiveManifestBlock): {
  bytes: Uint8Array;
  cid: string;
} {
  // Store each chunk CID as a genuine IPLD Tag-42 CID link so GET /car/<rootCid>
  // natively traverses all chunks.
  const cborValue = {
    v: manifest.v,
    kind: manifest.kind,
    name: manifest.name,
    originalPath: manifest.originalPath,
    totalBytes: manifest.totalBytes,
    archiveSha256: manifest.archiveSha256,
    compression: manifest.compression,
    chunkSize: manifest.chunkSize,
    chunks: manifest.chunks.map((c) => ({
      cid: { cid: cidToBytes(c.cid)! },
      size: c.size,
    })),
    createdAt: manifest.createdAt,
  };
  const bytes = encodeDagCbor(cborValue);
  const cid = cidFor(bytes, CODEC_DAG_CBOR);
  return { bytes, cid };
}

export function decodeArchiveManifestBlock(bytes: Uint8Array): ArchiveManifestBlock {
  const decoded = decodeDagCbor(bytes).value;
  if (!(decoded instanceof Map)) throw new Error('Manifest block is not a DAG-CBOR map');
  const kind = decoded.get('kind');
  if (kind !== 'yataverse-fleet-archive') {
    throw new Error(`Unexpected manifest kind: ${String(kind)}`);
  }
  const rawChunks = decoded.get('chunks');
  if (!Array.isArray(rawChunks)) throw new Error('Manifest missing chunks array');
  const chunks: ArchiveChunkRef[] = rawChunks.map((item) => {
    if (!(item instanceof Map)) throw new Error('Invalid chunk entry in manifest');
    const cidField = item.get('cid');
    let cidStr: string | null = null;
    if (typeof cidField === 'string') {
      cidStr = cidField;
    } else if (cidField && typeof cidField === 'object' && (cidField as { cid?: unknown }).cid instanceof Uint8Array) {
      cidStr = cidFromBytes((cidField as { cid: Uint8Array }).cid);
    }
    if (!cidStr) throw new Error('Invalid chunk CID in manifest');
    const size = Number(item.get('size'));
    return { cid: cidStr, size };
  });

  return {
    v: 1,
    kind: 'yataverse-fleet-archive',
    name: String(decoded.get('name') ?? ''),
    originalPath: String(decoded.get('originalPath') ?? ''),
    totalBytes: Number(decoded.get('totalBytes') ?? 0),
    archiveSha256: String(decoded.get('archiveSha256') ?? ''),
    compression: decoded.get('compression') === 'gzip' ? 'gzip' : 'none',
    chunkSize: Number(decoded.get('chunkSize') ?? DEFAULT_CHUNK_SIZE),
    chunks,
    createdAt: String(decoded.get('createdAt') ?? ''),
  };
}

/**
 * Stream any Readable source through a fixed-size chunker (default 1 MiB) and
 * running SHA-256 hash, uploading each chunk to RF distinct Yataverse nodes and
 * verifying every Ed25519 receipt. Zero temp files on disk, bounded RAM usage.
 */
async function storeStreamToFleet(params: {
  stream: Readable;
  config: FleetConfig;
  configDir: string;
  name: string;
  originalPath: string;
  remoteHost: string | null;
  compression: 'none' | 'gzip';
  rf: number;
  expectedBytes?: number;
  chunkSize?: number;
  manifestOut?: string;
}): Promise<YataverseFleetManifest> {
  const chunkSize = validateChunkSize(params.chunkSize);
  const probes = await probeFleet(params.config, params.configDir);
  const placement = selectPlacementNodes(probes, {
    rf: params.rf,
    neededBytes: params.expectedBytes ?? chunkSize,
  });
  const targetNodes = placement.selected.map((p) => p.node);
  const tokensByNode = new Map(
    targetNodes.map((n) => [n.id, resolveNodeToken(params.config, n, params.configDir)]),
  );
  const keyCache = new NodeKeyCache();

  const sha = crypto.createHash('sha256');
  const chunks: ArchiveChunkRef[] = [];
  const chunkReceipts: StoredReceiptRecord[] = [];
  let totalBytes = 0;

  let pendingBuffers: Buffer[] = [];
  let pendingLen = 0;

  async function flushChunk(chunkBuf: Buffer): Promise<void> {
    const bytes = new Uint8Array(chunkBuf.buffer, chunkBuf.byteOffset, chunkBuf.byteLength);
    const cid = rawCid(bytes);
    const receipts = await Promise.all(
      targetNodes.map((node) =>
        putBlockVerifiedOnNode({
          node,
          token: tokensByNode.get(node.id)!,
          keyCache,
          cid,
          bytes,
        }),
      ),
    );
    chunks.push({ cid, size: bytes.length });
    chunkReceipts.push(...receipts);
  }

  for await (const rawData of params.stream) {
    const buf = Buffer.isBuffer(rawData) ? rawData : Buffer.from(rawData);
    if (buf.length === 0) continue;
    sha.update(buf);
    totalBytes += buf.length;
    pendingBuffers.push(buf);
    pendingLen += buf.length;

    while (pendingLen >= chunkSize) {
      const combined =
        pendingBuffers.length === 1 ? pendingBuffers[0] : Buffer.concat(pendingBuffers, pendingLen);
      const slice = combined.subarray(0, chunkSize);
      await flushChunk(slice);
      const rest = combined.subarray(chunkSize);
      pendingBuffers = rest.length > 0 ? [rest] : [];
      pendingLen = rest.length;
    }
  }

  if (pendingLen > 0) {
    const tail =
      pendingBuffers.length === 1 ? pendingBuffers[0] : Buffer.concat(pendingBuffers, pendingLen);
    await flushChunk(tail);
  } else if (chunks.length === 0) {
    // Store empty raw block for 0-byte files so root manifest has a verifiable chunk.
    await flushChunk(Buffer.alloc(0));
  }

  const archiveSha256 = sha.digest('hex');
  const createdAt = new Date().toISOString();
  const manifestBlock: ArchiveManifestBlock = {
    v: 1,
    kind: 'yataverse-fleet-archive',
    name: params.name,
    originalPath: params.originalPath,
    totalBytes,
    archiveSha256,
    compression: params.compression,
    chunkSize,
    chunks,
    createdAt,
  };

  const { bytes: rootBytes, cid: rootCid } = encodeArchiveManifestBlock(manifestBlock);
  const rootReceipts = await Promise.all(
    targetNodes.map((node) =>
      putBlockVerifiedOnNode({
        node,
        token: tokensByNode.get(node.id)!,
        keyCache,
        cid: rootCid,
        bytes: rootBytes,
      }),
    ),
  );

  // Readback verification across every replica: verify root block on every replica,
  // and stream-verify chunks across replicas to confirm exact archiveSha256.
  for (const node of targetNodes) {
    const token = tokensByNode.get(node.id)!;
    const readRoot = await getBlockVerifiedFromNode({ node, token, cid: rootCid });
    const decoded = decodeArchiveManifestBlock(readRoot);
    if (decoded.archiveSha256 !== archiveSha256 || decoded.totalBytes !== totalBytes) {
      throw new Error(`Readback manifest mismatch on node ${node.id}`);
    }
  }
  const readbackSha = crypto.createHash('sha256');
  let readbackBytes = 0;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    // Verify chunk readback across all replicas (streaming one chunk at a time).
    let canonicalChunkBytes: Uint8Array | null = null;
    for (const node of targetNodes) {
      const token = tokensByNode.get(node.id)!;
      const got = await getBlockVerifiedFromNode({ node, token, cid: chunk.cid });
      if (got.length !== chunk.size) {
        throw new Error(`Readback size mismatch for ${chunk.cid} on ${node.id}`);
      }
      if (!canonicalChunkBytes) canonicalChunkBytes = got;
    }
    readbackSha.update(canonicalChunkBytes!);
    readbackBytes += canonicalChunkBytes!.length;
  }
  if (readbackSha.digest('hex') !== archiveSha256 || readbackBytes !== totalBytes) {
    throw new Error('Readback SHA-256 verification failed across fleet replicas');
  }

  const fullManifest: YataverseFleetManifest = {
    v: 1,
    kind: 'yataverse-fleet-archive-manifest',
    name: params.name,
    rootCid,
    chunkCids: chunks.map((c) => c.cid),
    chunks,
    nodeIds: targetNodes.map((n) => n.id),
    rf: targetNodes.length,
    totalBytes,
    archiveSha256,
    compression: params.compression,
    chunkSize,
    originalPath: params.originalPath,
    remoteHost: params.remoteHost,
    createdAt,
    rootReceipts,
    chunkReceipts,
    readbackVerified: true,
    warnings: placement.warnings,
  };

  if (params.manifestOut) {
    const outPath = path.resolve(expandHome(params.manifestOut));
    await fsp.mkdir(path.dirname(outPath), { recursive: true });
    await fsp.writeFile(outPath, JSON.stringify(fullManifest, null, 2) + '\n', 'utf8');
  }

  return fullManifest;
}

export async function putFileToFleet(params: {
  filePath: string;
  config: FleetConfig;
  configDir: string;
  rf?: number;
  name?: string;
  chunkSize?: number;
  manifestOut?: string;
}): Promise<YataverseFleetManifest> {
  const resolved = path.resolve(expandHome(params.filePath));
  const st = await fsp.stat(resolved);
  if (!st.isFile()) throw new Error(`Not a regular file: ${resolved}`);
  const stream = fs.createReadStream(resolved, { highWaterMark: 256 * 1024 });
  return storeStreamToFleet({
    stream,
    config: params.config,
    configDir: params.configDir,
    name: params.name ?? path.basename(resolved),
    originalPath: resolved,
    remoteHost: null,
    compression: 'none',
    rf: params.rf ?? 2,
    expectedBytes: st.size,
    chunkSize: params.chunkSize,
    manifestOut: params.manifestOut,
  });
}

function shellSingleQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export async function packDirToFleet(params: {
  dirPath: string;
  name: string;
  config: FleetConfig;
  configDir: string;
  rf?: number;
  remoteSsh?: string;
  remoteOpsScript?: string;
  remoteNodeBin?: string;
  chunkSize?: number;
  manifestOut?: string;
}): Promise<YataverseFleetManifest> {
  const targetDir = params.remoteSsh ? params.dirPath : path.resolve(expandHome(params.dirPath));
  const cleanDir = targetDir.replace(/\/+$/, '') || '/';
  const parent = path.posix.dirname(cleanDir);
  const base = path.posix.basename(cleanDir);

  if (!params.remoteSsh) {
    const st = await fsp.stat(cleanDir);
    if (!st.isDirectory()) throw new Error(`Not a directory: ${cleanDir}`);
  }

  let child: ReturnType<typeof spawn>;
  if (params.remoteSsh && params.remoteOpsScript) {
    // Zero remote-shell quoting: send structured JSON command over stdin to remote-exec.
    const nodeBin = params.remoteNodeBin ?? '/opt/homebrew/bin/node';
    child = spawn(
      'ssh',
      [
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=10',
        '-o',
        'ServerAliveInterval=15',
        '-o',
        'ServerAliveCountMax=4',
        params.remoteSsh,
        nodeBin,
        params.remoteOpsScript,
        'remote-exec',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'], shell: false },
    );
    child.stdin!.end(JSON.stringify({ op: 'tar-gz-stream', path: cleanDir }) + '\n');
  } else if (params.remoteSsh) {
    child = spawn(
      'ssh',
      [
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=10',
        '-o',
        'ServerAliveInterval=15',
        '-o',
        'ServerAliveCountMax=4',
        params.remoteSsh,
        `tar -czf - -C ${shellSingleQuote(parent)} ${shellSingleQuote(base)}`,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], shell: false },
    );
  } else {
    child = spawn('tar', ['-czf', '-', '-C', parent, base], {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
  }

  let stderrBuf = '';
  child.stderr.on('data', (d) => {
    if (stderrBuf.length < 4096) stderrBuf += String(d);
  });

  const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    },
  );

  // Attach a bounded consumer before placement probes. Node drains child stdout
  // when the child exits, so a direct read after probing can lose buffered bytes.
  const output = new PassThrough();
  const transfer = pipeline(child.stdout, output);
  const manifestPromise = storeStreamToFleet({
    stream: output,
    config: params.config,
    configDir: params.configDir,
    name: params.name,
    originalPath: cleanDir,
    remoteHost: params.remoteSsh ?? null,
    compression: 'gzip',
    rf: params.rf ?? 2,
    chunkSize: params.chunkSize,
    manifestOut: undefined, // Write only after tar/ssh exits 0.
  });

  const [manifest, exitResult] = await Promise.all([manifestPromise, exitPromise, transfer]).finally(() => {
    output.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill();
  });
  if (exitResult.code !== 0) {
    throw new Error(
      `Streaming archive failed (exit=${exitResult.code}, signal=${exitResult.signal}): ${stderrBuf.trim()}`,
    );
  }

  if (params.manifestOut) {
    const outPath = path.resolve(expandHome(params.manifestOut));
    await fsp.mkdir(path.dirname(outPath), { recursive: true });
    await fsp.writeFile(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  }

  return manifest;
}

export async function getFromFleet(params: {
  manifestOrRootCid: string;
  outPath?: string;
  verifyOnly?: boolean;
  config: FleetConfig;
  configDir: string;
}): Promise<{
  ok: true;
  rootCid: string;
  totalBytes: number;
  archiveSha256: string;
  chunkCount: number;
  sourcesUsed: string[];
  outPath: string | null;
}> {
  let rootCid = params.manifestOrRootCid.trim();
  let preferredNodeIds: string[] = [];
  let expectedSha256: string | null = null;

  const maybePath = path.resolve(expandHome(rootCid));
  if (fs.existsSync(maybePath) && fs.statSync(maybePath).isFile()) {
    const parsed = JSON.parse(await fsp.readFile(maybePath, 'utf8')) as Partial<YataverseFleetManifest>;
    if (!parsed.rootCid) throw new Error(`Manifest file ${maybePath} is missing rootCid`);
    rootCid = parsed.rootCid;
    if (Array.isArray(parsed.nodeIds)) preferredNodeIds = parsed.nodeIds;
    if (typeof parsed.archiveSha256 === 'string') expectedSha256 = parsed.archiveSha256;
  }

  if (!parseCid(rootCid)) {
    throw new Error(`Invalid rootCid or missing manifest file: ${params.manifestOrRootCid}`);
  }

  // Order candidate nodes: preferred replicas first, then all other enabled nodes for automatic failover.
  const enabledNodes = params.config.nodes.filter((n) => n.enabled);
  const preferredSet = new Set(preferredNodeIds);
  const orderedNodes = [
    ...enabledNodes.filter((n) => preferredSet.has(n.id)),
    ...enabledNodes.filter((n) => !preferredSet.has(n.id)),
  ];

  const { bytes: rootBytes, nodeId: rootSource } = await getBlockWithFailover({
    nodes: orderedNodes,
    config: params.config,
    configDir: params.configDir,
    cid: rootCid,
  });
  const manifest = decodeArchiveManifestBlock(rootBytes);
  if (expectedSha256 && manifest.archiveSha256 !== expectedSha256) {
    throw new Error(
      `Root manifest block archiveSha256 (${manifest.archiveSha256}) disagrees with manifest file (${expectedSha256})`,
    );
  }

  const sourcesUsed = new Set<string>([rootSource]);
  const sha = crypto.createHash('sha256');
  let totalBytes = 0;

  let resolvedOut: string | null = null;
  let tmpOut: string | null = null;
  let fd: fsp.FileHandle | null = null;

  try {
    if (!params.verifyOnly) {
      if (!params.outPath) throw new Error('Output path (-o) is required unless --verify-only is set');
      resolvedOut = path.resolve(expandHome(params.outPath));
      await fsp.mkdir(path.dirname(resolvedOut), { recursive: true });
      tmpOut = `${resolvedOut}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
      fd = await fsp.open(tmpOut, 'w');
    }

    for (const chunk of manifest.chunks) {
      const { bytes, nodeId } = await getBlockWithFailover({
        nodes: orderedNodes,
        config: params.config,
        configDir: params.configDir,
        cid: chunk.cid,
      });
      if (bytes.length !== chunk.size) {
        throw new Error(`Chunk ${chunk.cid} size mismatch: expected ${chunk.size}, got ${bytes.length}`);
      }
      sourcesUsed.add(nodeId);
      sha.update(bytes);
      totalBytes += bytes.length;
      if (fd) {
        await fd.write(bytes);
      }
    }

    const actualSha = sha.digest('hex');
    if (actualSha !== manifest.archiveSha256) {
      throw new Error(
        `Archive SHA-256 mismatch: expected ${manifest.archiveSha256}, got ${actualSha}`,
      );
    }
    if (totalBytes !== manifest.totalBytes) {
      throw new Error(
        `Archive byte count mismatch: expected ${manifest.totalBytes}, got ${totalBytes}`,
      );
    }

    if (fd) {
      await fd.close();
      fd = null;
      await fsp.rename(tmpOut!, resolvedOut!);
      tmpOut = null;
    }

    return {
      ok: true,
      rootCid,
      totalBytes,
      archiveSha256: actualSha,
      chunkCount: manifest.chunks.length,
      sourcesUsed: [...sourcesUsed],
      outPath: resolvedOut,
    };
  } catch (err) {
    if (fd) await fd.close().catch(() => {});
    if (tmpOut) await fsp.unlink(tmpOut).catch(() => {});
    throw err;
  }
}

export async function verifyManifestAcrossFleet(params: {
  manifestPath: string;
  rf?: number;
  deep?: boolean;
  config: FleetConfig;
  configDir: string;
}): Promise<{
  ok: boolean;
  rfRequired: number;
  deep: boolean;
  rootCid: string;
  totalBlocksChecked: number;
  minReplicaCount: number;
  underReplicated: Array<{ cid: string; replicas: string[] }>;
  corrupted: Array<{ cid: string; nodeId: string; error: string }>;
  onlineNodes: string[];
}> {
  const rfRequired = params.rf ?? 2;
  const deep = Boolean(params.deep);
  const resolved = path.resolve(expandHome(params.manifestPath));
  const manifest = JSON.parse(await fsp.readFile(resolved, 'utf8')) as YataverseFleetManifest;
  if (!manifest.rootCid || !Array.isArray(manifest.chunkCids)) {
    throw new Error(`Invalid manifest at ${resolved}`);
  }

  const probes = await probeFleet(params.config, params.configDir);
  const liveNodes = probes.filter((p) => p.online).map((p) => p.node);
  const allCids = [manifest.rootCid, ...manifest.chunkCids];

  // Fast mode: use GET /blocks inventory across live nodes (or HEAD if small).
  const holdersByCid = new Map<string, Set<string>>();
  for (const cid of allCids) holdersByCid.set(cid, new Set());
  const corrupted: Array<{ cid: string; nodeId: string; error: string }> = [];

  if (!deep) {
    await Promise.all(
      liveNodes.map(async (node) => {
        const token = resolveNodeToken(params.config, node, params.configDir);
        const blocks = await listAllBlocksOnNode({ node, token });
        const present = new Set(blocks.map((b) => b.cid));
        for (const cid of allCids) {
          if (present.has(cid)) holdersByCid.get(cid)!.add(node.id);
        }
      }),
    );
  } else {
    for (const node of liveNodes) {
      const token = resolveNodeToken(params.config, node, params.configDir);
      for (const cid of allCids) {
        const exists = await headBlockOnNode({ node, token, cid });
        if (!exists) continue;
        try {
          await getBlockVerifiedFromNode({ node, token, cid });
          holdersByCid.get(cid)!.add(node.id);
        } catch (err) {
          corrupted.push({
            cid,
            nodeId: node.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  }

  const underReplicated: Array<{ cid: string; replicas: string[] }> = [];
  let minReplicaCount = Infinity;
  for (const cid of allCids) {
    const replicas = [...holdersByCid.get(cid)!].sort();
    if (replicas.length < minReplicaCount) minReplicaCount = replicas.length;
    if (replicas.length < rfRequired) {
      underReplicated.push({ cid, replicas });
    }
  }
  if (allCids.length === 0) minReplicaCount = 0;

  return {
    ok: underReplicated.length === 0 && corrupted.length === 0,
    rfRequired,
    deep,
    rootCid: manifest.rootCid,
    totalBlocksChecked: allCids.length,
    minReplicaCount,
    underReplicated,
    corrupted,
    onlineNodes: liveNodes.map((n) => n.id),
  };
}

export async function scrubFleet(params: {
  rf?: number;
  repair?: boolean;
  scrubTimeoutMs?: number;
  config: FleetConfig;
  configDir: string;
}): Promise<{
  ok: boolean;
  rfTarget: number;
  repair: boolean;
  scrubResults: Array<{
    nodeId: string;
    online: boolean;
    checked: number;
    okCount: number;
    corrupted: Array<{ cid: string; reason: string }>;
    error?: string;
  }>;
  totalUniqueCids: number;
  underReplicatedBefore: number;
  repaired: Array<{ cid: string; fromNode: string; toNode: string; size: number }>;
  remainingUnderReplicated: Array<{ cid: string; replicas: string[] }>;
}> {
  const rfTarget = params.rf ?? 2;
  const repair = Boolean(params.repair);
  const probes = await probeFleet(params.config, params.configDir);
  const liveProbes = probes.filter((p) => p.online);

  const scrubResults: Array<{
    nodeId: string;
    online: boolean;
    checked: number;
    okCount: number;
    corrupted: Array<{ cid: string; reason: string }>;
    error?: string;
  }> = [];

  const corruptedByNode = new Map<string, Set<string>>();

  await Promise.all(
    probes.map(async (probe) => {
      if (!probe.online) {
        scrubResults.push({
          nodeId: probe.node.id,
          online: false,
          checked: 0,
          okCount: 0,
          corrupted: [],
          error: probe.error ?? 'offline',
        });
        return;
      }
      const token = resolveNodeToken(params.config, probe.node, params.configDir);
      const res = await fetch(`${probe.baseUrl}/scrub`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(params.scrubTimeoutMs ?? 300_000),
      });
      if (!res.ok) {
        scrubResults.push({
          nodeId: probe.node.id,
          online: true,
          checked: 0,
          okCount: 0,
          corrupted: [],
          error: `HTTP ${res.status}`,
        });
        return;
      }
      const body = (await res.json()) as {
        checked: number;
        okCount: number;
        corrupted: Array<{ cid: string; reason: string }>;
      };
      corruptedByNode.set(probe.node.id, new Set(body.corrupted.map((c) => c.cid)));
      scrubResults.push({
        nodeId: probe.node.id,
        online: true,
        checked: body.checked,
        okCount: body.okCount,
        corrupted: body.corrupted,
      });
    }),
  );

  // Build healthy replica map across live nodes.
  const holders = new Map<string, Set<string>>();
  const blockSize = new Map<string, number>();
  const nodeById = new Map(liveProbes.map((p) => [p.node.id, p.node]));

  await Promise.all(
    liveProbes.map(async (probe) => {
      const token = resolveNodeToken(params.config, probe.node, params.configDir);
      const blocks = await listAllBlocksOnNode({ node: probe.node, token });
      const badSet = corruptedByNode.get(probe.node.id) ?? new Set<string>();
      for (const b of blocks) {
        if (!holders.has(b.cid)) holders.set(b.cid, new Set());
        if (!badSet.has(b.cid)) {
          holders.get(b.cid)!.add(probe.node.id);
          blockSize.set(b.cid, b.size);
        }
      }
    }),
  );

  const underReplicatedBeforeList = [...holders.entries()].filter(
    ([, set]) => set.size < rfTarget,
  );
  const repaired: Array<{ cid: string; fromNode: string; toNode: string; size: number }> = [];
  const keyCache = new NodeKeyCache();

  if (repair && underReplicatedBeforeList.length > 0) {
    // Re-probe fresh metrics before repair placements.
    const freshProbes = await probeFleet(params.config, params.configDir);
    for (const [cid, replicaSet] of underReplicatedBeforeList) {
      if (replicaSet.size === 0) continue; // Unrecoverable: no healthy copy online
      const needed = rfTarget - replicaSet.size;
      const sourceNodes = [...replicaSet].map((id) => nodeById.get(id)!).filter(Boolean);
      const { bytes, nodeId: fromNode } = await getBlockWithFailover({
        nodes: sourceNodes,
        config: params.config,
        configDir: params.configDir,
        cid,
      });
      let targets: NodeProbeResult[];
      try {
        targets = selectPlacementNodes(freshProbes, {
          rf: needed,
          neededBytes: bytes.length,
          excludeNodeIds: new Set(replicaSet),
        }).selected;
      } catch {
        continue; // Not enough eligible peers to satisfy full repair
      }
      for (const target of targets) {
        const token = resolveNodeToken(params.config, target.node, params.configDir);
        await putBlockVerifiedOnNode({
          node: target.node,
          token,
          keyCache,
          cid,
          bytes,
        });
        replicaSet.add(target.node.id);
        repaired.push({
          cid,
          fromNode,
          toNode: target.node.id,
          size: bytes.length,
        });
      }
    }
  }

  const remainingUnderReplicated = [...holders.entries()]
    .filter(([, set]) => set.size < rfTarget)
    .map(([cid, set]) => ({ cid, replicas: [...set].sort() }));

  const anyCorrupt = scrubResults.some((r) => r.corrupted.length > 0);
  return {
    ok: remainingUnderReplicated.length === 0 && !anyCorrupt,
    rfTarget,
    repair,
    scrubResults,
    totalUniqueCids: holders.size,
    underReplicatedBefore: underReplicatedBeforeList.length,
    repaired,
    remainingUnderReplicated,
  };
}

export async function rebalanceFleet(params: {
  rf?: number;
  dryRun?: boolean;
  headroomMarginGib?: number;
  config: FleetConfig;
  configDir: string;
}): Promise<{
  ok: true;
  dryRun: boolean;
  rfTarget: number;
  pressuredNodes: string[];
  moves: Array<{
    cid: string;
    fromNode: string;
    toNode: string;
    size: number;
    executed: boolean;
    deletedFromSource: boolean;
  }>;
  skipped: Array<{ cid: string; fromNode: string; reason: string }>;
}> {
  const rfTarget = params.rf ?? 2;
  const dryRun = Boolean(params.dryRun);
  const margin = params.headroomMarginGib ?? 5;

  const probes = await probeFleet(params.config, params.configDir);
  const liveProbes = probes.filter((p) => p.online && p.metrics);
  const pressured = liveProbes.filter(
    (p) => p.metrics!.diskFreeGib < p.metrics!.safetyFloorGib + margin,
  );
  const pressuredIds = new Set(pressured.map((p) => p.node.id));

  if (pressured.length === 0) {
    return {
      ok: true,
      dryRun,
      rfTarget,
      pressuredNodes: [],
      moves: [],
      skipped: [],
    };
  }

  // Build global block map across live nodes.
  const holders = new Map<string, Set<string>>();
  const blocksOnNode = new Map<string, Array<{ cid: string; size: number }>>();
  await Promise.all(
    liveProbes.map(async (probe) => {
      const token = resolveNodeToken(params.config, probe.node, params.configDir);
      const list = await listAllBlocksOnNode({ node: probe.node, token });
      blocksOnNode.set(
        probe.node.id,
        list.map((b) => ({ cid: b.cid, size: b.size })),
      );
      for (const b of list) {
        if (!holders.has(b.cid)) holders.set(b.cid, new Set());
        holders.get(b.cid)!.add(probe.node.id);
      }
    }),
  );

  const moves: Array<{
    cid: string;
    fromNode: string;
    toNode: string;
    size: number;
    executed: boolean;
    deletedFromSource: boolean;
  }> = [];
  const skipped: Array<{ cid: string; fromNode: string; reason: string }> = [];
  const keyCache = new NodeKeyCache();

  for (const sourceProbe of pressured) {
    const sourceNode = sourceProbe.node;
    const sourceBlocks = blocksOnNode.get(sourceNode.id) ?? [];
    // Sort largest blocks first to relieve pressure quickly.
    sourceBlocks.sort((a, b) => b.size - a.size);

    for (const blk of sourceBlocks) {
      const replicaSet = holders.get(blk.cid)!;
      // Pick destination peer NOT already holding this block and NOT pressured.
      const exclude = new Set<string>([...replicaSet, ...pressuredIds]);
      let destProbe: NodeProbeResult;
      try {
        destProbe = selectPlacementNodes(liveProbes, {
          rf: 1,
          neededBytes: blk.size,
          excludeNodeIds: exclude,
          minBufferAboveFloorGib: margin,
        }).selected[0];
      } catch {
        skipped.push({
          cid: blk.cid,
          fromNode: sourceNode.id,
          reason: 'no-high-headroom-destination',
        });
        continue;
      }

      if (dryRun) {
        moves.push({
          cid: blk.cid,
          fromNode: sourceNode.id,
          toNode: destProbe.node.id,
          size: blk.size,
          executed: false,
          deletedFromSource: false,
        });
        continue;
      }

      // COPY + RECEIPT VERIFY + HEAD CHECK BEFORE DELETE so RF >= rfTarget holds at every instant.
      const sourceToken = resolveNodeToken(params.config, sourceNode, params.configDir);
      const destToken = resolveNodeToken(params.config, destProbe.node, params.configDir);
      const bytes = await getBlockVerifiedFromNode({
        node: sourceNode,
        token: sourceToken,
        cid: blk.cid,
      });
      await putBlockVerifiedOnNode({
        node: destProbe.node,
        token: destToken,
        keyCache,
        cid: blk.cid,
        bytes,
      });
      const destConfirmed = await headBlockOnNode({
        node: destProbe.node,
        token: destToken,
        cid: blk.cid,
      });
      if (!destConfirmed) {
        skipped.push({
          cid: blk.cid,
          fromNode: sourceNode.id,
          reason: 'destination-head-check-failed',
        });
        continue;
      }
      replicaSet.add(destProbe.node.id);

      // Verify RF >= rfTarget WITHOUT sourceNode before deleting from sourceNode!
      const replicasWithoutSource = [...replicaSet].filter((id) => id !== sourceNode.id);
      let deletedFromSource = false;
      if (replicasWithoutSource.length >= rfTarget) {
        deletedFromSource = await deleteBlockOnNode({
          node: sourceNode,
          token: sourceToken,
          cid: blk.cid,
        });
        if (deletedFromSource) replicaSet.delete(sourceNode.id);
      }

      moves.push({
        cid: blk.cid,
        fromNode: sourceNode.id,
        toNode: destProbe.node.id,
        size: blk.size,
        executed: true,
        deletedFromSource,
      });
    }
  }

  return {
    ok: true,
    dryRun,
    rfTarget,
    pressuredNodes: pressured.map((p) => p.node.id),
    moves,
    skipped,
  };
}
