// Paid writes with x402 v2 `exact` (AWAI-4279). The facilitator is faked: these tests fix what the
// Worker offers, what it refuses before the facilitator is asked, and that nothing is stored unless
// the payment settled. Signature and chain checks are the facilitator's (x402.nexus /v2).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { TOKEN, ENV, NOW, fakeStore, dataKeys } from './worker-fixtures.mts';
import { handle } from '../worker/src/index.mts';
import { x402Config, priceFor, requirementsFor, USDC, payerDid } from '../worker/src/x402-pay.mts';
import { rawCid } from '../src/cid.mts';
import { encodeCarV1 } from '../src/car.mts';

const PAY_TO = '0x1111111111111111111111111111111111111111';
const PAYER = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const FAC = 'https://facilitator.test/v2';
const XENV = { ...ENV, X402_PAY_TO: PAY_TO, X402_NETWORK: 'eip155:84532', X402_FACILITATOR_URL: FAC,
               X402_PRICE_PER_MIB: '1000', X402_PRICE_MIN: '100' };
const TX = '0x' + 'ab'.repeat(32);
const RAW = 'application/vnd.ipld.raw';
const CAR = 'application/vnd.ipld.car';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const unb64 = (s) => JSON.parse(Buffer.from(s, 'base64').toString('utf8'));
const code = async (res) => (await res.json()).error;

/** The fake store plus a facilitator whose answers the test chooses. */
function world({ verify = { isValid: true, payer: PAYER }, settle = { success: true, transaction: TX, network: 'eip155:84532', payer: PAYER },
                 verifyStatus = 200, settleStatus = 200, storeMode = 'ok' } = {}) {
  const s = fakeStore({ mode: storeMode });
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    if (u.host === 'facilitator.test') {
      const body = JSON.parse(init.body);
      calls.push({ path: u.pathname, body });
      assert.equal(init.redirect, 'manual');
      if (u.pathname === '/v2/verify') return new Response(JSON.stringify(verify), { status: verifyStatus });
      if (u.pathname === '/v2/settle') return new Response(JSON.stringify(settle), { status: settleStatus });
      return new Response('{}', { status: 404 });
    }
    return s.fetchImpl(url, init);
  };
  return { s, calls, deps: { fetchImpl, now: NOW } };
}

/** A PaymentPayload for `accepted`, as a client would build it after reading the 402. */
function payment(accepted, over = {}) {
  return {
    x402Version: 2, accepted,
    payload: { signature: '0x' + '11'.repeat(65),
               authorization: { from: PAYER, to: accepted.payTo, value: accepted.amount, validAfter: '0',
                                validBefore: '9999999999', nonce: '0x' + crypto.randomBytes(32).toString('hex') } },
    ...over,
  };
}

const put = (cid, body, headers = {}) =>
  new Request(`https://yataverse.com/ipfs/${cid}`, { method: 'PUT', body, headers: { 'content-type': RAW, 'content-length': String(body.length), ...headers } });
const post = (body, headers = {}) =>
  new Request('https://yataverse.com/ipfs/', { method: 'POST', body, headers: { 'content-type': CAR, 'content-length': String(body.length), ...headers } });

async function offer(res) {
  assert.equal(res.status, 402);
  const header = unb64(res.headers.get('payment-required'));
  assert.deepEqual(header, await res.json(), 'the header and the body carry the same offer');
  return header;
}

test('configuration: off without settings, fail-closed when partial or wrong', () => {
  assert.equal(x402Config(ENV), null);
  assert.deepEqual(x402Config({ X402_PAY_TO: PAY_TO }).error, [503, 'x402-not-fully-configured']);
  assert.deepEqual(x402Config({ ...XENV, X402_PAY_TO: '0x12' }).error, [503, 'x402-bad-pay-to']);
  assert.deepEqual(x402Config({ ...XENV, X402_NETWORK: 'eip155:1' }).error, [503, 'x402-unsupported-network']);
  assert.deepEqual(x402Config({ ...XENV, X402_FACILITATOR_URL: 'http://facilitator.test/v2' }).error, [503, 'x402-bad-facilitator-url']);
  assert.deepEqual(x402Config({ ...XENV, X402_PRICE_PER_MIB: '0.5' }).error, [503, 'x402-bad-price']);
  assert.deepEqual(x402Config({ ...XENV, X402_PRICE_PER_MIB: '0', X402_PRICE_MIN: '0' }).error, [503, 'x402-bad-price']);
  const c = x402Config(XENV);
  assert.equal(c.facilitator, FAC); assert.equal(c.usdc, USDC['eip155:84532']);
  assert.equal(priceFor(c, 0), '100');                          // the minimum
  assert.equal(priceFor(c, 1024 * 1024 * 3), '3000');           // per MiB
  assert.equal(priceFor(c, 1024 * 1024 * 3 + 1), '3001');       // rounded up, never down
});

test('with x402 off, a write without Authorization is refused exactly as before', async () => {
  const { s, deps } = world(); const bytes = Buffer.from('unpaid'); const cid = rawCid(bytes);
  const res = await handle(put(cid, bytes), ENV, deps);
  assert.equal(res.status, 401); assert.equal(await code(res), 'unauthorized');
  assert.equal(dataKeys(s).length, 0);
});

test('a write without payment gets the offer, priced from Content-Length, before the body is read', async () => {
  const { s, calls, deps } = world(); const bytes = Buffer.alloc(2 * 1024 * 1024, 7); const cid = rawCid(bytes);
  const res = await handle(put(cid, bytes), { ...XENV, MAX_BLOCK_BYTES: String(4 * 1024 * 1024) }, deps);
  const o = await offer(res);
  assert.equal(o.x402Version, 2); assert.equal(o.error, 'payment-required');
  assert.equal(o.resource.url, `https://yataverse.com/ipfs/${cid}`);
  assert.deepEqual(o.accepts, [{ scheme: 'exact', network: 'eip155:84532', amount: '2000',
    asset: USDC['eip155:84532'].asset, payTo: PAY_TO, maxTimeoutSeconds: 300, extra: { name: 'USDC', version: '2' } }]);
  assert.equal(calls.length, 0); assert.equal(dataKeys(s).length, 0);
  // No Content-Length, no price.
  const chunked = new Request(`https://yataverse.com/ipfs/${cid}`, { method: 'PUT', body: bytes, headers: { 'content-type': RAW } });
  const r2 = await handle(chunked, XENV, deps);
  assert.equal(r2.status, 411); assert.equal(await code(r2), 'content-length-required-for-a-price');
});

test('a paid block is verified, settled, stored, and receipted to the payer', async () => {
  const { s, calls, deps } = world(); const bytes = Buffer.from('paid for with x402'); const cid = rawCid(bytes);
  const o = await offer(await handle(put(cid, bytes), XENV, deps));
  const res = await handle(put(cid, bytes, { 'payment-signature': b64(payment(o.accepts[0], { resource: o.resource })) }), XENV, deps);
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.cid, cid); assert.equal(body.verified, true);
  assert.ok(s.objects.has(`ipld/${cid}`));
  assert.deepEqual(calls.map((c) => c.path), ['/v2/verify', '/v2/settle']);
  assert.deepEqual(calls[0].body.paymentRequirements, o.accepts[0]);
  assert.equal(calls[0].body.x402Version, 2);
  const pr = unb64(res.headers.get('payment-response'));
  assert.deepEqual(pr, { success: true, transaction: TX, network: 'eip155:84532', payer: PAYER.toLowerCase() });
  const want = '0x' + crypto.createHash('sha256').update(payerDid('eip155:84532', PAYER)).digest('hex');
  assert.equal(payerDid('eip155:84532', PAYER), `did:pkh:eip155:84532:${PAYER.toLowerCase()}`);
  assert.ok(JSON.stringify(body.receipt).includes(want), 'receipt names sha256(did:pkh of the payer)');
});

test('a payment for another requirement is refused with a fresh offer before the facilitator is asked', async () => {
  const { s, calls, deps } = world(); const bytes = Buffer.from('mismatched payments'); const cid = rawCid(bytes);
  const req = requirementsFor(x402Config(XENV), bytes.length);
  const cases = [
    ['payment-accepted-amount-mismatch', payment({ ...req, amount: '1' })],
    ['payment-accepted-network-mismatch', payment({ ...req, network: 'eip155:8453' })],
    ['payment-accepted-payTo-mismatch', payment({ ...req, payTo: '0x2222222222222222222222222222222222222222' })],
    ['payment-accepted-asset-mismatch', payment({ ...req, asset: USDC['eip155:8453'].asset })],
    ['payment-accepted-extra-mismatch', payment({ ...req, extra: { name: 'USD Coin', version: '2' } })],
    ['payment-accepted-scheme-mismatch', payment({ ...req, scheme: 'upto' })],
    ['payment-resource-mismatch', payment(req, { resource: { url: 'https://yataverse.com/ipfs/other' } })],
  ];
  const lowValue = payment(req); lowValue.payload.authorization.value = '1';
  cases.push(['payment-authorization-value-mismatch', lowValue]);
  const otherTo = payment(req); otherTo.payload.authorization.to = '0x3333333333333333333333333333333333333333';
  cases.push(['payment-authorization-to-mismatch', otherTo]);
  for (const [want, p] of cases) {
    const res = await handle(put(cid, bytes, { 'payment-signature': b64(p) }), XENV, deps);
    const o = await offer(res);
    assert.equal(o.error, want);
  }
  // A body larger than the one the payment was quoted for.
  const bigger = Buffer.alloc(2 * 1024 * 1024, 1); const bcid = rawCid(bigger);
  const res = await handle(put(bcid, bigger, { 'payment-signature': b64(payment(req)) }), { ...XENV, MAX_BLOCK_BYTES: String(4 * 1024 * 1024) }, deps);
  assert.equal((await offer(res)).error, 'payment-accepted-amount-mismatch');
  assert.equal(calls.length, 0); assert.equal(dataKeys(s).length, 0);
});

test('malformed, v1 and invalid payments store nothing', async () => {
  const bytes = Buffer.from('bad payments'); const cid = rawCid(bytes);
  const req = requirementsFor(x402Config(XENV), bytes.length);
  {
    const { s, deps } = world();
    for (const [h, want] of [['%%%', 'payment-signature-malformed'], [b64([1]), 'payment-signature-malformed'],
                             [b64({ ...payment(req), x402Version: 1 }), 'payment-version-unsupported']]) {
      const res = await handle(put(cid, bytes, { 'payment-signature': h }), XENV, deps);
      assert.equal(res.status, 400); assert.equal(await code(res), want);
    }
    assert.equal(dataKeys(s).length, 0);
  }
  {
    const { s, calls, deps } = world({ verify: { isValid: false, invalidReason: 'invalid_exact_evm_payload_signature' } });
    const res = await handle(put(cid, bytes, { 'payment-signature': b64(payment(req)) }), XENV, deps);
    assert.equal((await offer(res)).error, 'payment-invalid:invalid_exact_evm_payload_signature');
    assert.deepEqual(calls.map((c) => c.path), ['/v2/verify']);
    assert.equal(dataKeys(s).length, 0);
  }
  {
    const { s, deps } = world({ verify: { isValid: true, payer: '0x9999999999999999999999999999999999999999' } });
    const res = await handle(put(cid, bytes, { 'payment-signature': b64(payment(req)) }), XENV, deps);
    assert.equal(res.status, 502); assert.equal(await code(res), 'x402-facilitator-payer-mismatch');
    assert.equal(dataKeys(s).length, 0);
  }
  {
    const { s, deps } = world({ verifyStatus: 503 });
    const res = await handle(put(cid, bytes, { 'payment-signature': b64(payment(req)) }), XENV, deps);
    assert.equal(res.status, 502); assert.equal(await code(res), 'x402-facilitator-503');
    assert.equal(dataKeys(s).length, 0);
  }
});

test('a payment that does not settle stores nothing; a pending one hands back the transaction', async () => {
  const bytes = Buffer.from('settlement fails'); const cid = rawCid(bytes);
  const req = requirementsFor(x402Config(XENV), bytes.length);
  {
    const { s, deps } = world({ settle: { success: false, errorReason: 'invalid_exact_evm_payload_authorization_nonce_used', transaction: '' } });
    const res = await handle(put(cid, bytes, { 'payment-signature': b64(payment(req)) }), XENV, deps);
    assert.equal((await offer(res)).error, 'payment-settlement-failed:invalid_exact_evm_payload_authorization_nonce_used');
    assert.equal(res.headers.get('payment-response'), null);
    assert.equal(dataKeys(s).length, 0);
  }
  {
    const { s, deps } = world({ settle: { success: false, errorReason: 'settlement_pending', transaction: TX } });
    const res = await handle(put(cid, bytes, { 'payment-signature': b64(payment(req)) }), XENV, deps);
    assert.equal(res.status, 502); assert.equal(await code(res), 'x402-settlement-pending');
    assert.equal(unb64(res.headers.get('payment-response')).transaction, TX);
    assert.equal(dataKeys(s).length, 0);
  }
});

test('a store failure after settlement still returns PAYMENT-RESPONSE', async () => {
  const { deps } = world({ storeMode: 'put-fails' }); const bytes = Buffer.from('store fails'); const cid = rawCid(bytes);
  const req = requirementsFor(x402Config(XENV), bytes.length);
  const res = await handle(put(cid, bytes, { 'payment-signature': b64(payment(req)) }), XENV, deps);
  assert.equal(res.status, 502);
  assert.equal(unb64(res.headers.get('payment-response')).transaction, TX);
});

test('the same payer repeating a receipted request is not charged again', async () => {
  const { calls, deps } = world(); const bytes = Buffer.from('repeat'); const cid = rawCid(bytes);
  const req = requirementsFor(x402Config(XENV), bytes.length);
  const first = await handle(put(cid, bytes, { 'payment-signature': b64(payment(req)) }), XENV, deps);
  assert.equal(first.status, 201);
  const again = await handle(put(cid, bytes, { 'payment-signature': b64(payment(req)) }), XENV, deps);
  assert.equal(again.status, 201);
  assert.equal(again.headers.get('payment-response'), null);
  assert.equal((await again.json()).receiptCid, (await first.json()).receiptCid);
  assert.deepEqual(calls.map((c) => c.path), ['/v2/verify', '/v2/settle', '/v2/verify']);
});

test('a CAR import is paid for by its body size', async () => {
  const { s, calls, deps } = world(); const bytes = Buffer.from('a block inside a paid car'); const cid = rawCid(bytes);
  const car = Buffer.from(encodeCarV1([cid], [{ cid, bytes }]));
  const o = await offer(await handle(post(car), XENV, deps));
  assert.equal(o.accepts[0].amount, priceFor(x402Config(XENV), car.length));
  const res = await handle(post(car, { 'payment-signature': b64(payment(o.accepts[0])) }), XENV, deps);
  assert.equal(res.status, 201);
  assert.ok(s.objects.has(`ipld/${cid}`));
  assert.equal(unb64(res.headers.get('payment-response')).transaction, TX);
  assert.deepEqual(calls.map((c) => c.path), ['/v2/verify', '/v2/settle']);
});

test('x402 leaves the other schemes alone and does not pay for leases', async () => {
  const { s, calls, deps } = world(); const bytes = Buffer.from('token write'); const cid = rawCid(bytes);
  const res = await handle(put(cid, bytes, { authorization: `Bearer ${TOKEN}` }), XENV, deps);
  assert.equal(res.status, 201); assert.equal(res.headers.get('payment-response'), null);
  const bad = await handle(put(cid, bytes, { authorization: 'Bearer wrong-token-0123456789' }), XENV, deps);
  assert.equal(bad.status, 401);
  const lease = await handle(put(cid, bytes, { 'yataverse-lease': 'A'.repeat(32) }), XENV, deps);
  assert.equal(lease.status, 400); assert.equal(await code(lease), 'x402-does-not-pay-for-leases');
  assert.equal(calls.length, 0);
  assert.equal(dataKeys(s).length, 1);
});

test('a partial x402 configuration fails closed for unauthenticated writes only', async () => {
  const { deps } = world(); const bytes = Buffer.from('partial'); const cid = rawCid(bytes);
  const env = { ...ENV, X402_PAY_TO: PAY_TO };
  const res = await handle(put(cid, bytes), env, deps);
  assert.equal(res.status, 503); assert.equal(await code(res), 'x402-not-fully-configured');
  const tok = await handle(put(cid, bytes, { authorization: `Bearer ${TOKEN}` }), env, deps);
  assert.equal(tok.status, 201);
});

test('CORS lets an allowed origin send PAYMENT-SIGNATURE and read the payment headers', async () => {
  const pre = await handle(new Request('https://yataverse.com/ipfs/', { method: 'OPTIONS',
    headers: { origin: 'https://tauri.localhost', 'access-control-request-method': 'POST' } }), XENV, {});
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-headers'), /payment-signature/);
  assert.match(pre.headers.get('access-control-expose-headers'), /payment-required, payment-response/);
});

test('a facilitator that says it settled is believed, even with an unusable transaction field', async () => {
  const { s, deps } = world({ settle: { success: true, transaction: 'not-a-hash' } });
  const bytes = Buffer.from('settled without a hash'); const cid = rawCid(bytes);
  const req = requirementsFor(x402Config(XENV), bytes.length);
  const res = await handle(put(cid, bytes, { 'payment-signature': b64(payment(req)) }), XENV, deps);
  assert.equal(res.status, 201);
  assert.equal(unb64(res.headers.get('payment-response')).success, true);
  assert.ok(s.objects.has(`ipld/${cid}`));
});

test('a settle answered with 400 is not a settlement, and a payer mismatch after settling is a 502', async () => {
  const bytes = Buffer.from('settle edge cases'); const cid = rawCid(bytes);
  const req = requirementsFor(x402Config(XENV), bytes.length);
  {
    const { s, deps } = world({ settleStatus: 400, settle: { success: true, transaction: TX } });
    const res = await handle(put(cid, bytes, { 'payment-signature': b64(payment(req)) }), XENV, deps);
    assert.equal(res.status, 402);
    assert.equal(dataKeys(s).length, 0);
  }
  {
    const { s, deps } = world({ settle: { success: true, transaction: TX, payer: '0x9999999999999999999999999999999999999999' } });
    const res = await handle(put(cid, bytes, { 'payment-signature': b64(payment(req)) }), XENV, deps);
    assert.equal(res.status, 502); assert.equal(await code(res), 'x402-facilitator-payer-mismatch');
    assert.equal(unb64(res.headers.get('payment-response')).transaction, TX);
    assert.equal(dataKeys(s).length, 0);
  }
});

test('a store that throws after settlement still hands back the transaction', async () => {
  const { deps } = world(); const bytes = Buffer.from('store throws'); const cid = rawCid(bytes);
  const req = requirementsFor(x402Config(XENV), bytes.length);
  const inner = deps.fetchImpl;
  let settled = false;
  deps.fetchImpl = async (url, init = {}) => {
    if (new URL(url).pathname === '/v2/settle') settled = true;
    else if (settled && (init.method ?? 'GET') === 'PUT') throw new Error('network down');
    return inner(url, init);
  };
  const res = await handle(put(cid, bytes, { 'payment-signature': b64(payment(req)) }), XENV, deps);
  assert.equal(res.status, 502); assert.equal(await code(res), 'store-unreachable');
  assert.equal(unb64(res.headers.get('payment-response')).transaction, TX);
});
