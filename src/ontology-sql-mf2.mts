// Unicode MessageFormat 2 (LDML 48 `message.abnf`) subset evaluator for Yataverse Ontology SQL
// FORMAT_MESSAGE (codex:ontology-sql-i18n, DesignDecision `yataverse.sql-i18n.mf2-evaluator`).
//
// Zero external dependencies, no eval. The supported subset is the part of MF2 that the canonical
// `MessagePattern` rows (cloud-itonami/itonami ontology/tagengo.mts) use, checked against messageformat 4.1.0:
//
// - simple messages (leading whitespace is kept), quoted patterns `{{...}}`, escapes `\\ \{ \} \|`;
// - `.input {$var :fn ...}` and `.local $var = {expr}` declarations, `.match $sel ...` with one or more
//   selectors, number-literal / quoted / unquoted keys and the `*` catch-all;
// - expressions with a variable, a literal (`|quoted|`, name or number) or only a function; options whose
//   value is a literal or a variable; `@attributes` are parsed and ignored; markup `{#b}`, `{/b}`, `{#br/}`
//   formats to the empty string;
// - functions `:string`, `:number`, `:integer` (options select=plural|ordinal|exact, minimumIntegerDigits,
//   minimumFractionDigits, maximumFractionDigits, minimumSignificantDigits, maximumSignificantDigits,
//   useGrouping, signDisplay) and the LDML 48 draft `:date`, `:time`, `:datetime` (option `length` or
//   `style`, plus `dateLength` / `timeLength` / `dateStyle` / `timeStyle` on `:datetime`).
//
// Determinism: date and time values are formatted in UTC (never the host time zone); numbers use
// Intl.NumberFormat and plural categories Intl.PluralRules of the given language tag.
//
// Errors fail closed:
// - a syntax or data-model error (bad syntax, unknown `.keyword`, duplicate declaration, missing selector
//   annotation, variant key count mismatch, duplicate variant, no `*` fallback variant) throws
//   Mf2PatternError: the catalog row is defective, so the SQL query fails;
// - a resolution or formatting error (missing variable, bad operand, unknown function) makes the result
//   `null`. No half-formatted `{$var}` text reaches a SQL row, and callers can fall back to the next
//   language with COALESCE or ORDER BY LOCALE_FALLBACK_RANK(...) like src/lib/tagengo.ts does.

export class Mf2PatternError extends Error {
  readonly type: string;
  constructor(type: string, message: string) {
    super(`${type}: ${message}`);
    this.name = 'Mf2PatternError';
    this.type = type;
  }
}

type Literal = { kind: 'literal'; value: string };
type Variable = { kind: 'variable'; name: string };
type Operand = Literal | Variable;
type FunctionRef = { name: string; options: Map<string, Operand> };
type Expression = { kind: 'expression'; operand: Operand | null; fn: FunctionRef | null };
type Markup = { kind: 'markup' };
type PatternPart = string | Expression | Markup;
type Declaration = { kind: 'input' | 'local'; name: string; value: Expression };
type Variant = { keys: (string | null)[]; pattern: PatternPart[] };
export type Mf2Message =
  | { kind: 'pattern'; declarations: Declaration[]; pattern: PatternPart[] }
  | { kind: 'select'; declarations: Declaration[]; selectors: string[]; variants: Variant[] };

export const MF2_MAX_PATTERN_LENGTH = 65_536;
const SUPPORTED_FUNCTIONS = new Set(['string', 'number', 'integer', 'date', 'time', 'datetime']);

// --- Parser -------------------------------------------------------------------------------------------

const isWs = (c: string | undefined) => c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\u3000';
const isBidi = (c: string | undefined) => c === '\u061C' || c === '\u200E' || c === '\u200F'
  || (c !== undefined && c >= '\u2066' && c <= '\u2069');

function isNameStart(cp: number): boolean {
  return (cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a) || cp === 0x5f || cp === 0x2b
    || (cp >= 0xa1 && cp <= 0x61b) || (cp >= 0x61d && cp <= 0x167f) || (cp >= 0x1681 && cp <= 0x1fff)
    || (cp >= 0x200b && cp <= 0x200d) || (cp >= 0x2010 && cp <= 0x2027) || (cp >= 0x2030 && cp <= 0x205e)
    || (cp >= 0x2060 && cp <= 0x2065) || (cp >= 0x206a && cp <= 0x2fff) || (cp >= 0x3001 && cp <= 0xd7ff)
    || (cp >= 0xe000 && cp <= 0xfdcf) || (cp >= 0xfdf0 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x1fffd)
    || (cp >= 0x20000 && cp <= 0xefffd && (cp & 0xfffe) !== 0xfffe);
}
const isNameChar = (cp: number) => isNameStart(cp) || (cp >= 0x30 && cp <= 0x39) || cp === 0x2d || cp === 0x2e;

class Parser {
  readonly src: string;
  pos = 0;
  constructor(src: string) { this.src = src; }

  fail(type = 'parse-error', what = 'unexpected input'): never {
    throw new Mf2PatternError(type, `${what} at offset ${this.pos}`);
  }
  peek(offset = 0) { return this.src[this.pos + offset]; }
  eof() { return this.pos >= this.src.length; }
  ws(required = false) {
    const start = this.pos;
    let sawSpace = false;
    while (!this.eof() && (isWs(this.peek()) || isBidi(this.peek()))) {
      if (isWs(this.peek())) sawSpace = true;
      this.pos++;
    }
    if (required && !sawSpace) this.fail('parse-error', 'expected whitespace');
    return this.pos > start;
  }
  expect(s: string) {
    if (!this.src.startsWith(s, this.pos)) this.fail(this.eof() ? 'missing-syntax' : 'parse-error', `expected '${s}'`);
    this.pos += s.length;
  }

  name(): string {
    const start = this.pos;
    const first = this.src.codePointAt(this.pos);
    if (first === undefined || !isNameStart(first)) this.fail('parse-error', 'expected a name');
    this.pos += first > 0xffff ? 2 : 1;
    for (;;) {
      const cp = this.src.codePointAt(this.pos);
      if (cp === undefined || !isNameChar(cp)) break;
      this.pos += cp > 0xffff ? 2 : 1;
    }
    return this.src.slice(start, this.pos).normalize('NFC');
  }
  identifier(): string {
    const first = this.name();
    if (this.peek() === ':') { this.pos++; return first + ':' + this.name(); }
    return first;
  }
  unquoted(): string {
    // unquoted-literal = name / number-literal (number-literal is a subset of name chars plus '-').
    const num = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?/.exec(this.src.slice(this.pos));
    if (num) {
      const after = this.src.codePointAt(this.pos + num[0].length);
      if (after === undefined || !isNameChar(after)) { this.pos += num[0].length; return num[0]; }
    }
    return this.name();
  }
  quoted(): string {
    this.expect('|');
    let out = '';
    for (;;) {
      const c = this.peek();
      if (c === undefined) this.fail('missing-syntax', 'unterminated quoted literal');
      if (c === '|') { this.pos++; return out.normalize('NFC'); }
      if (c === '\\') { out += this.escape(); continue; }
      out += c;
      this.pos++;
    }
  }
  escape(): string {
    this.pos++;
    const c = this.peek();
    if (c !== '\\' && c !== '{' && c !== '}' && c !== '|') this.fail('bad-escape', 'invalid escape');
    this.pos++;
    return c;
  }
  literal(): Literal {
    return { kind: 'literal', value: this.peek() === '|' ? this.quoted() : this.unquoted() };
  }
  variable(): Variable {
    this.expect('$');
    return { kind: 'variable', name: this.name() };
  }
  operandOrLiteral(): Operand {
    return this.peek() === '$' ? this.variable() : this.literal();
  }

  // Parses `{ ... }` and returns an expression or markup.
  placeholder(): Expression | Markup {
    this.expect('{');
    this.ws();
    const c = this.peek();
    if (c === '#' || c === '/') {
      this.pos++;
      this.identifier();
      this.optionsAndAttributes(new Map());
      this.ws();
      if (c === '#' && this.peek() === '/') this.pos++;
      this.expect('}');
      return { kind: 'markup' };
    }
    let operand: Operand | null = null;
    if (c === '$') operand = this.variable();
    else if (c !== ':') operand = this.literal();
    let fn: FunctionRef | null = null;
    const beforeWs = this.pos;
    const hadWs = this.ws();
    if (this.peek() === ':') {
      if (operand && !hadWs) this.fail('parse-error', 'expected whitespace before a function');
      this.pos++;
      fn = { name: this.identifier(), options: new Map() };
      this.optionsAndAttributes(fn.options);
    } else if (!operand) {
      this.fail('parse-error', 'expected an operand or a function');
    } else {
      this.pos = beforeWs;
      this.attributes();
    }
    this.ws();
    this.expect('}');
    return { kind: 'expression', operand, fn };
  }
  optionsAndAttributes(options: Map<string, Operand>) {
    for (;;) {
      const save = this.pos;
      if (!this.ws()) break;
      const c = this.peek();
      if (c === '@') { this.pos = save; this.attributes(); return; }
      if (c === '}' || c === '/' || c === undefined) { this.pos = save; return; }
      const key = this.identifier();
      this.ws();
      this.expect('=');
      this.ws();
      if (options.has(key)) this.fail('duplicate-option-name', `duplicate option '${key}'`);
      options.set(key, this.operandOrLiteral());
    }
  }
  attributes() {
    for (;;) {
      const save = this.pos;
      if (!this.ws() || this.peek() !== '@') { this.pos = save; return; }
      this.pos++;
      this.identifier();
      const beforeValue = this.pos;
      this.ws();
      if (this.peek() === '=') { this.pos++; this.ws(); this.literal(); } else this.pos = beforeValue;
    }
  }

  // pattern = *(text-char / escaped-char / placeholder); stops at '}' (quoted) or end of input (simple).
  pattern(quoted: boolean): PatternPart[] {
    const parts: PatternPart[] = [];
    let text = '';
    for (;;) {
      const c = this.peek();
      if (c === undefined) {
        if (quoted) this.fail('missing-syntax', "expected '}}'");
        break;
      }
      if (c === '}') {
        if (quoted) break;
        this.fail('parse-error', "unescaped '}'");
      }
      if (c === '\\') { text += this.escape(); continue; }
      if (c === '{') {
        if (text) { parts.push(text); text = ''; }
        parts.push(this.placeholder());
        continue;
      }
      text += c;
      this.pos++;
    }
    if (text) parts.push(text);
    return parts;
  }
  quotedPattern(): PatternPart[] {
    this.expect('{{');
    const parts = this.pattern(true);
    this.expect('}}');
    return parts;
  }

  message(): Mf2Message {
    const start = this.pos;
    this.ws();
    const c = this.peek();
    if (c !== '.' && !this.src.startsWith('{{', this.pos)) {
      this.pos = start; // simple message: leading whitespace is part of the pattern
      return { kind: 'pattern', declarations: [], pattern: this.pattern(false) };
    }
    const declarations: Declaration[] = [];
    for (;;) {
      if (this.src.startsWith('.input', this.pos)) {
        this.pos += 6;
        this.ws();
        const value = this.placeholder();
        if (value.kind !== 'expression' || value.operand?.kind !== 'variable') this.fail('parse-error', '.input needs a variable expression');
        declarations.push({ kind: 'input', name: value.operand.name, value });
      } else if (this.src.startsWith('.local', this.pos)) {
        this.pos += 6;
        this.ws(true);
        const name = this.variable().name;
        this.ws();
        this.expect('=');
        this.ws();
        const value = this.placeholder();
        if (value.kind !== 'expression') this.fail('parse-error', '.local needs an expression');
        declarations.push({ kind: 'local', name, value });
      } else break;
      this.ws();
    }
    let result: Mf2Message;
    if (this.src.startsWith('.match', this.pos)) {
      this.pos += 6;
      const selectors: string[] = [];
      while (this.ws() && this.peek() === '$') selectors.push(this.variable().name);
      if (!selectors.length) this.fail('parse-error', '.match needs a selector');
      const variants: Variant[] = [];
      for (;;) {
        this.ws();
        if (this.eof()) break;
        const keys: (string | null)[] = [];
        for (;;) {
          if (this.peek() === '*') { this.pos++; keys.push(null); } else keys.push(this.literal().value);
          const save = this.pos;
          this.ws();
          if (this.src.startsWith('{{', this.pos)) break;
          if (this.pos === save) this.fail('parse-error', 'expected whitespace between keys');
        }
        variants.push({ keys, pattern: this.quotedPattern() });
      }
      if (!variants.length) this.fail('parse-error', '.match needs a variant');
      result = { kind: 'select', declarations, selectors, variants };
    } else if (this.peek() === '.') {
      this.fail('parse-error', 'unknown keyword');
    } else {
      result = { kind: 'pattern', declarations, pattern: this.quotedPattern() };
    }
    this.ws();
    if (!this.eof()) this.fail('parse-error', 'trailing content after the message body');
    return result;
  }
}

function variablesOf(expr: Expression): string[] {
  const out: string[] = [];
  if (expr.operand?.kind === 'variable') out.push(expr.operand.name);
  for (const opt of expr.fn?.options.values() ?? []) if (opt.kind === 'variable') out.push(opt.name);
  return out;
}

function checkDataModel(msg: Mf2Message) {
  const declared = new Set<string>();
  const annotated = new Set<string>();
  for (const decl of msg.declarations) {
    // A declared name may not be declared again, nor used by an earlier declaration (LDML duplicate-declaration).
    if (declared.has(decl.name)) throw new Mf2PatternError('duplicate-declaration', `$${decl.name} is declared twice`);
    const refs = variablesOf(decl.value);
    if (decl.kind === 'local' && refs.includes(decl.name)) {
      throw new Mf2PatternError('duplicate-declaration', `.local $${decl.name} refers to itself`);
    }
    declared.add(decl.name);
    if (decl.value.fn || (decl.value.operand?.kind === 'variable' && annotated.has(decl.value.operand.name))) annotated.add(decl.name);
  }
  if (msg.kind !== 'select') return;
  for (const sel of msg.selectors) {
    if (!annotated.has(sel)) throw new Mf2PatternError('missing-selector-annotation', `$${sel} has no function annotation`);
  }
  const seen = new Set<string>();
  let fallback = false;
  for (const variant of msg.variants) {
    if (variant.keys.length !== msg.selectors.length) {
      throw new Mf2PatternError('variant-key-mismatch', 'variant key count differs from the selector count');
    }
    const id = JSON.stringify(variant.keys);
    if (seen.has(id)) throw new Mf2PatternError('duplicate-variant', `duplicate variant ${id}`);
    seen.add(id);
    if (variant.keys.every(k => k === null)) fallback = true;
  }
  if (!fallback) throw new Mf2PatternError('missing-fallback', 'no catch-all (*) variant');
}

const compiledCache = new Map<string, Mf2Message>();
const CACHE_LIMIT = 512;

/** Parses and validates an MF2 pattern. Throws Mf2PatternError on syntax and data-model errors. */
export function parseMf2(source: string): Mf2Message {
  const cached = compiledCache.get(source);
  if (cached) return cached;
  if (source.length > MF2_MAX_PATTERN_LENGTH) {
    throw new Mf2PatternError('pattern-too-large', `pattern exceeds ${MF2_MAX_PATTERN_LENGTH} characters`);
  }
  const msg = new Parser(source).message();
  checkDataModel(msg);
  if (compiledCache.size >= CACHE_LIMIT) compiledCache.delete(compiledCache.keys().next().value!);
  compiledCache.set(source, msg);
  return msg;
}

// --- Formatter ----------------------------------------------------------------------------------------

class ResolutionError extends Error {
  readonly type: string;
  constructor(type: string, message: string) { super(message); this.type = type; }
}

type Resolved = {
  // A function-resolved value keeps its function so a later reference or `.match` reuses it.
  value: unknown;
  fn: string | null;
  options: Record<string, unknown>;
};

const NUMBER_OPTIONS = ['minimumIntegerDigits', 'minimumFractionDigits', 'maximumFractionDigits',
  'minimumSignificantDigits', 'maximumSignificantDigits', 'useGrouping', 'signDisplay'] as const;
const DATE_LENGTHS = new Set(['full', 'long', 'medium', 'short']);

function toNumber(value: unknown, integer: boolean): number | bigint {
  let n: number | bigint;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'bigint') n = value;
  else if (typeof value === 'string' && /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?$/.test(value)) n = Number(value);
  else if (value !== null && typeof value === 'object' && /^-?\d+(?:\.\d+)?$/.test(String(value))) n = Number(String(value));
  else throw new ResolutionError('bad-operand', 'not a number');
  if (typeof n === 'number' && !Number.isFinite(n)) throw new ResolutionError('bad-operand', 'not a finite number');
  // :integer rounds half away from zero, matching Intl.NumberFormat maximumFractionDigits=0.
  if (integer && typeof n === 'number') n = Math.sign(n) * Math.round(Math.abs(n));
  return n;
}

function numberFormatOptions(options: Record<string, unknown>, integer: boolean): Intl.NumberFormatOptions {
  const out: Record<string, unknown> = {};
  for (const key of NUMBER_OPTIONS) {
    const raw = options[key];
    if (raw === undefined) continue;
    if (key === 'useGrouping') {
      out.useGrouping = raw === 'never' || raw === 'false' || raw === false ? false
        : raw === 'always' ? 'always' : raw === 'min2' ? 'min2' : 'auto';
    } else if (key === 'signDisplay') {
      if (['auto', 'always', 'exceptZero', 'negative', 'never'].includes(String(raw))) out.signDisplay = String(raw);
    } else {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > 100) throw new ResolutionError('bad-option', `${key} must be a digit count`);
      out[key] = n;
    }
  }
  if (integer) { out.maximumFractionDigits = 0; delete out.minimumFractionDigits; delete out.minimumSignificantDigits; delete out.maximumSignificantDigits; }
  return out as Intl.NumberFormatOptions;
}

function toDate(value: unknown): Date {
  let d: Date | undefined;
  if (value instanceof Date) d = value;
  else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(value)) {
    const iso = value.length === 10 ? value + 'T00:00:00Z' : /(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : value + 'Z';
    d = new Date(iso.replace(' ', 'T'));
  } else if (value !== null && typeof value === 'object' && typeof (value as { toString(): string }).toString === 'function') {
    // SqlTimestamp exposes its ISO 8601 text through toString().
    const text = String(value);
    if (/^\d{4}-\d{2}-\d{2}T/.test(text)) d = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(text) ? text : text + 'Z');
  }
  if (!d || Number.isNaN(d.getTime())) throw new ResolutionError('bad-operand', 'not a date');
  return d;
}

function dateFormatOptions(fn: string, options: Record<string, unknown>): Intl.DateTimeFormatOptions {
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const v = options[key];
      if (v !== undefined) {
        if (!DATE_LENGTHS.has(String(v))) throw new ResolutionError('bad-option', `${key} must be full, long, medium or short`);
        return String(v) as 'full' | 'long' | 'medium' | 'short';
      }
    }
    return undefined;
  };
  const base: Intl.DateTimeFormatOptions = { timeZone: 'UTC' };
  if (fn === 'date') return { ...base, dateStyle: pick('length', 'style') ?? 'medium' };
  if (fn === 'time') return { ...base, timeStyle: pick('length', 'style') ?? 'short' };
  return { ...base, dateStyle: pick('dateLength', 'dateStyle') ?? 'medium', timeStyle: pick('timeLength', 'timeStyle') ?? 'short' };
}

function isRtl(locale: string): boolean {
  try {
    const loc = new Intl.Locale(locale) as Intl.Locale & { getTextInfo?: () => { direction: string }; textInfo?: { direction: string } };
    const info = loc.getTextInfo?.() ?? loc.textInfo;
    if (info) return info.direction === 'rtl';
  } catch { /* fall through */ }
  return /^(?:ar|he|fa|ur|ps|sd|ug|yi|dv|ckb)(?:-|$)/i.test(locale);
}

class Formatter {
  readonly locale: string;
  readonly args: Map<string, unknown>;
  readonly locals = new Map<string, Resolved>();
  readonly rtl: boolean;
  constructor(locale: string, args: Map<string, unknown>) {
    this.locale = locale;
    this.args = args;
    this.rtl = isRtl(locale);
  }

  operandValue(op: Operand): Resolved {
    if (op.kind === 'literal') return { value: op.value, fn: null, options: {} };
    const local = this.locals.get(op.name);
    if (local) return local;
    if (!this.args.has(op.name)) throw new ResolutionError('unresolved-variable', `missing $${op.name}`);
    const value = this.args.get(op.name);
    if (value === null || value === undefined) throw new ResolutionError('unresolved-variable', `$${op.name} is NULL`);
    return { value, fn: null, options: {} };
  }

  resolve(expr: Expression): Resolved {
    const base = expr.operand ? this.operandValue(expr.operand) : { value: undefined, fn: null, options: {} };
    if (!expr.fn) return base;
    const name = expr.fn.name;
    if (!SUPPORTED_FUNCTIONS.has(name)) throw new ResolutionError('unknown-function', `unknown function :${name}`);
    // Options of a function applied to an already-annotated value of the same function compose (LDML 48).
    const options: Record<string, unknown> = base.fn === name ? { ...base.options } : {};
    for (const [key, opt] of expr.fn.options) options[key] = this.operandValue(opt).value;
    if (expr.operand === null && name !== 'string') throw new ResolutionError('bad-operand', `:${name} needs an operand`);
    let value = base.value;
    if (name === 'number' || name === 'integer') value = toNumber(value, name === 'integer');
    else if (name === 'date' || name === 'time' || name === 'datetime') value = toDate(value);
    else value = value === undefined ? '' : value;
    return { value, fn: name, options };
  }

  format(r: Resolved): string {
    const { value, fn, options } = r;
    if (fn === 'number' || fn === 'integer' || (fn === null && (typeof value === 'number' || typeof value === 'bigint'))) {
      const n = fn ? value as number | bigint : toNumber(value, false);
      return new Intl.NumberFormat(this.locale, numberFormatOptions(options, fn === 'integer')).format(n);
    }
    if (fn === 'date' || fn === 'time' || fn === 'datetime') {
      return new Intl.DateTimeFormat(this.locale, dateFormatOptions(fn, options)).format(value as Date);
    }
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Uint8Array) throw new ResolutionError('bad-operand', 'binary values cannot be formatted');
    if (Array.isArray(value) || value instanceof Map
        || (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)) {
      throw new ResolutionError('bad-operand', 'array, map and struct values cannot be formatted');
    }
    return String(value).normalize('NFC');
  }

  // Returns the keys that match, most preferred first (LDML "Resolve Preferences").
  matchKeys(r: Resolved, keys: string[]): string[] {
    if (r.fn === 'string') {
      const s = String(r.value).normalize('NFC');
      return keys.filter(k => k === s);
    }
    if (r.fn === 'number' || r.fn === 'integer') {
      const n = r.value as number | bigint;
      const exactText = typeof n === 'bigint' ? n.toString() : JSON.stringify(n);
      const exact = keys.filter(k => k === exactText);
      const select = String(r.options.select ?? 'plural');
      if (select === 'exact') return exact;
      if (select !== 'plural' && select !== 'ordinal') throw new ResolutionError('bad-option', 'select must be plural, ordinal or exact');
      const opts: Intl.PluralRulesOptions = { type: select === 'ordinal' ? 'ordinal' : 'cardinal' };
      const fmt = numberFormatOptions(r.options, r.fn === 'integer');
      for (const key of ['minimumFractionDigits', 'maximumFractionDigits', 'minimumIntegerDigits'] as const) {
        if (fmt[key] !== undefined) (opts as Record<string, unknown>)[key] = fmt[key];
      }
      const category = new Intl.PluralRules(this.locale, opts).select(typeof n === 'bigint' ? Number(n) : n);
      return [...exact, ...keys.filter(k => k === category)];
    }
    throw new ResolutionError('bad-selector', r.fn ? `:${r.fn} does not support selection` : 'selector has no function');
  }

  pattern(parts: PatternPart[], outputLimit: number): string {
    let out = '';
    for (const part of parts) {
      if (typeof part === 'string') out += part;
      else if (part.kind === 'expression') {
        const text = this.format(this.resolve(part));
        out += this.rtl ? '\u2068' + text + '\u2069' : text;
      }
      if (out.length > outputLimit) throw new Mf2OutputLimitError();
    }
    return out;
  }

  run(msg: Mf2Message, outputLimit: number): string {
    // An .input reads its variable from the arguments (it is not yet a local); a .local evaluates its expression.
    for (const decl of msg.declarations) this.locals.set(decl.name, this.resolve(decl.value));
    if (msg.kind === 'pattern') return this.pattern(msg.pattern, outputLimit);
    let candidates = msg.variants.map((variant, index) => ({ variant, index, ranks: [] as number[] }));
    msg.selectors.forEach((sel, i) => {
      const resolved = this.locals.get(sel)!;
      const keys = [...new Set(msg.variants.map(v => v.keys[i]).filter((k): k is string => k !== null))];
      const matched = this.matchKeys(resolved, keys);
      candidates = candidates.filter(c => c.variant.keys[i] === null || matched.includes(c.variant.keys[i]!));
      for (const c of candidates) {
        const key = c.variant.keys[i];
        c.ranks[i] = key === null ? matched.length : matched.indexOf(key);
      }
    });
    candidates.sort((a, b) => {
      for (let i = 0; i < msg.selectors.length; i++) if (a.ranks[i] !== b.ranks[i]) return a.ranks[i] - b.ranks[i];
      return a.index - b.index;
    });
    return this.pattern(candidates[0].variant.pattern, outputLimit);
  }
}

export class Mf2OutputLimitError extends Error {
  constructor() { super('formatted message exceeds the output limit'); this.name = 'Mf2OutputLimitError'; }
}

/**
 * Formats an MF2 pattern for `locale` with named arguments.
 * Returns the text, or null when a resolution or formatting error occurs (see the header).
 * Throws Mf2PatternError for syntax or data-model errors and Mf2OutputLimitError past `outputLimit` chars.
 */
export function formatMf2(source: string, locale: string, args: Map<string, unknown>, outputLimit = Infinity): string | null {
  const msg = parseMf2(source);
  try {
    return new Formatter(locale, args).run(msg, outputLimit);
  } catch (err) {
    if (err instanceof ResolutionError) return null;
    throw err;
  }
}

// --- BCP 47 language tags -----------------------------------------------------------------------------

export const SQL_I18N_DEFAULT_LANGUAGE_TAG = 'ja-JP';
export const SQL_I18N_ENGLISH_FALLBACK = 'en';

/** Canonical BCP 47 form (Intl.getCanonicalLocales), or null when malformed. Same rule as tagengo.ts. */
export function canonicalLanguageTag(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim() === '' || raw.length > 64) return null;
  try {
    return Intl.getCanonicalLocales(raw.trim())[0] ?? null;
  } catch {
    return null;
  }
}

const primaryLanguage = (tag: string) => tag.split('-')[0].toLowerCase();

/**
 * Rank of `candidate` in the tagengo.ts negotiation chain for one `requested` tag:
 * 0 exact, 1 bare same language, 2 same language other region, 3 `en`, 4 other English,
 * 5 the default tag (ja-JP), 6 the default's language. NULL when the candidate is not in the chain
 * or either tag is malformed. Lower is preferred; ties keep the caller's secondary ORDER BY.
 */
export function localeFallbackRank(candidateRaw: unknown, requestedRaw: unknown,
  defaultRaw: unknown = SQL_I18N_DEFAULT_LANGUAGE_TAG): number | null {
  const candidate = canonicalLanguageTag(candidateRaw);
  const requested = canonicalLanguageTag(requestedRaw);
  const def = canonicalLanguageTag(defaultRaw);
  if (!candidate || !requested || !def) return null;
  const lang = primaryLanguage(candidate);
  if (candidate === requested) return 0;
  if (lang === primaryLanguage(requested)) return candidate.toLowerCase() === lang ? 1 : 2;
  if (lang === SQL_I18N_ENGLISH_FALLBACK) return candidate.toLowerCase() === lang ? 3 : 4;
  if (candidate === def) return 5;
  if (lang === primaryLanguage(def)) return 6;
  return null;
}
