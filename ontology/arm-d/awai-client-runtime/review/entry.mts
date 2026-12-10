// Common-entry vectors for review (AWAI-4320, item 839). Review only: not Arm D inputs, not hidden tests.
// Confirmation tooling.
//
//   node review/entry.mts            # write review/entry-cases.json
//   node review/entry.mts --check    # exit 1 when review/entry-cases.json is stale
//
// Each case is raw input bytes (base64) and a config value. They check the common entry adopted by
// AwaiSpec (msg_7f4b55e4ce29, diff.md §5.1-5.2): several entry violations at once must yield only the
// first one in the order UTF-8 → BOM → JSON → duplicate keys (after escape decoding, every depth) →
// config keys → requested → origins, and the validator must not run. Expected values:
//   - a rejection: written per case from that adopted order (`expectedResult.verdict = reject-input`);
//   - a case that passes the entry: the pinned clientRuntimeProblems result, computed here.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, '..');
const root = path.resolve(pkg, '../../..');
const PIN = { path: 'lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js', sha256: '8401a32a1d44de79e4751a9ee292e55446067b518d45d071888112ed81872755' };
const sourceFile = path.resolve(root, process.env.ARMD_KOTOBA_DIR ?? '.agent-output/839/kotoba', PIN.path);
if (createHash('sha256').update(readFileSync(sourceFile)).digest('hex') !== PIN.sha256) { console.error('entry: pinned source sha256 mismatch'); process.exit(2); }
const { clientRuntimeProblems } = await import(pathToFileURL(sourceFile).href);

type Diag = { field: string; error: string };
const vectors = JSON.parse(readFileSync(path.join(pkg, 'fixtures/public-vectors.json'), 'utf8'));
const declared = vectors.cases.find((c: { id: string }) => c.id === 'declared').input;
const config = vectors.config as { requested: string[]; origins: string[] };
const text = (s: string) => Buffer.from(s, 'utf8');
const json = (v: unknown) => JSON.stringify(v);
const base = json(declared);
const bom = Buffer.from([0xef, 0xbb, 0xbf]);
const cat = (...parts: (Buffer | string)[]) => Buffer.concat(parts.map((p) => (typeof p === 'string' ? text(p) : p)));
// The declared descriptor with `extra` spliced in as raw JSON members right after the opening brace.
const withMembers = (extra: string, value = base) => `{${extra},${value.slice(1)}`;
// The disclosure object of operation 0 with raw members spliced in (a duplicate deep in the tree).
const deep = (extra: string) => base.replace('"disclosure":{', `"disclosure":{${extra},`);

type Spec = { id: string; purpose: string; bytes: Buffer; config?: unknown; reject?: Diag };
const reject = (field: 'input' | 'config', error: string): Diag => ({ field, error });
const specs: Spec[] = [
  // Several violations at once: only the first in the adopted order.
  { id: 'all-violations', purpose: 'invalid UTF-8, BOM, broken JSON, duplicate key and a bad config together', bytes: cat(bom, '{"a":1,"a":', Buffer.from([0xff]), '}'), config: 'x', reject: reject('input', 'invalid-utf8') },
  { id: 'bom+json+duplicate+config', purpose: 'BOM, broken JSON, duplicate key and a bad config', bytes: cat(bom, '{"a":1,"a":2'), config: null, reject: reject('input', 'byte-order-mark') },
  { id: 'json+duplicate+config', purpose: 'broken JSON with a duplicate key and a bad config', bytes: text('{"a":1,"a":2,}'), config: {}, reject: reject('input', 'invalid-json') },
  { id: 'duplicate+config', purpose: 'a duplicate key and a config without keys', bytes: text(withMembers('"schema":"x"')), config: {}, reject: reject('input', 'duplicate-key') },
  { id: 'config-keys+requested+origins', purpose: 'config without origins whose requested is not an array', bytes: text(base), config: { requested: 'catalog/read' }, reject: reject('config', 'missing-config-key') },
  { id: 'requested+origins', purpose: 'both requested and origins are strings', bytes: text(base), config: { requested: 'catalog/read', origins: 'https://app.example' }, reject: reject('config', 'invalid-requested') },
  // UTF-8.
  { id: 'utf8:invalid-byte', purpose: 'a 0xFF byte inside a string', bytes: cat(base.slice(0, 20), Buffer.from([0xff]), base.slice(20)), reject: reject('input', 'invalid-utf8') },
  { id: 'utf8:overlong', purpose: 'overlong encoding of "/"', bytes: cat('{"a":"', Buffer.from([0xc0, 0xaf]), '"}'), reject: reject('input', 'invalid-utf8') },
  { id: 'utf8:surrogate', purpose: 'an encoded UTF-16 surrogate (ED A0 80)', bytes: cat('{"a":"', Buffer.from([0xed, 0xa0, 0x80]), '"}'), reject: reject('input', 'invalid-utf8') },
  { id: 'utf8:truncated', purpose: 'a truncated three-byte sequence at the end', bytes: cat('{"a":"x"}', Buffer.from([0xe3, 0x81])), reject: reject('input', 'invalid-utf8') },
  // BOM.
  { id: 'bom:valid-json', purpose: 'a BOM before otherwise valid input', bytes: cat(bom, base), reject: reject('input', 'byte-order-mark') },
  { id: 'bom:after-space', purpose: 'U+FEFF after a space is not a BOM; it is not JSON whitespace either', bytes: cat(' ', bom, base), reject: reject('input', 'invalid-json') },
  { id: 'bom:escaped-in-string', purpose: 'U+FEFF written as an escape inside a string value passes the entry', bytes: text(base.replace('"Synthetic recipient"', '"\\ufeffSynthetic recipient"')) },
  // JSON syntax.
  { id: 'json:empty', purpose: 'no bytes', bytes: Buffer.alloc(0), reject: reject('input', 'invalid-json') },
  { id: 'json:two-values', purpose: 'two JSON values', bytes: text('{}{}'), reject: reject('input', 'invalid-json') },
  { id: 'json:nan', purpose: 'a NaN literal', bytes: text('{"a":NaN}'), reject: reject('input', 'invalid-json') },
  { id: 'json:comment', purpose: 'a comment', bytes: text(`/*c*/${base}`), reject: reject('input', 'invalid-json') },
  { id: 'json:single-quotes', purpose: 'a single-quoted string', bytes: text("{'a':1}"), reject: reject('input', 'invalid-json') },
  { id: 'json:control-char', purpose: 'a raw U+0001 inside a string', bytes: text('{"a":"\u0001"}'), reject: reject('input', 'invalid-json') },
  { id: 'json:whitespace', purpose: 'tabs and CR/LF around the value pass the entry', bytes: text(`\t\r\n${base}\r\n`) },
  { id: 'json:huge-exponent', purpose: '1e400 parses (as Infinity) and passes the entry', bytes: text(base.replace('"version":1', '"version":1e400')) },
  { id: 'json:lone-surrogate-escape', purpose: 'a lone surrogate escape is valid JSON', bytes: text(base.replace('"Synthetic recipient"', '"\\ud800"')) },
  // Duplicate keys, compared after escape decoding, at every depth.
  { id: 'duplicate:top', purpose: 'the same key twice at the top', bytes: text(withMembers('"schema":"kotoba.app.client-runtime.v1"')), reject: reject('input', 'duplicate-key') },
  { id: 'duplicate:escaped', purpose: '"schema" and "\\u0073chema"', bytes: text(withMembers('"\\u0073chema":"kotoba.app.client-runtime.v1"')), reject: reject('input', 'duplicate-key') },
  { id: 'duplicate:escaped-solidus', purpose: '"a/b" and "a\\/b"', bytes: text('{"a/b":1,"a\\/b":2}'), reject: reject('input', 'duplicate-key') },
  { id: 'duplicate:astral', purpose: 'a raw U+1F600 key and its surrogate-pair escape', bytes: text('{"\u{1F600}":1,"\\ud83d\\ude00":2}'), reject: reject('input', 'duplicate-key') },
  { id: 'duplicate:deep', purpose: 'a duplicate inside operations[0].disclosure', bytes: text(deep('"country":"JP"')), reject: reject('input', 'duplicate-key') },
  { id: 'duplicate:in-array', purpose: 'a duplicate inside an object in an array', bytes: text('{"a":[1,{"b":1,"b":1}]}'), reject: reject('input', 'duplicate-key') },
  { id: 'duplicate:proto', purpose: '"__proto__" twice', bytes: text('{"__proto__":1,"__proto__":2}'), reject: reject('input', 'duplicate-key') },
  { id: 'not-duplicate:normalization', purpose: 'NFC and NFD spellings are different keys (no normalization)', bytes: text(withMembers('"é":1,"é":2')) },
  { id: 'not-duplicate:case', purpose: '"Schema" and "schema" are different keys', bytes: text(withMembers('"Schema":"x"')) },
  { id: 'not-duplicate:siblings', purpose: 'the same key in two sibling objects', bytes: text('{"a":{"k":1},"b":{"k":1}}') },
  // Config.
  { id: 'config:null', purpose: 'config is null', bytes: text(base), config: null, reject: reject('config', 'missing-config-key') },
  { id: 'config:array', purpose: 'config is an array', bytes: text(base), config: [[], []], reject: reject('config', 'missing-config-key') },
  { id: 'config:no-requested', purpose: 'config has origins only', bytes: text(base), config: { origins: [] }, reject: reject('config', 'missing-config-key') },
  { id: 'config:requested-object', purpose: 'requested is an object', bytes: text(base), config: { requested: {}, origins: [] }, reject: reject('config', 'invalid-requested') },
  { id: 'config:requested-null', purpose: 'requested is null', bytes: text(base), config: { requested: null, origins: [] }, reject: reject('config', 'invalid-requested') },
  { id: 'config:origins-string', purpose: 'origins is one string (not read as one origin)', bytes: text(base), config: { requested: ['catalog/read'], origins: 'https://app.example' }, reject: reject('config', 'invalid-origins') },
  { id: 'config:origins-object', purpose: 'origins is an object', bytes: text(base), config: { requested: ['catalog/read'], origins: {} }, reject: reject('config', 'invalid-origins') },
  { id: 'config:requested-elements', purpose: 'requested holds a number and null: not coerced, not rejected at the entry', bytes: text(base), config: { requested: [1, null, 'catalog/read'], origins: [] } },
  { id: 'config:requested-wrong-type', purpose: 'requested holds only a non-string', bytes: text(base), config: { requested: [1], origins: [] } },
  { id: 'config:origins-elements', purpose: 'origins holds an empty string, a number and the service origin', bytes: text(base), config: { requested: ['catalog/read'], origins: ['', 1, 'https://service.example'] } },
  { id: 'config:extra-key', purpose: 'config has an extra key: not rejected', bytes: text(base), config: { requested: ['catalog/read'], origins: [], extra: true } },
  { id: 'config:valid', purpose: 'the public vector config', bytes: text(base), config },
];

const sourceName = path.basename(PIN.path);
function pinned(value: unknown, cfg: { requested: unknown; origins: unknown }) {
  try {
    const diagnostics = clientRuntimeProblems(value, cfg.requested, cfg.origins) as Diag[];
    return { verdict: diagnostics.length ? 'refuse' : 'allow', diagnostics };
  } catch (e) {
    const line = String((e as Error).stack ?? '').split('\n').find((l) => l.includes(sourceName))?.match(/:(\d+):\d+\)?$/)?.[1];
    return { verdict: 'exception', diagnostics: [{ field: 'client-runtime', error: 'contract-exception' }], exception: { name: (e as Error).constructor.name, at: `js:${line}` } };
  }
}
const cases = specs.map((s) => {
  const cfg = Object.hasOwn(s, 'config') ? s.config : config;
  const expectedResult = s.reject ? { verdict: 'reject-input', diagnostics: [s.reject] } : pinned(JSON.parse(s.bytes.toString('utf8')), cfg as { requested: unknown; origins: unknown });
  return { id: `entry:${s.id}`, purpose: s.purpose, inputBase64: s.bytes.toString('base64'), config: cfg, expectedResult };
});
const out = `${JSON.stringify({ schema: 'awai.arm-d.entry-cases.v1', status: 'review-only common-entry vectors (AwaiSpec msg_7f4b55e4ce29, diff.md §5.1-5.2): not Arm D inputs, not hidden tests',
  generator: 'review/entry.mts', expected: 'reject-input cases: the adopted entry order; other cases: the pinned clientRuntimeProblems', config, cases }, null, 1)}\n`;
const file = path.join(here, 'entry-cases.json');
if (process.argv.includes('--check')) {
  let current = ''; try { current = readFileSync(file, 'utf8'); } catch { /* missing */ }
  if (current !== out) { console.error('review/entry-cases.json is stale; run node review/entry.mts'); process.exit(1); }
  console.log(`review/entry-cases.json matches (${cases.length} cases)`);
} else {
  writeFileSync(file, out);
  console.log(`wrote review/entry-cases.json (${cases.length} cases; ${cases.filter((c) => c.expectedResult.verdict === 'reject-input').length} reject-input)`);
}
