// Arm D list derivation (AWAI-4320, item 839). Confirmation tooling, not an Arm D input.
//
//   pnpm run armd:client-runtime:derive            # write derived/lists.json
//   pnpm run armd:client-runtime:derive -- --check # exit 1 when derived/lists.json is stale
//
// Reads named constant lists from the pinned kotoba-client-runtime.js (sha256 checked first) and
// writes them, unchanged and in source order, to derived/lists.json. ontology.mts reads that file, so
// no list is copied by hand: each rule that needs one is "identical to constant <NAME> at js:<line>".
// Only the constants named below are read; each is a literal of arrays, Sets, frozen objects, strings
// and regex literals, evaluated without access to anything else.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const PIN = {
  repository: 'kotoba-lang/kotoba',
  commit: '3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16',
  path: 'lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js',
  sha256: '8401a32a1d44de79e4751a9ee292e55446067b518d45d071888112ed81872755',
};
// name -> how the value is recorded: 'values' (array or Set, in order), 'keys' (own keys of an object),
// 'map' (object of arrays).
const CONSTANTS: Record<string, 'values' | 'keys' | 'map'> = {
  BODY_KEYS: 'values', CLIENT_RUNTIME_TARGETS: 'values', ENDPOINT_METHODS: 'values', BROWSER_PUSH_ACTIONS: 'values', PATH_PARAM_CHARSETS: 'keys',
  NEARBY_ACTIONS: 'values', NEARBY_BEARERS: 'values',
  CLIENT_HOST_LOCAL_CALLS: 'values', CLIENT_SAVE_TYPES: 'keys', UNSAFE_EXTENSIONS: 'values',
  CLIENT_SSH_ACTIONS: 'values', SSH_ENDPOINT_KEYS: 'map', SFTP_ACTIONS: 'values', SSH_INDIRECT_PROGRAMS: 'values',
  CLIENT_APP_UPDATE_ACTIONS: 'values', APP_UPDATE_ENDPOINT_KEYS: 'map', APP_UPDATE_PLATFORMS: 'values',
  CLIENT_AGENT_ACTIONS: 'values', CLIENT_AGENT_DATA_CATEGORIES: 'map', AGENT_ENDPOINT_KEYS: 'map', AGENT_CWD_KINDS: 'values',
  AGENT_PROMPT_INPUTS: 'values', AGENT_NEW_CONVERSATION_IDS: 'values',
};

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const referenceDir = path.resolve(root, flag('--reference') ?? process.env.ARMD_KOTOBA_DIR ?? '.agent-output/839/kotoba');
const sourceFile = path.join(referenceDir, PIN.path);
if (!existsSync(sourceFile)) { console.error(`derive: reference source missing: ${sourceFile}`); process.exit(2); }
const bytes = readFileSync(sourceFile);
const digest = createHash('sha256').update(bytes).digest('hex');
if (digest !== PIN.sha256) { console.error(`derive: source sha256 ${digest} != ${PIN.sha256}`); process.exit(2); }
const lines = bytes.toString('utf8').split('\n');

// The literal after `const NAME =` up to the `;` that closes it at bracket depth 0 (strings and regex
// literals in these constants hold no `;`).
function literal(name: string) {
  const index = lines.findIndex((l) => new RegExp(`^(?:export )?const ${name} = `).test(l));
  if (index < 0) throw new Error(`constant ${name} not found`);
  let text = lines[index].replace(/^(?:export )?const \w+ = /, '');
  let end = index;
  const closed = (t: string) => { let depth = 0; let quote = ''; for (let i = 0; i < t.length; i++) { const c = t[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === "'" || c === '"') quote = c; else if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
    else if (c === ';' && depth === 0) return i; } return -1; };
  while (closed(text) < 0) { end++; text += `\n${lines[end]}`; }
  // Line comments inside the literal are dropped (none of these constants holds // in a string).
  return { line: index + 1, lastLine: end + 1, expression: text.slice(0, closed(text)).replace(/^\s*\/\/.*$/gm, '') };
}
const constants: Record<string, unknown> = {};
for (const [name, kind] of Object.entries(CONSTANTS)) {
  const { line, lastLine, expression } = literal(name);
  if (/\b(?!Object\b|freeze\b|new\b|Set\b)[A-Za-z_$][\w$]*\s*\(/.test(expression.replace(/'[^']*'|\/\^[^\n]*?\/(?=[,\s}])/g, "''"))) throw new Error(`${name}: unexpected call`);
  const value = new Function('Object', 'Set', `"use strict"; return (${expression});`)({ freeze: Object.freeze }, Set);
  const list = (v: unknown) => (v instanceof Set ? [...v] : (v as unknown[]));
  const values = kind === 'values' ? list(value)
    : kind === 'keys' ? Object.keys(value as object)
      : Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, list(v)]));
  constants[name] = { lines: line === lastLine ? `js:${line}` : `js:${line}-${lastLine}`, values };
}
const out = `${JSON.stringify({ schema: 'awai.arm-d.derived-lists.v1', source: PIN, constants }, null, 2)}\n`;
const file = path.join(here, 'derived/lists.json');
if (args.includes('--check')) {
  let current = ''; try { current = readFileSync(file, 'utf8'); } catch { /* missing */ }
  if (current !== out) { console.error('derived/lists.json is stale; run pnpm run armd:client-runtime:derive'); process.exit(1); }
  console.log(`derived/lists.json matches ${Object.keys(constants).length} constants of ${PIN.path}@${PIN.commit.slice(0, 8)}`);
} else {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, out);
  console.log(`wrote derived/lists.json (${Object.keys(constants).length} constants)`);
}
