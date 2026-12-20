import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CODEC_DAG_CBOR,
  cidFor,
  cidToBytes,
  parseCid,
  rawCid,
  verifyBlock,
} from '../src/cid.mts';
import { encodeCarV1, parseCar } from '../src/car.mts';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import {
  KIND,
  STATE,
  STORE_CLASS,
  blockSetDigest,
  envelopeFromJson,
  rootsCommitment,
  verifyReceipt,
} from '../src/receipt.mts';
import {
  createLanNodeServer,
  validateBindAddress,
  validateNodeDataDir,
  type PublishedNodeKeySet,
} from '../src/lan-node.mts';

const TOKEN = 'yv_lan_test_token_0123456789abcdef';
const GIB = 1024 ** 3;

async function makeTempDir(prefix: string): Promise<string> {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

test('bind validation refuses wildcard addresses without explicit allowWildcard', () => {
  assert.equal(validateBindAddress('127.0.0.1'), '127.0.0.1');
  assert.equal(validateBindAddress('10.10.10.21'), '10.10.10.21');
  assert.throws(() => validateBindAddress('0.0.0.0'), /wildcard/i);
  assert.throws(() => validateBindAddress('::'), /wildcard/i);
  assert.equal(validateBindAddress('0.0.0.0', true), '0.0.0.0');
});

test('validateNodeDataDir fails closed on unmounted /Volumes path', () => {
  const unmounted = `/Volumes/nonexistent-yataverse-vol-${crypto.randomBytes(6).toString('hex')}/store`;
  assert.throws(
    () => validateNodeDataDir(unmounted, true),
    /volume is not mounted/i,
  );
  assert.throws(
    () => validateNodeDataDir(unmounted, false),
    /volume is not mounted/i,
  );
});

test('validateNodeDataDir works on non-darwin (linux) without /sbin/mount and still fails closed on unmounted /Volumes', () => {
  // Normal Linux path returns local VolumeInfo without invoking macOS /sbin/mount
  const localVol = validateNodeDataDir('/tmp/yataverse-lan-test', false, {
    platform: 'linux',
    mountsText: '/dev/sda1 / ext4 rw,relatime 0 0\n',
  });
  assert.deepEqual(localVol, {
    mountPoint: '/',
    fsType: 'local',
    device: 'local',
    diskImage: false,
  });

  // Unmounted /Volumes path fails closed on Linux
  assert.throws(
    () =>
      validateNodeDataDir('/Volumes/missing-drive/blocks', true, {
        platform: 'linux',
        mountsText: '/dev/sda1 / ext4 rw,relatime 0 0\n',
      }),
    /volume is not mounted/i,
  );

  // Mounted /Volumes path in /proc/mounts succeeds with mount metadata
  const mountedVol = validateNodeDataDir('/Volumes/Extreme SSD/yataverse', false, {
    platform: 'linux',
    mountsText: '/dev/sdb1 /Volumes/Extreme\\040SSD ext4 rw,relatime 0 0\n',
  });
  assert.deepEqual(mountedVol, {
    mountPoint: '/Volumes/Extreme SSD',
    fsType: 'ext4',
    device: '/dev/sdb1',
    diskImage: false,
  });
});

test('lan-node PUT/GET/HEAD/DELETE, Ed25519 receipt verification, auth 401, bitrot detection, CAR, scrub', async () => {
  const root = await makeTempDir('yv-lan-node-');
  const dataDir = path.join(root, 'store');
  const tokenFile = path.join(root, 'token');
  await fsp.writeFile(tokenFile, TOKEN + '\n', { mode: 0o600 });

  const node = await createLanNodeServer({
    nodeId: 'test-mini-1',
    role: 'tier1-vault',
    bind: '127.0.0.1',
    port: 0,
    dataDir,
    allowInternalDisk: true,
    tokenFile,
    quotaGib: 1,
    safetyFloorGib: 0.001,
    statfsOverride: () => ({ bsize: 4096, blocks: Math.floor((200 * GIB) / 4096), bavail: Math.floor((100 * GIB) / 4096) }),
    systemMetricsOverride: () => ({
      ramTotalGb: 16,
      ramWiredGb: 9.5,
      ramSwapUsedMb: 128,
      cpuCores: 10,
      load1m: 1.25,
    }),
  });

  try {
    // 1. Unauthenticated healthz & key discovery
    const health = await (await fetch(`${node.url}/healthz`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.nodeId, 'test-mini-1');
    assert.equal(health.role, 'tier1-vault');
    assert.equal(health.ready, true);

    const keySet = (await (
      await fetch(`${node.url}/.well-known/yataverse-node-key.json`)
    ).json()) as PublishedNodeKeySet;
    assert.equal(keySet.keys.length, 1);
    assert.equal(keySet.keys[0].kty, 'OKP');
    assert.equal(keySet.keys[0].crv, 'Ed25519');
    assert.equal(keySet.keys[0].nodeId, 'test-mini-1');
    assert.equal((keySet.keys[0] as Record<string, unknown>).d, undefined, 'never leak private key d');
    assert.deepEqual(keySet.keys[0].use, ['provider-receipt']);

    // Key file permissions must be 0600
    const keyStat = await fsp.stat(path.join(root, 'node-key.json'));
    assert.equal(keyStat.mode & 0o777, 0o600);

    // 2. Auth enforcement (401 without or with bad bearer)
    assert.equal((await fetch(`${node.url}/metrics`)).status, 401);
    assert.equal(
      (await fetch(`${node.url}/metrics`, { headers: { authorization: 'Bearer wrong-token' } })).status,
      401,
    );
    assert.equal((await fetch(`${node.url}/blocks`)).status, 401);

    const authHeaders = { authorization: `Bearer ${TOKEN}` };

    // 3. Metrics check
    const metrics = await (await fetch(`${node.url}/metrics`, { headers: authHeaders })).json();
    assert.equal(metrics.ok, true);
    assert.equal(metrics.nodeId, 'test-mini-1');
    assert.equal(metrics.acceptingWrites, true);
    assert.equal(metrics.ramTotalGb, 16);
    assert.equal(metrics.ramWiredGb, 9.5);
    assert.equal(metrics.ramSwapUsedMb, 128);
    assert.equal(metrics.blockCount, 0);

    // 4. PUT /ipfs/<cid> + Ed25519 receipt verification
    const payload = Buffer.from('hello yataverse lan bytes plane');
    const cid = rawCid(payload);

    // Reject digest mismatch -> 400
    const badPut = await fetch(`${node.url}/ipfs/${cid}`, {
      method: 'PUT',
      headers: authHeaders,
      body: Buffer.from('tampered bytes'),
    });
    assert.equal(badPut.status, 400);

    // Valid PUT -> 200 with verified provider-node receipt
    const putRes = await fetch(`${node.url}/ipfs/${cid}`, {
      method: 'PUT',
      headers: authHeaders,
      body: payload,
    });
    assert.equal(putRes.status, 200);
    const putJson = await putRes.json();
    assert.equal(putJson.ok, true);
    assert.equal(putJson.cid, cid);
    assert.equal(putJson.size, payload.length);

    const env = envelopeFromJson(putJson.receipt);
    const verified = await verifyReceipt(env, keySet, {
      kind: KIND.block,
      subject: cidToBytes(cid)!,
      contentDigest: parseCid(cid)!.digest,
      size: payload.length,
    });
    assert.equal(verified.state, STATE.localDurableReadback);
    assert.equal(verified.storeClass, STORE_CLASS.providerNode);

    // 5. HEAD & GET /ipfs/<cid>
    const headRes = await fetch(`${node.url}/ipfs/${cid}`, { method: 'HEAD', headers: authHeaders });
    assert.equal(headRes.status, 200);
    assert.equal(Number(headRes.headers.get('content-length')), payload.length);

    const getRes = await fetch(`${node.url}/ipfs/${cid}`, { headers: authHeaders });
    assert.equal(getRes.status, 200);
    const gotBytes = new Uint8Array(await getRes.arrayBuffer());
    assert.deepEqual(Buffer.from(gotBytes), payload);
    assert.equal(verifyBlock(cid, gotBytes), true);

    // 6. POST /car & GET /car/<rootCid>
    const leafA = Buffer.from('chunk-alpha');
    const leafB = Buffer.from('chunk-beta');
    const cidA = rawCid(leafA);
    const cidB = rawCid(leafB);
    const rootBytes = encodeDagCbor({
      v: 1,
      links: [{ cid: cidToBytes(cidA)! }, { cid: cidToBytes(cidB)! }],
    });
    const rootCid = cidFor(rootBytes, CODEC_DAG_CBOR);
    const carBytes = encodeCarV1(
      [rootCid],
      [
        { cid: rootCid, bytes: rootBytes },
        { cid: cidA, bytes: leafA },
        { cid: cidB, bytes: leafB },
      ],
    );

    const carPostRes = await fetch(`${node.url}/car`, {
      method: 'POST',
      headers: { ...authHeaders, 'content-type': 'application/vnd.ipld.car' },
      body: carBytes,
    });
    assert.equal(carPostRes.status, 200);
    const carPostJson = await carPostRes.json();
    assert.equal(carPostJson.ok, true);
    assert.equal(carPostJson.blockCount, 3);
    assert.deepEqual(carPostJson.roots, [rootCid]);

    const carEnv = envelopeFromJson(carPostJson.receipt);
    await verifyReceipt(carEnv, keySet, {
      kind: KIND.car,
      subject: rootsCommitment([rootCid]),
      contentDigest: blockSetDigest([rootCid, cidA, cidB]),
      size: rootBytes.length + leafA.length + leafB.length,
    });

    const carGetRes = await fetch(`${node.url}/car/${rootCid}`, { headers: authHeaders });
    assert.equal(carGetRes.status, 200);
    const parsedOutCar = parseCar(new Uint8Array(await carGetRes.arrayBuffer()));
    assert.deepEqual(parsedOutCar.roots, [rootCid]);
    assert.equal(parsedOutCar.blocks.length, 3);

    // 7. GET /blocks pagination
    const blocksPage1 = await (
      await fetch(`${node.url}/blocks?cursor=0&limit=2`, { headers: authHeaders })
    ).json();
    assert.equal(blocksPage1.total, 4);
    assert.equal(blocksPage1.blocks.length, 2);
    assert.equal(blocksPage1.nextCursor, 2);
    const blocksPage2 = await (
      await fetch(`${node.url}/blocks?cursor=2&limit=10`, { headers: authHeaders })
    ).json();
    assert.equal(blocksPage2.blocks.length, 2);
    assert.equal(blocksPage2.nextCursor, null);

    // 8. POST /scrub (clean)
    const scrubClean = await (
      await fetch(`${node.url}/scrub`, { method: 'POST', headers: authHeaders })
    ).json();
    assert.equal(scrubClean.ok, true);
    assert.equal(scrubClean.checked, 4);
    assert.equal(scrubClean.okCount, 4);
    assert.equal(scrubClean.corrupted.length, 0);

    // 9. Bitrot detection on GET & POST /scrub
    const blockPath = path.join(dataDir, 'blocks', cid.slice(0, 4), `${cid}.blk`);
    const diskBytes = await fsp.readFile(blockPath);
    diskBytes[0] ^= 0xff;
    await fsp.writeFile(blockPath, diskBytes);

    const rotGet = await fetch(`${node.url}/ipfs/${cid}`, { headers: authHeaders });
    assert.equal(rotGet.status, 500);
    const rotBody = await rotGet.json();
    assert.equal(rotBody.error, 'bitrot-detected');

    const scrubRot = await (
      await fetch(`${node.url}/scrub`, { method: 'POST', headers: authHeaders })
    ).json();
    assert.equal(scrubRot.corrupted.length, 1);
    assert.equal(scrubRot.corrupted[0].cid, cid);

    // 10. DELETE /ipfs/<cid>
    const delRes = await fetch(`${node.url}/ipfs/${cid}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delRes.status, 200);
    const delJson = await delRes.json();
    assert.equal(delJson.deleted, true);
    assert.equal(fs.existsSync(blockPath), false);
    assert.equal(
      (await fetch(`${node.url}/ipfs/${cid}`, { headers: authHeaders })).status,
      404,
    );
  } finally {
    await node.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('lan-node fails closed with 507 on safety floor breach and quota breach', async () => {
  const root = await makeTempDir('yv-lan-507-');
  const dataDirFloor = path.join(root, 'floor-store');
  const dataDirQuota = path.join(root, 'quota-store');
  const authHeaders = { authorization: `Bearer ${TOKEN}` };

  // Safety floor 25 GiB, simulated free 20 GiB -> 507
  const floorNode = await createLanNodeServer({
    nodeId: 'low-disk-mini',
    role: 'tier2-replica',
    bind: '127.0.0.1',
    port: 0,
    dataDir: dataDirFloor,
    allowInternalDisk: true,
    token: TOKEN,
    quotaGib: 50,
    safetyFloorGib: 25,
    statfsOverride: () => ({
      bsize: 4096,
      blocks: Math.floor((100 * GIB) / 4096),
      bavail: Math.floor((20 * GIB) / 4096),
    }),
  });

  // Tiny quota (100 bytes), plenty of disk -> 507 quota-exceeded
  const quotaNode = await createLanNodeServer({
    nodeId: 'tiny-quota-mini',
    role: 'tier2-replica',
    bind: '127.0.0.1',
    port: 0,
    dataDir: dataDirQuota,
    allowInternalDisk: true,
    token: TOKEN,
    quotaGib: 100 / GIB,
    safetyFloorGib: 1,
    statfsOverride: () => ({
      bsize: 4096,
      blocks: Math.floor((100 * GIB) / 4096),
      bavail: Math.floor((80 * GIB) / 4096),
    }),
  });

  try {
    const mFloor = await (await fetch(`${floorNode.url}/metrics`, { headers: authHeaders })).json();
    assert.equal(mFloor.acceptingWrites, false);

    const payload = Buffer.alloc(512, 0x42);
    const cid = rawCid(payload);

    const r1 = await fetch(`${floorNode.url}/ipfs/${cid}`, {
      method: 'PUT',
      headers: authHeaders,
      body: payload,
    });
    assert.equal(r1.status, 507);
    assert.equal((await r1.json()).error, 'safety-floor-exceeded');

    const r2 = await fetch(`${quotaNode.url}/ipfs/${cid}`, {
      method: 'PUT',
      headers: authHeaders,
      body: payload,
    });
    assert.equal(r2.status, 507);
    assert.equal((await r2.json()).error, 'quota-exceeded');
  } finally {
    await floorNode.close();
    await quotaNode.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});
