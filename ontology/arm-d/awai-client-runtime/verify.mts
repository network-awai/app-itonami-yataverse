// Arm D draft verifier (AWAI-4320, item 839). Draft written before the rule ledger is fixed.
//
//   pnpm run armd:client-runtime:verify [-- --reference <kotoba checkout>] [--json <out.json>]
//
// 1. Checks the public vector file (UTF-8, no BOM, no duplicate keys, sha256 bb27bddc…).
// 2. Compiles ontology.mts with @osdk/maker and reads the action-level validation rules from the IR.
// 3. Interprets those rules on each vector (rules.md, "Evaluator contract").
// 4. Runs the reference clientRuntimeProblems at kotoba-lang/kotoba@3ce4e9f8 (source sha256 checked
//    before import) on the same frozen input.
// 5. Prints allow/refuse and diagnostic agreement for expected vs Arm D, expected vs reference and
//    Arm D vs reference. Exits 1 on any disagreement, unrepresented case or input mutation.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defineOntology } from '@osdk/maker';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const PIN = {
  commit: '3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16',
  sourcePath: 'lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js',
  sourceSha256: '8401a32a1d44de79e4751a9ee292e55446067b518d45d071888112ed81872755',
  vectorsSha256: 'bb27bddc5790abe2d1daff2448cbff1379387317052452e4ef2375d263e44a8c',
};
const NS = 'com.awai.armd.';
const ROOT_ACTION = 'admit-client-runtime';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const referenceDir = path.resolve(root, flag('--reference') ?? process.env.ARMD_KOTOBA_DIR ?? '.agent-output/839/kotoba');
const jsonOut = flag('--json');
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const fail = (message: string): never => { console.error(`armd verify: ${message}`); process.exit(2); };

// ------------------------------------------------------------------ vectors
const vectorBytes = readFileSync(path.join(here, 'fixtures/public-vectors.json'));
if (sha256(vectorBytes) !== PIN.vectorsSha256) fail(`public-vectors.json sha256 ${sha256(vectorBytes)} != ${PIN.vectorsSha256}`);
if (vectorBytes[0] === 0xef && vectorBytes[1] === 0xbb && vectorBytes[2] === 0xbf) fail('public-vectors.json has a BOM');
const vectorText = new TextDecoder('utf-8', { fatal: true }).decode(vectorBytes);
assertNoDuplicateKeys(vectorText);
const vectors = JSON.parse(vectorText) as { config: { requested: unknown; origins: unknown }; cases: { id: string; input: unknown; expected: Diag[] }[] };

// Evaluator contract: decoded JSON must not repeat a key inside one object.
function assertNoDuplicateKeys(text: string) {
  let i = 0;
  const ws = () => { while (/\s/.test(text[i] ?? '')) i++; };
  const str = () => { const start = i++; while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1; i++; return JSON.parse(text.slice(start, i)) as string; };
  const value = (): void => {
    ws();
    if (text[i] === '{') {
      i++; const seen = new Set<string>(); ws();
      if (text[i] === '}') { i++; return; }
      for (;;) {
        ws(); const key = str(); if (seen.has(key)) fail(`duplicate key ${JSON.stringify(key)} at offset ${i}`); seen.add(key);
        ws(); i++; value(); ws(); if (text[i++] === '}') return;
      }
    }
    if (text[i] === '[') {
      i++; ws(); if (text[i] === ']') { i++; return; }
      for (;;) { value(); ws(); if (text[i++] === ']') return; }
    }
    if (text[i] === '"') { str(); return; }
    while (i < text.length && !/[\s,\]}]/.test(text[i])) i++;
  };
  value();
}

// ------------------------------------------------------------------ Arm D package (OSDK IR)
type Diag = { field: string; error: string; selector?: string; details?: string[] };
type Cond = { type: string; [key: string]: any };
type Proj = { source: 'subject' | 'config' | 'acc' | 'computed'; path: string[]; as: string };
type Rule = { id: string; kind: string; onFail: string; condition: Cond; message: string; each?: { action: string; path: string[] }; delegate?: { action: string; path: string[] }; accumulate?: { acc: string; param: string } };
type Action = { params: Map<string, Proj>; rules: Rule[] };

const ontologyBytes = readFileSync(path.join(here, 'ontology.mts'));
const ir = await defineOntology(NS, async () => { await import(pathToFileURL(path.join(here, 'ontology.mts')).href); }, undefined);
const actions = new Map<string, Action>();
for (const [apiName, entry] of Object.entries(ir.ontology.actionTypes as Record<string, any>)) {
  const actionType = entry.actionType;
  const params = new Map<string, Proj>();
  for (const [id, p] of Object.entries(actionType.metadata.parameters as Record<string, any>)) {
    const tc = p.displayMetadata.typeClasses.find((t: any) => t.kind === 'armd.projection');
    if (!tc) fail(`${apiName}.${id} has no armd.projection`);
    params.set(id, JSON.parse(tc.name));
  }
  const raw = actionType.actionTypeLogic.validation.actionTypeLevelValidation.rules as Record<string, any>;
  const rules = Object.keys(raw).sort((a, b) => Number(a) - Number(b)).map((key) => {
    const r = raw[key]; const tc = (kind: string) => r.displayMetadata.typeClasses.find((t: any) => t.kind === kind)?.name;
    const json = (kind: string) => (tc(kind) ? JSON.parse(tc(kind)) : undefined);
    return { id: tc('armd.rule'), kind: tc('armd.kind'), onFail: tc('armd.on-fail'), condition: r.condition, message: r.displayMetadata.failureMessage,
      each: json('armd.each'), delegate: json('armd.delegate'), accumulate: json('armd.accumulate') } as Rule;
  });
  actions.set(apiName.startsWith(NS) ? apiName.slice(NS.length) : apiName, { params, rules });
}
if (!actions.has(ROOT_ACTION)) fail(`no ${ROOT_ACTION} action in the IR`);

// ------------------------------------------------------------------ interpreter
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
function at(value: unknown, keys: string[]): { present: boolean; value?: unknown } {
  let v = value;
  for (const key of keys) { if (!record(v) || !Object.hasOwn(v, key)) return { present: false }; v = v[key]; }
  return { present: true, value: v };
}
function jsonType(found: { present: boolean; value?: unknown }) {
  if (!found.present) return 'absent';
  const v = found.value;
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}
type Ctx = { config: Record<string, unknown>; acc: Record<string, unknown[]>; gaps: string[]; trace: string[] };
function project(p: Proj, subject: unknown, ctx: Ctx): unknown {
  if (p.source === 'computed') { // selector: JSON [capability, service, operation] (src:691-693)
    const s = record(subject) ? subject : {};
    return JSON.stringify([s.capability, s.service, s.operation]);
  }
  const base = p.source === 'subject' ? subject : p.source === 'config' ? ctx.config : ctx.acc;
  const found = at(base, p.path); const v = found.value;
  switch (p.as) {
    case 'type': return jsonType(found);
    case 'string': return typeof v === 'string' ? v : null;
    case 'number': return typeof v === 'number' ? v : null;
    case 'boolean': return typeof v === 'boolean' ? v : null;
    case 'json': return found.present ? JSON.stringify(v) : null;
    case 'keys': return record(v) ? Object.keys(v).sort().map((k) => `${JSON.stringify(k)};`).join('') : null;
    case 'items': return Array.isArray(v) ? v.map((x) => `${JSON.stringify(x)}\n`).join('') : null;
    case 'list': return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
    default: return fail(`unknown projection ${p.as}`);
  }
}
const regexCache = new Map<string, RegExp>();
function evaluate(c: Cond, value: (v: any) => unknown): boolean {
  switch (c.type) {
    case 'true': return true;
    case 'and': return c.and.conditions.every((x: Cond) => evaluate(x, value));
    case 'or': return c.or.conditions.some((x: Cond) => evaluate(x, value));
    case 'not': return !evaluate(c.not.condition, value);
    case 'regex': {
      const v = value(c.regex.value);
      if (!regexCache.has(c.regex.regex)) regexCache.set(c.regex.regex, new RegExp(c.regex.regex));
      return typeof v === 'string' && regexCache.get(c.regex.regex)!.test(v);
    }
    case 'comparison': {
      const { left, operator, right } = c.comparison; const l = value(left); const r = value(right);
      const num = typeof l === 'number' && typeof r === 'number';
      switch (operator) {
        case 'EQUALS': return l !== null && l === r;
        case 'GREATER_THAN_EQUALS': return num && (l as number) >= (r as number);
        case 'LESS_THAN_EQUALS': return num && (l as number) <= (r as number);
        case 'INTERSECTS': {
          const ls = Array.isArray(l) ? l : l === null ? [] : [l]; const rs = Array.isArray(r) ? r : r === null ? [] : [r];
          return ls.some((x) => rs.includes(x));
        }
        default: return fail(`unsupported operator ${operator}`);
      }
    }
    default: return fail(`unsupported condition ${c.type}`);
  }
}
function staticValue(s: any) {
  if (['string', 'double', 'long', 'boolean', 'stringList'].includes(s.type)) return s[s.type];
  if (s.type === 'null') return null;
  return fail(`unsupported static value ${s.type}`);
}
function fill(message: string, selector: unknown, details: string[]): Diag {
  const t = JSON.parse(message);
  const out: Diag = { field: t.field, error: t.error };
  if (t.selector === '$selector') out.selector = selector as string;
  if (t.details === '$details') out.details = details;
  return out;
}
function run(name: string, subject: unknown, ctx: Ctx): { diags: Diag[]; details: string[] } {
  const action = actions.get(name) ?? fail(`unknown action ${name}`);
  const diags: Diag[] = []; const details: string[] = [];
  const cache = new Map<string, unknown>();
  const param = (id: string) => {
    if (!cache.has(id) || action.params.get(id)!.source === 'acc') cache.set(id, project(action.params.get(id) ?? fail(`${name}: unknown parameter ${id}`), subject, ctx));
    return cache.get(id);
  };
  const value = (v: any) => (v.type === 'parameterId' ? param(v.parameterId) : v.type === 'staticValue' ? staticValue(v.staticValue) : fail(`unsupported value ${v.type}`));
  for (const rule of action.rules) {
    const ok = evaluate(rule.condition, value);
    if (rule.kind === 'each') {
      if (ok) for (const item of at(subject, rule.each!.path).value as unknown[]) diags.push(...run(rule.each!.action, item, ctx).diags);
      continue;
    }
    if (rule.kind === 'delegate') {
      if (ok) {
        const found = at(subject, rule.delegate!.path);
        const sub = run(rule.delegate!.action, found.present ? found.value : undefined, ctx);
        if (sub.details.length) diags.push(fill(rule.message, param('selector'), sub.details));
      }
      continue;
    }
    if (rule.accumulate) (ctx.acc[rule.accumulate.acc] ??= []).push(param(rule.accumulate.param));
    if (ok) continue;
    ctx.trace.push(rule.id);
    if (rule.kind === 'gap') { ctx.gaps.push(rule.id); break; }
    if (rule.kind === 'detail') details.push(rule.message);
    else diags.push(fill(rule.message, action.params.has('selector') ? param('selector') : undefined, []));
    if (rule.onFail === 'stop-all') return { diags: diags.slice(-1), details };
    if (rule.onFail === 'stop-subject') break;
  }
  return { diags, details };
}
function armD(input: unknown, config: { requested: unknown; origins: unknown }) {
  const ctx: Ctx = { config: { requested: config.requested, origins: config.origins }, acc: {}, gaps: [], trace: [] };
  const { diags } = run(ROOT_ACTION, input, ctx);
  return { diags, gaps: ctx.gaps, trace: ctx.trace };
}

// ------------------------------------------------------------------ reference
const sourceFile = path.join(referenceDir, PIN.sourcePath);
if (!existsSync(sourceFile)) fail(`reference source missing: ${sourceFile} (shallow-clone kotoba-lang/kotoba@${PIN.commit}; see README.md)`);
const sourceSha = sha256(readFileSync(sourceFile));
if (sourceSha !== PIN.sourceSha256) fail(`reference source sha256 ${sourceSha} != ${PIN.sourceSha256}`);
let referenceCommit = 'unknown';
try { referenceCommit = execFileSync('git', ['-C', referenceDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* source digest is the binding check */ }
const { clientRuntimeProblems } = await import(pathToFileURL(sourceFile).href);

// ------------------------------------------------------------------ compare
const deepFreeze = <T,>(v: T): T => { if (v && typeof v === 'object') { Object.values(v).forEach(deepFreeze); Object.freeze(v); } return v; };
const norm = (d: Diag[]) => JSON.stringify(d.map((x) => ({ field: x.field, error: x.error, ...(x.selector !== undefined ? { selector: x.selector } : {}), ...(x.details !== undefined ? { details: x.details } : {}) })));
const verdict = (d: Diag[]) => (d.length === 0 ? 'allow' : 'refuse');
const results = vectors.cases.map((c) => {
  const before = JSON.stringify(c.input);
  const inputA = deepFreeze(JSON.parse(before)); const inputR = deepFreeze(JSON.parse(before));
  const config = deepFreeze(structuredClone(vectors.config));
  const a = armD(inputA, config);
  const ref = clientRuntimeProblems(inputR, config.requested, config.origins) as Diag[];
  const unchanged = JSON.stringify(inputA) === before && JSON.stringify(inputR) === before;
  return {
    id: c.id, expected: verdict(c.expected),
    armD: a.gaps.length ? 'unrepresented' : verdict(a.diags), armDDiagnostics: a.diags, armDGaps: a.gaps, armDFailedRules: a.trace,
    armDMatchesExpected: a.gaps.length === 0 && norm(a.diags) === norm(c.expected),
    reference: verdict(ref), referenceDiagnostics: ref, referenceMatchesExpected: norm(ref) === norm(c.expected),
    armDMatchesReference: a.gaps.length === 0 && norm(a.diags) === norm(ref), inputUnchanged: unchanged,
  };
});

const mark = (b: boolean) => (b ? 'match' : 'MISMATCH');
console.log(`Arm D package  ontology.mts sha256 ${sha256(ontologyBytes)}; actions ${[...actions.keys()].join(', ')}; rules ${[...actions.values()].reduce((n, a) => n + a.rules.length, 0)}`);
console.log(`Reference      kotoba ${referenceCommit} ${PIN.sourcePath} sha256 ${sourceSha}`);
console.log(`Vectors        fixtures/public-vectors.json sha256 ${PIN.vectorsSha256}; ${vectors.cases.length} cases`);
console.log('');
console.log(['id'.padEnd(20), 'expected', 'armD'.padEnd(13), 'armD diag', 'reference', 'ref diag', 'armD≡ref', 'input'].join('  '));
for (const r of results) {
  console.log([r.id.padEnd(20), r.expected.padEnd(8), r.armD.padEnd(13), mark(r.armDMatchesExpected).padEnd(9), r.reference.padEnd(9),
    mark(r.referenceMatchesExpected).padEnd(8), mark(r.armDMatchesReference).padEnd(8), r.inputUnchanged ? 'unchanged' : 'MUTATED'].join('  '));
}
const count = (f: (r: typeof results[number]) => boolean) => `${results.filter(f).length}/${results.length}`;
const summary = {
  armDMatchesExpected: count((r) => r.armDMatchesExpected), referenceMatchesExpected: count((r) => r.referenceMatchesExpected),
  armDMatchesReference: count((r) => r.armDMatchesReference), unrepresented: results.filter((r) => r.armD === 'unrepresented').length,
  inputUnchanged: count((r) => r.inputUnchanged),
};
console.log('');
console.log(`Arm D vs expected ${summary.armDMatchesExpected}; reference vs expected ${summary.referenceMatchesExpected}; Arm D vs reference ${summary.armDMatchesReference}; unrepresented ${summary.unrepresented}; input unchanged ${summary.inputUnchanged}`);
if (jsonOut) writeFileSync(path.resolve(jsonOut), `${JSON.stringify({ pin: { ...PIN, referenceCommit }, ontologySha256: sha256(ontologyBytes), summary, results }, null, 2)}\n`);
const ok = results.every((r) => r.armDMatchesExpected && r.referenceMatchesExpected && r.armDMatchesReference && r.inputUnchanged);
process.exit(ok ? 0 : 1);
