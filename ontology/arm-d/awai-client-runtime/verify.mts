// Arm D independent confirmation (AWAI-4320, item 839). Not an Arm D input and not a submission:
// the submission language for arms C/D is Python 3. Draft before the rule ledger is fixed.
//
//   pnpm run armd:client-runtime:verify [-- --reference <kotoba checkout>] [--json <out.json>]
//   pnpm run armd:client-runtime:verify -- --cases review/<file>.json [--json <out.json>]
//
// 1. Checks the case file itself (UTF-8, no BOM, no duplicate keys; the public vectors also by sha256
//    bb27bddc…). Then each case goes through the common entry adopted by AwaiSpec (msg_7f4b55e4ce29;
//    eval-ir.v1.json `input`): the checks in their declared order on the case bytes (`inputBase64`, or
//    the UTF-8 of the JSON value `input`) and config; the first failing check is the whole result
//    (verdict reject-input) and neither Arm D nor the reference validator is invoked.
// 2. Reads the Arm D declarative inputs as data: osdk-ir.json (predicates) and eval-ir.v1.json
//    (evaluation IR). Confirms both match their sources, that every predicate, subject and binding the
//    IR names exists, that every action parameter has a binding whose projection yields the
//    parameter's type, and that every predicate is used.
// 3. Interprets the evaluation IR on each case, evaluating predicates as OSDK conditions in this
//    process. This is not an execution of Foundry-native conditions.
// 4. Runs the reference clientRuntimeProblems at kotoba-lang/kotoba@3ce4e9f8 (source sha256 checked
//    before import) on the same frozen input. A thrown exception is an outcome: its class and the
//    source line of the throwing frame are compared with the IR's `throw` site.
// 5. Exceptions (eval-ir.v1.json `exception`): compared by class and pinned site only; partial
//    diagnostics are dropped and the record carries one contract-exception. A reference exception at
//    a site outside `exception.knownSites` is reported separately as an implementation mismatch.
// 6. Agreement: expected vs Arm D and vs reference where a case has an expected value (public vectors:
//    `expected`; review cases: `expectedResult`, from the pinned JS or, for entry rejections, from the
//    adopted entry contract), and Arm D vs reference whenever the validator ran. Exits 1 on any
//    disagreement, unknown exception site or input mutation.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileOntology } from './export.mts';
import { evalIr as evalIrSource, type Diagnostic, type EvalIr, type Projection, type Segment, type Step } from './eval-ir.v1.mts';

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
const casesFile = flag('--cases');
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const fail = (message: string): never => { console.error(`armd verify: ${message}`); process.exit(2); };
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

// ------------------------------------------------------------------ case file and common entry
type Diag = { field: string; error: string; selector?: string; details?: string[] };
type Case = { id: string; purpose?: string; area?: string; config?: unknown; input?: unknown; inputBase64?: string; expected?: Diag[]; expectedResult?: Expected };
type Expected = { verdict: 'reject-input' | 'allow' | 'refuse' | 'exception'; diagnostics: Diag[]; exception?: { name: string; at: string } };
const caseFile = casesFile ? path.resolve(here, casesFile) : path.join(here, 'fixtures/public-vectors.json');
const caseBytes = readFileSync(caseFile);
if (!casesFile && sha256(caseBytes) !== PIN.vectorsSha256) fail(`public-vectors.json sha256 ${sha256(caseBytes)} != ${PIN.vectorsSha256}`);
if (caseBytes[0] === 0xef && caseBytes[1] === 0xbb && caseBytes[2] === 0xbf) fail(`${caseFile} has a BOM`);
const caseText = new TextDecoder('utf-8', { fatal: true }).decode(caseBytes);
if (duplicateKey(caseText)) fail(`${caseFile} has a duplicate key`);
const suite = JSON.parse(caseText) as { config: unknown; cases: Case[] };

// True when some object, at any depth, has two members whose keys are equal after JSON escape decoding
// (compared by UTF-16 code units). `text` must already be valid JSON.
function duplicateKey(text: string): boolean {
  let i = 0;
  const ws = () => { while (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r') i++; };
  const str = () => { const start = i++; while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1; i++; return JSON.parse(text.slice(start, i)) as string; };
  const value = (): boolean => {
    ws();
    if (text[i] === '{') {
      i++; const seen = new Set<string>(); ws();
      if (text[i] === '}') { i++; return false; }
      for (;;) {
        ws(); const key = str(); if (seen.has(key)) return true; seen.add(key);
        ws(); i++; if (value()) return true; ws(); if (text[i++] === '}') return false;
      }
    }
    if (text[i] === '[') {
      i++; ws(); if (text[i] === ']') { i++; return false; }
      for (;;) { if (value()) return true; ws(); if (text[i++] === ']') return false; }
    }
    if (text[i] === '"') { str(); return false; }
    while (i < text.length && !/[\s,\]}]/.test(text[i])) i++;
    return false;
  };
  return value();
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
const parameterTypes = new Map<string, Map<string, string>>(); // action -> parameter id -> OSDK type
for (const [apiName, entry] of Object.entries(osdk.actionTypes)) {
  const action = apiName.startsWith(ir.ontology.namespace) ? apiName.slice(ir.ontology.namespace.length) : apiName;
  const rules = entry.actionType.actionTypeLogic.validation.actionTypeLevelValidation.rules as Record<string, any>;
  const byId = new Map<string, Cond>();
  for (const r of Object.values(rules)) {
    const id = r.displayMetadata.typeClasses.find((t: any) => t.kind === ir.ontology.predicateTypeClass)?.name;
    if (!id || byId.has(id)) fail(`${apiName}: missing or duplicate predicate id ${id}`);
    byId.set(id, r.condition);
  }
  predicates.set(action, byId);
  parameterTypes.set(action, new Map(Object.entries(entry.actionType.metadata.parameters as Record<string, any>).map(([id, p]) => [id, p.type.type as string])));
}
const projectionType = (p: Projection) => {
  if (p.from === 'evaluate') return 'boolean';
  if (p.from === 'selector' || p.from === 'concat') return 'string';
  if (['number', 'integer', 'count'].includes(p.as)) return 'double';
  if (p.as === 'boolean') return 'boolean';
  if (p.as === 'list' || p.as === 'nonempty-string-list') return 'stringList';
  return 'string';
};
const used = new Set<string>();
for (const [name, subject] of Object.entries(ir.subjects)) {
  const byId = predicates.get(subject.action) ?? fail(`subject ${name}: no action ${subject.action}`);
  const types = parameterTypes.get(subject.action)!;
  const referenced = new Set<string>(['selector']);
  const visit = (p: Projection) => {
    if (p.from === 'concat') { p.parts.forEach(visit); return; }
    if (p.from === 'evaluate' && !ir.subjects[p.subject]) fail(`subject ${name}: evaluate names no subject ${p.subject}`);
    if ('path' in p) for (const seg of p.path) if (typeof seg !== 'string') { if (!subject.bindings[seg.binding]) fail(`subject ${name}: no binding ${seg.binding}`); referenced.add(seg.binding); }
  };
  for (const p of Object.values(subject.bindings)) visit(p);
  for (const [id, type] of types) {
    const binding = subject.bindings[id] ?? fail(`subject ${name}: parameter ${id} has no binding`);
    if (projectionType(binding) !== type) fail(`subject ${name}: binding ${id} yields ${projectionType(binding)}, parameter is ${type}`);
  }
  for (const step of subject.steps) {
    if ('predicate' in step) { if (!byId.has(step.predicate)) fail(`subject ${name}: no predicate ${step.predicate}`); used.add(`${subject.action}/${step.predicate}`); }
    if (step.kind === 'delegate' && step.when) { if (!byId.has(step.when)) fail(`subject ${name}: no predicate ${step.when}`); used.add(`${subject.action}/${step.when}`); }
    if (step.kind === 'delegate' && step.projection.into === 'error' && typeof step.projection.emit.selector === 'object') {
      const w = step.projection.emit.selector.when; if (!byId.has(w)) fail(`subject ${name}: no predicate ${w}`); used.add(`${subject.action}/${w}`);
    }
    if ((step.kind === 'each' || step.kind === 'delegate') && !ir.subjects[step.subject]) fail(`subject ${name}: no subject ${step.subject}`);
    if (step.kind === 'check' && step.accumulator) referenced.add(step.accumulator.value);
  }
  for (const id of Object.keys(subject.bindings)) if (!types.has(id) && !referenced.has(id)) fail(`subject ${name}: binding ${id} is neither a parameter nor referenced`);
}
for (const [action, byId] of predicates) for (const id of byId.keys()) if (!used.has(`${action}/${id}`)) fail(`predicate ${action}/${id} is not used by the evaluation IR`);
for (const action of predicates.keys()) if (!Object.values(ir.subjects).some((s) => s.action === action)) fail(`action ${action} has no subject`);

// ------------------------------------------------------------------ common entry (eval-ir.v1.json `input`)
// One test per declared check; the order and the codes come from the IR. The first failure is the result.
type EntryState = { bytes: Buffer; config: unknown; text?: string; value?: unknown };
const ENTRY_TESTS: Record<string, (st: EntryState) => boolean> = {
  'invalid-utf8': (st) => { try { st.text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(st.bytes); return true; } catch { return false; } },
  'byte-order-mark': (st) => !(st.bytes[0] === 0xef && st.bytes[1] === 0xbb && st.bytes[2] === 0xbf),
  'invalid-json': (st) => { try { st.value = JSON.parse(st.text!); return true; } catch { return false; } },
  'duplicate-key': (st) => !duplicateKey(st.text!),
  'missing-config-key': (st) => record(st.config) && Object.hasOwn(st.config, 'requested') && Object.hasOwn(st.config, 'origins'),
  'invalid-requested': (st) => Array.isArray((st.config as Record<string, unknown>).requested),
  'invalid-origins': (st) => Array.isArray((st.config as Record<string, unknown>).origins),
};
if (ir.input.stop !== 'first-failure') fail(`unsupported entry stop ${ir.input.stop}`);
for (const c of ir.input.checks) if (!ENTRY_TESTS[c.error]) fail(`no entry test for ${c.error}`);
function commonEntry(bytes: Buffer, config: unknown): { reject: Diag } | { value: unknown; config: Record<string, unknown> } {
  const st: EntryState = { bytes, config };
  for (const c of [...ir.input.checks].sort((a, b) => a.order - b.order)) if (!ENTRY_TESTS[c.error](st)) return { reject: { field: c.field, error: c.error } };
  return { value: st.value, config: config as Record<string, unknown> };
}

// ------------------------------------------------------------------ interpreter
class ArmDException { name: 'TypeError'; at: string; constructor(name: 'TypeError', at: string) { this.name = name; this.at = at; } }
type Found = { present: boolean; value?: unknown };
function at(value: unknown, keys: string[]): Found {
  let v = value;
  for (const key of keys) {
    if (Array.isArray(v) && /^(?:0|[1-9][0-9]*)$/.test(key) && Number(key) < v.length) { v = v[Number(key)]; continue; }
    if (!record(v) || !Object.hasOwn(v, key)) return { present: false };
    v = v[key];
  }
  return { present: true, value: v };
}
function jsonType(found: Found) {
  if (!found.present) return 'absent';
  const v = found.value;
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (record(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
const parseUrl = (v: unknown) => { if (typeof v !== 'string') return null; try { return new URL(v); } catch { return null; } };
type Frame = { name: string; subject: unknown; parent?: Frame; root: unknown; config: Record<string, unknown>; acc: Record<string, unknown[]>; memo: Map<string, unknown> };
type Ctx = { trace: string[] };
const regexCache = new Map<string, RegExp>();
const regex = (source: string) => { if (!regexCache.has(source)) regexCache.set(source, new RegExp(source)); return regexCache.get(source)!; };
const line = (x: unknown) => `${x === undefined ? 'undefined' : JSON.stringify(x)}\n`;

function param(frame: Frame, id: string, ctx: Ctx): unknown {
  if (frame.memo.has(id)) return frame.memo.get(id);
  const spec = ir.subjects[frame.name].bindings[id] ?? fail(`${frame.name}: no binding ${id}`);
  const v = project(spec, frame, ctx);
  frame.memo.set(id, v);
  return v;
}
const resolve = (frame: Frame, segments: Segment[], ctx: Ctx) => segments.map((s) => {
  if (typeof s === 'string') return s;
  const v = param(frame, s.binding, ctx);
  return typeof v === 'string' ? v : '\u0000absent'; // a non-string name selects nothing
});
function project(p: Projection, frame: Frame, ctx: Ctx): unknown {
  if (p.from === 'selector') {
    const target = p.of === 'parent' ? frame.parent!.subject : frame.subject;
    const s = record(target) ? target : {};
    return JSON.stringify(ir.selector.fields.map((f) => at(s, f).value));
  }
  if (p.from === 'concat') return p.parts.map((part) => { const v = project(part, frame, ctx); return v === null ? '' : String(v); }).join(p.separator);
  if (p.from === 'evaluate') {
    const base = p.base === 'parent' ? frame.parent! : frame;
    const keys = resolve(frame, p.path, ctx);
    const found = at(base.subject, keys);
    const owner: Frame = keys.length ? { ...base, subject: at(base.subject, keys.slice(0, -1)).value } : base;
    const runOn = (subject: unknown) => { const out = run(p.subject, { ...frame, name: p.subject, subject, parent: owner, memo: new Map() }, ctx); return out.diags.length === 0 && out.details.length === 0; };
    if (p.over === 'value') return runOn(found.present ? found.value : undefined);
    if (p.over === 'elements') {
      if (!Array.isArray(found.value)) return null;
      let list = found.value as unknown[];
      if (p.append) { const extra = at(frame.subject, p.append); if (extra.present) list = [...list, extra.value]; }
      return list.slice(p.skip ?? 0).every(runOn);
    }
    if (!record(found.value)) return null;
    return Object.entries(found.value).every(([key, value]) => runOn({ key, value }));
  }
  const base = p.from === 'subject' ? frame.subject : p.from === 'parent' ? frame.parent?.subject : p.from === 'root' ? frame.root
    : p.from === 'config' ? frame.config : frame.acc;
  const found = at(base, resolve(frame, p.path, ctx));
  let v = found.value;
  // Array options: append, skip, where, field, filter, index.
  let list: unknown[] | null = Array.isArray(v) ? v : null;
  if (list) {
    if (p.append) { const extra = at(frame.subject, p.append); if (extra.present) list = [...list, extra.value]; }
    if (p.skip) list = list.slice(p.skip);
    if (p.where) { const w = p.where; list = list.filter((x) => { const f = at(x, w.path); return f.present && f.value === w.equals; }); }
    if (p.filter === 'nonempty-string') list = list.filter((x) => typeof x === 'string' && x.length > 0);
  }
  const fieldOf = (x: unknown) => (p.field ? at(x, p.field).value : x);
  if (p.index !== undefined) { const f: Found = list && p.index < list.length ? { present: true, value: list[p.index] } : { present: false }; v = f.value; list = null; return scalar(p, f, v); }
  if (list) {
    switch (p.as) {
      case 'items': return list.map((x) => line(fieldOf(x))).join('');
      case 'canonical-items': return list.map((x) => { const y = fieldOf(x); return `${y === undefined ? 'undefined' : canonical(y)}\n`; }).join('');
      case 'set-items': return list.map((x, i) => { const y = fieldOf(x); return y !== null && typeof y === 'object' ? `<identity ${i}>\n` : line(y); }).join('');
      case 'url-items': return list.map((x) => { const u = parseUrl(x); return line(u ? p.components!.map((c) => u[c]) : null); }).join('');
      case 'count': return p.matching ? list.filter((x) => regex(p.matching!).test(line(x).slice(0, -1))).length : list.length;
      case 'list': return list;
      case 'nonempty-string-list': return list.filter((x) => typeof x === 'string' && x.length > 0);
      default: break;
    }
  }
  return scalar(p, found, v);
}
function scalar(p: Extract<Projection, { as: string }>, found: Found, v: unknown): unknown {
  switch (p.as) {
    case 'type': return jsonType(found);
    case 'string': if (typeof v !== 'string') return null; if (p.capture) return regex(p.capture).exec(v)?.[1] ?? null; return v;
    case 'number': return typeof v === 'number' ? v : null;
    case 'integer': return Number.isSafeInteger(v) ? v : null;
    case 'boolean': return typeof v === 'boolean' ? v : null;
    case 'json': return found.present ? JSON.stringify(v) : null;
    case 'canonical': return found.present ? canonical(v) : null;
    case 'to-string': {
      if (!found.present) return null;
      try { return String(v); } catch { throw new ArmDException('TypeError', p.throwsAt ?? fail('to-string without throwsAt')); }
    }
    case 'keys': return record(v) ? Object.keys(v).sort().map((k) => `${JSON.stringify(k)};`).join('') : null;
    case 'count': return record(v) ? Object.keys(v).length : null;
    case 'url': { const u = parseUrl(v); return u ? u[p.component!] : null; }
    case 'items': case 'canonical-items': case 'set-items': case 'url-items': return null;
    case 'list': case 'nonempty-string-list': return fail(`list projection ${p.path.join('.')} is not an array`);
    default: return fail(`unknown projection ${(p as { as: string }).as}`);
  }
}
function holds(c: Cond, value: (v: any) => unknown): boolean {
  switch (c.type) {
    case 'true': return true;
    case 'and': return c.and.conditions.every((x: Cond) => holds(x, value)); // left to right, first deciding operand
    case 'or': return c.or.conditions.some((x: Cond) => holds(x, value));
    case 'not': return !holds(c.not.condition, value);
    case 'regex': { const v = value(c.regex.value); return typeof v === 'string' && regex(c.regex.regex).test(v); }
    case 'comparison': {
      const { left, operator, right } = c.comparison; const l = value(left); const r = value(right);
      const num = typeof l === 'number' && typeof r === 'number';
      switch (operator) {
        case 'EQUALS': return l !== null && l === r;
        case 'GREATER_THAN': return num && (l as number) > (r as number);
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
type Outcome = { diags: Diag[]; details: string[]; stopAll: boolean };
function run(name: string, frame: Frame, ctx: Ctx): Outcome {
  const spec = ir.subjects[name];
  const byId = predicates.get(spec.action)!;
  const out: Outcome = { diags: [], details: [], stopAll: false };
  const value = (v: any) => (v.type === 'parameterId' ? param(frame, v.parameterId, ctx) : v.type === 'staticValue' ? staticValue(v.staticValue) : fail(`unsupported value ${v.type}`));
  const test = (id: string) => holds(byId.get(id)!, value);
  const selector = () => param(frame, 'selector', ctx) as string;
  const emit = (d: Diagnostic, details?: string[]): Diag => ({
    field: d.field, error: d.error, ...(d.selector === 'current-selector' ? { selector: selector() } : {}), ...(d.details === 'delegated' ? { details } : {}),
  });
  const child = (subjectName: string, subject: unknown): Frame => ({ ...frame, name: subjectName, subject, parent: frame, memo: new Map() });
  for (const step of spec.steps as Step[]) {
    if (step.kind === 'each') {
      if (!test(step.predicate)) continue;
      for (const item of at(frame.subject, step.path).value as unknown[]) {
        const sub = run(step.subject, child(step.subject, item), ctx);
        out.diags.push(...sub.diags);
        if (sub.stopAll) { out.stopAll = true; return out; }
      }
      continue;
    }
    if (step.kind === 'delegate') {
      if (step.when && !test(step.when)) continue;
      const found = at(frame.subject, step.path);
      const value0 = found.present ? found.value : undefined;
      const owner: Frame = step.path.length ? { ...frame, subject: at(frame.subject, step.path.slice(0, -1)).value } : frame;
      const runChild = (subject: unknown) => run(step.subject, { ...child(step.subject, subject), parent: owner }, ctx);
      let details: string[] = [];
      if (step.over === 'value') details = runChild(value0).details;
      else for (const item of value0 as unknown[]) { details = runChild(item).details; if (details.length) break; }
      if (!details.length) continue;
      const pr = step.projection;
      if (pr.into === 'details') out.diags.push(emit(pr.emit, details));
      else if (pr.into === 'errors') out.diags.push(...details.map((error) => ({ field: pr.emit.field, error })));
      else if (pr.into === 'own-details') out.details.push(details[0]);
      else {
        const sel = pr.emit.selector;
        const withSelector = sel === 'current-selector' || (typeof sel === 'object' && test(sel.when));
        out.diags.push({ field: pr.emit.field, error: details[0], ...(withSelector ? { selector: selector() } : {}) });
      }
      ctx.trace.push(step.rule);
      if (step.shortCircuit === 'whole-evaluation') { out.stopAll = true; return out; }
      if (step.shortCircuit === 'current-element') break;
      continue;
    }
    if (step.kind === 'throw') {
      if (!test(step.predicate)) { ctx.trace.push(step.rule); throw new ArmDException(step.onFalse.exception, step.onFalse.at); }
      continue;
    }
    const ok = test(step.predicate);
    if (step.kind === 'check' && step.accumulator) (frame.acc[step.accumulator.name] ??= []).push(param(frame, step.accumulator.value, ctx));
    if (ok) continue;
    ctx.trace.push(step.rule);
    if (step.kind === 'detail') out.details.push(step.onFalse.detail);
    else out.diags.push(emit(step.onFalse.emit));
    if (step.onFalse.shortCircuit === 'whole-evaluation') { out.stopAll = true; return out; }
    if (step.onFalse.shortCircuit === 'current-element') break;
  }
  return out;
}
type Result = { verdict: 'reject-input' | 'allow' | 'refuse' | 'exception'; diags: Diag[]; exception?: { name: string; at: string } };
const exceptionRecord = (): Diag[] => [{ field: ir.exception.record.field, error: ir.exception.record.error }];
function armD(input: unknown, config: Record<string, unknown>): Result & { trace: string[] } {
  const ctx: Ctx = { trace: [] };
  const frame: Frame = { name: ir.entry, subject: input, root: input, config, acc: Object.fromEntries(Object.keys(ir.accumulators).map((k) => [k, []])), memo: new Map() };
  try {
    const { diags } = run(ir.entry, frame, ctx);
    return { verdict: diags.length ? 'refuse' : 'allow', diags, trace: ctx.trace };
  } catch (e) {
    if (!(e instanceof ArmDException)) throw e;
    return { verdict: 'exception', diags: exceptionRecord(), exception: { name: e.name, at: e.at }, trace: ctx.trace };
  }
}

// ------------------------------------------------------------------ reference
const sourceFile = path.join(referenceDir, PIN.sourcePath);
if (!existsSync(sourceFile)) fail(`reference source missing: ${sourceFile} (shallow-clone kotoba-lang/kotoba@${PIN.commit}; see README.md)`);
const sourceSha = sha256(readFileSync(sourceFile));
if (sourceSha !== PIN.sourceSha256) fail(`reference source sha256 ${sourceSha} != ${PIN.sourceSha256}`);
let referenceCommit = 'unknown';
try { referenceCommit = execFileSync('git', ['-C', referenceDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* source digest is the binding check */ }
const { clientRuntimeProblems } = await import(pathToFileURL(sourceFile).href);
const sourceName = path.basename(PIN.sourcePath);
function reference(input: unknown, config: Record<string, unknown>): Result {
  try {
    const diags = clientRuntimeProblems(input, config.requested, config.origins) as Diag[];
    return { verdict: diags.length ? 'refuse' : 'allow', diags };
  } catch (e) {
    const frameLine = String((e as Error).stack ?? '').split('\n').find((l) => l.includes(sourceName));
    const lineNo = frameLine?.match(new RegExp(`${sourceName.replace('.', '\\.')}:(\\d+):`))?.[1];
    return { verdict: 'exception', diags: exceptionRecord(), exception: { name: (e as Error).constructor.name, at: lineNo ? `js:${lineNo}` : 'unknown' } };
  }
}

// ------------------------------------------------------------------ compare
const deepFreeze = <T,>(v: T): T => { if (v && typeof v === 'object') { Object.values(v).forEach(deepFreeze); Object.freeze(v); } return v; };
const norm = (r: Result) => JSON.stringify({ verdict: r.verdict, ...(r.exception ? { exception: r.exception } : {}),
  diagnostics: r.diags.map((x) => ({ field: x.field, error: x.error, ...(x.selector !== undefined ? { selector: x.selector } : {}), ...(x.details !== undefined ? { details: x.details } : {}) })) });
const fromExpected = (c: Case): Result | null => (c.expectedResult ? { verdict: c.expectedResult.verdict, diags: c.expectedResult.diagnostics, ...(c.expectedResult.exception ? { exception: c.expectedResult.exception } : {}) }
  : c.expected ? { verdict: c.expected.length ? 'refuse' : 'allow', diags: c.expected } : null);
const knownSites = new Set(ir.exception.knownSites.map((k) => k.at));
const results = suite.cases.map((c) => {
  const bytes = c.inputBase64 !== undefined ? Buffer.from(c.inputBase64, 'base64') : Buffer.from(JSON.stringify(c.input), 'utf8');
  const entered = commonEntry(bytes, Object.hasOwn(c, 'config') ? c.config : suite.config);
  const exp = fromExpected(c);
  let a: Result & { trace: string[] }; let ref: Result | null = null; let unchanged = true;
  if ('reject' in entered) a = { verdict: 'reject-input', diags: [entered.reject], trace: [] }; // validators not invoked
  else {
    const config = deepFreeze(JSON.parse(JSON.stringify(entered.config)));
    const before = JSON.stringify(entered.value);
    const inputA = deepFreeze(JSON.parse(before)); const inputR = deepFreeze(JSON.parse(before));
    a = armD(inputA, config);
    ref = reference(inputR, config);
    unchanged = JSON.stringify(inputA) === before && JSON.stringify(inputR) === before;
  }
  return {
    id: c.id, ...(c.area ? { area: c.area } : {}), ...(c.purpose ? { purpose: c.purpose } : {}), expected: exp?.verdict ?? null,
    armD: a.verdict, armDDiagnostics: a.diags, ...(a.exception ? { armDException: a.exception } : {}), armDFailedSteps: a.trace,
    reference: ref?.verdict ?? 'not-invoked', referenceDiagnostics: ref?.diags ?? [], ...(ref?.exception ? { referenceException: ref.exception } : {}),
    unknownExceptionSite: ref?.exception !== undefined && !knownSites.has(ref.exception.at),
    armDMatchesExpected: exp ? norm(a) === norm(exp) : null, referenceMatchesExpected: exp && ref ? norm(ref) === norm(exp) : null,
    armDMatchesReference: ref ? norm(a) === norm(ref) : null, inputUnchanged: unchanged,
  };
});

const mark = (b: boolean | null) => (b === null ? '-' : b ? 'match' : 'MISMATCH');
console.log(`Arm D inputs   osdk-ir.json sha256 ${sha256(osdkText)}; eval-ir.v1.json sha256 ${sha256(evalText)} (${ir.schema})`);
console.log(`Reference      kotoba ${referenceCommit} ${PIN.sourcePath} sha256 ${sourceSha}`);
console.log(`Cases          ${path.relative(here, caseFile)} sha256 ${sha256(caseBytes)}; ${suite.cases.length} cases${casesFile ? ' (review-only independent evaluation; not Arm D inputs, not hidden tests)' : ''}`);
console.log('Scope          agreement on these cases only. Not a Foundry-native execution.');
console.log('');
console.log(['id'.padEnd(44), 'expected'.padEnd(12), 'armD'.padEnd(12), 'armD diag', 'reference'.padEnd(11), 'ref diag', 'armD≡ref', 'input'].join('  '));
for (const r of results) {
  console.log([r.id.padEnd(44), String(r.expected ?? '-').padEnd(12), r.armD.padEnd(12), mark(r.armDMatchesExpected).padEnd(9), r.reference.padEnd(11),
    mark(r.referenceMatchesExpected).padEnd(8), mark(r.armDMatchesReference).padEnd(8), r.inputUnchanged ? 'unchanged' : 'MUTATED'].join('  '));
}
type R = typeof results[number];
const count = (f: (r: R) => boolean, among: (r: R) => boolean = () => true) => { const xs = results.filter(among); return `${xs.filter(f).length}/${xs.length}`; };
const tally = (key: 'armD' | 'reference') => Object.fromEntries(['reject-input', 'allow', 'refuse', 'exception', 'not-invoked'].map((v) => [v, results.filter((r) => r[key] === v).length]).filter(([, n]) => n));
const summary = {
  armDMatchesExpected: count((r) => r.armDMatchesExpected === true, (r) => r.armDMatchesExpected !== null),
  referenceMatchesExpected: count((r) => r.referenceMatchesExpected === true, (r) => r.referenceMatchesExpected !== null),
  armDMatchesReference: count((r) => r.armDMatchesReference === true, (r) => r.armDMatchesReference !== null),
  inputUnchanged: count((r) => r.inputUnchanged), unknownExceptionSites: results.filter((r) => r.unknownExceptionSite).map((r) => r.id),
  armD: tally('armD'), reference: tally('reference'),
};
console.log('');
console.log(`Arm D vs expected ${summary.armDMatchesExpected}; reference vs expected ${summary.referenceMatchesExpected}; Arm D vs reference ${summary.armDMatchesReference}; input unchanged ${summary.inputUnchanged}; unknown exception sites ${summary.unknownExceptionSites.length}; Arm D ${JSON.stringify(summary.armD)}; reference ${JSON.stringify(summary.reference)}`);
const asResult = (verdict: string, diags: Diag[], exception?: { name: string; at: string }) => norm({ verdict, diags, exception } as Result);
for (const r of results.filter((x) => x.armDMatchesReference === false || x.armDMatchesExpected === false || x.referenceMatchesExpected === false)) {
  console.log(`  MISMATCH ${r.id}\n    armD ${asResult(r.armD, r.armDDiagnostics, r.armDException)} steps ${r.armDFailedSteps.join(',')}\n    ref  ${asResult(r.reference, r.referenceDiagnostics, r.referenceException)}`);
}
for (const id of summary.unknownExceptionSites) console.log(`  IMPLEMENTATION MISMATCH (exception outside the known sites) ${id}`);
if (jsonOut) {
  writeFileSync(path.resolve(jsonOut), `${JSON.stringify({ pin: { ...PIN, referenceCommit }, inputs: { osdkIrSha256: sha256(osdkText), evalIrSha256: sha256(evalText), cases: path.relative(here, caseFile), casesSha256: sha256(caseBytes) },
    scope: casesFile ? 'review-only independent evaluation; not Arm D inputs, not hidden tests; not a Foundry-native execution' : 'public vectors only; not a Foundry-native execution', summary, results }, null, 2)}\n`);
}
const ok = results.every((r) => r.armDMatchesReference !== false && r.armDMatchesExpected !== false && r.referenceMatchesExpected !== false
  && r.inputUnchanged && !r.unknownExceptionSite);
process.exit(ok ? 0 : 1);
