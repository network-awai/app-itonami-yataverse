import type { OntologyModel } from '../../src/osdk/model.mts';
import { evaluateObjectSet } from '../../src/osdk/query.mts';
import { addSqlProviderTables, sqlObjectSetTable, sqlObjectSetView, type MaterializeSqlProviders, type SqlTable } from '../../src/osdk/sql-object-set-tables.mts';
import { carObjectSetSchema, type Identity, type SnapshotRegistry } from './foundry-car-object-sets.mts';

type Json = Record<string, any>;

export function workerSqlTableProviders(
  ontology: Identity, registry: SnapshotRegistry, definitions: Map<string, Json>, maxRows: number,
  fixedTables: Map<string, SqlTable>,
): MaterializeSqlProviders {
  const schema = carObjectSetSchema(ontology, registry, maxRows);
  return (tables) => {
    const view = schema.view(tables);
    function* evaluateProviders() {
      yield* fixedTables;
      for (const [name, definition] of definitions) {
        yield [name, sqlObjectSetTable(name, evaluateObjectSet(definition, view.context), view)] as const;
      }
    }
    return addSqlProviderTables(tables, evaluateProviders(), maxRows);
  };
}

export function catalogSqlTableProviders(
  model: OntologyModel, definitions: Map<string, Json>, maxRows: number,
): MaterializeSqlProviders {
  return (tables) => {
    const view = sqlObjectSetView(model, tables);
    function* evaluateProviders() {
      for (const [name, definition] of definitions) {
        const selection = evaluateObjectSet(definition, view.context);
        yield [name, sqlObjectSetTable(name, selection, view)] as const;
      }
    }
    return addSqlProviderTables(tables, evaluateProviders(), maxRows);
  };
}
