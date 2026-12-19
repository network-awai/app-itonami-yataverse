// Drop-in Foundry CARv2 Partial-Range ObjectSet Adapter (`openCarObjectSetV2`)
// for `worker/src/foundry-car-object-sets.mts`.
//
// Strictly additive under `src/snapshot-v2/` (zero PR #395 merge conflicts) and
// strictly ZERO `node:*` imports — 100% compatible with Node 22/24 AND Cloudflare `workerd`.

import type { LinkModel, ObjectTypeModel, OntologyModel, PropertyModel, WireDataType } from '../osdk/model.mts';
import type { SqlTable } from '../osdk/sql-object-set-tables.mts';
import {
  CARV2_PRAGMA,
  type AsyncRangeReader,
  type SyncRangeReader,
} from './carv2.mts';
import { SnapshotV2Error } from './codec.mts';
import type { SnapshotV2Manifest } from './layouts.mts';
import {
  openSnapshotV2SqlTables,
  type OpenSnapshotV2SqlOptions,
  type SnapshotV2SqlReadStats,
} from './sql-table-adapter.mts';

export type SnapshotContainerFormat = 'carv2' | 'carv1' | 'unknown';

/** Return true iff `bytes` begins with the canonical 11-byte CARv2 pragma. */
export function isCarV2Bytes(bytes: Uint8Array): boolean {
  if (bytes.length < CARV2_PRAGMA.length) return false;
  for (let i = 0; i < CARV2_PRAGMA.length; i++) {
    if (bytes[i] !== CARV2_PRAGMA[i]) return false;
  }
  return true;
}

/**
 * Inspect the leading bytes of a CAR buffer to distinguish CARv2 (`snapshot/v2`)
 * from CARv1 (`snapshot/v1`) without parsing the entire archive.
 */
export function detectSnapshotContainerFormat(bytes: Uint8Array): SnapshotContainerFormat {
  if (isCarV2Bytes(bytes)) return 'carv2';
  // CARv1 header starts with uvarint(headerLen) followed by CBOR map containing `version: 1` & `roots`.
  if (bytes.length >= 4 && bytes[0] > 0 && bytes[0] < 0x80) {
    const hdrStart = 1;
    const major = bytes[hdrStart] >> 5;
    if (major === 5) return 'carv1'; // CBOR map
  }
  return 'unknown';
}

export interface OpenCarObjectSetV2Options extends OpenSnapshotV2SqlOptions {
  /** Optional ontology model; if omitted, synthesized deterministically from loaded `SqlTable`s. */
  readonly model?: OntologyModel;
  /** Maximum scanned rows per ObjectSet query before failing closed. Default: `100_000`. */
  readonly maxRows?: number;
  /** Enforce `maxRows` scan charging on `all`/`get`/`filter`/`followLink`. Default: `true`. */
  readonly limitReads?: boolean;
}

export interface CarObjectSetV2View {
  readonly format: 'snapshot-v2';
  readonly basisCid: string;
  readonly rootCid: string;
  readonly manifest: SnapshotV2Manifest;
  readonly model: OntologyModel;
  readonly tables: Map<string, SqlTable>;
  readonly scannedRows: () => number;
  readonly readStats: () => SnapshotV2SqlReadStats;
  readonly sourceTable: (objectType: string) => SqlTable;
  readonly all: (objectType: string) => Record<string, unknown>[];
  readonly get: (objectType: string, pk: string | number | bigint | boolean) => Record<string, unknown> | undefined;
  readonly filter: (
    objectType: string,
    predicate: (row: Record<string, unknown>) => boolean,
  ) => Record<string, unknown>[];
  readonly followLink: (
    linkApiNameOrRel: string,
    sourceRow: Record<string, unknown>,
  ) => Record<string, unknown>[];
  readonly traverse2Hop: (startEid: bigint, relKind?: string) => Promise<bigint[]>;
  /** Returns a handle directly consumable by `executeSql` (`src/ontology-sql.mts`). */
  readonly toSqlSnapshot: () => {
    readonly rootCid: string;
    readonly basisCid: string;
    readonly tables: Map<string, SqlTable>;
    readonly branches: readonly [];
  };
}

function sqlArrowTypeToWireDataType(arrowType: unknown): WireDataType {
  if (arrowType === 'Boolean') return { type: 'boolean' };
  if (arrowType === 'Int32') return { type: 'integer' };
  if (arrowType === 'Int64') return { type: 'long' };
  if (arrowType === 'Float64') return { type: 'double' };
  if (arrowType === 'Date32') return { type: 'date' };
  if (arrowType === 'Timestamp') return { type: 'timestamp' };
  if (arrowType && typeof arrowType === 'object') {
    const obj = arrowType as Record<string, unknown>;
    if (obj.type === 'Decimal') {
      return { type: 'decimal', precision: obj.precision as number, scale: obj.scale as number };
    }
    if (obj.type === 'FixedSizeList') {
      return { type: 'vector', dimension: obj.listSize as number };
    }
  }
  return { type: 'string' };
}

function synthesizeOntologyModelFromTables(
  basisCid: string,
  tables: Map<string, SqlTable>,
): OntologyModel {
  const objectTypes: Record<string, ObjectTypeModel> = {};
  const links: LinkModel[] = [];

  for (const [, table] of tables.entries()) {
    if (table.ontologyKind === 'relation') {
      links.push({
        apiName: table.name,
        displayName: table.name,
        linkTypeId: table.name,
        sourceType: 'entities',
        targetType: 'entities',
        cardinality: 'MANY',
        sourceKey: 'src_eid',
        targetKey: 'dst_eid',
        foreignKeyProperty: 'src_eid',
      });
      continue;
    }
    const properties: Record<string, PropertyModel> = {};
    for (const colName of table.columnMap.values()) {
      const arrowType = table.columnTypes?.get(colName);
      properties[colName] = {
        dataType: sqlArrowTypeToWireDataType(arrowType),
        displayName: colName,
      };
    }
    const pk = table.pkColumn ?? 'eid';
    objectTypes[table.name] = {
      apiName: table.name,
      rid: `ri.ontology.yataverse.object-type.snapshot-v2.${table.name}`,
      displayName: table.name,
      pluralDisplayName: `${table.name}s`,
      primaryKey: pk,
      titleProperty: Object.hasOwn(properties, 'name') ? 'name' : pk,
      status: 'ACTIVE',
      visibility: 'NORMAL',
      properties,
    };
  }

  return {
    id: `snapshot-v2:${basisCid.slice(0, 16)}`,
    apiName: `snapshot-v2:${basisCid.slice(0, 16)}`,
    rid: `ri.ontology.yataverse.ontology.snapshot-v2.${basisCid.slice(0, 16)}`,
    displayName: `Snapshot v2 (${basisCid.slice(0, 16)})`,
    description: `Partial-range CARv2 snapshot/v2 ObjectSet view pinned to ${basisCid}`,
    objectTypes,
    links,
    actionTypes: {},
  };
}

/**
 * Open a `yataverse.ontology.snapshot/v2` CARv2 `0x0401` archive (over in-memory bytes,
 * `SyncRangeReader`, or async HTTP / Cloudflare R2 / Tiered `AsyncRangeReader`) as a
 * Foundry ObjectSet v2 view with partial-range hydration, `maxRows` scan bounds, and
 * Paged CSR link traversal.
 */
export async function openCarObjectSetV2(
  source: Uint8Array | SyncRangeReader | AsyncRangeReader,
  options: OpenCarObjectSetV2Options = {},
): Promise<CarObjectSetV2View> {
  const maxRows = options.maxRows ?? 100_000;
  const limitReads = options.limitReads ?? true;

  const handle = await openSnapshotV2SqlTables(source, options);
  const model = options.model ?? synthesizeOntologyModelFromTables(handle.basisCid, handle.tables);

  let scanned = 0;
  const chargeRows = (count: number): void => {
    if (!limitReads) return;
    scanned += count;
    if (scanned > maxRows) {
      throw new SnapshotV2Error(
        ':object-set/scan-limit-exceeded',
        `ObjectSet scan limit exceeded (${scanned} > maxRows ${maxRows})`,
      );
    }
  };

  const resolveTable = (name: string): SqlTable => {
    const tbl = handle.tables.get(name.toLowerCase());
    if (!tbl) {
      throw new SnapshotV2Error(':object-set/table-not-found', `objectType or relation table "${name}" not found`);
    }
    return tbl;
  };

  const linkAdjacencyCache = new Map<string, Map<string, bigint[]>>();
  const getLinkAdjacency = (relKey: string): Map<string, bigint[]> => {
    const normalized = relKey.toLowerCase();
    const cached = linkAdjacencyCache.get(normalized);
    if (cached) return cached;
    const relTable = handle.tables.get(normalized) ?? handle.tables.get('edges');
    const map = new Map<string, bigint[]>();
    if (relTable) {
      for (const row of relTable.rows) {
        if (relTable.name === 'edges' && String(row.rel_kind ?? '').toLowerCase() !== normalized) {
          continue;
        }
        const srcKey = String(row.src_eid);
        const dst = typeof row.dst_eid === 'bigint' ? row.dst_eid : BigInt(String(row.dst_eid));
        let list = map.get(srcKey);
        if (!list) {
          list = [];
          map.set(srcKey, list);
        }
        list.push(dst);
      }
    }
    linkAdjacencyCache.set(normalized, map);
    return map;
  };

  const all = (objectType: string): Record<string, unknown>[] => {
    const tbl = resolveTable(objectType);
    chargeRows(tbl.rows.length);
    return [...tbl.rows];
  };

  const get = (
    objectType: string,
    pk: string | number | bigint | boolean,
  ): Record<string, unknown> | undefined => {
    const tbl = resolveTable(objectType);
    chargeRows(1);
    const key = String(pk);
    if (tbl.pkIndex) {
      return tbl.pkIndex.get(key);
    }
    const pkCol = tbl.pkColumn ?? 'eid';
    return tbl.rows.find((r) => String(r[pkCol]) === key);
  };

  const filter = (
    objectType: string,
    predicate: (row: Record<string, unknown>) => boolean,
  ): Record<string, unknown>[] => {
    const tbl = resolveTable(objectType);
    chargeRows(tbl.rows.length);
    return tbl.rows.filter(predicate);
  };

  const followLink = (
    linkApiNameOrRel: string,
    sourceRow: Record<string, unknown>,
  ): Record<string, unknown>[] => {
    const srcEid = sourceRow.eid;
    if (srcEid === undefined || srcEid === null) return [];
    const adj = getLinkAdjacency(linkApiNameOrRel);
    const targetEids = adj.get(String(srcEid)) ?? [];
    const entitiesTable = handle.tables.get('entities');
    if (!entitiesTable) return [];
    const out: Record<string, unknown>[] = [];
    for (const dst of targetEids) {
      chargeRows(1);
      const hit = entitiesTable.pkIndex?.get(String(dst));
      if (hit) out.push(hit);
    }
    return out;
  };

  return {
    format: 'snapshot-v2',
    basisCid: handle.basisCid,
    rootCid: handle.rootCid,
    manifest: handle.manifest,
    model,
    tables: handle.tables,
    scannedRows: () => scanned,
    readStats: handle.readStats,
    sourceTable: resolveTable,
    all,
    get,
    filter,
    followLink,
    traverse2Hop: handle.traverse2Hop,
    toSqlSnapshot: () => ({
      rootCid: handle.rootCid,
      basisCid: handle.basisCid,
      tables: handle.tables,
      branches: [],
    }),
  };
}

/**
 * Format-aware dispatcher for `worker/src/foundry-car-object-sets.mts`:
 * automatically dispatches CARv2 (`snapshot/v2`) buffers to `openCarObjectSetV2`,
 * and delegates CARv1 buffers to `openV1Fallback` without disturbing legacy behavior.
 */
export async function dispatchCarObjectSet<TV1 = unknown>(
  bytes: Uint8Array,
  options: OpenCarObjectSetV2Options & {
    readonly openV1Fallback?: (carv1Bytes: Uint8Array) => TV1 | Promise<TV1>;
  } = {},
): Promise<CarObjectSetV2View | TV1> {
  const fmt = detectSnapshotContainerFormat(bytes);
  if (fmt === 'carv2') {
    return openCarObjectSetV2(bytes, options);
  }
  if (fmt === 'carv1' && options.openV1Fallback) {
    return options.openV1Fallback(bytes);
  }
  throw new SnapshotV2Error(
    ':car/unsupported-container-format',
    `detected container format "${fmt}" with no v1 fallback provided`,
  );
}
