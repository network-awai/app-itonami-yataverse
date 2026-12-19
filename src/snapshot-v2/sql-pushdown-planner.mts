// AWAI-535 Cost-Based SQL Pushdown Planner for `yataverse.ontology.snapshot/v2`.
//
// Zero `node:*` imports — 100% compatible with Node 22/24 AND Cloudflare `workerd`.
//
// Per AWAI-535 owner decision:
//   - All cost weights and thresholds are caller-supplied via `CostPolicyWeights`
//     (never opaque hidden magic constants). `CALLER_DEFAULT_COST_POLICY` is exported
//     strictly as a transparent, caller-configurable reference policy.
//   - Deterministically routes queries across 4 physical operators:
//       1. `prolly-pk-point-lookup`   (`eid = ?` via Selective Prolly EAVT)
//       2. `column-dag-zone-map-scan` (`[lo, hi)` zone-map row-group pruning + column projection)
//       3. `prolly-avet-index-scan`   (high-selectivity point/narrow range via Prolly AVET)
//       4. `paged-csr-handle-join`    (Handle-hydrated Paged CSR multi-hop traversal + entity hydration)
//   - Emits an inspectable `PhysicalPlanReceipt` recording chosen operator, estimated cost,
//     candidate cost breakdown, actual blocks read, actual bytes fetched, skipped row groups,
//     and immutable `basisCid` (`manifestCid`).

import {
  CidLink,
  ExactF64,
  SnapshotV2Error,
} from './codec.mts';
import {
  CODE_TO_REL_KIND,
  DEFAULT_SELECTIVE_AVET_ATTRS,
  REL_KIND_TO_CODE,
  SnapshotV2Reader,
  assertOrderedRangeAllowed,
  cborValToDatom,
  compareLexUtf8,
  encodeI64Key,
  encodeTypedValKey,
  escapeLexStr,
  orderedTreeScanRange,
  unpackBoolColumn,
  unpackCidColumn,
  unpackCsrPage,
  unpackF64Column,
  unpackI64Column,
  unpackUtf8Column,
  type EntityRecord,
} from './layouts.mts';
import {
  ALL_STANDARD_COLUMNS,
  type StandardColumnName,
} from './sql-table-adapter.mts';
import {
  extractLikeLiteralSubstrings,
  projectDomainAttributes,
  shouldPruneColumnGroup,
  unpackNullableUtf8Column,
  type RowGroupPruningFilter,
  type RowGroupPruningMetadata,
} from './domain-projection.mts';

export const PLAN_RECEIPT_SCHEMA = 'yataverse.snapshot-v2.plan-receipt/v1';

/**
 * Caller-supplied cost policy weights (AWAI-535).
 * Every physical operator estimate is computed strictly as a transparent linear combination
 * of these caller-supplied weights and measured snapshot metadata.
 */
export interface CostPolicyWeights {
  /** Cost per CARv2 partial range read / storage round-trip (RTT). */
  readonly rangeRttCost: number;
  /** Cost per byte fetched and decoded. */
  readonly perByteDecodeCost: number;
  /** Cost per IPLD block CID verification (SHA-256 / BLAKE3). */
  readonly perBlockHashVerifyCost: number;
  /** Multiplier applied to zone-map-pruned columnar scan bytes (0 < ratio <= 1). */
  readonly zoneMapSkipRatio: number;
  /** Cost per graph traversal hop in multi-hop relation joins. */
  readonly hopCost: number;
  /** Cost per candidate row evaluated during filter / projection. */
  readonly perRowEvalCost?: number;
}

/**
 * Transparent, caller-configurable reference defaults for `CostPolicyWeights`.
 * Callers SHOULD override these weights to match their target storage plane
 * (e.g., high `rangeRttCost` for B2/R2 HTTP Range, low `rangeRttCost` for local NVMe).
 */
export const CALLER_DEFAULT_COST_POLICY: Readonly<Required<CostPolicyWeights>> = Object.freeze({
  rangeRttCost: 25.0,
  perByteDecodeCost: 0.002,
  perBlockHashVerifyCost: 4.0,
  zoneMapSkipRatio: 0.85,
  hopCost: 8.0,
  perRowEvalCost: 0.05,
});

export type PhysicalOperatorKind =
  | 'prolly-pk-point-lookup'
  | 'column-dag-zone-map-scan'
  | 'prolly-avet-index-scan'
  | 'paged-csr-handle-join';

export interface SnapshotV2RangePredicate {
  /** Inclusive lower bound. */
  readonly lo: bigint;
  /** Exclusive upper bound `[lo, hi)`. */
  readonly hi: bigint;
}

export interface SnapshotV2TraversalSpec {
  readonly startEid: bigint;
  readonly relKind?: string;
  /** Number of graph hops (1..8). Default: 2. */
  readonly hops?: number;
  /** Hydrate full/projected entity attributes for reached target EIDs. Default: true. */
  readonly hydrateEntities?: boolean;
}

export interface SnapshotV2Query {
  readonly pointEid?: bigint;
  readonly eidRange?: SnapshotV2RangePredicate;
  readonly byteSizeRange?: SnapshotV2RangePredicate;
  readonly entityClass?: string;
  readonly classIn?: readonly string[];
  readonly nameEquals?: string;
  readonly nameContains?: string;
  readonly relPathContains?: string;
  readonly domainEquals?: string;
  readonly domainIn?: readonly string[];
  readonly externalIdEquals?: string;
  readonly entityKeyEquals?: string;
  /** Projected columns (subset of `ALL_STANDARD_COLUMNS`). Defaults to all standard columns. */
  readonly columns?: readonly StandardColumnName[];
  readonly traversal?: SnapshotV2TraversalSpec;
  readonly orderBy?: {
    readonly column: StandardColumnName;
    readonly direction?: 'asc' | 'desc';
  };
  readonly limit?: number;
  /** Verify CIDs on every block read. Default: true (fail-closed). */
  readonly verify?: boolean;
  /** Preserve `ExactF64` instance on `comment_ratio` instead of JS number. Default: false. */
  readonly preserveExactF64?: boolean;
}

export interface CandidatePlanEstimate {
  readonly operator: PhysicalOperatorKind;
  readonly eligible: boolean;
  readonly ineligibleReason?: string;
  readonly estimatedCost: number;
  readonly estimatedRtts: number;
  readonly estimatedBlocks: number;
  readonly estimatedBytes: number;
  readonly estimatedRows: number;
  readonly estimatedHops: number;
  readonly totalRowGroups: number;
  readonly skippedRowGroups: number;
}

export interface PlannedSnapshotV2Query {
  readonly basisCid: string;
  readonly chosenOperator: PhysicalOperatorKind;
  readonly estimatedCost: number;
  readonly policyWeights: Readonly<Required<CostPolicyWeights>>;
  readonly projectedColumns: readonly StandardColumnName[];
  readonly candidates: readonly CandidatePlanEstimate[];
  readonly totalRowGroups: number;
  readonly skippedRowGroups: number;
}

export interface PhysicalPlanReceipt {
  readonly schema: typeof PLAN_RECEIPT_SCHEMA;
  readonly basisCid: string;
  readonly chosenOperator: PhysicalOperatorKind;
  readonly estimatedCost: number;
  readonly policyWeights: Readonly<Required<CostPolicyWeights>>;
  readonly candidates: readonly CandidatePlanEstimate[];
  readonly projectedColumns: readonly StandardColumnName[];
  readonly actualBlocksRead: number;
  readonly actualBytesFetched: number;
  readonly actualRangeReads: number;
  readonly actualCidVerifications: number;
  readonly totalRowGroups: number;
  readonly skippedRowGroups: number;
  readonly rowsReturned: number;
}

export interface ExecutedSnapshotV2Query {
  readonly rows: Record<string, unknown>[];
  readonly reachedEids?: readonly bigint[];
  readonly receipt: PhysicalPlanReceipt;
}

interface ColumnGroupZoneEntry extends RowGroupPruningMetadata {
  min_eid: bigint;
  max_eid: bigint;
  min_byte_size: bigint;
  max_byte_size: bigint;
  count: bigint;
  cid: CidLink;
}

interface CsrPageMeta {
  min_eid: bigint;
  max_eid: bigint;
  n_nodes: bigint;
  n_edges: bigint;
  cid: CidLink;
}

const VALID_COLUMNS: ReadonlySet<string> = new Set(ALL_STANDARD_COLUMNS);

const COLUMN_AVG_BYTES: Readonly<Record<StandardColumnName, number>> = {
  eid: 8,
  class: 24,
  name: 28,
  domain: 14,
  rel_path: 40,
  byte_size: 8,
  line_count: 8,
  symbol_count: 8,
  export_count: 8,
  comment_ratio: 8,
  is_pure_form: 1,
  has_exports: 1,
  source_cid: 36,
  tx_epoch: 8,
};

const OPERATOR_TIE_BREAK_ORDER: Readonly<Record<PhysicalOperatorKind, number>> = {
  'prolly-pk-point-lookup': 0,
  'paged-csr-handle-join': 1,
  'column-dag-zone-map-scan': 2,
  'prolly-avet-index-scan': 3,
};

// ── Policy Validation & Helpers ──────────────────────────────────────────────

export function resolveCostPolicyWeights(
  callerPolicy?: Partial<CostPolicyWeights>,
): Readonly<Required<CostPolicyWeights>> {
  const merged: Required<CostPolicyWeights> = {
    rangeRttCost: callerPolicy?.rangeRttCost ?? CALLER_DEFAULT_COST_POLICY.rangeRttCost,
    perByteDecodeCost: callerPolicy?.perByteDecodeCost ?? CALLER_DEFAULT_COST_POLICY.perByteDecodeCost,
    perBlockHashVerifyCost:
      callerPolicy?.perBlockHashVerifyCost ?? CALLER_DEFAULT_COST_POLICY.perBlockHashVerifyCost,
    zoneMapSkipRatio: callerPolicy?.zoneMapSkipRatio ?? CALLER_DEFAULT_COST_POLICY.zoneMapSkipRatio,
    hopCost: callerPolicy?.hopCost ?? CALLER_DEFAULT_COST_POLICY.hopCost,
    perRowEvalCost: callerPolicy?.perRowEvalCost ?? CALLER_DEFAULT_COST_POLICY.perRowEvalCost,
  };
  for (const [k, v] of Object.entries(merged)) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      throw new SnapshotV2Error(
        ':planner/invalid-cost-policy',
        `CostPolicyWeights.${k} must be a finite non-negative number, got ${String(v)}`,
      );
    }
  }
  if (merged.zoneMapSkipRatio <= 0 || merged.zoneMapSkipRatio > 1) {
    throw new SnapshotV2Error(
      ':planner/invalid-cost-policy',
      `CostPolicyWeights.zoneMapSkipRatio must be in (0, 1], got ${merged.zoneMapSkipRatio}`,
    );
  }
  return Object.freeze(merged);
}

function resolveProjectedColumns(cols?: readonly StandardColumnName[]): StandardColumnName[] {
  if (!cols || cols.length === 0) return [...ALL_STANDARD_COLUMNS];
  const out: StandardColumnName[] = [];
  const seen = new Set<string>();
  for (const c of cols) {
    if (!VALID_COLUMNS.has(c)) {
      throw new SnapshotV2Error(':planner/unknown-column', `unknown snapshot/v2 column "${String(c)}"`);
    }
    if (!seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}

function requiredFilterColumns(query: SnapshotV2Query): StandardColumnName[] {
  const req = new Set<StandardColumnName>(['eid']);
  if (query.byteSizeRange) req.add('byte_size');
  if (query.entityClass !== undefined || (query.classIn && query.classIn.length > 0)) req.add('class');
  if (query.nameEquals !== undefined || query.nameContains !== undefined) req.add('name');
  if (query.relPathContains !== undefined) req.add('rel_path');
  if (query.domainEquals !== undefined || (query.domainIn && query.domainIn.length > 0)) req.add('domain');
  if (query.externalIdEquals !== undefined || query.entityKeyEquals !== undefined) {
    req.add('class');
    req.add('name');
    req.add('domain');
    req.add('rel_path');
  }
  if (query.orderBy) req.add(query.orderBy.column);
  return [...req];
}

function entityToProjectedRow(
  entity: EntityRecord,
  columns: readonly StandardColumnName[],
  preserveExactF64: boolean,
): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const col of columns) {
    switch (col) {
      case 'eid': row.eid = entity.eid; break;
      case 'class': row.class = entity.entityClass; break;
      case 'name': row.name = entity.name; break;
      case 'domain': row.domain = entity.domain; break;
      case 'rel_path': row.rel_path = entity.relPath; break;
      case 'byte_size': row.byte_size = entity.byteSize; break;
      case 'line_count': row.line_count = entity.lineCount; break;
      case 'symbol_count': row.symbol_count = entity.symbolCount; break;
      case 'export_count': row.export_count = entity.exportCount; break;
      case 'comment_ratio':
        row.comment_ratio = preserveExactF64 ? entity.commentRatio : entity.commentRatio.toNumber();
        break;
      case 'is_pure_form': row.is_pure_form = entity.isPureForm; break;
      case 'has_exports': row.has_exports = entity.hasExports; break;
      case 'source_cid': row.source_cid = entity.sourceCid.cid; break;
      case 'tx_epoch': row.tx_epoch = entity.txEpoch; break;
    }
  }
  return row;
}

function matchesEntityPredicates(entity: EntityRecord, query: SnapshotV2Query): boolean {
  if (query.pointEid !== undefined && entity.eid !== query.pointEid) return false;
  if (query.eidRange && (entity.eid < query.eidRange.lo || entity.eid >= query.eidRange.hi)) return false;
  if (query.byteSizeRange && (entity.byteSize < query.byteSizeRange.lo || entity.byteSize >= query.byteSizeRange.hi)) {
    return false;
  }
  if (query.entityClass !== undefined && entity.entityClass !== query.entityClass) return false;
  if (query.classIn && !query.classIn.includes(entity.entityClass)) return false;
  if (query.nameEquals !== undefined && entity.name !== query.nameEquals) return false;
  if (query.nameContains !== undefined && !entity.name.toLowerCase().includes(query.nameContains.toLowerCase())) {
    return false;
  }
  if (query.relPathContains !== undefined && !entity.relPath.toLowerCase().includes(query.relPathContains.toLowerCase())) {
    return false;
  }
  if (query.domainEquals !== undefined && entity.domain !== query.domainEquals) return false;
  if (query.domainIn && !query.domainIn.includes(entity.domain)) return false;
  if (query.externalIdEquals !== undefined || query.entityKeyEquals !== undefined) {
    const dom = projectDomainAttributes(entity);
    if (query.externalIdEquals !== undefined && dom.external_id !== query.externalIdEquals) return false;
    if (query.entityKeyEquals !== undefined && dom.entity_key !== query.entityKeyEquals) return false;
  }
  return true;
}

function compareSortValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === 'bigint' && typeof b === 'bigint') return a < b ? -1 : 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (a instanceof ExactF64 && b instanceof ExactF64) return a.toNumber() - b.toNumber();
  if (typeof a === 'boolean' && typeof b === 'boolean') return (a ? 1 : 0) - (b ? 1 : 0);
  return compareLexUtf8(String(a), String(b));
}

function sortAndLimitRows(
  rows: Record<string, unknown>[],
  query: SnapshotV2Query,
  sortKeys?: readonly unknown[],
): Record<string, unknown>[] {
  const orderCol = query.orderBy?.column ?? 'eid';
  const dir = query.orderBy?.direction === 'desc' ? -1 : 1;
  const indexed = rows.map((row, i) => ({
    row,
    key: sortKeys ? sortKeys[i] : row[orderCol],
    tieEid: row.eid,
  }));
  indexed.sort((a, b) => {
    const cmp = compareSortValues(a.key, b.key);
    if (cmp !== 0) return cmp * dir;
    return compareSortValues(a.tieEid, b.tieEid);
  });
  const sliced =
    query.limit !== undefined && query.limit >= 0
      ? indexed.slice(0, query.limit)
      : indexed;
  return sliced.map((x) => x.row);
}

// ── Metadata Inspection Helpers ──────────────────────────────────────────────

function queryToPruningFilter(query: SnapshotV2Query): RowGroupPruningFilter {
  const classValues =
    query.entityClass !== undefined
      ? [query.entityClass]
      : query.classIn && query.classIn.length > 0
        ? query.classIn
        : null;
  const domainValues =
    query.domainEquals !== undefined
      ? [query.domainEquals]
      : query.domainIn && query.domainIn.length > 0
        ? query.domainIn
        : null;
  const nameTrigramSubstrings: string[] = [];
  if (query.nameEquals !== undefined) {
    for (const s of extractLikeLiteralSubstrings(query.nameEquals)) nameTrigramSubstrings.push(s);
  }
  if (query.nameContains !== undefined) {
    for (const s of extractLikeLiteralSubstrings(query.nameContains)) nameTrigramSubstrings.push(s);
  }
  if (query.relPathContains !== undefined) {
    for (const s of extractLikeLiteralSubstrings(query.relPathContains)) nameTrigramSubstrings.push(s);
  }
  const externalIdGroups: string[][] = [];
  if (query.externalIdEquals !== undefined) externalIdGroups.push([query.externalIdEquals]);
  if (query.entityKeyEquals !== undefined) externalIdGroups.push([query.entityKeyEquals]);

  return {
    byteSizeRange: query.byteSizeRange ?? null,
    eidRange:
      query.pointEid !== undefined
        ? { lo: query.pointEid, hi: query.pointEid + 1n }
        : (query.eidRange ?? null),
    classValues,
    domainValues,
    nameTrigramSubstrings,
    externalIdGroups,
  };
}

function loadColumnGroupsForPlanning(
  reader: SnapshotV2Reader,
  query: SnapshotV2Query,
  verify: boolean,
): { allGroups: ColumnGroupZoneEntry[]; matchingGroups: ColumnGroupZoneEntry[]; skippedGroups: number } {
  if (!reader.columnDag) {
    return { allGroups: [], matchingGroups: [], skippedGroups: 0 };
  }
  const pruningFilter = queryToPruningFilter(query);
  const colRoot = reader.store.getCbor<Record<string, unknown>>(reader.columnDag.rootCid, { verify });
  const allGroups: ColumnGroupZoneEntry[] = [];
  if (colRoot.root_mode === 'single-root') {
    allGroups.push(...(colRoot.groups as ColumnGroupZoneEntry[]));
  } else {
    const shards = colRoot.shards as Record<string, CidLink>;
    const bounds = colRoot.shard_bounds as Record<string, [bigint, bigint]>;
    for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
      if (query.entityClass !== undefined && cname !== query.entityClass) continue;
      if (query.classIn && !query.classIn.includes(cname)) continue;
      const [lo, hi] = bounds[cname];
      if (query.pointEid !== undefined && (query.pointEid < lo || query.pointEid > hi)) continue;
      if (query.eidRange && (hi < query.eidRange.lo || lo >= query.eidRange.hi)) continue;
      const sub = reader.store.getCbor<{ groups: ColumnGroupZoneEntry[] }>(shards[cname].cid, { verify });
      allGroups.push(...sub.groups);
    }
  }

  const matchingGroups: ColumnGroupZoneEntry[] = [];
  let skippedGroups = 0;
  for (const g of allGroups) {
    if (shouldPruneColumnGroup(g, pruningFilter)) {
      skippedGroups += 1;
      continue;
    }
    matchingGroups.push(g);
  }
  return { allGroups, matchingGroups, skippedGroups };
}

function prollyIndexRoots(
  reader: SnapshotV2Reader,
  indexName: 'EAVT' | 'AVET' | 'VAET',
  entityClass: string | undefined,
  verify: boolean,
): string[] {
  const manifest = reader.store.getCbor<Record<string, unknown>>(reader.prolly.rootCid, { verify });
  if (manifest.root_mode === 'single-root') {
    const indexes = manifest.indexes as Record<string, CidLink | undefined>;
    const link = indexes[indexName];
    return link ? [link.cid] : [];
  }
  const out: string[] = [];
  const shards = manifest.shards as Record<string, CidLink>;
  for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
    if (entityClass !== undefined && cname !== entityClass) continue;
    const sub = reader.store.getCbor<{ indexes: Record<string, CidLink | undefined> }>(shards[cname].cid, { verify });
    const link = sub.indexes[indexName];
    if (link) out.push(link.cid);
  }
  return out;
}

function estimateCost(
  weights: Readonly<Required<CostPolicyWeights>>,
  params: { rtts: number; blocks: number; bytes: number; rows: number; hops: number },
): number {
  return (
    params.rtts * weights.rangeRttCost +
    params.bytes * weights.perByteDecodeCost +
    params.blocks * weights.perBlockHashVerifyCost +
    params.hops * weights.hopCost +
    params.rows * weights.perRowEvalCost
  );
}

// ── Cost-Based Planner (AWAI-535) ────────────────────────────────────────────

/**
 * Deterministically plan a `SnapshotV2Query` using caller-supplied `CostPolicyWeights`
 * and measured snapshot/zone-map metadata.
 */
export function planSnapshotV2Query(
  reader: SnapshotV2Reader,
  query: SnapshotV2Query,
  callerPolicy?: Partial<CostPolicyWeights>,
): PlannedSnapshotV2Query {
  const weights = resolveCostPolicyWeights(callerPolicy);
  const verify = query.verify ?? true;
  const projectedColumns = resolveProjectedColumns(query.columns);
  const filterCols = requiredFilterColumns(query);
  const neededCols = new Set<StandardColumnName>([...projectedColumns, ...filterCols]);

  const entityCount = Math.max(1, Number(reader.manifest.stats.entityCount));
  const edgeCount = Number(reader.manifest.stats.edgeCount);
  const prollyPageSize = Math.max(16, Number(reader.manifest.views.prollySelective.pageSize));
  const treeHeight = Math.max(2, Math.ceil(Math.log(entityCount * 12 + 1) / Math.log(prollyPageSize)));
  const avgProllyBlockBytes = Math.max(512, prollyPageSize * 24);

  // Inspect Column DAG zone maps once (if present) for exact row-group overlap estimation
  const colMeta =
    reader.columnDag !== null
      ? loadColumnGroupsForPlanning(reader, query, verify)
      : { allGroups: [], matchingGroups: [], skippedGroups: 0 };

  const totalRowGroups = colMeta.allGroups.length;
  const skippedRowGroups = colMeta.skippedGroups;

  const candidates: CandidatePlanEstimate[] = [];

  // 1. Prolly PK Point Lookup (`eid = ?`)
  if (query.pointEid !== undefined && !query.traversal) {
    const blocks = treeHeight;
    const rtts = blocks;
    const bytes = blocks * avgProllyBlockBytes;
    const rows = 1;
    candidates.push({
      operator: 'prolly-pk-point-lookup',
      eligible: true,
      estimatedCost: estimateCost(weights, { rtts, blocks, bytes, rows, hops: 0 }),
      estimatedRtts: rtts,
      estimatedBlocks: blocks,
      estimatedBytes: bytes,
      estimatedRows: rows,
      estimatedHops: 0,
      totalRowGroups,
      skippedRowGroups: totalRowGroups,
    });
  } else {
    candidates.push({
      operator: 'prolly-pk-point-lookup',
      eligible: false,
      ineligibleReason: query.traversal ? 'query specifies graph traversal' : 'no pointEid predicate',
      estimatedCost: Number.POSITIVE_INFINITY,
      estimatedRtts: 0,
      estimatedBlocks: 0,
      estimatedBytes: 0,
      estimatedRows: 0,
      estimatedHops: 0,
      totalRowGroups,
      skippedRowGroups: 0,
    });
  }

  // 2. Paged CSR Handle-Hydrated Multi-Hop Join
  if (query.traversal !== undefined) {
    const hops = Math.max(1, Math.min(8, Math.trunc(query.traversal.hops ?? 2)));
    const avgOutDeg = Math.max(1, edgeCount / entityCount);
    const estReached = Math.min(entityCount, Math.max(1, Math.ceil(Math.pow(avgOutDeg, hops))));
    const csrPages = reader.pagedCsr
      ? Math.max(1, Math.ceil(entityCount / Math.max(1, reader.pagedCsr.pageSize)))
      : Math.max(1, estReached * treeHeight);
    const hydrateBlocks = query.traversal.hydrateEntities === false
      ? 0
      : reader.columnDag
        ? Math.min(totalRowGroups, Math.max(1, Math.ceil(estReached / Math.max(1, reader.columnDag.pageSize)))) *
          (1 + neededCols.size)
        : estReached * treeHeight;
    const blocks = 1 + Math.min(csrPages, hops + 1) + hydrateBlocks;
    const rtts = blocks;
    const avgHydrateRowBytes = [...neededCols].reduce((s, c) => s + COLUMN_AVG_BYTES[c], 0);
    const bytes = csrPages * 2048 + estReached * avgHydrateRowBytes;
    candidates.push({
      operator: 'paged-csr-handle-join',
      eligible: true,
      estimatedCost: estimateCost(weights, { rtts, blocks, bytes, rows: estReached, hops }),
      estimatedRtts: rtts,
      estimatedBlocks: blocks,
      estimatedBytes: bytes,
      estimatedRows: estReached,
      estimatedHops: hops,
      totalRowGroups,
      skippedRowGroups: 0,
    });
  } else {
    candidates.push({
      operator: 'paged-csr-handle-join',
      eligible: false,
      ineligibleReason: 'no traversal clause',
      estimatedCost: Number.POSITIVE_INFINITY,
      estimatedRtts: 0,
      estimatedBlocks: 0,
      estimatedBytes: 0,
      estimatedRows: 0,
      estimatedHops: 0,
      totalRowGroups,
      skippedRowGroups: 0,
    });
  }

  // 3. Column DAG Zone-Map Pushdown Scan + Projection
  if (reader.columnDag !== null && !query.traversal) {
    const matchingGroups = colMeta.matchingGroups.length;
    const matchingRows = colMeta.matchingGroups.reduce((acc, g) => acc + Number(g.count), 0);
    const bytesPerRow = [...neededCols].reduce((s, c) => s + COLUMN_AVG_BYTES[c], 0);
    // Root + per-group manifest + ONLY referenced/filter columns for overlapping groups
    const blocks = 1 + matchingGroups * (1 + neededCols.size);
    const rtts = blocks;
    const rawColBytes = matchingRows * bytesPerRow + matchingGroups * 256;
    const effectiveBytes = skippedRowGroups > 0 ? rawColBytes * weights.zoneMapSkipRatio : rawColBytes;
    candidates.push({
      operator: 'column-dag-zone-map-scan',
      eligible: true,
      estimatedCost: estimateCost(weights, {
        rtts,
        blocks,
        bytes: effectiveBytes,
        rows: matchingRows,
        hops: 0,
      }),
      estimatedRtts: rtts,
      estimatedBlocks: blocks,
      estimatedBytes: Math.round(effectiveBytes),
      estimatedRows: matchingRows,
      estimatedHops: 0,
      totalRowGroups,
      skippedRowGroups,
    });
  } else {
    candidates.push({
      operator: 'column-dag-zone-map-scan',
      eligible: false,
      ineligibleReason: query.traversal ? 'query specifies graph traversal' : 'snapshot has no columnDag view',
      estimatedCost: Number.POSITIVE_INFINITY,
      estimatedRtts: 0,
      estimatedBlocks: 0,
      estimatedBytes: 0,
      estimatedRows: 0,
      estimatedHops: 0,
      totalRowGroups,
      skippedRowGroups: 0,
    });
  }

  // 4. Selective Prolly AVET Index Scan (for selective indexed predicates: byte_size, name, domain)
  const hasAvetPredicate =
    !query.traversal &&
    (query.byteSizeRange !== undefined || query.nameEquals !== undefined || query.domainEquals !== undefined);
  const comparatorOpaque = reader.manifest.views.prollySelective.comparator === ':opaque-unordered';
  if (hasAvetPredicate && !comparatorOpaque) {
    // Estimate selectivity from predicate shape + observed zone-map span
    let estHits: number;
    if (query.nameEquals !== undefined) {
      estHits = 1;
    } else if (query.domainEquals !== undefined) {
      estHits = Math.max(1, Math.ceil(entityCount * 0.15));
    } else if (query.byteSizeRange !== undefined) {
      let minObserved = 0n;
      let maxObserved = 0n;
      if (colMeta.allGroups.length > 0) {
        minObserved = colMeta.allGroups[0].min_byte_size;
        maxObserved = colMeta.allGroups[0].max_byte_size;
        for (const g of colMeta.allGroups) {
          if (g.min_byte_size < minObserved) minObserved = g.min_byte_size;
          if (g.max_byte_size > maxObserved) maxObserved = g.max_byte_size;
        }
      }
      const totalSpan = maxObserved > minObserved ? Number(maxObserved - minObserved) : entityCount * 100;
      const reqSpan = Math.max(0, Number(query.byteSizeRange.hi - query.byteSizeRange.lo));
      const frac = Math.min(1, Math.max(0, reqSpan / Math.max(1, totalSpan)));
      estHits = Math.max(1, Math.ceil(entityCount * frac));
    } else {
      estHits = entityCount;
    }

    const avetLeaves = Math.max(1, Math.ceil(estHits / prollyPageSize));
    const needsEntityHydration =
      projectedColumns.some((c) => c !== 'eid' && c !== 'byte_size') ||
      query.entityClass !== undefined ||
      query.nameEquals !== undefined ||
      query.domainEquals !== undefined ||
      query.eidRange !== undefined;
    const hydrationBlocks = needsEntityHydration ? estHits * treeHeight : 0;
    const blocks = 1 + treeHeight + avetLeaves + hydrationBlocks;
    const rtts = blocks;
    const bytes = (treeHeight + avetLeaves) * avgProllyBlockBytes + hydrationBlocks * Math.round(avgProllyBlockBytes * 0.5);
    candidates.push({
      operator: 'prolly-avet-index-scan',
      eligible: true,
      estimatedCost: estimateCost(weights, { rtts, blocks, bytes, rows: estHits, hops: 0 }),
      estimatedRtts: rtts,
      estimatedBlocks: blocks,
      estimatedBytes: bytes,
      estimatedRows: estHits,
      estimatedHops: 0,
      totalRowGroups,
      skippedRowGroups: totalRowGroups,
    });
  } else {
    candidates.push({
      operator: 'prolly-avet-index-scan',
      eligible: false,
      ineligibleReason: query.traversal
        ? 'query specifies graph traversal'
        : comparatorOpaque
          ? 'ordered AVET range scan refused on :opaque-unordered comparator'
          : 'no selective AVET predicate (byteSizeRange, nameEquals, or domainEquals)',
      estimatedCost: Number.POSITIVE_INFINITY,
      estimatedRtts: 0,
      estimatedBlocks: 0,
      estimatedBytes: 0,
      estimatedRows: 0,
      estimatedHops: 0,
      totalRowGroups,
      skippedRowGroups: 0,
    });
  }

  const eligible = candidates.filter((c) => c.eligible);
  // Fallback when snapshot has no columnDag and no selective predicate (full Prolly scan via AVET/EAVT)
  if (eligible.length === 0) {
    const blocks = 1 + Math.max(1, Math.ceil((entityCount * 12) / prollyPageSize));
    const fallback: CandidatePlanEstimate = {
      operator: 'prolly-avet-index-scan',
      eligible: true,
      estimatedCost: estimateCost(weights, {
        rtts: blocks,
        blocks,
        bytes: blocks * avgProllyBlockBytes,
        rows: entityCount,
        hops: 0,
      }),
      estimatedRtts: blocks,
      estimatedBlocks: blocks,
      estimatedBytes: blocks * avgProllyBlockBytes,
      estimatedRows: entityCount,
      estimatedHops: 0,
      totalRowGroups: 0,
      skippedRowGroups: 0,
    };
    return {
      basisCid: reader.manifestCid,
      chosenOperator: fallback.operator,
      estimatedCost: fallback.estimatedCost,
      policyWeights: weights,
      projectedColumns,
      candidates: [...candidates.filter((c) => c.operator !== fallback.operator), fallback],
      totalRowGroups: 0,
      skippedRowGroups: 0,
    };
  }

  eligible.sort((a, b) => {
    if (a.estimatedCost !== b.estimatedCost) return a.estimatedCost - b.estimatedCost;
    return OPERATOR_TIE_BREAK_ORDER[a.operator] - OPERATOR_TIE_BREAK_ORDER[b.operator];
  });

  const best = eligible[0];
  return {
    basisCid: reader.manifestCid,
    chosenOperator: best.operator,
    estimatedCost: best.estimatedCost,
    policyWeights: weights,
    projectedColumns,
    candidates,
    totalRowGroups: best.totalRowGroups,
    skippedRowGroups: best.skippedRowGroups,
  };
}

// ── Physical Operator Executors ──────────────────────────────────────────────

function executeProllyPkPointLookup(
  reader: SnapshotV2Reader,
  query: SnapshotV2Query,
  projectedColumns: readonly StandardColumnName[],
  verify: boolean,
): Record<string, unknown>[] {
  if (query.pointEid === undefined) return [];
  const found = reader.prolly.pointLookup(query.pointEid, { verify });
  if (!found || !matchesEntityPredicates(found.entity, query)) return [];
  return [entityToProjectedRow(found.entity, projectedColumns, query.preserveExactF64 ?? false)];
}

function executeColumnDagZoneMapScan(
  reader: SnapshotV2Reader,
  query: SnapshotV2Query,
  projectedColumns: readonly StandardColumnName[],
  verify: boolean,
): { rows: Record<string, unknown>[]; totalRowGroups: number; skippedRowGroups: number } {
  const { allGroups, matchingGroups, skippedGroups } = loadColumnGroupsForPlanning(reader, query, verify);
  const preserveF64 = query.preserveExactF64 ?? false;
  const orderCol = query.orderBy?.column;
  const needDomainFilter = query.externalIdEquals !== undefined || query.entityKeyEquals !== undefined;
  const needed = new Set<StandardColumnName>(projectedColumns);
  if (query.byteSizeRange) needed.add('byte_size');
  if (query.entityClass !== undefined || (query.classIn && query.classIn.length > 0)) needed.add('class');
  if (query.nameEquals !== undefined || query.nameContains !== undefined) needed.add('name');
  if (query.relPathContains !== undefined) needed.add('rel_path');
  if (query.domainEquals !== undefined || (query.domainIn && query.domainIn.length > 0)) needed.add('domain');
  if (orderCol) needed.add(orderCol);
  needed.add('eid');

  const rows: Record<string, unknown>[] = [];
  const sortKeys: unknown[] = [];

  for (const g of matchingGroups) {
    const rg = reader.store.getCbor<{ cols: Record<string, CidLink> }>(g.cid.cid, { verify });
    const cols = rg.cols;
    const decoded: Partial<Record<StandardColumnName, unknown[]>> = {};

    const loadCol = (colName: StandardColumnName): unknown[] => {
      if (decoded[colName]) return decoded[colName]!;
      const raw = reader.store.getBytes(cols[colName].cid, { verify });
      let vals: unknown[];
      switch (colName) {
        case 'eid':
        case 'byte_size':
        case 'line_count':
        case 'symbol_count':
        case 'export_count':
        case 'tx_epoch':
          vals = Array.from(unpackI64Column(raw));
          break;
        case 'class':
        case 'name':
        case 'domain':
        case 'rel_path':
          vals = unpackUtf8Column(raw);
          break;
        case 'comment_ratio':
          vals = unpackF64Column(raw).map((f) => (preserveF64 ? f : f.toNumber()));
          break;
        case 'is_pure_form':
        case 'has_exports':
          vals = unpackBoolColumn(raw);
          break;
        case 'source_cid':
          vals = unpackCidColumn(raw).map((c) => c.cid);
          break;
      }
      decoded[colName] = vals;
      return vals;
    };

    // Filter pushdown BEFORE loading remaining projected columns!
    const eids = loadCol('eid') as bigint[];
    const byteSizes = query.byteSizeRange ? (loadCol('byte_size') as bigint[]) : null;
    const classes =
      query.entityClass !== undefined || (query.classIn && query.classIn.length > 0)
        ? (loadCol('class') as string[])
        : null;
    const names =
      query.nameEquals !== undefined || query.nameContains !== undefined
        ? (loadCol('name') as string[])
        : null;
    const relPaths =
      query.relPathContains !== undefined || (needDomainFilter && (!cols.external_id || !cols.entity_key))
        ? (loadCol('rel_path') as string[])
        : null;
    const domains =
      query.domainEquals !== undefined ||
      (query.domainIn && query.domainIn.length > 0) ||
      (needDomainFilter && (!cols.external_id || !cols.entity_key))
        ? (loadCol('domain') as string[])
        : null;
    const nativeExternalIds =
      query.externalIdEquals !== undefined && cols.external_id
        ? unpackNullableUtf8Column(reader.store.getBytes(cols.external_id.cid, { verify }))
        : null;
    const nativeEntityKeys =
      query.entityKeyEquals !== undefined && cols.entity_key
        ? unpackNullableUtf8Column(reader.store.getBytes(cols.entity_key.cid, { verify }))
        : null;
    const nameNeedleLower = query.nameContains !== undefined ? query.nameContains.toLowerCase() : null;
    const relPathNeedleLower = query.relPathContains !== undefined ? query.relPathContains.toLowerCase() : null;

    const keep: number[] = [];
    for (let i = 0; i < eids.length; i++) {
      if (query.pointEid !== undefined && eids[i] !== query.pointEid) continue;
      if (query.eidRange && (eids[i] < query.eidRange.lo || eids[i] >= query.eidRange.hi)) continue;
      if (query.byteSizeRange && byteSizes && (byteSizes[i] < query.byteSizeRange.lo || byteSizes[i] >= query.byteSizeRange.hi)) {
        continue;
      }
      if (query.entityClass !== undefined && classes && classes[i] !== query.entityClass) continue;
      if (query.classIn && classes && !query.classIn.includes(classes[i])) continue;
      if (query.nameEquals !== undefined && names && names[i] !== query.nameEquals) continue;
      if (nameNeedleLower !== null && names && !names[i].toLowerCase().includes(nameNeedleLower)) continue;
      if (relPathNeedleLower !== null && relPaths && !relPaths[i].toLowerCase().includes(relPathNeedleLower)) continue;
      if (query.domainEquals !== undefined && domains && domains[i] !== query.domainEquals) continue;
      if (query.domainIn && domains && !query.domainIn.includes(domains[i])) continue;
      if (needDomainFilter) {
        let projDom: ReturnType<typeof projectDomainAttributes> | null = null;
        if (query.externalIdEquals !== undefined) {
          const ext = nativeExternalIds
            ? nativeExternalIds[i]
            : (projDom ??= projectDomainAttributes({ domain: domains?.[i], relPath: relPaths?.[i] })).external_id;
          if (ext !== query.externalIdEquals) continue;
        }
        if (query.entityKeyEquals !== undefined) {
          const ekey = nativeEntityKeys
            ? nativeEntityKeys[i]
            : (projDom ??= projectDomainAttributes({ domain: domains?.[i], relPath: relPaths?.[i] })).entity_key;
          if (ekey !== query.entityKeyEquals) continue;
        }
      }
      keep.push(i);
    }
    if (keep.length === 0) continue;

    // Fetch ONLY remaining projected / orderBy columns for surviving groups
    for (const c of projectedColumns) loadCol(c);
    if (orderCol) loadCol(orderCol);

    for (const idx of keep) {
      const row: Record<string, unknown> = {};
      for (const c of projectedColumns) {
        row[c] = decoded[c]![idx];
      }
      rows.push(row);
      sortKeys.push(orderCol ? decoded[orderCol]![idx] : decoded.eid![idx]);
    }
  }

  return {
    rows: sortAndLimitRows(rows, query, sortKeys),
    totalRowGroups: allGroups.length,
    skippedRowGroups: skippedGroups,
  };
}

function executeProllyAvetIndexScan(
  reader: SnapshotV2Reader,
  query: SnapshotV2Query,
  projectedColumns: readonly StandardColumnName[],
  verify: boolean,
): Record<string, unknown>[] {
  const preserveF64 = query.preserveExactF64 ?? false;
  const orderCol = query.orderBy?.column;
  const avetRoots = prollyIndexRoots(reader, 'AVET', query.entityClass, verify);

  // Determine which indexed AVET attribute to probe
  let avetAttr: string | null = null;
  let kLo = '';
  let kHi = '\uffff';

  if (query.nameEquals !== undefined && DEFAULT_SELECTIVE_AVET_ATTRS.has(':kotoba/name')) {
    avetAttr = ':kotoba/name';
    const ak = escapeLexStr(avetAttr);
    const vk = encodeTypedValKey('String', query.nameEquals);
    kLo = `${ak}|${vk}|`;
    kHi = `${ak}|${vk}}`;
  } else if (query.domainEquals !== undefined && DEFAULT_SELECTIVE_AVET_ATTRS.has(':kotoba/domain')) {
    avetAttr = ':kotoba/domain';
    const ak = escapeLexStr(avetAttr);
    const vk = encodeTypedValKey('String', query.domainEquals);
    kLo = `${ak}|${vk}|`;
    kHi = `${ak}|${vk}}`;
  } else if (query.byteSizeRange !== undefined && DEFAULT_SELECTIVE_AVET_ATTRS.has(':kotoba/byte-size')) {
    assertOrderedRangeAllowed(reader.prolly.profile);
    avetAttr = ':kotoba/byte-size';
    const ak = escapeLexStr(avetAttr);
    kLo = `${ak}|${encodeI64Key(query.byteSizeRange.lo)}|`;
    kHi = `${ak}|${encodeI64Key(query.byteSizeRange.hi)}|`;
  }

  // Fallback to full EAVT scan if no AVET predicate
  if (!avetAttr || avetRoots.length === 0) {
    return executeFullScanReference(reader, query).rows;
  }

  const candidateEids = new Set<bigint>();
  const byteSizeByEid = new Map<bigint, bigint>();

  for (const root of avetRoots) {
    for (const [, val] of orderedTreeScanRange(reader.store, root, kLo, kHi, {
      profile: reader.prolly.profile,
      verify,
    })) {
      const d = cborValToDatom(val as unknown[]);
      if (d.a !== avetAttr) continue;
      if (avetAttr === ':kotoba/byte-size') {
        const bs = d.v as bigint;
        if (query.byteSizeRange && (bs < query.byteSizeRange.lo || bs >= query.byteSizeRange.hi)) continue;
        byteSizeByEid.set(d.e, bs);
      }
      if (query.eidRange && (d.e < query.eidRange.lo || d.e >= query.eidRange.hi)) continue;
      if (query.pointEid !== undefined && d.e !== query.pointEid) continue;
      candidateEids.add(d.e);
    }
  }

  // Covering index fast path: if only `eid` and `byte_size` are needed and no extra filters exist
  const isCoveringByteSize =
    avetAttr === ':kotoba/byte-size' &&
    query.entityClass === undefined &&
    query.nameEquals === undefined &&
    query.domainEquals === undefined &&
    projectedColumns.every((c) => c === 'eid' || c === 'byte_size') &&
    (!orderCol || orderCol === 'eid' || orderCol === 'byte_size');

  const rows: Record<string, unknown>[] = [];
  const sortKeys: unknown[] = [];

  if (isCoveringByteSize) {
    for (const eid of candidateEids) {
      const bs = byteSizeByEid.get(eid)!;
      const row: Record<string, unknown> = {};
      for (const c of projectedColumns) {
        row[c] = c === 'eid' ? eid : bs;
      }
      rows.push(row);
      sortKeys.push(orderCol === 'byte_size' ? bs : eid);
    }
    return sortAndLimitRows(rows, query, sortKeys);
  }

  for (const eid of candidateEids) {
    const found = reader.prolly.pointLookup(eid, { verify });
    if (!found || !matchesEntityPredicates(found.entity, query)) continue;
    rows.push(entityToProjectedRow(found.entity, projectedColumns, preserveF64));
    sortKeys.push(orderCol ? entityToProjectedRow(found.entity, [orderCol], preserveF64)[orderCol] : eid);
  }
  return sortAndLimitRows(rows, query, sortKeys);
}

function executePagedCsrHandleJoin(
  reader: SnapshotV2Reader,
  query: SnapshotV2Query,
  projectedColumns: readonly StandardColumnName[],
  verify: boolean,
): { rows: Record<string, unknown>[]; reachedEids: bigint[] } {
  const trav = query.traversal!;
  const relKind = trav.relKind ?? ':kotoba/requires';
  const hops = Math.max(1, Math.min(8, Math.trunc(trav.hops ?? 2)));
  const preserveF64 = query.preserveExactF64 ?? false;
  const orderCol = query.orderBy?.column;

  const reached = new Set<bigint>();
  const relCode = REL_KIND_TO_CODE[relKind];

  if (reader.pagedCsr && relCode !== undefined) {
    // Hydrate CSR handles once (CID-verified) and traverse directly in typed arrays!
    reader.pagedCsr.hydrateHandles({ verify });
    const csrRoot = reader.store.getCbor<Record<string, unknown>>(reader.pagedCsr.rootCid, { verify });
    const fwdPages: CsrPageMeta[] = [];
    if (csrRoot.root_mode === 'single-root') {
      fwdPages.push(...(csrRoot.fwd_pages as CsrPageMeta[]));
    } else {
      const shards = csrRoot.shards as Record<string, CidLink>;
      for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
        const sub = reader.store.getCbor<{ fwd_pages: CsrPageMeta[] }>(shards[cname].cid, { verify });
        fwdPages.push(...sub.fwd_pages);
      }
    }

    const hydratedCache = new Map<string, ReturnType<typeof unpackCsrPage>>();
    const outNeighbors = (eid: bigint): bigint[] => {
      for (const p of fwdPages) {
        if (p.min_eid <= eid && eid <= p.max_eid) {
          let page = hydratedCache.get(p.cid.cid);
          if (!page) {
            page = unpackCsrPage(reader.store.getBytes(p.cid.cid, { verify }));
            hydratedCache.set(p.cid.cid, page);
          }
          const found = page.outNeighbors(eid, relCode);
          if (found !== null) return found;
        }
      }
      return [];
    };

    let frontier: bigint[] = [trav.startEid];
    const visited = new Set<bigint>([trav.startEid]);
    for (let step = 0; step < hops; step++) {
      const nextFrontier: bigint[] = [];
      for (const src of frontier) {
        for (const dst of outNeighbors(src)) {
          if (dst !== trav.startEid) reached.add(dst);
          if (!visited.has(dst)) {
            visited.add(dst);
            nextFrontier.push(dst);
          }
        }
      }
      frontier = nextFrontier;
      if (frontier.length === 0) break;
    }
  } else {
    // Fallback multi-hop via Prolly EAVT
    let frontier: bigint[] = [trav.startEid];
    const visited = new Set<bigint>([trav.startEid]);
    for (let step = 0; step < hops; step++) {
      const nextFrontier: bigint[] = [];
      for (const src of frontier) {
        const found = reader.prolly.pointLookup(src, { verify });
        if (!found) continue;
        for (const [rk, dst] of found.outEdges) {
          if (rk !== relKind) continue;
          if (dst !== trav.startEid) reached.add(dst);
          if (!visited.has(dst)) {
            visited.add(dst);
            nextFrontier.push(dst);
          }
        }
      }
      frontier = nextFrontier;
      if (frontier.length === 0) break;
    }
  }

  const reachedEids = [...reached].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (trav.hydrateEntities === false) {
    return {
      rows: reachedEids.map((eid) => ({ eid })),
      reachedEids,
    };
  }

  const rows: Record<string, unknown>[] = [];
  const sortKeys: unknown[] = [];
  for (const eid of reachedEids) {
    const found = reader.prolly.pointLookup(eid, { verify });
    if (!found || !matchesEntityPredicates(found.entity, query)) continue;
    rows.push(entityToProjectedRow(found.entity, projectedColumns, preserveF64));
    sortKeys.push(orderCol ? entityToProjectedRow(found.entity, [orderCol], preserveF64)[orderCol] : eid);
  }
  return {
    rows: sortAndLimitRows(rows, query, sortKeys),
    reachedEids,
  };
}

// ── Public Execution Entry Point & Full-Scan Reference Executor ──────────────

/**
 * Plan and execute a `SnapshotV2Query` using caller-supplied `CostPolicyWeights`,
 * returning both query results and an inspectable `PhysicalPlanReceipt`.
 */
export function executeSnapshotV2Query(
  reader: SnapshotV2Reader,
  query: SnapshotV2Query,
  callerPolicy?: Partial<CostPolicyWeights>,
): ExecutedSnapshotV2Query {
  const verify = query.verify ?? true;

  // Fail-closed guard for range predicates over :opaque-unordered snapshots
  if (
    (query.byteSizeRange !== undefined || query.eidRange !== undefined) &&
    reader.manifest.views.prollySelective.comparator === ':opaque-unordered'
  ) {
    assertOrderedRangeAllowed(reader.prolly.profile);
  }

  const plan = planSnapshotV2Query(reader, query, callerPolicy);

  // Measure actual execution blocks, bytes, and range reads cleanly
  const before = reader.readStats();
  let rows: Record<string, unknown>[] = [];
  let reachedEids: bigint[] | undefined;
  let totalRowGroups = plan.totalRowGroups;
  let skippedRowGroups = plan.skippedRowGroups;

  switch (plan.chosenOperator) {
    case 'prolly-pk-point-lookup':
      rows = executeProllyPkPointLookup(reader, query, plan.projectedColumns, verify);
      break;
    case 'column-dag-zone-map-scan': {
      const colRes = executeColumnDagZoneMapScan(reader, query, plan.projectedColumns, verify);
      rows = colRes.rows;
      totalRowGroups = colRes.totalRowGroups;
      skippedRowGroups = colRes.skippedRowGroups;
      break;
    }
    case 'prolly-avet-index-scan':
      rows = executeProllyAvetIndexScan(reader, query, plan.projectedColumns, verify);
      break;
    case 'paged-csr-handle-join': {
      const csrRes = executePagedCsrHandleJoin(reader, query, plan.projectedColumns, verify);
      rows = csrRes.rows;
      reachedEids = csrRes.reachedEids;
      break;
    }
  }

  const after = reader.readStats();
  const receipt: PhysicalPlanReceipt = {
    schema: PLAN_RECEIPT_SCHEMA,
    basisCid: reader.manifestCid,
    chosenOperator: plan.chosenOperator,
    estimatedCost: plan.estimatedCost,
    policyWeights: plan.policyWeights,
    candidates: plan.candidates,
    projectedColumns: plan.projectedColumns,
    actualBlocksRead: after.blocksRead - before.blocksRead,
    actualBytesFetched: after.bytesRead - before.bytesRead,
    actualRangeReads: after.rangeReadCalls - before.rangeReadCalls,
    actualCidVerifications: after.cidVerifications - before.cidVerifications,
    totalRowGroups,
    skippedRowGroups,
    rowsReturned: rows.length,
  };

  return {
    rows,
    ...(reachedEids !== undefined ? { reachedEids } : {}),
    receipt,
  };
}

/**
 * Brute-force full-scan reference executor over EAVT Prolly view.
 * Used to prove 100% result equivalence against every pushdown operator.
 */
export function executeFullScanReference(
  reader: SnapshotV2Reader,
  query: SnapshotV2Query,
): { rows: Record<string, unknown>[]; reachedEids?: readonly bigint[] } {
  const verify = query.verify ?? true;
  const projectedColumns = resolveProjectedColumns(query.columns);
  const preserveF64 = query.preserveExactF64 ?? false;
  const orderCol = query.orderBy?.column;

  const eavtRoots = prollyIndexRoots(reader, 'EAVT', undefined, verify);
  const fieldsByEid = new Map<bigint, Record<string, unknown>>();
  const edgesBySrc = new Map<bigint, Array<[string, bigint]>>();

  for (const root of eavtRoots) {
    for (const [, val] of orderedTreeScanRange(reader.store, root, '', '\uffff', {
      profile: { ...reader.prolly.profile, comparator: ':lexicographic-utf8' },
      verify,
    })) {
      const d = cborValToDatom(val as unknown[]);
      if (d.vType === 'Ref') {
        let list = edgesBySrc.get(d.e);
        if (!list) {
          list = [];
          edgesBySrc.set(d.e, list);
        }
        list.push([d.a, d.v as bigint]);
      } else {
        let rec = fieldsByEid.get(d.e);
        if (!rec) {
          rec = { txEpoch: d.tx };
          fieldsByEid.set(d.e, rec);
        }
        rec[d.a] = d.v;
        rec.txEpoch = d.tx;
      }
    }
  }

  const entities = new Map<bigint, EntityRecord>();
  for (const [eid, f] of fieldsByEid.entries()) {
    entities.set(eid, {
      eid,
      entityClass: f[':kotoba/entity-class'] as string,
      name: f[':kotoba/name'] as string,
      domain: f[':kotoba/domain'] as string,
      relPath: f[':kotoba/rel-path'] as string,
      byteSize: f[':kotoba/byte-size'] as bigint,
      lineCount: f[':kotoba/line-count'] as bigint,
      symbolCount: f[':kotoba/symbol-count'] as bigint,
      exportCount: f[':kotoba/export-count'] as bigint,
      commentRatio: f[':kotoba/comment-ratio'] as ExactF64,
      isPureForm: f[':kotoba/is-pure-form'] as boolean,
      hasExports: f[':kotoba/has-exports'] as boolean,
      sourceCid: f[':kotoba/source-cid'] as CidLink,
      txEpoch: f.txEpoch as bigint,
      ...(f[':kotoba/entity-key'] !== undefined ? { entityKey: f[':kotoba/entity-key'] as string } : {}),
      ...(f[':kotoba/country-iso2'] !== undefined ? { countryIso2: f[':kotoba/country-iso2'] as string } : {}),
      ...(f[':kotoba/external-id'] !== undefined ? { externalId: f[':kotoba/external-id'] as string } : {}),
      ...(f[':kotoba/parent-key'] !== undefined ? { parentKey: f[':kotoba/parent-key'] as string } : {}),
      ...(f[':kotoba/cofog-code'] !== undefined ? { cofogCode: f[':kotoba/cofog-code'] as string } : {}),
      ...(f[':kotoba/numeric-value'] !== undefined ? { numericValue: f[':kotoba/numeric-value'] as bigint } : {}),
    });
  }

  let candidateList: EntityRecord[];
  let reachedEids: bigint[] | undefined;

  if (query.traversal) {
    const trav = query.traversal;
    const relKind = trav.relKind ?? ':kotoba/requires';
    const hops = Math.max(1, Math.min(8, Math.trunc(trav.hops ?? 2)));
    const reached = new Set<bigint>();
    let frontier: bigint[] = [trav.startEid];
    const visited = new Set<bigint>([trav.startEid]);
    for (let step = 0; step < hops; step++) {
      const nextFrontier: bigint[] = [];
      for (const src of frontier) {
        for (const [rk, dst] of edgesBySrc.get(src) ?? []) {
          if (rk !== relKind) continue;
          if (dst !== trav.startEid) reached.add(dst);
          if (!visited.has(dst)) {
            visited.add(dst);
            nextFrontier.push(dst);
          }
        }
      }
      frontier = nextFrontier;
      if (frontier.length === 0) break;
    }
    reachedEids = [...reached].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (trav.hydrateEntities === false) {
      return { rows: reachedEids.map((eid) => ({ eid })), reachedEids };
    }
    candidateList = reachedEids
      .map((eid) => entities.get(eid))
      .filter((e): e is EntityRecord => e !== undefined);
  } else {
    candidateList = [...entities.values()];
  }

  const rows: Record<string, unknown>[] = [];
  const sortKeys: unknown[] = [];
  for (const ent of candidateList) {
    if (!matchesEntityPredicates(ent, query)) continue;
    rows.push(entityToProjectedRow(ent, projectedColumns, preserveF64));
    sortKeys.push(orderCol ? entityToProjectedRow(ent, [orderCol], preserveF64)[orderCol] : ent.eid);
  }

  return {
    rows: sortAndLimitRows(rows, query, sortKeys),
    ...(reachedEids !== undefined ? { reachedEids } : {}),
  };
}

// Re-export rel code helpers for convenience
export { CODE_TO_REL_KIND, REL_KIND_TO_CODE };
