// A network-awai-apex domain module (ontology/domains/*.kotoba) in Yataverse Ontology SQL (codex:kotoba-domains-sql).
//
// The kotoba module stays canonical. This reads it at a pinned commit and builds one ontology snapshot with two kinds
// of tables, kept apart:
//   - schema metadata, as the module defines it: KotobaModule, KotobaKurasu (classes), KotobaZokusei (properties),
//     KotobaKankei (relations with their foreign keys);
//   - the module's own instance rows, one ObjectType per class, with every property the class declares. A value the
//     module does not state is NULL; nothing is inferred or added. Rows keep their own jotai (確認状態) as written.
// Relations become SQL joins over the foreign-key columns (for example Madoguchi.kikanId = Kikan.kikanId).
// Every declared class gets a table, also one the module states no instance of (it has 0 rows and its declared columns).
//
// Where observed rows of the same domain are canonical in the sekai SQL epoch (docs/sekai-ontology-sql.md), this
// snapshot never copies them. It only records the relationship in KotobaKansoku: the sekai epoch CID, the dataset and
// table with its readback count and sha256, and the module class of the same name, if any. The module's own instances
// stay reference rows of the module, not observations.
import crypto from 'node:crypto';
import { buildOntologySnapshot, verifyOntologySnapshot } from './ontology.mts';
import { WORKER_SNAPSHOT_LIMITS } from './osdk/snapshot-limits.mts';

export const CONNECTOR = 'kotoba-domain';
export const BASE_IRI = 'urn:kd:';

// ── A small S-expression reader for kotoba/oac/v1 modules ─────────────────────────────────────────────

export type SExpr = string | number | boolean | null | { str: string } | SExpr[] | { map: SExpr[] };

/** Read every top-level form. Strings come back as {str}, keywords and symbols as bare strings. */
export function readForms(text: string): SExpr[] {
  let i = 0;
  const ws = () => { for (;;) { if (/\s|,/.test(text[i] ?? '')) i++; else if (text[i] === ';') { while (i < text.length && text[i] !== '\n') i++; } else break; } };
  const form = (): SExpr => {
    ws();
    const c = text[i];
    if (c === '(' || c === '[' || c === '{') {
      const close = c === '(' ? ')' : c === '[' ? ']' : '}';
      i++;
      const out: SExpr[] = [];
      for (;;) { ws(); if (i >= text.length) throw new Error(`kotoba: unclosed ${c}`); if (text[i] === close) { i++; break; } out.push(form()); }
      return c === '{' ? { map: out } : out;
    }
    if (c === '"') {
      let j = i + 1, s = '';
      while (text[j] !== '"') { if (j >= text.length) throw new Error('kotoba: unclosed string'); if (text[j] === '\\') { s += JSON.parse(`"${text.slice(j, j + 2)}"`); j += 2; } else s += text[j++]; }
      i = j + 1;
      return { str: s };
    }
    let j = i; while (j < text.length && !/[\s,()[\]{}]/.test(text[j])) j++;
    const tok = text.slice(i, j); i = j;
    if (!tok) throw new Error(`kotoba: unexpected ${text.slice(i, i + 10)}`);
    if (/^-?\d+(\.\d+)?$/.test(tok)) return Number(tok);
    if (tok === 'true' || tok === 'false') return tok === 'true';
    if (tok === 'nil') return null;
    return tok;
  };
  const out: SExpr[] = [];
  for (;;) { ws(); if (i >= text.length) break; out.push(form()); }
  return out;
}

const isStr = (x: SExpr): x is { str: string } => !!x && typeof x === 'object' && 'str' in x;
/** A plain JS value: strings unwrapped, vectors as arrays of plain values. */
export function plainValue(x: SExpr): unknown {
  if (isStr(x)) return x.str;
  if (Array.isArray(x)) return x.map(plainValue);
  if (x && typeof x === 'object' && 'map' in x) return Object.fromEntries(Array.from({ length: x.map.length / 2 }, (_y, k) => [String(plainValue(x.map[2 * k])), plainValue(x.map[2 * k + 1])]));
  return x;
}
/** `(:key value)` pairs of a form after its head and id. */
function options(items: SExpr[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const it of items) if (Array.isArray(it) && typeof it[0] === 'string' && it[0].startsWith(':')) out[it[0].slice(1)] = it.length === 2 ? plainValue(it[1]) : it.slice(1).map(plainValue);
  return out;
}

export interface KClass { id: string; name: string; required: string[]; optional: string[]; meaning: string | null }
export interface KProperty { id: string; name: string; domain: string; range: string; cardinality: string; identityRole: string | null; allowedValues: string[] | null; meaning: string | null }
export interface KRelation { id: string; name: string; domain: string; range: string; cardinality: string | null; foreignKey: string | null; meaning: string | null }
export interface KInstance { cls: string; id: string; props: Record<string, unknown> }
export interface KModule { name: string; meta: Record<string, unknown>; classes: KClass[]; properties: KProperty[]; relations: KRelation[]; instances: KInstance[] }

const local = (kw: string) => kw.slice(kw.lastIndexOf('/') + 1);

/** Parse one `(ontology <name> ...)` module. */
export function parseModule(text: string): KModule {
  const top = readForms(text).find((f) => Array.isArray(f) && f[0] === 'ontology') as SExpr[] | undefined;
  if (!top) throw new Error('kotoba: no (ontology ...) form');
  const mod: KModule = { name: String(top[1]), meta: {}, classes: [], properties: [], relations: [], instances: [] };
  for (const f of top.slice(2)) {
    if (!Array.isArray(f) || typeof f[0] !== 'string') continue;
    const head = f[0];
    if (head.startsWith(':')) { mod.meta[head.slice(1)] = f.length === 2 ? plainValue(f[1]) : f.slice(1).map(plainValue); continue; }
    const id = String(f[1]);
    const o = options(f.slice(2));
    const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : null);
    const list = (k: string) => (Array.isArray(o[k]) ? (o[k] as unknown[]).map(String) : []);
    if (head === 'class') mod.classes.push({ id, name: local(id), required: list('required'), optional: list('optional'), meaning: s('meaning') });
    else if (head === 'property') mod.properties.push({ id, name: local(id), domain: String(o.domain), range: String(o.range), cardinality: String(o.cardinality ?? 'one'), identityRole: s('identity-role'), allowedValues: Array.isArray(o['allowed-values']) ? (o['allowed-values'] as unknown[]).map(String) : null, meaning: s('meaning') });
    else if (head === 'relation') mod.relations.push({ id, name: local(id), domain: String(o.domain), range: String(o.range), cardinality: s('cardinality'), foreignKey: s('foreign-key'), meaning: s('meaning') });
    else if (head === 'instance') {
      const props: Record<string, unknown> = {};
      for (const it of f.slice(3)) if (Array.isArray(it) && typeof it[0] === 'string' && it[0].startsWith(':')) {
        if (it.length !== 2) throw new Error(`kotoba: instance ${f[2]} property ${it[0]} has ${it.length - 1} values`);
        props[it[0].slice(1)] = plainValue(it[1]);
      }
      mod.instances.push({ cls: local(id), id: String(f[2]), props });
    }
  }
  return mod;
}

// ── Snapshot ─────────────────────────────────────────────────────────────────────────────────────────────

const camel = (k: string) => k.replace(/-([a-z0-9])/g, (_x, c) => c.toUpperCase());
const RANGE: Record<string, string> = { ':kotoba/I64': 'long', ':kotoba/Bool': 'boolean', ':kotoba/F64': 'double' };
export const META_TYPES = ['KotobaModule', 'KotobaKurasu', 'KotobaZokusei', 'KotobaKankei', 'KotobaKansoku'] as const;

/** One sekai table whose observed rows are canonical in the sekai SQL epoch, related to this module. */
export interface ObservedTable { dataset: string; table: string; count: number; sha256: string }
/** The observed-data canonical snapshot a module relates to: the sekai epoch and its tables. */
export interface ObservedRelation { epoch: string; asOf: string; tables: ObservedTable[] }

export interface Provenance { repo: string; commit: string; path: string; sha256: string }
export type Fact = Record<string, unknown> & { id: string; connectorId: string };

/** ObjectTypes (meta + one per class) and facts for one module. Throws on an instance property its class does not declare. */
export function domainSnapshotInput(mod: KModule, prov: Provenance, observed?: ObservedRelation) {
  const s = 'string', l = 'long';
  const objectTypes: { id: string; name: string; key: string[]; titleProperty: string; attributes: Record<string, string> }[] = [
    { id: 'KotobaModule', name: 'kotoba module', key: ['id'], titleProperty: 'module', attributes: { module: s, schemaVersion: s, status: s, asOf: s, issue: s, repo: s, commit: s, path: s, sha256: s, classes: l, properties: l, relations: l, instances: l } },
    { id: 'KotobaKurasu', name: 'kotoba class', key: ['id'], titleProperty: 'apiName', attributes: { classId: s, apiName: s, required: s, optional: s, meaning: s, instances: l } },
    { id: 'KotobaZokusei', name: 'kotoba property', key: ['id'], titleProperty: 'column', attributes: { propertyId: s, classId: s, column: s, range: s, cardinality: s, identityRole: s, allowedValues: s, meaning: s } },
    { id: 'KotobaKankei', name: 'kotoba relation', key: ['id'], titleProperty: 'relationId', attributes: { relationId: s, fromClass: s, toClass: s, cardinality: s, foreignKeyColumn: s, meaning: s } },
  ];
  if (observed?.tables.length) objectTypes.push({ id: 'KotobaKansoku', name: 'observed-data canonical relation', key: ['id'], titleProperty: 'sekaiTable', attributes: { sekaiEpoch: s, asOf: s, dataset: s, sekaiTable: s, sekaiObjectType: s, sekaiCount: l, sekaiSha256: s, classId: s, apiName: s, moduleInstances: l, role: s } });
  const facts: Fact[] = [];
  const mk = (type: string, key: string, props: Record<string, unknown>): Fact => {
    const ot = objectTypes.find((o) => o.id === type)!;
    const fid = `${type}:${key}`;
    const out: Fact = { id: fid, iri: `${BASE_IRI}${crypto.createHash('sha256').update(fid).digest('hex').slice(0, 16)}`, connectorId: `${CONNECTOR}.${type}` };
    for (const k of Object.keys(props)) if (!(k in ot.attributes)) throw new Error(`kotoba-domain: ${type} has no property ${k}`);
    for (const k of Object.keys(ot.attributes)) { const v = props[k]; out[k] = v === undefined || v === '' ? null : Array.isArray(v) ? (v.length ? v.join(',') : null) : v; }
    return out;
  };
  for (const c of mod.classes) {
    const props = mod.properties.filter((p) => p.domain === c.id);
    const attributes: Record<string, string> = {};
    for (const p of props) attributes[camel(p.name)] = p.cardinality === 'one' || p.cardinality === 'zero-or-one' ? (RANGE[p.range] ?? s) : s;
    const pk = props.find((p) => p.identityRole === 'primary-key');
    objectTypes.push({ id: c.name, name: c.name, key: ['id'], titleProperty: pk ? camel(pk.name) : Object.keys(attributes)[0] ?? 'id', attributes });
  }
  const meta = mod.meta;
  facts.push(mk('KotobaModule', mod.name, { module: mod.name, schemaVersion: meta['schema-version'], status: meta.status, asOf: meta['as-of'], issue: meta.issue, ...prov, classes: mod.classes.length, properties: mod.properties.length, relations: mod.relations.length, instances: mod.instances.length }));
  for (const c of mod.classes) facts.push(mk('KotobaKurasu', c.id, { classId: c.id, apiName: c.name, required: c.required, optional: c.optional, meaning: c.meaning, instances: mod.instances.filter((x) => x.cls === c.name).length }));
  for (const p of mod.properties) facts.push(mk('KotobaZokusei', p.id, { propertyId: p.id, classId: p.domain, column: camel(p.name), range: p.range, cardinality: p.cardinality, identityRole: p.identityRole, allowedValues: p.allowedValues, meaning: p.meaning }));
  for (const r of mod.relations) facts.push(mk('KotobaKankei', r.id, { relationId: r.id, fromClass: r.domain, toClass: r.range, cardinality: r.cardinality, foreignKeyColumn: r.foreignKey ? camel(local(r.foreignKey)) : null, meaning: r.meaning }));
  for (const t of observed?.tables ?? []) {
    const base = t.table.replace(/\s*\(.*\)$/, '');
    const c = mod.classes.find((k) => k.name === base);
    facts.push(mk('KotobaKansoku', `${t.dataset}/${t.table}`, { sekaiEpoch: observed!.epoch, asOf: observed!.asOf, dataset: t.dataset, sekaiTable: t.table, sekaiObjectType: base, sekaiCount: t.count, sekaiSha256: t.sha256,
      classId: c?.id, apiName: c?.name, moduleInstances: c ? mod.instances.filter((x) => x.cls === c.name).length : undefined,
      // the observed rows stay canonical in the sekai epoch; a same-named module class keeps only the module's own reference rows
      role: c ? 'module-class-reference-rows;observed-rows-canonical-in-sekai' : 'observed-rows-canonical-in-sekai' }));
  }
  for (const x of mod.instances) {
    const ot = objectTypes.find((o) => o.id === x.cls);
    if (!ot) throw new Error(`kotoba-domain: instance ${x.id} of undeclared class ${x.cls}`);
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x.props)) {
      const c = camel(k);
      if (!(c in ot.attributes)) throw new Error(`kotoba-domain: ${x.cls} ${x.id} has property ${k} its class does not declare`);
      props[c] = v;
    }
    const fid = `${x.cls}:${x.id}`;
    const out: Fact = { id: fid, iri: `${BASE_IRI}${crypto.createHash('sha256').update(fid).digest('hex').slice(0, 16)}`, connectorId: `${CONNECTOR}.${x.cls}` };
    for (const k of Object.keys(ot.attributes)) { const v = props[k]; out[k] = v === undefined || v === '' ? null : Array.isArray(v) ? (v.length ? v.map((y) => (typeof y === 'object' ? JSON.stringify(y) : String(y))).join(',') : null) : typeof v === 'object' && v !== null ? JSON.stringify(v) : v; }
    facts.push(out);
  }
  return { objectTypes, facts };
}

export function buildDomainSnapshot(mod: KModule, prov: Provenance, observed?: ObservedRelation) {
  const { objectTypes, facts } = domainSnapshotInput(mod, prov, observed);
  // every declared class is a table, with 0 rows when the module states no instance of it
  const types = objectTypes;
  const snap = buildOntologySnapshot({
    id: `kotoba-domain.${mod.name}`, includeDefaults: false, baseIri: BASE_IRI,
    objectTypes: types, connectors: types.map((o) => ({ id: `${CONNECTOR}.${o.id}`, name: `kotoba ${o.id}`, objectType: o.id, status: 'implemented' })), facts,
  }, { limits: WORKER_SNAPSHOT_LIMITS });
  verifyOntologySnapshot(snap.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: snap.basisCid });
  return { ...snap, objectTypes: types, facts };
}

/** Order-independent checksum over tuples (the same rule as the world dataset readback). */
export function tupleChecksum(tuples: unknown[][]): { count: number; sha256: string } {
  const lines = tuples.map((t) => JSON.stringify(t)).sort();
  return { count: lines.length, sha256: crypto.createHash('sha256').update(lines.join('\n')).digest('hex') };
}
