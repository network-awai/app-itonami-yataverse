// Shared fixtures for the Worker tests: an in-memory B2 (GET/HEAD/PUT) plus an optional fallback reader.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { keyIdFor } from '../src/receipt.mts';
import { decodeDagCbor } from '../src/dag-cbor.mts';
import { byteRange } from '../worker/src/byte-range.mts';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mts';

export const TOKEN = 'yv_write_0123456789abcdef';
export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
/** A fake Workers Rate Limiting binding: `limit` units per key, counted until reset. */
export function fakeLimiter(limit = Infinity) {
  const used = new Map();
  return { used, async limit({ key }) { const n = (used.get(key) ?? 0) + 1; used.set(key, n); return { success: n <= limit }; } };
}
export const UNLIMITED = { async limit() { return { success: true }; } };

/** A throwaway Ed25519 receipt key and the key set that publishes it (valid from 0, never revoked). */
export function receiptKey(extra = {}) {
  const j = crypto.generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  const jwk = { kty: j.kty, crv: j.crv, d: j.d, x: j.x };
  const keyId = '0x' + Buffer.from(keyIdFor(new Uint8Array(Buffer.from(j.x, 'base64url')))).toString('hex');
  const keys = { v: 1, signer: 'did:web:yataverse.com', keys: [{ keyId, keyEpoch: 1, alg: 'Ed25519',
    publicKeyJwk: { kty: 'OKP', crv: 'Ed25519', x: j.x }, notBefore: 0, notAfter: null, revokedAt: null, ...extra }] };
  return { jwk, keyId, keys };
}
export const RECEIPT_KEY = receiptKey();

export const ENV = {
  RECEIPT_SIGNING_KEY: JSON.stringify(RECEIPT_KEY.jwk), RECEIPT_PUBLIC_KEYS: RECEIPT_KEY.keys, SOURCE_COMMIT: 'test',
  WRITE_REQUEST_LIMITER: UNLIMITED, WRITE_MIB_LIMITER: UNLIMITED,
  B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com', B2_BUCKET: 'bucket', B2_KEY_ID: 'kid', B2_APP_KEY: 'secret',
  B2_PREFIX: 'ipld/', WRITE_TOKEN_SHA256: sha(TOKEN), MAX_BLOCK_BYTES: '1024',
  // Existing route tests use the in-memory procurement fixture as their configured default.
  // Production leaves this override unset and uses worker/src/ontology.mts DEFAULT_ONTOLOGY_BASIS_CID.
  ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid,
};
export const NOW = () => new Date('2026-11-18T00:00:00Z');

/**
 * What the gateway's ordinary B2 key has to allow (docs/gateway-b2-key.md): read and write single
 * objects under the bucket's prefix, nothing else. Every store request a Worker test makes with
 * that key passes through here, so a new operation that needs more (delete, list, versions,
 * retention, another path) fails the suite until the key's documented permissions are revisited.
 */
export function assertGatewayKeyIsEnough(u, method, headers = {}, prefix = '/bucket/ipld/') {
  assert.ok(['GET', 'HEAD', 'PUT'].includes(method), `the gateway key does not allow ${method}`);
  assert.ok(u.pathname.startsWith(prefix) && u.pathname.length > prefix.length, `outside the key's prefix: ${u.pathname}`);
  assert.equal(u.search, '', `the gateway key reads objects by name only: ${u.search}`);
  for (const h of Object.keys(headers))
    assert.ok(!/^x-amz-(object-lock|bypass-governance|copy-source)/i.test(h), `the gateway key does not allow ${h}`);
}

/** In-memory B2 plus an optional fallback reader. `mode` injects faults. */
export function fakeStore({ mode = 'ok', fallback = new Map() } = {}) {
  const objects = new Map(); const etags = new Map(); const log = [];
  let etagSeq = 0;
  const currentEtag = (key, bytes) => {
    let tag = etags.get(key);
    if (!tag) {
      tag = `"b2-init-${sha(bytes).slice(0, 16)}"`;
      etags.set(key, tag);
    }
    return tag;
  };
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url); const method = init.method ?? 'GET';
    const range = init.headers?.range ?? init.headers?.Range ?? null;
    log.push({ host: u.host, method, path: u.pathname, auth: init.headers?.authorization ?? null, redirect: init.redirect, range });
    if (u.host === 's3.us-west-004.backblazeb2.com') {
      assert.match(init.headers.authorization, /^AWS4-HMAC-SHA256 Credential=kid\/20261118\/us-west-004\/s3\/aws4_request/);
      assertGatewayKeyIsEnough(u, method, init.headers);
      const key = u.pathname.replace('/bucket/', '');
      if (method === 'PUT') {
        if (mode === 'put-fails') return new Response(null, { status: 500 });
        const body = Buffer.from(init.body);
        assert.equal(init.headers['x-amz-content-sha256'], sha(body));
        const ifNoneMatch = init.headers['if-none-match'] ?? init.headers['If-None-Match'];
        const ifMatch = init.headers['if-match'] ?? init.headers['If-Match'];
        const existing = objects.get(key);
        if (ifNoneMatch === '*' && existing !== undefined) return new Response(null, { status: 412 });
        if (ifNoneMatch && ifNoneMatch !== '*' && existing !== undefined && currentEtag(key, existing) === ifNoneMatch) {
          return new Response(null, { status: 412 });
        }
        if (ifMatch !== undefined && (existing === undefined || currentEtag(key, existing) !== ifMatch)) {
          return new Response(null, { status: 412 });
        }
        const stored = mode === 'corrupt-store' ? Buffer.from('tampered') : body;
        const etag = `"b2-${++etagSeq}-${sha(stored).slice(0, 16)}"`;
        objects.set(key, stored);
        etags.set(key, etag);
        return new Response(null, { status: 200, headers: { etag } });
      }
      const b = objects.get(key);
      if (method === 'HEAD') {
        return b
          ? new Response(null, { status: 200, headers: { etag: currentEtag(key, b), 'content-length': String(b.length), 'accept-ranges': 'bytes' } })
          : new Response(null, { status: 404 });
      }
      if (!b) return new Response(null, { status: 404 });
      const etag = currentEtag(key, b);
      if (range !== null) {
        const r = byteRange(range, b.length);
        if (r?.unsatisfiable) {
          return new Response(null, {
            status: 416,
            headers: { 'content-range': `bytes */${b.length}`, 'content-length': '0', 'accept-ranges': 'bytes' },
          });
        }
        if (r) {
          const part = b.subarray(r.start, r.end + 1);
          return new Response(part, {
            status: 206,
            headers: {
              etag,
              'content-range': `bytes ${r.start}-${r.end}/${b.length}`,
              'content-length': String(part.length),
              'accept-ranges': 'bytes',
            },
          });
        }
      }
      return new Response(b, { status: 200, headers: { etag, 'content-length': String(b.length), 'accept-ranges': 'bytes' } });
    }
    if (u.host === 'ipfs.yataverse.com') {
      const cid = u.pathname.split('/').pop(); const b = fallback.get(cid);
      return b ? new Response(b, { status: 200 }) : new Response(null, { status: 404 });
    }
    throw new Error(`unexpected host ${u.host}`);
  };
  return { objects, etags, log, fetchImpl };
}

/**
 * Stored data objects (blocks and packs), leaving out receipt records and the policy block that
 * every successful write adds. Counting these keeps "nothing was stored" assertions exact.
 */
export function dataKeys(store) {
  return [...store.objects.entries()].filter(([k, b]) => !k.startsWith('ipld/receipts/') && !isPolicy(b)).map(([k]) => k);
}
function isPolicy(bytes) {
  try { const v = decodeDagCbor(bytes).value; return v instanceof Map && v.has('source') && v.has('limits') && v.has('store'); }
  catch { return false; }
}
