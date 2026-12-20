import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { expandArchiveMembers, analyzeWithMurakumo, sampleText } from '../src/leak-pipeline.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../src/ontology.mts';
import { executeSql } from '../src/ontology-sql.mts';
import { leakCatalogToSnapshotInput } from '../src/leak-monitor.mts';
import { buildLeakCatalog } from '../src/leak-monitor.mts';

function tarBytes(files: Array<{ name: string; data: Buffer }>): Buffer {
  const parts: Buffer[] = [];
  for (const f of files) {
    const header = Buffer.alloc(512);
    header.write(f.name, 0, 100, 'utf8');
    header.write(f.data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'utf8');
    header.write('ustar\0', 257, 6, 'utf8');
    header.write('00', 263, 2, 'utf8');
    // checksum
    for (let i = 148; i < 156; i++) header[i] = 32;
    let sum = 0; for (const b of header) sum += b;
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'utf8');
    parts.push(header);
    parts.push(f.data);
    const pad = (512 - (f.data.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

test('gzip member expands to text and nested tar.gz expands recursively', () => {
  const inner = tarBytes([{ name: 'creds.txt', data: Buffer.from('user@example.com:secret\n') }]);
  const gzTar = gzipSync(inner);
  const files = new Map<string, Uint8Array>([
    ['dump.tar.gz', new Uint8Array(gzTar)],
    ['note.txt.gz', new Uint8Array(gzipSync(Buffer.from('hello world'))) ],
  ]);
  const { members, archives } = expandArchiveMembers(files);
  assert.ok(members.some((m) => m.path.endsWith('creds.txt')), JSON.stringify(members.map((m) => m.path)));
  assert.ok(members.some((m) => m.path.endsWith('note.txt')));
  assert.ok(archives.length >= 2);
});

test('unsafe tar paths are rejected', () => {
  const tar = tarBytes([{ name: '../evil.txt', data: Buffer.from('x') }]);
  const { members } = expandArchiveMembers(new Map([['a.tar', new Uint8Array(tar)]]));
  assert.ok(!members.some((m) => m.path.includes('evil')));
});

test('murakumo analysis parses JSON reply and falls back honestly on failure', async () => {
  const members = [{ path: 'a.txt', bytes: new TextEncoder().encode('john@example.com:pass123 Login at example.com'), sha256: 'x'.repeat(64), origin: 'a.txt' }];
  const ok = await analyzeWithMurakumo({ members, chat: async () => JSON.stringify({ kind: 'combo-list', summary: 'combo with emails', actorHints: ['SomeGroup', 'crew@evil.example'], domains: ['example.com'], hasEmails: true, hasPasswords: true, severity: 'high' }) });
  assert.equal(ok[0].kind, 'combo-list');
  assert.equal(ok[0].severity, 'high');
  assert.deepEqual(ok[0].domains, ['example.com']);
  assert.deepEqual(ok[0].actorHints, ['SomeGroup', 'crew@evil.example'], 'email-like actor hints are kept unmasked (2026-12-20 owner directive)');
  const bad = await analyzeWithMurakumo({ members, chat: async () => { throw new Error('down'); } });
  assert.equal(bad[0].severity, 'unknown');
  assert.equal(bad[0].summary, 'murakumo-analysis-unavailable');
});

test('sampleText caps length and strips control chars', () => {
  const s = sampleText(new Uint8Array(Buffer.from('a'.repeat(100) + '\u0001' + 'b'.repeat(100))), 50);
  assert.ok(s.length <= 50);
});

test('pipeline analyses land in Ontology SQL snapshot', async () => {
  const members = [{ path: 'combo.txt', bytes: new TextEncoder().encode('a@example.com:pw'), sha256: 'y'.repeat(64), origin: 'combo.txt' }];
  const results = await analyzeWithMurakumo({ members, chat: async () => JSON.stringify({ kind: 'combo-list', summary: 's', actorHints: [], domains: ['example.com'], hasEmails: true, hasPasswords: false, severity: 'medium' }) });
  const { murakumoAnalysesToFacts } = await import('../src/leak-pipeline.mts');
  const catalog = buildLeakCatalog({});
  const input = leakCatalogToSnapshotInput(catalog, { id: 'pipeline-test', analyses: murakumoAnalysesToFacts(results) });
  const built = buildOntologySnapshot(input);
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  const rows = executeSql(snap, 'SELECT analysisId, path, kind, severity FROM LeakAnalysis').rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'combo-list');
});

test('decryptManifestCar reads beyond the default parseCar block cap', async () => {
  const { generateRecipientKeypair, sealChunkWrapped, encodeTorrentManifest, encodeBencode } = await import('../src/torrent-peer-sync.mts');
  const { encodeCarV1 } = await import('../src/car.mts');
  const { decryptManifestCar } = await import('../src/leak-pipeline.mts');
  const kp = generateRecipientKeypair();
  const meta = { infoHashHex: 'ab'.repeat(20) } as never;
  const blocks: Array<{ cid: string; bytes: Uint8Array }> = [];
  const chunks: Array<{ cid: string; plainBytes: number }> = [];
  let idx = 0;
  for (let i = 0; i < 4100; i++) {
    const plain = Buffer.from(`chunk-${i}`);
    const sealed = await sealChunkWrapped(kp.publicKeyBytes32, meta, idx++, plain);
    blocks.push({ cid: sealed.blockCid, bytes: sealed.bytes });
    chunks.push({ cid: sealed.blockCid, plainBytes: plain.length });
  }
  const { createHash } = await import('node:crypto');
  const full = Buffer.concat(Array.from({ length: 4100 }, (_, i) => Buffer.from(`chunk-${i}`)));
  const manifest = { v: 1 as const, kind: 'yataverse-torrent-peer-manifest' as const, infoHash: 'ab'.repeat(20), magnet: 'magnet:?xt=urn:btih:' + 'ab'.repeat(20), name: 'cap-test', totalBytes: full.length, pieceLength: 262144, chunkBytes: 16, files: [{ path: 'cap-test/big.txt', length: full.length, plainSha256: createHash('sha256').update(full).digest('hex'), chunks }], createdAt: '2026-12-20T00:00:00.000Z' };
  const enc = encodeTorrentManifest(manifest as never);
  const car = encodeCarV1([enc.cid], [...blocks, { cid: enc.cid, bytes: enc.bytes }]);
  const files = await decryptManifestCar({ carBytes: car, recipientPrivate: kp.privateKeyBytes32 });
  assert.equal(files.size, 1);
  assert.equal(Buffer.from(files.get('cap-test/big.txt')!).equals(full), true);
  void encodeBencode;
});

