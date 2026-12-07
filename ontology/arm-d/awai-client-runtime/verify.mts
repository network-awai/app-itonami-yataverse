// Arm D independent confirmation (AWAI-4320, item 839). Not an Arm D input and not a submission:
// the submission language for arms C/D is Python 3. Draft before the rule ledger is fixed.
//
//   pnpm run armd:client-runtime:verify [-- --reference <kotoba checkout>] [--json <out.json>]
//
// 1. Checks the public vector file (UTF-8, no BOM, no duplicate keys, sha256 bb27bddc…) and the
//    common-entry config proposal (requested and origins explicit, origins an array).
// 2. Reads the Arm D declarative inputs as data: osdk-ir.json (predicates) and eval-ir.v1.json
//    (evaluation IR). Confirms both match their sources (ontology.mts, eval-ir.v1.mts) and that every
//    predicate the IR names exists.
// 3. Interprets the evaluation IR on each vector, evaluating predicates as OSDK conditions in this
//    process. This is not an execution of Foundry-native conditions.
// 4. Runs the reference clientRuntimeProblems at kotoba-lang/kotoba@3ce4e9f8 (source sha256 checked
//    before import) on the same frozen input.
// 5. Prints agreement for expected vs Arm D, expected vs reference and Arm D vs reference, and lists
//    unrepresented leaves reached. Exits 1 on any disagreement, unrepresented case or input mutation.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileOntology } from './export.mts';
import { evalIr as evalIrSource, type Diagnostic, type EvalIr, type Projection, type Step } from './eval-ir.v1.mts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const PIN = {
  commit: '3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16',
  sourcePath: 'lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js',
  sourceSha256: '8401a32a1d44de79e4751a9ee292e55446067b518d45d071888112ed81872755',
  vectorsSha256: 'bb27bddc5790abe2d1daff2448cbff1379387317052452e4ef2375d263e44a8c',
};

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const referenceDir = path.resolve(root, flag('--reference') ?? process.env.ARMD_KOTOBA_DIR ?? '.agent-output/839/kotoba');
const jsonOut = flag('--json');
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const fail = (message: string): never => { console.error(`armd verify: ${message}`); process.exit(2); };
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

// ------------------------------------------------------------------ vectors and common entry
const vectorBytes = readFileSync(path.join(here, 'fixtures/public-vectors.json'));
if (sha256(vectorBytes) !== PIN.vectorsSha256) fail(`public-vectors.json sha256 ${sha256(vectorBytes)} != ${PIN.vectorsSha256}`);
if (vectorBytes[0] === 0xef && vectorBytes[1] === 0xbb && vectorBytes[2] === 0xbf) fail('public-vectors.json has a BOM');
const vectorText = new TextDecoder('utf-8', { fatal: true }).decode(vectorBytes);
assertNoDuplicateKeys(vectorText);
type Diag = { field: string; error: string; selector?: string; details?: string[] };
const vectors = JSON.parse(vectorText) as { config: Record<string, unknown>; cases: { id: string; input: unknown; expected: Diag[] }[] };
// Common entry (AwaiSpec proposal; its rejection diagnostic is pending the all-arm specification).
const config = vectors.config;
if (!record(config) || !evalIrSource.input.config.required.every((key) => Object.hasOwn(config, key))
    || !Array.isArray(config.requested) || !Array.isArray(config.origins)) fail('config rejected at the common entry (requested and origins must be explicit arrays)');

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

// ------------------------------------------------------------------ Arm D declarative inputs (data)
const osdkText = readFileSync(path.join(here, 'osdk-ir.json'), 'utf8');
const evalText = readFileSync(path.join(here, 'eval-ir.v1.json'), 'utf8');
if (osdkText !== `${JSON.stringify(await compileOntology(), null, 2)}\n`) fail('osdk-ir.json is stale (run pnpm run armd:client-runtime:export)');
if (evalText !== `${JSON.stringify(evalIrSource, null, 2)}\n`) fail('eval-ir.v1.json is stale (run pnpm run armd:client-runtime:export)');
const osdk = JSON.parse(osdkText) as { actionTypes: Record<string, any> };
const ir = JSON.parse(evalText) as EvalIr;
if (ir.schema !== 'awai.arm-d.eval-ir.v1') fail(`unsupported eval IR ${ir.schema}`);

type Cond = { type: string; [key: string]: any };
const predicates = new Map<string, Map<string, Cond>>(); // action -> predicate id -> condition
for (const [apiName, entry] of Object.entries(osdk.actionTypes)) {
  const rules = entry.actionType.actionTypeLogic.validation.actionTypeLevelValidation.rules as Record<string, any>;
  const byId = new Map<string, Cond>();
  for (const r of Object.values(rules)) {
    const id = r.displayMetadata.typeClasses.find((t: any) => t.kind === ir.ontology.predicateTypeClass)?.name;
    if (!id || byId.has(id)) fail(`${apiName}: missing or duplicate predicate id ${id}`);
    byId.set(id, r.condition);
  }
  predicates.set(apiName.startsWith(ir.ontology.namespace) ? apiName.slice(ir.ontology.namespace.length) : apiName, byId);
}
const used = new Set<string>();
for (const [name, subject] of Object.entries(ir.subjects)) {
  const byId = predicates.get(subject.action) ?? fail(`subject ${name}: no action ${subject.action}`);
  for (const step of subject.steps) {
    if ('predicate' in step) { if (!byId.has(step.predicate)) fail(`subject ${name}: no predicate ${step.predicate}`); used.add(`${subject.action}/${step.predicate}`); }
    if ((step.kind === 'each' || step.kind === 'delegate') && !ir.subjects[step.subject]) fail(`subject ${name}: no subject ${step.subject}`);
  }
}
for (const [action, byId] of predicates) for (const id of byId.keys()) if (!used.has(`${action}/${id}`)) fail(`predicate ${action}/${id} is not used by the evaluation IR`);
const unrepresentedLeaves = Object.values(ir.subjects).flatMap((s) => s.steps.flatMap((st) => (st.kind === 'unrepresented' ? st.leaves : [])));

// ------------------------------------------------------------------ interpreter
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
type Ctx = { config: Record<string, unknown>; acc: Record<string, unknown[]>; leaves: string[]; trace: string[] };
function project(p: Projection, subject: unknown, ctx: Ctx): unknown {
  if (p.from === 'selector') {
    const s = record(subject) ? subject : {};
    return JSON.stringify(ir.selector.fields.map((f) => at(s, f).value));
  }
  const base = p.from === 'subject' ? subject : p.from === 'config' ? ctx.config : ctx.acc;
  const found = at(base, p.path); const v = found.value;
  switch (p.as) {
    case 'type': return jsonType(found);
    case 'string': return typeof v === 'string' ? v : null;
    case 'number': return typeof v === 'number' ? v : null;
    case 'boolean': return typeof v === 'boolean' ? v : null;
    case 'json': return found.present ? JSON.stringify(v) : null;
    case 'keys': return record(v) ? Object.keys(v).sort().map((k) => `${JSON.stringify(k)};`).join('') : null;
    case 'items': return Array.isArray(v) ? v.map((x) => `${JSON.stringify(x)}\n`).join('') : null;
    case 'list': return Array.isArray(v) ? v : fail(`list projection ${p.path.join('.')} is not an array`);
    case 'nonempty-string-list': return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.length > 0) : fail(`list projection ${p.path.join('.')} is not an array`);
    default: return fail(`unknown projection ${(p as { as: string }).as}`);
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
const emit = (d: Diagnostic, selector: () => unknown, details: string[] = []): Diag => ({
  field: d.field, error: d.error,
  ...(d.selector === 'current-selector' ? { selector: selector() as string } : {}),
  ...(d.details === 'delegated' ? { details } : {}),
});
type Outcome = { diags: Diag[]; details: string[]; stopAll: boolean };
function run(subjectName: string, subject: unknown, ctx: Ctx): Outcome {
  const spec = ir.subjects[subjectName];
  const byId = predicates.get(spec.action)!;
  const out: Outcome = { diags: [], details: [], stopAll: false };
  const param = (id: string) => project(spec.bindings[id] ?? fail(`${subjectName}: no binding ${id}`), subject, ctx);
  const value = (v: any) => (v.type === 'parameterId' ? param(v.parameterId) : v.type === 'staticValue' ? staticValue(v.staticValue) : fail(`unsupported value ${v.type}`));
  const holds = (step: Step & { predicate: string }) => evaluate(byId.get(step.predicate)!, value);
  for (const step of spec.steps) {
    if (step.kind === 'each') {
      if (!holds(step)) continue;
      for (const item of at(subject, step.path).value as unknown[]) {
        const sub = run(step.subject, item, ctx);
        out.diags.push(...sub.diags);
        if (sub.stopAll) { out.stopAll = true; return out; }
      }
      continue;
    }
    if (step.kind === 'delegate') {
      const found = at(subject, step.path);
      const sub = run(step.subject, found.present ? found.value : undefined, ctx);
      if (sub.details.length) out.diags.push(emit(step.projection.emit, () => param('selector'), sub.details));
      continue;
    }
    const ok = holds(step);
    if (step.kind === 'check' && step.accumulator) (ctx.acc[step.accumulator.name] ??= []).push(param(step.accumulator.value));
    if (ok) continue;
    ctx.trace.push(step.kind === 'unrepresented' ? step.leaves.join('+') : step.rule);
    if (step.kind === 'unrepresented') { ctx.leaves.push(...step.leaves); break; }
    if (step.kind === 'detail') out.details.push(step.onFalse.detail);
    else out.diags.push(emit(step.onFalse.emit, () => param('selector')));
    if (step.onFalse.shortCircuit === 'whole-evaluation') { out.stopAll = true; return out; }
    if (step.onFalse.shortCircuit === 'current-element') break;
  }
  return out;
}
function armD(input: unknown) {
  const ctx: Ctx = { config, acc: Object.fromEntries(Object.keys(ir.accumulators).map((k) => [k, []])), leaves: [], trace: [] };
  const { diags } = run(ir.entry, input, ctx);
  return { diags, leaves: ctx.leaves, trace: ctx.trace };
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
deepFreeze(config);
const norm = (d: Diag[]) => JSON.stringify(d.map((x) => ({ field: x.field, error: x.error, ...(x.selector !== undefined ? { selector: x.selector } : {}), ...(x.details !== undefined ? { details: x.details } : {}) })));
const verdict = (d: Diag[]) => (d.length === 0 ? 'allow' : 'refuse');
const results = vectors.cases.map((c) => {
  const before = JSON.stringify(c.input);
  const inputA = deepFreeze(JSON.parse(before)); const inputR = deepFreeze(JSON.parse(before));
  const a = armD(inputA);
  const ref = clientRuntimeProblems(inputR, config.requested, config.origins) as Diag[];
  const unchanged = JSON.stringify(inputA) === before && JSON.stringify(inputR) === before;
  return {
    id: c.id, expected: verdict(c.expected),
    armD: a.leaves.length ? 'unrepresented' : verdict(a.diags), armDDiagnostics: a.diags, armDUnrepresentedLeaves: a.leaves, armDFailedSteps: a.trace,
    armDMatchesExpected: a.leaves.length === 0 && norm(a.diags) === norm(c.expected),
    reference: verdict(ref), referenceDiagnostics: ref, referenceMatchesExpected: norm(ref) === norm(c.expected),
    armDMatchesReference: a.leaves.length === 0 && norm(a.diags) === norm(ref), inputUnchanged: unchanged,
  };
});

const mark = (b: boolean) => (b ? 'match' : 'MISMATCH');
console.log(`Arm D inputs   osdk-ir.json sha256 ${sha256(osdkText)}; eval-ir.v1.json sha256 ${sha256(evalText)} (${ir.schema})`);
console.log(`Reference      kotoba ${referenceCommit} ${PIN.sourcePath} sha256 ${sourceSha}`);
console.log(`Vectors        fixtures/public-vectors.json sha256 ${PIN.vectorsSha256}; ${vectors.cases.length} cases`);
console.log(`Unrepresented  ${unrepresentedLeaves.length} leaves declared: ${unrepresentedLeaves.join(', ')}; shadowed: ${ir.shadowedLeaves.map((l) => l.leaf).join(', ')}`);
console.log('Scope          public-vector agreement only; equivalence over all branches is pending. Not a Foundry-native execution.');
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
if (jsonOut) {
  writeFileSync(path.resolve(jsonOut), `${JSON.stringify({ pin: { ...PIN, referenceCommit }, inputs: { osdkIrSha256: sha256(osdkText), evalIrSha256: sha256(evalText) },
    scope: 'public vectors only; not a Foundry-native execution', unrepresentedLeaves, shadowedLeaves: ir.shadowedLeaves, summary, results }, null, 2)}\n`);
}
const ok = results.every((r) => r.armDMatchesExpected && r.referenceMatchesExpected && r.armDMatchesReference && r.inputUnchanged);
process.exit(ok ? 0 : 1);
