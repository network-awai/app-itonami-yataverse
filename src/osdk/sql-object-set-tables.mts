import { declaredColumnTypes, type SqlArrowType } from '../ontology-sql-types.mts';
import { interfaceRow, type InterfaceScope } from './interface-sets.mts';
import type { ObjectTypeModel, OntologyModel } from './model.mts';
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

  function load(typeName: string): Map<string, Row> {
    let rows = index.get(typeName);
    if (rows) return rows;
    const type = modelStore.type(typeName);
    const table = sourceTable(typeName);
    const columns = Object.keys(type.properties).map((key) => [
      key, table.columnMap.get(key.toLowerCase()) ?? table.columnMap.get(key.replace(/[./-]/g, '_').toLowerCase()),
    ] as const);
    rows = new Map();
    for (const row of table.rows) {
      const projected = Object.fromEntries(columns.flatMap(([key, column]) =>
        column && Object.hasOwn(row, column) && row[column] != null ? [[key, row[column]]] : []));
      // CAR fact identifiers are serialized as strings. Read the key in the declared OSDK type.
      let key: unknown;
      try { key = modelStore.primaryKey(typeName, projected[type.primaryKey]); } catch { /* invalid stored key */ }
      const id = pkKey(key);
      if (!['string', 'number', 'boolean'].includes(typeof key) || rows.has(id)) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSqlObjectSetPrimaryKey', { objectType: typeName });
      }
      projected[type.primaryKey] = key;
      rows.set(id, projected);
      originals.set(projected, row);
    }
    index.set(typeName, rows);
    return rows;
  }

  return {
    context: {
      temporary, interfaces,
      store: {
        model, type: modelStore.type.bind(modelStore), primaryKey: modelStore.primaryKey.bind(modelStore),
        all: type => [...load(type).values()],
        get: (type, pk) => load(type).get(pkKey(pk)),
      },
    },
    sourceTable,
    sqlRow: row => originals.get(row)!,
  };
}

export function sqlInterfaceTable(name: string, scope: InterfaceScope, hits: Hit[]): SqlTable {
  const columns = Object.keys(scope.type.properties);
  return {
    name, rows: hits.map(hit => interfaceRow(scope, hit.type, hit.row)),
    tableKind: 'ontology', ontologyKind: 'interface', pkColumn: null, pkIndex: null,
    columnMap: new Map(columns.map(column => [column.toLowerCase(), column])),
    columnTypes: declaredColumnTypes(Object.fromEntries(columns.map(column => [column, scope.type.properties[column].dataType]))),
    palantirDeclaredCols: new Set(columns),
  };
}

export function sqlObjectSetTable(
  name: string, selection: ObjectSetResult, view: ReturnType<typeof sqlObjectSetView>,
): SqlTable {
  if (selection.scope) return sqlInterfaceTable(name, selection.scope, selection.hits);
  const [type] = selection.types;
  if (!type || selection.types.size !== 1) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedSqlObjectSetTypes', { tableName: name });
  }
  const table = view.sourceTable(type);
  const rows = [...new Set(selection.hits.map(hit => view.sqlRow(hit.row)))];
  // Provider columns are the ontology's declared schema, including when the set is empty.
  const columnMap = new Map([...table.columnMap].filter(([, key]) =>
    !table.palantirDeclaredCols || table.palantirDeclaredCols.has(key)));
  const pkColumn = table.pkColumn;
  const pkIndex = pkColumn ? new Map(rows.map(row => [String(row[pkColumn]), row])) : null;
  return { ...table, name, rows, columnMap, pkIndex };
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
