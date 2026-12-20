import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateCheckedSdk, type WireOntologyDefinition } from '../../src/osdk/generate-sdk.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { ontologyV2 } from '../../src/osdk/object-wire.mts';
import { ontologyFullMetadata } from '../../src/osdk/ontology-metadata.mts';
import { fullMetadata } from '../../src/osdk/object-wire.mts';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const modelPath = path.join(root, 'src/osdk/fixtures/arbitrage-trade.model.json');
const wireOutPath = path.join(root, 'ontology/arbitrage-trade/wire-metadata.json');
const sdkOutDir = path.join(root, 'osdk/generated/arbitrage-trade');

const model = JSON.parse(readFileSync(modelPath, 'utf8')) as OntologyModel;
const metadataDraft = ontologyFullMetadata(
  { apiName: model.apiName, rid: model.rid, displayName: model.displayName, description: model.description },
  model,
  [],
  { actions: true, datasources: false },
);
const ontology = ontologyV2(model, metadataDraft);
const metadata = ontologyFullMetadata(ontology, model, [], { actions: true, datasources: false }) as unknown as WireOntologyDefinition;

// The stock generator resolves every link target from its local object map.
// Keep foreign ownership in the model and wire metadata, and inline the
// imported Torihiki metadata only for the generated client view.
const generatedMetadata = {
  ...metadata,
  objectTypes: {
    ...metadata.objectTypes,
    ...Object.fromEntries(Object.entries(model.importedObjectTypes ?? {}).map(([name, type]) => [name, {
      ...fullMetadata(model, type, []),
    }])),
  },
} as unknown as WireOntologyDefinition;

writeFileSync(wireOutPath, JSON.stringify(metadata, null, 2) + '\n');
rmSync(sdkOutDir, { recursive: true, force: true });
await generateCheckedSdk(generatedMetadata, 'arbitrage-trade-sdk', sdkOutDir);

console.log(`arbitrage-trade SDK generated: ${Object.keys(metadata.objectTypes).length} objects, ${Object.keys(metadata.actionTypes).length} actions -> ${path.relative(root, sdkOutDir)}`);
