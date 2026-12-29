import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  snapshotKeyStatus,
  loadOrCreateSnapshotPageKey,
  loadSnapshotPageKey,
  loadOrCreateRunnerKeypair,
  wrapSnapshotKeyForRunner,
  unwrapSnapshotKeyWithRunner,
} from '../src/snapshot-keys.mts';
import {
  B2DecryptAdapterError,
  fetchAndOpenWrappedChunkFromB2,
  headB2PackBytes,
  openB2PrivateSnapshot,
} from '../src/b2-decrypt-adapter.mts';
import {
  generateRecipientKeypair,
  sealChunkWrapped,
  type TorrentMeta,
} from '../src/torrent-peer-sync.mts';
import {
  CidLink,
  ExactF64,
  encodeRawBlock,
  encodeUtf8,
  sealPrivateSnapshotV2,
  executePrivateSnapshotV2Sql,
} from '../src/snapshot-v2/index.mts';
import type { EntityRecord, EdgeRecord } from '../src/snapshot-v2/index.mts';

function tempConfigDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yv-snapshot-keys-'));
}

test('snapshot page key generates once, refuses loose files, and fingerprints without leaking', () => {
  const dir = tempConfigDir();
  const env = { ...process.env, YATAVERSE_CONFIG_DIR: dir } as NodeJS.ProcessEnv;
  const before = snapshotKeyStatus(env);
  assert.equal(before.snapshotPageKeyPresent, false);
  const key1 = loadOrCreateSnapshotPageKey(env);
  assert.equal(key1.length, 32);
  const key2 = loadSnapshotPageKey(env);
  assert.deepEqual(Buffer.from(key2), Buffer.from(key1));
  const after = snapshotKeyStatus(env);
  assert.equal(after.snapshotPageKeyPresent, true);
  assert.match(after.snapshotPageKeyFingerprint ?? '', /^sha256:[0-9a-f]{16}$/);
  assert.equal(JSON.stringify(after).includes(Buffer.from(key1).toString('hex')), false);
  const file = path.join(dir, 'snapshot-page-key.hex');
  fs.chmodSync(file, 0o644);
  assert.throws(() => loadSnapshotPageKey(env), /snapshot-key-file-permissions/);
});

test('wrapped page key round-trips only with the runner private key', () => {
  const dir = tempConfigDir();
  const env = { ...process.env, YATAVERSE_CONFIG_DIR: dir } as NodeJS.ProcessEnv;
  const pageKey = loadOrCreateSnapshotPageKey(env);
  const runner = loadOrCreateRunnerKeypair(env);
  const runnerAgain = loadOrCreateRunnerKeypair(env);
  assert.deepEqual(Buffer.from(runnerAgain.publicKeyBytes32), Buffer.from(runner.publicKeyBytes32));
  const envelope = wrapSnapshotKeyForRunner(pageKey, runner.publicKeyBytes32);
  assert.equal(envelope.schema, 'yataverse.snapshot-v2.wrapped-page-key/v1');
  assert.equal(envelope.sealedPageKey.includes(Buffer.from(pageKey).toString('hex')), false);
  const opened = unwrapSnapshotKeyWithRunner(envelope, runner.privateKeyBytes32);
  assert.deepEqual(Buffer.from(opened), Buffer.from(pageKey));
  const other = generateRecipientKeypair();
  assert.throws(() => unwrapSnapshotKeyWithRunner(envelope, other.privateKeyBytes32), /wrapped-key/);
});

function fakeB2Fetch(objects: Map<string, Uint8Array>): typeof fetch {
  const handler = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const pathname = new URL(url).pathname;
    const decoded = decodeURIComponent(pathname);
    const marker = '/yataverse-blocks/';
    const at = decoded.indexOf(marker);
    const key = at >= 0 ? decoded.slice(at + marker.length) : decoded;
    const bytes = objects.get(key);
    if (!bytes) return new Response('not found', { status: 404 });
    if (method === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'content-length': String(bytes.length) } });
    }
    const rangeHeader = new Headers(init?.headers as HeadersInit | undefined).get('range')
      ?? (input instanceof Request ? input.headers.get('range') : null);
    if (rangeHeader) {
      const m = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader.trim());
      if (m) {
        const start = Number(m[1]);
        const end = Number(m[2]);
        const slice = bytes.subarray(start, end + 1);
        return new Response(slice as BodyInit, {
          status: 206,
          headers: {
            'content-range': 'bytes ' + start + '-' + end + '/' + bytes.length,
            'content-length': String(slice.length),
          },
        });
      }
    }
    return new Response(bytes as BodyInit, { status: 200 });
  };
  return handler as unknown as typeof fetch;
}

test('B2 decrypt adapter opens a private pack by range and runs SQL lazily', async () => {
  const pageKey = crypto.randomBytes(32);
  const schemaCid = new CidLink(encodeRawBlock(encodeUtf8('leak-test-schema')).cid, ':cid/ontology');
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8('leak-src')).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  for (let i = 1; i <= 24; i++) {
    entities.push({
      eid: BigInt(i),
      entityClass: ':leak/ExpandedMember',
      name: 'member-' + i + '.txt',
      domain: 'leak',
      relPath: 'leak/member-' + i + '.txt',
      byteSize: BigInt(i * 100),
      lineCount: BigInt(i),
      symbolCount: 0n,
      exportCount: 0n,
      commentRatio: ExactF64.fromNumber(0),
      isPureForm: false,
      hasExports: false,
      sourceCid: srcCid,
      txEpoch: 1n,
    });
    if (i > 1) edges.push({ srcEid: 1n, relKind: ':leak/from-torrent', dstEid: BigInt(i) });
  }
  const sealed = await sealPrivateSnapshotV2({
    keyBytes32: pageKey,
    snapshotEpoch: 7n,
    oacSchemaCid: schemaCid,
    entities,
    edges,
  });
  const objects = new Map<string, Uint8Array>();
  objects.set('ipld/snapshot-v2-private-packs/' + sealed.manifestCid, sealed.carv2.archiveBytes);
  const fetchFn = fakeB2Fetch(objects);
  const b2 = {
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
    bucket: 'yataverse-blocks',
    prefix: 'ipld/',
    keyId: 'test-key-id',
    secret: 'test-secret',
    region: 'us-west-004',
  };
  const packBytes = await headB2PackBytes({ packCid: sealed.manifestCid }, { pageKeyBytes32: pageKey, b2, fetchFn });
  assert.equal(packBytes, sealed.carv2.archiveBytes.length);
  const handle = await openB2PrivateSnapshot({ packCid: sealed.manifestCid }, { pageKeyBytes32: pageKey, b2, fetchFn });
  assert.equal(handle.manifestCid, sealed.manifestCid);
  const point = await handle.reader.pointLookup(3n);
  assert.equal(point?.entity.name, 'member-3.txt');
  const stats = handle.stats();
  assert.ok(stats.pagesDecrypted >= 1);
  assert.ok(stats.encryptedBlocksFetched >= 1);
  const sqlResult = await handle.executeSql('SELECT eid, name, class FROM expanded_member ORDER BY eid LIMIT 5');
  assert.ok(sqlResult);
  const direct = await executePrivateSnapshotV2Sql(
    sealed.carv2.archiveBytes, pageKey,
    'SELECT COUNT(*) AS n FROM expanded_member');
  assert.ok(direct);
  const wrongHandle = await openB2PrivateSnapshot(
    { packCid: sealed.manifestCid },
    { pageKeyBytes32: crypto.randomBytes(32), b2, fetchFn },
  );
  await assert.rejects(wrongHandle.reader.pointLookup(3n));
});

test('B2 transport chunk fetch decrypts wrapped chunks and rejects wrong keys', async () => {
  const recipient = generateRecipientKeypair();
  const meta = { infoHashHex: 'ab'.repeat(20) } as TorrentMeta;
  const plain = Buffer.from('wrapped transport secret');
  const sealed = await sealChunkWrapped(recipient.publicKeyBytes32, meta, 3, plain);
  const objects = new Map<string, Uint8Array>();
  objects.set('ipld/' + sealed.blockCid, sealed.bytes);
  const fetchFn = fakeB2Fetch(objects);
  const b2 = {
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
    bucket: 'yataverse-blocks',
    prefix: 'ipld/',
    keyId: 'test-key-id',
    secret: 'test-secret',
    region: 'us-west-004',
  };
  const opened = await fetchAndOpenWrappedChunkFromB2(sealed.blockCid, {
    recipientPrivateKeyBytes32: recipient.privateKeyBytes32, b2, fetchFn,
  });
  assert.deepEqual(Buffer.from(opened), plain);
  const other = generateRecipientKeypair();
  await assert.rejects(fetchAndOpenWrappedChunkFromB2(sealed.blockCid, {
    recipientPrivateKeyBytes32: other.privateKeyBytes32, b2, fetchFn,
  }));
});

test('B2 decrypt adapter enforces pack CID pinning and endpoint/SSRF/bucket/prefix guards', async () => {
  const pageKey = crypto.randomBytes(32);
  const schemaCid = new CidLink(encodeRawBlock(encodeUtf8('pin-test-schema')).cid, ':cid/ontology');
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8('pin-src')).cid, ':cid/source-form');
  const mkEntity = (name: string): EntityRecord => ({
    eid: 1n,
    entityClass: ':leak/ExpandedMember',
    name,
    domain: 'leak',
    relPath: `leak/${name}`,
    byteSize: 10n,
    lineCount: 1n,
    symbolCount: 0n,
    exportCount: 0n,
    commentRatio: ExactF64.fromNumber(0),
    isPureForm: false,
    hasExports: false,
    sourceCid: srcCid,
    txEpoch: 1n,
  });
  // Pick two distinct packs with identical CARv2 byte length so mid-session substitution bypasses size checks.
  let packA = await sealPrivateSnapshotV2({ keyBytes32: pageKey, snapshotEpoch: 1n, oacSchemaCid: schemaCid, entities: [mkEntity('c.txt')], edges: [] });
  let packB = await sealPrivateSnapshotV2({ keyBytes32: pageKey, snapshotEpoch: 1n, oacSchemaCid: schemaCid, entities: [mkEntity('d.txt')], edges: [] });
  for (let i = 0; i < 8 && packA.carv2.archiveBytes.length !== packB.carv2.archiveBytes.length; i++) {
    packB = await sealPrivateSnapshotV2({ keyBytes32: pageKey, snapshotEpoch: 1n, oacSchemaCid: schemaCid, entities: [mkEntity(`p${i}.tx`)], edges: [] });
  }
  assert.notEqual(packA.manifestCid, packB.manifestCid);
  assert.equal(packA.carv2.archiveBytes.length, packB.carv2.archiveBytes.length);

  const b2 = {
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
    bucket: 'yataverse-blocks',
    prefix: 'ipld/',
    keyId: 'test-key-id',
    secret: 'test-secret',
    region: 'us-west-004',
  };

  // Serve packB bytes under packA's object key -> b2-pack-cid-mismatch.
  const subObjects = new Map<string, Uint8Array>();
  subObjects.set(`ipld/snapshot-v2-private-packs/${packA.manifestCid}`, packB.carv2.archiveBytes);
  await assert.rejects(
    () => openB2PrivateSnapshot({ packCid: packA.manifestCid }, { pageKeyBytes32: pageKey, b2, fetchFn: fakeB2Fetch(subObjects) }),
    (e: unknown) => e instanceof B2DecryptAdapterError && e.code === 'b2-pack-cid-mismatch',
  );

  // Mid-session swap between open and executeSql -> b2-pack-cid-mismatch.
  const liveObjects = new Map<string, Uint8Array>();
  liveObjects.set(`ipld/snapshot-v2-private-packs/${packA.manifestCid}`, packA.carv2.archiveBytes);
  const handle = await openB2PrivateSnapshot(
    { packCid: packA.manifestCid, packBytes: packA.carv2.archiveBytes.length },
    { pageKeyBytes32: pageKey, b2, fetchFn: fakeB2Fetch(liveObjects) },
  );
  liveObjects.set(`ipld/snapshot-v2-private-packs/${packA.manifestCid}`, packB.carv2.archiveBytes);
  await assert.rejects(
    () => handle.executeSql('SELECT COUNT(*) AS n FROM expanded_member'),
    (e: unknown) => e instanceof B2DecryptAdapterError && e.code === 'b2-pack-cid-mismatch',
  );

  // Endpoint / SSRF / bucket / prefix guards.
  for (const bad of [
    { ...b2, endpoint: 'http://s3.us-west-004.backblazeb2.com' },
    { ...b2, endpoint: 'https://user:pass@s3.us-west-004.backblazeb2.com' },
    { ...b2, endpoint: 'https://acct.r2.cloudflarestorage.com' },
    { ...b2, endpoint: 'https://s3.gftd.example' },
    { ...b2, endpoint: 'https://[::ffff:127.0.0.1]' },
    { ...b2, endpoint: 'https://100.82.98.110' },
    { ...b2, endpoint: 'https://evil.example' },
    { ...b2, bucket: 'BAD_BUCKET!' },
    { ...b2, prefix: '../escape/' },
  ]) {
    await assert.rejects(
      () => headB2PackBytes({ packCid: packA.manifestCid }, { pageKeyBytes32: pageKey, b2: bad, fetchFn: fakeB2Fetch(liveObjects) }),
      (e: unknown) => e instanceof B2DecryptAdapterError && (e.code === 'b2-endpoint-forbidden' || e.code === 'b2-endpoint-invalid'),
    );
  }
});
