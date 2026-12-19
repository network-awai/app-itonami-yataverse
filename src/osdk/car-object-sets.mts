import { withModifiers, type PropertyModifiers } from './property-modifiers.mts';
import { parseOntologyType } from '../ontology-sql-types.mts';
import { carSharedModel, type CarSharedProperty } from './car-shared-properties.mts';
import { registryInterfaces } from './interface-inheritance.mts';
import { interfaceScopes, type InterfaceDeclaration } from './interface-sets.mts';
import type { OntologyModel, LinkModel } from './model.mts';
import { sqlObjectSetView, type SqlTable } from './sql-object-set-tables.mts';
import { pkKey, StoreError, type PrimaryKey } from './store.mts';

export type Identity = Pick<OntologyModel, 'rid' | 'apiName' | 'displayName' | 'description'>;
export type SnapshotRegistry = {
  objectTypes: Array<{
    id: string; name: string; key: string[]; titleProperty?: string;
    attributes?: Record<string, string>; derivedProperties?: Record<string, unknown>;
    propertyModifiers?: Record<string, PropertyModifiers>;
    defaultCipherChannelRids?: Record<string, string>;
    sharedPropertyTypeMapping?: Record<string, string>;
    implements?: string[]; propertyMapping?: Record<string, Record<string, string>>;
    linkMapping?: Record<string, Record<string, string[]>>;
  }>;
  sharedPropertyTypes?: Record<string, CarSharedProperty>;
  interfaces?: InterfaceDeclaration[];
  actionTypes?: OntologyModel['actionTypes'];
  relations: Array<{
    rid: string; sourceObjectType: string; targetObjectType: string;
    sourceRelationApiName: string; targetRelationApiName: string;
    backingObjectType?: string; sourceKeyColumn?: string; targetKeyColumn?: string;
    links?: readonly unknown[];
  }>;
};

export function carObjectSetSchema(ontology: Identity, registry: SnapshotRegistry, maxRows: number) {
  const objectTypes: OntologyModel['objectTypes'] = Object.fromEntries(registry.objectTypes.flatMap(type => {
    if (type.key.length !== 1) return [];
    const [primaryKey] = type.key;
    // A caller may supply a registry directly, without snapshot normalization.
    const title = type.titleProperty;
    if (title !== undefined && (typeof title !== 'string' || !title
        || (title !== primaryKey && !Object.hasOwn(type.attributes ?? {}, title)))) {
      throw new Error('Invalid title property for ' + type.id);
    }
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
      const channels = type.defaultCipherChannelRids;
      return [key, { dataType: config === undefined ? dataType : withModifiers(dataType, config),
        ...(channels && Object.hasOwn(channels, key) && { defaultCipherChannelRid: channels[key] }) }];
    }));
    return [[type.id, {
      ...(type.sharedPropertyTypeMapping ? { sharedPropertyTypeMapping: type.sharedPropertyTypeMapping } : {}),
      apiName: type.id, displayName: type.name, pluralDisplayName: type.name,
      primaryKey, titleProperty: title ?? (Object.hasOwn(properties, 'name') ? 'name' : primaryKey),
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
      apiName, displayName: apiName, sourceType: source, targetType: target, linkTypeId: rid, metadataForward: side === 'A',
      cardinality: 'MANY', sourceKey: src.primaryKey, targetKey: dst.primaryKey, foreignKeyProperty: '',
    };
    links.push(link);
    pairSides.set(link, side);
    relationCols.set(link, { sourceColumn, targetColumn });
    return link;
  };
  // A join table, static edges, or an implicit column name is not authority to
  // write an endpoint. Only bind a unique, explicitly declared scalar FK.
  const backing = new Map<string, { one: LinkModel; many: LinkModel; field: string }[]>();
  const counts = new Map<string, number>();
  const declarationsByType = new Map(registry.objectTypes.map(type => [type.id, type]));
  for (const rel of registry.relations ?? []) {
    counts.set(rel.rid, (counts.get(rel.rid) ?? 0) + 1);
    const source = rel.sourceObjectType;
    const target = rel.targetObjectType;
    const sourceColumn = `${target}_${rel.targetRelationApiName}`;
    const targetColumn = `${source}_${rel.sourceRelationApiName}`;
    const a = addLink('A', rel.rid, source, target, rel.sourceRelationApiName, sourceColumn, targetColumn);
    const b = addLink('B', rel.rid, target, source, rel.targetRelationApiName, targetColumn, sourceColumn);
    if (!a || !b || !rel.backingObjectType || rel.links?.length) continue;
    for (const [one, many, key, field] of [
      [a, b, rel.sourceKeyColumn, rel.targetKeyColumn],
      [b, a, rel.targetKeyColumn, rel.sourceKeyColumn],
    ] as const) {
      if (one.sourceType !== rel.backingObjectType || key !== one.sourceKey || !field
          || field === key || field === 'connectorId') continue;
      const owner = declarationsByType.get(one.sourceType)!;
      if (!Object.hasOwn(owner.attributes ?? {}, field) || Object.hasOwn(owner.derivedProperties ?? {}, field)) continue;
      const type = objectTypes[one.sourceType].properties[field].dataType.type;
      if (!['string', 'boolean', 'byte', 'short', 'integer', 'long', 'date', 'timestamp'].includes(type)
          || type !== objectTypes[one.targetType].properties[one.targetKey].dataType.type) continue;
      const column = JSON.stringify([one.sourceType, field]);
      const candidates = backing.get(column) ?? [];
      candidates.push({ one, many, field });
      backing.set(column, candidates);
    }
  }
  for (const candidates of backing.values()) {
    if (candidates.length !== 1) continue;
    const [{ one, many, field }] = candidates;
    if (counts.get(one.linkTypeId) !== 1) continue;
    one.cardinality = 'ONE';
    one.foreignKeyProperty = many.foreignKeyProperty = field;
  }
  const model: OntologyModel = { ...ontology, id: ontology.apiName, objectTypes, links, actionTypes: registry.actionTypes ?? {} };

  if (registry.sharedPropertyTypes) model.sharedPropertyTypes = carSharedModel(registry.sharedPropertyTypes);
  const declarations = registryInterfaces(registry);
  const interfaces = interfaceScopes(model, declarations);

  function viewTables(tables: Map<string, SqlTable>, limitReads = false, sourceRows = 0) {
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
      // A verified CAR bounds its own source. Give each object table one
      // pass, sharing the actual number of facts across all concrete types.
      // Repeated reads and link traversal still spend the query budget.
      let remaining = sourceRows > maxRows ? sourceRows : 0;
      function readSource(type: string) {
        const count = view.sourceTable(type).rows.length;
        if (!checkedTypes.has(type) && count <= remaining) remaining -= count;
        else chargeRows(count);
        checkedTypes.add(type);
      }
      const orderedBase = view.orderedBase;
      view.orderedBase = (type, orderBy) => {
        const hits = orderedBase(type, orderBy);
        if (hits) readSource(type);
        return hits;
      };
      view.context.store.all = type => {
        readSource(type);
        return all(type);
      };
      view.context.store.get = (type, pk) => {
        if (!checkedTypes.has(type)) readSource(type);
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
