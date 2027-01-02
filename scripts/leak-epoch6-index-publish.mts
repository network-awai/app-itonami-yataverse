#!/usr/bin/env node
// Epoch6 full email-index publish (AWAI-4533 Track B reseal, index half).
//
//   YATAVERSE_USE_KEYCHAIN=1 node scripts/leak-epoch6-index-publish.mts
//     [--out-dir .agent-output/epoch6-index] [--manifest-cid CID]
//     [--pack-cid CID] [--part-mb 32] [--dry-run]
//
// Regenerates the email index deterministically from 100% of member bytes
// (same streaming decrypt -> gunzip -> tar -> extractor pipeline as
// leak-full-index-verify.mts) in the epoch5 JSON-array entry format and
// uploads it to B2 under epoch6-email-index/<packCid>.json via multipart
// upload (32MB parts, bounded concurrency), so no multi-gigabyte staging
// file is needed on this host. After completion the object is HEAD-checked
// and GET-readback hashed; the readback sha256 must equal the generated
// sha256 or the run fails closed. --dry-run generates + hashes without
// uploading (size/sha256 evidence only).
//
// Entry memberSha256 here is the FULL member hash (epoch5 used the capped
// 1MiB sample hash); the diff in leak-full-index-verify.mts keys on
// (emailHash16, archiveId, memberPath) and is unaffected.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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
import { domainOfEmail, emailHash16 } from '../src/leak-email-lookup.mts';
import { FullMemberEmailExtractor, TarStreamScanner } from '../src/leak-full-extract.mts';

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

async function b2Call(t: B2Target, method: string, url: string, body?: Uint8Array, headers: Record<string, string> = {}): Promise<{ status: number; text: string; etag: string | null; headers: Headers }> {
  const payload = body ?? new Uint8Array(0);
  const signed = signV4({ method, url, headers, payloadHash: sha256Hex(payload), keyId: t.keyId, secret: t.secret, region: t.region });
  const res = await fetch(url, { method, headers: signed, body: payload.length ? payload : undefined, signal: AbortSignal.timeout(1_800_000), redirect: 'manual' });
  const text = method === 'HEAD' ? '' : await res.text();
  return { status: res.status, text, etag: res.headers.get('etag'), headers: res.headers };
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

async function b2GetStreamSha256(t: B2Target): Promise<{ sha256: string; bytes: number }> {
  const headers = signV4({ method: 'GET', url: t.url, headers: {}, payloadHash: sha256Hex(new Uint8Array(0)), keyId: t.keyId, secret: t.secret, region: t.region });
  const got = await fetch(t.url, { method: 'GET', headers, signal: AbortSignal.timeout(3_600_000), redirect: 'manual' });
  if (!got.ok) throw new Error(`b2-readback-get-failed:${got.status}`);
  if (!got.body) throw new Error('b2-readback-empty-body');
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  const reader = got.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) { hash.update(value); bytes += value.length; }
  }
  return { sha256: hash.digest('hex'), bytes };
}

class PartUploader {
  private readonly t: B2Target;
  private uploadId: string | null = null;
  private partNumber = 0;
  private readonly pending = new Set<Promise<{ n: number; etag: string }>>();
  private readonly etags = new Map<number, string>();
  private bytes = 0;

  constructor(key: string, private readonly partBytes: number, private readonly dryRun: boolean) {
    this.t = b2Target(key);
  }

  async init(): Promise<void> {
    if (this.dryRun) return;
    const r = await b2Call(this.t, 'POST', `${this.t.url}?uploads=`);
    if (r.status !== 200) throw new Error(`b2-multipart-init-failed:${r.status}`);
    const id = /<UploadId>([^<]+)<\/UploadId>/.exec(r.text)?.[1];
    if (!id) throw new Error('b2-multipart-init-no-upload-id');
    this.uploadId = id;
  }

  async addPart(part: Uint8Array): Promise<void> {
    this.bytes += part.length;
    if (this.dryRun) return;
    const n = ++this.partNumber;
    const url = `${this.t.url}?partNumber=${n}&uploadId=${encodeURIComponent(this.uploadId!)}`;
    const p = (async () => {
      const r = await b2Call(this.t, 'PUT', url, part, { 'content-type': 'application/json' });
      if (r.status !== 200 || !r.etag) throw new Error(`b2-part-failed:${n}:${r.status}`);
      this.etags.set(n, r.etag);
      return { n, etag: r.etag };
    })();
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
    if (this.pending.size >= 3) await Promise.all([...this.pending]);
  }

  async complete(): Promise<void> {
    if (this.dryRun) return;
    await Promise.all([...this.pending]);
    if (this.partNumber === 0) {
      await this.addPart(new Uint8Array(0));
      await Promise.all([...this.pending]);
    }
    const partsXml = [...this.etags.entries()].sort((a, b) => a[0] - b[0])
      .map(([n, etag]) => `<Part><PartNumber>${n}</PartNumber><ETag>${etag}</ETag></Part>`).join('');
    const body = new TextEncoder().encode(`<CompleteMultipartUpload>${partsXml}</CompleteMultipartUpload>`);
    const r = await b2Call(this.t, 'POST', `${this.t.url}?uploadId=${encodeURIComponent(this.uploadId!)}`, body, { 'content-type': 'application/xml' });
    if (r.status !== 200 || /<Error>/.test(r.text) || !/<CompleteMultipartUploadResult>/.test(r.text)) {
      throw new Error(`b2-multipart-complete-failed:${r.status}:${r.text.slice(0, 200)}`);
    }
  }

  async abort(): Promise<void> {
    if (this.dryRun || !this.uploadId) return;
    try {
      await b2Call(this.t, 'DELETE', `${this.t.url}?uploadId=${encodeURIComponent(this.uploadId)}`);
    } catch { /* best effort */ }
  }

  url(): string { return this.t.url; }
  get uploadedBytes(): number { return this.bytes; }
  get parts(): number { return this.partNumber; }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const startedAt = Date.now();
  const outDir = path.resolve(strFlag(argv, 'out-dir') ?? '.agent-output/epoch6-index');
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const manifestCid = strFlag(argv, 'manifest-cid') ?? RESEAL_V3_MANIFEST_CID;
  const packCid = strFlag(argv, 'pack-cid');
  if (!packCid) throw new Error('leak-epoch6-index-pack-cid-required: pass --pack-cid <epoch6 pack CID>');
  const dryRun = hasFlag(argv, 'dry-run');
  const partBytes = Math.max(5 * 1024 * 1024, Number(strFlag(argv, 'part-mb') ?? 32) * 1024 * 1024);
  if (process.env.YATAVERSE_USE_KEYCHAIN !== '1') {
    throw new Error('leak-epoch6-index-keychain-disabled: set YATAVERSE_USE_KEYCHAIN=1');
  }
  const recipientPrivate = loadRecipientPrivateKey();
  const peerKey = await loadPeerKey().catch(() => recipientPrivate);

  const manifestBytes = await b2GetBlock(manifestCid);
  if (!verifyBlock(manifestCid, manifestBytes)) throw new Error('leak-epoch6-index-manifest-cid-mismatch');
  const manifest: TorrentManifestValue = decodeTorrentManifest(manifestBytes);

  const key = `epoch6-email-index/${packCid}.json`;
  const uploader = new PartUploader(key, partBytes, dryRun);
  const indexHash = crypto.createHash('sha256');
  let indexBytes = 0;
  let partChunks: Buffer[] = [];
  let partLen = 0;
  let entries = 0;
  let firstEntry = true;
  const emitOnce = async (s: string): Promise<void> => {
    const b = Buffer.from(s, 'utf8');
    indexHash.update(b);
    indexBytes += b.length;
    partChunks.push(b);
    partLen += b.length;
    while (partLen >= partBytes) {
      const all = Buffer.concat(partChunks);
      await uploader.addPart(Buffer.from(all.subarray(0, partBytes)));
      const rest = Buffer.from(all.subarray(partBytes));
      partChunks = rest.length ? [rest] : [];
      partLen = rest.length;
    }
  };
  // Serialize emitText: sort-output line handlers fire concurrently, and
  // part assembly must stay in stream order.
  let emitChain: Promise<void> = Promise.resolve();
  const emitText = (s: string): Promise<void> => {
    const p = emitChain.then(() => emitOnce(s));
    emitChain = p.catch(() => {});
    return p;
  };

  const spillFile = path.join(outDir, 'member.spill.tmp');
  try {
    await uploader.init();
    await emitText('[');
    for (const file of manifest.files) {
      const archiveId = path.basename(file.path);
      let memberName = '';
      let memberSize = 0;
      let memberHash = crypto.createHash('sha256');
      let extractor: FullMemberEmailExtractor | null = null;
      let spillBuf = '';
      const scanner = new TarStreamScanner({
        onMemberStart: (name, size) => {
          memberName = name;
          memberSize = size;
          memberHash = crypto.createHash('sha256');
          spillBuf = '';
          fs.rmSync(spillFile, { force: true });
          // dedupe:false + spill sort -u: in-memory seen sets OOM on members
          // with tens of millions of unique emails (see verify script).
          extractor = new FullMemberEmailExtractor({
            dedupe: false,
            onEmail: (email) => {
              spillBuf += `${emailHash16(email)}\t${domainOfEmail(email) ?? ''}\n`;
              if (spillBuf.length >= 4 * 1024 * 1024) {
                fs.appendFileSync(spillFile, spillBuf, { mode: 0o600 });
                spillBuf = '';
              }
            },
          });
        },
        onMemberData: (chunk) => {
          memberHash.update(chunk);
          extractor?.push(chunk);
        },
        onMemberEnd: () => {
          extractor?.finish();
          if (spillBuf) {
            fs.appendFileSync(spillFile, spillBuf, { mode: 0o600 });
            spillBuf = '';
          }
          memberFlushes.push({
            spill: spillFile,
            memberKey: `${archiveId}::${memberName}`,
            archiveId,
            memberSha256: memberHash.digest('hex'),
            size: memberSize,
          });
        },
      });
      const memberFlushes: Array<{ spill: string; memberKey: string; archiveId: string; memberSha256: string; size: number }> = [];
      const drainFlushes = async (): Promise<void> => {
        while (memberFlushes.length) {
          const f = memberFlushes.shift()!;
          if (!fs.existsSync(f.spill)) continue;
          const { spawn } = await import('node:child_process');
          const { createInterface } = await import('node:readline');
          await new Promise<void>((resolve, reject) => {
            const child = spawn('sort', ['-u', f.spill], { stdio: ['ignore', 'pipe', 'pipe'] });
            const rl = createInterface({ input: child.stdout });
            const pendingLines: Promise<void>[] = [];
            rl.on('line', (line) => {
              if (!line) return;
              const tab = line.indexOf('\t');
              const entry = {
                emailHash16: line.slice(0, tab),
                domain: line.slice(tab + 1),
                memberPath: f.memberKey,
                archiveId: f.archiveId,
                memberSha256: f.memberSha256,
                byteSize: f.size,
              };
              pendingLines.push(emitText((firstEntry ? '' : ',') + JSON.stringify(entry) + '\n').then(() => {
                firstEntry = false;
                entries++;
              }));
            });
            child.on('error', reject);
            child.on('close', async (code) => {
              try {
                await Promise.all(pendingLines);
                code === 0 ? resolve() : reject(new Error(`leak-epoch6-index-sort-failed:${code}`));
              } catch (e) { reject(e); }
            });
          });
          fs.rmSync(f.spill, { force: true });
        }
      };

      const fileHash = crypto.createHash('sha256');
      let plainTotal = 0;
      async function* plainChunks(): AsyncIterable<Uint8Array> {
        const WINDOW = 8;
        const queue: Array<Promise<Uint8Array>> = [];
        let next = 0;
        const launch = (i: number): Promise<Uint8Array> => (async () => {
          const chunk = file.chunks[i]!;
          const bytes = await b2GetBlock(chunk.cid);
          if (!verifyBlock(chunk.cid, bytes)) throw new Error(`leak-epoch6-index-chunk-cid-mismatch:${file.path}`);
          const plain = isWrappedSealedChunk(bytes)
            ? await openSealedChunkWrapped(recipientPrivate, bytes, chunk.cid)
            : await openSealedChunk(peerKey, bytes, chunk.cid);
          if (plain.length !== chunk.plainBytes) throw new Error(`leak-epoch6-index-chunk-size:${file.path}`);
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
      if (plainTotal !== file.length || fileHash.digest('hex') !== file.plainSha256) {
        throw new Error(`leak-epoch6-index-file-sha256-mismatch:${file.path}`);
      }
      process.stdout.write(`index-file-done path=${file.path} entriesSoFar=${entries} bytesSoFar=${indexBytes}\n`);
    }
    await emitText(']\n');
    if (partLen) {
      await uploader.addPart(Buffer.concat(partChunks));
      partChunks = [];
      partLen = 0;
    }
    await uploader.complete();
  } catch (e) {
    await uploader.abort();
    throw e;
  }

  const generatedSha256 = indexHash.digest('hex');
  let readback: { sha256: string; bytes: number } | null = null;
  if (!dryRun) {
    const t = b2Target(key);
    const head = await b2Call(t, 'HEAD', t.url);
    if (head.status !== 200) throw new Error(`leak-epoch6-index-head-failed:${head.status}`);
    readback = await b2GetStreamSha256(t);
    if (readback.sha256 !== generatedSha256 || readback.bytes !== indexBytes) {
      throw new Error(`leak-epoch6-index-readback-mismatch: generated=${generatedSha256}/${indexBytes} readback=${readback.sha256}/${readback.bytes}`);
    }
  }
  const evidence = {
    packCid,
    indexKey: key,
    dryRun,
    entries,
    indexBytes,
    indexSha256: generatedSha256,
    parts: uploader.parts,
    readback,
    elapsedMs: Date.now() - startedAt,
  };
  fs.writeFileSync(path.join(outDir, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n', { mode: 0o600 });
  process.stdout.write(JSON.stringify({ ok: true, ...evidence }, null, 2) + '\n');
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
