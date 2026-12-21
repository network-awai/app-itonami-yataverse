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
  putBlockToB2Direct,
  type TorrentManifestValue,
} from './src/torrent-peer-sync.mts';
import { expandArchiveMembers, analyzeWithMurakumo, type MurakumoChatFn } from './src/leak-pipeline.mts';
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

function putPackObject(packCid: string, bytes: Uint8Array): Promise<{ cid: string; bytes: number; verified: true }> {
  // Pack objects live under snapshot-v2-private-packs/<packCid> (see worker b2()).
  // putBlockToB2Direct keys blocks at <prefix><cid>; for packs we pin the pack
  // bytes through the same verified path using a synthetic key by passing the
  // pack CID as the object key suffix after temporarily overriding prefix.
  return putBlockToB2Direct(packCid, bytes, { prefix: 'snapshot-v2-private-packs/' });
}

async function loadManifest(): Promise<TorrentManifestValue> {
  const local = path.join(ROOT, 'sealed', 'manifest.json');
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

async function main(): Promise<void> {
  fs.mkdirSync(OUT, { recursive: true, mode: 0o700 });
  const runnerPrivate = loadRunnerPrivateKey();
  const pageKey = unwrapSnapshotKeyWithRunner(loadWrappedKeyEnvelope(), runnerPrivate);
  const manifest = await loadManifest();
  const files = new Map<string, Uint8Array>();
  let chunkCount = 0;
  for (const file of manifest.files) {
    const parts: Uint8Array[] = [];
    for (const chunk of file.chunks) {
      const sealedBytes = await fetchBlockFromB2(chunk.cid);
      const plain = await openSealedChunkWrapped(runnerPrivate, sealedBytes, chunk.cid);
      parts.push(plain);
      chunkCount++;
    }
    const joined = concatBytes(parts);
    const digest = crypto.createHash('sha256').update(joined).digest('hex');
    if (digest !== file.plainSha256) throw new Error('plain-sha256-mismatch:' + file.path);
    files.set(file.path, joined);
  }
  const { members } = expandArchiveMembers(files, {
    maxMembers: Number(process.env.LEAK_MAX_MEMBERS ?? 2000),
    maxExpandedBytes: Number(process.env.LEAK_MAX_EXPANDED_BYTES ?? 256 * 1024 * 1024),
    maxDepth: 3,
  });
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
  const analyses = await analyzeWithMurakumo({ members, chat, maxMembers: members.length });
  const schemaCid = new CidLink(encodeRawBlock(encodeUtf8('yataverse.leak-ontology/v1')).cid, ':cid/ontology');
  const sourceCid = new CidLink(encodeRawBlock(encodeUtf8(manifest.infoHash)).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  let eid = 1n;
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
    membersExpanded: members.length,
    analyses: analyses.length,
    snapshotPackCid: packCid,
    snapshotEpoch: String(process.env.SNAPSHOT_EPOCH ?? '1'),
    encryptedPages: String(sealed.manifest.privateDirectory.encryptedPageCount),
  };
  fs.writeFileSync(path.join(OUT, 'vke-convert-evidence.json'), JSON.stringify(evidence, null, 2), { mode: 0o600 });
  console.log('VKE-CONVERT-OK', JSON.stringify(evidence));
}

await main();
