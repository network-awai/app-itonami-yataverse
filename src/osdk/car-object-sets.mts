import { withModifiers, type PropertyModifiers } from './property-modifiers.mts';
import { parseOntologyType } from '../ontology-sql-types.mts';
import { interfaceScopes, type InterfaceDeclaration } from './interface-sets.mts';
import type { OntologyModel, LinkModel } from './model.mts';
import { sqlObjectSetView, type SqlTable } from './sql-object-set-tables.mts';
import { pkKey, StoreError, type PrimaryKey } from './store.mts';

export type Identity = Pick<OntologyModel, 'rid' | 'apiName' | 'displayName' | 'description'>;
export type SnapshotRegistry = {
  objectTypes: Array<{
    id: string; name: string; key: string[];
    attributes?: Record<string, string>; derivedProperties?: Record<string, unknown>;
    propertyModifiers?: Record<string, PropertyModifiers>;
    implements?: string[]; propertyMapping?: Record<string, Record<string, string>>;
    linkMapping?: Record<string, Record<string, string[]>>;
  }>;
  interfaces?: InterfaceDeclaration[];
  actionTypes?: OntologyModel['actionTypes'];
  relations: Array<{
    rid: string; sourceObjectType: string; targetObjectType: string;
    sourceRelationApiName: string; targetRelationApiName: string;
  }>;
};

export function carObjectSetSchema(ontology: Identity, registry: SnapshotRegistry, maxRows: number) {
  const objectTypes: OntologyModel['objectTypes'] = Object.fromEntries(registry.objectTypes.flatMap(type => {
    if (type.key.length !== 1) return [];
    const [primaryKey] = type.key;
    const entries = Object.entries(type.attributes ?? {});
    for (const [key, derived] of Object.entries(type.derivedProperties ?? {})) {
      const declared = derived && typeof derived === 'object' && 'type' in derived && typeof derived.type === 'string'
        ? derived.type : 'any';
      entries.push([key, declared]);
    }
    if (!Object.hasOwn(type.attributes ?? {}, primaryKey)) entries.push([primaryKey, 'string']);
    const properties = Object.fromEntries(entries.map(([key, declared]) => {
      const dataType = parseOntologyType(declared);
      const config = type.propertyModifiers && Object.hasOwn(type.propertyModifiers, key) ? type.propertyModifiers[key] : undefined;
      return [key, { dataType: config === undefined ? dataType : withModifiers(dataType, config) }];
    }));
    return [[type.id, {
      apiName: type.id, displayName: type.name, pluralDisplayName: type.name,
      primaryKey, titleProperty: Object.hasOwn(properties, 'name') ? 'name' : primaryKey,
      status: 'ACTIVE', visibility: 'NORMAL', properties,
    }]];
  }));
  const links: LinkModel[] = [];
  const relationCols = new Map<LinkModel, { sourceColumn: string; targetColumn: string }>();
  const pairSides = new Map<LinkModel, 'A' | 'B'>();
  const addLink = (side: 'A' | 'B', rid: string, source: string, target: string, apiName: string, sourceColumn: string, targetColumn: string) => {
    const src = objectTypes[source];
    const dst = objectTypes[target];
    if (!src || !dst) return;
    const link: LinkModel = {
      apiName, displayName: apiName, sourceType: source, targetType: target, linkTypeId: rid,
      cardinality: 'MANY', sourceKey: src.primaryKey, targetKey: dst.primaryKey, foreignKeyProperty: '',
    };
    links.push(link);
    pairSides.set(link, side);
    relationCols.set(link, { sourceColumn, targetColumn });
  };
  for (const rel of registry.relations ?? []) {
    const source = rel.sourceObjectType;
    const target = rel.targetObjectType;
    const sourceColumn = `${target}_${rel.targetRelationApiName}`;
    const targetColumn = `${source}_${rel.sourceRelationApiName}`;
    addLink('A', rel.rid, source, target, rel.sourceRelationApiName, sourceColumn, targetColumn);
    addLink('B', rel.rid, target, source, rel.targetRelationApiName, targetColumn, sourceColumn);
  }
  const model: OntologyModel = { ...ontology, id: ontology.apiName, objectTypes, links, actionTypes: registry.actionTypes ?? {} };

  const declarations = (registry.interfaces ?? []).map(iface => {
    const implementingTypes = registry.objectTypes.filter(type =>
      type.implements?.includes(iface.id) || (iface.rid && type.implements?.includes(iface.rid)));
    return {
      ...iface, implementingTypes: implementingTypes.map(type => type.id),
      propertyMapping: Object.fromEntries(implementingTypes.map(type => [
        type.id, type.propertyMapping?.[iface.id] ?? (iface.rid ? type.propertyMapping?.[iface.rid] : undefined) ?? {},
      ])),
      linkMapping: Object.fromEntries(implementingTypes.map(type => [
        type.id, type.linkMapping?.[iface.id] ?? (iface.rid ? type.linkMapping?.[iface.rid] : undefined) ?? {},
      ])),
    };
  });
  const interfaces = interfaceScopes(model, declarations);

  function viewTables(tables: Map<string, SqlTable>, limitReads = false) {
    const view = sqlObjectSetView(model, tables, undefined, interfaces);
    let scannedRows = 0;
    function chargeRows(count: number) {
      if (limitReads && (scannedRows += count) > maxRows) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'ObjectSetScanLimitExceeded', { maxScanRows: maxRows });
      }
    }
    if (limitReads) {
      const { all, get } = view.context.store;
      const checkedTypes = new Set<string>();
      view.context.store.all = type => {
        chargeRows(view.sourceTable(type).rows.length);
        checkedTypes.add(type);
        return all(type);
      };
      view.context.store.get = (type, pk) => {
        if (!checkedTypes.has(type)) {
          chargeRows(view.sourceTable(type).rows.length);
          checkedTypes.add(type);
        }
        chargeRows(1);
        return get(type, pk);
      };
    }
    const indexes = new Map<LinkModel, Map<string, Set<PrimaryKey>>>();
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
          let key: string;
          let target: PrimaryKey;
          try {
            key = pkKey(view.context.store.primaryKey(link.sourceType, row[columns.sourceColumn]));
            target = view.context.store.primaryKey(link.targetType, row[columns.targetColumn]);
          } catch (failure) {
            if (failure instanceof StoreError && failure.errorName === 'InvalidPrimaryKey') continue;
            throw failure;
          }
          let matches = index.get(key);
          if (!matches) {
            matches = new Set();
            index.set(key, matches);
          }
          matches.add(target);
        }
        indexes.set(link, index);
      }
      const targets = index.get(pkKey(source[link.sourceKey]));
      if (!targets) return [];
      return [...targets].flatMap(pk => {
        const row = view.context.store.get(link.targetType, pk);
        return row ? [row] : [];
      });
    };
    return view;
  }

  return { model, interfaces, declarations, pairSides, view: viewTables };
}
