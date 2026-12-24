// bot-status-latest/v1 (AWAI-359, AWAI-4687): the newest status of the Itonami bots, written by their
// hourly supervisor and readable while the node that runs them is gone.
//
//   GET|HEAD /api/v1/bot-status/latest   public read
//   PUT      /api/v1/bot-status/latest   write token; replaces the document
//
// The document names each bot timer, its health and its last completed run, and the head of the newest
// encrypted copy of the bots' state (a pack at /awai-drive/v1/packs/<sha256>). It has no free text: a field
// outside the list below is refused, so an error message or a path cannot reach the public by accident.
//
// Storage: one JSON object on Backblaze B2. No R2, no Durable Object.

export const BOT_STATUS_LATEST_PATH = '/api/v1/bot-status/latest';
export const BOT_STATUS_LATEST_SCHEMA = 'itonami.bot-status-latest/v1';
export const BOT_STATUS_LATEST_OBJECT_KEY = 'bot-status-latest/v1.json';

const MAX_BYTES = 64 * 1024;
const MAX_ROWS = 500;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const NAME = /^[a-z0-9][a-z0-9.@-]{1,119}$/;
const HOST = /^[a-z0-9-]{1,32}$/;
const HEX_64 = /^[0-9a-f]{64}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
export const BOT_HEALTH = ['ok', 'waiting', 'late', 'failing', 'stuck', 'no-receipt', 'timer-off', 'unmeasured', 'held', 'paused'] as const;
export const BOT_EVALUATION = ['pass', 'fail', 'none'] as const;

export interface BotStatusRow {
  readonly name: string;
  readonly health: (typeof BOT_HEALTH)[number];
  readonly everySec: number | null;
  readonly lastRunAt: string | null;
  /** Result of the bot's newest evaluation; absent in a status written before evaluations were linked. */
  readonly evaluation?: (typeof BOT_EVALUATION)[number];
}

/** One effect outside the bots: how many faults of a public surface they found, and how many of those ended. */
export interface BotOutcome {
  readonly measure: string;
  readonly since: string;
  readonly found: number;
  readonly ended: number;
}

export interface BotStateCopyHead {
  readonly at: string;
  /** SHA-256 and pack id of the encrypted index that names every other pack of the copy. */
  readonly indexSha256: string;
  readonly bytes: number;
}

export interface BotStatusLatest {
  readonly schemaVersion: typeof BOT_STATUS_LATEST_SCHEMA;
  readonly at: string;
  readonly host: string;
  readonly bots: readonly BotStatusRow[];
  readonly stateCopy: BotStateCopyHead | null;
  readonly outcome?: BotOutcome;
}

export interface BotStatusStore {
  getAyatoriObject(key: string): Promise<Response>;
  putAyatoriObject(key: string, bytes: Uint8Array, options?: { contentType?: string }): Promise<Response>;
}

export interface BotStatusHelpers {
  readCapped(source: Request | Response, cap: number): Promise<Uint8Array | null>;
  admitWriteRequest(request: Request, env: Record<string, unknown>): Promise<[number, string, Record<string, string>?] | null>;
  writeAuthFailure(request: Request, env: Record<string, unknown>): Response | null;
}

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff' };
const reply = (status: number, body: unknown, extra: Record<string, string> = { 'cache-control': 'no-store' }) =>
  new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...extra } });
const fail = (status: number, error: string, extra: Record<string, string> = {}) =>
  reply(status, { ok: false, error }, { 'cache-control': 'no-store', ...extra });

const isInstant = (v: unknown): v is string => typeof v === 'string' && ISO_INSTANT.test(v) && !Number.isNaN(Date.parse(v));
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** All `keys`, any of `optional`, nothing else. */
function exactKeys(v: unknown, keys: readonly string[], optional: readonly string[] = []): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
    && keys.every((k) => k in v) && Object.keys(v).every((k) => keys.includes(k) || optional.includes(k));
}

/** -> the document, or a string naming the first problem. */
export function validateBotStatusLatest(v: unknown): BotStatusLatest | string {
  if (!exactKeys(v, ['schemaVersion', 'at', 'host', 'bots', 'stateCopy'], ['outcome'])) return 'unexpected-fields';
  if (v.schemaVersion !== BOT_STATUS_LATEST_SCHEMA) return 'invalid-schemaVersion';
  if (!isInstant(v.at)) return 'invalid-at';
  if (typeof v.host !== 'string' || !HOST.test(v.host)) return 'invalid-host';
  if (!Array.isArray(v.bots) || v.bots.length === 0 || v.bots.length > MAX_ROWS) return 'invalid-bots';
  for (const b of v.bots as unknown[]) {
    if (!exactKeys(b, ['name', 'health', 'everySec', 'lastRunAt'], ['evaluation'])) return 'unexpected-bot-fields';
    if (typeof b.name !== 'string' || !NAME.test(b.name)) return 'invalid-bot-name';
    if (!(BOT_HEALTH as readonly unknown[]).includes(b.health)) return 'invalid-bot-health';
    if (b.everySec !== null && !isCount(b.everySec)) return 'invalid-bot-everySec';
    if (b.lastRunAt !== null && !isInstant(b.lastRunAt)) return 'invalid-bot-lastRunAt';
    if ('evaluation' in b && !(BOT_EVALUATION as readonly unknown[]).includes(b.evaluation)) return 'invalid-bot-evaluation';
  }
  if (new Set((v.bots as BotStatusRow[]).map((b) => b.name)).size !== v.bots.length) return 'duplicate-bot-name';
  if (v.stateCopy !== null) {
    const c = v.stateCopy;
    if (!exactKeys(c, ['at', 'indexSha256', 'bytes'])) return 'unexpected-stateCopy-fields';
    if (!isInstant(c.at) || typeof c.indexSha256 !== 'string' || !HEX_64.test(c.indexSha256) || !isCount(c.bytes)) return 'invalid-stateCopy';
  }
  if ('outcome' in v) {
    const o = v.outcome;
    if (!exactKeys(o, ['measure', 'since', 'found', 'ended'])) return 'unexpected-outcome-fields';
    if (typeof o.measure !== 'string' || !NAME.test(o.measure) || !isInstant(o.since) || !isCount(o.found) || !isCount(o.ended) || o.ended > o.found) return 'invalid-outcome';
  }
  return v as unknown as BotStatusLatest;
}

function decode(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

async function readCurrent(store: BotStatusStore, readCapped: BotStatusHelpers['readCapped']): Promise<{ doc: BotStatusLatest | null; error?: string }> {
  const res = await store.getAyatoriObject(BOT_STATUS_LATEST_OBJECT_KEY);
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => {});
    return res.status === 404 ? { doc: null } : { doc: null, error: `store-read-failed-${res.status}` };
  }
  const bytes = await readCapped(res, MAX_BYTES);
  try {
    const doc = bytes ? validateBotStatusLatest(decode(bytes)) : 'too-large';
    return typeof doc === 'string' ? { doc: null, error: `stored-status-invalid-${doc}` } : { doc };
  } catch {
    return { doc: null, error: 'stored-status-not-json' };
  }
}

export async function handleBotStatusLatest(
  request: Request,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: BotStatusStore | null,
  helpers: BotStatusHelpers,
): Promise<Response> {
  if (!['GET', 'HEAD', 'PUT'].includes(request.method)) return fail(405, 'method-not-allowed', { allow: 'GET, HEAD, PUT' });
  if (!store) return fail(503, 'store-not-configured');
  if (request.method !== 'PUT') {
    const current = await readCurrent(store, helpers.readCapped);
    if (current.error) return fail(502, current.error);
    if (!current.doc) return fail(404, 'no-bot-status-published');
    const res = reply(200, current.doc, { 'cache-control': 'public, max-age=60' });
    return request.method === 'HEAD' ? new Response(null, res) : res;
  }

  const denied = helpers.writeAuthFailure(request, env);
  if (denied) return denied;
  const limited = await helpers.admitWriteRequest(request, env);
  if (limited) return fail(limited[0], limited[1], limited[2] ?? {});
  if ((request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase() !== 'application/json') return fail(415, 'content-type-must-be-json');
  const raw = await helpers.readCapped(request, MAX_BYTES);
  if (!raw) return fail(413, 'body-too-large');
  let doc: BotStatusLatest | string;
  try {
    doc = validateBotStatusLatest(decode(raw));
  } catch {
    return fail(400, 'body-not-json');
  }
  if (typeof doc === 'string') return fail(400, doc);
  const now = typeof deps.now === 'function' ? (deps.now as () => Date)().getTime() : Date.now();
  if (Date.parse(doc.at) > now + MAX_FUTURE_SKEW_MS) return fail(400, 'at-in-the-future');
  const before = await readCurrent(store, helpers.readCapped);
  // A stored document this version cannot read is replaced: the supervisor writes a complete one every hour.
  if (before.error && !before.error.startsWith('stored-status-')) return fail(502, before.error);
  if (before.doc && Date.parse(doc.at) < Date.parse(before.doc.at)) return fail(409, 'older-than-stored');
  const text = `${JSON.stringify(doc)}\n`;
  const put = await store.putAyatoriObject(BOT_STATUS_LATEST_OBJECT_KEY, new TextEncoder().encode(text), { contentType: 'application/json' });
  await put.body?.cancel().catch(() => {});
  if (put.status < 200 || put.status >= 300) return fail(502, `store-write-failed-${put.status}`);
  const after = await readCurrent(store, helpers.readCapped);
  if (!after.doc || `${JSON.stringify(after.doc)}\n` !== text) return fail(502, 'readback-mismatch');
  return reply(200, { ok: true, at: doc.at, bots: doc.bots.length, stateCopy: doc.stateCopy });
}
