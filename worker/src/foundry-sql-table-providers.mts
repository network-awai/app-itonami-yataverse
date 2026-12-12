import type { OntologyModel } from '../../src/osdk/model.mts';
import { evaluateObjectSet } from '../../src/osdk/query.mts';
import { addSqlProviderTables, sqlObjectSetTable, sqlObjectSetView, type MaterializeSqlProviders, type SqlTable } from '../../src/osdk/sql-object-set-tables.mts';
import { carObjectSetSchema, type Identity, type SnapshotRegistry } from '../../src/osdk/car-object-sets.mts';

type Json = Record<string, any>;

export function workerSqlTableProviders(
  ontology: Identity, registry: SnapshotRegistry, definitions: Map<string, Json>, maxRows: number,
  fixedTables: Map<string, SqlTable>,
): MaterializeSqlProviders {
  const schema = carObjectSetSchema(ontology, registry, maxRows);
  return (tables, schemaOnly) => {
    const view = schema.view(tables);
    const context = { ...view.context, validateFilterSchema: schemaOnly };
    function* evaluateProviders() {
      yield* fixedTables;
      for (const [name, definition] of definitions) {
        yield [name, sqlObjectSetTable(name, evaluateObjectSet(definition, context), view)] as const;
      }
    }
    return addSqlProviderTables(tables, evaluateProviders(), maxRows);
  };
}

export function catalogSqlTableProviders(
  model: OntologyModel, definitions: Map<string, Json>, maxRows: number,
): MaterializeSqlProviders {
  return (tables, schemaOnly) => {
    const view = sqlObjectSetView(model, tables);
    const context = { ...view.context, validateFilterSchema: schemaOnly };
    function* evaluateProviders() {
      for (const [name, definition] of definitions) {
        const selection = evaluateObjectSet(definition, context);
        yield [name, sqlObjectSetTable(name, selection, view)] as const;
      }
    }
    return addSqlProviderTables(tables, evaluateProviders(), maxRows);
  };
}
