// VKE processing job: wrapped transport chunks on B2 -> private snapshot-v2 pack on B2.
//
// Topology: the Mac issues queries, VKE runs this job, B2 stores ciphertext.
// The job never receives the Mac recipient private key. It receives the
// torrent manifest, the wrapped snapshot page key envelope for the runner
// recipient, B2 credentials from the leak-ingest-secrets Secret, and a
// Murakumo endpoint for bounded-sample ontology analysis.
//
// Flow: fetch wrapped chunks from B2 by CID, open them with the runner
// key provisioned for the bounded job window, expand archives in memory,
// analyze bounded samples as claims, seal a private per-page AEAD
// snapshot-v2 pack, pin the CARv2 pack under
// snapshot-v2-private-packs/<packCid> on B2, and record evidence JSON.
// Plaintext exists only in job memory. Nothing plaintext reaches B2, PVC,
// or logs.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  decodeTorrentManifest,
  loadB2GatewayOpts,
  openSealedChunkWrapped,
  type TorrentManifestValue,
} from './src/torrent-peer-sync.mts';
import { expandArchiveMembers, analyzeWithMurakumo, type MurakumoChatFn, type ExpandedMember } from './src/leak-pipeline.mts';
import { sealPrivateSnapshotV2 } from './src/snapshot-v2/private-pages.mts';
import { CidLink, ExactF64, encodeRawBlock, encodeUtf8 } from './src/snapshot-v2/codec.mts';
import type { EntityRecord, EdgeRecord } from './src/snapshot-v2/layouts.mts';
import { unwrapSnapshotKeyWithRunner, type WrappedSnapshotKey } from './src/snapshot-keys.mts';
import { signV4, regionFromEndpoint, sha256Hex } from './src/sigv4.mts';

const ROOT = process.env.LEAK_STAGING_DIR ?? '/work';
const OUT = path.join(ROOT, 'processed');

function loadRunnerPrivateKey(): Uint8Array {
  const fromEnv = process.env.SNAPSHOT_RUNNER_PRIVATE_HEX;
  if (fromEnv && /^[0-9a-f]{64}$/i.test(fromEnv.trim())) {
    return new Uint8Array(Buffer.from(fromEnv.trim(), 'hex'));
  }
  const file = path.join(ROOT, 'config', 'yataverse', 'snapshot-runner-private.hex');
  if (fs.existsSync(file)) {
    const hex = fs.readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) return new Uint8Array(Buffer.from(hex, 'hex'));
  }
  throw new Error('runner-key-missing: provision the runner private key into the bounded job Secret');
}

function loadTransportPrivateKey(): Uint8Array {
  const fromEnv = process.env.COLLECTION1_RECIPIENT_PRIVATE_HEX;
  if (fromEnv && /^[0-9a-f]{64}$/i.test(fromEnv.trim())) {
    return new Uint8Array(Buffer.from(fromEnv.trim(), 'hex'));
  }
  const candidates = [
    path.join(ROOT, 'config', 'yataverse', 'collection1-recipient-private.hex'),
    path.join(ROOT, 'collection1-recipient-private.hex'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const hex = fs.readFileSync(file, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) return new Uint8Array(Buffer.from(hex, 'hex'));
    }
  }
  throw new Error('transport-key-missing: provision collection1-recipient-private.hex into the bounded job Secret');
}

function loadWrappedKeyEnvelope(): WrappedSnapshotKey {
  if (process.env.SNAPSHOT_WRAPPED_PAGE_KEY_JSON) {
    return JSON.parse(process.env.SNAPSHOT_WRAPPED_PAGE_KEY_JSON) as WrappedSnapshotKey;
  }
  const file = path.join(ROOT, 'wrapped-page-key.json');
  if (fs.existsSync(file)) {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as WrappedSnapshotKey;
  }
  throw new Error('wrapped-page-key-missing: supply SNAPSHOT_WRAPPED_PAGE_KEY_JSON or /work/wrapped-page-key.json');
}

async function fetchBlockFromB2(cid: string): Promise<Uint8Array> {
  const opts = loadB2GatewayOpts();
  const endpoint = opts.endpoint ?? 'https://s3.us-west-004.backblazeb2.com';
  const bucket = opts.bucket ?? 'yataverse-blocks';
  const prefix = opts.prefix ?? 'ipld/';
  const region = opts.region ?? regionFromEndpoint(endpoint) ?? undefined;
  if (!opts.keyId || !opts.secret || !region) throw new Error('b2-credentials-incomplete');
  const base = endpoint.endsWith('/') ? endpoint.slice(0, -1) : endpoint;
  const url = base + '/' + bucket + '/' + prefix + cid;
  const headers = signV4({
    method: 'GET', url, headers: {},
    payloadHash: sha256Hex(new Uint8Array(0)),
    keyId: opts.keyId, secret: opts.secret, region,
  }) as Record<string, string>;
  const res = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(60_000), redirect: 'manual' });
  if (!res.ok) throw new Error('b2-get-failed:' + res.status + ':' + cid);
  return new Uint8Array(await res.arrayBuffer());
}

function b2PackUrl(opts: ReturnType<typeof loadB2GatewayOpts>, packCid: string): string {
  const endpoint = opts.endpoint ?? 'https://s3.us-west-004.backblazeb2.com';
  const base = endpoint.endsWith('/') ? endpoint.slice(0, -1) : endpoint;
  const bucket = opts.bucket ?? 'yataverse-blocks';
  return base + '/' + bucket + '/' + (opts.prefix ?? 'ipld/') + 'snapshot-v2-private-packs/' + packCid;
}

async function putPackObject(packCid: string, bytes: Uint8Array): Promise<{ bytes: number; verified: true }> {
  // Pack objects live under snapshot-v2-private-packs/<packCid>. The CAR bytes
  // do not hash to the manifest CID, so putBlockToB2Direct (which verifies the
  // whole bytes against the CID) cannot be used here. Do PUT + HEAD + GET and
  // verify length and sha256 of the readback instead.
  const opts = loadB2GatewayOpts();
  const endpoint = opts.endpoint ?? 'https://s3.us-west-004.backblazeb2.com';
  const region = opts.region ?? regionFromEndpoint(endpoint) ?? undefined;
  if (!opts.keyId || !opts.secret || !region) throw new Error('b2-credentials-incomplete');
  const url = b2PackUrl(opts, packCid);
  const digestHex = sha256Hex(bytes);
  const putHeaders = signV4({ method: 'PUT', url, headers: { 'content-type': 'application/vnd.ipld.car' }, payloadHash: digestHex, keyId: opts.keyId, secret: opts.secret, region });
  const put = await fetch(url, { method: 'PUT', headers: putHeaders, body: bytes, signal: AbortSignal.timeout(120_000), redirect: 'manual' });
  if (!put.ok) throw new Error('b2-pack-put-failed:' + put.status + ':' + (await put.text().catch(() => '')).slice(0, 200));
  const headHeaders = signV4({ method: 'HEAD', url, headers: {}, payloadHash: sha256Hex(new Uint8Array(0)), keyId: opts.keyId, secret: opts.secret, region });
  const head = await fetch(url, { method: 'HEAD', headers: headHeaders, signal: AbortSignal.timeout(60_000), redirect: 'manual' });
  if (!head.ok) throw new Error('b2-pack-head-failed:' + head.status + ':' + (await head.text().catch(() => '')).slice(0, 200));
  const getHeaders = signV4({ method: 'GET', url, headers: {}, payloadHash: sha256Hex(new Uint8Array(0)), keyId: opts.keyId, secret: opts.secret, region });
  const got = await fetch(url, { method: 'GET', headers: getHeaders, signal: AbortSignal.timeout(120_000), redirect: 'manual' });
  if (!got.ok) throw new Error('b2-pack-get-failed:' + got.status);
  const back = new Uint8Array(await got.arrayBuffer());
  if (back.length !== bytes.length) throw new Error('b2-pack-readback-length-mismatch');
  if (sha256Hex(back) !== digestHex) throw new Error('b2-pack-readback-mismatch');
  return { bytes: bytes.length, verified: true };
}

async function loadManifest(): Promise<TorrentManifestValue> {
  const local = fs.existsSync(path.join(ROOT, 'sealed-v2', 'manifest.json')) ? path.join(ROOT, 'sealed-v2', 'manifest.json') : path.join(ROOT, 'sealed', 'manifest.json');
  if (fs.existsSync(local)) {
    const raw = JSON.parse(fs.readFileSync(local, 'utf8')) as { manifest?: TorrentManifestValue } & TorrentManifestValue;
    const manifest = (raw.manifest ?? raw) as TorrentManifestValue;
    if (manifest && manifest.kind === 'yataverse-torrent-peer-manifest') return manifest;
  }
  const cid = process.env.TORRENT_MANIFEST_CID;
  if (!cid) throw new Error('torrent-manifest-cid-missing');
  const bytes = await fetchBlockFromB2(cid);
  return decodeTorrentManifest(bytes);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

async function inventoryTarGzStream(joined: Uint8Array, maxBytes: number): Promise<{ members: number; expandedBytes: number; truncated: boolean }> {
  const { createGunzip } = await import('node:zlib');
  const { Readable } = await import('node:stream');
  let members = 0;
  let expandedBytes = 0;
  let truncated = false;
  const src = Readable.from([Buffer.from(joined)]);
  const gz = src.pipe(createGunzip());
  let headerBuf: Buffer = Buffer.alloc(0);
  let remaining = -1;
  const chunks: Buffer[] = [];
  for await (const part of gz) {
    chunks.push(part as Buffer);
    const buf = Buffer.concat(chunks);
    let off = 0;
    while (off + 512 <= buf.length) {
      const header = buf.subarray(off, off + 512);
      if (header.every((b) => b === 0)) { off += 512; continue; }
      const sizeText = new TextDecoder('utf-8', { fatal: false }).decode(header.subarray(124, 136)).trim();
      const size = sizeText ? parseInt(sizeText, 8) : 0;
      if (!Number.isFinite(size) || size < 0) { truncated = true; break; }
      const typeFlag = String.fromCharCode(header[156] ?? 48);
      if (typeFlag === '0' || typeFlag === '\0' || typeFlag === '7') {
        members++;
        expandedBytes += size;
        if (expandedBytes > maxBytes) truncated = true;
      }
      const advance = Math.ceil(size / 512) * 512;
      off += 512 + advance;
      if (truncated) break;
    }
    if (truncated) break;
    // keep only the tail that has not been parsed yet to bound memory
    const tail = buf.subarray(Math.max(0, buf.length - 1024 * 1024));
    chunks.length = 0;
    if (tail.length) chunks.push(Buffer.from(tail));
  }
  return { members, expandedBytes, truncated };
}

async function fspReadFile(p: string): Promise<Uint8Array> { const { readFile } = await import('node:fs/promises'); return new Uint8Array(await readFile(p)); }

function pvcFilePath(relPath: string): string {
  return path.join(ROOT, relPath);
}

async function hashPvcFile(fullPath: string): Promise<{ sha256: string; bytes: number }> {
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

async function inventoryTarGzFile(fullPath: string, maxBytes: number): Promise<{ members: number; expandedBytes: number; truncated: boolean }> {
  const { createGunzip } = await import('node:zlib');
  const { createReadStream } = await import('node:fs');
  let members = 0;
  let expandedBytes = 0;
  let truncated = false;
  const gz = createGunzip();
  const src = createReadStream(fullPath, { highWaterMark: 4 * 1024 * 1024 });
  src.pipe(gz);
  const chunks: Buffer[] = [];
  for await (const part of gz) {
    chunks.push(part as Buffer);
    const buf = Buffer.concat(chunks);
    let off = 0;
    while (off + 512 <= buf.length) {
      const header = buf.subarray(off, off + 512);
      if (header.every((b) => b === 0)) { off += 512; continue; }
      const sizeText = new TextDecoder('utf-8', { fatal: false }).decode(header.subarray(124, 136)).trim();
      const size = sizeText ? parseInt(sizeText, 8) : 0;
      if (!Number.isFinite(size) || size < 0) { truncated = true; break; }
      const typeFlag = String.fromCharCode(header[156] ?? 48);
      if (typeFlag === '0' || typeFlag === '\0' || typeFlag === '7') {
        members++;
        expandedBytes += size;
        if (expandedBytes > maxBytes) truncated = true;
      }
      off += 512 + Math.ceil(size / 512) * 512;
      if (truncated) break;
    }
    if (truncated) break;
    const tail = buf.subarray(Math.max(0, buf.length - 1024 * 1024));
    chunks.length = 0;
    if (tail.length) chunks.push(Buffer.from(tail));
  }
  return { members, expandedBytes, truncated };
}

async function sampleFirstTarMembersFromFile(
  fullPath: string,
  want: number,
  maxFileBytes: number,
): Promise<Array<{ path: string; bytes: Uint8Array }>> {
  const { createGunzip } = await import('node:zlib');
  const { createReadStream } = await import('node:fs');
  const gz = createGunzip();
  const src = createReadStream(fullPath, { highWaterMark: 4 * 1024 * 1024 });
  src.pipe(gz);
  const out: Array<{ path: string; bytes: Uint8Array }> = [];
  let buf: Buffer = Buffer.alloc(0);
  let currentName = '';
  let currentSize = -1;
  let currentSkip = 0;
  let currentParts: Buffer[] = [];
  let currentKept = 0;
  const finishMember = () => {
    if (currentName && currentKept > 0) out.push({ path: currentName, bytes: new Uint8Array(Buffer.concat(currentParts)) });
    currentName = '';
    currentSize = -1;
    currentSkip = 0;
    currentParts = [];
    currentKept = 0;
  };
  for await (const part of gz) {
    buf = Buffer.concat([buf, part as Buffer]);
    let off = 0;
    while (off < buf.length) {
      if (currentSize < 0) {
        if (buf.length - off < 512) break;
        const header = buf.subarray(off, off + 512);
        if (header.every((b) => b === 0)) { off += 512; continue; }
        const sizeText = new TextDecoder('utf-8', { fatal: false }).decode(header.subarray(124, 136)).trim();
        const size = sizeText ? parseInt(sizeText, 8) : 0;
        const typeFlag = String.fromCharCode(header[156] ?? 48);
        const name = new TextDecoder('utf-8', { fatal: false }).decode(header.subarray(0, 100)).replace(/\0.*$/s, '');
        const prefix = new TextDecoder('utf-8', { fatal: false }).decode(header.subarray(345, 500)).replace(/\0.*$/s, '');
        const fullName = prefix ? prefix + '/' + name : name;
        if ((typeFlag === '0' || typeFlag === '\0' || typeFlag === '7') && fullName && out.length < want) {
          currentName = fullName;
          currentSize = size;
        } else {
          currentName = '';
          currentSize = size;
        }
        off += 512;
        continue;
      }
      const take = Math.min(currentSize - currentSkip, buf.length - off);
      if (take <= 0) break;
      if (currentName) {
        const room = maxFileBytes - currentKept;
        if (room > 0) {
          const keep = Math.min(take, room);
          currentParts.push(Buffer.from(buf.subarray(off, off + keep)));
          currentKept += keep;
        }
      }
      currentSkip += take;
      off += take;
      if (currentSkip >= currentSize) {
        const pad = (512 - (currentSize % 512)) % 512;
        const havePad = Math.min(pad, buf.length - off);
        off += havePad;
        if (havePad < pad) { currentSkip = currentSize; break; }
        finishMember();
        if (out.length >= want) { src.destroy(); gz.destroy(); return out; }
      }
    }
    buf = buf.subarray(off);
    if (out.length >= want) break;
  }
  finishMember();
  return out;
}

function pushAnalysisEntities(
  entities: EntityRecord[],
  edges: EdgeRecord[],
  analyses: Awaited<ReturnType<typeof analyzeWithMurakumo>>,
  sourceCid: CidLink,
  allocEid: () => bigint,
): void {
  for (const a of analyses) {
    const eid = allocEid();
    const actorPart = a.actorHints.slice(0, 3).join(',');
    const domainPart = a.domains.slice(0, 3).join(',');
    entities.push({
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
      txEpoch: 1n,
      entityKey: a.kind,
      externalId: a.promptSha256,
    });
    edges.push({ srcEid: 1n, relKind: ':leak/analyzed-by-murakumo', dstEid: eid });
  }
}

async function main(): Promise<void> {
  fs.mkdirSync(OUT, { recursive: true, mode: 0o700 });
  const runnerPrivate = loadRunnerPrivateKey();
  const transportPrivate = loadTransportPrivateKey();
  const pageKey = unwrapSnapshotKeyWithRunner(loadWrappedKeyEnvelope(), runnerPrivate);
  const manifest = await loadManifest();
  // Stream each torrent file: fetch + decrypt chunks one file at a time,
  // hash incrementally, expand that single archive, sample bounded text for
  // Murakumo, then release it before the next file. Nothing holds the whole
  // 39GB corpus in memory. Murakumo is capped by LEAK_ANALYZE_MAX.
  const analyzeMax = Number(process.env.LEAK_ANALYZE_MAX ?? 24);
  const maxMembers = Number(process.env.LEAK_MAX_MEMBERS ?? 2000);
  const maxExpandedBytes = Number(process.env.LEAK_MAX_EXPANDED_BYTES ?? 256 * 1024 * 1024);
  const murakumoUrl = process.env.MURAKUMO_URL ?? 'http://murakumo:8094/v1/chat/completions';
  const chat: MurakumoChatFn = async (prompt: string, system: string) => {
    const res = await fetch(murakumoUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: process.env.MURAKUMO_MODEL ?? 'qwen4-35b-a3b',
        messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error('murakumo-http-' + res.status);
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return json.choices?.[0]?.message?.content ?? '';
  };
  const schemaCid = new CidLink(encodeRawBlock(encodeUtf8('yataverse.leak-ontology/v1')).cid, ':cid/ontology');
  const sourceCid = new CidLink(encodeRawBlock(encodeUtf8(manifest.infoHash)).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  let eid = 1n;
  let chunkCount = 0;
  let membersExpanded = 0;
  let analysesCount = 0;
  let analyzed = 0;
  for (const file of manifest.files) {
    const pvcPath = pvcFilePath(file.path);
    const usePvc = fs.existsSync(pvcPath) && fs.statSync(pvcPath).size === file.length;
    let joined: Uint8Array;
    if (usePvc) {
      const hashed = await hashPvcFile(pvcPath);
      if (hashed.sha256 !== file.plainSha256 || hashed.bytes !== file.length) throw new Error('pvc-plain-mismatch:' + file.path);
      chunkCount += file.chunks.length;
      const isTarGzPre = /\.(tar\.gz|tgz)$/i.test(file.path);
      if (isTarGzPre) {
        const inv = await inventoryTarGzFile(pvcPath, maxExpandedBytes);
        // Murakumo sampling: stream the first few members from the PVC file
        // and analyze bounded text samples. Analysis results become
        // :leak/MurakumoAnalysis entities in the same snapshot.
        if (analyzeMax > 0 && analyzed < analyzeMax) {
          const want = Math.min(analyzeMax - analyzed, 3);
          try {
            const sampled = await sampleFirstTarMembersFromFile(pvcPath, want, 1024 * 1024);
            if (sampled.length > 0) {
              const membersForAnalysis: ExpandedMember[] = sampled.map((s) => ({
                path: file.path + '::' + s.path,
                bytes: s.bytes,
                sha256: crypto.createHash('sha256').update(s.bytes).digest('hex'),
                origin: file.path,
              }));
              const analyses2 = await analyzeWithMurakumo({ members: membersForAnalysis, chat, maxMembers: membersForAnalysis.length });
              analyzed += analyses2.length;
              analysesCount += analyses2.length;
              pushAnalysisEntities(entities, edges, analyses2, sourceCid, () => eid++);
            }
          } catch (e) {
            console.log('murakumo-sample-failed', file.path, String(e).slice(0, 300));
          }
        }
        membersExpanded += inv.members;
        entities.push({
          eid,
          entityClass: ':leak/ArchiveInventory',
          name: file.path.slice(0, 512),
          domain: 'leak',
          relPath: 'leak/' + file.path.slice(0, 480),
          byteSize: BigInt(file.length),
          lineCount: BigInt(inv.members),
          symbolCount: 0n,
          exportCount: 0n,
          commentRatio: ExactF64.fromNumber(0),
          isPureForm: false,
          hasExports: false,
          sourceCid,
          txEpoch: 1n,
        });
        edges.push({ srcEid: 1n, relKind: ':leak/from-torrent', dstEid: eid });
        eid++;
        console.log('converted-file-inventory', file.path, 'members', inv.members, 'expandedBytes', inv.expandedBytes, 'truncated', inv.truncated);
        continue;
      }
      joined = new Uint8Array(await fspReadFile(pvcPath));
    } else {
      const parts: Uint8Array[] = [];
      const hash = crypto.createHash('sha256');
      let fileBytes = 0;
      for (const chunk of file.chunks) {
        const sealedBytes = await fetchBlockFromB2(chunk.cid);
        const plain = await openSealedChunkWrapped(transportPrivate, sealedBytes, chunk.cid);
        hash.update(plain);
        fileBytes += plain.length;
        parts.push(plain);
        chunkCount++;
      }
      if (hash.digest('hex') !== file.plainSha256) throw new Error('plain-sha256-mismatch:' + file.path);
      if (fileBytes !== file.length) throw new Error('plain-length-mismatch:' + file.path);
      joined = concatBytes(parts);
      parts.length = 0;
    }
    // Large archives: stream-inventory only (name count + expanded size is
    // derived from tar headers via gunzip stream). Full in-memory expansion
    // is reserved for archives whose joined size fits the budget, because
    // expandArchiveMembers gunzips whole files into RAM.
    const isTarGz = /\.(tar\.gz|tgz)$/i.test(file.path);
    let members: ReturnType<typeof expandArchiveMembers>['members'] = [];
    if (isTarGz) {
      const inv = await inventoryTarGzStream(joined, maxExpandedBytes);
      membersExpanded += inv.members;
      entities.push({
        eid,
        entityClass: ':leak/ArchiveInventory',
        name: file.path.slice(0, 512),
        domain: 'leak',
        relPath: 'leak/' + file.path.slice(0, 480),
        byteSize: BigInt(file.length),
        lineCount: BigInt(inv.members),
        symbolCount: 0n,
        exportCount: 0n,
        commentRatio: ExactF64.fromNumber(0),
        isPureForm: false,
        hasExports: false,
        sourceCid,
        txEpoch: 1n,
      });
      edges.push({ srcEid: 1n, relKind: ':leak/from-torrent', dstEid: eid });
      eid++;
      console.log('converted-file-inventory', file.path, 'members', inv.members, 'expandedBytes', inv.expandedBytes, 'truncated', inv.truncated);
      continue;
    }
    const expanded = expandArchiveMembers(new Map([[file.path, joined]]), {
      maxMembers,
      maxExpandedBytes,
      maxDepth: 3,
    });
    members = expanded.members;
    membersExpanded += members.length;
    let analyses: Awaited<ReturnType<typeof analyzeWithMurakumo>> = [];
    if (analyzed < analyzeMax) {
      const budget = Math.min(analyzeMax - analyzed, members.length);
      analyses = await analyzeWithMurakumo({ members, chat, maxMembers: budget });
      analyzed += analyses.length;
      analysesCount += analyses.length;
    }
    for (const m of members) {
      entities.push({
        eid,
        entityClass: ':leak/ExpandedMember',
        name: m.path.slice(0, 512),
        domain: 'leak',
        relPath: 'leak/' + m.path.slice(0, 480),
        byteSize: BigInt(m.bytes.length),
        lineCount: 1n,
        symbolCount: 0n,
        exportCount: 0n,
        commentRatio: ExactF64.fromNumber(0),
        isPureForm: false,
        hasExports: false,
        sourceCid,
        txEpoch: 1n,
      });
      edges.push({ srcEid: 1n, relKind: ':leak/from-torrent', dstEid: eid });
      eid++;
    }
    if (analyses.length > 0) pushAnalysisEntities(entities, edges, analyses, sourceCid, () => eid++);
    console.log('converted-file', file.path, 'members', members.length, 'totalEntities', entities.length);
  }
  const sealed = await sealPrivateSnapshotV2({
    keyBytes32: pageKey,
    snapshotEpoch: BigInt(process.env.SNAPSHOT_EPOCH ?? '1'),
    oacSchemaCid: schemaCid,
    entities,
    edges,
  });
  const packCid = sealed.manifestCid;
  await putPackObject(packCid, sealed.carv2.archiveBytes);
  const evidence = {
    torrentInfoHash: manifest.infoHash,
    torrentFiles: manifest.files.length,
    chunksOpened: chunkCount,
    membersExpanded,
    analyses: analysesCount,
    snapshotPackCid: packCid,
    snapshotEpoch: String(process.env.SNAPSHOT_EPOCH ?? '1'),
    encryptedPages: String(sealed.manifest.privateDirectory.encryptedPageCount),
  };
  fs.writeFileSync(path.join(OUT, 'vke-convert-evidence.json'), JSON.stringify(evidence, null, 2), { mode: 0o600 });
  console.log('VKE-CONVERT-OK', JSON.stringify(evidence));
}

await main();
