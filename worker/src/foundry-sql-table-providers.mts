import { parseOntologyType } from '../../src/ontology-sql-types.mts';
import { interfaceScopes, type InterfaceDeclaration } from '../../src/osdk/interface-sets.mts';
import type { OntologyModel, LinkModel } from '../../src/osdk/model.mts';
import { evaluateObjectSet } from '../../src/osdk/query.mts';
import { addSqlProviderTables, sqlObjectSetTable, sqlObjectSetView, type MaterializeSqlProviders, type SqlTable } from '../../src/osdk/sql-object-set-tables.mts';
import { StoreError, type PrimaryKey } from '../../src/osdk/store.mts';

type Json = Record<string, any>;
type Identity = Pick<OntologyModel, 'rid' | 'apiName' | 'displayName' | 'description'>;
type SnapshotRegistry = {
  objectTypes: Array<{
    id: string; name: string; key: string[];
    attributes?: Record<string, string>; derivedProperties?: Record<string, unknown>;
    implements?: string[]; propertyMapping?: Record<string, Record<string, string>>;
  }>;
  interfaces?: InterfaceDeclaration[];
  relations: Array<{
    rid: string; sourceObjectType: string; targetObjectType: string;
    sourceRelationApiName: string; targetRelationApiName: string;
  }>;
};

export function workerSqlTableProviders(
  ontology: Identity, registry: SnapshotRegistry, definitions: Map<string, Json>, maxRows: number,
  fixedTables: Map<string, SqlTable>,
): MaterializeSqlProviders {
  const objectTypes: OntologyModel['objectTypes'] = Object.fromEntries(registry.objectTypes.flatMap(type => {
    if (type.key.length !== 1) return [];
    const [primaryKey] = type.key;
    const entries = Object.entries(type.attributes ?? {});
    for (const key of Object.keys(type.derivedProperties ?? {})) entries.push([key, 'any']);
    if (!Object.hasOwn(type.attributes ?? {}, primaryKey)) entries.push([primaryKey, 'string']);
    const properties = Object.fromEntries(entries.map(([key, type]) => [key, { dataType: parseOntologyType(type) }]));
    return [[type.id, {
      apiName: type.id, displayName: type.name, pluralDisplayName: type.name,
      primaryKey, titleProperty: Object.hasOwn(properties, 'name') ? 'name' : primaryKey,
      status: 'ACTIVE', visibility: 'NORMAL', properties,
    }]];
  }));
  const links: LinkModel[] = [];
  const relationCols = new Map<LinkModel, { sourceColumn: string; targetColumn: string }>();
  const addLink = (rid: string, source: string, target: string, apiName: string, sourceColumn: string, targetColumn: string) => {
    const src = objectTypes[source];
    const dst = objectTypes[target];
    if (!src || !dst) return;
    const link: LinkModel = {
      apiName, displayName: apiName, sourceType: source, targetType: target, linkTypeId: rid,
      cardinality: 'MANY', sourceKey: src.primaryKey, targetKey: dst.primaryKey, foreignKeyProperty: '',
    };
    links.push(link);
    relationCols.set(link, { sourceColumn, targetColumn });
  };
  for (const rel of registry.relations ?? []) {
    const source = rel.sourceObjectType;
    const target = rel.targetObjectType;
    const sourceColumn = `${target}_${rel.targetRelationApiName}`;
    const targetColumn = `${source}_${rel.sourceRelationApiName}`;
    addLink(rel.rid, source, target, rel.sourceRelationApiName, sourceColumn, targetColumn);
    addLink(rel.rid, target, source, rel.targetRelationApiName, targetColumn, sourceColumn);
  }
  const model: OntologyModel = { ...ontology, id: ontology.apiName, objectTypes, links, actionTypes: {} };

  const interfaces = interfaceScopes(model, (registry.interfaces ?? []).map(iface => {
    const implementingTypes = registry.objectTypes.filter(type =>
      type.implements?.includes(iface.id) || (iface.rid && type.implements?.includes(iface.rid)));
    return {
      ...iface, implementingTypes: implementingTypes.map(type => type.id),
      propertyMapping: Object.fromEntries(implementingTypes.map(type => [
        type.id, type.propertyMapping?.[iface.id] ?? (iface.rid ? type.propertyMapping?.[iface.rid] : undefined) ?? {},
      ])),
    };
  }));

  return (tables) => {
    const view = sqlObjectSetView(model, tables, undefined, interfaces);
    const indexes = new Map<LinkModel, Map<string, PrimaryKey[]>>();
    let builtLinks = 0;
    view.context.followLink = (link, source) => {
      let index = indexes.get(link);
      if (!index) {
        index = new Map();
        const table = tables.get(link.linkTypeId.toLowerCase());
        const columns = relationCols.get(link)!;
        for (const row of table?.rows ?? []) {
          if (++builtLinks > maxRows) throw new StoreError(400, 'INVALID_ARGUMENT', 'OntologyQueryNestedObjectSetTooLarge', {
            nestedObjectSetSize: builtLinks, maxAllowedNestedObjectSetSize: maxRows,
          });
          const key = row[columns.sourceColumn];
          const target = row[columns.targetColumn];
          if (key == null || target == null) continue;
          const str = String(key);
          let matches = index.get(str);
          if (!matches) {
            matches = [];
            index.set(str, matches);
          }
          matches.push(target as PrimaryKey);
        }
        indexes.set(link, index);
      }
      const targets = index.get(String(source[link.sourceKey])) ?? [];
      return targets.flatMap(pk => view.context.store.get(link.targetType, pk) ?? []);
    };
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
