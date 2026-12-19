// Pure TypeScript Ayatori datom `[e, a, v]` materializer & Datalog query index
// mirroring `kotoba-lang/kotoba` `lib/kotoba.ayatori/src/ayatori/foundry.cljk`
// (`AWAI-4438`).
//
// Strictly ZERO `node:*` imports — 100% runtime-neutral for Node 22/24 and
// Cloudflare `workerd`.
//
// Security invariant: `visibleFn` redacts facts BEFORE both positive pattern
// matches and `(not ...)` negation checks so callers can never infer hidden or
// other-owner transactions via absence.

import { SnapshotV2Error, cidToBytes } from '../snapshot-v2/codec.mts';
import {
  FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA,
  FOUNDRY_DATASET_SCHEMA_VERSION_SCHEMA,
  FOUNDRY_DATASET_SCOPE_HEAD_SCHEMA,
  FOUNDRY_DATASET_TRANSACTION_SCHEMA,
  FOUNDRY_PUBLICATION_REVISION_SCHEMA,
  FOUNDRY_SCENARIO_HISTORY_ENTRY_SCHEMA,
  FOUNDRY_SCENARIO_REVISION_SCHEMA,
  FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA,
  childCidsOfFoundryNode,
  decodeFoundryIpldBlock,
  type FoundryIpldNode,
  type IpldBlockStore,
} from './ipld-commits.mts';

export type DatomScalar = string | number | boolean | null;
export type FoundryDatom = readonly [e: string, a: string, v: DatomScalar];

export interface DatomVisibilityContext {
  readonly nodeCid: string;
  readonly schema: string;
  readonly scopeKey: string;
  readonly owner?: string;
  readonly branch?: string;
}

export type DatomVisibleFn = (datom: FoundryDatom, context: DatomVisibilityContext) => boolean;

export type PatternClause = readonly [e: DatomScalar, a: DatomScalar, v: DatomScalar];
export type NotClauseObject = { readonly not: readonly PatternClause[] };
export type NotClauseTuple = readonly ['not', ...PatternClause[]];
export type NotClause = NotClauseObject | NotClauseTuple;
export type QueryClause = PatternClause | NotClause;

export interface QueryDatomsOptions {
  /** Additional per-query visibility filter applied BEFORE both positive matches and `not` checks. */
  readonly visibleFn?: (datom: FoundryDatom) => boolean;
  readonly limit?: number;
}

export type QueryBindingRow = Readonly<Record<string, DatomScalar>>;

export interface MaterializeFoundryResult {
  readonly datoms: readonly FoundryDatom[];
  readonly index: AyatoriFoundryIndex;
  readonly visitedCids: readonly string[];
  readonly nodeCount: number;
}

// ── Deterministic Ordering & Encoding Helpers ────────────────────────────────

function scalarRank(v: DatomScalar): number {
  if (v === null) return 0;
  if (typeof v === 'boolean') return 1;
  if (typeof v === 'number') return 2;
  return 3;
}

function compareScalars(a: DatomScalar, b: DatomScalar): number {
  const ra = scalarRank(a);
  const rb = scalarRank(b);
  if (ra !== rb) return ra - rb;
  if (a === b) return 0;
  if (typeof a === 'boolean' && typeof b === 'boolean') return a ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function compareDatoms(left: FoundryDatom, right: FoundryDatom): number {
  if (left[0] !== right[0]) return left[0] < right[0] ? -1 : 1;
  if (left[1] !== right[1]) return left[1] < right[1] ? -1 : 1;
  return compareScalars(left[2], right[2]);
}

function scalarKey(v: DatomScalar): string {
  if (v === null) return 'n:';
  if (typeof v === 'boolean') return v ? 'b:1' : 'b:0';
  if (typeof v === 'number') return `d:${Object.is(v, -0) ? '0' : String(v)}`;
  return `s:${v}`;
}

function datomKey(d: FoundryDatom): string {
  return `${d[0]}\0${d[1]}\0${scalarKey(d[2])}`;
}

function isLogicVar(term: DatomScalar): term is string {
  return typeof term === 'string' && term.length > 1 && term.startsWith('?');
}

function isWildcard(term: DatomScalar): boolean {
  return term === '_';
}

function isNotClause(clause: QueryClause): clause is NotClause {
  if (Array.isArray(clause)) {
    return clause.length >= 2 && clause[0] === 'not';
  }
  return typeof clause === 'object' && clause !== null && 'not' in clause;
}

function unwrapNotClauses(clause: NotClause): readonly PatternClause[] {
  if (Array.isArray(clause)) {
    return clause.slice(1) as readonly PatternClause[];
  }
  return (clause as NotClauseObject).not;
}

// ── Node-to-Datom Projection ─────────────────────────────────────────────────

function emitNodeDatoms(cid: string, node: FoundryIpldNode): {
  readonly context: DatomVisibilityContext;
  readonly datoms: FoundryDatom[];
} {
  const datoms: FoundryDatom[] = [];
  const add = (a: string, v: DatomScalar | undefined) => {
    if (v !== undefined) datoms.push([cid, a, v]);
  };

  switch (node.schema) {
    case FOUNDRY_SCENARIO_REVISION_SCHEMA:
      add(':foundry.scenario/schema', node.schema);
      add(':foundry.scenario/scope-key', node.scopeKey);
      add(':foundry.scenario/revision', node.revision);
      add(':foundry.scenario/envelope', node.envelope);
      add(':foundry.scenario/expires-at', node.expiresAt);
      add(':foundry.scenario/epoch', node.epoch);
      add(':foundry.scenario/committed-at', node.committedAt);
      if (node.parentCid !== null) add(':foundry.scenario/parent', node.parentCid);
      if (node.publicationCid !== null) add(':foundry.scenario/publication', node.publicationCid);
      return {
        context: { nodeCid: cid, schema: node.schema, scopeKey: node.scopeKey },
        datoms,
      };

    case FOUNDRY_PUBLICATION_REVISION_SCHEMA:
      add(':foundry.publication/schema', node.schema);
      add(':foundry.publication/scope-key', node.scopeKey);
      add(':foundry.publication/revision', node.revision);
      add(':foundry.publication/basis-cid', node.basisCid);
      add(':foundry.publication/parent-basis-cid', node.parentBasisCid);
      add(':foundry.publication/epoch', node.epoch);
      add(':foundry.publication/committed-at', node.committedAt);
      if (node.parentCid !== null) add(':foundry.publication/parent', node.parentCid);
      if (node.mainRevisionCid !== null) add(':foundry.publication/main-revision', node.mainRevisionCid);
      return {
        context: { nodeCid: cid, schema: node.schema, scopeKey: node.scopeKey },
        datoms,
      };

    case FOUNDRY_SCENARIO_HISTORY_ENTRY_SCHEMA:
      add(':foundry.scenario.history/schema', node.schema);
      add(':foundry.scenario.history/scope-key', node.scopeKey);
      add(':foundry.scenario.history/revision', node.revision);
      add(':foundry.scenario.history/envelope', node.envelope);
      add(':foundry.scenario.history/index', node.index);
      add(':foundry.scenario.history/recorded-at', node.recordedAt);
      return {
        context: { nodeCid: cid, schema: node.schema, scopeKey: node.scopeKey },
        datoms,
      };

    case FOUNDRY_DATASET_TRANSACTION_SCHEMA:
      add(':foundry.dataset.tx/schema', node.schema);
      add(':foundry.dataset.tx/scope-key', node.scopeKey);
      add(':foundry.dataset.tx/rid', node.transactionRid);
      add(':foundry.dataset.tx/branch', node.branch);
      add(':foundry.dataset.tx/owner', node.owner);
      add(':foundry.dataset.tx/type', node.transactionType);
      add(':foundry.dataset.tx/status', node.status);
      add(':foundry.dataset.tx/created-time', node.createdTime);
      add(':foundry.dataset.tx/closed-time', node.closedTime);
      if (node.predecessor) {
        add(':foundry.dataset.tx/parent-tx-rid', node.predecessor.parentTransactionRid);
        if (node.predecessor.anchor) {
          add(':foundry.dataset.tx/anchor-tx-rid', node.predecessor.anchor.transactionRid);
          add(':foundry.dataset.tx/anchor-basis-cid', node.predecessor.anchor.basisCid);
          add(':foundry.dataset.tx/anchor-table', node.predecessor.anchor.table);
        } else if (node.predecessor.table !== undefined) {
          add(':foundry.dataset.tx/anchor-table', node.predecessor.table);
        }
      }
      if (node.draft) {
        add(':foundry.dataset.tx/draft-basis-cid', node.draft.basisCid);
      }
      add(':foundry.dataset.tx/epoch', node.epoch);
      add(':foundry.dataset.tx/recorded-at', node.recordedAt);
      if (node.parentCid !== null) add(':foundry.dataset.tx/parent', node.parentCid);
      return {
        context: {
          nodeCid: cid,
          schema: node.schema,
          scopeKey: node.scopeKey,
          owner: node.owner,
          branch: node.branch,
        },
        datoms,
      };

    case FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA:
      add(':foundry.dataset.branch/schema', node.schema);
      add(':foundry.dataset.branch/scope-key', node.scopeKey);
      add(':foundry.dataset.branch/name', node.branch);
      add(':foundry.dataset.branch/head-tx-rid', node.headTransactionRid);
      add(':foundry.dataset.branch/tx-cid', node.transactionCid);
      add(':foundry.dataset.branch/basis-cid', node.basisCid);
      add(':foundry.dataset.branch/parent-tx-rid', node.parentTransactionRid);
      if (node.anchor) {
        add(':foundry.dataset.branch/anchor-tx-rid', node.anchor.transactionRid);
        add(':foundry.dataset.branch/anchor-basis-cid', node.anchor.basisCid);
        add(':foundry.dataset.branch/anchor-table', node.anchor.table);
      } else if (node.table !== undefined) {
        add(':foundry.dataset.branch/anchor-table', node.table);
      }
      add(':foundry.dataset.branch/epoch', node.epoch);
      add(':foundry.dataset.branch/committed-at', node.committedAt);
      if (node.parentCid !== null) add(':foundry.dataset.branch/parent', node.parentCid);
      return {
        context: { nodeCid: cid, schema: node.schema, scopeKey: node.scopeKey, branch: node.branch },
        datoms,
      };

    case FOUNDRY_DATASET_SCHEMA_VERSION_SCHEMA:
      add(':foundry.dataset.schema/schema', node.schema);
      add(':foundry.dataset.schema/scope-key', node.scopeKey);
      add(':foundry.dataset.schema/view', node.view);
      add(':foundry.dataset.schema/version-id', node.versionId);
      add(':foundry.dataset.schema/envelope', node.envelope);
      add(':foundry.dataset.schema/branch', node.branch);
      add(':foundry.dataset.schema/tx-rid', node.transactionRid);
      add(':foundry.dataset.schema/epoch', node.epoch);
      add(':foundry.dataset.schema/recorded-at', node.recordedAt);
      if (node.parentCid !== null) add(':foundry.dataset.schema/parent', node.parentCid);
      return {
        context: {
          nodeCid: cid,
          schema: node.schema,
          scopeKey: node.scopeKey,
          ...(node.branch !== undefined ? { branch: node.branch } : {}),
        },
        datoms,
      };

    case FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA:
    case FOUNDRY_DATASET_SCOPE_HEAD_SCHEMA:
      // Scope-head nodes are DAG traversal containers; they do not emit entity datoms themselves.
      return {
        context: { nodeCid: cid, schema: node.schema, scopeKey: node.scopeKey },
        datoms,
      };
  }
}

// ── AyatoriFoundryIndex (Indexed EAV / AEV / AVET / VAET + Safe Datalog) ─────

export class AyatoriFoundryIndex {
  readonly datoms: readonly FoundryDatom[];
  private readonly byEntityMap = new Map<string, Map<string, DatomScalar[]>>();
  private readonly byPredMap = new Map<string, FoundryDatom[]>();
  private readonly byPredValMap = new Map<string, FoundryDatom[]>();
  private readonly byRefValMap = new Map<string, FoundryDatom[]>();

  constructor(datoms: readonly FoundryDatom[]) {
    const dedup = new Map<string, FoundryDatom>();
    for (const d of datoms) {
      dedup.set(datomKey(d), [d[0], d[1], d[2]] as const);
    }
    const sorted = [...dedup.values()].sort(compareDatoms);
    this.datoms = Object.freeze(sorted);

    for (const d of sorted) {
      const [e, a, v] = d;

      let attrs = this.byEntityMap.get(e);
      if (!attrs) {
        attrs = new Map();
        this.byEntityMap.set(e, attrs);
      }
      let vals = attrs.get(a);
      if (!vals) {
        vals = [];
        attrs.set(a, vals);
      }
      vals.push(v);

      let pList = this.byPredMap.get(a);
      if (!pList) {
        pList = [];
        this.byPredMap.set(a, pList);
      }
      pList.push(d);

      const pvKey = `${a}\0${scalarKey(v)}`;
      let pvList = this.byPredValMap.get(pvKey);
      if (!pvList) {
        pvList = [];
        this.byPredValMap.set(pvKey, pvList);
      }
      pvList.push(d);

      if (typeof v === 'string') {
        let refList = this.byRefValMap.get(v);
        if (!refList) {
          refList = [];
          this.byRefValMap.set(v, refList);
        }
        refList.push(d);
      }
    }
  }

  /** Return all visible attributes and their values for entity `e`. */
  entityAttrs(e: string): Readonly<Record<string, readonly DatomScalar[]>> {
    const attrs = this.byEntityMap.get(e);
    if (!attrs) return Object.freeze({});
    const out: Record<string, readonly DatomScalar[]> = {};
    for (const [k, vals] of attrs.entries()) {
      out[k] = Object.freeze([...vals]);
    }
    return Object.freeze(out);
  }

  /** Return all visible datoms matching predicate `a`. */
  byPredicate(a: string): readonly FoundryDatom[] {
    return this.byPredMap.get(a) ?? [];
  }

  /** Return all visible datoms matching `(a, v)`. */
  byPredicateValue(a: string, v: DatomScalar): readonly FoundryDatom[] {
    return this.byPredValMap.get(`${a}\0${scalarKey(v)}`) ?? [];
  }

  /** Return all visible datoms whose string value references `targetCidOrRid`. */
  refsTo(targetCidOrRid: string): readonly FoundryDatom[] {
    return this.byRefValMap.get(targetCidOrRid) ?? [];
  }

  /**
   * Evaluate a Datalog query (`find`, `where`) with pattern variables (`?x`),
   * wildcards (`_`), multi-clause joins, and safe `not` clauses.
   *
   * Redaction guarantee: any `opts.visibleFn` filter is applied BEFORE both
   * positive matches and `not` checks (on top of the materializer's `visibleFn`).
   */
  queryDatoms(
    find: readonly string[],
    where: readonly QueryClause[],
    opts: QueryDatomsOptions = {},
  ): QueryBindingRow[] {
    for (const v of find) {
      if (!isLogicVar(v)) {
        throw new SnapshotV2Error(':ayatori.query/invalid-find', `find variable must start with '?': ${String(v)}`);
      }
    }

    // Build a visibility-filtered index first if per-query visibleFn is supplied,
    // ensuring both positive and `not` clauses see strictly the same redacted view.
    const activeIndex = opts.visibleFn ? new AyatoriFoundryIndex(this.datoms.filter(opts.visibleFn)) : this;

    const positive: PatternClause[] = [];
    const negations: Array<readonly PatternClause[]> = [];
    const boundByPositive = new Set<string>();

    for (const clause of where) {
      if (isNotClause(clause)) {
        const inner = unwrapNotClauses(clause);
        if (inner.length === 0) {
          throw new SnapshotV2Error(':ayatori.query/invalid-not', 'not clause must contain at least one pattern');
        }
        negations.push(inner);
      } else {
        if (!Array.isArray(clause) || clause.length !== 3) {
          throw new SnapshotV2Error(':ayatori.query/invalid-clause', 'pattern clause must be a 3-tuple [e, a, v]');
        }
        positive.push(clause);
        for (const term of clause) {
          if (isLogicVar(term)) boundByPositive.add(term);
        }
      }
    }

    for (const v of find) {
      if (!boundByPositive.has(v)) {
        throw new SnapshotV2Error(
          ':ayatori.query/unbound-variable',
          `find variable ${v} is not bound by any positive where clause`,
        );
      }
    }

    // Evaluate positive clauses via indexed join.
    let envs: Array<Map<string, DatomScalar>> = [new Map()];
    for (const clause of positive) {
      envs = activeIndex.joinClause(envs, clause);
      if (envs.length === 0) return [];
    }

    // Evaluate each `not` clause strictly against the same visible `activeIndex`.
    for (const innerClauses of negations) {
      envs = envs.filter((env) => !activeIndex.matchesConjunction(env, innerClauses));
      if (envs.length === 0) return [];
    }

    // Project `find`, deduplicate, and sort deterministically.
    const seenRows = new Set<string>();
    const rows: Array<Record<string, DatomScalar>> = [];
    for (const env of envs) {
      const row: Record<string, DatomScalar> = {};
      const keyParts: string[] = [];
      for (const v of find) {
        const val = env.get(v)!;
        row[v] = val;
        keyParts.push(scalarKey(val));
      }
      const rowKey = keyParts.join('\0');
      if (!seenRows.has(rowKey)) {
        seenRows.add(rowKey);
        rows.push(row);
      }
    }

    rows.sort((left, right) => {
      for (const v of find) {
        const cmp = compareScalars(left[v], right[v]);
        if (cmp !== 0) return cmp;
      }
      return 0;
    });

    if (opts.limit !== undefined && opts.limit >= 0 && rows.length > opts.limit) {
      return rows.slice(0, opts.limit);
    }
    return rows;
  }

  private candidatesForPattern(
    eTerm: DatomScalar,
    aTerm: DatomScalar,
    vTerm: DatomScalar,
  ): readonly FoundryDatom[] {
    const aBound = typeof aTerm === 'string' && !isLogicVar(aTerm) && !isWildcard(aTerm);
    const vBound = !(typeof vTerm === 'string' && (isLogicVar(vTerm) || isWildcard(vTerm)));
    const eBound = typeof eTerm === 'string' && !isLogicVar(eTerm) && !isWildcard(eTerm);

    if (aBound && vBound) {
      return this.byPredicateValue(aTerm, vTerm);
    }
    if (aBound) {
      return this.byPredicate(aTerm);
    }
    if (vBound && typeof vTerm === 'string') {
      return this.refsTo(vTerm);
    }
    if (eBound) {
      const attrs = this.byEntityMap.get(eTerm);
      if (!attrs) return [];
      const out: FoundryDatom[] = [];
      for (const [a, vals] of attrs.entries()) {
        for (const v of vals) out.push([eTerm, a, v]);
      }
      return out;
    }
    return this.datoms;
  }

  private joinClause(
    envs: readonly Map<string, DatomScalar>[],
    clause: PatternClause,
  ): Array<Map<string, DatomScalar>> {
    const [pe, pa, pv] = clause;
    const next: Array<Map<string, DatomScalar>> = [];

    for (const env of envs) {
      const resolvedE = isLogicVar(pe) && env.has(pe) ? env.get(pe)! : pe;
      const resolvedA = isLogicVar(pa) && env.has(pa) ? env.get(pa)! : pa;
      const resolvedV = isLogicVar(pv) && env.has(pv) ? env.get(pv)! : pv;
      const candidates = this.candidatesForPattern(resolvedE, resolvedA, resolvedV);

      for (const datom of candidates) {
        const bound = matchDatomAgainstClause(datom, [resolvedE, resolvedA, resolvedV], env);
        if (bound !== null) {
          next.push(bound);
        }
      }
    }
    return next;
  }

  private matchesConjunction(
    baseEnv: Map<string, DatomScalar>,
    clauses: readonly PatternClause[],
  ): boolean {
    let innerEnvs: Array<Map<string, DatomScalar>> = [new Map(baseEnv)];
    for (const clause of clauses) {
      innerEnvs = this.joinClause(innerEnvs, clause);
      if (innerEnvs.length === 0) return false;
    }
    return innerEnvs.length > 0;
  }
}

function matchDatomAgainstClause(
  datom: FoundryDatom,
  resolvedClause: readonly [DatomScalar, DatomScalar, DatomScalar],
  baseEnv: Map<string, DatomScalar>,
): Map<string, DatomScalar> | null {
  let extended: Map<string, DatomScalar> | null = null;

  for (let i = 0; i < 3; i++) {
    const term = resolvedClause[i];
    const actual = datom[i];
    if (isWildcard(term)) continue;
    if (isLogicVar(term)) {
      const existing = extended ? extended.get(term) : baseEnv.get(term);
      if (existing !== undefined) {
        if (!Object.is(existing, actual)) return null;
      } else {
        if (!extended) extended = new Map(baseEnv);
        extended.set(term, actual);
      }
    } else if (!Object.is(term, actual)) {
      return null;
    }
  }

  return extended ?? new Map(baseEnv);
}

// ── DAG Materializer ─────────────────────────────────────────────────────────

/**
 * Walk and cryptographically verify (`verifyBlock`) IPLD Foundry Scenario,
 * Publication, Dataset Transaction, Branch Head, and Schema Version DAG nodes
 * reachable from `rootCids`, emitting normalized sorted Ayatori datoms and an
 * indexed `AyatoriFoundryIndex`.
 *
 * When `visibleFn` is provided, redacted datoms are dropped BEFORE indexing so
 * neither positive joins nor `not` clauses can observe or infer hidden facts.
 */
export async function materializeFoundryDatoms(
  store: IpldBlockStore,
  rootCids: readonly string[],
  visibleFn?: DatomVisibleFn,
): Promise<MaterializeFoundryResult> {
  const visited = new Set<string>();
  const visitedOrder: string[] = [];
  const queue: string[] = [];

  for (const root of rootCids) {
    cidToBytes(root);
    queue.push(root);
  }

  const emitted: FoundryDatom[] = [];
  let nodeCount = 0;

  while (queue.length > 0) {
    const cid = queue.shift()!;
    if (visited.has(cid)) continue;
    visited.add(cid);
    visitedOrder.push(cid);

    const raw = await store.get(cid);
    if (raw === null) {
      throw new SnapshotV2Error(':block/missing', `IPLD block missing during materialization: ${cid}`);
    }
    // `decodeFoundryIpldBlock` calls `verifyBlock(cid, raw)` fail-closed.
    const node = decodeFoundryIpldBlock(cid, raw);
    nodeCount += 1;

    const { context, datoms } = emitNodeDatoms(cid, node);
    for (const datom of datoms) {
      if (!visibleFn || visibleFn(datom, context)) {
        emitted.push(datom);
      }
    }

    for (const childCid of childCidsOfFoundryNode(node)) {
      if (!visited.has(childCid)) {
        queue.push(childCid);
      }
    }
  }

  const index = new AyatoriFoundryIndex(emitted);
  return {
    datoms: index.datoms,
    index,
    visitedCids: Object.freeze(visitedOrder),
    nodeCount,
  };
}
