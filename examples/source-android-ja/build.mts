import * as fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { generateClientSdkVersionTwoPointZero, type WireOntologyDefinition } from '@osdk/generator';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../../src/ontology.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { OntologyStore, type Row } from '../../src/osdk/store.mts';
import { assertPackIntegrity, catalog } from './catalog.mts';

export const model: OntologyModel = JSON.parse(
  readFileSync(new URL('./source-android-ja.model.json', import.meta.url), 'utf8'),
);

const tableName = (name: string) => name.replace(/[A-Z]/g, (letter, index) => (
  (index === 0 ? '' : '_') + letter.toLowerCase()
));

export function verifiedSourceAndroidCatalog(rows: Record<string, Row[]> = catalog, modelDefinition = model) {
  assertPackIntegrity(rows);
  const store = new OntologyStore(modelDefinition);
  const keys = new Map<string, Set<unknown>>();
  const facts = [];
  const objectTypes = [];
  const connectors = [];

  for (const name of Object.keys(rows)) store.type(name);
  for (const type of Object.values(modelDefinition.objectTypes)) {
    const name = tableName(type.apiName);
    const connectorId = `source-android-ja.catalog.${name}`;
    const attributes = Object.fromEntries(
      Object.entries(type.properties).map(([property, metadata]) => [tableName(property), metadata.dataType.type]),
    );
    objectTypes.push({ id: name, name: type.displayName, key: [tableName(type.primaryKey)], attributes });
    connectors.push({ id: connectorId, name: 'source.android.com (?hl=ja) redistributable pack catalog', objectType: name, status: 'implemented' });
    const primaryKeys = new Set<unknown>();
    keys.set(type.apiName, primaryKeys);

    for (const row of rows[type.apiName] ?? []) {
      for (const [property, metadata] of Object.entries(type.properties)) {
        const value = row[property];
        let valid = false;
        switch (metadata.dataType.type) {
          case 'integer':
            valid = typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
            break;
          case 'double':
            valid = typeof value === 'number' && Number.isFinite(value);
            break;
          case 'boolean':
            valid = typeof value === 'boolean';
            break;
          default:
            valid = typeof value === 'string' && value.trim().length > 0;
            break;
        }
        if (!valid) throw new Error(`Missing or invalid ${type.apiName}.${property}`);
      }
      const normalized = store.normalizeRow(type.apiName, row);
      const id = normalized[type.primaryKey];
      if (primaryKeys.has(id)) throw new Error(`Duplicate key ${type.apiName}/${id}`);
      primaryKeys.add(id);
      const columns = Object.fromEntries(Object.entries(normalized).map(([key, value]) => [tableName(key), value]));
      facts.push({ ...columns, id, connectorId });
    }
  }

  const joinMappings = modelDefinition.links.filter((link) => link.cardinality === 'ONE').map((link) => {
    const targetKeys = keys.get(link.targetType);
    for (const row of rows[link.sourceType] ?? []) {
      if (!targetKeys?.has(row[link.sourceKey])) {
        throw new Error(`Dangling link ${link.sourceType}.${link.apiName}: ${String(row[link.sourceKey])}`);
      }
    }
    const leftType = tableName(link.sourceType);
    return {
      name: `${leftType}_${tableName(link.apiName)}`,
      leftType,
      rightType: tableName(link.targetType),
      leftKey: tableName(link.sourceKey),
      rightKey: tableName(link.targetKey),
    };
  });

  const snapshot = buildOntologySnapshot({
    id: modelDefinition.id,
    baseIri: 'urn:yataverse:source-android-ja:',
    includeDefaults: false,
    objectTypes,
    connectors,
    facts,
    joinMappings,
  });
  return verifyOntologySnapshot(snapshot.carBytes, { expectedBasisCid: snapshot.basisCid });
}

export async function startSourceAndroidCatalog(
  directory: string,
  modelDefinition = model,
  rows: Record<string, Row[]> = catalog,
) {
  const snapshot = verifiedSourceAndroidCatalog(rows, modelDefinition);
  await fs.mkdir(directory, { recursive: true });
  const store = new OntologyStore(modelDefinition, directory);
  store.replaceAll(rows);
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: [modelDefinition], dataDir: directory, token, seed: false });
  return { ...server, token, snapshot };
}

export async function writeSourceAndroidCatalog(directory: string) {
  await fs.mkdir(directory, { recursive: true });
  const output = await fs.mkdtemp(join(directory, 'source-android-ja-'));
  const server = await startSourceAndroidCatalog(join(output, 'store'));
  try {
    const response = await fetch(new URL(`/api/v2/ontologies/${model.id}/fullMetadata`, server.url), {
      headers: { authorization: `Bearer ${server.token}` },
    });
    if (!response.ok) throw new Error(`Yataverse Foundry metadata read failed (${response.status})`);
    const metadata = await response.json() as WireOntologyDefinition;
    const sdkDirectory = join(output, 'sdk');
    await generateClientSdkVersionTwoPointZero(
      { ...metadata, actionTypesFullMetadata: {} },
      'source-android-ja-sdk',
      fs,
      sdkDirectory,
      'module',
    );

    const carPath = join(output, 'source-android-ja.car');
    const rowsPath = join(output, 'rows.json');
    await Promise.all([
      fs.writeFile(carPath, server.snapshot.carBytes),
      fs.writeFile(rowsPath, JSON.stringify(catalog, null, 2) + '\n'),
    ]);
    return {
      output,
      sdkDirectory,
      carPath,
      rowsPath,
      basisCid: server.snapshot.basisCid,
      stats: server.snapshot.stats,
    };
  } finally {
    await server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await writeSourceAndroidCatalog('.agent-output'), null, 2));
}
