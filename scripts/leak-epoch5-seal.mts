// Epoch5 pack seal (VKE): PVC plaintext + resumable analyses -> private snapshot-v2 pack on B2.
//
// Topology: VKE seals, B2 stores ciphertext, the Mac queries. The transport
// PRIVATE key never enters this job: inputs are PVC plaintext (hash-verified
// against the sealed-v3 manifest), analyses.json + email index from the
// resumable analysis run, and the wrapped page-key envelope opened with the
// bounded runner key. Public-key-only on VKE by design.
//
// Env:
//   LEAK_STAGING_DIR      /work
//   YATAVERSE_CONFIG_DIR  /work/config/yataverse
//   SEAL_MANIFEST_DIR     sealed-v3 (under staging; holds manifest.json)
//   EPOCH5_ANALYSES       analyses json path (default /work/processed/epoch5-analyses.json)
//   EPOCH5_EMAIL_INDEX    email index json path (default /work/processed/epoch5-email-index.json)
//   EPOCH5_PROGRESS       progress json path (default /work/processed/epoch5-progress.json)
//   SNAPSHOT_EPOCH        5
//
// Output: snapshot-v2-private-packs/<packCid> on B2 + /work/processed/epoch5-evidence.json.
// Pure builders are exported for unit tests; main() runs only as a script.
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { streamTarGzMembers } from '../src/leak-resume.mts';
import type { MurakumoAnalysis } from '../src/leak-pipeline.mts';
import { sealPrivateSnapshotV2 } from '../src/snapshot-v2/private-pages.mts';
import { CidLink, ExactF64, encodeRawBlock, encodeUtf8 } from '../src/snapshot-v2/codec.mts';
import type { EntityRecord, EdgeRecord } from '../src/snapshot-v2/layouts.mts';
import { unwrapSnapshotKeyWithRunner, type WrappedSnapshotKey } from '../src/snapshot-keys.mts';
import { signV4, regionFromEndpoint, sha256Hex } from '../src/sigv4.mts';
import { loadB2GatewayOpts, type TorrentManifestValue } from '../src/torrent-peer-sync.mts';

export interface Epoch5Coverage {
  readonly archivesTotal: number;
  readonly archivesComplete: number;
  readonly membersTotal: number | null;
  readonly membersDone: number;
  readonly membersFailed: number;
  readonly bytesAnalyzed: number;
  readonly bytesTotal: number;
  readonly analyses: number;
}

/** Dedupe analyses by member path + prompt hash (epoch4 carried ~9.7x dupes). */
export function dedupeAnalyses(analyses: MurakumoAnalysis[]): { unique: MurakumoAnalysis[]; duplicates: number } {
  const seen = new Set<string>();
  const unique: MurakumoAnalysis[] = [];
  for (const a of analyses) {
    const key = `${a.path}|${a.promptSha256}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(a);
  }
  return { unique, duplicates: analyses.length - unique.length };
}

export function analysisToEntity(
  a: MurakumoAnalysis,
  sourceCid: CidLink,
  eid: bigint,
): EntityRecord {
  const actorPart = a.actorHints.slice(0, 3).join(',');
  const domainPart = a.domains.slice(0, 3).join(',');
  return {
    eid,
    entityClass: ':leak/MurakumoAnalysis',
    name: (a.path + '|' + a.kind + '|' + a.severity + '|' + actorPart + '|' + domainPart).slice(0, 512),
    domain: 'leak',
    relPath: 'leak/analysis/' + a.path.slice(0, 460),
    byteSize: BigInt(a.summary.length),
    lineCount: BigInt(a.actorHints.length * 100 + a.domains.length),
    symbolCount: a.hasEmails ? 1n : 0n,
    exportCount: a.hasPasswords ? 1n : 0n,
    commentRatio: ExactF64.fromNumber(0),
    isPureForm: false,
    hasExports: false,
    sourceCid,
    txEpoch: 5n,
    entityKey: a.kind,
    externalId: a.promptSha256,
  };
}

export interface EmailHitLocator {
  readonly emailHash16: string;
  readonly hitCount: number;
  readonly memberPaths: string[];
  readonly archiveIds: string[];
}

export function emailHitToEntity(h: EmailHitLocator, sourceCid: CidLink, eid: bigint): EntityRecord {
  return {
    eid,
    entityClass: ':leak/EmailHit',
    name: (h.emailHash16 + '|' + (h.memberPaths[0] ?? '')).slice(0, 512),
    domain: 'leak',
    relPath: ('leak/email-hit/' + h.emailHash16).slice(0, 480),
    byteSize: BigInt(h.hitCount),
    lineCount: BigInt(h.memberPaths.length),
    symbolCount: 0n,
    exportCount: 0n,
    commentRatio: ExactF64.fromNumber(0),
    isPureForm: false,
    hasExports: false,
    sourceCid,
    txEpoch: 5n,
    entityKey: 'email-hit',
    externalId: h.emailHash16,
  };
}

function loadRunnerPrivateKey(root: string): Uint8Array {
  const fromEnv = process.env.SNAPSHOT_RUNNER_PRIVATE_HEX;
  if (fromEnv && /^[0-9a-f]{64}$/i.test(fromEnv.trim())) return new Uint8Array(Buffer.from(fromEnv.trim(), 'hex'));
  const file = path.join(root, 'config', 'yataverse', 'snapshot-runner-private.hex');
  const hex = fs.readFileSync(file, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('runner-key-malformed');
  return new Uint8Array(Buffer.from(hex, 'hex'));
}

function loadWrappedKeyEnvelope(root: string): WrappedSnapshotKey {
  if (process.env.SNAPSHOT_WRAPPED_PAGE_KEY_JSON) return JSON.parse(process.env.SNAPSHOT_WRAPPED_PAGE_KEY_JSON) as WrappedSnapshotKey;
  return JSON.parse(fs.readFileSync(path.join(root, 'wrapped-page-key.json'), 'utf8')) as WrappedSnapshotKey;
}

async function hashFile(fullPath: string): Promise<{ sha256: string; bytes: number }> {
  const { createReadStream } = await import('node:fs');
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  for await (const part of createReadStream(fullPath, { highWaterMark: 4 * 1024 * 1024 })) {
    const buf = part as Buffer;
    hash.update(buf);
    bytes += buf.length;
  }
  return { sha256: hash.digest('hex'), bytes };
}

export async function putPackObject(packCid: string, bytes: Uint8Array): Promise<void> {
  const opts = loadB2GatewayOpts();
  const endpoint = opts.endpoint ?? 'https://s3.us-west-004.backblazeb2.com';
  const region = opts.region ?? regionFromEndpoint(endpoint) ?? undefined;
  if (!opts.keyId || !opts.secret || !region) throw new Error('b2-credentials-incomplete');
  const base = endpoint.endsWith('/') ? endpoint.slice(0, -1) : endpoint;
  const url = `${base}/${opts.bucket ?? 'yataverse-blocks'}/${opts.prefix ?? 'ipld/'}snapshot-v2-private-packs/${packCid}`;
  const digestHex = sha256Hex(bytes);
  const putHeaders = signV4({ method: 'PUT', url, headers: { 'content-type': 'application/vnd.ipld.car' }, payloadHash: digestHex, keyId: opts.keyId, secret: opts.secret, region });
  const put = await fetch(url, { method: 'PUT', headers: putHeaders, body: bytes, signal: AbortSignal.timeout(300_000), redirect: 'manual' });
  if (!put.ok) throw new Error('b2-pack-put-failed:' + put.status);
  const headHeaders = signV4({ method: 'HEAD', url, headers: {}, payloadHash: sha256Hex(new Uint8Array(0)), keyId: opts.keyId, secret: opts.secret, region });
  const head = await fetch(url, { method: 'HEAD', headers: headHeaders, signal: AbortSignal.timeout(60_000), redirect: 'manual' });
  if (!head.ok) throw new Error('b2-pack-head-failed:' + head.status);
  const getHeaders = signV4({ method: 'GET', url, headers: {}, payloadHash: sha256Hex(new Uint8Array(0)), keyId: opts.keyId, secret: opts.secret, region });
  const got = await fetch(url, { method: 'GET', headers: getHeaders, signal: AbortSignal.timeout(300_000), redirect: 'manual' });
  if (!got.ok) throw new Error('b2-pack-get-failed:' + got.status);
  const back = new Uint8Array(await got.arrayBuffer());
  if (back.length !== bytes.length || sha256Hex(back) !== digestHex) throw new Error('b2-pack-readback-mismatch');
}

/**
 * Count entries in a hash-only email-index file without decoding it as one
 * string: the epoch5 index is ~1.8GB, and `bytes.toString('utf8')` throws
 * RangeError (Invalid string length) long before JSON.parse could run.
 * Each entry carries exactly one `"emailHash16"` key, so a byte scan for
 * that needle counts entries without materializing the parsed graph.
 */
export function countEmailIndexEntries(bytes: Uint8Array): number {
  const needle = Buffer.from('"emailHash16"', 'utf8');
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let count = 0;
  let from = 0;
  for (;;) {
    const at = buf.indexOf(needle, from);
    if (at < 0) return count;
    count++;
    from = at + needle.length;
  }
}

/** Streaming variant of countEmailIndexEntries for on-disk indexes (bounded memory). */
export async function countEmailIndexEntriesInFile(filePath: string): Promise<number> {
  const needle = Buffer.from('"emailHash16"', 'utf8');
  let count = 0;
  let carry: Buffer = Buffer.alloc(0);
  const stream = fs.createReadStream(filePath, { highWaterMark: 4 * 1024 * 1024 });
  for await (const part of stream) {
    const chunk = part as Buffer;
    const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    let from = 0;
    for (;;) {
      const at = buf.indexOf(needle, from);
      if (at < 0) break;
      count++;
      from = at + needle.length;
    }
    const keep = needle.length - 1;
    carry = buf.length > keep ? Buffer.from(buf.subarray(buf.length - keep)) : Buffer.from(buf);
  }
  return count;
}

/**
 * PUT a plain JSON file to B2 with GET sha256 readback (for the hash-only
 * email index). Truly streaming: the file is hashed from disk, PUT from a
 * file stream, and the readback is hashed as it arrives, so peak memory
 * stays bounded regardless of index size (a buffered copy of the ~1.8GB
 * epoch5 index OOM-killed the seal pod against its 6Gi limit on the 4Gi
 * node).
 */
async function putJsonFileObject(key: string, filePath: string): Promise<void> {
  const opts = loadB2GatewayOpts();
  const endpoint = opts.endpoint ?? 'https://s3.us-west-004.backblazeb2.com';
  const region = opts.region ?? regionFromEndpoint(endpoint) ?? undefined;
  if (!opts.keyId || !opts.secret || !region) throw new Error('b2-credentials-incomplete');
  const base = endpoint.endsWith('/') ? endpoint.slice(0, -1) : endpoint;
  const url = `${base}/${opts.bucket ?? 'yataverse-blocks'}/${opts.prefix ?? 'ipld/'}${key}`;
  const { sha256: digestHex, bytes: byteCount } = await hashFile(filePath);
  const putHeaders = signV4({ method: 'PUT', url, headers: { 'content-type': 'application/json' }, payloadHash: digestHex, keyId: opts.keyId, secret: opts.secret, region });
  await new Promise<void>((resolve, reject) => {
    const u = new URL(url);
    const req = https.request({ hostname: u.hostname, path: u.pathname, method: 'PUT', headers: { ...putHeaders, 'content-length': String(byteCount) } }, (res) => {
      res.resume();
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) resolve();
        else reject(new Error('b2-index-put-failed:' + res.statusCode));
      });
    });
    req.setTimeout(900_000, () => req.destroy(new Error('b2-index-put-timeout')));
    req.on('error', reject);
    fs.createReadStream(filePath, { highWaterMark: 4 * 1024 * 1024 }).pipe(req);
  });
  const getHeaders = signV4({ method: 'GET', url, headers: {}, payloadHash: sha256Hex(new Uint8Array(0)), keyId: opts.keyId, secret: opts.secret, region });
  const got = await fetch(url, { method: 'GET', headers: getHeaders, signal: AbortSignal.timeout(600_000), redirect: 'manual' });
  if (!got.ok) throw new Error('b2-index-get-failed:' + got.status);
  // Stream the readback through the hash: the index can exceed 1.8GB, and
  // buffering a second full copy beside the PUT body risks OOM on the
  // 4GiB seal node.
  if (!got.body) throw new Error('b2-index-get-empty-body');
  const hash = crypto.createHash('sha256');
  let backBytes = 0;
  const reader = got.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) { hash.update(value); backBytes += value.length; }
  }
  if (backBytes !== byteCount || hash.digest('hex') !== digestHex) throw new Error('b2-index-readback-mismatch');
}

async function main(): Promise<void> {
  const ROOT = process.env.LEAK_STAGING_DIR ?? '/work';
  const OUT = path.join(ROOT, 'processed');
  fs.mkdirSync(OUT, { recursive: true, mode: 0o700 });
  const manifestDir = path.join(ROOT, process.env.SEAL_MANIFEST_DIR ?? 'sealed-v3');
  const stored = JSON.parse(fs.readFileSync(path.join(manifestDir, 'manifest.json'), 'utf8')) as { manifestCid: string; manifest: TorrentManifestValue };
  const manifest = stored.manifest;
  const pageKey = unwrapSnapshotKeyWithRunner(loadWrappedKeyEnvelope(ROOT), loadRunnerPrivateKey(ROOT));
  const schemaCid = new CidLink(encodeRawBlock(encodeUtf8('yataverse.leak-ontology/v1')).cid, ':cid/ontology');
  const sourceCid = new CidLink(encodeRawBlock(encodeUtf8(manifest.infoHash)).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  let eid = 1n;
  let membersTotal = 0;
  for (const file of manifest.files) {
    const pvcPath = path.join(ROOT, file.path);
    const hashed = await hashFile(pvcPath);
    if (hashed.sha256 !== file.plainSha256 || hashed.bytes !== file.length) {
      throw new Error('pvc-plain-mismatch:' + file.path);
    }
    // Header-only member count: skip materializing member bytes.
    const inv = await streamTarGzMembers(pvcPath, { isDone: () => true, onMember: () => {} });
    membersTotal += inv.membersSeen;
    entities.push({
      eid, entityClass: ':leak/ArchiveInventory', name: file.path.slice(0, 512), domain: 'leak',
      relPath: 'leak/' + file.path.slice(0, 480), byteSize: BigInt(file.length), lineCount: BigInt(inv.membersSeen),
      symbolCount: 0n, exportCount: 0n, commentRatio: ExactF64.fromNumber(0), isPureForm: false, hasExports: false,
      sourceCid, txEpoch: 5n,
    });
    edges.push({ srcEid: 1n, relKind: ':leak/from-torrent', dstEid: eid });
    eid++;
    console.log('sealed-file-inventory', file.path, 'members', inv.membersSeen);
  }
  const analysesRaw = JSON.parse(fs.readFileSync(process.env.EPOCH5_ANALYSES ?? path.join(OUT, 'epoch5-analyses.json'), 'utf8')) as MurakumoAnalysis[];
  const { unique, duplicates } = dedupeAnalyses(analysesRaw);
  for (const a of unique) {
    entities.push(analysisToEntity(a, sourceCid, eid));
    edges.push({ srcEid: 1n, relKind: ':leak/analyzed-by-murakumo', dstEid: eid });
    eid++;
  }
  const sealed = await sealPrivateSnapshotV2({
    keyBytes32: pageKey,
    snapshotEpoch: BigInt(process.env.SNAPSHOT_EPOCH ?? '5'),
    oacSchemaCid: schemaCid,
    entities,
    edges,
  });
  const packCid = sealed.manifestCid;
  await putPackObject(packCid, sealed.carv2.archiveBytes);
  // EmailHit entities are deliberately NOT sealed here: watchlist probing
  // stays on the owner Mac (privacy by design). Instead the hash-only email
  // index (hashes + locators, no raw addresses) is published under the pack
  // CID so the Mac can probe it locally with scripts/leak-email-lookup.mts.
  let emailIndexEntries: number | null = null;
  let emailIndexKey: string | null = null;
  const emailIndexPath = process.env.EPOCH5_EMAIL_INDEX ?? path.join(OUT, 'epoch5-email-index.json');
  if (!fs.existsSync(emailIndexPath)) {
    console.log('epoch5-no-email-index-file');
  } else {
    try {
      emailIndexEntries = await countEmailIndexEntriesInFile(emailIndexPath);
      emailIndexKey = `epoch5-email-index/${packCid}.json`;
      await putJsonFileObject(emailIndexKey, emailIndexPath);
    } catch (e) {
      console.log('epoch5-email-index-publish-failed:' + (e instanceof Error ? e.message : 'unknown'));
      emailIndexEntries = null;
      emailIndexKey = null;
    }
  }
  let coverage: Epoch5Coverage | null = null;
  try {
    const progress = JSON.parse(fs.readFileSync(process.env.EPOCH5_PROGRESS ?? path.join(OUT, 'epoch5-progress.json'), 'utf8')) as {
      archives: Array<{ status: string; membersTotal: number | null; membersDone: number; membersFailed: number; bytesAnalyzed: number; bytesTotal: number }>;
    };
    coverage = {
      archivesTotal: progress.archives.length,
      archivesComplete: progress.archives.filter((a) => a.status === 'complete').length,
      membersTotal,
      membersDone: progress.archives.reduce((n, a) => n + a.membersDone, 0),
      membersFailed: progress.archives.reduce((n, a) => n + a.membersFailed, 0),
      bytesAnalyzed: progress.archives.reduce((n, a) => n + a.bytesAnalyzed, 0),
      bytesTotal: progress.archives.reduce((n, a) => n + a.bytesTotal, 0),
      analyses: unique.length,
    };
  } catch { console.log('epoch5-no-progress-file'); }
  const evidence = {
    transport: 'sealed-v3',
    manifestCid: stored.manifestCid,
    torrentFiles: manifest.files.length,
    membersTotal,
    analysesRaw: analysesRaw.length,
    analysesUnique: unique.length,
    duplicates,
    emailIndexEntries,
    emailIndexKey,
    archiveInventory: manifest.files.length,
    snapshotPackCid: packCid,
    snapshotEpoch: String(process.env.SNAPSHOT_EPOCH ?? '5'),
    packBytes: sealed.carv2.archiveBytes.length,
    packSha256: sha256Hex(sealed.carv2.archiveBytes),
    encryptedPages: String(sealed.manifest.privateDirectory.encryptedPageCount),
    coverage,
  };
  fs.writeFileSync(path.join(OUT, 'epoch5-evidence.json'), JSON.stringify(evidence, null, 2), { mode: 0o600 });
  console.log('VKE-EPOCH5-SEAL-OK', JSON.stringify(evidence));
}

const invokedAsScript = (process.argv[1] ?? '').endsWith('leak-epoch5-seal.mts');
if (invokedAsScript) await main();
