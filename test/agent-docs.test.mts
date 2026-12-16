// /llms.txt and /llms-full.txt (item 875): served as written in docs/agents/, and every route,
// header, setting and error code they name exists in the implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENV, NOW, fakeStore } from './worker-fixtures.mts';
import { handle, AGENT_DOCS_CACHE_CONTROL } from '../worker/src/index.mts';
import { render, OUT } from '../scripts/gen-agent-docs.mts';
import { rawCid } from '../src/cid.mts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const LLMS = read('docs/agents/llms.txt');
const FULL = read('docs/agents/llms-full.txt');
const DOCS = { '/llms.txt': LLMS, '/llms-full.txt': FULL };
const WRANGLER = read('worker/wrangler.jsonc');

// The implementation the docs describe: the Worker, its config, and the shared src/ modules it uses.
const workerSrc = fs.readdirSync(path.join(root, 'worker/src')).filter((f) => f.endsWith('.mts') && !f.includes('.generated.'))
  .map((f) => read(`worker/src/${f}`)).join('\n');
const sharedSrc = ['cid', 'car', 'dag', 'block', 'receipt', 'cacao', 'cli', 'verify-receipt'].map((m) => read(`src/${m}.mts`)).join('\n');
const IMPL = `${workerSrc}\n${sharedSrc}\n${WRANGLER}`;

const deps = () => ({ fetchImpl: fakeStore().fetchImpl, now: NOW });
const req = (p, method = 'GET', host = 'yataverse.com') => new Request(`https://${host}${p}`, { method });

/** Inline `code` spans outside fenced blocks. */
function inlineCode(text) {
  const out = [];
  for (const part of text.split(/^```[^\n]*\n[\s\S]*?^```$/m)) for (const m of part.matchAll(/`([^`\n]+)`/g)) out.push(m[1]);
  return out;
}

test('the generated module is up to date with docs/agents/', () => {
  assert.equal(fs.readFileSync(OUT, 'utf8'), render(), 'run pnpm agent-docs');
});

test('GET and HEAD /llms.txt and /llms-full.txt serve the docs as text/plain with Cache-Control', async () => {
  for (const [p, text] of Object.entries(DOCS)) {
    const r = await handle(req(p), ENV, deps());
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(r.headers.get('cache-control'), AGENT_DOCS_CACHE_CONTROL);
    assert.match(AGENT_DOCS_CACHE_CONTROL, /^public, max-age=\d+$/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(await r.text(), text);
    assert.equal(r.headers.get('content-length'), String(Buffer.byteLength(text)));
    const h = await handle(req(p, 'HEAD'), ENV, deps());
    assert.equal(h.status, 200);
    assert.equal(await h.text(), '');
    assert.equal(h.headers.get('content-length'), String(Buffer.byteLength(text)));
    const post = await handle(req(p, 'POST'), ENV, deps());
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, HEAD');
  }
  // A site on the name plane is not the API: it does not answer with these files.
  const named = await handle(req('/llms.txt', 'GET', 'example.itonami.app'), { ...ENV, NAME_PLANE_SUFFIXES: '.itonami.app' }, deps());
  assert.notEqual(await named.text(), LLMS);
});

test('llms.txt follows the llmstxt.org shape: H1, blockquote summary, H2 sections of links', () => {
  const lines = LLMS.split('\n');
  assert.match(lines[0], /^# \S/);
  assert.match(lines.find((l, i) => i > 0 && l.trim() !== ''), /^> \S/);
  assert.equal(lines.filter((l) => /^# /.test(l)).length, 1);
  const sections = lines.filter((l) => /^## /.test(l));
  assert.ok(sections.length >= 4);
  assert.ok(sections.includes('## Optional'));
  for (const m of LLMS.matchAll(/\]\(([^)]+)\)/g)) assert.match(m[1], /^https:\/\//, m[1]);
  assert.match(LLMS, /\]\(https:\/\/yataverse\.com\/llms-full\.txt\)/);
});

test('every path the docs name is a route of the Worker', async () => {
  const cid = rawCid(Buffer.from('agent docs'));
  const paths = new Set();
  for (const text of [LLMS, FULL]) {
    for (const m of text.matchAll(/https:\/\/yataverse\.com(\/[^\s)`'"]*)/g)) paths.add(m[1]);
    for (const m of text.matchAll(/(?:GET|HEAD|PUT|POST)(?:\|(?:GET|HEAD|PUT|POST))* (\/[^\s`?\]),]*)/g)) paths.add(m[1]);
    for (const m of text.matchAll(/`(\/[a-z.][^\s`?]*)`/g)) paths.add(m[1]);
  }
  assert.ok(paths.size >= 10, [...paths].join(' '));
  for (const raw of paths) {
    if (/<(revision|policy cid)>/.test(raw)) continue;                 // a revision is checked below
    const p = raw.replace(/<(cid|root|denied-cid)>/g, cid).replace(/\.$/, '');
    const isWrite = p === '/ipfs/' || p === '/ipfs';
    const r = await handle(req(p, isWrite ? 'POST' : 'GET'), ENV, deps());
    const body = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
    assert.ok(!(r.status === 404 && body?.error === 'not-found'), `${raw} is not a route`);
  }
  const current = await (await handle(req('/.well-known/yataverse-policy/current.json'), ENV, deps())).json();
  const byRevision = await handle(req(`/.well-known/yataverse-policy/${current.revision}.json`), ENV, deps());
  assert.equal(byRevision.status, 200);
});

test('every setting the docs name is read by the Worker or set in wrangler.jsonc', () => {
  const names = new Set([...`${LLMS}\n${FULL}`.matchAll(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g)].map((m) => m[0]));
  assert.ok(names.has('MAX_BLOCK_BYTES') && names.has('WRITE_REQUEST_LIMITER') && names.has('X402_PRICE_PER_MIB'));
  for (const n of names) assert.ok(new RegExp(`\\b${n}\\b`).test(IMPL), `${n} is not in the implementation`);
  // Values the docs state must be the configured ones.
  const v = (k) => new RegExp(`"${k}": "([^"]*)"`).exec(WRANGLER)?.[1];
  assert.equal(v('X402_PRICE_PER_MIB'), '10000');
  assert.equal(v('X402_PRICE_MIN'), '1000');
  assert.equal(v('X402_NETWORK'), 'eip155:8453');
  assert.equal(v('MAX_BLOCK_BYTES'), String(16 * 1024 * 1024));
  assert.equal(v('SERVICE_AUTH_AUD'), 'did:web:yataverse.com');
  assert.equal(v('SERVICE_AUTH_PDS'), 'https://pds.aozora.app, https://pds.yataverse.com, https://yataverse-pds-staging.04-feasts-minded.workers.dev');
  assert.equal(v('CACAO_AUD'), 'https://yataverse.com');
  assert.equal(v('CACAO_DOMAIN'), 'yataverse.com');
  assert.match(WRANGLER, /"name": "WRITE_REQUEST_LIMITER"[^}]*"limit": 60, "period": 60/);
  assert.match(WRANGLER, /"name": "WRITE_MIB_LIMITER"[^}]*"limit": 64, "period": 60/);
  assert.match(IMPL, /DEFAULT_MAX_CAR_BLOCKS = 256/);
  assert.match(IMPL, /DEFAULT_MAX_CAR_BYTES = 32 \* 1024 \* 1024/);
  assert.match(IMPL, /NONCE_TTL_S = 120/);
});

test('every header and error code the docs name exists in the implementation', () => {
  const lower = IMPL.toLowerCase();
  const headers = new Set([...`${LLMS}\n${FULL}`.matchAll(/\b(Yataverse-[A-Za-z-]*[A-Za-z]|PAYMENT-[A-Z]+|Retry-After|WWW-Authenticate|Content-Range|If-Range)\b/g)].map((m) => m[1].toLowerCase()));
  assert.ok(headers.has('payment-required') && headers.has('payment-signature') && headers.has('yataverse-request-id'));
  for (const h of headers) assert.ok(lower.includes(h), `header ${h}`);
  const codes = inlineCode(`${LLMS}\n${FULL}`)
    .flatMap((c) => c.split(/,\s*/))
    .map((c) => c.replace(/:<[^>]+>$/, ''))
    .filter((c) => /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(c));
  assert.ok(codes.length > 40, `${codes.length} codes`);
  for (const c of new Set(codes)) assert.ok(IMPL.includes(c), `error code or token ${c} is not in the implementation`);
});

test('the docs carry no secret, key id, internal URL or recipient address', () => {
  const text = `${LLMS}\n${FULL}`;
  assert.doesNotMatch(text, /0x[0-9a-fA-F]{64}/, 'no 32-byte hex value (key ids, revisions, digests)');
  const v = (k) => new RegExp(`"${k}": "([^"]*)"`).exec(WRANGLER)?.[1];
  for (const k of ['X402_PAY_TO', 'X402_FACILITATOR_URL', 'READ_FALLBACK_URL', 'FOUNDRY_OAUTH_JWKS', 'FOUNDRY_ONTOLOGY_RID']) {
    assert.ok(v(k), k);
    assert.ok(!text.includes(v(k)), `${k} value is in the docs`);
  }
  for (const did of v('CACAO_WRITER_DIDS').split(',')) assert.ok(!text.includes(did.trim()));
  for (const m of WRANGLER.matchAll(/"x": "([A-Za-z0-9_-]{43})"/g)) assert.ok(!text.includes(m[1]), 'receipt public key');
  assert.doesNotMatch(text, /\bB2_[A-Z_]+|RECEIPT_SIGNING_KEY|CACAO_NONCE_SECRET|WRITE_TOKEN_SHA256|bucket"\s*:\s*"[a-z]/);
  // Retention of receipts is designed but not applied (docs/receipt-retention-erasure.md): not published.
  assert.doesNotMatch(text, /180 days|180-day/i);
});

test('the landing page links to /llms.txt', async () => {
  const r = await handle(req('/'), ENV, deps());
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<link rel="alternate" type="text\/plain" href="\/llms\.txt"/);
});
