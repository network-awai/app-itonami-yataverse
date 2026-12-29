import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createLanNodeServer } from '../src/lan-node.mts';
import { loadFleetConfig, type FleetConfig } from '../src/fleet-storage.mts';
import { encodeCarV1, parseCar } from '../src/car.mts';
import {
  decodeBencode,
  encodeBencode,
  fetchPieceFromWebSeeds,
  generateRecipientKeypair,
  isWrappedSealedChunk,
  neededPieceIndexes,
  openSealedChunkWrapped,
  parseMagnet,
  parseTorrent,
  readTorrentFromFleetBlocks,
  sealChunk,
  sealChunkWrapped,
  openSealedChunk,
  syncTorrentToYataverse,
  verifyPiece,
  type TorrentDownloader,
  type TorrentMeta,
} from '../src/torrent-peer-sync.mts';

const TOKEN = 'yv_torrent_peer_test_token_1234567890';
const GIB = 1024 ** 3;
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest();
const key = crypto.randomBytes(32);

function makeTorrent(files: Array<{ path: string[]; data: Buffer }>, pieceLength = 64 * 1024) {
  const total = Buffer.concat(files.map((f) => f.data));
  const pieces: Buffer[] = [];
  for (let i = 0; i < total.length; i += pieceLength) pieces.push(sha1(total.subarray(i, i + pieceLength)));
  const name = 'leak-sample';
  const info = new Map<string | Uint8Array, any>([
    [new TextEncoder().encode('name'), new TextEncoder().encode(name)],
    ['piece length', BigInt(pieceLength)],
    ['pieces', Buffer.concat(pieces)],
    ['files', files.map((f) => new Map<string | Uint8Array, any>([
      ['length', BigInt(f.data.length)],
      ['path', f.path.map((p) => new TextEncoder().encode(p))],
    ]))],
  ]);
  const root = new Map<string | Uint8Array, any>([
    ['announce', new TextEncoder().encode('https://tracker.example/announce')],
    ['url-list', [new TextEncoder().encode('https://seed.example/files/')]],
    ['info', info],
  ]);
  return { bytes: encodeBencode(root as any), total, name, pieceLength };
}

test('bencode roundtrip, magnet v1 parsing, and v2 rejection', () => {
  const value = new Map<string | Uint8Array, any>([
    ['a', 42n],
    ['b', [new TextEncoder().encode('x'), -7n]],
  ]);
  const decoded = decodeBencode(encodeBencode(value as any)) as Map<Uint8Array, any>;
  const byText = new Map([...decoded.entries()].map(([k, v]) => [new TextDecoder().decode(k), v]));
  assert.equal(byText.get('a'), 42n);
  const ih = 'a'.repeat(40);
  const parsed = parseMagnet(`magnet:?xt=urn:btih:${'A'.repeat(32)}&tr=https://tracker.example/announce`);
  assert.equal(parsed.infoHash.length, 20);
  assert.equal(parseMagnet(`magnet:?xt=urn:btih:${ih}`).infoHashHex ?? Buffer.from(parseMagnet(`magnet:?xt=urn:btih:${ih}`).infoHash).toString('hex'), ih);
  assert.throws(() => parseMagnet('magnet:?xt=urn:btmh:abc'), /magnet-unsupported/);
});

test('magnet sync fails closed without metadata exchange (no BEP9)', async () => {
  await assert.rejects(
    () => syncTorrentToYataverse({ magnetOrPath: `magnet:?xt=urn:btih:${'ab'.repeat(20)}` }),
    /torrent-metadata-unavailable/,
  );
});

test('torrent parsing verifies piece hashes and rejects count drift', () => {
  const a = Buffer.alloc(70 * 1024, 7);
  const b = Buffer.from('second file');
  const { bytes, total } = makeTorrent([{ path: ['a.bin'], data: a }, { path: ['sub', 'b.txt'], data: b }], 64 * 1024);
  const meta = parseTorrent(bytes);
  assert.equal(meta.files.length, 2);
  assert.equal(meta.totalLength, total.length);
  assert.equal(meta.pieces.length, Math.ceil(total.length / meta.pieceLength));
  assert.deepEqual(meta.webSeeds, ['https://seed.example/files/']);
  assert.equal(verifyPiece(meta, 0, total.subarray(0, meta.pieceLength)), true);
  assert.equal(verifyPiece(meta, 0, Buffer.alloc(meta.pieceLength)), false);
  const corrupt = Buffer.from(bytes);
  corrupt[corrupt.length - 1] = corrupt[corrupt.length - 1]! ^ 1;
  assert.throws(() => parseTorrent(corrupt));
});

test('needed pieces and webseed fetch cover only the selected file range', async () => {
  const a = Buffer.alloc(70 * 1024, 7);
  const b = Buffer.from('second file');
  const { bytes, total } = makeTorrent([{ path: ['a.bin'], data: a }, { path: ['sub', 'b.txt'], data: b }], 64 * 1024);
  const meta = parseTorrent(bytes);
  assert.deepEqual(neededPieceIndexes(meta, ['leak-sample/sub/b.txt']), [1]);
  const seen: string[] = [];
  const fetchFn = async (url: string | URL, init?: RequestInit) => {
    seen.push(String(url));
    const range = String((init?.headers as Record<string, string>)?.Range ?? '');
    const m = /bytes=(\d+)-(\d+)/.exec(range);
    assert.ok(m, range);
    const start = Number(m[1]);
    const end = Number(m[2]);
    const base = String(url).includes('/leak-sample/sub/b.txt') ? 70 * 1024 : 0;
    const body = total.subarray(base + start, base + end + 1);
    return new Response(body, { status: 206 });
  };
  const piece = await fetchPieceFromWebSeeds(meta, 1, { fetchFn: fetchFn as typeof fetch });
  assert.ok(piece);
  assert.equal(verifyPiece(meta, 1, piece!), true);
  assert.equal(seen.length, 2);
  assert.match(seen[1]!, /seed\.example\/files\/leak-sample\/sub\/b\.txt$/);
});

test('sealed chunks roundtrip and fail closed on wrong key or tamper', async () => {
  const meta = { infoHashHex: 'ab'.repeat(20) } as TorrentMeta;
  const plain = Buffer.from('secret chunk bytes');
  const sealed = await sealChunk(key, meta, 3, plain);
  assert.equal(new TextDecoder('latin1').decode(sealed.bytes).includes('secret chunk'), false);
  assert.deepEqual(Buffer.from(await openSealedChunk(key, sealed.bytes, sealed.blockCid)), plain);
  const wrong = crypto.randomBytes(32);
  await assert.rejects(openSealedChunk(wrong, sealed.bytes, sealed.blockCid), /auth-failed/);
  const tampered = Buffer.from(sealed.bytes);
  tampered[tampered.length - 1] ^= 1;
  await assert.rejects(openSealedChunk(key, tampered, sealed.blockCid), /cid-mismatch/);
});

test('wrapped chunks seal to a public key and open only with the private key', async () => {
  const meta = { infoHashHex: 'cd'.repeat(20) } as TorrentMeta;
  const recipient = generateRecipientKeypair();
  const plain = Buffer.from('container sealed secret');
  const sealed = await sealChunkWrapped(recipient.publicKeyBytes32, meta, 7, plain);
  assert.equal(isWrappedSealedChunk(sealed.bytes), true);
  assert.equal(new TextDecoder('latin1').decode(sealed.bytes).includes('container sealed'), false);
  assert.deepEqual(Buffer.from(await openSealedChunkWrapped(recipient.privateKeyBytes32, sealed.bytes, sealed.blockCid)), plain);
  const other = generateRecipientKeypair();
  await assert.rejects(openSealedChunkWrapped(other.privateKeyBytes32, sealed.bytes, sealed.blockCid));
  const legacy = await sealChunk(key, meta, 7, plain);
  assert.equal(isWrappedSealedChunk(legacy.bytes), false);
  assert.deepEqual(Buffer.from(await openSealedChunk(key, legacy.bytes, legacy.blockCid)), plain);
});

test('sync seals selected files, replicates ciphertext to LAN CAS, and reads back without plaintext blocks', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'yv-torrent-peer-'));
  const tokenFile = path.join(root, 'fleet.token');
  await fsp.writeFile(tokenFile, TOKEN + '\n', { mode: 0o600 });
  const statfs = { bsize: 4096, blocks: Math.floor((250 * GIB) / 4096), bavail: Math.floor((180 * GIB) / 4096) };
  const sys = () => ({ ramTotalGb: 16, ramWiredGb: 9.5, ramSwapUsedMb: 128, cpuCores: 10, load1m: 1 });
  const n1 = await createLanNodeServer({ nodeId: 'vault-1', role: 'tier1-vault', bind: '127.0.0.1', port: 0, dataDir: path.join(root, 'n1'), allowInternalDisk: true, tokenFile, quotaGib: 50, safetyFloorGib: 25, statfsOverride: () => statfs, systemMetricsOverride: sys });
  const n2 = await createLanNodeServer({ nodeId: 'mini-a', role: 'tier2-replica', bind: '127.0.0.1', port: 0, dataDir: path.join(root, 'n2'), allowInternalDisk: true, tokenFile, quotaGib: 50, safetyFloorGib: 25, statfsOverride: () => statfs, systemMetricsOverride: sys });
  try {
    const config: FleetConfig = {
      tokenFile,
      nodes: [
        { id: 'vault-1', sshHost: 'vault-1', lanIp: '127.0.0.1', port: n1.port, role: 'tier1-vault', quotaGib: 50, safetyFloorGib: 25, enabled: true },
        { id: 'mini-a', sshHost: 'mini-a', lanIp: '127.0.0.1', port: n2.port, role: 'tier2-replica', quotaGib: 50, safetyFloorGib: 25, enabled: true },
      ],
    };
    const wanted = Buffer.from('mail@example.com:password\n');
    const skipped = Buffer.from('do not seal this file');
    const { bytes } = makeTorrent([{ path: ['mail.txt'], data: wanted }, { path: ['skip.txt'], data: skipped }], 64 * 1024);
    const fakeDownloader: TorrentDownloader = {
      async download(meta) {
        return {
          files: new Map(meta.files.map((f) => [f.path, f.path.endsWith('mail.txt') ? wanted : skipped])),
          peersUsed: 1,
        };
      },
    };
    const pinnedCars: Uint8Array[] = [];
    const result = await syncTorrentToYataverse({
      torrentBytes: bytes,
      selectPaths: ['leak-sample/mail.txt'],
      chunkBytes: 64 * 1024,
      rf: 2,
      fleetConfig: config,
      fleetConfigDir: root,
      keyBytes32: key,
      downloader: fakeDownloader,
      pinClient: {
        async putCar(carBytes) {
          pinnedCars.push(new Uint8Array(carBytes));
          const car = parseCar(carBytes);
          return { roots: car.roots };
        },
      },
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.lanNodeIds, ['vault-1', 'mini-a']);
    assert.equal(result.lanReceipts, result.blocks * 2);
    assert.equal(result.pin?.roots[0], result.manifestCid);
    assert.equal(pinnedCars.length, 1);
    const car = parseCar(pinnedCars[0]!);
    const allBytes = Buffer.concat(car.blocks.map((b) => Buffer.from(b.bytes)));
    assert.equal(allBytes.includes(Buffer.from('mail@example.com')), false, 'plaintext must not be in any pinned block');
    assert.equal(allBytes.includes(Buffer.from('do not seal')), false);
    const blocks = new Map(car.blocks.map((b) => [b.cid, b.bytes]));
    const manifestBytes = blocks.get(result.manifestCid)!;
    const readBack = await readTorrentFromFleetBlocks({ manifestBytes, blocks, keyBytes32: key });
    assert.deepEqual(Buffer.from(readBack.get('leak-sample/mail.txt')!), wanted);
    assert.equal(readBack.has('leak-sample/skip.txt'), false);
  } finally {
    await n1.close();
    await n2.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});
