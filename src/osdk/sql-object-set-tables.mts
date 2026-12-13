import type { OrderedHits } from './object-set-reads.mts';
import { LinkPairs, pairTable, type LinkPair } from './link-pairs.mts';
import { declaredColumnTypes, type SqlArrowType } from '../ontology-sql-types.mts';
import { interfaceRow, type InterfaceScope } from './interface-sets.mts';
import type { ObjectTypeModel, OntologyModel, PropertyModel } from './model.mts';
import type { EvalContext, Hit, ObjectSetResult } from './query.mts';
import { OntologyStore, StoreError, pkKey, type Row } from './store.mts';

export type SqlTable = {
  name: string;
  rows: Row[];
  columnMap: Map<string, string>;
  columnTypes?: Map<string, SqlArrowType>;
  tableKind: string;
  ontologyKind?: string;
  pkColumn?: string | null;
  pkIndex?: Map<string, Row> | null;
  palantirDeclaredCols?: ReadonlySet<string> | null;
};

type SqlTables = Map<string, SqlTable>;

export type MaterializeSqlProviders = (tables: SqlTables, schemaOnly: boolean) => SqlTables;

export function sqlTableFromObjectRows(name: string, type: ObjectTypeModel, rows: Row[]): SqlTable {
  const pkColumn = type.primaryKey;
  const columnNames = Object.keys(type.properties);
  return {
    name, rows, pkColumn, pkIndex: new Map(rows.map(row => [String(row[pkColumn]), row])),
    columnMap: new Map(columnNames.map(column => [column.toLowerCase(), column])),
    columnTypes: declaredColumnTypes(Object.fromEntries(columnNames.map(column => [column, type.properties[column].dataType]))),
    tableKind: 'ontology', ontologyKind: 'objectType', palantirDeclaredCols: new Set(columnNames),
  };
}

export function sqlObjectSetView(
  model: OntologyModel, tables: SqlTables, temporary: EvalContext['temporary'] = new Map(),
  interfaces: readonly InterfaceScope[] = [],
): {
  context: EvalContext;
  sourceTable: (type: string) => SqlTable;
  sqlRow: (row: Row) => Row;
  orderedBase: (name: string, orderBy?: { fields?: { field: string; direction?: string }[] }) => OrderedHits | undefined;
} {
  const modelStore = new OntologyStore(model);
  const index = new Map<string, Map<string, Row>>();
  const originals = new WeakMap<Row, Row>();
  const sourceTable = (type: string) => {
    modelStore.type(type);
    const table = tables.get(type.toLowerCase());
    if (table?.ontologyKind !== 'objectType' || table.name !== type) {
      throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: type });
    }
    return table;
  };

  function projector(typeName: string) {
    const type = modelStore.type(typeName);
    const table = sourceTable(typeName);
    const columns = Object.keys(type.properties).map((key) => [
      key, table.columnMap.get(key.toLowerCase()) ?? table.columnMap.get(key.replace(/[./-]/g, '_').toLowerCase()),
    ] as const);
    function project(row: Row): Row {
      const projected = Object.fromEntries(columns.flatMap(([key, column]) => {
        const value = column && Object.hasOwn(row, column) ? row[column] : undefined;
        return value == null ? [] : [[key, value]];
      }));
      originals.set(projected, row);
      return projected;
    }
    return { type, table, project };
  }

  // Unfiltered concrete types are commonly stored in string primary-key
  // order. Check the entire key sequence, including off-page rows, before
  // using offsets. Overlays, invalid keys and alternate orders fall back
  // to the normal typed store and sort.
  const orderedBase: ReturnType<typeof sqlObjectSetView>['orderedBase'] = (name, orderBy) => {
    const { type, table, project } = projector(name);
    const key = type.primaryKey;
    const column = table.columnMap.get(key.toLowerCase()) ?? table.columnMap.get(key.replace(/[./-]/g, '_').toLowerCase());
    const fields = orderBy?.fields ?? [];
    if (!column || column !== table.pkColumn || type.properties[key]?.dataType.type !== 'string'
        || fields.length > 1 || (fields.length && fields[0].field.split('.').pop() !== key)) return;
    const { rows } = table;
    let previous: string | undefined;
    for (const row of rows) {
      const value = row[column];
      if (!Object.hasOwn(row, column) || typeof value !== 'string'
          || (previous !== undefined && value <= previous)) return;
      previous = value;
    }
    const descending = String(fields[0]?.direction).toLowerCase() === 'desc';
    function *range(start: number, end: number) {
      for (let i = start; i < end && i < rows.length; i++) {
        yield { type: name, row: project(rows[descending ? rows.length - 1 - i : i]) };
      }
    }
    return {
      length: rows.length,
      range,
      slice: (start, end) => Array.from(range(start, end)),
      [Symbol.iterator]: () => range(0, rows.length),
    };
  };

  function load(typeName: string): Map<string, Row> {
    let rows = index.get(typeName);
    if (rows) return rows;
    const { type, table, project } = projector(typeName);
    rows = new Map();
    for (const row of table.rows) {
      const projected = project(row);
      // CAR fact identifiers are serialized as strings. Read the key in the declared OSDK type.
      let key: unknown;
      try { key = modelStore.primaryKey(typeName, projected[type.primaryKey]); } catch { /* invalid stored key */ }
      const id = pkKey(key);
      if (!['string', 'number', 'boolean'].includes(typeof key) || rows.has(id)) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSqlObjectSetPrimaryKey', { objectType: typeName });
      }
      projected[type.primaryKey] = key;
      rows.set(id, projected);
    }
    index.set(typeName, rows);
    return rows;
  }

  let pairs: LinkPairs | undefined;
  function loadPairs() {
    const edges: LinkPair[] = [];
    for (const link of model.links) {
      if (link.pairSide !== 'A') continue;
      const { rid, source, target } = pairTable(model, link.linkTypeId);
      const table = tables.get(rid.toLowerCase());
      if (table?.ontologyKind !== 'relation') continue;
      for (const row of table.rows) {
        edges.push({ relationRid: link.linkTypeId, sourceKey: modelStore.primaryKey(link.sourceType, row[source]),
          targetKey: modelStore.primaryKey(link.targetType, row[target]) });
      }
    }
    return new LinkPairs(edges);
  }

  return {
    context: {
      temporary, interfaces,
      store: {
        model, type: modelStore.type.bind(modelStore), primaryKey: modelStore.primaryKey.bind(modelStore),
        linkTargets: (link, key) => (pairs ??= loadPairs()).targets(link, key),
        all: type => [...load(type).values()],
        get: (type, pk) => load(type).get(pkKey(pk)),
      },
    },
    sourceTable, orderedBase,
    sqlRow: row => originals.get(row)!,
  };
}

export function sqlInterfaceTable(name: string, scope: InterfaceScope, hits: Hit[],
  derivedProperties?: Record<string, PropertyModel>): SqlTable {
  const properties = { ...scope.type.properties, ...derivedProperties };
  const columns = Object.keys(properties);
  return {
    name, rows: hits.map(hit => ({ ...interfaceRow(scope, hit.type, hit.row), ...hit.derived })),
    tableKind: 'ontology', ontologyKind: 'interface', pkColumn: null, pkIndex: null,
    columnMap: new Map(columns.map(column => [column.toLowerCase(), column])),
    columnTypes: declaredColumnTypes(Object.fromEntries(columns.map(column => [column, properties[column].dataType]))),
    palantirDeclaredCols: new Set(columns),
  };
}

export function sqlObjectSetTable(
  name: string, selection: ObjectSetResult, view: ReturnType<typeof sqlObjectSetView>,
): SqlTable {
  if (selection.scope) return sqlInterfaceTable(name, selection.scope, selection.hits, selection.derivedProperties);
  const [type] = selection.types;
  if (!type || selection.types.size !== 1) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedSqlObjectSetTypes', { tableName: name });
  }
  const table = view.sourceTable(type);
  const unique = new Map<Row, Row>();
  for (const hit of selection.hits) {
    const row = view.sqlRow(hit.row);
    unique.set(row, hit.derived ? { ...row, ...hit.derived } : row);
  }
  const rows = [...unique.values()];
  // Provider columns are the ontology's declared schema, including when the set is empty.
  const columnMap = new Map([...table.columnMap].filter(([, key]) =>
    !table.palantirDeclaredCols || table.palantirDeclaredCols.has(key)));
  const columnTypes = new Map(table.columnTypes);
  const derivedTypes = declaredColumnTypes(Object.fromEntries(Object.entries(selection.derivedProperties ?? {})
    .map(([column, property]) => [column, property.dataType])));
  for (const column of Object.keys(selection.derivedProperties ?? {})) {
    const key = column.toLowerCase();
    if (columnMap.has(key)) throw new StoreError(400, 'INVALID_ARGUMENT', 'DerivedPropertyNameConflict', { property: column });
    columnMap.set(key, column);
  }
  for (const [column, type] of derivedTypes) columnTypes.set(column, type);
  const pkColumn = table.pkColumn;
  const pkIndex = pkColumn ? new Map(rows.map(row => [String(row[pkColumn]), row])) : null;
  return { ...table, name, rows, columnMap, columnTypes, pkIndex, palantirDeclaredCols: new Set(columnMap.values()) };
}

export function addSqlProviderTables(
  tables: SqlTables, providers: Iterable<readonly [string, SqlTable]>, maxRows: number,
): SqlTables {
  const combined = new Map(tables);
  let rows = 0;
  for (const [name, provider] of providers) {
    if (combined.has(name)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'SqlTableProviderNameConflict', { tableName: name });
    }
    rows += provider.rows.length;
    if (rows > maxRows) throw new StoreError(400, 'INVALID_ARGUMENT', 'OntologyQueryNestedObjectSetTooLarge', {
      nestedObjectSetSize: rows, maxAllowedNestedObjectSetSize: maxRows,
    });
    combined.set(name, provider);
  }
  return combined;
}
