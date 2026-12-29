// Verified partial epoch: resumable pipeline -> private snapshot-v2 pack ->
// SQL counts + pointLookup kinds. Synthetic corpus only (example.com).
//
// This is the epoch5 pattern in miniature: the same entity classes the VKE
// convert job seals (:leak/ArchiveInventory, :leak/MurakumoAnalysis, plus the
// new :leak/EmailHit), verified with the Mac decrypt adapter path
// (openPrivateSnapshotV2 + executePrivateSnapshotV2Sql over a range reader).
// Exact coverage counts come from the progress file, never from claims.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  createProgress,
  runResumableAnalysis,
  streamTarGzMembers,
  type MurakumoAnalysis,
} from '../src/leak-resume.mts';
import {
  buildEmailLookupIndex,
  emailHash16,
  probeWatchlistIndex,
} from '../src/leak-email-lookup.mts';
import {
  CidLink,
  ExactF64,
  encodeRawBlock,
  encodeUtf8,
  executePrivateSnapshotV2Sql,
  MemoryRangeReader,
  openPrivateSnapshotV2,
  sealPrivateSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
} from '../src/snapshot-v2/index.mts';

function tarBytes(files: Array<{ name: string; data: Buffer }>): Buffer {
  const parts: Buffer[] = [];
  for (const f of files) {
    const header = Buffer.alloc(512);
    header.write(f.name, 0, 100, 'utf8');
    header.write(f.data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'utf8');
    header.write('ustar\0', 257, 6, 'utf8');
    header.write('00', 263, 2, 'utf8');
    for (let i = 148; i < 156; i++) header[i] = 32;
    let sum = 0;
    for (const b of header) sum += b;
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'utf8');
    parts.push(header);
    parts.push(f.data);
    const pad = (512 - (f.data.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

test('partial epoch: resume pipeline seals a verifiable private pack', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-epoch-'));
  try {
    const archives = [
      { file: path.join(dir, 'a.tar.gz'), members: [
        { name: 'combo1.txt', data: Buffer.from('watched@example.com:pw1\nother@example.com:pw2\n') },
        { name: 'notes.txt', data: Buffer.from('no credentials here\n') },
      ]},
      { file: path.join(dir, 'b.tar.gz'), members: [
        { name: 'dump.txt', data: Buffer.from('friend@example.net:pw3\n') },
      ]},
    ];
    for (const a of archives) fs.writeFileSync(a.file, gzipSync(tarBytes(a.members)), { mode: 0o600 });

    const progressFile = path.join(dir, 'progress.json');
    const progress = createProgress(
      archives.map((a) => ({
        archivePath: a.file,
        archiveId: path.basename(a.file),
        fileSizeBytes: fs.statSync(a.file).size,
      })),
    );
    const analyses: MurakumoAnalysis[] = [];
    const memberTexts: Array<{ memberPath: string; archiveId: string; memberSha256: string; text: string; byteSize: number }> = [];
    const chat = async () =>
      JSON.stringify({ kind: 'combo-list', summary: 'synthetic combo', actorHints: [], domains: ['example.com'], hasEmails: true, hasPasswords: true, severity: 'high' });
    const coverage = await runResumableAnalysis({
      progress,
      progressFile,
      analysesOut: analyses,
      listMembers: async (archive, isDone, onMember) =>
        streamTarGzMembers(archive.archivePath, {
          maxMemberBytes: 64 * 1024,
          isDone,
          onMember: async (m) => {
            memberTexts.push({
              memberPath: `${archive.archiveId}::${m.memberPath}`,
              archiveId: archive.archiveId,
              memberSha256: crypto.createHash('sha256').update(m.bytes).digest('hex'),
              text: new TextDecoder('utf-8', { fatal: false }).decode(m.bytes),
              byteSize: m.sizeBytes,
            });
            await onMember(m);
          },
        }),
      analyze: async (input) => {
        const { analyzeMemberWithRetry } = await import('../src/leak-resume.mts');
        return analyzeMemberWithRetry({
          ...input,
          origin: input.origin,
          chat,
          sampleChars: 6000,
          maxAttempts: 3,
        });
      },
      maxMembers: null,
    });
    // Exact coverage from the progress file, not from claims.
    assert.equal(coverage.archivesTotal, 2);
    assert.equal(coverage.archivesComplete, 2);
    assert.equal(coverage.membersTotal, 3);
    assert.equal(coverage.membersDone, 3);
    assert.equal(coverage.membersFailed, 0);
    assert.equal(coverage.analyses, 3);

    // Deterministic lookup over the streamed member texts.
    const index = buildEmailLookupIndex(memberTexts);
    const report = probeWatchlistIndex(index, ['watched@example.com', 'clean@example.org'], 'file');
    assert.equal(report.probed, 2);
    assert.equal(report.withHits, 1);
    assert.equal(report.totalHits, 1);
    assert.deepEqual(report.hits[0]!.archiveIds, ['a.tar.gz']);

    // Seal the partial-epoch private pack with an ephemeral test key.
    const key = crypto.randomBytes(32);
    const schemaCid = new CidLink(encodeRawBlock(encodeUtf8('yataverse.leak-ontology/v1')).cid, ':cid/ontology');
    const sourceCid = new CidLink(encodeRawBlock(encodeUtf8('epoch5-partial-test')).cid, ':cid/source-form');
    const entities: EntityRecord[] = [];
    const edges: EdgeRecord[] = [];
    let eid = 1n;
    const mkBase = (entityClass: string, name: string, relPath: string, byteSize: bigint): EntityRecord => ({
      eid: eid++,
      entityClass,
      name: name.slice(0, 512),
      domain: 'leak',
      relPath: relPath.slice(0, 480),
      byteSize: byteSize,
      lineCount: 1n,
      symbolCount: 0n,
      exportCount: 0n,
      commentRatio: ExactF64.fromNumber(0),
      isPureForm: false,
      hasExports: false,
      sourceCid,
      txEpoch: 5n,
    });
    for (const a of progress.archives) {
      entities.push(mkBase(':leak/ArchiveInventory', a.archiveId, `leak/${a.archiveId}`, BigInt(a.fileSizeBytes)));
      edges.push({ srcEid: 1n, relKind: ':leak/from-torrent', dstEid: eid - 1n });
    }
    for (const an of analyses) {
      const e = mkBase(':leak/MurakumoAnalysis', `${an.path}|${an.kind}|${an.severity}`, `leak/analysis/${an.path}`, BigInt(an.summary.length));
      (e as { entityKey?: string }).entityKey = an.kind;
      (e as { externalId?: string }).externalId = an.promptSha256;
      entities.push(e);
      edges.push({ srcEid: 1n, relKind: ':leak/analyzed-by-murakumo', dstEid: eid - 1n });
    }
    for (const h of report.hits) {
      const e = mkBase(':leak/EmailHit', `${h.emailHash16}|${h.memberPaths[0] ?? ''}`, `leak/email-hit/${h.emailHash16}`, BigInt(h.hitCount));
      (e as { entityKey?: string }).entityKey = 'email-hit';
      (e as { externalId?: string }).externalId = h.emailHash16;
      entities.push(e);
      edges.push({ srcEid: 1n, relKind: ':leak/email-hit', dstEid: eid - 1n });
    }
    const sealed = await sealPrivateSnapshotV2({
      keyBytes32: new Uint8Array(key),
      snapshotEpoch: 5n,
      oacSchemaCid: schemaCid,
      entities,
      edges,
    });

    // Verify via the decrypt-adapter path: SQL counts per table.
    const reader = new MemoryRangeReader(sealed.carv2.archiveBytes);
    const counts = async (table: string): Promise<number> => {
      const r = await executePrivateSnapshotV2Sql(reader, new Uint8Array(key), `SELECT COUNT(*) AS n FROM ${table}`);
      return (r.rows as Array<{ n: number }>)[0]!.n;
    };
    assert.equal(await counts('archive_inventory'), 2);
    assert.equal(await counts('murakumo_analysis'), 3);
    assert.equal(await counts('email_hit'), 1);

    // pointLookup returns the expected kinds: archive vs analysis vs hit.
    const client = await openPrivateSnapshotV2(new MemoryRangeReader(sealed.carv2.archiveBytes), new Uint8Array(key));
    const archiveHit = await client.pointLookup(1n);
    assert.equal(archiveHit?.entity.entityClass, ':leak/ArchiveInventory');
    const hitRow = await executePrivateSnapshotV2Sql(
      reader,
      new Uint8Array(key),
      'SELECT external_id FROM email_hit',
    );
    assert.equal((hitRow.rows as Array<{ external_id: string }>)[0]!.external_id, emailHash16('watched@example.com'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
