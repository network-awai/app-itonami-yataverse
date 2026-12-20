// Pure Kotoba S-form (`kotoba/oac/v1`) parser, L0/L1 validator, canonical IPLD
// Form DAG-CBOR encoder, and deterministic projection helper into:
//   1. Yataverse OSDK `OntologyModel` (compatible with `src/osdk/model.mts` & `src/osdk/store.mts`)
//   2. Kotobase selective Datom index policy (`EAVT` + declared `AVET` + ref `VAET`)
//   3. Arrow/Parquet-aligned Column DAG schema (`int64`, `float64`, `utf8`, `bool`, `cid36`, `decimal128`, `vector`)
//   4. Explicit `LossDeclaration[]` manifest for every distinction collapsed by projection.
//
// Zero Node-only imports; strictly runtime-neutral.

import type {
  ActionParameterModel,
  ActionTypeModel,
  LinkModel,
  ObjectTypeModel,
  OntologyModel,
  PropertyModel,
  WireDataType,
} from '../osdk/model.mts';
import {
  CidLink,
  ExactF64,
  SnapshotV2Error,
  compareBytes,
  encodeCanonicalDagCbor,
  encodeDagCborBlock,
  assertExactI64,
  KNOWN_CID_KINDS,
  type CidKind,
} from './codec.mts';

// ── Pure Kotoba S-Form AST (matching lang/pure-form.ipldsch) ─────────────────

export type PureFormNode =
  | boolean
  | bigint
  | string
  | Uint8Array
  | CidLink
  | ExactF64
  | { readonly tag: 'call'; readonly items: PureFormNode[] }
  | { readonly tag: 'sym'; readonly name: string }
  | { readonly tag: 'kw'; readonly name: string }
  | { readonly tag: 'vec'; readonly items: PureFormNode[] }
  | { readonly tag: 'set'; readonly items: PureFormNode[] }
  | { readonly tag: 'map'; readonly entries: Array<[PureFormNode, PureFormNode]> }
  | null;

const CLOSED_OAC_DECL_HEADS = new Set([
  'datatype',
  'interface',
  'class',
  'property',
  'relation',
  'qualification-state',
  'forbidden-claim',
  'claim',
  'evidence-locator',
  'instance',
  'invariant',
  'action',
  'ruleset',
  'projection',
]);

const FORBIDDEN_AUTHORITY_SOURCES = new Set([
  ':cid-possession',
  ':ontology-membership',
  ':iri-naming',
  ':ambient',
]);

// ── L0 Pure S-Form Lexer & Parser (fail-closed :oac/non-pure-form-syntax) ───

interface Token {
  kind: 'lparen' | 'rparen' | 'lbrack' | 'rbrack' | 'lbrace' | 'rbrace' | 'hash_lbrace' | 'string' | 'atom';
  value: string;
  pos: number;
}

function tokenizePureSForm(source: string): Token[] {
  const tokens: Token[] = [];
  const n = source.length;
  let i = 0;

  while (i < n) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === ',') {
      i++;
      continue;
    }
    if (ch === ';') {
      while (i < n && source[i] !== '\n') i++;
      continue;
    }
    // Fail-closed L0 forbidden syntax per docs/lang/ontology-as-code.md §2.1
    if (ch === '\'' || ch === '`' || ch === '~' || ch === '@' || ch === '^' || ch === '\\') {
      throw new SnapshotV2Error(':oac/non-pure-form-syntax', `forbidden reader macro "${ch}" at offset ${i}`);
    }
    if (ch === '#') {
      if (i + 1 < n && source[i + 1] === '{') {
        tokens.push({ kind: 'hash_lbrace', value: '#{', pos: i });
        i += 2;
        continue;
      }
      const next = i + 1 < n ? source[i + 1] : '';
      throw new SnapshotV2Error(
        ':oac/non-pure-form-syntax',
        `forbidden dispatch/tag syntax "#${next}" at offset ${i} (only #{...} set literal allowed)`,
      );
    }
    if (ch === '(') { tokens.push({ kind: 'lparen', value: '(', pos: i++ }); continue; }
    if (ch === ')') { tokens.push({ kind: 'rparen', value: ')', pos: i++ }); continue; }
    if (ch === '[') { tokens.push({ kind: 'lbrack', value: '[', pos: i++ }); continue; }
    if (ch === ']') { tokens.push({ kind: 'rbrack', value: ']', pos: i++ }); continue; }
    if (ch === '{') { tokens.push({ kind: 'lbrace', value: '{', pos: i++ }); continue; }
    if (ch === '}') { tokens.push({ kind: 'rbrace', value: '}', pos: i++ }); continue; }
    if (ch === '"') {
      const start = i++;
      let out = '';
      let closed = false;
      while (i < n) {
        const c = source[i++];
        if (c === '"') {
          closed = true;
          break;
        }
        if (c === '\\') {
          if (i >= n) throw new SnapshotV2Error(':oac/non-pure-form-syntax', `unterminated escape at ${start}`);
          const esc = source[i++];
          if (esc === '"') out += '"';
          else if (esc === '\\') out += '\\';
          else if (esc === 'n') out += '\n';
          else if (esc === 'r') out += '\r';
          else if (esc === 't') out += '\t';
          else throw new SnapshotV2Error(':oac/non-pure-form-syntax', `unsupported string escape \\${esc}`);
        } else {
          out += c;
        }
      }
      if (!closed) {
        throw new SnapshotV2Error(':oac/non-pure-form-syntax', `unterminated string at offset ${start}`);
      }
      tokens.push({ kind: 'string', value: out, pos: start });
      continue;
    }

    const start = i;
    while (
      i < n &&
      !/[\s,()[\]{}";'`~@^\\#]/.test(source[i])
    ) {
      i++;
    }
    const atom = source.slice(start, i);
    if (!atom) {
      throw new SnapshotV2Error(':oac/non-pure-form-syntax', `unexpected character "${ch}" at offset ${i}`);
    }
    // Reject host interop tokens (.method, Class., ..)
    if (atom === '..' || (atom.startsWith('.') && !/^\.\d/.test(atom)) || (atom.endsWith('.') && atom.length > 1 && !/^\d+\.$/.test(atom))) {
      throw new SnapshotV2Error(':oac/non-pure-form-syntax', `forbidden host interop token "${atom}" at offset ${start}`);
    }
    tokens.push({ kind: 'atom', value: atom, pos: start });
  }
  return tokens;
}

export function parsePureSForm(source: string): PureFormNode[] {
  const tokens = tokenizePureSForm(source);
  let pos = 0;

  function parseAtom(tok: Token): PureFormNode {
    const v = tok.value;
    if (v === 'true') return true;
    if (v === 'false') return false;
    if (v === 'nil') return null;
    if (v.startsWith(':')) {
      if (v.length < 2) {
        throw new SnapshotV2Error(':oac/non-pure-form-syntax', `empty keyword at offset ${tok.pos}`);
      }
      return { tag: 'kw', name: v.slice(1) };
    }
    if (/^[+-]?\d+$/.test(v)) {
      return assertExactI64(BigInt(v), `s-form integer ${v}`);
    }
    if (/^[+-]?\d+\.\d+(?:[eE][+-]?\d+)?$/.test(v) || /^[+-]?\d+[eE][+-]?\d+$/.test(v)) {
      return ExactF64.fromNumber(Number(v));
    }
    return { tag: 'sym', name: v };
  }

  function parseOne(topLevel: boolean): PureFormNode {
    if (pos >= tokens.length) {
      throw new SnapshotV2Error(':oac/non-pure-form-syntax', 'unexpected EOF in S-form');
    }
    const tok = tokens[pos++];
    if (tok.kind === 'string') return tok.value;
    if (tok.kind === 'atom') {
      const node = parseAtom(tok);
      if (topLevel && node === null) {
        throw new SnapshotV2Error(':oac/non-pure-form-syntax', 'bare nil is forbidden at top level');
      }
      return node;
    }
    if (tok.kind === 'lparen') {
      const items: PureFormNode[] = [];
      while (pos < tokens.length && tokens[pos].kind !== 'rparen') {
        items.push(parseOne(false));
      }
      if (pos >= tokens.length) {
        throw new SnapshotV2Error(':oac/non-pure-form-syntax', `unclosed "(" from offset ${tok.pos}`);
      }
      pos++;
      // Recognize (ref "<cidv1>") -> CidLink
      if (
        items.length === 2 &&
        isSym(items[0], 'ref') &&
        typeof items[1] === 'string'
      ) {
        return new CidLink(items[1], ':cid/value');
      }
      return { tag: 'call', items };
    }
    if (tok.kind === 'lbrack') {
      const items: PureFormNode[] = [];
      while (pos < tokens.length && tokens[pos].kind !== 'rbrack') {
        items.push(parseOne(false));
      }
      if (pos >= tokens.length) {
        throw new SnapshotV2Error(':oac/non-pure-form-syntax', `unclosed "[" from offset ${tok.pos}`);
      }
      pos++;
      return { tag: 'vec', items };
    }
    if (tok.kind === 'hash_lbrace') {
      const items: PureFormNode[] = [];
      while (pos < tokens.length && tokens[pos].kind !== 'rbrace') {
        items.push(parseOne(false));
      }
      if (pos >= tokens.length) {
        throw new SnapshotV2Error(':oac/non-pure-form-syntax', `unclosed "#{" from offset ${tok.pos}`);
      }
      pos++;
      return { tag: 'set', items };
    }
    if (tok.kind === 'lbrace') {
      const entries: Array<[PureFormNode, PureFormNode]> = [];
      while (pos < tokens.length && tokens[pos].kind !== 'rbrace') {
        const k = parseOne(false);
        if (pos >= tokens.length || tokens[pos].kind === 'rbrace') {
          throw new SnapshotV2Error(':oac/non-pure-form-syntax', `odd number of elements in map at offset ${tok.pos}`);
        }
        const v = parseOne(false);
        entries.push([k, v]);
      }
      if (pos >= tokens.length) {
        throw new SnapshotV2Error(':oac/non-pure-form-syntax', `unclosed "{" from offset ${tok.pos}`);
      }
      pos++;
      return { tag: 'map', entries };
    }
    throw new SnapshotV2Error(':oac/non-pure-form-syntax', `unexpected token "${tok.value}" at offset ${tok.pos}`);
  }

  const forms: PureFormNode[] = [];
  while (pos < tokens.length) {
    forms.push(parseOne(true));
  }
  return forms;
}

/** Convert PureFormNode to canonical `lang/pure-form.ipldsch` DAG-CBOR value. */
export function pureFormToIpldValue(node: PureFormNode): unknown {
  if (
    node === null ||
    typeof node === 'boolean' ||
    typeof node === 'bigint' ||
    typeof node === 'string' ||
    node instanceof Uint8Array ||
    node instanceof CidLink ||
    node instanceof ExactF64
  ) {
    return node;
  }
  switch (node.tag) {
    case 'call':
      return node.items.map(pureFormToIpldValue);
    case 'sym':
      return { sym: node.name };
    case 'kw':
      return { kw: node.name };
    case 'vec':
      return { vec: node.items.map(pureFormToIpldValue) };
    case 'set': {
      const encoded = node.items.map((item) => {
        const val = pureFormToIpldValue(item);
        return { bytes: encodeCanonicalDagCbor(val), val };
      });
      encoded.sort((a, b) => compareBytes(a.bytes, b.bytes));
      return { set: encoded.map((e) => e.val) };
    }
    case 'map': {
      const encoded = node.entries.map(([k, v]) => {
        const kv = pureFormToIpldValue(k);
        const vv = pureFormToIpldValue(v);
        return { keyBytes: encodeCanonicalDagCbor(kv), pair: [kv, vv] };
      });
      encoded.sort((a, b) => compareBytes(a.keyBytes, b.keyBytes));
      return { map: encoded.map((e) => e.pair) };
    }
  }
}

/** Encode a `kotoba/oac/v1` S-form source module to its canonical `:cid/ontology` DAG-CBOR block. */
export function encodeOacModuleBlock(source: string): { cid: string; link: CidLink; raw: Uint8Array; forms: PureFormNode[] } {
  const forms = parsePureSForm(source);
  if (forms.length !== 1) {
    throw new SnapshotV2Error(':oac/invalid-module-header', `expected 1 top-level (ontology ...) form, got ${forms.length}`);
  }
  const { cid, raw } = encodeDagCborBlock(pureFormToIpldValue(forms[0]));
  return { cid, link: new CidLink(cid, ':cid/ontology'), raw, forms };
}

// ── AST Extraction Helpers ───────────────────────────────────────────────────

function isCall(node: PureFormNode): node is { readonly tag: 'call'; readonly items: PureFormNode[] } {
  return typeof node === 'object' && node !== null && 'tag' in node && node.tag === 'call';
}

function isSym(node: PureFormNode, expected?: string): node is { readonly tag: 'sym'; readonly name: string } {
  return (
    typeof node === 'object' &&
    node !== null &&
    'tag' in node &&
    node.tag === 'sym' &&
    (expected === undefined || node.name === expected)
  );
}

function isKw(node: PureFormNode): node is { readonly tag: 'kw'; readonly name: string } {
  return typeof node === 'object' && node !== null && 'tag' in node && node.tag === 'kw';
}

function kwText(node: PureFormNode): string | null {
  return isKw(node) ? `:${node.name}` : null;
}

function asVecOrSet(node: PureFormNode | undefined): PureFormNode[] {
  if (!node || typeof node !== 'object' || !('tag' in node)) return [];
  if (node.tag === 'vec' || node.tag === 'set') return node.items;
  return [];
}

function extractClauses(items: PureFormNode[], startIndex: number): Map<string, PureFormNode[]> {
  const map = new Map<string, PureFormNode[]>();
  for (let i = startIndex; i < items.length; i++) {
    const clause = items[i];
    if (!isCall(clause) || clause.items.length === 0 || !isKw(clause.items[0])) {
      continue;
    }
    map.set(`:${clause.items[0].name}`, clause.items.slice(1));
  }
  return map;
}

function toCamelApiName(kw: string): string {
  const raw = kw.startsWith(':') ? kw.slice(1) : kw;
  const local = raw.includes('/') ? raw.slice(raw.indexOf('/') + 1) : raw;
  return local.replace(/-([a-zA-Z0-9])/g, (_m, c: string) => c.toUpperCase());
}

function toPascalApiName(kw: string): string {
  const camel = toCamelApiName(kw);
  return camel.length ? camel[0].toUpperCase() + camel.slice(1) : camel;
}

// ── Parsed OaC Schema Types ──────────────────────────────────────────────────

export type OacIndexRole = ':eavt' | ':avet' | ':vaet' | ':column' | ':csr';
export type OacKeyVisibility = ':plaintext-ordered' | ':opaque-unordered' | ':blinded';
export type OacStorageTier = ':hot-ssd' | ':warm-carv2' | ':cold-r2' | ':memory';
export type OacTemporalMode = ':snapshot-only' | ':bitemporal' | ':tx-log' | ':current';

export interface OacOptimizationMetadata {
  readonly indexRoles?: readonly string[];
  readonly keyVisibility?: string;
  readonly storageTier?: string;
  readonly temporalMode?: string;
}

export interface OacPropertyDecl extends OacOptimizationMetadata {
  keyword: string;
  apiName?: string;
  domain: string;
  domains?: string[];
  range: string;
  cardinality: string;
  identityRole: string;
  indexed: boolean;
  unique: boolean;
  decimalPrecision?: number;
  decimalScale?: number;
  vectorDimension?: number;
  vectorMetric?: string;
  meaning: string;
}

export interface OacClassDecl extends OacOptimizationMetadata {
  keyword: string;
  apiName?: string;
  displayName?: string;
  pluralDisplayName?: string;
  primaryKey?: string;
  titleProperty?: string;
  extends: string[];
  implements: string[];
  identityKind: string;
  required: string[];
  optional: string[];
  meaning: string;
}

export interface OacRelationDecl extends OacOptimizationMetadata {
  keyword: string;
  apiName?: string;
  linkTypeId?: string;
  domain: string;
  range: string;
  cardinality: string;
  direction: string;
  foreignKey?: string;
  sourceKey?: string;
  targetKey?: string;
  inverse?: string;
  inverseApiName?: string;
  inverseCardinality?: string;
  roles: Record<string, string>;
  meaning: string;
}

export interface OacActionDecl {
  keyword: string;
  apiName?: string;
  displayName?: string;
  params: Array<{ name: string; type: string }>;
  effectRow: string[];
  capabilities: string[];
  modes: string[];
  receiptRequired: boolean;
  authoritySource: string;
  meaning: string;
}

export interface ParsedOacModule extends OacOptimizationMetadata {
  moduleName: string;
  version: bigint;
  schemaVersion: string;
  iriBase: string;
  ontologyCid: string;
  classes: OacClassDecl[];
  properties: OacPropertyDecl[];
  relations: OacRelationDecl[];
  actions: OacActionDecl[];
}

export interface LossDeclaration {
  code: string;
  sourceConstruct: string;
  targetSurface: string;
  description: string;
}

export interface SelectiveIndexPolicy {
  eavt: true;
  aevt: false;
  avetAttrs: string[];
  vaetAttrs: string[];
}

export type ArrowLogicalType =
  | { kind: 'int32' }
  | { kind: 'int64' }
  | { kind: 'float64'; byteOrder: 'be8' }
  | { kind: 'utf8' }
  | { kind: 'timestamp' }
  | { kind: 'bool' }
  | { kind: 'cid36'; cidKind: CidKind }
  | { kind: 'decimal128'; precision: number; scale: number }
  | { kind: 'fixed_size_list_float32'; dimension: number }
  | { kind: 'ref_i64' };

export interface ColumnSchemaField {
  columnName: string;
  oacAttribute: string;
  arrowType: ArrowLogicalType;
  nullable: boolean;
  zoneMapEnabled: boolean;
  indexRoles?: readonly string[];
  keyVisibility?: string;
  storageTier?: string;
  temporalMode?: string;
}

export interface ProjectedOptimizationPlan {
  readonly defaultStorageTier: string;
  readonly defaultTemporalMode: string;
  readonly recommendedComparator: ':lexicographic-utf8' | ':opaque-unordered';
  readonly columnDagAttrs: readonly string[];
  readonly csrRelationAttrs: readonly string[];
  readonly opaqueKeyAttrs: readonly string[];
  readonly storageTierByConstruct: Readonly<Record<string, string>>;
  readonly temporalModeByConstruct: Readonly<Record<string, string>>;
}

export interface OacProjectionResult {
  module: ParsedOacModule;
  ontologyModel: OntologyModel;
  indexPolicy: SelectiveIndexPolicy;
  columnSchema: ColumnSchemaField[];
  lossDeclarations: LossDeclaration[];
  optimizationPlan: ProjectedOptimizationPlan;
}

// ── OaC Module Parser & L1 Validator ─────────────────────────────────────────

export function parseOacModule(source: string): ParsedOacModule {
  const { cid, forms } = encodeOacModuleBlock(source);
  const root = forms[0];
  if (!isCall(root) || root.items.length < 3 || !isSym(root.items[0], 'ontology') || !isSym(root.items[1])) {
    throw new SnapshotV2Error(':oac/invalid-module-header', 'top-level form must be (ontology <module-symbol> ...)');
  }
  const moduleName = root.items[1].name;
  const headerClauses = new Map<string, PureFormNode[]>();
  const decls: Array<{ head: string; items: PureFormNode[] }> = [];

  for (let i = 2; i < root.items.length; i++) {
    const form = root.items[i];
    if (!isCall(form) || form.items.length === 0) {
      throw new SnapshotV2Error(':oac/invalid-module-header', `unexpected top-level element at index ${i}`);
    }
    const head = form.items[0];
    if (isKw(head)) {
      headerClauses.set(`:${head.name}`, form.items.slice(1));
      continue;
    }
    if (!isSym(head)) {
      throw new SnapshotV2Error(':oac/unknown-declaration-head', `declaration head must be symbol at index ${i}`);
    }
    if (!CLOSED_OAC_DECL_HEADS.has(head.name)) {
      throw new SnapshotV2Error(':oac/unknown-declaration-head', `unknown OaC declaration head "${head.name}"`);
    }
    decls.push({ head: head.name, items: form.items });
  }

  const versionNode = headerClauses.get(':version')?.[0];
  const schemaVersionNode = headerClauses.get(':schema-version')?.[0];
  const iriBaseNode = headerClauses.get(':iri-base')?.[0];
  if (typeof versionNode !== 'bigint' || schemaVersionNode !== 'kotoba/oac/v1' || typeof iriBaseNode !== 'string') {
    throw new SnapshotV2Error(
      ':oac/invalid-module-header',
      'ontology header requires (:version <int>), (:schema-version "kotoba/oac/v1"), and (:iri-base <string>)',
    );
  }

  const classes: OacClassDecl[] = [];
  const properties: OacPropertyDecl[] = [];
  const relations: OacRelationDecl[] = [];
  const actions: OacActionDecl[] = [];

  const extractOptMeta = (clauses: Map<string, PureFormNode[]>): OacOptimizationMetadata => {
    const rawIndexRoles = asVecOrSet(clauses.get(':index-roles')?.[0]).map(kwText).filter((x): x is string => x !== null);
    const keyVisibility = kwText(clauses.get(':key-visibility')?.[0] ?? null) ?? undefined;
    const storageTier = kwText(clauses.get(':storage-tier')?.[0] ?? null) ?? undefined;
    const temporalMode = kwText(clauses.get(':temporal-mode')?.[0] ?? null) ?? undefined;
    return {
      ...(rawIndexRoles.length > 0 ? { indexRoles: rawIndexRoles } : {}),
      ...(keyVisibility ? { keyVisibility } : {}),
      ...(storageTier ? { storageTier } : {}),
      ...(temporalMode ? { temporalMode } : {}),
    };
  };

  const moduleOptMeta = extractOptMeta(headerClauses);

  for (const { head, items } of decls) {
    if (head === 'class') {
      const kw = items[1] ? kwText(items[1]) : null;
      if (!kw) throw new SnapshotV2Error(':oac/invalid-class', 'class requires keyword name');
      const clauses = extractClauses(items, 2);
      const apiNameNode = clauses.get(':api-name')?.[0];
      const displayNameNode = clauses.get(':display-name')?.[0];
      const pluralDisplayNameNode = clauses.get(':plural-display-name')?.[0];
      const pkKw = kwText(clauses.get(':primary-key')?.[0] ?? null);
      const titleKw = kwText(clauses.get(':title-property')?.[0] ?? null);
      classes.push({
        keyword: kw,
        ...(typeof apiNameNode === 'string' ? { apiName: apiNameNode } : {}),
        ...(typeof displayNameNode === 'string' ? { displayName: displayNameNode } : {}),
        ...(typeof pluralDisplayNameNode === 'string' ? { pluralDisplayName: pluralDisplayNameNode } : {}),
        ...(pkKw ? { primaryKey: pkKw } : {}),
        ...(titleKw ? { titleProperty: titleKw } : {}),
        extends: asVecOrSet(clauses.get(':extends')?.[0]).map(kwText).filter((x): x is string => x !== null),
        implements: asVecOrSet(clauses.get(':implements')?.[0]).map(kwText).filter((x): x is string => x !== null),
        identityKind: kwText(clauses.get(':identity-kind')?.[0] ?? null) ?? ':kotoba/I64',
        required: asVecOrSet(clauses.get(':required')?.[0]).map(kwText).filter((x): x is string => x !== null),
        optional: asVecOrSet(clauses.get(':optional')?.[0]).map(kwText).filter((x): x is string => x !== null),
        meaning: typeof clauses.get(':meaning')?.[0] === 'string' ? (clauses.get(':meaning')![0] as string) : kw,
        ...extractOptMeta(clauses),
      });
    } else if (head === 'property') {
      const kw = items[1] ? kwText(items[1]) : null;
      if (!kw) throw new SnapshotV2Error(':oac/invalid-property', 'property requires keyword name');
      const clauses = extractClauses(items, 2);
      const apiNameNode = clauses.get(':api-name')?.[0];
      const domains = asVecOrSet(clauses.get(':domains')?.[0]).map(kwText).filter((x): x is string => x !== null);
      const precNode = clauses.get(':precision')?.[0];
      const scaleNode = clauses.get(':scale')?.[0];
      const dimNode = clauses.get(':dimension')?.[0];
      const metricNode = clauses.get(':metric')?.[0];
      properties.push({
        keyword: kw,
        ...(typeof apiNameNode === 'string' ? { apiName: apiNameNode } : {}),
        domain: kwText(clauses.get(':domain')?.[0] ?? null) ?? domains[0] ?? ':kotoba/Resource',
        ...(domains.length > 0 ? { domains } : {}),
        range: kwText(clauses.get(':range')?.[0] ?? null) ?? ':kotoba/String',
        cardinality: kwText(clauses.get(':cardinality')?.[0] ?? null) ?? ':one',
        identityRole: kwText(clauses.get(':identity-role')?.[0] ?? null) ?? ':metadata',
        indexed: clauses.get(':index')?.[0] === true,
        unique: clauses.get(':unique')?.[0] === true,
        ...(typeof precNode === 'bigint' ? { decimalPrecision: Number(precNode) } : {}),
        ...(typeof scaleNode === 'bigint' ? { decimalScale: Number(scaleNode) } : {}),
        ...(typeof dimNode === 'bigint' ? { vectorDimension: Number(dimNode) } : {}),
        ...(typeof metricNode === 'string' ? { vectorMetric: metricNode } : {}),
        meaning: typeof clauses.get(':meaning')?.[0] === 'string' ? (clauses.get(':meaning')![0] as string) : kw,
        ...extractOptMeta(clauses),
      });
    } else if (head === 'relation') {
      const kw = items[1] ? kwText(items[1]) : null;
      if (!kw) throw new SnapshotV2Error(':oac/invalid-relation', 'relation requires keyword name');
      const clauses = extractClauses(items, 2);
      const rolesNode = clauses.get(':roles')?.[0];
      const roles: Record<string, string> = {};
      if (rolesNode && typeof rolesNode === 'object' && 'tag' in rolesNode && rolesNode.tag === 'map') {
        for (const [rk, rv] of rolesNode.entries) {
          const rks = kwText(rk);
          const rvs = kwText(rv);
          if (rks && rvs) roles[rks] = rvs;
        }
      }
      const apiNameNode = clauses.get(':api-name')?.[0];
      const linkTypeIdNode = clauses.get(':link-type-id')?.[0];
      const fkKw = kwText(clauses.get(':foreign-key')?.[0] ?? null);
      const srcKeyKw = kwText(clauses.get(':source-key')?.[0] ?? null);
      const dstKeyKw = kwText(clauses.get(':target-key')?.[0] ?? null);
      const invKw = kwText(clauses.get(':inverse')?.[0] ?? null);
      const invApiNode = clauses.get(':inverse-api-name')?.[0];
      const invCardKw = kwText(clauses.get(':inverse-cardinality')?.[0] ?? null);
      relations.push({
        keyword: kw,
        ...(typeof apiNameNode === 'string' ? { apiName: apiNameNode } : {}),
        ...(typeof linkTypeIdNode === 'string' ? { linkTypeId: linkTypeIdNode } : {}),
        domain: kwText(clauses.get(':domain')?.[0] ?? null) ?? ':kotoba/Resource',
        range: kwText(clauses.get(':range')?.[0] ?? null) ?? ':kotoba/Resource',
        cardinality: kwText(clauses.get(':cardinality')?.[0] ?? null) ?? ':many-to-many',
        direction: kwText(clauses.get(':direction')?.[0] ?? null) ?? ':directed',
        ...(fkKw ? { foreignKey: fkKw } : {}),
        ...(srcKeyKw ? { sourceKey: srcKeyKw } : {}),
        ...(dstKeyKw ? { targetKey: dstKeyKw } : {}),
        ...(invKw ? { inverse: invKw } : {}),
        ...(typeof invApiNode === 'string' ? { inverseApiName: invApiNode } : {}),
        ...(invCardKw ? { inverseCardinality: invCardKw } : {}),
        roles,
        meaning: typeof clauses.get(':meaning')?.[0] === 'string' ? (clauses.get(':meaning')![0] as string) : kw,
        ...extractOptMeta(clauses),
      });
    } else if (head === 'action') {
      const kw = items[1] ? kwText(items[1]) : null;
      if (!kw) throw new SnapshotV2Error(':oac/invalid-action', 'action requires keyword name');
      const clauses = extractClauses(items, 2);
      const apiNameNode = clauses.get(':api-name')?.[0];
      const displayNameNode = clauses.get(':display-name')?.[0];
      const effectRow = asVecOrSet(clauses.get(':effect-row')?.[0]).map(kwText).filter((x): x is string => x !== null);
      const capabilities = asVecOrSet(clauses.get(':capabilities')?.[0]).map(kwText).filter((x): x is string => x !== null);
      const modes = asVecOrSet(clauses.get(':modes')?.[0]).map(kwText).filter((x): x is string => x !== null);
      const authoritySource = kwText(clauses.get(':authority-source')?.[0] ?? null) ?? ':host-grant-intersection';
      const receiptRequired = clauses.get(':receipt-required')?.[0] === true;

      // Enforce Data != Authority L1 invariants per docs/lang/ontology-as-code.md §5
      if (FORBIDDEN_AUTHORITY_SOURCES.has(authoritySource)) {
        throw new SnapshotV2Error(
          ':oac/authority-mint-from-cid',
          `action ${kw} declares forbidden authority source ${authoritySource}`,
        );
      }
      if (effectRow.length > 0 && capabilities.length === 0) {
        throw new SnapshotV2Error(
          ':oac/action-missing-capability',
          `effectful action ${kw} must declare non-empty :capabilities`,
        );
      }
      if (modes.includes(':validate-and-execute') && !modes.includes(':validate-only')) {
        throw new SnapshotV2Error(
          ':oac/action-missing-validate-only',
          `action ${kw} declaring :validate-and-execute must also declare :validate-only`,
        );
      }

      const params: Array<{ name: string; type: string }> = [];
      for (const pNode of asVecOrSet(clauses.get(':params')?.[0])) {
        const pair = asVecOrSet(pNode);
        const pName = pair[0] ? kwText(pair[0]) : null;
        const pType = pair[1] ? kwText(pair[1]) : null;
        if (pName && pType) {
          params.push({ name: pName, type: pType });
        }
      }
      actions.push({
        keyword: kw,
        ...(typeof apiNameNode === 'string' ? { apiName: apiNameNode } : {}),
        ...(typeof displayNameNode === 'string' ? { displayName: displayNameNode } : {}),
        params,
        effectRow,
        capabilities,
        modes,
        receiptRequired,
        authoritySource,
        meaning: typeof clauses.get(':meaning')?.[0] === 'string' ? (clauses.get(':meaning')![0] as string) : kw,
      });
    }
  }

  return {
    moduleName,
    version: versionNode,
    schemaVersion: schemaVersionNode,
    iriBase: iriBaseNode,
    ontologyCid: cid,
    ...moduleOptMeta,
    classes,
    properties,
    relations,
    actions,
  };
}

// ── Deterministic Mapping to OSDK WireDataType & Arrow Logical Type ──────────

function mapOacRangeToWireDataType(prop: OacPropertyDecl): WireDataType {
  const isMany = prop.cardinality === ':many' || prop.cardinality === ':one-or-more';
  const base = mapOacScalarRangeToWireDataType(prop.range, prop);
  return isMany ? { type: 'array', subType: base } : base;
}

function mapOacScalarRangeToWireDataType(range: string, prop?: OacPropertyDecl): WireDataType {
  if (range === ':kotoba/I32') return { type: 'integer' };
  if (range === ':kotoba/I64') return { type: 'long' };
  if (range === ':kotoba/F64') return { type: 'double' };
  if (range === ':kotoba/F32') return { type: 'float' };
  if (range === ':kotoba/Bool') return { type: 'boolean' };
  if (range === ':kotoba/Iso8601Date') return { type: 'date' };
  if (range === ':kotoba/Iso8601Timestamp') return { type: 'timestamp' };
  if (range === ':kotoba/Decimal128') {
    return {
      type: 'decimal',
      precision: prop?.decimalPrecision ?? 18,
      scale: prop?.decimalScale ?? 4,
    };
  }
  if (range === ':kotoba/Vector') {
    return {
      type: 'vector',
      dimension: prop?.vectorDimension ?? 128,
      supportsSearchWith: [{ type: 'similarityMetric', value: prop?.vectorMetric ?? 'COSINE_SIMILARITY' }],
    };
  }
  // Strings, Keywords, Symbols, IRIs, and branded CIDs serialize as strings on OSDK JSON wire.
  return { type: 'string' };
}

function mapOacRangeToArrowType(prop: OacPropertyDecl): ArrowLogicalType {
  if (prop.range === ':kotoba/I32') return { kind: 'int32' };
  if (prop.range === ':kotoba/I64') return { kind: 'int64' };
  if (prop.range === ':kotoba/F64') return { kind: 'float64', byteOrder: 'be8' };
  if (prop.range === ':kotoba/Bool') return { kind: 'bool' };
  if (prop.range === ':kotoba/Iso8601Timestamp') return { kind: 'timestamp' };
  if (prop.range === ':kotoba/Decimal128') {
    return { kind: 'decimal128', precision: prop.decimalPrecision ?? 18, scale: prop.decimalScale ?? 4 };
  }
  if (prop.range === ':kotoba/Vector') {
    return { kind: 'fixed_size_list_float32', dimension: prop.vectorDimension ?? 128 };
  }
  if (KNOWN_CID_KINDS.has(prop.range as CidKind)) {
    return { kind: 'cid36', cidKind: prop.range as CidKind };
  }
  return { kind: 'utf8' };
}

function sortRecord<T>(rec: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(rec).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

// ── Deterministic Projection: kotoba/oac/v1 -> Yataverse OSDK + Snapshot v2 ──

export function projectOacToYataverse(
  input: string | ParsedOacModule,
  options: { id?: string; displayName?: string; description?: string } = {},
): OacProjectionResult {
  const mod = typeof input === 'string' ? parseOacModule(input) : input;
  const ontologyId = options.id ?? mod.moduleName.replace(/[^a-zA-Z0-9_-]+/g, '-');
  const lossDeclarations: LossDeclaration[] = [];

  const propByKw = new Map<string, OacPropertyDecl>();
  for (const p of mod.properties) propByKw.set(p.keyword, p);

  const classByKw = new Map<string, OacClassDecl>();
  for (const c of mod.classes) classByKw.set(c.keyword, c);

  const resolveClassApiName = (kw: string): string => classByKw.get(kw)?.apiName ?? toPascalApiName(kw);
  const resolvePropApiName = (kw: string): string => propByKw.get(kw)?.apiName ?? toCamelApiName(kw);

  // 1. Project Classes -> OSDK ObjectTypeModel (compatible with src/osdk/model.mts & store.mts)
  const objectTypes: Record<string, ObjectTypeModel> = {};
  for (const cls of [...mod.classes].sort((a, b) => (a.keyword < b.keyword ? -1 : 1))) {
    const apiName = resolveClassApiName(cls.keyword);
    if (cls.extends.length > 1) {
      lossDeclarations.push({
        code: ':multi-inheritance-flattened',
        sourceConstruct: cls.keyword,
        targetSurface: `osdk:ObjectType:${apiName}`,
        description: `Class ${cls.keyword} extends [${cls.extends.join(', ')}]; OSDK ObjectType flattens multi-inheritance to a single flat property map.`,
      });
    }

    const explicitPrimaryKey = cls.primaryKey ? resolvePropApiName(cls.primaryKey) : null;
    const properties: Record<string, PropertyModel> = explicitPrimaryKey
      ? {}
      : {
          eid: {
            dataType: { type: 'long' },
            displayName: 'Entity ID',
            description: 'Canonical logical entity ID separated from content CID.',
          },
        };
    const memberPropKws = new Set<string>([...cls.required, ...cls.optional]);
    if (cls.primaryKey) memberPropKws.add(cls.primaryKey);
    if (cls.titleProperty) memberPropKws.add(cls.titleProperty);
    for (const p of mod.properties) {
      if (p.domain === cls.keyword || p.domains?.includes(cls.keyword)) {
        memberPropKws.add(p.keyword);
      }
    }

    let titleProperty = cls.titleProperty
      ? resolvePropApiName(cls.titleProperty)
      : (explicitPrimaryKey ?? 'eid');
    for (const pkw of [...memberPropKws].sort()) {
      const p = propByKw.get(pkw);
      const pName = resolvePropApiName(pkw);
      if (!cls.titleProperty && (pName === 'name' || pName === 'displayName')) {
        titleProperty = pName;
      }
      if (!p) {
        properties[pName] = { dataType: { type: 'string' }, displayName: pName };
        continue;
      }
      if (KNOWN_CID_KINDS.has(p.range as CidKind)) {
        lossDeclarations.push({
          code: ':cid-kind-brand-in-metadata',
          sourceConstruct: p.keyword,
          targetSurface: `osdk:Property:${apiName}.${pName}`,
          description: `Branded CID range ${p.range} is serialized as OSDK string; CID-kind separation must be enforced via snapshot/v2 schema metadata.`,
        });
      }
      properties[pName] = {
        dataType: mapOacRangeToWireDataType(p),
        displayName: pName,
        description: p.meaning,
      };
    }

    objectTypes[apiName] = {
      apiName,
      rid: `ri.ontology.yataverse.object-type.${ontologyId}.${apiName}`,
      displayName: cls.displayName ?? apiName,
      pluralDisplayName: cls.pluralDisplayName ?? `${apiName}s`,
      description: cls.meaning,
      primaryKey: explicitPrimaryKey ?? 'eid',
      titleProperty,
      status: 'ACTIVE',
      visibility: 'NORMAL',
      properties: sortRecord(properties),
    };
  }

  // 2. Project Relations -> OSDK binary LinkModel + explicit :n-ary-roles-projected-to-binary loss declaration
  const links: LinkModel[] = [];
  for (const rel of [...mod.relations].sort((a, b) => (a.keyword < b.keyword ? -1 : 1))) {
    const roleEntries = Object.entries(rel.roles);
    const hasNaryRoles = roleEntries.length > 2;
    const sourceType = resolveClassApiName(rel.domain);
    const targetType = resolveClassApiName(rel.range);
    const apiName = rel.apiName ?? toCamelApiName(rel.keyword);
    const linkTypeId = rel.linkTypeId ?? rel.keyword;

    if (hasNaryRoles) {
      lossDeclarations.push({
        code: ':n-ary-roles-projected-to-binary',
        sourceConstruct: rel.keyword,
        targetSurface: `osdk:LinkType:${apiName}`,
        description: `Relation ${rel.keyword} declares ${roleEntries.length} incidence roles (${Object.keys(rel.roles).join(', ')}); binary OSDK LinkType collapses extra roles onto (${sourceType} -> ${targetType}).`,
      });
    }

    if (objectTypes[sourceType] && objectTypes[targetType]) {
      const targetPk = objectTypes[targetType].primaryKey;
      const resolvedFk = rel.foreignKey ? resolvePropApiName(rel.foreignKey) : null;
      const sourceKey = rel.sourceKey
        ? resolvePropApiName(rel.sourceKey)
        : (resolvedFk ?? `${apiName}TargetEid`);
      const targetKey = rel.targetKey
        ? resolvePropApiName(rel.targetKey)
        : targetPk;
      const foreignKeyProperty = resolvedFk ?? sourceKey;

      if (!resolvedFk && !rel.sourceKey && !objectTypes[sourceType].properties[sourceKey]) {
        objectTypes[sourceType].properties[sourceKey] = {
          dataType: { type: 'long' },
          displayName: sourceKey,
          description: `Projected foreign key for relation ${rel.keyword}.`,
        };
        objectTypes[sourceType].properties = sortRecord(objectTypes[sourceType].properties);
      }

      const forwardCardinality: 'ONE' | 'MANY' =
        rel.cardinality === ':many-to-one' || rel.cardinality === ':one-to-one' ? 'ONE' : 'MANY';
      links.push({
        apiName,
        rid: `ri.ontology.yataverse.link-type.${ontologyId}.${apiName}`,
        displayName: apiName,
        linkTypeId,
        sourceType,
        targetType,
        cardinality: forwardCardinality,
        sourceKey,
        targetKey,
        foreignKeyProperty,
      });

      if (rel.inverse || rel.inverseApiName) {
        const invApiName = rel.inverseApiName ?? toCamelApiName(rel.inverse!);
        const invCardinality: 'ONE' | 'MANY' =
          rel.inverseCardinality === ':one'
            ? 'ONE'
            : rel.inverseCardinality === ':many'
              ? 'MANY'
              : rel.cardinality === ':one-to-one' || rel.cardinality === ':one-to-many'
                ? 'ONE'
                : 'MANY';
        links.push({
          apiName: invApiName,
          rid: `ri.ontology.yataverse.link-type.${ontologyId}.${invApiName}`,
          displayName: invApiName,
          linkTypeId,
          sourceType: targetType,
          targetType: sourceType,
          cardinality: invCardinality,
          sourceKey: targetKey,
          targetKey: sourceKey,
          foreignKeyProperty,
        });
      }
    }
  }
  links.sort((a, b) => {
    const ka = `${a.sourceType}\0${a.apiName}\0${a.targetType}`;
    const kb = `${b.sourceType}\0${b.apiName}\0${b.targetType}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

  // 3. Project Actions -> OSDK ActionTypeModel (Data != Authority loss declaration)
  const actionTypes: Record<string, ActionTypeModel> = {};
  for (const act of [...mod.actions].sort((a, b) => (a.keyword < b.keyword ? -1 : 1))) {
    const apiName = act.apiName ?? toCamelApiName(act.keyword);
    const parameters: Record<string, ActionParameterModel> = {};
    const parameterOrdering: string[] = [];
    for (const p of act.params) {
      const pName = toCamelApiName(p.name);
      parameterOrdering.push(pName);
      parameters[pName] = {
        dataType: mapOacScalarRangeToWireDataType(p.type),
        required: true,
        displayName: pName,
      };
    }
    actionTypes[apiName] = {
      apiName,
      displayName: act.displayName ?? apiName,
      description: act.meaning,
      parameterOrdering,
      parameters: sortRecord(parameters),
      rules: [],
      criteria: [],
    };
    lossDeclarations.push({
      code: ':runtime-authority-outside-snapshot',
      sourceConstruct: act.keyword,
      targetSurface: `osdk:ActionType:${apiName}`,
      description: `Action ${act.keyword} requires capabilities [${act.capabilities.join(', ')}] via ${act.authoritySource}; snapshot data carries zero execution authority.`,
    });
  }

  // 4. Derive Kotobase Selective Index Policy (EAVT + declared AVET + ref VAET; AEVT omitted)
  //    Honors explicit `:index-roles`, `:key-visibility`, `:storage-tier`, and `:temporal-mode` metadata.
  const avetAttrs = new Set<string>();
  const vaetAttrs = new Set<string>();
  const columnDagAttrs = new Set<string>();
  const csrRelationAttrs = new Set<string>();
  const opaqueKeyAttrs = new Set<string>();
  const storageTierByConstruct: Record<string, string> = {};
  const temporalModeByConstruct: Record<string, string> = {};

  for (const cls of mod.classes) {
    if (cls.storageTier) storageTierByConstruct[cls.keyword] = cls.storageTier;
    if (cls.temporalMode) temporalModeByConstruct[cls.keyword] = cls.temporalMode;
  }

  for (const p of mod.properties) {
    const roles = new Set(p.indexRoles ?? []);
    if (p.indexed || p.unique || roles.has(':avet')) {
      avetAttrs.add(p.keyword);
    }
    if (KNOWN_CID_KINDS.has(p.range as CidKind) || classByKw.has(p.range) || roles.has(':vaet')) {
      vaetAttrs.add(p.keyword);
    }
    if (roles.has(':column')) {
      columnDagAttrs.add(p.keyword);
    }
    if (p.keyVisibility === ':opaque-unordered' || p.keyVisibility === ':blinded') {
      opaqueKeyAttrs.add(p.keyword);
    }
    if (p.storageTier) storageTierByConstruct[p.keyword] = p.storageTier;
    if (p.temporalMode) temporalModeByConstruct[p.keyword] = p.temporalMode;
  }
  for (const rel of mod.relations) {
    vaetAttrs.add(rel.keyword);
    const roles = new Set(rel.indexRoles ?? []);
    if (roles.has(':csr')) {
      csrRelationAttrs.add(rel.keyword);
    }
    if (rel.storageTier) storageTierByConstruct[rel.keyword] = rel.storageTier;
    if (rel.temporalMode) temporalModeByConstruct[rel.keyword] = rel.temporalMode;
  }
  const indexPolicy: SelectiveIndexPolicy = {
    eavt: true,
    aevt: false,
    avetAttrs: [...avetAttrs].sort(),
    vaetAttrs: [...vaetAttrs].sort(),
  };

  const hasOpaqueVisibility =
    mod.keyVisibility === ':opaque-unordered' ||
    mod.keyVisibility === ':blinded' ||
    opaqueKeyAttrs.size > 0 ||
    mod.classes.some((c) => c.keyVisibility === ':opaque-unordered' || c.keyVisibility === ':blinded');

  const optimizationPlan: ProjectedOptimizationPlan = {
    defaultStorageTier: mod.storageTier ?? ':warm-carv2',
    defaultTemporalMode: mod.temporalMode ?? ':snapshot-only',
    recommendedComparator: hasOpaqueVisibility ? ':opaque-unordered' : ':lexicographic-utf8',
    columnDagAttrs: [...columnDagAttrs].sort(),
    csrRelationAttrs: [...csrRelationAttrs].sort(),
    opaqueKeyAttrs: [...opaqueKeyAttrs].sort(),
    storageTierByConstruct: sortRecord(storageTierByConstruct),
    temporalModeByConstruct: sortRecord(temporalModeByConstruct),
  };

  // 5. Derive Arrow/Parquet-aligned Column DAG Schema
  const columnSchema: ColumnSchemaField[] = [
    {
      columnName: 'eid',
      oacAttribute: ':kotoba/eid',
      arrowType: { kind: 'int64' },
      nullable: false,
      zoneMapEnabled: true,
    },
  ];
  for (const p of [...mod.properties].sort((a, b) => (a.keyword < b.keyword ? -1 : 1))) {
    const arrowType = mapOacRangeToArrowType(p);
    columnSchema.push({
      columnName: p.apiName ?? toCamelApiName(p.keyword),
      oacAttribute: p.keyword,
      arrowType,
      nullable: p.cardinality === ':zero-or-one',
      zoneMapEnabled:
        (arrowType.kind === 'int32' ||
          arrowType.kind === 'int64' ||
          arrowType.kind === 'float64' ||
          arrowType.kind === 'decimal128' ||
          arrowType.kind === 'timestamp') &&
        p.keyVisibility !== ':opaque-unordered' &&
        p.keyVisibility !== ':blinded',
      ...(p.indexRoles ? { indexRoles: [...p.indexRoles] } : {}),
      ...(p.keyVisibility ? { keyVisibility: p.keyVisibility } : {}),
      ...(p.storageTier ? { storageTier: p.storageTier } : {}),
      ...(p.temporalMode ? { temporalMode: p.temporalMode } : {}),
    });
  }

  // Sort loss declarations deterministically
  lossDeclarations.sort((a, b) => {
    const ka = `${a.code}\0${a.sourceConstruct}\0${a.targetSurface}`;
    const kb = `${b.code}\0${b.sourceConstruct}\0${b.targetSurface}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

  const ontologyModel: OntologyModel = {
    id: ontologyId,
    apiName: ontologyId,
    rid: `ri.ontology.yataverse.ontology.${ontologyId}`,
    displayName: options.displayName ?? mod.moduleName,
    description: options.description ?? `Projected from kotoba/oac/v1 module ${mod.moduleName} (${mod.ontologyCid})`,
    objectTypes: sortRecord(objectTypes),
    links,
    actionTypes: sortRecord(actionTypes),
  };

  return {
    module: mod,
    ontologyModel,
    indexPolicy,
    columnSchema,
    lossDeclarations,
    optimizationPlan,
  };
}

/** Alias matching Phase 4 `snapshot/v2` projection naming. */
export const projectOacToSnapshotV2 = projectOacToYataverse;
