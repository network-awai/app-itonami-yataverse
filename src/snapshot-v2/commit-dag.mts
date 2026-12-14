// Canonical `kotobase.logical-commit/v1` & `v2` Commit DAG with Monotonic Additive
// Schema Evolution (`ADR-2610101200` + `KOTOBA-984` ADR §2.3 #5).
//
// Features:
//   - `kotobase.logical-commit/v1` (0 or 1 parent) & `kotobase.logical-commit/v2`
//     (2..16 strictly ascending printable-ASCII parent CIDs, causal `epoch = 1 + max(parents)`,
//     `merge_policy = 'kotobase.merge/v1'`).
//   - Optional typed additive view roots (`oac_schema_cid`, `prolly_root`, `column_root`,
//     `csr_root`, `snapshot_v2_manifest_cid`) without breaking v1 commit identity.
//   - Structural `:schema-evolution-chain` verification & deterministic multi-branch
//     merge (`mergeCommits`) with `(epoch, commitCid)` LWW for `:one` cardinality and
//     set-union for `:many` cardinality.
//   - Fail-closed validation: `:commit/incompatible-schema-evolution`, `:commit/invalid-epoch`,
//     `:commit/unsorted-parents`, `:commit/fan-in-exceeded`, `:commit/unrelated-histories`,
//     `:commit/missing-parent`, `:commit/cycle-detected`.
//
// Zero `node:*` imports — strictly runtime-neutral for Node 22/24 and Cloudflare `workerd`.

import type { OntologyModel, WireDataType } from '../osdk/model.mts';
import {
  CidLink,
  ExactF64,
  SnapshotV2Error,
  assertExactI64,
  bytesToHex,
  cidToBytes,
  decodeCanonicalDagCbor,
  encodeCanonicalDagCbor,
  encodeDagCborBlock,
  verifyBlock,
} from './codec.mts';
import { compareLexUtf8 } from './layouts.mts';
import type { ParsedOacModule } from './oac-projection.mts';

export const LOGICAL_COMMIT_V1_SCHEMA = 'kotobase.logical-commit/v1';
export const LOGICAL_COMMIT_V2_SCHEMA = 'kotobase.logical-commit/v2';
export const KOTOBASE_MERGE_POLICY_V1 = 'kotobase.merge/v1';
export const SCHEMA_DESCRIPTOR_V1 = 'kotoba.schema-descriptor/v1';
export const SCHEMA_EVOLUTION_STEP_V1 = 'kotoba.schema-evolution-step/v1';
export const MAX_COMMIT_V2_PARENTS = 16;

// ── Schema Descriptors & Monotonic Additive Schema Evolution ─────────────────

export type SchemaEvolutionKind = 'additive' | 'breaking';
export type DatomCardinality = ':one' | ':many';

export interface SchemaPropertyDescriptor {
  readonly type: string;
  readonly cardinality: DatomCardinality;
  readonly optional: boolean;
  readonly indexed?: boolean;
  readonly unique?: boolean;
  readonly precision?: number;
  readonly scale?: number;
  readonly dimension?: number;
}

export interface SchemaClassDescriptor {
  readonly primaryKey: string;
  readonly properties: Record<string, SchemaPropertyDescriptor>;
}

export interface SchemaRelationDescriptor {
  readonly sourceType: string;
  readonly targetType: string;
  readonly cardinality: string;
}

export interface SchemaDescriptor {
  readonly schema: typeof SCHEMA_DESCRIPTOR_V1;
  readonly id: string;
  readonly classes: Record<string, SchemaClassDescriptor>;
  readonly relations: Record<string, SchemaRelationDescriptor>;
}

export interface SchemaEvolutionClassification {
  readonly kind: SchemaEvolutionKind;
  readonly reasons: string[];
}

export interface SchemaEvolutionStep {
  readonly schema: typeof SCHEMA_EVOLUTION_STEP_V1;
  readonly parentSchemaCid: string;
  readonly childSchemaCid: string;
  readonly evolutionKind: SchemaEvolutionKind;
  readonly reasons: readonly string[];
  readonly stepCid: string;
}

function sortRecordKeys<T>(rec: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(rec).sort(([a], [b]) => compareLexUtf8(a, b)));
}

function wireDataTypeSignature(dt: WireDataType): {
  type: string;
  cardinality: DatomCardinality;
  precision?: number;
  scale?: number;
  dimension?: number;
} {
  if (dt.type === 'array' && dt.subType && typeof dt.subType === 'object') {
    const sub = wireDataTypeSignature(dt.subType as WireDataType);
    return {
      type: `array<${sub.type}>`,
      cardinality: ':many',
      ...(sub.precision !== undefined ? { precision: sub.precision } : {}),
      ...(sub.scale !== undefined ? { scale: sub.scale } : {}),
      ...(sub.dimension !== undefined ? { dimension: sub.dimension } : {}),
    };
  }
  return {
    type: String(dt.type),
    cardinality: ':one',
    ...(typeof dt.precision === 'number' ? { precision: dt.precision } : {}),
    ...(typeof dt.scale === 'number' ? { scale: dt.scale } : {}),
    ...(typeof dt.dimension === 'number' ? { dimension: dt.dimension } : {}),
  };
}

/** Build a canonical `SchemaDescriptor` from a Yataverse OSDK `OntologyModel`. */
export function schemaDescriptorFromOntologyModel(model: OntologyModel): SchemaDescriptor {
  const classes: Record<string, SchemaClassDescriptor> = {};
  for (const [apiName, objType] of Object.entries(model.objectTypes)) {
    const props: Record<string, SchemaPropertyDescriptor> = {};
    for (const [pName, pModel] of Object.entries(objType.properties)) {
      const sig = wireDataTypeSignature(pModel.dataType);
      props[pName] = {
        type: sig.type,
        cardinality: sig.cardinality,
        optional: pName !== objType.primaryKey,
        ...(sig.precision !== undefined ? { precision: sig.precision } : {}),
        ...(sig.scale !== undefined ? { scale: sig.scale } : {}),
        ...(sig.dimension !== undefined ? { dimension: sig.dimension } : {}),
      };
    }
    classes[apiName] = {
      primaryKey: objType.primaryKey,
      properties: sortRecordKeys(props),
    };
  }

  const relations: Record<string, SchemaRelationDescriptor> = {};
  for (const link of model.links) {
    relations[`${link.sourceType}.${link.apiName}`] = {
      sourceType: link.sourceType,
      targetType: link.targetType,
      cardinality: link.cardinality,
    };
  }

  return {
    schema: SCHEMA_DESCRIPTOR_V1,
    id: model.id,
    classes: sortRecordKeys(classes),
    relations: sortRecordKeys(relations),
  };
}

/** Build a canonical `SchemaDescriptor` from a parsed `kotoba/oac/v1` module. */
export function schemaDescriptorFromOac(mod: ParsedOacModule): SchemaDescriptor {
  const propByKw = new Map(mod.properties.map((p) => [p.keyword, p]));
  const classes: Record<string, SchemaClassDescriptor> = {};
  for (const cls of mod.classes) {
    const props: Record<string, SchemaPropertyDescriptor> = {};
    const requiredSet = new Set(cls.required);
    const allPropKws = new Set([...cls.required, ...cls.optional]);
    for (const p of mod.properties) {
      if (p.domain === cls.keyword) allPropKws.add(p.keyword);
    }
    for (const pkw of [...allPropKws].sort(compareLexUtf8)) {
      const p = propByKw.get(pkw);
      const isMany = p ? (p.cardinality === ':many' || p.cardinality === ':one-or-more') : false;
      props[pkw] = {
        type: p?.range ?? ':kotoba/String',
        cardinality: isMany ? ':many' : ':one',
        optional: !requiredSet.has(pkw) && p?.cardinality !== ':one',
        ...(p?.indexed ? { indexed: true } : {}),
        ...(p?.unique ? { unique: true } : {}),
        ...(p?.decimalPrecision !== undefined ? { precision: p.decimalPrecision } : {}),
        ...(p?.decimalScale !== undefined ? { scale: p.decimalScale } : {}),
        ...(p?.vectorDimension !== undefined ? { dimension: p.vectorDimension } : {}),
      };
    }
    classes[cls.keyword] = {
      primaryKey: 'eid',
      properties: sortRecordKeys(props),
    };
  }

  const relations: Record<string, SchemaRelationDescriptor> = {};
  for (const rel of mod.relations) {
    relations[rel.keyword] = {
      sourceType: rel.domain,
      targetType: rel.range,
      cardinality: rel.cardinality,
    };
  }

  return {
    schema: SCHEMA_DESCRIPTOR_V1,
    id: mod.moduleName,
    classes: sortRecordKeys(classes),
    relations: sortRecordKeys(relations),
  };
}

/** Normalize and content-address a `SchemaDescriptor` under `:cid/ontology`. */
export function encodeSchemaDescriptorBlock(desc: SchemaDescriptor): {
  cid: string;
  link: CidLink;
  raw: Uint8Array;
  normalized: SchemaDescriptor;
} {
  const normClasses: Record<string, SchemaClassDescriptor> = {};
  for (const [cname, cdef] of Object.entries(desc.classes)) {
    const normProps: Record<string, SchemaPropertyDescriptor> = {};
    for (const [pname, pdef] of Object.entries(cdef.properties)) {
      normProps[pname] = {
        type: pdef.type,
        cardinality: pdef.cardinality,
        optional: Boolean(pdef.optional),
        ...(pdef.indexed ? { indexed: true } : {}),
        ...(pdef.unique ? { unique: true } : {}),
        ...(pdef.precision !== undefined ? { precision: pdef.precision } : {}),
        ...(pdef.scale !== undefined ? { scale: pdef.scale } : {}),
        ...(pdef.dimension !== undefined ? { dimension: pdef.dimension } : {}),
      };
    }
    normClasses[cname] = {
      primaryKey: cdef.primaryKey,
      properties: sortRecordKeys(normProps),
    };
  }
  const normalized: SchemaDescriptor = {
    schema: SCHEMA_DESCRIPTOR_V1,
    id: desc.id,
    classes: sortRecordKeys(normClasses),
    relations: sortRecordKeys(desc.relations ?? {}),
  };
  const { cid, raw } = encodeDagCborBlock(normalized);
  return { cid, link: new CidLink(cid, ':cid/ontology'), raw, normalized };
}

/**
 * Structurally classify schema evolution `parent -> child`.
 *
 * Strictly `'additive'` iff:
 *   - Every existing class persists with the exact same `primaryKey`.
 *   - Every existing property persists with the exact same `type`, `cardinality`,
 *     decimal precision/scale, and vector dimension, and does NOT tighten optionality
 *     (`optional: true -> false` is breaking; `optional: false -> true` is allowed).
 *   - Every existing relation persists with identical endpoints and cardinality.
 *   - New classes, new properties, new relations, new index roles (`indexed: true`),
 *     and relaxed optionality are allowed.
 */
export function classifySchemaEvolution(
  parent: SchemaDescriptor,
  child: SchemaDescriptor,
): SchemaEvolutionClassification {
  const breakingReasons: string[] = [];
  const additiveReasons: string[] = [];

  for (const [cname, pClass] of Object.entries(parent.classes)) {
    const cClass = child.classes[cname];
    if (!cClass) {
      breakingReasons.push(`removed class ${cname}`);
      continue;
    }
    if (cClass.primaryKey !== pClass.primaryKey) {
      breakingReasons.push(`changed primaryKey on ${cname}: ${pClass.primaryKey} -> ${cClass.primaryKey}`);
    }
    for (const [pname, pProp] of Object.entries(pClass.properties)) {
      const cProp = cClass.properties[pname];
      if (!cProp) {
        breakingReasons.push(`removed property ${cname}.${pname}`);
        continue;
      }
      if (cProp.type !== pProp.type) {
        breakingReasons.push(`changed type on ${cname}.${pname}: ${pProp.type} -> ${cProp.type}`);
      }
      if (cProp.cardinality !== pProp.cardinality) {
        breakingReasons.push(`changed cardinality on ${cname}.${pname}: ${pProp.cardinality} -> ${cProp.cardinality}`);
      }
      if (cProp.precision !== pProp.precision || cProp.scale !== pProp.scale) {
        breakingReasons.push(`changed decimal precision/scale on ${cname}.${pname}`);
      }
      if (cProp.dimension !== pProp.dimension) {
        breakingReasons.push(`changed vector dimension on ${cname}.${pname}`);
      }
      if (pProp.optional && !cProp.optional) {
        breakingReasons.push(`tightened optionality on ${cname}.${pname}: optional -> required`);
      } else if (!pProp.optional && cProp.optional) {
        additiveReasons.push(`relaxed optionality on ${cname}.${pname}`);
      }
      if (!pProp.indexed && cProp.indexed) {
        additiveReasons.push(`added index role on ${cname}.${pname}`);
      }
      if (!pProp.unique && cProp.unique) {
        breakingReasons.push(`tightened uniqueness on ${cname}.${pname}`);
      }
    }
    for (const pname of Object.keys(cClass.properties)) {
      if (!pClass.properties[pname]) {
        additiveReasons.push(`added property ${cname}.${pname}`);
      }
    }
  }

  for (const cname of Object.keys(child.classes)) {
    if (!parent.classes[cname]) {
      additiveReasons.push(`added class ${cname}`);
    }
  }

  for (const [rname, pRel] of Object.entries(parent.relations ?? {})) {
    const cRel = (child.relations ?? {})[rname];
    if (!cRel) {
      breakingReasons.push(`removed relation ${rname}`);
      continue;
    }
    if (
      cRel.sourceType !== pRel.sourceType ||
      cRel.targetType !== pRel.targetType ||
      cRel.cardinality !== pRel.cardinality
    ) {
      breakingReasons.push(`changed relation ${rname} signature`);
    }
  }
  for (const rname of Object.keys(child.relations ?? {})) {
    if (!(parent.relations ?? {})[rname]) {
      additiveReasons.push(`added relation ${rname}`);
    }
  }

  if (breakingReasons.length > 0) {
    return { kind: 'breaking', reasons: breakingReasons };
  }
  return { kind: 'additive', reasons: additiveReasons.length > 0 ? additiveReasons : ['identical schema'] };
}

// ── Commit Datoms & Logical Commit Types ─────────────────────────────────────

export interface CommitDatom {
  readonly e: string;
  readonly a: string;
  readonly v: unknown;
  readonly cardinality: DatomCardinality;
  readonly added: boolean;
}

export interface CommitViewRoots {
  readonly oac_schema_cid?: CidLink;
  readonly prolly_root?: CidLink;
  readonly column_root?: CidLink;
  readonly csr_root?: CidLink;
  readonly snapshot_v2_manifest_cid?: CidLink;
  readonly schema_evolution_chain?: CidLink;
}

export interface LogicalCommitV1 extends CommitViewRoots {
  readonly schema: typeof LOGICAL_COMMIT_V1_SCHEMA;
  readonly parents: readonly CidLink[];
  readonly epoch: bigint;
  readonly author?: string;
  readonly timestamp?: string;
  readonly message?: string;
  readonly datoms?: readonly CommitDatom[];
}

export interface LogicalCommitV2 extends CommitViewRoots {
  readonly schema: typeof LOGICAL_COMMIT_V2_SCHEMA;
  readonly parents: readonly CidLink[];
  readonly epoch: bigint;
  readonly merge_policy: typeof KOTOBASE_MERGE_POLICY_V1;
  readonly author?: string;
  readonly timestamp?: string;
  readonly message?: string;
  readonly datoms?: readonly CommitDatom[];
}

export type LogicalCommit = LogicalCommitV1 | LogicalCommitV2;

export interface CreateCommitV1Options {
  readonly parentCid?: string | null;
  readonly epoch?: bigint;
  readonly author?: string;
  readonly timestamp?: string;
  readonly message?: string;
  readonly datoms?: readonly CommitDatom[];
  readonly viewRoots?: CommitViewRoots;
}

export interface MergeCommitsOptions {
  readonly author?: string;
  readonly timestamp?: string;
  readonly message?: string;
  /** If true, sorts parentCids into canonical ascending ASCII order; if false (default), unsorted parents fail closed. */
  readonly autoSortParents?: boolean;
  readonly viewRoots?: Omit<CommitViewRoots, 'oac_schema_cid' | 'schema_evolution_chain'>;
}

export interface MergeConflictRecord {
  readonly entity: string;
  readonly attribute: string;
  readonly cardinality: DatomCardinality;
  readonly winnerCommitCid: string;
  readonly winnerEpoch: bigint;
  readonly resolution: 'lww-epoch-cid' | 'set-union';
}

export interface MergeCommitsResult {
  readonly commitCid: string;
  readonly commit: LogicalCommitV2;
  readonly mergedSchemaCid?: string;
  readonly mergedSchema?: SchemaDescriptor;
  readonly mergedDatoms: readonly CommitDatom[];
  readonly conflicts: readonly MergeConflictRecord[];
}

// ── Parent Order & Printable ASCII Validation ────────────────────────────────

const PRINTABLE_ASCII_RE = /^[\x20-\x7e]+$/;

export function assertStrictlyAscendingAsciiCids(cids: readonly string[]): void {
  for (let i = 0; i < cids.length; i++) {
    const cid = cids[i];
    if (typeof cid !== 'string' || !PRINTABLE_ASCII_RE.test(cid)) {
      throw new SnapshotV2Error(':commit/unsorted-parents', `parent CID is not printable ASCII: ${String(cid)}`);
    }
    cidToBytes(cid); // enforce valid CIDv1 (rejects CIDv0)
    if (i > 0 && !(cids[i - 1] < cid)) {
      throw new SnapshotV2Error(
        ':commit/unsorted-parents',
        `parent CIDs must be strictly ascending printable ASCII (${cids[i - 1]} >= ${cid})`,
      );
    }
  }
}

// ── Value Serialization Helpers for Commit Datoms ────────────────────────────

function toWireCommitValue(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val === 'boolean' || typeof val === 'string' || typeof val === 'bigint') return val;
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) {
      throw new SnapshotV2Error(':ipld/non-finite-f64', `non-finite float in commit datom: ${String(val)}`);
    }
    if (Number.isSafeInteger(val) && !Object.is(val, -0)) {
      return BigInt(val);
    }
    return ExactF64.fromNumber(val);
  }
  if (val instanceof Uint8Array || val instanceof CidLink || val instanceof ExactF64) return val;
  if (Array.isArray(val)) return val.map(toWireCommitValue);
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) out[k] = toWireCommitValue(v);
    }
    return out;
  }
  throw new SnapshotV2Error(':commit/invalid-datom-value', `unsupported datom value type ${typeof val}`);
}

function encodeCommitDatomWire(d: CommitDatom): unknown[] {
  if (d.cardinality !== ':one' && d.cardinality !== ':many') {
    throw new SnapshotV2Error(':commit/invalid-datom', `invalid cardinality ${String(d.cardinality)}`);
  }
  return [d.e, d.a, toWireCommitValue(d.v), d.cardinality, Boolean(d.added)];
}

function decodeCommitDatomWire(arr: unknown[]): CommitDatom {
  if (!Array.isArray(arr) || arr.length !== 5) {
    throw new SnapshotV2Error(':commit/invalid-datom', 'commit datom wire tuple must have 5 elements');
  }
  const [e, a, v, cardinality, added] = arr;
  if (typeof e !== 'string' || typeof a !== 'string' || (cardinality !== ':one' && cardinality !== ':many') || typeof added !== 'boolean') {
    throw new SnapshotV2Error(':commit/invalid-datom', 'invalid commit datom wire fields');
  }
  return { e, a, v, cardinality, added };
}

function canonicalValueKey(v: unknown): string {
  return bytesToHex(encodeCanonicalDagCbor(toWireCommitValue(v)));
}

function buildViewRootsWire(viewRoots?: CommitViewRoots): Record<string, CidLink> {
  const out: Record<string, CidLink> = {};
  if (!viewRoots) return out;
  if (viewRoots.oac_schema_cid !== undefined) {
    if (!(viewRoots.oac_schema_cid instanceof CidLink) || viewRoots.oac_schema_cid.kind !== ':cid/ontology') {
      throw new SnapshotV2Error(':oac/cid-kind-conflation', 'oac_schema_cid must be CidLink(:cid/ontology)');
    }
    out.oac_schema_cid = viewRoots.oac_schema_cid;
  }
  if (viewRoots.prolly_root !== undefined) out.prolly_root = viewRoots.prolly_root;
  if (viewRoots.column_root !== undefined) out.column_root = viewRoots.column_root;
  if (viewRoots.csr_root !== undefined) out.csr_root = viewRoots.csr_root;
  if (viewRoots.snapshot_v2_manifest_cid !== undefined) {
    out.snapshot_v2_manifest_cid = viewRoots.snapshot_v2_manifest_cid;
  }
  if (viewRoots.schema_evolution_chain !== undefined) {
    out.schema_evolution_chain = viewRoots.schema_evolution_chain;
  }
  return out;
}

// ── Commit DAG Store & Validator ─────────────────────────────────────────────

export class CommitDagStore {
  readonly blocks = new Map<string, Uint8Array>();
  readonly commits = new Map<string, LogicalCommit>();
  readonly schemas = new Map<string, SchemaDescriptor>();
  /** Maps childSchemaCid -> SchemaEvolutionStep[] (parent -> child edges). */
  readonly schemaEvolutionParents = new Map<string, SchemaEvolutionStep[]>();

  /** Register a content-addressed `SchemaDescriptor` under `:cid/ontology`. */
  registerSchema(desc: SchemaDescriptor): { cid: string; link: CidLink; normalized: SchemaDescriptor } {
    const { cid, link, raw, normalized } = encodeSchemaDescriptorBlock(desc);
    this.blocks.set(cid, raw);
    this.schemas.set(cid, normalized);
    return { cid, link, normalized };
  }

  /**
   * Record and structurally verify a schema evolution edge `parentSchemaCid -> childSchemaCid`.
   * If `declaredKind` is `'additive'` (default) and the structural diff is `'breaking'`,
   * fails closed with `:commit/incompatible-schema-evolution`.
   */
  registerSchemaEvolution(
    parentSchemaCid: string,
    childSchemaCid: string,
    declaredKind?: SchemaEvolutionKind,
  ): SchemaEvolutionStep {
    const parent = this.schemas.get(parentSchemaCid);
    const child = this.schemas.get(childSchemaCid);
    if (!parent || !child) {
      throw new SnapshotV2Error(
        ':commit/incompatible-schema-evolution',
        `unknown schema CID in evolution edge ${parentSchemaCid} -> ${childSchemaCid}`,
      );
    }
    const classified = classifySchemaEvolution(parent, child);
    const kind = declaredKind ?? classified.kind;
    if (kind === 'additive' && classified.kind === 'breaking') {
      throw new SnapshotV2Error(
        ':commit/incompatible-schema-evolution',
        `breaking schema change declared as additive (${classified.reasons.join('; ')})`,
      );
    }

    const wire = {
      schema: SCHEMA_EVOLUTION_STEP_V1,
      parent_schema_cid: new CidLink(parentSchemaCid, ':cid/ontology'),
      child_schema_cid: new CidLink(childSchemaCid, ':cid/ontology'),
      evolution_kind: kind,
      reasons: classified.reasons,
    };
    const { cid: stepCid, raw } = encodeDagCborBlock(wire);
    this.blocks.set(stepCid, raw);

    const step: SchemaEvolutionStep = {
      schema: SCHEMA_EVOLUTION_STEP_V1,
      parentSchemaCid,
      childSchemaCid,
      evolutionKind: kind,
      reasons: classified.reasons,
      stepCid,
    };
    let list = this.schemaEvolutionParents.get(childSchemaCid);
    if (!list) {
      list = [];
      this.schemaEvolutionParents.set(childSchemaCid, list);
    }
    if (!list.some((s) => s.parentSchemaCid === parentSchemaCid && s.evolutionKind === kind)) {
      list.push(step);
    }
    return step;
  }

  /**
   * Collect all ancestor schemas reachable strictly via `'additive'` evolution edges
   * (with shortest distance from `schemaCid`).
   */
  additiveAncestors(schemaCid: string): Map<string, number> {
    const dist = new Map<string, number>([[schemaCid, 0]]);
    const queue: Array<[string, number]> = [[schemaCid, 0]];
    while (queue.length > 0) {
      const [cur, d] = queue.shift()!;
      const edges = this.schemaEvolutionParents.get(cur) ?? [];
      for (const edge of edges) {
        if (edge.evolutionKind !== 'additive') continue;
        if (!dist.has(edge.parentSchemaCid)) {
          dist.set(edge.parentSchemaCid, d + 1);
          queue.push([edge.parentSchemaCid, d + 1]);
        }
      }
    }
    return dist;
  }

  /**
   * Deterministically merge schemas from concurrent branches if and only if they share a common
   * ancestor via strictly monotonic `'additive'` evolution steps and introduce no conflicting
   * definitions for the same class/property/relation.
   */
  mergeSchemas(schemaCids: readonly string[]): {
    mergedSchemaCid: string;
    mergedSchema: SchemaDescriptor;
    commonAncestorCid: string;
    evolutionChainCid: string;
  } {
    const unique = [...new Set(schemaCids)].sort(compareLexUtf8);
    if (unique.length === 0) {
      throw new SnapshotV2Error(':commit/incompatible-schema-evolution', 'no schemas provided to merge');
    }
    for (const cid of unique) {
      if (!this.schemas.has(cid)) {
        throw new SnapshotV2Error(':commit/incompatible-schema-evolution', `unregistered schema CID ${cid}`);
      }
    }
    if (unique.length === 1) {
      const only = unique[0];
      const chainBlock = encodeDagCborBlock({
        schema: 'kotoba.schema-evolution-chain/v1',
        ancestor: new CidLink(only, ':cid/ontology'),
        inputs: [new CidLink(only, ':cid/ontology')],
        merged: new CidLink(only, ':cid/ontology'),
      });
      this.blocks.set(chainBlock.cid, chainBlock.raw);
      return {
        mergedSchemaCid: only,
        mergedSchema: this.schemas.get(only)!,
        commonAncestorCid: only,
        evolutionChainCid: chainBlock.cid,
      };
    }

    // Find lowest common ancestor reachable strictly via additive steps from EVERY branch schema.
    const ancestorMaps = unique.map((cid) => this.additiveAncestors(cid));
    const candidates: Array<{ cid: string; totalDist: number }> = [];
    for (const [cand, d0] of ancestorMaps[0].entries()) {
      let ok = true;
      let sum = d0;
      for (let i = 1; i < ancestorMaps.length; i++) {
        const di = ancestorMaps[i].get(cand);
        if (di === undefined) {
          ok = false;
          break;
        }
        sum += di;
      }
      if (ok) candidates.push({ cid: cand, totalDist: sum });
    }
    if (candidates.length === 0) {
      throw new SnapshotV2Error(
        ':commit/incompatible-schema-evolution',
        `schemas [${unique.join(', ')}] have no common additive ancestor`,
      );
    }
    candidates.sort((a, b) => (a.totalDist !== b.totalDist ? a.totalDist - b.totalDist : compareLexUtf8(a.cid, b.cid)));
    const commonAncestorCid = candidates[0].cid;
    const baseSchema = this.schemas.get(commonAncestorCid)!;

    // Double-check every branch schema is structurally additive relative to the common ancestor.
    const branchSchemas = unique.map((cid) => this.schemas.get(cid)!);
    for (let i = 0; i < branchSchemas.length; i++) {
      const check = classifySchemaEvolution(baseSchema, branchSchemas[i]);
      if (check.kind !== 'additive') {
        throw new SnapshotV2Error(
          ':commit/incompatible-schema-evolution',
          `branch schema ${unique[i]} diverges breakingly from ancestor ${commonAncestorCid}: ${check.reasons.join('; ')}`,
        );
      }
    }

    // Deterministically merge classes, properties, and relations.
    const mergedClasses: Record<string, SchemaClassDescriptor> = {};
    for (const [cname, cdef] of Object.entries(baseSchema.classes)) {
      mergedClasses[cname] = {
        primaryKey: cdef.primaryKey,
        properties: { ...cdef.properties },
      };
    }

    for (const bSchema of branchSchemas) {
      for (const [cname, bClass] of Object.entries(bSchema.classes)) {
        const existing = mergedClasses[cname];
        if (!existing) {
          mergedClasses[cname] = {
            primaryKey: bClass.primaryKey,
            properties: { ...bClass.properties },
          };
          continue;
        }
        if (existing.primaryKey !== bClass.primaryKey) {
          throw new SnapshotV2Error(
            ':commit/incompatible-schema-evolution',
            `conflicting primaryKey added on class ${cname}: ${existing.primaryKey} vs ${bClass.primaryKey}`,
          );
        }
        for (const [pname, bProp] of Object.entries(bClass.properties)) {
          const eProp = existing.properties[pname];
          if (!eProp) {
            existing.properties[pname] = { ...bProp };
            continue;
          }
          if (
            eProp.type !== bProp.type ||
            eProp.cardinality !== bProp.cardinality ||
            eProp.precision !== bProp.precision ||
            eProp.scale !== bProp.scale ||
            eProp.dimension !== bProp.dimension
          ) {
            throw new SnapshotV2Error(
              ':commit/incompatible-schema-evolution',
              `conflicting property definition for ${cname}.${pname}: ${eProp.type}/${eProp.cardinality} vs ${bProp.type}/${bProp.cardinality}`,
            );
          }
          existing.properties[pname] = {
            ...eProp,
            optional: eProp.optional || bProp.optional,
            ...(eProp.indexed || bProp.indexed ? { indexed: true } : {}),
            ...(eProp.unique && bProp.unique ? { unique: true } : {}),
          };
        }
      }
    }

    const mergedRelations: Record<string, SchemaRelationDescriptor> = { ...(baseSchema.relations ?? {}) };
    for (const bSchema of branchSchemas) {
      for (const [rname, bRel] of Object.entries(bSchema.relations ?? {})) {
        const eRel = mergedRelations[rname];
        if (!eRel) {
          mergedRelations[rname] = { ...bRel };
        } else if (
          eRel.sourceType !== bRel.sourceType ||
          eRel.targetType !== bRel.targetType ||
          eRel.cardinality !== bRel.cardinality
        ) {
          throw new SnapshotV2Error(
            ':commit/incompatible-schema-evolution',
            `conflicting relation ${rname} added on concurrent branches`,
          );
        }
      }
    }

    const mergedDesc: SchemaDescriptor = {
      schema: SCHEMA_DESCRIPTOR_V1,
      id: baseSchema.id,
      classes: sortRecordKeys(
        Object.fromEntries(
          Object.entries(mergedClasses).map(([k, v]) => [k, { primaryKey: v.primaryKey, properties: sortRecordKeys(v.properties) }]),
        ),
      ),
      relations: sortRecordKeys(mergedRelations),
    };

    const { cid: mergedSchemaCid, normalized: mergedSchema } = this.registerSchema(mergedDesc);
    for (const bCid of unique) {
      if (bCid !== mergedSchemaCid) {
        this.registerSchemaEvolution(bCid, mergedSchemaCid, 'additive');
      }
    }

    const chainBlock = encodeDagCborBlock({
      schema: 'kotoba.schema-evolution-chain/v1',
      ancestor: new CidLink(commonAncestorCid, ':cid/ontology'),
      inputs: unique.map((c) => new CidLink(c, ':cid/ontology')),
      merged: new CidLink(mergedSchemaCid, ':cid/ontology'),
    });
    this.blocks.set(chainBlock.cid, chainBlock.raw);

    return {
      mergedSchemaCid,
      mergedSchema,
      commonAncestorCid,
      evolutionChainCid: chainBlock.cid,
    };
  }

  /** Create and verify a `kotobase.logical-commit/v1` (0 or 1 parent). */
  createCommitV1(options: CreateCommitV1Options = {}): { commitCid: string; commit: LogicalCommitV1; raw: Uint8Array } {
    const parents: CidLink[] = [];
    let expectedEpoch = 1n;
    if (options.parentCid) {
      const parent = this.commits.get(options.parentCid);
      if (!parent) {
        throw new SnapshotV2Error(':commit/missing-parent', `parent commit not found: ${options.parentCid}`);
      }
      parents.push(new CidLink(options.parentCid, ':cid/data-root'));
      expectedEpoch = parent.epoch + 1n;
    }

    const epoch = options.epoch !== undefined ? assertExactI64(options.epoch, 'commit epoch') : expectedEpoch;
    if (epoch < 1n || (parents.length === 1 && epoch !== expectedEpoch)) {
      throw new SnapshotV2Error(
        ':commit/invalid-epoch',
        `v1 commit epoch ${epoch.toString()} invalid (expected ${expectedEpoch.toString()})`,
      );
    }

    const wireRoots = buildViewRootsWire(options.viewRoots);
    const wirePayload: Record<string, unknown> = {
      schema: LOGICAL_COMMIT_V1_SCHEMA,
      parents,
      epoch,
      ...wireRoots,
      ...(options.author !== undefined ? { author: options.author } : {}),
      ...(options.timestamp !== undefined ? { timestamp: options.timestamp } : {}),
      ...(options.message !== undefined ? { message: options.message } : {}),
      ...(options.datoms !== undefined ? { datoms: options.datoms.map(encodeCommitDatomWire) } : {}),
    };

    const { cid: commitCid, raw } = encodeDagCborBlock(wirePayload);
    const commit: LogicalCommitV1 = {
      schema: LOGICAL_COMMIT_V1_SCHEMA,
      parents,
      epoch,
      ...(options.viewRoots ?? {}),
      ...(options.author !== undefined ? { author: options.author } : {}),
      ...(options.timestamp !== undefined ? { timestamp: options.timestamp } : {}),
      ...(options.message !== undefined ? { message: options.message } : {}),
      ...(options.datoms !== undefined ? { datoms: [...options.datoms] } : {}),
    };

    this.blocks.set(commitCid, raw);
    this.commits.set(commitCid, commit);
    return { commitCid, commit, raw };
  }

  /**
   * Ingest and strictly validate a raw DAG-CBOR commit block (`v1` or `v2`) from untrusted bytes.
   * Refuses forged epochs, unsorted/non-ASCII parents, fan-in > 16, missing parents, and cycles.
   */
  ingestVerifiedCommitBlock(commitCid: string, rawBytes: Uint8Array): LogicalCommit {
    verifyBlock(commitCid, rawBytes);
    const decoded = decodeCanonicalDagCbor<Record<string, unknown>>(rawBytes);
    if (!decoded || typeof decoded !== 'object') {
      throw new SnapshotV2Error(':commit/invalid-format', 'commit block must decode to DAG-CBOR map');
    }
    const schema = decoded.schema;
    if (schema !== LOGICAL_COMMIT_V1_SCHEMA && schema !== LOGICAL_COMMIT_V2_SCHEMA) {
      throw new SnapshotV2Error(':commit/invalid-format', `unsupported commit schema: ${String(schema)}`);
    }

    const rawParents = decoded.parents;
    if (!Array.isArray(rawParents)) {
      throw new SnapshotV2Error(':commit/invalid-format', 'commit parents must be an array of CidLink');
    }
    const parentLinks: CidLink[] = [];
    const parentCids: string[] = [];
    for (const p of rawParents) {
      if (!(p instanceof CidLink)) {
        throw new SnapshotV2Error(':commit/invalid-format', 'commit parent must be CidLink');
      }
      parentLinks.push(new CidLink(p.cid, ':cid/data-root'));
      parentCids.push(p.cid);
    }

    if (schema === LOGICAL_COMMIT_V1_SCHEMA) {
      if (parentCids.length > 1) {
        throw new SnapshotV2Error(':commit/fan-in-exceeded', `v1 commit allows at most 1 parent, got ${parentCids.length}`);
      }
    } else {
      if (parentCids.length > MAX_COMMIT_V2_PARENTS) {
        throw new SnapshotV2Error(
          ':commit/fan-in-exceeded',
          `v2 commit allows at most ${MAX_COMMIT_V2_PARENTS} parents, got ${parentCids.length}`,
        );
      }
      if (parentCids.length < 2) {
        throw new SnapshotV2Error(':commit/invalid-v2-parents', `v2 commit requires 2..16 parents, got ${parentCids.length}`);
      }
      assertStrictlyAscendingAsciiCids(parentCids);
      if (decoded.merge_policy !== KOTOBASE_MERGE_POLICY_V1) {
        throw new SnapshotV2Error(
          ':commit/unsupported-merge-policy',
          `unsupported merge_policy: ${String(decoded.merge_policy)}`,
        );
      }
    }

    // Cycle check: a commit cannot reference itself or any descendant that already references commitCid.
    for (const pCid of parentCids) {
      if (pCid === commitCid) {
        throw new SnapshotV2Error(':commit/cycle-detected', `self-referential commit cycle on ${commitCid}`);
      }
      if (!this.commits.has(pCid)) {
        throw new SnapshotV2Error(':commit/missing-parent', `parent commit missing: ${pCid}`);
      }
    }

    const epoch = decoded.epoch;
    if (typeof epoch !== 'bigint' || epoch < 1n) {
      throw new SnapshotV2Error(':commit/invalid-epoch', `invalid commit epoch: ${String(epoch)}`);
    }
    if (parentCids.length > 0) {
      let maxParentEpoch = 0n;
      for (const pCid of parentCids) {
        const pe = this.commits.get(pCid)!.epoch;
        if (pe > maxParentEpoch) maxParentEpoch = pe;
      }
      if (epoch !== maxParentEpoch + 1n) {
        throw new SnapshotV2Error(
          ':commit/invalid-epoch',
          `forged epoch ${epoch.toString()} != 1 + max(parent epochs) ${(maxParentEpoch + 1n).toString()}`,
        );
      }
    }

    const datoms = Array.isArray(decoded.datoms)
      ? decoded.datoms.map((item) => decodeCommitDatomWire(item as unknown[]))
      : undefined;

    const viewRoots: CommitViewRoots = {
      ...(decoded.oac_schema_cid instanceof CidLink
        ? { oac_schema_cid: new CidLink(decoded.oac_schema_cid.cid, ':cid/ontology') }
        : {}),
      ...(decoded.prolly_root instanceof CidLink
        ? { prolly_root: new CidLink(decoded.prolly_root.cid, ':cid/data-root') }
        : {}),
      ...(decoded.column_root instanceof CidLink
        ? { column_root: new CidLink(decoded.column_root.cid, ':cid/data-root') }
        : {}),
      ...(decoded.csr_root instanceof CidLink
        ? { csr_root: new CidLink(decoded.csr_root.cid, ':cid/data-root') }
        : {}),
      ...(decoded.snapshot_v2_manifest_cid instanceof CidLink
        ? { snapshot_v2_manifest_cid: new CidLink(decoded.snapshot_v2_manifest_cid.cid, ':cid/data-root') }
        : {}),
      ...(decoded.schema_evolution_chain instanceof CidLink
        ? { schema_evolution_chain: new CidLink(decoded.schema_evolution_chain.cid, ':cid/data-root') }
        : {}),
    };

    const commit: LogicalCommit =
      schema === LOGICAL_COMMIT_V1_SCHEMA
        ? {
            schema: LOGICAL_COMMIT_V1_SCHEMA,
            parents: parentLinks,
            epoch,
            ...viewRoots,
            ...(typeof decoded.author === 'string' ? { author: decoded.author } : {}),
            ...(typeof decoded.timestamp === 'string' ? { timestamp: decoded.timestamp } : {}),
            ...(typeof decoded.message === 'string' ? { message: decoded.message } : {}),
            ...(datoms !== undefined ? { datoms } : {}),
          }
        : {
            schema: LOGICAL_COMMIT_V2_SCHEMA,
            parents: parentLinks,
            epoch,
            merge_policy: KOTOBASE_MERGE_POLICY_V1,
            ...viewRoots,
            ...(typeof decoded.author === 'string' ? { author: decoded.author } : {}),
            ...(typeof decoded.timestamp === 'string' ? { timestamp: decoded.timestamp } : {}),
            ...(typeof decoded.message === 'string' ? { message: decoded.message } : {}),
            ...(datoms !== undefined ? { datoms } : {}),
          };

    this.blocks.set(commitCid, rawBytes.slice());
    this.commits.set(commitCid, commit);
    // Verify entire reachable DAG from commitCid is acyclic.
    this.assertAcyclic(commitCid);
    return commit;
  }

  /** Detect cycles in the commit DAG reachable from `headCid` (3-color DFS). */
  assertAcyclic(headCid: string): void {
    const color = new Map<string, 1 | 2>(); // 1=visiting, 2=done
    const visit = (cid: string): void => {
      const c = color.get(cid);
      if (c === 1) {
        throw new SnapshotV2Error(':commit/cycle-detected', `commit DAG cycle detected at ${cid}`);
      }
      if (c === 2) return;
      color.set(cid, 1);
      const commit = this.commits.get(cid);
      if (!commit) {
        throw new SnapshotV2Error(':commit/missing-parent', `missing commit in DAG: ${cid}`);
      }
      for (const p of commit.parents) {
        visit(p.cid);
      }
      color.set(cid, 2);
    };
    visit(headCid);
  }

  /** Collect all ancestor commit CIDs (including `headCid`) via BFS. */
  ancestorsOf(headCid: string): Set<string> {
    if (!this.commits.has(headCid)) {
      throw new SnapshotV2Error(':commit/missing-parent', `unknown commit ${headCid}`);
    }
    const seen = new Set<string>([headCid]);
    const queue = [headCid];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const commit = this.commits.get(cur);
      if (!commit) throw new SnapshotV2Error(':commit/missing-parent', `missing commit ${cur}`);
      for (const p of commit.parents) {
        if (!seen.has(p.cid)) {
          seen.add(p.cid);
          queue.push(p.cid);
        }
      }
    }
    return seen;
  }

  /**
   * Collect topological causal order of all commits reachable from `headCids`,
   * deterministically sorted by `(epoch asc, commitCid asc)`.
   */
  causalHistory(headCids: readonly string[]): Array<{ cid: string; commit: LogicalCommit }> {
    const seen = new Set<string>();
    for (const h of headCids) {
      this.assertAcyclic(h);
      for (const a of this.ancestorsOf(h)) seen.add(a);
    }
    const list = [...seen].map((cid) => ({ cid, commit: this.commits.get(cid)! }));
    list.sort((a, b) => {
      if (a.commit.epoch !== b.commit.epoch) return a.commit.epoch < b.commit.epoch ? -1 : 1;
      return compareLexUtf8(a.cid, b.cid);
    });
    return list;
  }

  /**
   * Deterministically merge 2..16 commits into a `kotobase.logical-commit/v2` (`kotobase.merge/v1`):
   *   - Validates parent count (2..16), printable-ASCII strictly ascending order, common ancestry,
   *     and monotonic additive schema evolution compatibility.
   *   - Resolves `:one` attributes via `(epoch, commitCid)` LWW.
   *   - Resolves `:many` attributes via causal set-union.
   */
  mergeCommits(parentCidsInput: readonly string[], options: MergeCommitsOptions = {}): MergeCommitsResult {
    if (parentCidsInput.length > MAX_COMMIT_V2_PARENTS) {
      throw new SnapshotV2Error(
        ':commit/fan-in-exceeded',
        `merge fan-in ${parentCidsInput.length} exceeds maximum ${MAX_COMMIT_V2_PARENTS}`,
      );
    }
    if (parentCidsInput.length < 2) {
      throw new SnapshotV2Error(
        ':commit/invalid-v2-parents',
        `v2 merge requires 2..${MAX_COMMIT_V2_PARENTS} parent commits, got ${parentCidsInput.length}`,
      );
    }

    const parentCids = options.autoSortParents
      ? [...new Set(parentCidsInput)].sort(compareLexUtf8)
      : [...parentCidsInput];

    if (parentCids.length < 2) {
      throw new SnapshotV2Error(':commit/unsorted-parents', 'duplicate parent CIDs in merge');
    }
    assertStrictlyAscendingAsciiCids(parentCids);

    // Ensure every parent exists and DAG is acyclic.
    const parentCommits: LogicalCommit[] = [];
    for (const pCid of parentCids) {
      const pc = this.commits.get(pCid);
      if (!pc) {
        throw new SnapshotV2Error(':commit/missing-parent', `parent commit not found: ${pCid}`);
      }
      this.assertAcyclic(pCid);
      parentCommits.push(pc);
    }

    // Verify common commit ancestry (refuse unrelated histories fail-closed).
    const ancestorSets = parentCids.map((cid) => this.ancestorsOf(cid));
    let hasCommonAncestor = false;
    for (const cand of ancestorSets[0]) {
      if (ancestorSets.every((s) => s.has(cand))) {
        hasCommonAncestor = true;
        break;
      }
    }
    if (!hasCommonAncestor) {
      throw new SnapshotV2Error(
        ':commit/unrelated-histories',
        `cannot merge commits with no common ancestor: [${parentCids.join(', ')}]`,
      );
    }

    // Verify & merge schemas via monotonic additive schema evolution chain.
    const parentSchemaCids = parentCommits
      .map((c) => c.oac_schema_cid?.cid)
      .filter((cid): cid is string => cid !== undefined);
    let mergedSchemaCid: string | undefined;
    let mergedSchema: SchemaDescriptor | undefined;
    let evolutionChainCid: string | undefined;

    if (parentSchemaCids.length > 0) {
      if (parentSchemaCids.length !== parentCommits.length) {
        throw new SnapshotV2Error(
          ':commit/incompatible-schema-evolution',
          'cannot merge commits where some branches omit oac_schema_cid',
        );
      }
      const uniqueSchemas = [...new Set(parentSchemaCids)];
      if (uniqueSchemas.length === 1) {
        mergedSchemaCid = uniqueSchemas[0];
        mergedSchema = this.schemas.get(mergedSchemaCid);
      } else {
        const merged = this.mergeSchemas(uniqueSchemas);
        mergedSchemaCid = merged.mergedSchemaCid;
        mergedSchema = merged.mergedSchema;
        evolutionChainCid = merged.evolutionChainCid;
      }
    }

    // Deterministic Datom conflict resolution (`kotobase.merge/v1`):
    // Replay causal history ordered by (epoch, commitCid).
    const history = this.causalHistory(parentCids);

    interface ProvenanceDatom {
      datom: CommitDatom;
      epoch: bigint;
      commitCid: string;
    }

    const oneState = new Map<string, ProvenanceDatom>();
    const oneBranchEvents = new Map<string, Set<string>>();
    const manyState = new Map<string, ProvenanceDatom>();

    for (const { cid, commit } of history) {
      if (!commit.datoms) continue;
      for (const d of commit.datoms) {
        if (d.cardinality === ':one') {
          const key = `${d.e}\0${d.a}`;
          let seenCommits = oneBranchEvents.get(key);
          if (!seenCommits) {
            seenCommits = new Set();
            oneBranchEvents.set(key, seenCommits);
          }
          seenCommits.add(cid);
          const prev = oneState.get(key);
          if (
            !prev ||
            commit.epoch > prev.epoch ||
            (commit.epoch === prev.epoch && compareLexUtf8(cid, prev.commitCid) >= 0)
          ) {
            oneState.set(key, { datom: d, epoch: commit.epoch, commitCid: cid });
          }
        } else {
          // :many cardinality -> deterministic per-value causal set-union
          const valKey = canonicalValueKey(d.v);
          const key = `${d.e}\0${d.a}\0${valKey}`;
          const prev = manyState.get(key);
          if (
            !prev ||
            commit.epoch > prev.epoch ||
            (commit.epoch === prev.epoch && compareLexUtf8(cid, prev.commitCid) >= 0)
          ) {
            manyState.set(key, { datom: d, epoch: commit.epoch, commitCid: cid });
          }
        }
      }
    }

    // Record conflicts where distinct branches wrote competing `:one` values.
    const conflicts: MergeConflictRecord[] = [];
    for (const [key, winner] of oneState.entries()) {
      const writers = oneBranchEvents.get(key)!;
      if (writers.size > 1) {
        conflicts.push({
          entity: winner.datom.e,
          attribute: winner.datom.a,
          cardinality: ':one',
          winnerCommitCid: winner.commitCid,
          winnerEpoch: winner.epoch,
          resolution: 'lww-epoch-cid',
        });
      }
    }

    // Assemble deterministic sorted active merged datoms.
    const mergedDatoms: CommitDatom[] = [];
    for (const entry of oneState.values()) {
      if (entry.datom.added) mergedDatoms.push(entry.datom);
    }
    for (const entry of manyState.values()) {
      if (entry.datom.added) mergedDatoms.push(entry.datom);
    }
    mergedDatoms.sort((a, b) => {
      const ce = compareLexUtf8(a.e, b.e);
      if (ce !== 0) return ce;
      const ca = compareLexUtf8(a.a, b.a);
      if (ca !== 0) return ca;
      return compareLexUtf8(canonicalValueKey(a.v), canonicalValueKey(b.v));
    });

    let maxParentEpoch = 0n;
    for (const pc of parentCommits) {
      if (pc.epoch > maxParentEpoch) maxParentEpoch = pc.epoch;
    }
    const nextEpoch = maxParentEpoch + 1n;
    const parentLinks = parentCids.map((cid) => new CidLink(cid, ':cid/data-root'));

    const viewRoots: CommitViewRoots = {
      ...(options.viewRoots ?? {}),
      ...(mergedSchemaCid ? { oac_schema_cid: new CidLink(mergedSchemaCid, ':cid/ontology') } : {}),
      ...(evolutionChainCid ? { schema_evolution_chain: new CidLink(evolutionChainCid, ':cid/data-root') } : {}),
    };

    const wirePayload: Record<string, unknown> = {
      schema: LOGICAL_COMMIT_V2_SCHEMA,
      parents: parentLinks,
      epoch: nextEpoch,
      merge_policy: KOTOBASE_MERGE_POLICY_V1,
      ...buildViewRootsWire(viewRoots),
      ...(options.author !== undefined ? { author: options.author } : {}),
      ...(options.timestamp !== undefined ? { timestamp: options.timestamp } : {}),
      ...(options.message !== undefined ? { message: options.message } : {}),
      datoms: mergedDatoms.map(encodeCommitDatomWire),
    };

    const { cid: commitCid, raw } = encodeDagCborBlock(wirePayload);
    const commit: LogicalCommitV2 = {
      schema: LOGICAL_COMMIT_V2_SCHEMA,
      parents: parentLinks,
      epoch: nextEpoch,
      merge_policy: KOTOBASE_MERGE_POLICY_V1,
      ...viewRoots,
      ...(options.author !== undefined ? { author: options.author } : {}),
      ...(options.timestamp !== undefined ? { timestamp: options.timestamp } : {}),
      ...(options.message !== undefined ? { message: options.message } : {}),
      datoms: mergedDatoms,
    };

    this.blocks.set(commitCid, raw);
    this.commits.set(commitCid, commit);

    return {
      commitCid,
      commit,
      ...(mergedSchemaCid ? { mergedSchemaCid } : {}),
      ...(mergedSchema ? { mergedSchema } : {}),
      mergedDatoms,
      conflicts,
    };
  }
}

/** Standalone helper matching the task specification's `mergeCommits` API. */
export function mergeCommits(
  store: CommitDagStore,
  parentCids: readonly string[],
  options: MergeCommitsOptions = {},
): MergeCommitsResult {
  return store.mergeCommits(parentCids, options);
}
