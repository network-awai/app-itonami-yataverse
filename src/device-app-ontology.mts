import { buildOntologySnapshot } from './ontology.mts';
import manifest from './fixtures/device-app-v0.1/manifest-v0.1.json' with { type: 'json' };
import initial from './fixtures/device-app-v0.1/initial.json' with { type: 'json' };
import updated from './fixtures/device-app-v0.1/updated.json' with { type: 'json' };
import model from './fixtures/device-app-v0.1/model.json' with { type: 'json' };

export { model };

const snapshots = { initial, updated };
const built = new Map();

export function loadDeviceAppOntologies() {
  for (const [version, fixture] of Object.entries(snapshots)) {
    if (built.has(version)) continue;
    const { dataRootCid, sourceBlockCid } = manifest.snapshots[version];
    if (dataRootCid !== model.snapshotRoots[version] || sourceBlockCid !== fixture.sourceBlockCid
      || manifest.fixtureVersion !== model.fixtureVersion
      || fixture.schemaVersion !== model.schemaVersion || fixture.mappingVersion !== model.mappingVersion
      || fixture.vocabularyVersion !== model.vocabularyVersion) {
      throw new Error('Inconsistent device-app fixture versions');
    }

    const rows = {
      device: Object.entries(fixture.devices).map(([deviceId, fields]) => ({ ...fields, deviceId })),
      app: Object.entries(fixture.apps).map(([appId, fields]) => ({ ...fields, appId })),
      appRelease: Object.entries(fixture.appReleases).map(([releaseCid, fields]) => ({ ...fields, releaseCid })),
      installation: fixture.inventories.flatMap(({ device, scope, installations }) =>
        installations.map(({ id, appId, releaseCid }) =>
          ({ installationId: id, deviceId: device, scopeId: scope, appId, releaseCid }))),
    };
    const facts = [];
    const objectTypes = [];
    const connectors = [];
    for (const type of model.objectTypes) {
      const { apiName, primaryKey, properties, optionalProperties, entity } = type;
      const attributes = Object.fromEntries(Object.entries(properties)
        .filter(([name]) => !optionalProperties.includes(name)));
      objectTypes.push({ id: apiName, name: entity, attributes, key: [primaryKey] });
      const connectorId = `device-app-fixture.${apiName}`;
      connectors.push({ id: connectorId, objectType: apiName });
      const keys = new Set();
      for (const row of rows[apiName]) {
        const key = row[primaryKey];
        if (typeof key !== 'string' || !key || keys.has(key)) throw new Error(`Invalid key for ${apiName}`);
        keys.add(key);
        facts.push({ ...row, id: key, connectorId });
      }
    }
    for (const link of model.links) {
      const outward = link.multiplicity === 'one-to-many';
      const from = outward ? link.target : link.source;
      const to = outward ? link.source : link.target;
      const targetKey = model.objectTypes.find(({ apiName }) => apiName === to).primaryKey;
      const keys = new Set(rows[to].map((row) => row[targetKey]));
      if (rows[from].some((row) => !keys.has(row[link.foreignKey]))) {
        throw new Error(`Dangling fixture link ${link.apiName}`);
      }
    }

    const apiName = `device-app-v0.1-${version}`;
    const snapshot = buildOntologySnapshot({ id: apiName, includeDefaults: false, objectTypes, connectors, facts });
    built.set(version, {
      apiName,
      snapshot,
      dataRootCid,
      sourceBlockCid,
      // Deny the entire synthetic view if a snapshot dependency is denied.
      cids: [...snapshot.blocks.keys(), dataRootCid, sourceBlockCid,
        ...rows.appRelease.flatMap(({ releaseCid, manifestCid, bundleCid, definitionCid }) =>
          [releaseCid, manifestCid, bundleCid, definitionCid].filter(Boolean))],
    });
  }
  return [...built.values()];
}
