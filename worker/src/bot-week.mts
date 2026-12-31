// bot-week/v1 (AWAI-4966): which record counts for one week of a bot that may run on more than one node.
//
//   GET|HEAD /api/v1/bot-week/<bot>/<YYYY-MM-DD>   public read (the week's Monday)
//   PUT      /api/v1/bot-week/<bot>/<YYYY-MM-DD>   signed by a node of that bot; written once, never replaced
//
// The document names an encrypted pack at /awai-drive/v1/packs/<sha256> and has no free text. The first node that writes
// keeps the week; another node gets 409 with the document that counts, reads its pack and goes on from there.
//
// Backblaze B2 has no conditional PUT (501). So a write is: read, write, wait, read. A second writer that saw an empty
// place wrote within WRITE_MS of its read, so after WAIT_MS both writers read the same document. A write that took longer
// than WRITE_MS is not confirmed: the node gets 503 and asks again. A PUT that finds a record waits and reads again too,
// because the slower of two writers may still be on its way.
// What is left: a write that lands more than WAIT_MS after another node was confirmed. The nodes notice it in the next week,
// because their records then name different pasts, and stop for a person.
//
// A key that is taken off the list writes no more. The lines it signed stay, and the nodes refuse them, so a person removes
// or replaces such a line before the bot goes on.
//
// Storage: one small JSON object per bot and week on Backblaze B2. No R2, no Durable Object, no write token on the node.

import type { BotStatusHelpers, BotStatusStore } from './bot-status-latest.mts';

export const BOT_WEEK_ROUTE = /^\/api\/v1\/bot-week\/([a-z][a-z0-9-]{1,31})\/(\d{4}-\d{2}-\d{2})$/;
export const BOT_WEEK_SCHEMA = 'itonami.bot-week/v1';
export const botWeekKey = (bot: string, week: string): string => `bot-week/v1/${bot}/${week}.json`;

/** Ed25519 public keys (raw, base64url) of the nodes that may write a week. The private halves never leave their node. */
export const BOT_WEEK_NODES: Readonly<Record<string, readonly string[]>> = {
  'weekly-1': ['vUEE2KvdVC5mF5gHRTclX5vONahGszZbFbAfSpViolU'],
  // To show once that a second place goes on from the first; made-up numbers, two throwaway keys. To be removed by 2027-01-08.
  'weekly-trial': ['HJvBVCZ75AjuC0cgps4T7s1N4NjdWQPqO2fyYNwBgXc', 'RIqH1VR1WjsqzeyQQVAQQBZ1-4cZd0nvgNWEmhseWCs'],
};

const MAX_BYTES = 2048;
const MAX_SKEW_MS = 10 * 60_000;
const WRITE_MS = 4000;
const WAIT_MS = 6000;
const DAY_MS = 86_400_000;
/** A node looks back this far for the newest record, so nobody needs to write an older week. */
const OLDEST_WEEKS = 12;
/** Weeks go from Monday 0:00 to Monday 0:00 in Tokyo. */
const TOKYO_MS = 9 * 3_600_000;
const HEX_64 = /^[0-9a-f]{64}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;
const FIELDS = ['schemaVersion', 'bot', 'week', 'pack', 'at', 'node', 'signature'] as const;

export type BotWeek = Readonly<Record<(typeof FIELDS)[number], string>>;

export const botWeekText = (d: Omit<BotWeek, 'node' | 'signature'>): string => [d.schemaVersion, d.bot, d.week, d.pack, d.at].join('\n');

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' };
const reply = (status: number, body: unknown, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...extra } });
const fail = (status: number, error: string, extra: Record<string, string> = {}) => reply(status, { ok: false, error }, extra);
const isMonday = (day: string): boolean => {
  const t = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === day && new Date(t).getUTCDay() === 1;
};
const base64url = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

/** -> the document, or a string naming the first problem. The signature is checked by `signedByNode`. */
export function validateBotWeek(v: unknown, bot: string, week: string): BotWeek | string {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'not-an-object';
  const d = v as Record<string, unknown>;
  if (Object.keys(d).length !== FIELDS.length || !FIELDS.every((k) => typeof d[k] === 'string')) return 'unexpected-fields';
  const w = d as BotWeek;
  if (w.schemaVersion !== BOT_WEEK_SCHEMA) return 'invalid-schemaVersion';
  if (w.bot !== bot || w.week !== week) return 'another-week-than-the-address';
  if (!HEX_64.test(w.pack)) return 'invalid-pack';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(w.at) || Number.isNaN(Date.parse(w.at))) return 'invalid-at';
  return SIGNATURE.test(w.signature) ? w : 'invalid-signature';
}

export async function signedByNode(d: BotWeek, nodes: readonly string[]): Promise<boolean> {
  if (!nodes.includes(d.node)) return false;
  try {
    const key = await crypto.subtle.importKey('raw', base64url(d.node), 'Ed25519', false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, base64url(d.signature), new TextEncoder().encode(botWeekText(d)));
  } catch {
    return false;
  }
}

export async function handleBotWeek(
  request: Request,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: BotStatusStore | null,
  helpers: Pick<BotStatusHelpers, 'readCapped' | 'admitWriteRequest'>,
  nodesOf: Readonly<Record<string, readonly string[]>> = BOT_WEEK_NODES,
): Promise<Response> {
  const [, bot, week] = BOT_WEEK_ROUTE.exec(new URL(request.url).pathname) ?? [];
  const nodes = bot && Object.hasOwn(nodesOf, bot) ? nodesOf[bot] : undefined;
  if (!bot || !week || !nodes || !isMonday(week)) return fail(404, 'no-such-bot-or-week');
  if (!['GET', 'HEAD', 'PUT'].includes(request.method)) return fail(405, 'method-not-allowed', { allow: 'GET, HEAD, PUT' });
  if (!store) return fail(503, 'store-not-configured');
  const clock = typeof deps.now === 'function' ? () => (deps.now as () => Date)().getTime() : Date.now;
  const wait = typeof deps.wait === 'function' ? (deps.wait as (ms: number) => Promise<void>) : (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  const stored = async (): Promise<{ doc: BotWeek | null; error?: string }> => {
    const res = await store.getAyatoriObject(botWeekKey(bot, week));
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      return res.status === 404 ? { doc: null } : { doc: null, error: `store-read-failed-${res.status}` };
    }
    const bytes = await helpers.readCapped(res, MAX_BYTES);
    try {
      const doc = bytes ? validateBotWeek(JSON.parse(new TextDecoder().decode(bytes)), bot, week) : 'too-large';
      return typeof doc === 'string' ? { doc: null, error: `stored-week-invalid-${doc}` } : { doc };
    } catch {
      return { doc: null, error: 'stored-week-not-json' };
    }
  };

  const before = await stored();
  if (request.method !== 'PUT') {
    if (before.error) return fail(502, before.error);
    if (!before.doc) return fail(404, 'nobody-wrote-this-week');
    const res = reply(200, before.doc);
    return request.method === 'HEAD' ? new Response(null, res) : res;
  }

  const limited = await helpers.admitWriteRequest(request, env);
  if (limited) return fail(limited[0], limited[1], limited[2] ?? {});
  if ((request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase() !== 'application/json') return fail(415, 'content-type-must-be-json');
  const raw = await helpers.readCapped(request, MAX_BYTES);
  if (!raw) return fail(413, 'body-too-large');
  let doc: BotWeek | string;
  try {
    doc = validateBotWeek(JSON.parse(new TextDecoder().decode(raw)), bot, week);
  } catch {
    return fail(400, 'body-not-json');
  }
  if (typeof doc === 'string') return fail(400, doc);
  if (!(await signedByNode(doc, nodes))) return fail(403, 'not-signed-by-a-node-of-this-bot');
  if (Math.abs(Date.parse(doc.at) - clock()) > MAX_SKEW_MS) return fail(400, 'at-is-not-now');
  // The week must be over, so nobody can take a coming one.
  const over = Date.parse(`${week}T00:00:00Z`) + 7 * DAY_MS - TOKYO_MS;
  if (clock() < over) return fail(400, 'week-is-not-over');
  if (clock() - over > OLDEST_WEEKS * 7 * DAY_MS) return fail(400, 'week-is-too-old');

  const text = JSON.stringify(doc);
  const answer = (counts: BotWeek): Response => (JSON.stringify(counts) === text ? reply(200, { ok: true, counts }) : reply(409, { ok: false, error: 'another-record-counts', counts }));
  const settled = async (): Promise<Response> => {
    await wait(WAIT_MS);
    const after = await stored();
    return after.error || !after.doc ? fail(502, after.error ?? 'readback-is-empty') : answer(after.doc);
  };
  const started = clock();
  // Read again: the checks above took time, and the wait below only covers what follows this line.
  const now = await stored();
  if (now.error) return fail(502, now.error);
  if (now.doc) return settled();
  const put = await store.putAyatoriObject(botWeekKey(bot, week), new TextEncoder().encode(text), { contentType: 'application/json' });
  await put.body?.cancel().catch(() => {});
  if (put.status < 200 || put.status >= 300) return fail(502, `store-write-failed-${put.status}`);
  if (clock() - started > WRITE_MS) return fail(503, 'write-took-too-long-ask-again', { 'retry-after': '10' });
  return settled();
}
