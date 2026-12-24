// bot-status-latest/v1 (AWAI-359): public read, token write, no free text, never older than what is stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENV, NOW, TOKEN, fakeStore } from './worker-fixtures.mts';
import { handle } from '../worker/src/index.mts';
import { BOT_STATUS_LATEST_OBJECT_KEY, validateBotStatusLatest } from '../worker/src/bot-status-latest.mts';

const URL_LATEST = 'https://yataverse.com/api/v1/bot-status/latest';
const at = (min: number) => new Date(NOW().getTime() + min * 60_000).toISOString();
const bot = { name: 'itonami-kenkyu-cycle', health: 'ok', everySec: 86400, lastRunAt: at(-30) };
const doc = (over: object = {}) => ({ schemaVersion: 'itonami.bot-status-latest/v1', at: at(0), host: 'gad', bots: [bot], stateCopy: null, ...over });
const put = (body: unknown, auth = `Bearer ${TOKEN}`) =>
  new Request(URL_LATEST, { method: 'PUT', body: JSON.stringify(body), headers: { authorization: auth, 'content-type': 'application/json' } });
const deps = (s: ReturnType<typeof fakeStore>) => ({ fetchImpl: s.fetchImpl, now: NOW });
const send = async (s: ReturnType<typeof fakeStore>, r: Request) => {
  const res = await handle(r, ENV, deps(s));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

test('404 before the first status; then a public read returns exactly what was written', async () => {
  const s = fakeStore();
  assert.equal((await send(s, new Request(URL_LATEST))).status, 404);
  const copy = { at: at(-60), indexSha256: 'a'.repeat(64), bytes: 9 };
  assert.equal((await send(s, put(doc({ stateCopy: copy })))).status, 200);
  assert.ok(s.objects.has(`ipld/${BOT_STATUS_LATEST_OBJECT_KEY}`));
  const read = await send(s, new Request(URL_LATEST));
  assert.deepEqual([read.status, read.body], [200, doc({ stateCopy: copy })]);
});

test('a write needs the token, and an older or future status is refused', async () => {
  const s = fakeStore();
  assert.equal((await send(s, put(doc(), 'Bearer wrong'))).status, 401);
  assert.equal(s.objects.size, 0);
  assert.equal((await send(s, put(doc()))).status, 200);
  assert.deepEqual((await send(s, put(doc({ at: at(-1) })))).body.error, 'older-than-stored');
  assert.deepEqual((await send(s, put(doc({ at: at(30) })))).body.error, 'at-in-the-future');
});

test('free text cannot get in: unknown fields and malformed values are refused', () => {
  assert.equal(typeof validateBotStatusLatest(doc()), 'object');
  for (const [bad, why] of [
    [doc({ note: 'x' }), 'unexpected-fields'],
    [doc({ bots: [{ ...bot, detail: 'error at /home/x' }] }), 'unexpected-bot-fields'],
    [doc({ bots: [{ ...bot, name: 'some person' }] }), 'invalid-bot-name'],
    [doc({ bots: [{ ...bot, health: 'fine' }] }), 'invalid-bot-health'],
    [doc({ bots: [bot, bot] }), 'duplicate-bot-name'],
    [doc({ bots: [] }), 'invalid-bots'],
    [doc({ bots: [{ ...bot, evaluation: 'good' }] }), 'invalid-bot-evaluation'],
    [doc({ outcome: { measure: 'x-y', since: at(0), found: 1, ended: 0, note: 'x' } }), 'unexpected-outcome-fields'],
    [doc({ outcome: { measure: 'x-y', since: at(0), found: 1, ended: 2 } }), 'invalid-outcome'],
    [doc({ outcome: { measure: 'free text here', since: at(0), found: 1, ended: 0 } }), 'invalid-outcome'],
    [doc({ stateCopy: { at: at(0), indexSha256: 'zz', bytes: 1 } }), 'invalid-stateCopy'],
  ] as const) assert.equal(validateBotStatusLatest(bad), why);
});

test('held, paused, the evaluation and the outcome are accepted, and a status without them still is', () => {
  const full = doc({
    bots: [{ ...bot, health: 'held', evaluation: 'fail' }, { ...bot, name: 'itonami-honne-shushu', health: 'paused', evaluation: 'none' }],
    outcome: { measure: 'public-page-fault-ended', since: at(-60), found: 0, ended: 0 },
  });
  assert.deepEqual(validateBotStatusLatest(full), full);
  assert.deepEqual(validateBotStatusLatest(doc()), doc());
});
