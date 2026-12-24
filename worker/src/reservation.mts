// One holder per request id, taken before anything is stored or charged (AWAI-4325).
//
// Backblaze B2 has no atomic create (a conditional PutObject answers 501), so reading a record and
// then writing it lets two requests with one request id both pass. The reservation is kept by
// x402.nexus, which a paid write has to reach anyway, in a store whose conditional put lets exactly
// one writer win. This Worker signs each request with its receipt key, over a text whose first line
// no receipt has; x402.nexus knows the public key.
//
//   RESERVATION_URL  https://x402.nexus/v1/reservations. Required once X402_* is set.
//
// `holder` is the digest of what the request is about to do, `attempt` a random value per try. A
// reservation passes to another attempt when that attempt names the one it replaces, or after
// `expires`. The payment record decides whether money may have moved; the reservation only decides
// who may write that record.
import crypto from 'node:crypto';

/** Longer than a request can run (verify 15 s, settle 45 s, store). */
export const ABANDONED_AFTER_SECONDS = 120;
/** What x402.nexus accepts at most is 7200. */
export const MAX_TTL_SECONDS = 7000;
const TIMEOUT_MS = 10_000;
const HEX64 = /^[0-9a-f]{64}$/;

export type Holding = { attempt: string };
export type Reservation = { ok: Holding } | { held: { sameHolder: boolean } } | { error: [number, string] };
type Ask = { key: string; holder: string; replaces?: string | null; ttlSeconds: number };
type Signer = { privateKey: CryptoKey };
type Deps = { now(): Date; fetchImpl: typeof fetch };

export const signedText = (r: Record<string, unknown>) =>
  ['nexus-reservation/v1', r.caller, r.key, r.holder, r.attempt, r.replaces ?? '-', r.expires, r.at].join('\n');

export function reservationUrl(env: Record<string, unknown>): string | null {
  const raw = String(env.RESERVATION_URL ?? '').trim();
  return raw.startsWith('https://') && URL.canParse(raw) ? raw : null;
}

export async function reserve(url: string, caller: string, signer: Signer, deps: Deps, ask: Ask): Promise<Reservation> {
  const once = async (replaces: string | null) => {
    const at = Math.floor(deps.now().getTime() / 1000);
    const body: Record<string, unknown> = { caller, key: ask.key, holder: ask.holder, attempt: crypto.randomBytes(32).toString('hex'),
      replaces, expires: at + Math.max(1, Math.min(MAX_TTL_SECONDS, Math.floor(ask.ttlSeconds))), at };
    body.sig = Buffer.from(await crypto.webcrypto.subtle.sign('Ed25519', signer.privateKey, Buffer.from(signedText(body)))).toString('base64url');
    const res = await deps.fetchImpl(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, answer: await res.json().catch(() => null) as any, attempt: body.attempt as string, at };
  };
  try {
    let r = await once(ask.replaces ?? null);
    // The same request, whose earlier try ended without saying so.
    if (r.status === 409 && r.answer?.sameHolder === true && HEX64.test(r.answer.attempt) && r.at - Number(r.answer.at) > ABANDONED_AFTER_SECONDS)
      r = await once(r.answer.attempt);
    if (r.status === 200 && r.answer?.reserved === true && r.answer.attempt === r.attempt) return { ok: { attempt: r.attempt } };
    if (r.status === 409 && typeof r.answer?.sameHolder === 'boolean') return { held: { sameHolder: r.answer.sameHolder } };
    return { error: [503, `reservation-failed-${r.status}`] };
  } catch { return { error: [503, 'reservation-unreachable'] }; }
}
