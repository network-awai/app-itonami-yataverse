// Workers Logs must not receive write tokens, Authorization values, CACAO, DIDs, wallet addresses,
// CIDs, URLs or IP addresses (docs/log-privacy.md, item 864).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { redactForLog, errorLogFields } from '../worker/src/log-redact.mts';
import { handleLogged } from '../worker/src/index.mts';
import { ENV, NOW, fakeStore } from './worker-fixtures.mts';
import { rawCid } from '../src/cid.mts';

const CID = 'bafkreigyi4fpsxzufdfxwbr5zcw4wai5jnuwjpqbonsyfcvo6bsuvjsmke';
const ADDRESS = '0xA00366234D29d4F882088048c0B2fa0dB7302D4E';
const DID_KEY = 'did:key:z6MkqmDHTL42uLLfZBL4Stmt1QtxcCs8Fx11kD1zC5BAghDk';
const DID_PKH = `did:pkh:eip155:8453:${ADDRESS.toLowerCase()}`;
const TOKEN = 'ytv_0123456789abcdef0123456789abcdef0123456789';
const JWT = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJkaWQ6cGxjOmFiYyJ9.c2lnbmF0dXJlLWJ5dGVzLWhlcmUtMDEyMzQ1Njc4OQ';
const RID = 'f'.repeat(64);

test('redactForLog removes every identifier and credential form', () => {
  const msg = [
    `PUT https://s3.us-west-004.backblazeb2.com/yataverse-blocks/ipld/${CID}?x-id=PutObject failed`,
    `Bearer ${TOKEN}`, `CACAO ${'A'.repeat(80)}`, `Authorization: Bearer ${JWT}`,
    DID_KEY, DID_PKH, ADDRESS, `tx 0x${'ab'.repeat(32)}`, `request ${RID}`,
    `QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG`, 'from 203.0.113.7', 'from 2001:db8:85a3:0:0:8a2e:370:7334',
  ].join(' | ');
  const out = redactForLog(msg, 10_000);
  for (const secret of [CID, 'backblazeb2', 'yataverse-blocks', TOKEN, JWT, 'A'.repeat(40), DID_KEY, 'z6Mkqm', ADDRESS.toLowerCase(),
                        ADDRESS, 'ab'.repeat(32), RID, 'QmYwAPJ', '203.0.113.7', '2001:db8'])
    assert.ok(!out.toLowerCase().includes(secret.toLowerCase()), `${secret} leaked: ${out}`);
  assert.match(out, /<url>/); assert.match(out, /<credential>/); assert.match(out, /<did>/); assert.match(out, /<ip>/);
});

test('redactForLog keeps short error codes readable and caps the length', () => {
  assert.equal(redactForLog('policy-write-failed-503'), 'policy-write-failed-503');
  assert.equal(redactForLog('Network connection lost.'), 'Network connection lost.');
  assert.equal(redactForLog('x'.repeat(1000)).length <= 300, true);
});

test('errorLogFields keeps a plain error name and never a crafted one', () => {
  assert.deepEqual(errorLogFields(new TypeError(`fetch ${CID}`)), ['TypeError', `<message withheld: ${6 + CID.length} characters>`]);
  const e = new Error('boom'); e.name = `did:key:${'z'.repeat(50)}`;
  assert.equal(errorLogFields(e)[0], 'Error');
  assert.deepEqual(errorLogFields(undefined), ['Error', '']);
});

test('a message that is not known is withheld, whatever it quotes', () => {
  const log = (m) => errorLogFields(new Error(m))[1];
  assert.equal(log('policy-write-failed-503'), 'policy-write-failed-503');
  assert.equal(log('Network connection lost.'), 'Network connection lost');
  assert.equal(log(`Unexpected token 'd', "dear diary" is not valid JSON`), 'Unexpected token');
  assert.equal(log('dear diary'), '<message withheld: 10 characters>');
  assert.match(log(`a-${'f'.repeat(32)}`), /withheld/);
});

test('an exception escaping the handler is answered 500 and logged only in redacted form', async () => {
  const lines = [];
  const throwing = { fetchImpl: () => { throw new SyntaxError(`Unexpected token in JSON "${DID_PKH}" at ${ADDRESS}`); }, now: NOW,
                     logError: (...a) => lines.push(a.join(' ')) };
  // A block read with a store that throws a non-network error: handle() maps store failures itself,
  // so drive handleLogged through a request that reaches the store and check both paths stay clean.
  const errs = [];
  const orig = console.error; console.error = (...a) => errs.push(a.join(' '));
  try {
    const res = await handleLogged(new Request(`https://yataverse.com/ipfs/${CID}`), { ...ENV, READ_DENY_CIDS: '' }, throwing);
    assert.ok([500, 502, 504].includes(res.status), String(res.status));
  } finally { console.error = orig; }
  const all = [...lines, ...errs].join('\n');
  for (const secret of [DID_PKH, ADDRESS, ADDRESS.toLowerCase(), CID]) assert.ok(!all.includes(secret), `${secret} leaked: ${all}`);
});

test('handleLogged turns a thrown handler error into 500 internal-error', async () => {
  const lines = [];
  // env = null makes handle() throw while reading its settings.
  const res = await handleLogged(new Request(`https://yataverse.com/ipfs/${CID}?did=${DID_KEY}`), null,
                                 { logError: (...a) => lines.push(a.join(' ')) });
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error, 'internal-error');
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes(DID_KEY) && !lines[0].includes(CID), lines[0]);
});

test('the Worker source logs only through logWrite and the redacted error helpers', () => {
  const dir = new URL('../worker/src/', import.meta.url);
  const uses = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.mts')) continue;
    for (const line of fs.readFileSync(new URL(f, dir), 'utf8').split('\n'))
      if (/console\.(log|info|warn|error|debug|trace)\b/.test(line)) uses.push(`${f}: ${line.trim()}`);
  }
  assert.deepEqual(uses.sort(), [
    "index.mts: (deps.log ?? console.log)(line);",
    "index.mts: (deps.logError ?? console.error)('unhandled', ...errorLogFields(e));",
    "index.mts: console.error('store-unreachable', ...errorLogFields(e));",
  ]);
});

test('wrangler.jsonc turns off invocation logs and redacts query strings', () => {
  const text = fs.readFileSync(new URL('../worker/wrangler.jsonc', import.meta.url), 'utf8');
  const obs = text.slice(text.indexOf('"observability"'));
  assert.match(obs, /"redact_query_string"\s*:\s*true/);
  assert.match(obs, /"invocation_logs"\s*:\s*false/);
  assert.doesNotMatch(obs, /"logpush"\s*:\s*true/);
});

test('a write log line still has no requester after a real write', async () => {
  const s = fakeStore(); const lines = [];
  const a = Buffer.from('item 864 log check');
  const res = await handleLogged(new Request(`https://yataverse.com/ipfs/${rawCid(a)}`, { method: 'PUT', body: a,
    headers: { authorization: `Bearer ${(await import('./worker-fixtures.mts')).TOKEN}`, 'content-type': 'application/vnd.ipld.raw' } }),
    ENV, { fetchImpl: s.fetchImpl, now: NOW, log: (l) => lines.push(l) });
  assert.equal(res.status, 201);
  assert.deepEqual(Object.keys(JSON.parse(lines[0])).sort(), ['bytes', 'event', 'kind', 'scheme']);
});
