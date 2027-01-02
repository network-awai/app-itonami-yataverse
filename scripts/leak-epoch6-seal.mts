#!/usr/bin/env node
// Epoch6 pack seal (Mac-side, AWAI-4533 Track B reseal).
//
//   YATAVERSE_USE_KEYCHAIN=1 node scripts/leak-epoch6-seal.mts
//     --analyses epoch5-analyses.json --manifest-json sealed-v3-manifest.json
//     [--members-dir .agent-output/full-extract/files] [--out FILE] [--dry-run]
//
// Rebuilds the epoch5 entity set (31 archive inventories + deduped
// Murakumo analyses) at snapshotEpoch 6 with txEpoch 6, seals it with the
// Mac snapshot page key (host keystore only, ADR-0093), and publishes the
// pack to B2 with PUT + HEAD + GET sha256 readback (putPackObject from the
// epoch5 seal). The superseded epoch5 pack stays on B2 as evidence.
// Member counts per archive come from the full-byte verification summaries
// (--members-dir, *.members.jsonl from leak-full-index-verify.mts) when
// given; otherwise inventory lineCount falls back to 0 and the evidence
// records membersSource="unavailable".
import fs from 'node:fs';
import path from 'node:path';
import { dedupeAnalyses, putPackObject } from './leak-epoch5-seal.mts';
import type { MurakumoAnalysis } from '../src/leak-pipeline.mts';
import { sealPrivateSnapshotV2 } from '../src/snapshot-v2/private-pages.mts';
import { CidLink, ExactF64, encodeRawBlock, encodeUtf8 } from '../src/snapshot-v2/codec.mts';
import type { EntityRecord, EdgeRecord } from '../src/snapshot-v2/layouts.mts';
import { loadSnapshotPageKey } from '../src/snapshot-keys.mts';
import { sha256Hex } from '../src/sigv4.mts';
import type { TorrentManifestValue } from '../src/torrent-peer-sync.mts';

const EPOCH = 6n;

const strFlag = (argv: string[], key: string): string | undefined => {
  const i = argv.indexOf(`--${key}`);
  if (i < 0) return undefined;
  const eq = argv[i]!.indexOf('=');
  if (eq >= 0) return argv[i]!.slice(eq + 1);
  return argv[i + 1]?.startsWith('--') ? undefined : argv[i + 1];
};
const hasFlag = (argv: string[], key: string): boolean => argv.includes(`--${key}`);

function analysisToEntity6(a: MurakumoAnalysis, sourceCid: CidLink, eid: bigint): EntityRecord {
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
    txEpoch: EPOCH,
    entityKey: a.kind,
    externalId: a.promptSha256,
  };
}

function memberCountsByArchive(membersDir: string | undefined): Map<string, number> | null {
  if (!membersDir || !fs.existsSync(membersDir)) return null;
  const counts = new Map<string, number>();
  for (const f of fs.readdirSync(membersDir).filter((x) => x.endsWith('.members.jsonl')).sort()) {
    for (const line of fs.readFileSync(path.join(membersDir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const m = JSON.parse(line) as { archiveId: string };
      counts.set(m.archiveId, (counts.get(m.archiveId) ?? 0) + 1);
    }
  }
  return counts;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const analysesFile = strFlag(argv, 'analyses');
  const manifestFile = strFlag(argv, 'manifest-json');
  if (!analysesFile || !manifestFile) {
    throw new Error('usage: leak-epoch6-seal.mts --analyses FILE --manifest-json FILE [--members-dir DIR] [--out FILE] [--dry-run]');
  }
  if (process.env.YATAVERSE_USE_KEYCHAIN !== '1') {
    throw new Error('leak-epoch6-seal-keychain-disabled: set YATAVERSE_USE_KEYCHAIN=1');
  }
  const stored = JSON.parse(fs.readFileSync(path.resolve(manifestFile), 'utf8')) as { manifestCid: string; manifest: TorrentManifestValue };
  const manifest = stored.manifest;
  const analysesRaw = JSON.parse(fs.readFileSync(path.resolve(analysesFile), 'utf8')) as MurakumoAnalysis[];
  const { unique, duplicates } = dedupeAnalyses(analysesRaw);
  const counts = memberCountsByArchive(strFlag(argv, 'members-dir') ? path.resolve(strFlag(argv, 'members-dir')!) : undefined);

  const pageKey = loadSnapshotPageKey();
  const schemaCid = new CidLink(encodeRawBlock(encodeUtf8('yataverse.leak-ontology/v1')).cid, ':cid/ontology');
  const sourceCid = new CidLink(encodeRawBlock(encodeUtf8(manifest.infoHash)).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  let eid = 1n;
  for (const file of manifest.files) {
    const archiveId = path.basename(file.path);
    entities.push({
      eid, entityClass: ':leak/ArchiveInventory', name: file.path.slice(0, 512), domain: 'leak',
      relPath: 'leak/' + file.path.slice(0, 480), byteSize: BigInt(file.length), lineCount: BigInt(counts?.get(archiveId) ?? 0),
      symbolCount: 0n, exportCount: 0n, commentRatio: ExactF64.fromNumber(0), isPureForm: false, hasExports: false,
      sourceCid, txEpoch: EPOCH,
    });
    edges.push({ srcEid: 1n, relKind: ':leak/from-torrent', dstEid: eid });
    eid++;
  }
  for (const a of unique) {
    entities.push(analysisToEntity6(a, sourceCid, eid));
    edges.push({ srcEid: 1n, relKind: ':leak/analyzed-by-murakumo', dstEid: eid });
    eid++;
  }
  const sealed = await sealPrivateSnapshotV2({
    keyBytes32: pageKey,
    snapshotEpoch: EPOCH,
    oacSchemaCid: schemaCid,
    entities,
    edges,
  });
  const packCid = sealed.manifestCid;
  const evidence: Record<string, unknown> = {
    snapshotEpoch: '6',
    transport: 'sealed-v3',
    manifestCid: stored.manifestCid,
    torrentFiles: manifest.files.length,
    analysesRaw: analysesRaw.length,
    analysesUnique: unique.length,
    duplicates,
    archiveInventory: manifest.files.length,
    membersSource: counts ? 'full-extract-members-summary' : 'unavailable',
    membersTotal: counts ? [...counts.values()].reduce((n, c) => n + c, 0) : null,
    snapshotPackCid: packCid,
    packBytes: sealed.carv2.archiveBytes.length,
    packSha256: sha256Hex(sealed.carv2.archiveBytes),
    encryptedPages: String(sealed.manifest.privateDirectory.encryptedPageCount),
    published: false,
  };
  if (!hasFlag(argv, 'dry-run')) {
    await putPackObject(packCid, sealed.carv2.archiveBytes);
    evidence.published = true;
  }
  const outFile = strFlag(argv, 'out');
  const text = JSON.stringify(evidence, null, 2) + '\n';
  if (outFile) {
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.resolve(outFile), text, { mode: 0o600 });
  }
  process.stdout.write(`VKE-EPOCH6-SEAL-OK ${text}`);
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
