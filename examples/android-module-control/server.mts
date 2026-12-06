import { launcherDemoCatalog } from './launcher-demo.mts';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { designReferences, products, productReferences, productRelationships } from './products.mts';
import { androidApps, integrationQaEvidence, integrationQaItems, terms } from './integration-qa.mts';
import { modulePolicies } from './catalog.mts';
import { screenCapabilities, screenCapabilityBindings } from './screen-capabilities.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';

export const model: OntologyModel = JSON.parse(readFileSync(new URL('./model.json', import.meta.url), 'utf8'));

export async function startModuleControl(token: string) {
  const server = await startOsdkServer({ models: [model], token, seed: false });
  try {
    server.stores.get(model.id)!.replaceAll({
      AndroidModulePolicy: modulePolicies,
      AwaiProduct: products,
      AwaiAndroidApp: androidApps,
      AwaiTerm: terms,
      AndroidIntegrationQaItem: integrationQaItems,
      AndroidIntegrationQaEvidence: integrationQaEvidence,
      ...launcherDemoCatalog,
      AwaiProductRelationship: productRelationships,
      AwaiDesignReference: designReferences,
      AwaiProductReference: productReferences,
      AndroidScreenCapability: screenCapabilities,
      AndroidScreenCapabilityBinding: screenCapabilityBindings,
    });
    return server;
  } catch (error) {
    await server.close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await startModuleControl(process.env.ANDROID_MODULE_TOKEN ?? '');
  console.log(server.url);
}
