// How many bytes one Awai volume may hold (AWAI-4205, docs/volume-commits.md).
//
//   POST /awai-drive/v1/volumes/<volume>/plans   one plan event, signed by a configured issuer
//
//   VOLUME_PLANS         {"base": <bytes>, "<plan>": <bytes>, ...}. "base" holds without any event.
//   VOLUME_PLAN_ISSUERS  comma-separated Ed25519 public keys (hex) that may sign plan events.
//
// No size and no price is written in this file. An event is the whole new state, not a difference,
// so the same event twice changes nothing. Events of a volume are numbered 1, 2, 3 …; one that
// arrives early is refused with the number that is expected, so the last one always is the newest.
// Each is one object that is never replaced: <B2_PREFIX>volume-commits/<volume>/plans/<seq>.
import { StoreError, verifyHex, type VolumeStore, type ReadCapped } from './volume-shared.mts';

const HEX64 = /^[0-9a-f]{64}$/;
const FIELDS = ['from', 'issuer', 'plan', 'seq', 'sig', 'until', 'v', 'volume'];
export const MAX_EVENT = 2048;
/** Plan events read past the hint in one request. */
const MAX_WALK = 32;

/** `from` and `until` are Unix seconds. `until` null: no end. */
export type PlanEvent = { v: 1; volume: string; seq: number; plan: string; from: number; until: number | null; issuer: string; sig: string };
export type Limit = { plan: string; limit: number; until: number | null };

export const planText = (e: Omit<PlanEvent, 'sig'>): string =>
  ['awai-volume-plan/v1', e.volume, e.seq, e.plan, e.from, e.until ?? '-', e.issuer].join('\n');

/** The configured sizes, or null when they are missing or not usable. Then nothing is accepted. */
export function plansOf(env: Record<string, unknown>): Map<string, number> | null {
  let raw = env.VOLUME_PLANS as any;
  if (typeof raw === 'string') try { raw = JSON.parse(raw); } catch { return null; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const plans = new Map(Object.entries(raw as Record<string, number>));
  return plans.has('base') && [...plans.values()].every((n) => Number.isSafeInteger(n) && n >= 0) ? plans : null;
}

function parseEvent(bytes: Uint8Array, volume: string, issuers: string[]): PlanEvent | null {
  let e: any;
  try { e = JSON.parse(Buffer.from(bytes).toString('utf8')); } catch { return null; }
  if (!e || typeof e !== 'object' || Array.isArray(e) || Object.keys(e).sort().join() !== FIELDS.join()) return null;
  const time = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  if (e.v !== 1 || e.volume !== volume || !Number.isSafeInteger(e.seq) || e.seq < 1 || typeof e.plan !== 'string' || !/^[a-z0-9-]{1,40}$/.test(e.plan)) return null;
  if (!time(e.from) || (e.until !== null && (!time(e.until) || e.until <= e.from))) return null;
  return issuers.includes(e.issuer) && verifyHex(e.issuer, planText(e), e.sig) ? e : null;
}
const issuersOf = (env: Record<string, unknown>) => String(env.VOLUME_PLAN_ISSUERS ?? '').split(',').map((s) => s.trim()).filter((s) => HEX64.test(s));

export function planStore(volume: string, env: Record<string, unknown>, store: VolumeStore, readCapped: ReadCapped) {
  const read = async (seq: number): Promise<PlanEvent | null> => {
    const res = await store.getVolumeObject(`${volume}/plans/${seq}`);
    if (res.status === 404) return null;
    if (res.status !== 200) throw new StoreError(`plan-read-failed-${res.status}`);
    const bytes = await readCapped(res, MAX_EVENT);
    // A removed issuer key makes its old events unreadable: refuse, do not guess a limit.
    const e = bytes && parseEvent(bytes, volume, issuersOf(env));
    if (!e || e.seq !== seq) throw new StoreError('stored-plan-unreadable');
    return e;
  };
  const moveHint = async (seq: number) => { try { await store.putVolumeObject(`${volume}/plans/hint`, Buffer.from(String(seq))); } catch { /* the next reader walks further */ } };
  const newest = async (): Promise<PlanEvent | null> => {
    const res = await store.getVolumeObject(`${volume}/plans/hint`);
    if (res.status !== 200 && res.status !== 404) throw new StoreError(`plan-read-failed-${res.status}`);
    const hint = res.status === 200 ? Number(Buffer.from(await readCapped(res, 32) ?? []).toString('utf8')) : 0;
    let at = Number.isSafeInteger(hint) && hint > 0 ? await read(hint) : null;
    if (!at && hint) throw new StoreError('hinted-plan-missing');
    for (let i = 0; i < MAX_WALK; i++) {
      const next = await read((at?.seq ?? 0) + 1);
      if (!next) return at;
      at = next;
    }
    await moveHint(at!.seq);
    throw new StoreError('plan-hint-behind', 503);
  };
  return {
    /** What holds at `now`. An event that ended, or has not begun, leaves the base size. */
    async current(plans: Map<string, number>, now: Date): Promise<Limit> {
      const e = await newest(); const s = Math.floor(now.getTime() / 1000);
      const size = e && e.from <= s && (e.until === null || s < e.until) ? plans.get(e.plan) : undefined;
      return size === undefined ? { plan: 'base', limit: plans.get('base')!, until: null } : { plan: e!.plan, limit: size, until: e!.until };
    },
    async add(body: Uint8Array, plans: Map<string, number>): Promise<[number, Record<string, unknown>]> {
      const e = parseEvent(body, volume, issuersOf(env));
      if (!e) return [400, { error: 'plan-event-not-accepted' }];
      if (!plans.has(e.plan)) return [400, { error: 'plan-unknown' }];
      const at = await newest(); const expected = (at?.seq ?? 0) + 1;
      if (e.seq > expected) return [409, { error: 'plan-event-early', expected }];
      if (e.seq < expected) {
        const old = e.seq === at!.seq ? at : await read(e.seq);
        return old && planText(old) === planText(e) ? [200, { seq: e.seq, repeated: true }] : [409, { error: 'plan-event-conflict' }];
      }
      const bytes = Buffer.from(JSON.stringify(e));
      const put = await store.putVolumeObject(`${volume}/plans/${e.seq}`, bytes);
      if (put.status !== 200) return [502, { error: `store-write-failed-${put.status}` }];
      const back = await read(e.seq);
      if (!back || planText(back) !== planText(e)) return [502, { error: 'readback-mismatch' }];
      await moveHint(e.seq);
      return [201, { seq: e.seq }];
    },
  };
}
