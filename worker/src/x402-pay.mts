// Paid writes with x402 v2 `exact` (EIP-3009 USDC) (AWAI-4279).
//
// A write (PUT /ipfs/<cid>, POST /ipfs/) that carries no Authorization header may be paid for
// instead, once every X402_* setting below is present. Off by default: without them a write with
// no Authorization header is refused as before (401 / 503).
//
//   1. The write arrives without PAYMENT-SIGNATURE: 402 with PAYMENT-REQUIRED (base64 JSON, x402
//      v2 PaymentRequired). The price is computed from Content-Length, before the body is read.
//   2. The client signs an EIP-3009 TransferWithAuthorization for exactly that requirement and
//      sends the same write again with PAYMENT-SIGNATURE (base64 JSON PaymentPayload).
//   3. The Worker reads and checks the body first (CID, codec, CAR closure). It then recomputes
//      the requirement from the body it actually received, requires the payload's `accepted` to
//      equal it field by field, and asks the facilitator to verify. An earlier receipt for the
//      same request id and payer is returned without charging again. Only then is the payment
//      settled, and only a settled payment is stored and receipted. PAYMENT-RESPONSE carries the
//      settlement (also on a store failure after settlement, so the payer holds the transaction).
//
// Replay: the EIP-3009 nonce is consumed on chain when the facilitator settles, so one signed
// authorization pays for at most one settlement.
//
// A store failure after settlement: a payment record per request id, written before settling, lets
// the payer send the same write again without a second charge (x402Charge in index.mts, AWAI-4326).
// The facilitator (X402_FACILITATOR_URL, the x402 v2 /verify and /settle API, e.g.
// https://x402.nexus/v2) broadcasts the transfer and pays the gas; it never holds the payer's
// USDC, and the Worker holds no key.
//
// Settings (wrangler.jsonc vars; none is a secret):
//   X402_PAY_TO           0x… recipient of the USDC (the merchant's treasury)
//   X402_NETWORK          eip155:8453 (Base) or eip155:84532 (Base Sepolia)
//   X402_FACILITATOR_URL  https base of the facilitator's v2 API; /verify and /settle are appended
//   X402_PRICE_PER_MIB    price per MiB of body, in the asset's smallest unit (USDC: 1 = 0.000001)
//   X402_PRICE_MIN        minimum price of one write, same unit
//   RESERVATION_URL       who holds a request id (reservation.mts)
//   X402_MAX_TIMEOUT_SECONDS  how long a quoted requirement stands (default 300)

import { reservationUrl } from './reservation.mts';

export const PAYMENT_REQUIRED_HEADER = 'payment-required';
export const PAYMENT_SIGNATURE_HEADER = 'payment-signature';
export const PAYMENT_RESPONSE_HEADER = 'payment-response';
export const X402_VERSION = 2;

const MIB = 1024n * 1024n;
const VERIFY_TIMEOUT_MS = 15_000;
// The facilitator waits for the transaction's receipt (Base: ~2 s blocks, up to ~30 s).
const SETTLE_TIMEOUT_MS = 45_000;
const MAX_PAYMENT_HEADER = 16 * 1024;
const MAX_FACILITATOR_BODY = 64 * 1024;

// USDC per network: the token contract and its EIP-712 domain (name differs between the two).
export const USDC = Object.freeze({
  'eip155:8453': Object.freeze({ asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', name: 'USD Coin', version: '2' }),
  'eip155:84532': Object.freeze({ asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', name: 'USDC', version: '2' }),
});

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ATOMIC = /^(0|[1-9][0-9]{0,30})$/;

/**
 * -> null (x402 is off: not every setting is present), { error: [503, code] } (present but
 * invalid: fail closed rather than quote a wrong price or recipient), or the configuration.
 */
export function x402Config(env) {
  const keys = ['X402_PAY_TO', 'X402_NETWORK', 'X402_FACILITATOR_URL', 'X402_PRICE_PER_MIB', 'X402_PRICE_MIN'];
  const vals = keys.map((k) => String(env[k] ?? '').trim());
  if (vals.every((v) => v === '')) return null;
  if (vals.some((v) => v === '')) return { error: [503, 'x402-not-fully-configured'] };
  const [payTo, network, facilitator, perMib, min] = vals;
  if (!ADDRESS.test(payTo)) return { error: [503, 'x402-bad-pay-to'] };
  const usdc = USDC[network];
  if (!usdc) return { error: [503, 'x402-unsupported-network'] };
  let base;
  try { base = new URL(facilitator); } catch { return { error: [503, 'x402-bad-facilitator-url'] }; }
  if (base.protocol !== 'https:' || base.search || base.hash || base.username || base.password)
    return { error: [503, 'x402-bad-facilitator-url'] };
  if (!ATOMIC.test(perMib) || !ATOMIC.test(min)) return { error: [503, 'x402-bad-price'] };
  if (BigInt(perMib) === 0n && BigInt(min) === 0n) return { error: [503, 'x402-bad-price'] };
  // Without it two payments for one request id could both be settled (reservation.mts, AWAI-4325).
  if (!reservationUrl(env)) return { error: [503, 'x402-needs-a-reservation-url'] };
  const t = Number(env.X402_MAX_TIMEOUT_SECONDS ?? 300);
  if (!Number.isInteger(t) || t < 30 || t > 3600) return { error: [503, 'x402-bad-timeout'] };
  return { payTo, network, usdc, facilitator: base.href.replace(/\/+$/, ''), perMib: BigInt(perMib), min: BigInt(min), timeout: t };
}

/** The price of a write of `bytes` bytes, in the asset's smallest unit, as a decimal string. */
export function priceFor(config, bytes) {
  const proportional = (BigInt(bytes) * config.perMib + MIB - 1n) / MIB;
  return (proportional > config.min ? proportional : config.min).toString();
}

/** The one PaymentRequirements this write is offered under. */
export function requirementsFor(config, bytes) {
  return {
    scheme: 'exact', network: config.network, amount: priceFor(config, bytes),
    asset: config.usdc.asset, payTo: config.payTo, maxTimeoutSeconds: config.timeout,
    extra: { name: config.usdc.name, version: config.usdc.version },
  };
}

const b64json = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64');

/** 402 with the offer in PAYMENT-REQUIRED and, for a reader, in the body. */
export function paymentRequired(config, request, bytes, error, description) {
  const body = {
    x402Version: X402_VERSION, error,
    resource: { url: request.url, description, mimeType: 'application/json' },
    accepts: [requirementsFor(config, bytes)],
  };
  return new Response(JSON.stringify(body), { status: 402, headers: {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    [PAYMENT_REQUIRED_HEADER]: b64json(body),
  } });
}

/** The PAYMENT-SIGNATURE header -> { payload } | { error } | null (absent). */
export function decodePayment(request) {
  const h = request.headers.get(PAYMENT_SIGNATURE_HEADER);
  if (h === null) return null;
  if (h.length > MAX_PAYMENT_HEADER || !/^[A-Za-z0-9+/=_-]+$/.test(h.trim())) return { error: 'payment-signature-malformed' };
  let p;
  try { p = JSON.parse(Buffer.from(h.trim(), 'base64').toString('utf8')); } catch { return { error: 'payment-signature-malformed' }; }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { error: 'payment-signature-malformed' };
  if (p.x402Version !== X402_VERSION) return { error: 'payment-version-unsupported' };
  const a = p.payload?.authorization;
  if (!p.accepted || typeof p.accepted !== 'object' || typeof p.payload?.signature !== 'string' || !a || typeof a !== 'object')
    return { error: 'payment-signature-malformed' };
  return { payload: p };
}

/**
 * Does the signed payment pay for exactly this requirement? The facilitator checks the
 * signature and the chain; this checks that the payment is the one this write was offered under,
 * so a cheaper requirement, another network or another recipient never reaches it.
 */
export function paymentMismatch(payload, req, request) {
  const acc = payload.accepted;
  for (const k of ['scheme', 'network', 'amount', 'maxTimeoutSeconds']) if (acc[k] !== req[k]) return `payment-accepted-${k}-mismatch`;
  for (const k of ['asset', 'payTo']) if (String(acc[k] ?? '').toLowerCase() !== req[k].toLowerCase()) return `payment-accepted-${k}-mismatch`;
  if (acc.extra?.name !== req.extra.name || acc.extra?.version !== req.extra.version) return 'payment-accepted-extra-mismatch';
  const auth = payload.payload.authorization;
  if (String(auth.to ?? '').toLowerCase() !== req.payTo.toLowerCase()) return 'payment-authorization-to-mismatch';
  if (String(auth.value ?? '') !== req.amount) return 'payment-authorization-value-mismatch';
  if (!ADDRESS.test(String(auth.from ?? ''))) return 'payment-authorization-from-malformed';
  // A payload that names a resource must name this one.
  const url = payload.resource?.url;
  if (url !== undefined && url !== request.url) return 'payment-resource-mismatch';
  return null;
}

async function callFacilitator(config, path, payload, req, deps, timeoutMs) {
  let res;
  try {
    res = await deps.fetchImpl(`${config.facilitator}${path}`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ x402Version: X402_VERSION, paymentPayload: payload, paymentRequirements: req }),
    });
  } catch (e) {
    return { error: [e?.name === 'TimeoutError' ? 504 : 502, `x402-facilitator-unreachable`] };
  }
  const text = await res.text();
  if (text.length > MAX_FACILITATOR_BODY) return { error: [502, 'x402-facilitator-bad-answer'] };
  let j;
  try { j = JSON.parse(text); } catch { return { error: [502, 'x402-facilitator-bad-answer'] }; }
  if (!j || typeof j !== 'object') return { error: [502, 'x402-facilitator-bad-answer'] };
  // A 400 from a v2 facilitator is a request it could not evaluate, not a verdict on the payment.
  if (res.status >= 500 || (res.status !== 200 && res.status !== 400)) return { error: [502, `x402-facilitator-${res.status}`] };
  return { body: j, status: res.status };
}

const reason = (r) => String(r ?? 'unknown').replace(/[^a-z0-9_.-]/gi, '').slice(0, 64) || 'unknown';

/** -> { payer } (lower-case 0x address) | { error: [status, code], challenge?: true }. */
export async function verifyPayment(config, payload, req, deps) {
  const r = await callFacilitator(config, '/verify', payload, req, deps, VERIFY_TIMEOUT_MS);
  if (r.error) return r;
  if (r.body.isValid !== true) return { error: [402, `payment-invalid:${reason(r.body.invalidReason)}`], challenge: true };
  const from = String(payload.payload.authorization.from).toLowerCase();
  // The facilitator's payer is the signer it recovered; it must be the authorization's `from`.
  if (r.body.payer !== undefined && String(r.body.payer).toLowerCase() !== from) return { error: [502, 'x402-facilitator-payer-mismatch'] };
  return { payer: from };
}

/**
 * -> { settlement, header } on success; { error, header? } otherwise. `header` is the
 * PAYMENT-RESPONSE value whenever the facilitator reported a transaction.
 */
export async function settlePayment(config, payload, req, deps) {
  const r = await callFacilitator(config, '/settle', payload, req, deps, SETTLE_TIMEOUT_MS);
  if (r.error) return r;
  const s = r.body;
  const tx = typeof s.transaction === 'string' && /^0x[0-9a-fA-F]{64}$/.test(s.transaction) ? s.transaction : '';
  const payer = String(payload.payload.authorization.from).toLowerCase();
  // A facilitator that says it settled is believed: the money has moved, so this must never turn
  // into a new 402 that asks the payer to sign (and pay) again.
  const settled = r.status === 200 && s.success === true;
  const settlement = { success: settled, transaction: tx, network: req.network, payer,
                       ...(settled ? {} : { errorReason: reason(s.errorReason) }) };
  const header = settled || tx ? b64json(settlement) : null;
  if (settled) {
    if (s.payer !== undefined && String(s.payer).toLowerCase() !== payer) return { error: [502, 'x402-facilitator-payer-mismatch'], header };
    if (s.network !== undefined && s.network !== req.network) return { error: [502, 'x402-facilitator-network-mismatch'], header };
    return { settlement, header };
  }
  if (s.errorReason === 'settlement_pending') return { error: [502, 'x402-settlement-pending'], header };
  return { error: [402, `payment-settlement-failed:${reason(s.errorReason)}`], header, challenge: true };
}

/** The payer as a DID (CAIP-10 account in did:pkh); the receipt's requester is its SHA-256. */
export const payerDid = (network, payer) => `did:pkh:${network}:${payer.toLowerCase()}`;
