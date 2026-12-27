import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateCheckedSdk, type WireOntologyDefinition } from '../../src/osdk/generate-sdk.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { ontologyV2 } from '../../src/osdk/object-wire.mts';
import { ontologyFullMetadata } from '../../src/osdk/ontology-metadata.mts';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const modelPath = path.join(root, 'src/osdk/fixtures/world-twin-forecast.model.json');
const wireOutPath = path.join(root, 'ontology/world-twin-forecast/wire-metadata.json');
const sdkOutDir = path.join(root, 'osdk/generated/world-twin-forecast');

const model = JSON.parse(readFileSync(modelPath, 'utf8')) as OntologyModel;
const metadataDraft = ontologyFullMetadata(
  { apiName: model.apiName, rid: model.rid, displayName: model.displayName, description: model.description },
  model,
  [],
  { actions: true, datasources: false },
);
const ontology = ontologyV2(model, metadataDraft);
const metadata = ontologyFullMetadata(ontology, model, [], { actions: true, datasources: false }) as unknown as WireOntologyDefinition;

writeFileSync(wireOutPath, JSON.stringify(metadata, null, 2) + '\n');
rmSync(sdkOutDir, { recursive: true, force: true });
await generateCheckedSdk(metadata, 'world-twin-forecast-sdk', sdkOutDir);

console.log(
  `world-twin-forecast SDK generated: ${Object.keys(metadata.objectTypes).length} objects, `
  + `${Object.keys(metadata.actionTypes).length} actions -> ${path.relative(root, sdkOutDir)}`,
);
