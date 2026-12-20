// Python 3 boundary vectors for review (AWAI-4320, item 839). Review only: not Arm D inputs, not hidden
// tests. Confirmation tooling.
//
//   node review/boundary.mts            # write review/boundary-cases.json
//   node review/boundary.mts --check    # exit 1 when review/boundary-cases.json is stale
//   python3 -I review/python_naive.py review/boundary-cases.json review/python-naive.json
//
// Two parts, both with the pinned JS as the expected value:
//   - `primitives`: one operation the contract performs (a regex from the pinned source, `.length`,
//     `.trim()`, `toLowerCase`, ToString, JSON numbers and safe integers, the WHATWG URL parser) on a
//     boundary value. `js` is its result in this ECMAScript engine. python_naive.py computes the same
//     operation the obvious Python 3 way and lists where the two differ.
//   - `cases`: whole descriptors that put those boundary values where the contract reads them.
//     `expectedResult` is the pinned clientRuntimeProblems result; verify.mts --cases compares Arm D
//     and the reference with it.
// Regexes are read from the pinned source by constant name (sha256 checked); none is copied by hand.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, '..');
const root = path.resolve(pkg, '../../..');
const PIN = { path: 'lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js', sha256: '8401a32a1d44de79e4751a9ee292e55446067b518d45d071888112ed81872755' };
const sourceFile = path.resolve(root, process.env.ARMD_KOTOBA_DIR ?? '.agent-output/839/kotoba', PIN.path);
const source = readFileSync(sourceFile);
if (createHash('sha256').update(source).digest('hex') !== PIN.sha256) { console.error('boundary: pinned source sha256 mismatch'); process.exit(2); }
const { clientRuntimeProblems } = await import(pathToFileURL(sourceFile).href);
const lines = source.toString('utf8').split('\n');

// A regex literal of the pinned source: by constant name, or the first literal on a given line.
function regexAt(selector: string | number): { source: string; flags: string; at: string } {
  const index = typeof selector === 'number' ? selector - 1 : lines.findIndex((l) => new RegExp(`^(?:export )?const ${selector} = /`).test(l));
  const text = lines[index] ?? '';
  // Start of the literal: after `= ` for a constant, else the first `/` that follows `!`, `(` or `&& `.
  const start = typeof selector === 'number' ? text.search(/(?<=[!(]|&& )\/(?!\/)/) : text.indexOf('= /') + 2;
  if (start < 0 || text[start] !== '/') throw new Error(`no regex at ${selector}`);
  let i = start + 1, inClass = false;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '[') inClass = true; else if (ch === ']') inClass = false; else if (ch === '/' && !inClass) break;
  }
  const flags = /^[a-z]*/.exec(text.slice(i + 1))![0];
  return { source: text.slice(start + 1, i), flags, at: `js:${index + 1}` };
}

type Primitive = { id: string; area: string; kind: string; args: unknown[]; js: unknown; contract: string; naive: string };
const primitives: Primitive[] = [];
const prim = (id: string, area: string, kind: string, args: unknown[], js: unknown, contract: string, naive: string) => primitives.push({ id, area, kind, args, js, contract, naive });
const re = (id: string, area: string, rx: { source: string; flags: string; at: string }, subject: string, naive = 're.search(pattern, s) with the JS source as written') =>
  prim(id, area, 'regex-test', [rx.source, rx.flags, subject], new RegExp(rx.source, rx.flags).test(subject), rx.at, naive);

// ---------------------------------------------------------------- regex and UTF-16
const NAME = regexAt('NAME');
const ORIGIN = regexAt('ORIGIN');
const GENERIC = regexAt(445);
const DOTTED = regexAt(69);
const PROTOCOL = regexAt(361);
const CONTROL = regexAt(157);
const LONE = regexAt(159);
re('regex:dollar-trailing-newline', 'regex', NAME, 'catalog\n');
re('regex:dollar-plain', 'regex', NAME, 'catalog');
re('regex:space-class-feff', 'regex', GENERIC, 'https://a﻿.example');
re('regex:space-class-x1c', 'regex', GENERIC, 'https://a\u001c.example');
re('regex:space-class-nbsp', 'regex', GENERIC, 'https://a .example');
re('regex:digit-arabic-indic', 'regex', DOTTED, '١.2.3.4');
re('regex:digit-fullwidth', 'regex', PROTOCOL, '/ipfs/bitswap/１.2.0');
re('regex:digit-ascii', 'regex', PROTOCOL, '/ipfs/bitswap/1.2.0');
re('regex:origin-uppercase', 'regex', ORIGIN, 'https://Service.example');
re('regex:control-class-nel', 'regex', CONTROL, 'a\u0085b');
re('regex:lone-high-surrogate', 'utf16', LONE, 'a\ud800b');
re('regex:surrogate-pair', 'utf16', LONE, 'a\u{1F600}b');
re('regex:lone-low-surrogate', 'utf16', LONE, '\udc00');
prim('utf16:dot-astral', 'utf16', 'regex-test', ['^.$', '', '\u{1F600}'], /^.$/.test('\u{1F600}'), 'no u flag anywhere in the contract: every regex matches UTF-16 code units', 're.search on code points');
prim('utf16:length-astral', 'utf16', 'length', ['\u{1F600}'.repeat(61)], '\u{1F600}'.repeat(61).length, 'js:157 plainWords value.length <= max', 'len(s)');
prim('utf16:length-bmp', 'utf16', 'length', ['あ'.repeat(61)], 'あ'.repeat(61).length, 'js:157 plainWords value.length <= max', 'len(s)');
prim('utf16:json-escape-pair', 'utf16', 'json-string', ['"\\ud83d\\ude00"'], JSON.parse('"\\ud83d\\ude00"').length, 'json.loads then length', 'len(json.loads(text))');
for (const [id, s] of [['trim:feff', '﻿a'], ['trim:x1c', '\u001ca'], ['trim:ideographic-space', '　a'], ['trim:zwsp', '​a'], ['trim:nel', '\u0085a']] as const) {
  prim(`utf16:${id}`, 'utf16', 'trim', [s], s.trim(), 'js:157 plainWords value.trim()', 's.strip()');
}
for (const [id, s] of [['lower:dotted-capital-i', 'İ'], ['lower:final-sigma', 'ΑΣ'], ['lower:kelvin', 'K'], ['lower:sharp-s-capital', 'ẞ']] as const) {
  prim(`case:${id}`, 'case', 'lower', [s], s.toLowerCase(), 'js:116 clientAddressScope host.toLowerCase()', 's.lower()');
}

// ---------------------------------------------------------------- numbers and type conversion
const isSafe = (t: string) => Number.isSafeInteger(JSON.parse(t));
for (const t of ['1', '1.0', '1e2', '-0', '9007199254740991', '9007199254740992', '9007199254740993', 'true', '1e400']) {
  prim(`number:safe-integer:${t}`, 'number', 'safe-integer', [t], isSafe(t), 'js:902 limit / js:773 Number.isSafeInteger on a parsed JSON value', 'isinstance(v, int) and abs(v) <= 2**53 - 1 on json.loads(text)');
}
for (const t of ['1e21', '1e-7', '123456789012345680000', '-0', '0.1', '100', '1.5e300', 'true', 'null', '[1,[2]]', '{"a":1}']) {
  prim(`number:to-string:${t}`, 'number', 'to-string', [t], String(JSON.parse(t)), 'js:1934 / js:275 ToString of a JSON value (command id, charset)', 'str(json.loads(text))');
}
for (const s of ['0x10', ' 12 ', '', '1_000', 'Infinity', '1e3']) {
  prim(`number:to-number:${JSON.stringify(s)}`, 'number', 'to-number', [s], ((n) => (Number.isFinite(n) ? n : String(n)))(Number(s)), 'not used by the contract (limits check Number.isSafeInteger without coercion)', 'float(s), NaN on error');
}
prim('number:json-exact-big', 'number', 'json-number', ['9007199254740993'], JSON.parse('9007199254740993'), 'JSON.parse double (common entry)', 'json.loads(text)');
prim('number:json-negative-zero', 'number', 'json-number', ['-0'], Object.is(JSON.parse('-0'), -0) ? '-0' : '0', 'JSON.parse double (common entry)', 'json.loads(text) (sign kept?)');

// ---------------------------------------------------------------- WHATWG URL
const part = (s: string, component: string) => { try { return (new URL(s) as unknown as Record<string, string>)[component]; } catch { return null; } };
for (const [id, s, component, use] of [
  ['url:host-case', 'https://Service.Example', 'origin', 'js:238 validOrigin new URL(v).origin === v'],
  ['url:idna', 'https://bücher.example', 'origin', 'js:238 validOrigin'],
  ['url:idna-punycode', 'https://xn--bcher-kva.example', 'origin', 'js:238 validOrigin'],
  ['url:default-port', 'https://svc.example:443', 'origin', 'js:238 validOrigin'],
  ['url:ipv4-hex', 'https://0x7f.1', 'origin', 'js:238 validOrigin'],
  ['url:ipv4-octal', 'https://1.2.3.04', 'hostname', 'js:118-124 clientAddressScope on the parsed hostname'],
  ['url:numeric-last-label', 'https://example.1', 'origin', 'js:238 validOrigin (parse failure)'],
  ['url:percent-host', 'https://ex%61mple.com', 'origin', 'js:238 validOrigin'],
  ['url:dot-segments', 'https://example.com/a/../b', 'href', 'js:165 validHttpsUrl url.href === value'],
  ['url:empty-path', 'https://example.com', 'href', 'js:165 validHttpsUrl'],
  ['url:percent-path', 'https://example.com/%7e', 'href', 'js:165 validHttpsUrl'],
  ['url:tab-stripped', 'https://exa\tmple.com/', 'href', 'js:165 validHttpsUrl'],
  ['url:backslash', 'https:\\\\example.com\\a', 'href', 'js:165 validHttpsUrl'],
  ['url:userinfo', 'https://user@example.com/', 'username', 'js:165 validHttpsUrl !url.username'],
  ['url:ipv6-mapped', 'https://[::ffff:224.0.0.1]/', 'hostname', 'js:118-124 clientAddressScope'],
] as const) {
  prim(id, 'url', `url-${component}`, [s], part(s, component), use, 'urllib.parse.urlsplit (origin = scheme://netloc without userinfo; href = the input)');
}

// ---------------------------------------------------------------- descriptors (pinned JS as expected)
const vectors = JSON.parse(readFileSync(path.join(pkg, 'fixtures/public-vectors.json'), 'utf8'));
const declared = vectors.cases.find((c: { id: string }) => c.id === 'declared').input;
const config = vectors.config;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const foreign = { recipient: 'Synthetic recipient', country: 'US', countryStatus: 'confirmed', 'country-name': 'United States',
  'foreign-info-url': 'https://example.com/foreign-transfer/us', data: ['Synthetic catalog'], 'special-care': false, purpose: 'Read synthetic catalog.', frequency: 'one-time' };
type Edit = (d: any, op: any) => void;
const specs: [string, string[], Edit][] = [
  ['service-trailing-newline', ['regex:dollar-trailing-newline'], (_d, op) => { op.service = 'catalog\n'; }],
  ['origin-feff', ['regex:space-class-feff'], (_d, op) => { op.endpoint.origin = 'https://service﻿.example'; }],
  ['origin-x1c', ['regex:space-class-x1c'], (_d, op) => { op.endpoint.origin = 'https://service\u001c.example'; }],
  ['origin-uppercase', ['regex:origin-uppercase', 'url:host-case'], (_d, op) => { op.endpoint.origin = 'https://Service.example'; }],
  ['origin-idna', ['url:idna'], (_d, op) => { op.endpoint.origin = 'https://bücher.example'; }],
  ['origin-punycode', ['url:idna-punycode'], (_d, op) => { op.endpoint.origin = 'https://xn--bcher-kva.example'; }],
  ['origin-default-port', ['url:default-port'], (_d, op) => { op.endpoint.origin = 'https://service.example:443'; }],
  ['origin-numeric-last-label', ['url:numeric-last-label'], (_d, op) => { op.endpoint.origin = 'https://service.1'; }],
  ['recipient-61-astral', ['utf16:length-astral'], (_d, op) => { op.disclosure.recipient = '\u{1F600}'.repeat(61); }],
  ['recipient-60-astral', ['utf16:length-astral'], (_d, op) => { op.disclosure.recipient = '\u{1F600}'.repeat(60); }],
  ['recipient-61-bmp', ['utf16:length-bmp'], (_d, op) => { op.disclosure.recipient = 'あ'.repeat(61); }],
  ['recipient-lone-surrogate', ['regex:lone-high-surrogate'], (_d, op) => { op.disclosure.recipient = 'a\ud800b'; }],
  ['recipient-leading-ideographic-space', ['utf16:trim:ideographic-space'], (_d, op) => { op.disclosure.recipient = '　Synthetic'; }],
  ['recipient-leading-zwsp', ['utf16:trim:zwsp'], (_d, op) => { op.disclosure.recipient = '​Synthetic'; }],
  ['version-1.0', ['number:safe-integer:1.0'], (d) => { d['local-state'].version = 1.0; }],
  ['version-true', ['number:safe-integer:true'], (d) => { d['local-state'].version = true; }],
  ['version-max-safe', ['number:safe-integer:9007199254740991'], (d) => { d['local-state'].version = 9007199254740991; }],
  ['foreign-valid', ['url:empty-path'], (_d, op) => { op.disclosure = clone(foreign); }],
  ['foreign-dot-segments', ['url:dot-segments'], (_d, op) => { op.disclosure = { ...clone(foreign), 'foreign-info-url': 'https://example.com/a/../b' }; }],
  ['foreign-empty-path', ['url:empty-path'], (_d, op) => { op.disclosure = { ...clone(foreign), 'foreign-info-url': 'https://example.com' }; }],
  ['foreign-percent-path', ['url:percent-path'], (_d, op) => { op.disclosure = { ...clone(foreign), 'foreign-info-url': 'https://example.com/%7e' }; }],
  ['foreign-userinfo', ['url:userinfo'], (_d, op) => { op.disclosure = { ...clone(foreign), 'foreign-info-url': 'https://user@example.com/' }; }],
];
// JSON texts that only a byte-level input can carry (1.0 and 1e2 are integers after JSON.parse).
const textSpecs: [string, string[], string, string][] = [
  ['version-text-1.0', ['number:safe-integer:1.0'], '"version":1', '"version":1.0'],
  ['version-text-1e2', ['number:safe-integer:1e2'], '"version":1', '"version":1e2'],
  ['version-text-big', ['number:safe-integer:9007199254740993', 'number:json-exact-big'], '"version":1', '"version":9007199254740993'],
  ['version-text-negative-zero', ['number:safe-integer:-0'], '"version":1', '"version":-0'],
];
const sourceName = path.basename(PIN.path);
function pinned(value: unknown) {
  try {
    const diagnostics = clientRuntimeProblems(value, config.requested, config.origins);
    return { verdict: diagnostics.length ? 'refuse' : 'allow', diagnostics };
  } catch (e) {
    const line = String((e as Error).stack ?? '').split('\n').find((l) => l.includes(sourceName))?.match(/:(\d+):\d+\)?$/)?.[1];
    return { verdict: 'exception', diagnostics: [{ field: 'client-runtime', error: 'contract-exception' }], exception: { name: (e as Error).constructor.name, at: `js:${line}` } };
  }
}
const cases: Record<string, unknown>[] = [];
for (const [id, links, edit] of specs) {
  const d = clone(declared); edit(d, d.operations[0]);
  cases.push({ id: `boundary:${id}`, primitives: links, input: d, expectedResult: pinned(clone(d)) });
}
const base = JSON.stringify(declared);
for (const [id, links, from, to] of textSpecs) {
  const text = base.replace(from, to);
  cases.push({ id: `boundary:${id}`, primitives: links, inputBase64: Buffer.from(text, 'utf8').toString('base64'), expectedResult: pinned(JSON.parse(text)) });
}
for (const c of cases) for (const p of c.primitives as string[]) if (!primitives.some((x) => x.id === p)) throw new Error(`${c.id}: no primitive ${p}`);

const out = `${JSON.stringify({ schema: 'awai.arm-d.boundary-cases.v1',
  status: 'review-only Python 3 boundary vectors: not Arm D inputs, not hidden tests; the pinned JS is the expected value',
  generator: 'review/boundary.mts', source: PIN, config, primitives, cases }, null, 1)}\n`;
const file = path.join(here, 'boundary-cases.json');
if (process.argv.includes('--check')) {
  let current = ''; try { current = readFileSync(file, 'utf8'); } catch { /* missing */ }
  if (current !== out) { console.error('review/boundary-cases.json is stale; run node review/boundary.mts'); process.exit(1); }
  console.log(`review/boundary-cases.json matches (${primitives.length} primitives, ${cases.length} cases)`);
} else {
  writeFileSync(file, out);
  console.log(`wrote review/boundary-cases.json (${primitives.length} primitives, ${cases.length} cases)`);
}
