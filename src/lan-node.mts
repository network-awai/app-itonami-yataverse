// Yataverse LAN Bytes-Plane Storage Node (zero external npm dependencies).
// Runs natively on Node 22.18+/24+ via strip-types with only Node built-ins and
// local zero-dep Yataverse primitives (CIDv1, canonical DAG-CBOR, CARv1/v2,
// Ed25519 EIP-712 storage receipts, and fail-closed volume placement checks).
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  CODEC_DAG_CBOR,
  cidFromBytes,
  cidToBytes,
  parseCid,
  verifyBlock,
} from './cid.mts';
import { verifyWritableBlock } from './block.mts';
import { CAR_CONTENT_TYPE, CarError, encodeCarV1, parseCar } from './car.mts';
import { decodeDagCborWithLinks } from './dag-cbor.mts';
import {
  KIND,
  KEY_USE,
  STATE,
  STORE_CLASS,
  ZERO32,
  blockSetDigest,
  envelopeToJson,
  importSigningKey,
  requesterFor,
  rootsCommitment,
  signReceipt,
} from './receipt.mts';
import { checkDataDir, type VolumeInfo } from './osdk/placement.mts';

export type NodeRole = 'tier1-vault' | 'tier2-replica';

export interface StatFsSnapshot {
  bsize: number;
  blocks: number;
  bavail: number;
}

export interface HostSystemMetrics {
  ramTotalGb: number;
  ramWiredGb: number;
  ramSwapUsedMb: number;
  cpuCores: number;
  load1m: number;
}

export interface LanNodeOptions {
  nodeId?: string;
  role?: NodeRole;
  bind?: string;
  allowWildcard?: boolean;
  port?: number;
  dataDir: string;
  allowInternalDisk?: boolean;
  token?: string;
  tokenFile?: string;
  keyFile?: string;
  quotaGib: number;
  safetyFloorGib?: number;
  maxBlockBytes?: number;
  maxCarBytes?: number;
  retentionMs?: number;
  statfsOverride?: (dir: string) => StatFsSnapshot;
  systemMetricsOverride?: () => HostSystemMetrics;
}

export interface LanNodeMetrics {
  ok: true;
  nodeId: string;
  role: NodeRole;
  mountPoint: string;
  fsType: string;
  diskTotalBytes: number;
  diskFreeBytes: number;
  diskFreeGib: number;
  safetyFloorGib: number;
  quotaBytes: number;
  quotaGib: number;
  usedBytes: number;
  availableQuotaBytes: number;
  blockCount: number;
  pinnedCount: number;
  ramRssMb: number;
  ramTotalGb: number;
  ramWiredGb: number;
  ramSwapUsedMb: number;
  cpuCores: number;
  load1m: number;
  lastScrubAt: string | null;
  lastScrubErrors: number;
  acceptingWrites: boolean;
}

export interface PublishedNodeKeySet {
  v: 1;
  keys: Array<{
    kty: 'OKP';
    crv: 'Ed25519';
    x: string;
    alg: 'Ed25519';
    publicKeyJwk: { kty: 'OKP'; crv: 'Ed25519'; x: string };
    keyId: string;
    keyEpoch: number;
    notBefore: number;
    notAfter: null;
    revokedAt: null;
    use: string[];
    nodeId: string;
  }>;
}

interface BlockEntry {
  size: number;
  pinned: boolean;
}

interface PinsFile {
  version: 1;
  pinnedCids: string[];
  lastScrubAt: string | null;
  lastScrubErrors: number;
}

interface Ed25519PrivateJwk {
  kty: 'OKP';
  crv: 'Ed25519';
  d: string;
  x: string;
}

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const DEFAULT_MAX_BLOCK_BYTES = 64 * MIB;
const DEFAULT_MAX_CAR_BYTES = 128 * MIB;
const DEFAULT_RETENTION_MS = 365 * 24 * 60 * 60 * 1000;
const WILDCARD_HOSTS = new Set(['0.0.0.0', '::', '[::]', '::0', '']);

const sha256 = (bytes: Uint8Array | string): Uint8Array =>
  new Uint8Array(crypto.createHash('sha256').update(bytes).digest());

const toHex = (bytes: Uint8Array): string => '0x' + Buffer.from(bytes).toString('hex');

const round = (n: number, digits = 3): number => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

export function validateBindAddress(bind: string, allowWildcard = false): string {
  const trimmed = bind.trim();
  if (!trimmed) throw new Error('bind address must not be empty');
  if (WILDCARD_HOSTS.has(trimmed) && !allowWildcard) {
    throw new Error(
      `refusing to bind to wildcard address "${trimmed}" without explicit --allow-wildcard`,
    );
  }
  return trimmed;
}

function matchNonDarwinVolumeMount(
  resolved: string,
  mountsText: string,
): { device: string; mountPoint: string; fsType: string } | null {
  let best: { device: string; mountPoint: string; fsType: string } | null = null;
  for (const rawLine of mountsText.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const cols = line.split(/\s+/);
    if (cols.length < 3) continue;
    const device = cols[0];
    const mountPoint = cols[1].replace(/\\040/g, ' ');
    const fsType = cols[2];
    if (!mountPoint.startsWith('/Volumes/')) continue;
    if (resolved === mountPoint || (resolved + '/').startsWith(mountPoint + '/')) {
      if (!best || mountPoint.length > best.mountPoint.length) {
        best = { device, mountPoint, fsType };
      }
    }
  }
  return best;
}

export function validateNodeDataDir(
  dataDir: string,
  allowInternalDisk = false,
  opts?: { platform?: NodeJS.Platform; mountsText?: string },
): VolumeInfo {
  if (!dataDir || !dataDir.trim()) throw new Error('data-dir is required');
  const resolved = path.resolve(dataDir);
  const platform = opts?.platform ?? process.platform;

  if (platform !== 'darwin') {
    if (resolved.startsWith('/Volumes/')) {
      let mountsText = opts?.mountsText;
      if (mountsText === undefined) {
        try {
          mountsText = fs.readFileSync('/proc/mounts', 'utf8');
        } catch {
          mountsText = '';
        }
      }
      const matched = matchNonDarwinVolumeMount(resolved, mountsText);
      if (!matched) {
        throw new Error(
          `${resolved}: its volume is not mounted (would land on /); mount it first`,
        );
      }
      return {
        mountPoint: matched.mountPoint,
        fsType: matched.fsType,
        device: matched.device,
        diskImage: false,
      };
    }
    return {
      mountPoint: '/',
      fsType: 'local',
      device: 'local',
      diskImage: false,
    };
  }

  const lanAppSupport = path.join(
    os.homedir(),
    'Library',
    'Application Support',
    'yataverse-lan',
  );
  const isLanAppSupport =
    resolved === lanAppSupport ||
    (resolved + path.sep).startsWith(lanAppSupport + path.sep);
  return checkDataDir(resolved, allowInternalDisk || isLanAppSupport);
}

export function loadBearerToken(opts: { token?: string; tokenFile?: string }): string {
  let raw = '';
  if (opts.tokenFile) {
    raw = fs.readFileSync(path.resolve(opts.tokenFile), 'utf8').trim();
  } else if (opts.token) {
    raw = opts.token.trim();
  } else if (process.env.YATAVERSE_LAN_TOKEN) {
    raw = process.env.YATAVERSE_LAN_TOKEN.trim();
  }
  if (!raw) {
    throw new Error(
      'bearer token is required via --token-file or YATAVERSE_LAN_TOKEN (fail-closed)',
    );
  }
  return raw;
}

export function verifyBearerHeader(
  authHeader: string | undefined,
  expectedTokenSha256: Uint8Array,
): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const candidate = authHeader.slice(7);
  if (!candidate) return false;
  const candidateDigest = sha256(candidate);
  return crypto.timingSafeEqual(candidateDigest, expectedTokenSha256);
}

async function atomicWriteFile(
  targetPath: string,
  data: Uint8Array | string,
  mode?: number,
): Promise<void> {
  const dir = path.dirname(targetPath);
  await fsp.mkdir(dir, { recursive: true });
  const rand = crypto.randomBytes(6).toString('hex');
  const tmpPath = `${targetPath}.tmp.${process.pid}.${rand}`;
  try {
    await fsp.writeFile(tmpPath, data, mode !== undefined ? { mode } : undefined);
    if (mode !== undefined) await fsp.chmod(tmpPath, mode);
    await fsp.rename(tmpPath, targetPath);
  } catch (err) {
    await fsp.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

export async function loadOrCreateNodeSigningKey(keyFile: string): Promise<{
  jwkPublic: { kty: 'OKP'; crv: 'Ed25519'; x: string };
  signer: Awaited<ReturnType<typeof importSigningKey>>;
}> {
  const resolved = path.resolve(keyFile);
  let jwk: Ed25519PrivateJwk;
  if (fs.existsSync(resolved)) {
    const raw = await fsp.readFile(resolved, 'utf8');
    jwk = JSON.parse(raw) as Ed25519PrivateJwk;
  } else {
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    const exported = privateKey.export({ format: 'jwk' }) as Record<string, unknown>;
    jwk = {
      kty: 'OKP',
      crv: 'Ed25519',
      d: String(exported.d),
      x: String(exported.x),
    };
    await atomicWriteFile(resolved, JSON.stringify(jwk, null, 2) + '\n', 0o600);
  }
  const signer = await importSigningKey(jwk);
  return {
    jwkPublic: { kty: 'OKP', crv: 'Ed25519', x: jwk.x },
    signer,
  };
}

function readStatFs(dir: string): StatFsSnapshot {
  if (typeof fs.statfsSync === 'function') {
    const st = fs.statfsSync(dir);
    return {
      bsize: Number(st.bsize),
      blocks: Number(st.blocks),
      bavail: Number(st.bavail),
    };
  }
  // Fallback to df -k if statfsSync is unavailable.
  const out = execFileSync('/bin/df', ['-k', dir], { encoding: 'utf8' });
  const cols = out.trim().split('\n').pop()!.trim().split(/\s+/);
  const totalKb = Number(cols[1]) || 0;
  const availKb = Number(cols[3]) || 0;
  return { bsize: 1024, blocks: totalKb, bavail: availKb };
}

export function parseDarwinVmStat(text: string): { pageSize: number; wiredBytes: number } {
  const pageMatch = /page size of (\d+) bytes/i.exec(text);
  const pageSize = pageMatch ? Number(pageMatch[1]) : 16384;
  const wiredMatch = /Pages wired down:\s+(\d+)\./i.exec(text);
  const wiredPages = wiredMatch ? Number(wiredMatch[1]) : 0;
  return { pageSize, wiredBytes: wiredPages * pageSize };
}

export function parseDarwinSwapUsageMb(text: string): number {
  const m = /used\s*=\s*([0-9.]+)\s*([KMGTP]?)/i.exec(text);
  if (!m) return 0;
  const val = Number(m[1]);
  const unit = (m[2] || 'M').toUpperCase();
  if (!Number.isFinite(val)) return 0;
  if (unit === 'G') return round(val * 1024, 2);
  if (unit === 'T') return round(val * 1024 * 1024, 2);
  if (unit === 'K') return round(val / 1024, 2);
  return round(val, 2);
}

let cachedSysMetrics: { at: number; value: HostSystemMetrics } | null = null;

export function sampleHostSystemMetrics(): HostSystemMetrics {
  const now = Date.now();
  if (cachedSysMetrics && now - cachedSysMetrics.at < 2000) {
    return cachedSysMetrics.value;
  }
  const ramTotalGb = round(os.totalmem() / GIB, 2);
  const cpuCores = os.cpus().length;
  const load1m = round(os.loadavg()[0] ?? 0, 2);
  let ramWiredGb = 0;
  let ramSwapUsedMb = 0;

  if (process.platform === 'darwin') {
    try {
      const vmOut = execFileSync('/usr/bin/vm_stat', [], {
        encoding: 'utf8',
        timeout: 500,
      });
      const { wiredBytes } = parseDarwinVmStat(vmOut);
      ramWiredGb = round(wiredBytes / GIB, 2);
    } catch {
      ramWiredGb = 0;
    }
    try {
      const swapOut = execFileSync('/usr/sbin/sysctl', ['-n', 'vm.swapusage'], {
        encoding: 'utf8',
        timeout: 500,
      });
      ramSwapUsedMb = parseDarwinSwapUsageMb(swapOut);
    } catch {
      ramSwapUsedMb = 0;
    }
  }

  const value: HostSystemMetrics = {
    ramTotalGb,
    ramWiredGb,
    ramSwapUsedMb,
    cpuCores,
    load1m,
  };
  cachedSysMetrics = { at: now, value };
  return value;
}

class HttpStatusError extends Error {
  status: number;
  code: string;
  extra?: Record<string, unknown>;
  constructor(status: number, code: string, extra?: Record<string, unknown>) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

async function readBodyBytes(req: http.IncomingMessage, maxBytes: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new HttpStatusError(413, 'payload-too-large', { maxBytes });
    }
    chunks.push(buf);
  }
  return new Uint8Array(Buffer.concat(chunks, total));
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function resolveRequestId(
  req: http.IncomingMessage,
  fallbackDigest: Uint8Array,
): Uint8Array {
  const raw =
    (typeof req.headers['yataverse-request-id'] === 'string'
      ? req.headers['yataverse-request-id']
      : typeof req.headers['x-request-id'] === 'string'
        ? req.headers['x-request-id']
        : '') ?? '';
  const trimmed = raw.trim();
  if (!trimmed) return fallbackDigest;
  const clean = trimmed.startsWith('0x') ? trimmed.slice(2) : trimmed;
  if (/^[0-9a-f]{64}$/i.test(clean)) {
    return new Uint8Array(Buffer.from(clean, 'hex'));
  }
  return sha256(trimmed);
}

export interface LanNodeServerHandle {
  server: http.Server;
  url: string;
  port: number;
  nodeId: string;
  role: NodeRole;
  dataDir: string;
  keySet: PublishedNodeKeySet;
  close: () => Promise<void>;
}

export async function createLanNodeServer(opts: LanNodeOptions): Promise<LanNodeServerHandle> {
  const nodeId = opts.nodeId?.trim() || os.hostname();
  const role: NodeRole = opts.role ?? 'tier2-replica';
  if (role !== 'tier1-vault' && role !== 'tier2-replica') {
    throw new Error(`invalid role: ${role}`);
  }
  const bind = validateBindAddress(opts.bind ?? '127.0.0.1', Boolean(opts.allowWildcard));
  const port = opts.port ?? 8789;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`invalid port: ${port}`);
  }
  if (!Number.isFinite(opts.quotaGib) || opts.quotaGib <= 0) {
    throw new Error(`--quota-gib must be a positive number (got ${opts.quotaGib})`);
  }
  const safetyFloorGib = opts.safetyFloorGib ?? 25;
  if (!Number.isFinite(safetyFloorGib) || safetyFloorGib < 0) {
    throw new Error(`--safety-floor-gib must be >= 0 (got ${safetyFloorGib})`);
  }

  const dataDir = path.resolve(opts.dataDir);
  const volume = validateNodeDataDir(dataDir, Boolean(opts.allowInternalDisk));
  const token = loadBearerToken({ token: opts.token, tokenFile: opts.tokenFile });
  const expectedTokenSha256 = sha256(token);

  const keyFile = opts.keyFile
    ? path.resolve(opts.keyFile)
    : path.join(path.dirname(dataDir), 'node-key.json');
  const { jwkPublic, signer } = await loadOrCreateNodeSigningKey(keyFile);

  const blocksRoot = path.join(dataDir, 'blocks');
  const pinsPath = path.join(dataDir, 'pins.json');
  const indexLogPath = path.join(dataDir, 'index.jsonl');
  await fsp.mkdir(blocksRoot, { recursive: true });

  const keyIdHex = toHex(signer.keyId);
  const keySet: PublishedNodeKeySet = {
    v: 1,
    keys: [
      {
        kty: 'OKP',
        crv: 'Ed25519',
        x: jwkPublic.x,
        alg: 'Ed25519',
        publicKeyJwk: { kty: 'OKP', crv: 'Ed25519', x: jwkPublic.x },
        keyId: keyIdHex,
        keyEpoch: 1,
        notBefore: 0,
        notAfter: null,
        revokedAt: null,
        use: [KEY_USE.providerReceipt],
        nodeId,
      },
    ],
  };

  // Load persisted pins/scrub metadata & scan on-disk blocks for ground truth.
  let pinnedSet = new Set<string>();
  let lastScrubAt: string | null = null;
  let lastScrubErrors = 0;
  if (fs.existsSync(pinsPath)) {
    try {
      const parsed = JSON.parse(await fsp.readFile(pinsPath, 'utf8')) as Partial<PinsFile>;
      if (Array.isArray(parsed.pinnedCids)) {
        for (const c of parsed.pinnedCids) if (typeof c === 'string') pinnedSet.add(c);
      }
      if (typeof parsed.lastScrubAt === 'string') lastScrubAt = parsed.lastScrubAt;
      if (typeof parsed.lastScrubErrors === 'number') lastScrubErrors = parsed.lastScrubErrors;
    } catch {
      // Rebuild from disk scan below.
    }
  }

  const index = new Map<string, BlockEntry>();
  let usedBytes = 0;

  async function scanBlocksOnDisk(): Promise<void> {
    index.clear();
    usedBytes = 0;
    const shards = await fsp.readdir(blocksRoot, { withFileTypes: true });
    for (const shard of shards) {
      if (!shard.isDirectory()) continue;
      const shardDir = path.join(blocksRoot, shard.name);
      const files = await fsp.readdir(shardDir, { withFileTypes: true });
      for (const file of files) {
        if (!file.isFile() || !file.name.endsWith('.blk')) continue;
        const cid = file.name.slice(0, -4);
        if (!parseCid(cid)) continue;
        const st = await fsp.stat(path.join(shardDir, file.name));
        index.set(cid, { size: st.size, pinned: pinnedSet.has(cid) });
        usedBytes += st.size;
      }
    }
    // Prune stale pins for blocks no longer on disk.
    for (const c of [...pinnedSet]) {
      if (!index.has(c)) pinnedSet.delete(c);
    }
  }

  await scanBlocksOnDisk();

  const quotaBytes = Math.floor(opts.quotaGib * GIB);
  const safetyFloorBytes = Math.floor(safetyFloorGib * GIB);
  const maxBlockBytes = opts.maxBlockBytes ?? DEFAULT_MAX_BLOCK_BYTES;
  const maxCarBytes = opts.maxCarBytes ?? DEFAULT_MAX_CAR_BYTES;
  const retentionMs = opts.retentionMs ?? DEFAULT_RETENTION_MS;
  const statfsFn = opts.statfsOverride ?? readStatFs;
  const sysMetricsFn = opts.systemMetricsOverride ?? sampleHostSystemMetrics;

  function blockFilePath(cid: string): string {
    return path.join(blocksRoot, cid.slice(0, 4), `${cid}.blk`);
  }

  async function persistPins(): Promise<void> {
    const payload: PinsFile = {
      version: 1,
      pinnedCids: [...pinnedSet].sort(),
      lastScrubAt,
      lastScrubErrors,
    };
    await atomicWriteFile(pinsPath, JSON.stringify(payload) + '\n');
  }

  async function appendIndexLog(entry: Record<string, unknown>): Promise<void> {
    await fsp.appendFile(indexLogPath, JSON.stringify(entry) + '\n', 'utf8');
  }

  function diskStats(): { diskTotalBytes: number; diskFreeBytes: number; diskFreeGib: number } {
    const st = statfsFn(dataDir);
    const diskTotalBytes = st.blocks * st.bsize;
    const diskFreeBytes = st.bavail * st.bsize;
    return {
      diskTotalBytes,
      diskFreeBytes,
      diskFreeGib: round(diskFreeBytes / GIB, 3),
    };
  }

  function ensureStorageHeadroom(deltaBytes: number): void {
    const { diskFreeBytes } = diskStats();
    if (diskFreeBytes - deltaBytes < safetyFloorBytes) {
      throw new HttpStatusError(507, 'safety-floor-exceeded', {
        diskFreeBytes,
        safetyFloorBytes,
        neededBytes: deltaBytes,
      });
    }
    if (usedBytes + deltaBytes > quotaBytes) {
      throw new HttpStatusError(507, 'quota-exceeded', {
        usedBytes,
        quotaBytes,
        neededBytes: deltaBytes,
      });
    }
  }

  async function writeBlockWithReadback(cid: string, bytes: Uint8Array): Promise<void> {
    const target = blockFilePath(cid);
    await atomicWriteFile(target, bytes);
    const readback = await fsp.readFile(target);
    if (!verifyBlock(cid, readback)) {
      await fsp.unlink(target).catch(() => {});
      throw new HttpStatusError(500, 'readback-verification-failed', { cid });
    }
    const existing = index.get(cid);
    if (existing) {
      usedBytes = usedBytes - existing.size + readback.length;
    } else {
      usedBytes += readback.length;
    }
    index.set(cid, { size: readback.length, pinned: true });
    pinnedSet.add(cid);
    await appendIndexLog({
      op: 'put',
      cid,
      size: readback.length,
      pinned: true,
      ts: new Date().toISOString(),
    });
  }

  async function buildProviderReceipt(params: {
    kind: number;
    subject: Uint8Array;
    size: number;
    contentDigest: Uint8Array;
    req: http.IncomingMessage;
  }) {
    const acceptedAt = Date.now();
    const retentionUntil = acceptedAt + retentionMs;
    const requestId = resolveRequestId(params.req, params.contentDigest);
    const requester = requesterFor(
      typeof params.req.headers.authorization === 'string'
        ? params.req.headers.authorization
        : '',
    );
    const digestHex = Buffer.from(params.contentDigest).toString('hex');
    const leaseId = sha256(`yataverse-lan-lease:v1:${nodeId}:${digestHex}`);
    const pieceCommitment = sha256(`yataverse-lan-piece:v1:${digestHex}`);
    const env = await signReceipt(
      {
        kind: params.kind,
        subject: params.subject,
        size: params.size,
        contentDigest: params.contentDigest,
        requestId,
        requester,
        reservationId: ZERO32,
        leaseId,
        pieceCommitment,
        policyRevision: ZERO32,
        state: STATE.localDurableReadback,
        storeClass: STORE_CLASS.providerNode,
        acceptedAt,
        retentionUntil,
        keyId: signer.keyId,
        keyEpoch: 1,
      },
      signer,
    );
    return envelopeToJson(env);
  }

  function buildMetrics(): LanNodeMetrics {
    const { diskTotalBytes, diskFreeBytes, diskFreeGib } = diskStats();
    const sys = sysMetricsFn();
    const ramRssMb = round(process.memoryUsage().rss / MIB, 2);
    const acceptingWrites = diskFreeGib > safetyFloorGib && usedBytes < quotaBytes;
    return {
      ok: true,
      nodeId,
      role,
      mountPoint: volume.mountPoint,
      fsType: volume.fsType,
      diskTotalBytes,
      diskFreeBytes,
      diskFreeGib,
      safetyFloorGib,
      quotaBytes,
      quotaGib: opts.quotaGib,
      usedBytes,
      availableQuotaBytes: Math.max(0, quotaBytes - usedBytes),
      blockCount: index.size,
      pinnedCount: pinnedSet.size,
      ramRssMb,
      ramTotalGb: sys.ramTotalGb,
      ramWiredGb: sys.ramWiredGb,
      ramSwapUsedMb: sys.ramSwapUsedMb,
      cpuCores: sys.cpuCores,
      load1m: sys.load1m,
      lastScrubAt,
      lastScrubErrors,
      acceptingWrites,
    };
  }

  async function handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    const pathname = url.pathname;

    // 1. Unauthenticated liveness
    if (method === 'GET' && pathname === '/healthz') {
      sendJson(res, 200, { ok: true, nodeId, role, ready: true, version: 1 });
      return;
    }

    // 2. Unauthenticated public key discovery
    if (method === 'GET' && pathname === '/.well-known/yataverse-node-key.json') {
      sendJson(res, 200, keySet);
      return;
    }

    // All remaining endpoints require Bearer auth
    const authHeader =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
    if (!verifyBearerHeader(authHeader, expectedTokenSha256)) {
      sendJson(res, 401, { ok: false, error: 'unauthorized' });
      return;
    }

    // 3. GET /metrics
    if (method === 'GET' && pathname === '/metrics') {
      sendJson(res, 200, buildMetrics());
      return;
    }

    // 4 & 5 & 10. /ipfs/<cid>
    if (pathname.startsWith('/ipfs/')) {
      const cid = decodeURIComponent(pathname.slice('/ipfs/'.length));
      if (!cid || cid.includes('/')) {
        sendJson(res, 400, { ok: false, error: 'invalid-cid' });
        return;
      }

      if (method === 'PUT') {
        const bytes = await readBodyBytes(req, maxBlockBytes);
        const check = verifyWritableBlock(cid, bytes);
        if (check.error) {
          sendJson(res, 400, { ok: false, error: check.error });
          return;
        }
        const parsed = parseCid(cid)!;
        const deltaBytes = index.has(cid) ? 0 : bytes.length;
        ensureStorageHeadroom(deltaBytes);
        await writeBlockWithReadback(cid, bytes);
        await persistPins();
        const receipt = await buildProviderReceipt({
          kind: KIND.block,
          subject: cidToBytes(cid)!,
          size: bytes.length,
          contentDigest: parsed.digest,
          req,
        });
        sendJson(res, 200, {
          ok: true,
          cid,
          size: bytes.length,
          nodeId,
          role,
          receipt,
        });
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        if (!parseCid(cid)) {
          sendJson(res, 400, { ok: false, error: 'invalid-cid' });
          return;
        }
        const filePath = blockFilePath(cid);
        let st: fs.Stats;
        try {
          st = await fsp.stat(filePath);
        } catch {
          sendJson(res, 404, { ok: false, error: 'not-found', cid });
          return;
        }
        if (method === 'HEAD') {
          res.writeHead(200, {
            'content-type': 'application/vnd.ipld.raw',
            'content-length': st.size,
            'cache-control': 'public, max-age=31536000, immutable',
          });
          res.end();
          return;
        }
        const bytes = await fsp.readFile(filePath);
        if (!verifyBlock(cid, bytes)) {
          sendJson(res, 500, { ok: false, error: 'bitrot-detected', cid });
          return;
        }
        res.writeHead(200, {
          'content-type': 'application/vnd.ipld.raw',
          'content-length': bytes.length,
          'cache-control': 'public, max-age=31536000, immutable',
        });
        res.end(bytes);
        return;
      }

      if (method === 'DELETE') {
        if (!parseCid(cid)) {
          sendJson(res, 400, { ok: false, error: 'invalid-cid' });
          return;
        }
        const filePath = blockFilePath(cid);
        let deleted = false;
        try {
          await fsp.unlink(filePath);
          deleted = true;
        } catch (err: unknown) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
        }
        const existing = index.get(cid);
        if (existing) {
          usedBytes = Math.max(0, usedBytes - existing.size);
          index.delete(cid);
          deleted = true;
        }
        pinnedSet.delete(cid);
        if (deleted) {
          await appendIndexLog({ op: 'del', cid, ts: new Date().toISOString() });
          await persistPins();
        }
        sendJson(res, 200, { ok: true, deleted, cid });
        return;
      }
    }

    // 6. POST /car
    if (method === 'POST' && pathname === '/car') {
      const body = await readBodyBytes(req, maxCarBytes);
      let parsedCar: ReturnType<typeof parseCar>;
      try {
        parsedCar = parseCar(body);
      } catch (err) {
        if (err instanceof CarError) {
          sendJson(res, 400, { ok: false, error: err.code, message: err.message });
          return;
        }
        throw err;
      }
      if (parsedCar.blocks.length === 0) {
        sendJson(res, 400, { ok: false, error: 'car-empty' });
        return;
      }
      let totalBytes = 0;
      let totalNewBytes = 0;
      for (const b of parsedCar.blocks) {
        const check = verifyWritableBlock(b.cid, b.bytes);
        if (check.error) {
          sendJson(res, 400, { ok: false, error: check.error, cid: b.cid });
          return;
        }
        totalBytes += b.bytes.length;
        if (!index.has(b.cid)) totalNewBytes += b.bytes.length;
      }
      ensureStorageHeadroom(totalNewBytes);

      for (const b of parsedCar.blocks) {
        await writeBlockWithReadback(b.cid, b.bytes);
      }
      await persistPins();

      const cids = parsedCar.blocks.map((b) => b.cid);
      const receipt = await buildProviderReceipt({
        kind: KIND.car,
        subject: rootsCommitment(parsedCar.roots),
        size: totalBytes,
        contentDigest: blockSetDigest(cids),
        req,
      });
      sendJson(res, 200, {
        ok: true,
        roots: parsedCar.roots,
        blockCount: parsedCar.blocks.length,
        totalBytes,
        nodeId,
        role,
        receipt,
      });
      return;
    }

    // 7. GET /car/<rootCid>
    if (method === 'GET' && pathname.startsWith('/car/')) {
      const rootCid = decodeURIComponent(pathname.slice('/car/'.length));
      if (!rootCid || rootCid.includes('/') || !parseCid(rootCid)) {
        sendJson(res, 400, { ok: false, error: 'invalid-cid' });
        return;
      }
      const visited = new Set<string>();
      const queue: string[] = [rootCid];
      const blocks: Array<{ cid: string; bytes: Uint8Array }> = [];
      const MAX_TRAVERSE_BLOCKS = 4096;

      while (queue.length > 0) {
        const current = queue.shift()!;
        if (visited.has(current)) continue;
        visited.add(current);
        if (blocks.length >= MAX_TRAVERSE_BLOCKS) {
          sendJson(res, 413, { ok: false, error: 'car-too-many-blocks' });
          return;
        }
        const filePath = blockFilePath(current);
        let bytes: Buffer;
        try {
          bytes = await fsp.readFile(filePath);
        } catch {
          sendJson(res, 404, {
            ok: false,
            error: current === rootCid ? 'not-found' : 'missing-linked-block',
            cid: current,
          });
          return;
        }
        if (!verifyBlock(current, bytes)) {
          sendJson(res, 500, { ok: false, error: 'bitrot-detected', cid: current });
          return;
        }
        blocks.push({ cid: current, bytes: new Uint8Array(bytes) });
        const parsed = parseCid(current)!;
        if (parsed.codec === CODEC_DAG_CBOR) {
          try {
            const { links } = decodeDagCborWithLinks(bytes);
            for (const linkBytes of links) {
              const childCid = cidFromBytes(linkBytes);
              if (childCid && !visited.has(childCid)) queue.push(childCid);
            }
          } catch {
            // Non-traversable dag-cbor already hash-verified above
          }
        }
      }

      const carBytes = encodeCarV1([rootCid], blocks);
      res.writeHead(200, {
        'content-type': CAR_CONTENT_TYPE,
        'content-length': carBytes.length,
        'cache-control': 'public, max-age=31536000, immutable',
      });
      res.end(carBytes);
      return;
    }

    // 8. GET /blocks
    if (method === 'GET' && pathname === '/blocks') {
      const cursorRaw = Number(url.searchParams.get('cursor') ?? '0');
      const limitRaw = Number(url.searchParams.get('limit') ?? '500');
      const cursor = Number.isInteger(cursorRaw) && cursorRaw >= 0 ? cursorRaw : 0;
      const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 5000) : 500;
      const allCids = [...index.keys()].sort();
      const total = allCids.length;
      const slice = allCids.slice(cursor, cursor + limit).map((cid) => {
        const entry = index.get(cid)!;
        return { cid, size: entry.size, pinned: entry.pinned };
      });
      const nextCursor = cursor + limit < total ? cursor + limit : null;
      sendJson(res, 200, {
        ok: true,
        nodeId,
        total,
        blocks: slice,
        nextCursor,
      });
      return;
    }

    // 9. POST /scrub
    if (method === 'POST' && pathname === '/scrub') {
      let checked = 0;
      let okCount = 0;
      const corrupted: Array<{ cid: string; reason: string }> = [];

      const shards = await fsp.readdir(blocksRoot, { withFileTypes: true });
      for (const shard of shards) {
        if (!shard.isDirectory()) continue;
        const shardDir = path.join(blocksRoot, shard.name);
        const files = await fsp.readdir(shardDir, { withFileTypes: true });
        for (const file of files) {
          if (!file.isFile() || !file.name.endsWith('.blk')) continue;
          const cid = file.name.slice(0, -4);
          checked++;
          const fullPath = path.join(shardDir, file.name);
          try {
            const bytes = await fsp.readFile(fullPath);
            if (verifyBlock(cid, bytes)) {
              okCount++;
            } else {
              corrupted.push({ cid, reason: 'digest-mismatch' });
            }
          } catch (err) {
            corrupted.push({
              cid,
              reason: err instanceof Error ? err.message : 'read-error',
            });
          }
        }
      }

      lastScrubAt = new Date().toISOString();
      lastScrubErrors = corrupted.length;
      await persistPins();
      sendJson(res, 200, {
        ok: true,
        nodeId,
        checked,
        okCount,
        corrupted,
        lastScrubAt,
      });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'not-found' });
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (err instanceof HttpStatusError) {
        sendJson(res, err.status, {
          ok: false,
          error: err.code,
          ...(err.extra ?? {}),
        });
        return;
      }
      sendJson(res, 500, {
        ok: false,
        error: 'internal-error',
        message: err instanceof Error ? err.message : String(err),
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, bind, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const actualPort = addr.port;
  const hostForUrl = bind.includes(':') ? `[${bind}]` : bind;
  const url = `http://${hostForUrl}:${actualPort}`;

  return {
    server,
    url,
    port: actualPort,
    nodeId,
    role,
    dataDir,
    keySet,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
