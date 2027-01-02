#!/usr/bin/env node
// Full-byte email-extraction coverage verification (AWAI-4533 Track B).
//
//   YATAVERSE_USE_KEYCHAIN=1 node scripts/leak-full-index-verify.mts
//     [--out-dir .agent-output/full-extract] [--manifest-cid CID]
//     [--published-sha256 HEX] [--skip-published] [--max-files N]
//     [--analyses FILE] [--force]
//
// Re-obtains the 31 reseal-v3 archives by streaming B2 sealed chunks,
// decrypting with the Mac recipient key (wrapped envelope; peer key for
// legacy v1 blocks), verifying each file's sha256 against the manifest,
// and running the deterministic email extractor over 100% of member bytes.
// Plaintext is never written to disk: chunks flow B2 -> decrypt -> gunzip
// -> tar scanner -> extractor in memory only.
//
// Diff method (bounded disk): the published index (5.47M entries) is held
// as an in-memory key set; every full-extraction entry is checked against
// it exactly once (extractor dedupes per member, so keys are unique), the
// matched published key is deleted, and missing/extra are the resulting
// counts. Per-file matched-key and member-summary files make an
// interrupted run resumable. Full entries themselves are never spilled:
// a single archive already yields ~23M entries, so the full index cannot
// be staged on this host's disk (see evidence.json counts).
//
// Requires YATAVERSE_USE_KEYCHAIN=1 so loadRecipientPrivateKey reads the
// login keychain (ADR-0093: keys stay in the host keystore).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createGunzip } from 'node:zlib';
import { Readable } from 'node:stream';
import {
  decodeTorrentManifest,
  isWrappedSealedChunk,
  loadB2GatewayOpts,
  loadPeerKey,
  openSealedChunk,
  openSealedChunkWrapped,
  type TorrentManifestValue,
} from '../src/torrent-peer-sync.mts';
import { verifyBlock } from '../src/cid.mts';
import { loadRecipientPrivateKey } from '../src/snapshot-keys.mts';
import { signV4, regionFromEndpoint, sha256Hex } from '../src/sigv4.mts';
import { emailHash16 } from '../src/leak-email-lookup.mts';
import { scanIndexText, EPOCH5_EMAIL_INDEX_SHA256, EPOCH5_PACK_CID } from '../src/leak-watchlist-probe.mts';
import { FullMemberEmailExtractor, TarStreamScanner, diffKey } from '../src/leak-full-extract.mts';

const RESEAL_V3_MANIFEST_CID = 'bafyreigfoxhfzxxbr3rdp2biuomnqe6fmtmd6jyvmf6blxzrowxsudr55e';

const strFlag = (argv: string[], key: string): string | undefined => {
  const i = argv.indexOf(`--${key}`);
  if (i < 0) return undefined;
  const eq = argv[i]!.indexOf('=');
  if (eq >= 0) return argv[i]!.slice(eq + 1);
  return argv[i + 1]?.startsWith('--') ? undefined : argv[i + 1];
};
const hasFlag = (argv: string[], key: string): boolean => argv.includes(`--${key}`);

interface B2Target { url: string; keyId: string; secret: string; region: string }

function b2Target(key: string): B2Target {
  const opts = loadB2GatewayOpts();
  const endpoint = opts.endpoint ?? 'https://s3.us-west-004.backblazeb2.com';
  const region = opts.region ?? regionFromEndpoint(endpoint) ?? undefined;
  if (!opts.keyId || !opts.secret || !region) throw new Error('b2-credentials-incomplete');
  const base = endpoint.endsWith('/') ? endpoint.slice(0, -1) : endpoint;
  return { url: `${base}/${opts.bucket ?? 'yataverse-blocks'}/${opts.prefix ?? 'ipld/'}${key}`, keyId: opts.keyId, secret: opts.secret, region };
}

async function b2GetBlock(cid: string): Promise<Uint8Array> {
  const t = b2Target(cid);
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      const headers = signV4({ method: 'GET', url: t.url, headers: {}, payloadHash: sha256Hex(new Uint8Array(0)), keyId: t.keyId, secret: t.secret, region: t.region });
      const got = await fetch(t.url, { method: 'GET', headers, signal: AbortSignal.timeout(300_000), redirect: 'manual' });
      if (!got.ok) throw new Error(`b2-get-failed:${got.status}:${cid}`);
      return new Uint8Array(await got.arrayBuffer());
    } catch (e) {
      lastError = e;
      if (attempt < 8) await new Promise((r) => setTimeout(r, Math.min(30_000, 1000 * 2 ** attempt)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`b2-get-failed:${cid}`);
}

async function* b2GetStream(key: string): AsyncIterable<Uint8Array> {
  const t = b2Target(key);
  const headers = signV4({ method: 'GET', url: t.url, headers: {}, payloadHash: sha256Hex(new Uint8Array(0)), keyId: t.keyId, secret: t.secret, region: t.region });
  const got = await fetch(t.url, { method: 'GET', headers, signal: AbortSignal.timeout(1_800_000), redirect: 'manual' });
  if (!got.ok) throw new Error(`b2-get-failed:${got.status}:${key}`);
  if (!got.body) throw new Error('b2-get-empty-body');
  const reader = got.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) yield value;
  }
}

class BatchWriter {
  private readonly file: string;
  private buf = '';
  constructor(file: string) { this.file = file; }
  write(line: string): void {
    this.buf += line + '\n';
    if (this.buf.length >= 4 * 1024 * 1024) this.flush();
  }
  flush(): void {
    if (this.buf) fs.appendFileSync(this.file, this.buf, { mode: 0o600 });
    this.buf = '';
  }
}

interface PublishedIndex {
  keys: Set<string>;
  distinctHashes: Set<string>;
  entries: number;
  sha256: string;
}

async function loadPublishedIndex(expectedSha256: string): Promise<PublishedIndex> {
  const keys = new Set<string>();
  const distinctHashes = new Set<string>();
  const hash = crypto.createHash('sha256');
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let carry = '';
  let entries = 0;
  const onEntry = (e: { emailHash16: string; memberPath: string; archiveId: string }): void => {
    entries++;
    keys.add(diffKey(e.emailHash16, e.archiveId, e.memberPath));
    distinctHashes.add(e.emailHash16);
  };
  for await (const part of b2GetStream(`epoch5-email-index/${EPOCH5_PACK_CID}.json`)) {
    hash.update(part);
    carry += decoder.decode(part, { stream: true });
    carry = scanIndexText(carry, onEntry);
    if (carry.length > 1024 * 1024) throw new Error('leak-full-verify-published-malformed');
  }
  carry += decoder.decode();
  carry = scanIndexText(carry, onEntry);
  const sha256 = hash.digest('hex');
  if (sha256 !== expectedSha256) throw new Error(`leak-full-verify-published-sha256-mismatch: expected=${expectedSha256} actual=${sha256}`);
  return { keys, distinctHashes, entries, sha256 };
}

interface MemberSummary {
  archiveId: string;
  memberPath: string;
  byteSize: number;
  memberSha256: string;
  emailCount: number;
  hasPasswordKeyword: boolean;
}

interface FileResult {
  shaOk: boolean;
  members: number;
  entries: number;
  matched: number;
  missing: number;
  bytes: number;
  membersList: MemberSummary[];
}

async function passExtractFile(params: {
  fileIndex: number;
  file: TorrentManifestValue['files'][number];
  outDir: string;
  recipientPrivate: Uint8Array;
  peerKey: Uint8Array;
  publishedKeys: Set<string> | null;
}): Promise<FileResult> {
  const { file, outDir, recipientPrivate, peerKey, publishedKeys } = params;
  const archiveId = path.basename(file.path);
  const matchedFile = path.join(outDir, `files/${params.fileIndex}.matched.keys`);
  const hashesFile = path.join(outDir, `files/${params.fileIndex}.hashes`);
  const membersFile = path.join(outDir, `files/${params.fileIndex}.members.jsonl`);
  for (const f of [matchedFile, hashesFile, membersFile]) fs.rmSync(f, { force: true });
  const matchedW = new BatchWriter(matchedFile);
  const hashesW = new BatchWriter(hashesFile);
  const membersW = new BatchWriter(membersFile);
  const membersList: MemberSummary[] = [];
  let entryCount = 0;
  let matched = 0;
  let missing = 0;

  let memberName = '';
  let memberSize = 0;
  let memberHash = crypto.createHash('sha256');
  let extractor: FullMemberEmailExtractor | null = null;
  // Per-member dedupe is external (spill + sort -u): a member can hold tens
  // of millions of unique emails, and an in-memory seen set OOM-killed the
  // verifier on file 4 (Games combos). Extractor runs with dedupe:false.
  let spillW: BatchWriter | null = null;
  let spillPath = '';
  let memberSeq = 0;
  interface FlushItem { spill: string; memberKey: string; size: number; sha256: string; hasPasswordKeyword: boolean }
  const flushQueue: FlushItem[] = [];

  const processFlush = async (item: FlushItem): Promise<void> => {
    let uniqueCount = 0;
    if (fs.existsSync(item.spill)) {
      const { spawn } = await import('node:child_process');
      const { createInterface } = await import('node:readline');
      await new Promise<void>((resolve, reject) => {
        const child = spawn('sort', ['-u', item.spill], { stdio: ['ignore', 'pipe', 'pipe'] });
        const rl = createInterface({ input: child.stdout });
        rl.on('line', (h) => {
          if (!h) return;
          uniqueCount++;
          entryCount++;
          hashesW.write(h);
          if (!publishedKeys) {
            missing++;
            return;
          }
          const key = diffKey(h, archiveId, item.memberKey);
          if (publishedKeys.has(key)) {
            publishedKeys.delete(key);
            matchedW.write(key);
            matched++;
          } else {
            missing++;
          }
        });
        child.on('error', reject);
        child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`leak-full-verify-sort-failed:${code}`))));
      });
      fs.rmSync(item.spill, { force: true });
    }
    const summary: MemberSummary = {
      archiveId,
      memberPath: item.memberKey,
      byteSize: item.size,
      memberSha256: item.sha256,
      emailCount: uniqueCount,
      hasPasswordKeyword: item.hasPasswordKeyword,
    };
    membersList.push(summary);
    membersW.write(JSON.stringify(summary));
  };
  const drainFlushes = async (): Promise<void> => {
    while (flushQueue.length) await processFlush(flushQueue.shift()!);
  };

  const scanner = new TarStreamScanner({
    onMemberStart: (name, size) => {
      memberName = name;
      memberSize = size;
      memberHash = crypto.createHash('sha256');
      spillPath = path.join(outDir, `files/${params.fileIndex}.member-${memberSeq++}.spill`);
      fs.rmSync(spillPath, { force: true });
      spillW = new BatchWriter(spillPath);
      extractor = new FullMemberEmailExtractor({
        dedupe: false,
        onEmail: (email) => {
          spillW?.write(emailHash16(email));
        },
      });
    },
    onMemberData: (chunk) => {
      memberHash.update(chunk);
      extractor?.push(chunk);
    },
    onMemberEnd: () => {
      extractor?.finish();
      spillW?.flush();
      flushQueue.push({
        spill: spillPath,
        memberKey: `${archiveId}::${memberName}`,
        size: memberSize,
        sha256: memberHash.digest('hex'),
        hasPasswordKeyword: extractor?.hasPasswordKeyword ?? false,
      });
      spillW = null;
      extractor = null;
    },
  });

  const fileHash = crypto.createHash('sha256');
  let plainTotal = 0;
  // Ordered prefetch: decrypts run concurrently, plaintext is yielded (and
  // hashed) strictly in chunk order so the tar stream sees one file.
  async function* plainChunks(): AsyncIterable<Uint8Array> {
    const WINDOW = 8;
    const queue: Array<Promise<Uint8Array>> = [];
    let next = 0;
    const launch = (i: number): Promise<Uint8Array> => (async () => {
      const chunk = file.chunks[i]!;
      const bytes = await b2GetBlock(chunk.cid);
      if (!verifyBlock(chunk.cid, bytes)) throw new Error(`leak-full-verify-chunk-cid-mismatch:${file.path}:${chunk.cid}`);
      const plain = isWrappedSealedChunk(bytes)
        ? await openSealedChunkWrapped(recipientPrivate, bytes, chunk.cid)
        : await openSealedChunk(peerKey, bytes, chunk.cid);
      if (plain.length !== chunk.plainBytes) throw new Error(`leak-full-verify-chunk-size:${file.path}:${chunk.cid}`);
      return plain;
    })();
    while (next < file.chunks.length || queue.length) {
      while (next < file.chunks.length && queue.length < WINDOW) queue.push(launch(next++));
      const plain = await queue.shift()!;
      fileHash.update(plain);
      plainTotal += plain.length;
      yield plain;
    }
  }

  const gz = createGunzip();
  Readable.from(plainChunks()).pipe(gz);
  for await (const out of gz) {
    scanner.push(out as Buffer);
    await drainFlushes();
  }
  scanner.finish();
  await drainFlushes();
  matchedW.flush();
  hashesW.flush();
  membersW.flush();
  const shaOk = plainTotal === file.length && fileHash.digest('hex') === file.plainSha256;
  if (!shaOk) throw new Error(`leak-full-verify-file-sha256-mismatch:${file.path}`);
  return { shaOk, members: membersList.length, entries: entryCount, matched, missing, bytes: plainTotal, membersList };
}

interface FileState { shaOk: boolean; members: number; entries: number; matched: number; missing: number; bytes: number }
interface VerifyState { version: 1; manifestCid: string; files: Record<string, FileState> }

function loadState(file: string): VerifyState {
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')) as VerifyState;
  return { version: 1, manifestCid: '', files: {} };
}
function saveState(file: string, state: VerifyState): void {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function shellCount(command: string): number {
  const out = execFileSync('bash', ['-lc', command], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return Number(out.trim()) || 0;
}

function distinctFullHashes(outDir: string): number {
  const parts = fs.readdirSync(path.join(outDir, 'files')).filter((f) => f.endsWith('.hashes')).sort();
  if (!parts.length) return 0;
  const concat = path.join(outDir, 'full.hashes.concat');
  execFileSync('bash', ['-lc', `cat ${parts.map((p) => `'${path.join(outDir, 'files', p)}'`).join(' ')} > '${concat}'`]);
  const n = shellCount(`LC_ALL=C sort -u '${concat}' | wc -l`);
  fs.rmSync(concat, { force: true });
  return n;
}

function agreementWithAnalyses(outDir: string, analysesFile: string): Record<string, unknown> {
  const analyses = JSON.parse(fs.readFileSync(analysesFile, 'utf8')) as Array<{ path: string; hasEmails: boolean; hasPasswords: boolean }>;
  const byPath = new Map(analyses.map((a) => [a.path, a]));
  let compared = 0;
  let emailAgree = 0;
  let emailBoth = 0;
  let emailDeterministicOnly = 0;
  let emailAnalysisOnly = 0;
  let passwordAgree = 0;
  for (const f of fs.readdirSync(path.join(outDir, 'files')).filter((x) => x.endsWith('.members.jsonl')).sort()) {
    for (const line of fs.readFileSync(path.join(outDir, 'files', f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const m = JSON.parse(line) as MemberSummary;
      const a = byPath.get(m.memberPath);
      if (!a) continue;
      compared++;
      const detEmails = m.emailCount > 0;
      if (detEmails === a.hasEmails) emailAgree++;
      if (detEmails && a.hasEmails) emailBoth++;
      if (detEmails && !a.hasEmails) emailDeterministicOnly++;
      if (!detEmails && a.hasEmails) emailAnalysisOnly++;
      if (m.hasPasswordKeyword === a.hasPasswords) passwordAgree++;
    }
  }
  return {
    compared,
    emailAgreement: compared ? emailAgree / compared : null,
    emailBoth,
    emailDeterministicOnly,
    emailAnalysisOnly,
    passwordKeywordAgreement: compared ? passwordAgree / compared : null,
  };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const startedAt = Date.now();
  const outDir = path.resolve(strFlag(argv, 'out-dir') ?? '.agent-output/full-extract');
  fs.mkdirSync(path.join(outDir, 'files'), { recursive: true, mode: 0o700 });
  const manifestCid = strFlag(argv, 'manifest-cid') ?? RESEAL_V3_MANIFEST_CID;
  const expectedSha256 = (strFlag(argv, 'published-sha256') ?? EPOCH5_EMAIL_INDEX_SHA256).toLowerCase();
  const skipPublished = hasFlag(argv, 'skip-published');
  const maxFiles = strFlag(argv, 'max-files') ? Number(strFlag(argv, 'max-files')) : null;
  const analysesFile = strFlag(argv, 'analyses');

  if (process.env.YATAVERSE_USE_KEYCHAIN !== '1') {
    throw new Error('leak-full-verify-keychain-disabled: set YATAVERSE_USE_KEYCHAIN=1');
  }
  const recipientPrivate = loadRecipientPrivateKey();
  const peerKey = await loadPeerKey().catch(() => recipientPrivate);

  const manifestBytes = await b2GetBlock(manifestCid);
  if (!verifyBlock(manifestCid, manifestBytes)) throw new Error('leak-full-verify-manifest-cid-mismatch');
  const manifest = decodeTorrentManifest(manifestBytes);

  const stateFile = path.join(outDir, 'state.json');
  const state = loadState(stateFile);
  state.manifestCid = manifestCid;

  const published = skipPublished ? null : await loadPublishedIndex(expectedSha256);
  const publishedKeys = published?.keys ?? null;

  const fileList = manifest.files.slice(0, maxFiles ?? undefined);
  let totalEntries = 0;
  let totalMatched = 0;
  let totalMissing = 0;
  for (let i = 0; i < fileList.length; i++) {
    const file = fileList[i]!;
    const prior = state.files[file.path];
    if (prior?.shaOk && !hasFlag(argv, 'force')) {
      // Re-apply this file's matches so the remaining set stays exact.
      const matchedFile = path.join(outDir, `files/${i}.matched.keys`);
      if (publishedKeys && fs.existsSync(matchedFile)) {
        for (const line of fs.readFileSync(matchedFile, 'utf8').split('\n')) if (line) publishedKeys.delete(line);
      }
      totalEntries += prior.entries;
      totalMatched += prior.matched;
      totalMissing += prior.missing;
      process.stdout.write(`skip-verified file=${file.path} members=${prior.members} entries=${prior.entries} matched=${prior.matched} missing=${prior.missing}\n`);
      continue;
    }
    const started = Date.now();
    const res = await passExtractFile({ fileIndex: i, file, outDir, recipientPrivate, peerKey, publishedKeys });
    state.files[file.path] = { shaOk: res.shaOk, members: res.members, entries: res.entries, matched: res.matched, missing: res.missing, bytes: res.bytes };
    saveState(stateFile, state);
    totalEntries += res.entries;
    totalMatched += res.matched;
    totalMissing += res.missing;
    process.stdout.write(`file-done path=${file.path} members=${res.members} entries=${res.entries} matched=${res.matched} missing=${res.missing} shaOk=${res.shaOk} elapsedMs=${Date.now() - started}\n`);
  }

  const partial = maxFiles !== null && maxFiles < manifest.files.length;
  const extra = published && !partial ? publishedKeys!.size : -1;
  const diff = {
    fullEntries: totalEntries,
    matched: totalMatched,
    missing: partial ? totalMissing : totalMissing,
    extra: partial ? -1 : extra,
    publishedEntries: published?.entries ?? null,
    distinctFullHashes: partial ? -1 : distinctFullHashes(outDir),
    distinctPublishedHashes: published?.distinctHashes.size ?? null,
  };
  const agreement = analysesFile && !partial ? agreementWithAnalyses(outDir, analysesFile) : null;
  const evidence = {
    manifestCid,
    filesTotal: manifest.files.length,
    filesProcessed: fileList.length,
    partial,
    publishedSha256: published?.sha256 ?? null,
    diff,
    agreement,
    elapsedMs: Date.now() - startedAt,
    startedAt: new Date(startedAt).toISOString(),
  };
  fs.writeFileSync(path.join(outDir, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n', { mode: 0o600 });
  process.stdout.write(JSON.stringify({ ok: true, ...evidence }, null, 2) + '\n');
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
