import { readFile } from 'node:fs/promises';
import { buildOntologySnapshot, projectTables, verifyOntologySnapshot } from '../../src/ontology.mjs';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { OntologyStore, type Row } from '../../src/osdk/store.mts';
import { createCatalog } from './catalog.mts';

export const model: OntologyModel = JSON.parse(await readFile(
  new URL('./yataverse-architecture.model.json', import.meta.url), 'utf8',
));
const columnName = (name: string) => name.replace(/[A-Z]/g, (letter, index) =>
  (index === 0 ? '' : '_') + letter.toLowerCase());

export function buildCatalogSnapshot() {
  const catalog = createCatalog();
  const store = new OntologyStore(model);
  store.replaceAll(catalog);
  if (store.count() !== Object.values(catalog).flat().length) throw new Error('Duplicate catalog keys');

  const objectTypes = Object.values(model.objectTypes).map(type => ({
    id: columnName(type.apiName), name: type.displayName, key: [columnName(type.primaryKey)],
    attributes: Object.fromEntries(Object.entries(type.properties).map(([name, property]) =>
      [columnName(name), property.dataType.type])),
  }));
  const connectors = objectTypes.map(type => ({
    id: `architecture.catalog.${type.id}`, name: 'Yataverse architecture catalog',
    objectType: type.id, status: 'implemented',
  }));
  const facts = Object.values(model.objectTypes).flatMap(type => store.all(type.apiName).map(row => ({
    ...Object.fromEntries(Object.keys(type.properties).map(name => [columnName(name), row[name]])),
    id: row[type.primaryKey], connectorId: `architecture.catalog.${columnName(type.apiName)}`,
  })));
  const joinMappings = model.links.filter(link => link.cardinality === 'ONE').map(link => {
    for (const row of store.all(link.sourceType)) {
      const target = row[link.sourceKey];
      if (typeof target !== 'string' || !store.get(link.targetType, target)) {
        throw new Error(`Invalid link ${link.sourceType}.${link.sourceKey}`);
      }
    }
    const leftType = columnName(link.sourceType);
    return {
      name: `${leftType}_${columnName(link.apiName)}`, leftType, rightType: columnName(link.targetType),
      leftKey: columnName(link.sourceKey), rightKey: columnName(link.targetKey),
    };
  });
  return buildOntologySnapshot({
    id: model.id, baseIri: 'urn:yataverse:architecture:', includeDefaults: false,
    objectTypes, connectors, facts, joinMappings,
  });
}

export function catalogRows(snapshot: ReturnType<typeof verifyOntologySnapshot>): Record<string, Row[]> {
  const tables = projectTables(snapshot);
  return Object.fromEntries(Object.values(model.objectTypes).map(type => [
    type.apiName, tables.get(columnName(type.apiName)).rows.map(row =>
      Object.fromEntries(Object.keys(type.properties).map(name => [name, row[columnName(name)]]))),
  ]));
}
