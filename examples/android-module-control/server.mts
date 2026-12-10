import { launcherDemoCatalog } from './launcher-demo.mts';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { designReferences, products, productReferences, productRelationships } from './products.mts';
import { androidApps, integrationQaEvidence, integrationQaItems, terms } from './integration-qa.mts';
import { modulePolicies } from './catalog.mts';
import { moduleMaturityChecks } from './maturity.mts';
import { experienceQualityEvaluations } from './experience-quality.mts';
import { surfaceCoverageCatalog } from './surface-coverage.mts';
import { pcNavigation, previewSetupSteps, themeChoices } from './native-preview.mts';
import { nativeDesignBindings } from './native-design-bindings.mts';
import { nativeAcceptanceRecords } from './native-acceptance.mts';
import { awaiAccountCatalog } from './awai-account.mts';
import { initialAppUxCatalog } from './initial-app-ux.mts';
import { generationQualificationCatalog } from './generation-qualification.mts';
import { murakumoOpenAiApiCatalog } from './murakumo-openai-contract.mts';
import type { inspectLauncherHome } from './visual-qa.mts';
import { desktopPlatformComponents, desktopPlatformLayers } from './desktop-platform-components.mts';
import { desktopFlags, desktopConfigurationMethods } from './desktop-configuration.mts';
import { setupWizardManifestComponents, setupWizardCustomizationAreas, setupWizardDeviceRules, setupWizardSources } from './setupwizard-inventory.mts';
import { launcherS1SourceAnchors, launcherPrototypeMotions } from './launcher-s1-design.mts';
import { desktopExperienceCatalog } from './desktop-experience.mts';
import { desktopDesignTokens } from './desktop-design-tokens.mts';
import { androidPlatform, designComponentsWithReferences, desktopDesignTokenUses, nativeAnchorFor } from './design-authority.mts';
import { desktopReferenceMappings } from './desktop-reference.mts';
import { screenCapabilities, screenCapabilityBindings } from './screen-capabilities.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';

export const model: OntologyModel = JSON.parse(readFileSync(new URL('./model.json', import.meta.url), 'utf8'));

type VisualObservations = ReturnType<typeof inspectLauncherHome>;
const recordedVisualObservations: VisualObservations = JSON.parse(
  readFileSync(new URL('./visual-qa-observations.json', import.meta.url), 'utf8'),
);

export async function startModuleControl(token: string, visualObservations: VisualObservations = []) {
  const server = await startOsdkServer({ models: [model], token, seed: false });
  try {
    server.stores.get(model.id)!.replaceAll({
      AndroidPlatform: [androidPlatform],
      AndroidDesktopPlatformLayer: desktopPlatformLayers,
      AndroidDesktopPlatformComponent: desktopPlatformComponents,
      AndroidLauncherSourceAnchor: launcherS1SourceAnchors,
      AndroidLauncherPrototypeMotion: launcherPrototypeMotions,
      AndroidDesktopFeatureFlag: desktopFlags,
      AndroidDesktopConfigurationMethod: desktopConfigurationMethods,
      AndroidSetupWizardManifestComponent: setupWizardManifestComponents,
      AndroidSetupWizardCustomization: setupWizardCustomizationAreas,
      AndroidSetupWizardDeviceRule: setupWizardDeviceRules,
      AndroidSetupWizardSource: setupWizardSources,
      AndroidModulePolicy: modulePolicies,
      AndroidModuleMaturityCheck: moduleMaturityChecks,
      AndroidExperienceQualityEvaluation: experienceQualityEvaluations,
      ...surfaceCoverageCatalog,
      AndroidNativeDesignBinding: nativeDesignBindings,
      AndroidNativeAcceptance: nativeAcceptanceRecords,
      AndroidVisualQaObservation: [...recordedVisualObservations, ...visualObservations],
      ...awaiAccountCatalog,
      ...initialAppUxCatalog,
      ...generationQualificationCatalog,
      ...murakumoOpenAiApiCatalog,
      AndroidPreviewSetupStep: previewSetupSteps,
      AndroidPreviewNavigationPolicy: [pcNavigation],
      AndroidThemeChoice: themeChoices,
      ...desktopExperienceCatalog,
      AndroidDesktopReferenceMapping: desktopReferenceMappings.map(row => ({ ...row, ...nativeAnchorFor(row.mappingId) })),
      AndroidDesktopDesignToken: desktopDesignTokens,
      AndroidDesktopDesignComponent: designComponentsWithReferences,
      AndroidDesktopDesignTokenUse: desktopDesignTokenUses,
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
  const report = process.env.ANDROID_VISUAL_QA_REPORT;
  const observations = report ? JSON.parse(readFileSync(report, 'utf8')) : [];
  const server = await startModuleControl(process.env.ANDROID_MODULE_TOKEN ?? '', observations);
  console.log(server.url);
}
