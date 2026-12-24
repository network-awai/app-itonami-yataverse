// Unpaid writes accepted while x402.nexus does not answer (AWAI-4325).
//
// An unpaid write moves no money, so an outage of x402.nexus does not stop it at once. But nobody may
// forget it either: its request id is held here instead, and handed to x402.nexus as soon as that
// answers. Limits: MAX_SKIPPED ids at a time, and MAX_OUTAGE_SECONDS after the oldest one. Past
// either, a write with a request id of its own gets 503; a write without one is not affected, because
// its id is its content.
//
// Two skipped writes with one id and different content: the second gets 409 at once, here. An id that
// x402.nexus turns out to hold for other content: the skipped write lost, and a repeat of it gets 409
// instead of its receipt.
//
// One named instance of the AgentIdLedger class (idFromName(INSTANCE)): a new class would need a
// migration that Cloudflare cannot roll back.
import { reserve, reservationUrl, MAX_TTL_SECONDS } from './reservation.mts';

export const INSTANCE = 'skipped-reservations-v1';
export const MAX_SKIPPED = 200;
export const MAX_OUTAGE_SECONDS = 30 * 60;
export const RETRY_SECONDS = 30;
/** A lost write is remembered as long as its receipt. */
export const LOST_DAYS = 180;
export const RESERVATION_HEADER = 'yataverse-reservation';
const DAY_MS = 86_400_000;

type Entry = { holder: string; at: number };
type Lost = { holder: string; at: number };
type Storage = Pick<DurableObjectStorage, 'get' | 'put' | 'delete' | 'list' | 'getAlarm' | 'setAlarm'> & { transaction<T>(f: (t: any) => Promise<T>): Promise<T> };
export type SkipAnswer = { state: 'held' } | { state: 'conflict' } | { state: 'full' };
export type Standing = { lost: string | null };

export class SkippedReservations {
  storage: Storage;
  constructor(storage: Storage) { this.storage = storage; }

  /** Holds `key` for `holder` until x402.nexus can. */
  skip(key: string, holder: string, nowMs: number): Promise<SkipAnswer> {
    return this.storage.transaction(async (t): Promise<SkipAnswer> => {
      const mine = await t.get(`skipped:${key}`) as Entry | undefined;
      if (mine) return { state: mine.holder === holder ? 'held' : 'conflict' };
      const all = [...(await t.list({ prefix: 'skipped:' }) as Map<string, Entry>).values()];
      const oldest = Math.min(nowMs, ...all.map((e) => e.at));
      if (all.length >= MAX_SKIPPED || nowMs - oldest > MAX_OUTAGE_SECONDS * 1000) return { state: 'full' };
      await t.put(`skipped:${key}`, { holder, at: nowMs } satisfies Entry);
      await t.setAlarm(nowMs + RETRY_SECONDS * 1000);
      return { state: 'held' };
    });
  }
  /** The holder that lost this key, if any. */
  async standing(key: string): Promise<Standing> {
    return { lost: (await this.storage.get(`lost:${key}`) as Lost | undefined)?.holder ?? null };
  }
  async active(): Promise<boolean> { return (await this.storage.list({ limit: 1 })).size > 0; }

  /** Hands over what was skipped, oldest first; stops at the first sign that x402.nexus is still away. */
  async reconcile(nowMs: number, ask: (key: string, holder: string) => ReturnType<typeof reserve>): Promise<{ registered: number; lost: number; left: number }> {
    const all = [...await this.storage.list({ prefix: 'skipped:' }) as Map<string, Entry>].sort((a, b) => a[1].at - b[1].at);
    let registered = 0, lost = 0;
    for (const [name, e] of all) {
      const key = name.slice('skipped:'.length), r = await ask(key, e.holder);
      if ('error' in r) break;
      if ('held' in r && !r.held.sameHolder) { await this.storage.put(`lost:${key}`, { holder: e.holder, at: nowMs } satisfies Lost); lost++; } else registered++;
      await this.storage.delete(name);
    }
    const kept = [...await this.storage.list({ prefix: 'lost:' }) as Map<string, Lost>];
    for (const [name, l] of kept) if (nowMs - l.at > LOST_DAYS * DAY_MS) await this.storage.delete(name);
    const left = (await this.storage.list({ prefix: 'skipped:' })).size;
    if (left) await this.storage.setAlarm(nowMs + RETRY_SECONDS * 1000);
    else if (kept.length) await this.storage.setAlarm(nowMs + DAY_MS);
    return { registered, lost, left };
  }
}

/** The alarm of that instance. */
export async function reconcileSkipped(s: SkippedReservations, env: Record<string, any>, caller: string, signer: { privateKey: CryptoKey }, deps = { now: () => new Date(), fetchImpl: ((i, o) => fetch(i, o)) as typeof fetch }) {
  const url = reservationUrl(env);
  const done = await s.reconcile(deps.now().getTime(), async (key, holder) => (url ? reserve(url, caller, signer, deps, { key, holder, ttlSeconds: MAX_TTL_SECONDS }) : { error: [503, 'no-reservation-url'] }));
  console.log(JSON.stringify({ event: 'skipped-reservations', ...done }));
  return done;
}

/** The stub for this request, or null without the binding. */
export function skippedFor(env: Record<string, any>): { skip: SkippedReservations['skip']; standing: SkippedReservations['standing'] } | null {
  const ns = env.AGENT_ID_LEDGER;
  if (typeof ns?.idFromName !== 'function') return null;
  const stub = ns.get(ns.idFromName(INSTANCE));
  return { skip: (k, h, n) => stub.skipReservation(k, h, n), standing: (k) => stub.reservationStanding(k) };
}
