// site-watch/v1 (AWAI-5059): what an outside place measured at our own sites in the last 24 hours, and when they stopped.
//
//   GET|HEAD /api/v1/site-watch/<name>   public read
//   PUT      /api/v1/site-watch/<name>   signed by the node that measures; replaces the record only with a newer one
//
// The status page and the job that tells us about a stop read this record. It has no free text: times, durations and one
// sign per round. The answer is the signed envelope as it was written, so a reader can check the signature itself.
//
// One node measures, so two writers at the same moment are not expected; the newer time wins at the next round anyway.
// A stored record that cannot be read any more is replaced; a store that does not answer is an error and nothing is written.
//
// Storage: one small JSON object per name on Backblaze B2. No R2, no Durable Object, no write token on the node.

import type { BotStatusHelpers, BotStatusStore } from './bot-status-latest.mts';

export const SITE_WATCH_ROUTE = /^\/api\/v1\/site-watch\/([a-z][a-z0-9-]{1,31})$/;
export const SITE_WATCH_SCHEMA = 'itonami.site-watch/v1';
export const siteWatchKey = (name: string): string => `site-watch/v1/${name}.json`;

/** Ed25519 public keys (raw, base64url) that may write a record. The private half never leaves its node. */
const MEASURES = ['h3jT89um5BBhm6Q8MtTI3VCt341YL4yHfHeAwRRyikk'];
export const SITE_WATCH_NODES: Readonly<Record<string, readonly string[]>> = {
  main: MEASURES,
  // For a stop on purpose with a made-up service. Nobody shows it.
  trial: MEASURES,
};

const MAX_BYTES = 16 * 1024;
const MAX_SKEW_MS = 10 * 60_000;
const DAY_SEC = 86_400;
const MAX_TARGETS = 12;
const MAX_STOPS = 20;
const ID = /^[a-z][a-z0-9-]{1,31}$/;
/** u answered, d stopped, b busy, - not measured, . not asked in this round */
const ROUNDS = /^[udb.-]+$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;

export interface SiteWatchTarget { readonly id: string; readonly rounds: string; readonly ms: number | null }
/** `n` counts up and is never used again, so a reader knows which stops it has told. */
export interface SiteWatchStop { readonly n: number; readonly id: string; readonly from: string; readonly to: string | null }
export interface SiteWatch {
  readonly schemaVersion: typeof SITE_WATCH_SCHEMA;
  readonly name: string;
  /** Time of the newest round. The last sign of every target belongs to it, the one before to `everySec` earlier. */
  readonly at: string;
  readonly everySec: number;
  readonly targets: readonly SiteWatchTarget[];
  readonly stops: readonly SiteWatchStop[];
}
export interface SiteWatchEnvelope { readonly payload: string; readonly node: string; readonly signature: string }

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' };
const reply = (status: number, body: unknown, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...extra } });
const fail = (status: number, error: string, extra: Record<string, string> = {}) => reply(status, { ok: false, error }, extra);
const only = (v: unknown, keys: readonly string[]): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every((k) => k in v);
const isTime = (v: unknown): v is string => typeof v === 'string' && ISO.test(v) && !Number.isNaN(Date.parse(v));
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const base64url = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

/** -> the record inside an envelope, or a string naming the first problem. The signature is checked by `signedByWatcher`. */
export function readSiteWatch(v: unknown, name: string): { envelope: SiteWatchEnvelope; watch: SiteWatch } | string {
  if (!only(v, ['payload', 'node', 'signature']) || typeof v.payload !== 'string' || typeof v.node !== 'string' || typeof v.signature !== 'string') return 'unexpected-fields';
  if (!SIGNATURE.test(v.signature)) return 'invalid-signature';
  let w: unknown;
  try { w = JSON.parse(v.payload); } catch { return 'payload-not-json'; }
  if (!only(w, ['schemaVersion', 'name', 'at', 'everySec', 'targets', 'stops'])) return 'unexpected-payload-fields';
  if (w.schemaVersion !== SITE_WATCH_SCHEMA) return 'invalid-schemaVersion';
  if (w.name !== name) return 'another-name-than-the-address';
  if (!isTime(w.at)) return 'invalid-at';
  if (!isCount(w.everySec) || w.everySec < 10 || w.everySec > 3600) return 'invalid-everySec';
  if (!Array.isArray(w.targets) || !w.targets.length || w.targets.length > MAX_TARGETS) return 'invalid-targets';
  const most = DAY_SEC / w.everySec;
  for (const t of w.targets as unknown[]) {
    if (!only(t, ['id', 'rounds', 'ms']) || typeof t.id !== 'string' || !ID.test(t.id)) return 'invalid-target';
    if (typeof t.rounds !== 'string' || t.rounds.length > most || !ROUNDS.test(t.rounds)) return 'invalid-rounds';
    if (t.ms !== null && !isCount(t.ms)) return 'invalid-ms';
  }
  const ids = new Set((w.targets as SiteWatchTarget[]).map((t) => t.id));
  if (ids.size !== w.targets.length) return 'duplicate-target';
  if (!Array.isArray(w.stops) || w.stops.length > MAX_STOPS) return 'invalid-stops';
  let last = 0;
  for (const s of w.stops as unknown[]) {
    if (!only(s, ['n', 'id', 'from', 'to']) || !isCount(s.n) || s.n <= last || typeof s.id !== 'string' || !ID.test(s.id)) return 'invalid-stop';
    if (!isTime(s.from) || (s.to !== null && (!isTime(s.to) || s.to < s.from))) return 'invalid-stop-time';
    last = s.n;
  }
  return { envelope: v as unknown as SiteWatchEnvelope, watch: w as unknown as SiteWatch };
}

export async function signedByWatcher(e: SiteWatchEnvelope, nodes: readonly string[]): Promise<boolean> {
  if (!nodes.includes(e.node)) return false;
  try {
    const key = await crypto.subtle.importKey('raw', base64url(e.node), 'Ed25519', false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, base64url(e.signature), new TextEncoder().encode(e.payload));
  } catch {
    return false;
  }
}

export async function handleSiteWatch(
  request: Request,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: BotStatusStore | null,
  helpers: Pick<BotStatusHelpers, 'readCapped' | 'admitWriteRequest'>,
  nodesOf: Readonly<Record<string, readonly string[]>> = SITE_WATCH_NODES,
): Promise<Response> {
  const name = SITE_WATCH_ROUTE.exec(new URL(request.url).pathname)?.[1];
  const nodes = name && Object.hasOwn(nodesOf, name) ? nodesOf[name] : undefined;
  if (!name || !nodes) return fail(404, 'no-such-watch');
  if (!['GET', 'HEAD', 'PUT'].includes(request.method)) return fail(405, 'method-not-allowed', { allow: 'GET, HEAD, PUT' });
  if (!store) return fail(503, 'store-not-configured');
  const now = typeof deps.now === 'function' ? (deps.now as () => Date)().getTime() : Date.now();

  type Stored = { is: 'record'; envelope: SiteWatchEnvelope; watch: SiteWatch } | { is: 'none' } | { is: 'unreadable' } | { is: 'no-answer'; status: number };
  const stored = async (): Promise<Stored> => {
    const res = await store.getAyatoriObject(siteWatchKey(name));
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      return res.status === 404 ? { is: 'none' } : { is: 'no-answer', status: res.status };
    }
    const bytes = await helpers.readCapped(res, MAX_BYTES);
    try {
      const r = bytes ? readSiteWatch(JSON.parse(new TextDecoder().decode(bytes)), name) : 'too-large';
      return typeof r === 'string' ? { is: 'unreadable' } : { is: 'record', ...r };
    } catch {
      return { is: 'unreadable' };
    }
  };

  if (request.method !== 'PUT') {
    const s = await stored();
    if (s.is === 'no-answer') return fail(502, `store-read-failed-${s.status}`);
    if (s.is === 'unreadable') return fail(502, 'stored-record-is-unreadable');
    if (s.is === 'none') return fail(404, 'nothing-measured-yet');
    const res = reply(200, s.envelope);
    return request.method === 'HEAD' ? new Response(null, res) : res;
  }

  const limited = await helpers.admitWriteRequest(request, env);
  if (limited) return fail(limited[0], limited[1], limited[2] ?? {});
  if ((request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase() !== 'application/json') return fail(415, 'content-type-must-be-json');
  const raw = await helpers.readCapped(request, MAX_BYTES);
  if (!raw) return fail(413, 'body-too-large');
  let r: ReturnType<typeof readSiteWatch>;
  try {
    r = readSiteWatch(JSON.parse(new TextDecoder().decode(raw)), name);
  } catch {
    return fail(400, 'body-not-json');
  }
  if (typeof r === 'string') return fail(400, r);
  if (!(await signedByWatcher(r.envelope, nodes))) return fail(403, 'not-signed-by-the-node-that-measures');
  if (Math.abs(Date.parse(r.watch.at) - now) > MAX_SKEW_MS) return fail(400, 'at-is-not-now');
  const before = await stored();
  if (before.is === 'no-answer') return fail(502, `store-read-failed-${before.status}`);
  if (before.is === 'record' && before.watch.at >= r.watch.at) return fail(409, 'a-newer-record-is-there');
  const put = await store.putAyatoriObject(siteWatchKey(name), new TextEncoder().encode(JSON.stringify(r.envelope)), { contentType: 'application/json' });
  await put.body?.cancel().catch(() => {});
  return put.status >= 200 && put.status < 300 ? reply(200, { ok: true, at: r.watch.at }) : fail(502, `store-write-failed-${put.status}`);
}
