// Ledger tables for Arm D review (AWAI-4320, item 839). Confirmation tooling, not an Arm D input.
//
//   node review/ledger.mts           # write ledger.md
//   node review/ledger.mts --check   # exit 1 when ledger.md is stale or a cross-reference is broken
//
// Builds ledger.md from the Arm D inputs only (osdk-ir.json, eval-ir.v1.json, derived/lists.json):
//   1. every leaf (one evaluation-IR step = one predicate), in IR order, with its diagnostic, short-circuit,
//      contract lines and the D inputs it reads;
//   2. rule → D inputs: the bindings (JSON paths of the input) and the derived constants each predicate reads;
//   3. D input → rules: every binding and every derived constant, with the leaves that read it.
// The check fails when a predicate reads a parameter with no binding, a binding is read by no leaf, or a
// derived constant is used by no predicate: then the D inputs would hold a fact no rule accounts for.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f: string) => readFileSync(path.join(here, f), 'utf8');
const osdk = JSON.parse(read('osdk-ir.json'));
const ir = JSON.parse(read('eval-ir.v1.json'));
const listsText = read('derived/lists.json');
const lists = JSON.parse(listsText);
const listsSha = createHash('sha256').update(listsText).digest('hex');
const problems: string[] = [];

// ---------------------------------------------------------------- predicates
type Cond = Record<string, any>;
const actions = new Map<string, { description: string; predicates: Map<string, { cond: Cond; text: string }> }>();
for (const [apiName, e] of Object.entries<any>(osdk.actionTypes)) {
  const name = apiName.slice(ir.ontology.namespace.length);
  const predicates = new Map<string, { cond: Cond; text: string }>();
  for (const r of Object.values<any>(e.actionType.actionTypeLogic.validation.actionTypeLevelValidation.rules)) {
    const id = r.displayMetadata.typeClasses.find((t: any) => t.kind === 'armd.predicate').name;
    predicates.set(id, { cond: r.condition, text: r.displayMetadata.failureMessage.slice(id.length + 2) });
  }
  actions.set(name, { description: e.actionType.metadata.displayMetadata.description.replace(/ Predicates only; never applied\.$/, ''), predicates });
}
function walk(c: Cond, params: Set<string>, regexes: string[], statics: unknown[]) {
  if (c.type === 'and' || c.type === 'or') for (const x of c[c.type].conditions) walk(x, params, regexes, statics);
  else if (c.type === 'not') walk(c.not.condition, params, regexes, statics);
  else if (c.type === 'regex') { params.add(c.regex.value.parameterId); regexes.push(c.regex.regex); }
  else if (c.type === 'comparison') for (const v of [c.comparison.left, c.comparison.right]) {
    if (v.type === 'parameterId') params.add(v.parameterId); else statics.push(v.staticValue[v.staticValue.type]);
  }
}
// Derived constants: a predicate uses one when its regexes or static lists hold the constant's list in one of
// the forms ontology.mts writes it (alternation, JSON-line alternation, exact key set, static string list).
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const forms = (l: string[]) => [l.map(esc).join('|'), l.map((v) => esc(JSON.stringify(v))).join('|'), [...l].sort().map((k) => `${JSON.stringify(k)};`).join('')];
const constantLists: { name: string; key?: string; values: string[]; lines: string }[] = [];
for (const [name, c] of Object.entries<any>(lists.constants)) {
  if (Array.isArray(c.values)) constantLists.push({ name, values: c.values, lines: c.lines });
  else for (const [key, v] of Object.entries<any>(c.values)) constantLists.push({ name, key, values: v, lines: c.lines });
}
const usesList = (regexes: string[], statics: unknown[], l: string[]) => statics.some((s) => Array.isArray(s) && JSON.stringify(s) === JSON.stringify(l))
  || regexes.some((r) => forms(l).some((f) => f.length > 0 && r.includes(f)));

// ---------------------------------------------------------------- bindings
const describe = (p: any): string => {
  if (p.from === 'selector') return p.of === 'parent' ? 'selector(parent)' : 'selector';
  if (p.from === 'concat') return `concat(${p.parts.map(describe).join(', ')})`;
  const seg = (p.path ?? []).map((s: any) => (typeof s === 'string' ? s : `{${s.binding}}`)).join('.') || '·';
  if (p.from === 'evaluate') return `evaluate ${p.subject} over ${p.over} of ${p.base === 'parent' ? 'parent' : 'subject'}.${seg}`;
  const opts = ['where', 'field', 'append', 'skip', 'index', 'filter', 'matching', 'capture', 'component', 'components', 'throwsAt']
    .filter((k) => p[k] !== undefined).map((k) => `${k}=${typeof p[k] === 'string' || typeof p[k] === 'number' ? p[k] : JSON.stringify(p[k])}`);
  return `${p.from}.${seg} as ${p.as}${opts.length ? ` (${opts.join(', ')})` : ''}`;
};

// ---------------------------------------------------------------- leaves
type Leaf = { subject: string; index: number; rule: string; predicate: string; kind: string; outcome: string; shortCircuit: string; params: string[]; constants: string[]; source: string; text: string };
const leaves: Leaf[] = [];
const bindingReaders = new Map<string, Set<string>>(); // subject/binding -> leaves
const constantReaders = new Map<string, Set<string>>(); // constant -> leaves
const usedPredicates = new Set<string>();
const outcomeOf = (step: any): [string, string] => {
  if (step.kind === 'check') return [`{field:'${step.onFalse.emit.field}', error:'${step.onFalse.emit.error}'${step.onFalse.emit.selector ? ', selector' : ''}}${step.accumulator ? `; accumulate ${step.accumulator.value} → ${step.accumulator.name} after the check` : ''}`, step.onFalse.shortCircuit];
  if (step.kind === 'detail') return [`detail \`${step.onFalse.detail}\``, step.onFalse.shortCircuit];
  if (step.kind === 'throw') return [`**${step.onFalse.exception}** at ${step.onFalse.at} (outcome: exception)`, 'whole-evaluation'];
  if (step.kind === 'each') return [`iterate ${step.path.join('.')} with ${step.subject} (input order)`, 'none'];
  const pr = step.projection;
  const into = pr.into === 'details' ? `one diagnostic {field:'${pr.emit.field}', error:'${pr.emit.error}', selector, details}`
    : pr.into === 'error' ? `first detail as {field:'${pr.emit.field}', error:<detail>${pr.emit.selector ? typeof pr.emit.selector === 'string' ? ', selector' : `, selector when ${pr.emit.selector.when}` : ''}}`
      : pr.into === 'errors' ? `each detail as {field:'${pr.emit.field}', error:<detail>}` : 'first detail as own detail';
  return [`delegate ${step.over === 'elements' ? `each of ${step.path.join('.')}` : step.path.join('.') || '(this subject)'} to ${step.subject}${step.when ? ` when ${step.when}` : ''}: ${into}`, step.shortCircuit];
};
for (const [subjectName, subject] of Object.entries<any>(ir.subjects)) {
  const action = actions.get(subject.action)!;
  subject.steps.forEach((step: any, i: number) => {
    const ids = [step.predicate, step.when, step.projection?.emit?.selector?.when].filter(Boolean) as string[];
    const params = new Set<string>(); const regexes: string[] = []; const statics: unknown[] = [];
    for (const id of ids) {
      const p = action.predicates.get(id); if (!p) { problems.push(`${subjectName}#${i + 1}: no predicate ${id}`); continue; }
      usedPredicates.add(`${subject.action}/${id}`); walk(p.cond, params, regexes, statics);
    }
    // Also counted: a predicate whose text names the constant (it is applied per entry, e.g. one list per action).
    const named = ids.map((id) => action.predicates.get(id)?.text ?? '').join(' ');
    const constants = [...new Set(constantLists.filter((c) => usesList(regexes, statics, c.values) || new RegExp(`\\b${c.name}\\b`).test(named))
      .map((c) => (c.key && !new RegExp(`\\b${c.name}\\b`).test(named) ? `${c.name}[${c.key}]` : c.name)))];
    for (const id of params) {
      if (!subject.bindings[id]) problems.push(`${subjectName}#${i + 1}: parameter ${id} has no binding`);
      const k = `${subjectName}/${id}`; if (!bindingReaders.has(k)) bindingReaders.set(k, new Set()); bindingReaders.get(k)!.add(step.rule);
    }
    for (const c of constants) { const n = c.replace(/\[.*$/, ''); if (!constantReaders.has(n)) constantReaders.set(n, new Set()); constantReaders.get(n)!.add(step.rule); }
    const [outcome, shortCircuit] = outcomeOf(step);
    const text = ids.map((id) => action.predicates.get(id)?.text).filter(Boolean).join(' / ');
    leaves.push({ subject: subjectName, index: i + 1, rule: step.rule, predicate: ids.join(', '), kind: step.kind, outcome, shortCircuit, params: [...params].sort(), constants, source: action.description, text });
  });
}
for (const [a, info] of actions) for (const id of info.predicates.keys()) if (!usedPredicates.has(`${a}/${id}`)) problems.push(`predicate ${a}/${id} is read by no step`);
// A binding counts as read when a predicate, a selector, an accumulator or a {binding} path segment reads it.
for (const [subjectName, subject] of Object.entries<any>(ir.subjects)) {
  const refs = new Set<string>();
  const visit = (p: any) => { if (p.from === 'concat') p.parts.forEach(visit); for (const s of p.path ?? []) if (typeof s !== 'string') refs.add(s.binding); };
  Object.values(subject.bindings).forEach(visit);
  for (const st of subject.steps) { if (st.accumulator) refs.add(st.accumulator.value); if (st.kind === 'check' && st.onFalse.emit.selector) refs.add('selector'); }
  if (subject.steps.some((st: any) => st.kind === 'delegate' && st.projection.emit?.selector)) refs.add('selector');
  for (const id of Object.keys(subject.bindings)) {
    if (id === subject.key) continue;
    if (!bindingReaders.has(`${subjectName}/${id}`) && !refs.has(id)) problems.push(`binding ${subjectName}/${id} is read by no leaf`);
    if (refs.has(id) && !bindingReaders.has(`${subjectName}/${id}`)) bindingReaders.set(`${subjectName}/${id}`, new Set([id === 'selector' ? '(selector of emitted diagnostics)' : '(path segment / accumulator)']));
  }
}
for (const name of Object.keys(lists.constants)) if (!constantReaders.has(name)) problems.push(`derived constant ${name} is used by no predicate`);

// ---------------------------------------------------------------- markdown
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const constText = (name: string) => `js:${lists.constants[name].lines.slice(3)} の定数 ${name} と同一（生成物 derived/lists.json、sha256 ${listsSha}）`;
const out: string[] = [];
out.push('# 葉と D 入力の対応表（生成物）', '',
  '**規則台帳 v1（final、AwaiSpec msg_e3b24532fd62）の生成物。** このファイルは `review/ledger.mts` が D 入力（`osdk-ir.json`、`eval-ir.v1.json`、`derived/lists.json`）だけから生成します。手で編集しません。', '',
  `- 葉（評価 IR の手順）: ${leaves.length}。subject: ${Object.keys(ir.subjects).length}。述語: ${usedPredicates.size}。束縛: ${bindingReaders.size}。派生定数: ${constantReaders.size}/${Object.keys(lists.constants).length}`,
  `- 未写像（unrepresented）の手順: ${leaves.filter((l) => l.kind === 'unrepresented').length}`,
  `- 生成時の検査: 束縛のない引数、どの葉も読まない束縛、どの述語も使わない派生定数を拒否する（${problems.length ? `**${problems.length} 件の問題**` : '問題 0 件'}）`,
  '- D が自前の事実を足していないことの読み方: 各葉が読むのは (1) 入力 JSON の射影（束縛）、(2) 固定 SHA の定数から生成した一覧、(3) 「契約根拠」列の js 行にある正規表現・数値・文字列だけです。(3) の転記は rules.md の補助定義で js 行ごとに対応づけています。', '',
  '## 1. 葉（IR 順）', '',
  '| subject#手順 | 規則 ID | 種類 | 偽のとき | 短絡 | 契約根拠 | 述語の要約 |', '|---|---|---|---|---|---|---|');
for (const l of leaves) out.push(`| ${l.subject}#${l.index} | ${l.rule} | ${l.kind} | ${cell(l.outcome)} | ${l.shortCircuit} | ${cell(l.source)} | ${cell(l.text)} |`);
out.push('', '## 2. 規則 → D 入力', '', '| 規則 ID | 読む束縛（subject/引数） | 読む派生定数 |', '|---|---|---|');
for (const l of leaves) out.push(`| ${l.rule} | ${l.params.map((p) => `${l.subject}/${p}`).join('<br>') || '—'} | ${l.constants.join('<br>') || '—'} |`);
out.push('', '## 3. D 入力 → 規則', '', '### 3.1 派生定数', '', '| 定数 | 根拠（規則本文に書く形） | 使う規則 |', '|---|---|---|');
for (const name of Object.keys(lists.constants)) out.push(`| ${name} | ${constText(name)} | ${[...(constantReaders.get(name) ?? [])].join('<br>') || '**なし**'} |`);
out.push('', '### 3.2 束縛（入力 JSON の射影）', '', '| subject/引数 | 射影 | 読む規則 |', '|---|---|---|');
for (const [subjectName, subject] of Object.entries<any>(ir.subjects)) {
  for (const [id, p] of Object.entries<any>(subject.bindings)) {
    if (id === subject.key) continue;
    out.push(`| ${subjectName}/${id} | ${cell(describe(p))} | ${[...(bindingReaders.get(`${subjectName}/${id}`) ?? [])].join('<br>') || '**なし**'} |`);
  }
}
if (problems.length) out.push('', '## 問題', '', ...problems.map((p) => `- ${p}`));
const text = `${out.join('\n')}\n`;
const file = path.join(here, 'ledger.md');
if (process.argv.includes('--check')) {
  let current = ''; try { current = readFileSync(file, 'utf8'); } catch { /* missing */ }
  if (current !== text) { console.error('ledger.md is stale; run node review/ledger.mts'); process.exit(1); }
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log(`ledger.md matches (${leaves.length} leaves, 0 problems)`);
} else {
  writeFileSync(file, text);
  console.log(`wrote ledger.md (${leaves.length} leaves; ${problems.length} problems)`);
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
}
