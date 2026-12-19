import { defineAction, defineLink, defineObject } from '@osdk/maker';

const text = { type: 'string' } as const;
export const aospPlatform = defineObject({
  apiName: 'AndroidPlatform', displayName: 'Android platform', pluralDisplayName: 'Android platforms',
  primaryKeyPropertyApiName: 'platformId', titlePropertyApiName: 'name',
  properties: {
    platformId: text, name: text, authority: text, precedence: text,
    namingRule: text, referenceRule: text, experienceRoles: text, tokenRule: text,
  },
});

export const modulePolicy = defineObject({
  apiName: 'AndroidModulePolicy', displayName: 'Android module policy', pluralDisplayName: 'Android module policies',
  primaryKeyPropertyApiName: 'moduleId', titlePropertyApiName: 'name',
  properties: {
    moduleId: text, platformId: text, name: text, implementation: text, adoption: text, moduleTarget: text,
    applicability: text, developmentUpdate: text, productionUpdate: text, evidence: text, upstream: text,
    validationScope: text,
  },
});

defineLink({
  apiName: 'platform-module-policies',
  one: { object: aospPlatform, metadata: { apiName: 'modulePolicies' } },
  toMany: { object: modulePolicy, metadata: { apiName: 'platform' } },
  manyForeignKeyProperty: 'platformId',
});

export const maturityCheck = defineObject({
  apiName: 'AndroidModuleMaturityCheck', displayName: 'Android module maturity check',
  pluralDisplayName: 'Android module maturity checks',
  primaryKeyPropertyApiName: 'checkId', titlePropertyApiName: 'name',
  properties: {
    checkId: text, moduleId: text, name: text, changeKind: text, upstreamBehavior: text,
    awaiBehavior: text, vmStatus: text, observation: text, observedEnvironment: text,
    deviceStatus: text, nextAcceptance: text, awaiSourceUrl: text,
  },
});

defineLink({
  apiName: 'module-maturity-checks',
  one: { object: modulePolicy, metadata: { apiName: 'maturityChecks' } },
  toMany: { object: maturityCheck, metadata: { apiName: 'policy' } },
  manyForeignKeyProperty: 'moduleId',
});

export const desktopPlatformLayer = defineObject({
  apiName: 'AndroidDesktopPlatformLayer', displayName: 'Android desktop platform layer',
  pluralDisplayName: 'Android desktop platform layers', primaryKeyPropertyApiName: 'layerId',
  titlePropertyApiName: 'name',
  properties: { layerId: text, platformId: text, name: text, responsibility: text },
});

defineLink({
  apiName: 'platform-desktop-layers',
  one: { object: aospPlatform, metadata: { apiName: 'desktopLayers' } },
  toMany: { object: desktopPlatformLayer, metadata: { apiName: 'platform' } },
  manyForeignKeyProperty: 'platformId',
});

export const desktopPlatformComponent = defineObject({
  apiName: 'AndroidDesktopPlatformComponent', displayName: 'Android desktop platform component',
  pluralDisplayName: 'Android desktop platform components', primaryKeyPropertyApiName: 'componentId',
  titlePropertyApiName: 'name',
  properties: {
    componentId: text, layerId: text, name: text, functionLabel: text, status: text,
    finding: text, designBindingId: text,
  },
});

defineLink({
  apiName: 'desktop-layer-components',
  one: { object: desktopPlatformLayer, metadata: { apiName: 'components' } },
  toMany: { object: desktopPlatformComponent, metadata: { apiName: 'layer' } },
  manyForeignKeyProperty: 'layerId',
});

export const desktopFeatureFlag = defineObject({
  apiName: 'AndroidDesktopFeatureFlag', displayName: 'Android desktop feature flag',
  pluralDisplayName: 'Android desktop feature flags', primaryKeyPropertyApiName: 'flagId',
  titlePropertyApiName: 'flagName',
  properties: {
    flagId: text, flagName: text, group: text, purpose: text, componentId: text, declarationStatus: text,
    packageName: text, declarationUrl: text, publicPackage: text, publicSourceUrl: text,
    accessMode: text, effectiveValue: text, validation: text,
  },
});

defineLink({
  apiName: 'desktop-platform-component-flags',
  one: { object: desktopPlatformComponent, metadata: { apiName: 'flags' } },
  toMany: { object: desktopFeatureFlag, metadata: { apiName: 'component' } },
  manyForeignKeyProperty: 'componentId',
});

export const desktopConfigurationMethod = defineObject({
  apiName: 'AndroidDesktopConfigurationMethod', displayName: 'Android desktop configuration method',
  pluralDisplayName: 'Android desktop configuration methods', primaryKeyPropertyApiName: 'methodId',
  titlePropertyApiName: 'name',
  properties: { methodId: text, name: text, purpose: text, deploymentImpact: text, platformId: text },
});

defineLink({
  apiName: 'platform-desktop-configuration-methods',
  one: { object: aospPlatform, metadata: { apiName: 'desktopConfigurationMethods' } },
  toMany: { object: desktopConfigurationMethod, metadata: { apiName: 'platform' } },
  manyForeignKeyProperty: 'platformId',
});

export const setupWizardManifestComponent = defineObject({
  apiName: 'AndroidSetupWizardManifestComponent', displayName: 'SetupWizard manifest component',
  pluralDisplayName: 'SetupWizard manifest components', primaryKeyPropertyApiName: 'componentId',
  titlePropertyApiName: 'name',
  properties: {
    componentId: text, moduleId: text, name: text, canonicalName: text, purpose: text, stepId: text,
    componentKind: text, manifest: text, baseline: text, baselineCanonicalName: text, coverageStatus: text,
  },
});

defineLink({
  apiName: 'module-setupwizard-manifest-components',
  one: { object: modulePolicy, metadata: { apiName: 'manifestComponents' } },
  toMany: { object: setupWizardManifestComponent, metadata: { apiName: 'policy' } },
  manyForeignKeyProperty: 'moduleId',
});

export const setupWizardCustomization = defineObject({
  apiName: 'AndroidSetupWizardCustomization', displayName: 'SetupWizard customization',
  pluralDisplayName: 'SetupWizard customizations', primaryKeyPropertyApiName: 'areaId', titlePropertyApiName: 'name',
  properties: { areaId: text, moduleId: text, name: text, mechanism: text, difficulty: text, estimateBasis: text },
});

defineLink({
  apiName: 'module-setupwizard-customizations',
  one: { object: modulePolicy, metadata: { apiName: 'customizations' } },
  toMany: { object: setupWizardCustomization, metadata: { apiName: 'policy' } },
  manyForeignKeyProperty: 'moduleId',
});

export const setupWizardDeviceRule = defineObject({
  apiName: 'AndroidSetupWizardDeviceRule', displayName: 'SetupWizard device flow rule',
  pluralDisplayName: 'SetupWizard device flow rules', primaryKeyPropertyApiName: 'ruleId', titlePropertyApiName: 'name',
  properties: {
    ruleId: text, moduleId: text, name: text, phone: text, tablet: text, desktop: text,
    headless: text, status: text, condition: text,
  },
});

defineLink({
  apiName: 'module-setupwizard-device-rules',
  one: { object: modulePolicy, metadata: { apiName: 'deviceRules' } },
  toMany: { object: setupWizardDeviceRule, metadata: { apiName: 'policy' } },
  manyForeignKeyProperty: 'moduleId',
});

export const setupWizardSource = defineObject({
  apiName: 'AndroidSetupWizardSource', displayName: 'SetupWizard source reference',
  pluralDisplayName: 'SetupWizard source references', primaryKeyPropertyApiName: 'sourceId', titlePropertyApiName: 'name',
  properties: { sourceId: text, moduleId: text, name: text, url: text },
});

defineLink({
  apiName: 'module-setupwizard-sources',
  one: { object: modulePolicy, metadata: { apiName: 'setupSources' } },
  toMany: { object: setupWizardSource, metadata: { apiName: 'policy' } },
  manyForeignKeyProperty: 'moduleId',
});

export const experienceQuality = defineObject({
  apiName: 'AndroidExperienceQualityEvaluation', displayName: 'Android experience quality evaluation',
  pluralDisplayName: 'Android experience quality evaluations',
  primaryKeyPropertyApiName: 'evaluationId', titlePropertyApiName: 'name',
  properties: {
    evaluationId: text, checkId: text, dimension: text, name: text, procedure: text,
    passCondition: text, verdict: text, finding: text, scope: text, evidence: text,
  },
});

defineLink({
  apiName: 'maturity-check-quality-evaluations',
  one: { object: maturityCheck, metadata: { apiName: 'qualityEvaluations' } },
  toMany: { object: experienceQuality, metadata: { apiName: 'maturityCheck' } },
  manyForeignKeyProperty: 'checkId',
});

export const surfaceOperation = defineObject({
  apiName: 'AndroidSurfaceOperation', displayName: 'Android surface operation',
  pluralDisplayName: 'Android surface operations',
  primaryKeyPropertyApiName: 'operationId', titlePropertyApiName: 'name',
  properties: {
    operationId: text, moduleId: text, pageId: text, nativeDesignBindingId: text, name: text, applicability: text,
    operation: text, expected: text, verdict: text, evidence: text,
  },
});

defineLink({
  apiName: 'module-surface-operations',
  one: { object: modulePolicy, metadata: { apiName: 'surfaceOperations' } },
  toMany: { object: surfaceOperation, metadata: { apiName: 'policy' } },
  manyForeignKeyProperty: 'moduleId',
});

export const nativeDesignBinding = defineObject({
  apiName: 'AndroidNativeDesignBinding', displayName: 'Android native design binding',
  pluralDisplayName: 'Android native design bindings',
  primaryKeyPropertyApiName: 'bindingId', titlePropertyApiName: 'name',
  properties: {
    bindingId: text, moduleId: text, pageId: text, name: text, canonicalName: text, nativeElement: text, changeKind: text,
    platformContract: text, designGap: text, upstreamUrl: text, implementationUrl: text,
    figmaNodeId: text, figmaUrl: text, designStatus: text,
  },
});

defineLink({
  apiName: 'module-native-design-bindings',
  one: { object: modulePolicy, metadata: { apiName: 'nativeDesignBindings' } },
  toMany: { object: nativeDesignBinding, metadata: { apiName: 'policy' } },
  manyForeignKeyProperty: 'moduleId',
});

export const nativeAcceptance = defineObject({
  apiName: 'AndroidNativeAcceptance', displayName: 'Android native acceptance',
  pluralDisplayName: 'Android native acceptance records',
  primaryKeyPropertyApiName: 'checkId', titlePropertyApiName: 'name',
  properties: {
    checkId: text, name: text, nativeDesignBindingId: text, target: text, observedOn: text,
    figmaUrl: text, expected: text, sourceEvidence: text, apkStatus: text, apkSha256: text,
    vmRunId: text, vmEnvironment: text, vmStatus: text, vmEvidence: text,
    physicalStatus: text, blocker: text,
  },
});

defineLink({
  apiName: 'native-design-binding-acceptance',
  one: { object: nativeDesignBinding, metadata: { apiName: 'nativeAcceptance' } },
  toMany: { object: nativeAcceptance, metadata: { apiName: 'nativeDesignBinding' } },
  manyForeignKeyProperty: 'nativeDesignBindingId',
});

defineLink({
  apiName: 'native-design-binding-surface-operations',
  one: { object: nativeDesignBinding, metadata: { apiName: 'operations' } },
  toMany: { object: surfaceOperation, metadata: { apiName: 'nativeDesignBinding' } },
  manyForeignKeyProperty: 'nativeDesignBindingId',
});

defineLink({
  apiName: 'native-design-binding-platform-components',
  one: { object: nativeDesignBinding, metadata: { apiName: 'platformComponents' } },
  toMany: { object: desktopPlatformComponent, metadata: { apiName: 'nativeDesign' } },
  manyForeignKeyProperty: 'designBindingId',
});

const integer = { type: 'integer' } as const;
export const launcherSourceAnchor = defineObject({
  apiName: 'AndroidLauncherSourceAnchor', displayName: 'Launcher source anchor',
  pluralDisplayName: 'Launcher source anchors', primaryKeyPropertyApiName: 'anchorId',
  titlePropertyApiName: 'name',
  properties: { anchorId: text, componentId: text, path: text, symbols: text, behavior: text, name: text, revision: text, sourceUrl: text },
});

defineLink({
  apiName: 'desktop-platform-component-source-anchors',
  one: { object: desktopPlatformComponent, metadata: { apiName: 'sourceAnchors' } },
  toMany: { object: launcherSourceAnchor, metadata: { apiName: 'component' } },
  manyForeignKeyProperty: 'componentId',
});

export const launcherPrototypeMotion = defineObject({
  apiName: 'AndroidLauncherPrototypeMotion', displayName: 'Launcher prototype motion',
  pluralDisplayName: 'Launcher prototype motions', primaryKeyPropertyApiName: 'motionId',
  titlePropertyApiName: 'motionId',
  properties: {
    motionId: text, componentId: text, fromState: text, toState: text, trigger: text, animation: text,
    durationMs: integer, easing: text, behavior: text, figmaFromUrl: text, figmaToUrl: text, status: text,
  },
});

defineLink({
  apiName: 'desktop-platform-component-prototype-motions',
  one: { object: desktopPlatformComponent, metadata: { apiName: 'prototypeMotions' } },
  toMany: { object: launcherPrototypeMotion, metadata: { apiName: 'component' } },
  manyForeignKeyProperty: 'componentId',
});

export const previewSetupStep = defineObject({
  apiName: 'AndroidPreviewSetupStep', displayName: 'Android preview setup step',
  pluralDisplayName: 'Android preview setup steps', primaryKeyPropertyApiName: 'stepId',
  titlePropertyApiName: 'name',
  properties: {
    stepId: text, name: text, action: text, description: text, nativeDesignBindingId: text,
    position: integer, previousId: text, nextId: text, condition: text, nativeGap: text, nativeStatus: text, sourceUrl: text,
  },
});

defineLink({
  apiName: 'native-design-binding-preview-steps',
  one: { object: nativeDesignBinding, metadata: { apiName: 'previewSteps' } },
  toMany: { object: previewSetupStep, metadata: { apiName: 'nativeBinding' } },
  manyForeignKeyProperty: 'nativeDesignBindingId',
});

defineLink({
  apiName: 'preview-step-manifest-components',
  one: { object: previewSetupStep, metadata: { apiName: 'manifestComponents' } },
  toMany: { object: setupWizardManifestComponent, metadata: { apiName: 'previewStep' } },
  manyForeignKeyProperty: 'stepId',
});

export const previewNavigationPolicy = defineObject({
  apiName: 'AndroidPreviewNavigationPolicy', displayName: 'Android preview navigation policy',
  pluralDisplayName: 'Android preview navigation policies', primaryKeyPropertyApiName: 'navigationPolicyId',
  titlePropertyApiName: 'name',
  properties: {
    navigationPolicyId: text, stepId: text, name: text, controls: text, appliesTo: text,
    nativeMode: text, nativeStatus: text,
  },
});

defineLink({
  apiName: 'preview-step-navigation-policies',
  one: { object: previewSetupStep, metadata: { apiName: 'navigationPolicies' } },
  toMany: { object: previewNavigationPolicy, metadata: { apiName: 'step' } },
  manyForeignKeyProperty: 'stepId',
});

export const themeChoice = defineObject({
  apiName: 'AndroidThemeChoice', displayName: 'Android theme choice',
  pluralDisplayName: 'Android theme choices', primaryKeyPropertyApiName: 'themeId',
  titlePropertyApiName: 'name',
  properties: { themeId: text, name: text, description: text, colorScheme: text, position: integer },
});

const percentage = { type: 'double' } as const;
export const surfaceMetrics = defineObject({
  apiName: 'AndroidSurfaceMetrics', displayName: 'Android surface metrics',
  pluralDisplayName: 'Android surface metrics',
  primaryKeyPropertyApiName: 'moduleId', titlePropertyApiName: 'name',
  properties: {
    moduleId: text, name: text, pages: integer, operations: integer, passCount: integer,
    failCount: integer, partialCount: integer, blockedCount: integer, notRunCount: integer,
    requiredOpen: integer, exercised: integer, evidenced: integer,
    coveragePercent: percentage, passPercent: percentage, evidencePercent: percentage,
    releaseGate: text, scope: text,
  },
});

export const validationRequest = defineObject({
  apiName: 'AndroidModuleValidationRequest', displayName: 'Android module validation request',
  pluralDisplayName: 'Android module validation requests',
  primaryKeyPropertyApiName: 'requestId', titlePropertyApiName: 'requestId',
  properties: { requestId: text, moduleId: text, scope: text },
});

defineLink({
  apiName: 'module-validation-requests',
  one: { object: modulePolicy, metadata: { apiName: 'validationRequests' } },
  toMany: { object: validationRequest, metadata: { apiName: 'policy' } },
  manyForeignKeyProperty: 'moduleId',
});

export const product = defineObject({
  apiName: 'AwaiProduct', displayName: 'Awai product', pluralDisplayName: 'Awai products',
  primaryKeyPropertyApiName: 'productId', titlePropertyApiName: 'name',
  properties: {
    productId: text, name: text, role: text, autonomy: text, responsibility: text,
    androidIdentity: text, identityStatus: text, decisionUrl: text,
  },
});

export const desktopSurface = defineObject({
  apiName: 'AndroidDesktopSurface', displayName: 'Android desktop surface',
  pluralDisplayName: 'Android desktop surfaces',
  primaryKeyPropertyApiName: 'surfaceId', titlePropertyApiName: 'name',
  properties: {
    surfaceId: text, productId: text, name: text, placement: text, referenceStatus: text,
    observed: text, contract: text, stateModel: text, boundary: text, designBaseline: text,
    observedOn: text, implementationStatus: text,
  },
});

defineLink({
  apiName: 'product-desktop-surfaces',
  one: { object: product, metadata: { apiName: 'desktopSurfaces' } },
  toMany: { object: desktopSurface, metadata: { apiName: 'product' } },
  manyForeignKeyProperty: 'productId',
});

export const launcherRegistration = defineObject({
  apiName: 'AndroidLauncherRegistration', displayName: 'Android launcher registration',
  pluralDisplayName: 'Android launcher registrations',
  primaryKeyPropertyApiName: 'entryId', titlePropertyApiName: 'name',
  properties: {
    entryId: text, surfaceId: text, name: text, route: text, slot: text, apkRole: text,
    registrationState: text, installIdentity: text, launchContract: text, fallback: text,
  },
});

defineLink({
  apiName: 'desktop-surface-launcher-entries',
  one: { object: desktopSurface, metadata: { apiName: 'launcherEntries' } },
  toMany: { object: launcherRegistration, metadata: { apiName: 'surface' } },
  manyForeignKeyProperty: 'surfaceId',
});

export const desktopAcceptanceTarget = defineObject({
  apiName: 'AndroidDesktopAcceptanceTarget', displayName: 'Android desktop acceptance target',
  pluralDisplayName: 'Android desktop acceptance targets',
  primaryKeyPropertyApiName: 'targetId', titlePropertyApiName: 'name',
  properties: {
    targetId: text, surfaceId: text, name: text, unit: text, operator: text,
    targetValue: percentage, protocol: text, measurementStatus: text,
  },
});

defineLink({
  apiName: 'desktop-surface-acceptance-targets',
  one: { object: desktopSurface, metadata: { apiName: 'acceptanceTargets' } },
  toMany: { object: desktopAcceptanceTarget, metadata: { apiName: 'surface' } },
  manyForeignKeyProperty: 'surfaceId',
});

export const desktopReferenceMapping = defineObject({
  apiName: 'AndroidDesktopReferenceMapping', displayName: 'Android desktop reference mapping',
  pluralDisplayName: 'Android desktop reference mappings',
  primaryKeyPropertyApiName: 'mappingId', titlePropertyApiName: 'name',
  properties: {
    mappingId: text, name: text, area: text, ownerId: text, maturity: text, codexEvidence: text,
    nativeDesignBindingId: text, semanticScope: text,
    orcaEvidence: text, awaiGap: text, androidContract: text, acceptance: text,
    orcaSource: text, codexSource: text, observedOn: text,
  },
});

defineLink({
  apiName: 'product-desktop-reference-mappings',
  one: { object: product, metadata: { apiName: 'desktopReferenceMappings' } },
  toMany: { object: desktopReferenceMapping, metadata: { apiName: 'owner' } },
  manyForeignKeyProperty: 'ownerId',
});

defineLink({
  apiName: 'native-design-binding-experience-references',
  one: { object: nativeDesignBinding, metadata: { apiName: 'experienceReferences' } },
  toMany: { object: desktopReferenceMapping, metadata: { apiName: 'nativeAnchor' } },
  manyForeignKeyProperty: 'nativeDesignBindingId',
});

export const desktopDesignToken = defineObject({
  apiName: 'AndroidDesktopDesignToken', displayName: 'Android desktop design token',
  pluralDisplayName: 'Android desktop design tokens',
  primaryKeyPropertyApiName: 'tokenId', titlePropertyApiName: 'tokenId',
  properties: {
    tokenId: text, ownerId: text, category: text, cssVariable: text, value: text,
    darkValue: text, hiruValue: text, hiruSource: text, figmaToken: text, appliesTo: text, decision: text, reference: text, androidStatus: text,
  },
});

defineLink({
  apiName: 'product-desktop-design-tokens',
  one: { object: product, metadata: { apiName: 'desktopDesignTokens' } },
  toMany: { object: desktopDesignToken, metadata: { apiName: 'owner' } },
  manyForeignKeyProperty: 'ownerId',
});

export const desktopDesignComponent = defineObject({
  apiName: 'AndroidDesktopDesignComponent', displayName: 'Android desktop design component',
  pluralDisplayName: 'Android desktop design components',
  primaryKeyPropertyApiName: 'componentId', titlePropertyApiName: 'name',
  properties: {
    componentId: text, name: text, ownerId: text, selector: text, tokenIds: text, referenceMappingId: text,
    behavior: text, acceptance: text, reference: text, androidStatus: text,
  },
});

defineLink({
  apiName: 'product-desktop-design-components',
  one: { object: product, metadata: { apiName: 'desktopDesignComponents' } },
  toMany: { object: desktopDesignComponent, metadata: { apiName: 'owner' } },
  manyForeignKeyProperty: 'ownerId',
});

defineLink({
  apiName: 'experience-reference-desktop-design-components',
  one: { object: desktopReferenceMapping, metadata: { apiName: 'designComponents' } },
  toMany: { object: desktopDesignComponent, metadata: { apiName: 'experienceReference' } },
  manyForeignKeyProperty: 'referenceMappingId',
});

export const desktopDesignTokenUse = defineObject({
  apiName: 'AndroidDesktopDesignTokenUse', displayName: 'Android desktop design token use',
  pluralDisplayName: 'Android desktop design token uses',
  primaryKeyPropertyApiName: 'useId', titlePropertyApiName: 'name',
  properties: { useId: text, name: text, componentId: text, tokenId: text },
});

defineLink({
  apiName: 'desktop-design-component-token-uses',
  one: { object: desktopDesignComponent, metadata: { apiName: 'tokenUses' } },
  toMany: { object: desktopDesignTokenUse, metadata: { apiName: 'designComponent' } },
  manyForeignKeyProperty: 'componentId',
});

defineLink({
  apiName: 'desktop-design-token-uses',
  one: { object: desktopDesignToken, metadata: { apiName: 'uses' } },
  toMany: { object: desktopDesignTokenUse, metadata: { apiName: 'token' } },
  manyForeignKeyProperty: 'tokenId',
});

export const productRelationship = defineObject({
  apiName: 'AwaiProductRelationship', displayName: 'Awai product relationship',
  pluralDisplayName: 'Awai product relationships',
  primaryKeyPropertyApiName: 'relationshipId', titlePropertyApiName: 'relationship',
  properties: { relationshipId: text, subjectId: text, relationship: text, objectId: text },
});

defineLink({
  apiName: 'product-outgoing-relationships',
  one: { object: product, metadata: { apiName: 'outgoingRelationships' } },
  toMany: { object: productRelationship, metadata: { apiName: 'subject' } },
  manyForeignKeyProperty: 'subjectId',
});

defineLink({
  apiName: 'product-incoming-relationships',
  one: { object: product, metadata: { apiName: 'incomingRelationships' } },
  toMany: { object: productRelationship, metadata: { apiName: 'destination' } },
  manyForeignKeyProperty: 'objectId',
});

export const designReference = defineObject({
  apiName: 'AwaiDesignReference', displayName: 'Awai design reference', pluralDisplayName: 'Awai design references',
  primaryKeyPropertyApiName: 'referenceId', titlePropertyApiName: 'name',
  properties: {
    referenceId: text, name: text, publisher: text, sourceUrl: text, supplementalUrl: text,
    evidence: text, reviewedOn: text,
  },
});

export const productReference = defineObject({
  apiName: 'AwaiProductReference', displayName: 'Awai product reference', pluralDisplayName: 'Awai product references',
  primaryKeyPropertyApiName: 'mappingId', titlePropertyApiName: 'scope',
  properties: {
    mappingId: text, productId: text, referenceId: text, relationship: text, scope: text,
    boundary: text, verificationPending: text, decisionUrl: text, trackingUrl: text,
  },
});

defineLink({
  apiName: 'product-design-comparisons',
  one: { object: product, metadata: { apiName: 'designComparisons' } },
  toMany: { object: productReference, metadata: { apiName: 'product' } },
  manyForeignKeyProperty: 'productId',
});

defineLink({
  apiName: 'design-reference-comparisons',
  one: { object: designReference, metadata: { apiName: 'productComparisons' } },
  toMany: { object: productReference, metadata: { apiName: 'reference' } },
  manyForeignKeyProperty: 'referenceId',
});

export const screenCapability = defineObject({
  apiName: 'AndroidScreenCapability', displayName: 'Android screen capability', pluralDisplayName: 'Android screen capabilities',
  primaryKeyPropertyApiName: 'capabilityId', titlePropertyApiName: 'name',
  properties: {
    capabilityId: text, name: text, status: text, referenceName: text, referenceUrl: text,
    androidAdapter: text, androidSourceUrl: text, secureWindowSourceUrl: text,
    implementationEvidenceUrl: text, implementationEvidence: text, evidenceStatus: text,
    consent: text, scope: text, protection: text, retention: text, stop: text,
    verificationPending: text, decisionUrl: text,
  },
});

export const screenCapabilityBinding = defineObject({
  apiName: 'AndroidScreenCapabilityBinding', displayName: 'Android screen capability binding',
  pluralDisplayName: 'Android screen capability bindings',
  primaryKeyPropertyApiName: 'bindingId', titlePropertyApiName: 'role',
  properties: {
    bindingId: text, capabilityId: text, productId: text, status: text, role: text,
    responsibility: text, sourceUrl: text, sourceEvidence: text,
  },
});

defineLink({
  apiName: 'product-screen-capability-bindings',
  one: { object: product, metadata: { apiName: 'screenCapabilityBindings' } },
  toMany: { object: screenCapabilityBinding, metadata: { apiName: 'product' } },
  manyForeignKeyProperty: 'productId',
});

defineLink({
  apiName: 'screen-capability-product-bindings',
  one: { object: screenCapability, metadata: { apiName: 'productBindings' } },
  toMany: { object: screenCapabilityBinding, metadata: { apiName: 'capability' } },
  manyForeignKeyProperty: 'capabilityId',
});

export const androidApp = defineObject({
  apiName: 'AwaiAndroidApp', displayName: 'Awai Android app', pluralDisplayName: 'Awai Android apps',
  primaryKeyPropertyApiName: 'appId', titlePropertyApiName: 'name',
  properties: { appId: text, productId: text, name: text, packageName: text, status: text, definition: text, sourceUrl: text },
});

export const term = defineObject({
  apiName: 'AwaiTerm', displayName: 'Awai term', pluralDisplayName: 'Awai terms',
  primaryKeyPropertyApiName: 'termId', titlePropertyApiName: 'name',
  properties: { termId: text, name: text, definition: text, sourceUrl: text },
});

export const qaItem = defineObject({
  apiName: 'AndroidIntegrationQaItem', displayName: 'Android integration QA item',
  pluralDisplayName: 'Android integration QA items',
  primaryKeyPropertyApiName: 'qaId', titlePropertyApiName: 'name',
  properties: {
    qaId: text, appId: text, termId: text, name: text, target: text, status: text,
    unverified: text, acceptance: text, trackingUrl: text,
  },
});

export const qaEvidence = defineObject({
  apiName: 'AndroidIntegrationQaEvidence', displayName: 'Android integration QA evidence',
  pluralDisplayName: 'Android integration QA evidence records',
  primaryKeyPropertyApiName: 'evidenceId', titlePropertyApiName: 'evidenceId',
  properties: {
    evidenceId: text, qaId: text, scope: text, reference: text, finding: text,
    limitation: text, sourceUrl: text, artifactSha256: text, recordedOn: text,
  },
});

defineLink({
  apiName: 'product-android-apps',
  one: { object: product, metadata: { apiName: 'androidApps' } },
  toMany: { object: androidApp, metadata: { apiName: 'product' } },
  manyForeignKeyProperty: 'productId',
});

defineLink({
  apiName: 'android-app-qa-items',
  one: { object: androidApp, metadata: { apiName: 'integrationQaItems' } },
  toMany: { object: qaItem, metadata: { apiName: 'app' } },
  manyForeignKeyProperty: 'appId',
});

defineLink({
  apiName: 'term-android-qa-items',
  one: { object: term, metadata: { apiName: 'integrationQaItems' } },
  toMany: { object: qaItem, metadata: { apiName: 'term' } },
  manyForeignKeyProperty: 'termId',
});

defineLink({
  apiName: 'android-qa-item-evidence',
  one: { object: qaItem, metadata: { apiName: 'evidence' } },
  toMany: { object: qaEvidence, metadata: { apiName: 'qaItem' } },
  manyForeignKeyProperty: 'qaId',
});

export const demoArtifact = defineObject({
  apiName: 'AndroidDemoArtifact', displayName: 'Android demo artifact',
  pluralDisplayName: 'Android demo artifacts', primaryKeyPropertyApiName: 'artifactId', titlePropertyApiName: 'name',
  properties: {
    artifactId: text, appId: text, name: text, kind: text, status: text,
    target: text, revision: text, digest: text, sourceUrl: text,
  },
});

export const demoPlan = defineObject({
  apiName: 'AndroidDemoComparison', displayName: 'Android demo comparison',
  pluralDisplayName: 'Android demo comparisons', primaryKeyPropertyApiName: 'comparisonId', titlePropertyApiName: 'name',
  properties: {
    comparisonId: text, artifactId: text, name: text, status: text, imageAdmission: text,
    controls: text, procedure: text,
  },
});

export const demoEnvironment = defineObject({
  apiName: 'AndroidDemoEnvironment', displayName: 'Android demo environment',
  pluralDisplayName: 'Android demo environments', primaryKeyPropertyApiName: 'environmentId', titlePropertyApiName: 'name',
  properties: {
    environmentId: text, comparisonId: text, name: text, role: text, hostCpu: text,
    hostOs: text, guestAbi: text, accelerator: text, executableVersion: text, executableSha256: text,
    observedOn: text, scope: text, sourceUrl: text,
  },
});

export const demoCase = defineObject({
  apiName: 'AndroidDemoCase', displayName: 'Android demo case',
  pluralDisplayName: 'Android demo cases', primaryKeyPropertyApiName: 'caseId', titlePropertyApiName: 'name',
  properties: {
    caseId: text, comparisonId: text, name: text, phase: text, status: text,
    expected: text, evidenceRequired: text,
  },
});

export const demoEvidence = defineObject({
  apiName: 'AndroidDemoCaseEvidence', displayName: 'Android demo case evidence',
  pluralDisplayName: 'Android demo case evidence records', primaryKeyPropertyApiName: 'observationId', titlePropertyApiName: 'name',
  properties: {
    observationId: text, caseId: text, artifactId: text, environmentId: text, name: text,
    scope: text, result: text, finding: text, limitation: text, sourceUrl: text,
  },
});

export const emulatorSbom = defineObject({
  apiName: 'AndroidEmulatorSbom', displayName: 'Android emulator SBOM',
  pluralDisplayName: 'Android emulator SBOM records', primaryKeyPropertyApiName: 'sbomId', titlePropertyApiName: 'name',
  properties: {
    sbomId: text, environmentId: text, name: text, format: text, coverage: text,
    manifestSha256: text, packageInventory: text, observedOn: text, sourceUrl: text,
    packageCount: { type: 'integer' },
  },
});

export const demoPerformance = defineObject({
  apiName: 'AndroidDemoPerformance', displayName: 'Android demo performance',
  pluralDisplayName: 'Android demo performance records', primaryKeyPropertyApiName: 'metricId', titlePropertyApiName: 'name',
  properties: {
    metricId: text, caseId: text, environmentId: text, artifactId: text, name: text,
    status: text, scope: text, unit: text, method: text, sourceUrl: text,
    value: { type: 'double' },
  },
});

defineLink({
  apiName: 'app-demo-artifacts',
  one: { object: androidApp, metadata: { apiName: 'demoArtifacts' } },
  toMany: { object: demoArtifact, metadata: { apiName: 'app' } },
  manyForeignKeyProperty: 'appId',
});

defineLink({
  apiName: 'artifact-demo-comparison',
  one: { object: demoArtifact, metadata: { apiName: 'comparisons' } },
  toMany: { object: demoPlan, metadata: { apiName: 'artifact' } },
  manyForeignKeyProperty: 'artifactId',
});

defineLink({
  apiName: 'comparison-demo-environments',
  one: { object: demoPlan, metadata: { apiName: 'environments' } },
  toMany: { object: demoEnvironment, metadata: { apiName: 'comparison' } },
  manyForeignKeyProperty: 'comparisonId',
});

defineLink({
  apiName: 'comparison-demo-cases',
  one: { object: demoPlan, metadata: { apiName: 'cases' } },
  toMany: { object: demoCase, metadata: { apiName: 'comparison' } },
  manyForeignKeyProperty: 'comparisonId',
});

defineLink({
  apiName: 'demo-case-observations',
  one: { object: demoCase, metadata: { apiName: 'observations' } },
  toMany: { object: demoEvidence, metadata: { apiName: 'testCase' } },
  manyForeignKeyProperty: 'caseId',
});

defineLink({
  apiName: 'artifact-demo-observations',
  one: { object: demoArtifact, metadata: { apiName: 'observations' } },
  toMany: { object: demoEvidence, metadata: { apiName: 'artifact' } },
  manyForeignKeyProperty: 'artifactId',
});

defineLink({
  apiName: 'environment-demo-observations',
  one: { object: demoEnvironment, metadata: { apiName: 'observations' } },
  toMany: { object: demoEvidence, metadata: { apiName: 'environment' } },
  manyForeignKeyProperty: 'environmentId',
});

defineLink({
  apiName: 'environment-emulator-sbom',
  one: { object: demoEnvironment, metadata: { apiName: 'sboms' } },
  toMany: { object: emulatorSbom, metadata: { apiName: 'environment' } },
  manyForeignKeyProperty: 'environmentId',
});

defineLink({
  apiName: 'case-demo-performance',
  one: { object: demoCase, metadata: { apiName: 'performance' } },
  toMany: { object: demoPerformance, metadata: { apiName: 'testCase' } },
  manyForeignKeyProperty: 'caseId',
});

defineLink({
  apiName: 'environment-demo-performance',
  one: { object: demoEnvironment, metadata: { apiName: 'performance' } },
  toMany: { object: demoPerformance, metadata: { apiName: 'environment' } },
  manyForeignKeyProperty: 'environmentId',
});

defineLink({
  apiName: 'artifact-demo-performance',
  one: { object: demoArtifact, metadata: { apiName: 'performance' } },
  toMany: { object: demoPerformance, metadata: { apiName: 'artifact' } },
  manyForeignKeyProperty: 'artifactId',
});

const parameter = (parameterId: string) => ({ type: 'parameterId', parameterId }) as const;
const isolated = { type: 'staticValue', staticValue: { type: 'string', string: { string: 'isolated' } } } as const;
const scope = {
  type: 'objectParameterPropertyValue', objectParameterPropertyValue: {
    parameterId: 'module', propertyTypeId: 'validationScope',
  },
} as const;

defineAction({
  apiName: 'request-module-validation',
  displayName: 'Request isolated Android module validation',
  status: 'active',
  parameters: [
    { id: 'requestId', displayName: 'Request identifier', type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } } },
    { id: 'module', displayName: 'Module policy', type: {
      type: 'objectReference', objectReference: { objectTypeId: 'AndroidModulePolicy' },
    }, validation: { required: true, allowedValues: { type: 'objectQuery' } } },
  ],
  rules: [{
    type: 'addObjectRule', addObjectRule: {
      objectTypeId: 'AndroidModuleValidationRequest', propertyValues: {
        requestId: parameter('requestId'), moduleId: parameter('module'), scope: isolated,
      },
    },
  }],
  validation: [{
    condition: { type: 'comparison', comparison: { operator: 'EQUALS', left: scope, right: isolated } },
    displayMetadata: { failureMessage: 'This module has no admitted isolated validation route.', typeClasses: [] },
  }, {
    condition: { type: 'comparison', comparison: {
      operator: 'MATCHES', left: parameter('requestId'),
      right: { type: 'staticValue', staticValue: { type: 'string', string: { string: '[a-z0-9][a-z0-9-]{0,79}' } } },
    } },
    displayMetadata: { failureMessage: 'Use a stable lower-case validation request identifier.', typeClasses: [] },
  }],
});

export const visualQaObservation = defineObject({
  apiName: 'AndroidVisualQaObservation', displayName: 'Android visual QA observation',
  pluralDisplayName: 'Android visual QA observations',
  primaryKeyPropertyApiName: 'observationId', titlePropertyApiName: 'name',
  properties: {
    observationId: text, name: text, nativeDesignBindingId: text, tokenId: text,
    runId: text, phase: text, buildSha256: text, observedOn: text, theme: text,
    captureName: text, captureSha256: text, referenceSha256: text, figmaUrl: text,
    viewport: text, surface: text, expected: text, observed: text, status: text, method: text, finding: text,
  },
});

defineLink({
  apiName: 'native-design-visual-qa',
  one: { object: nativeDesignBinding, metadata: { apiName: 'visualObservations' } },
  toMany: { object: visualQaObservation, metadata: { apiName: 'nativeDesignBinding' } },
  manyForeignKeyProperty: 'nativeDesignBindingId',
});

defineLink({
  apiName: 'design-token-visual-qa',
  one: { object: desktopDesignToken, metadata: { apiName: 'visualObservations' } },
  toMany: { object: visualQaObservation, metadata: { apiName: 'designToken' } },
  manyForeignKeyProperty: 'tokenId',
});

export const awaiAccountPolicy = defineObject({
  apiName: 'AwaiAccountPolicy', displayName: 'Awai Account policy', pluralDisplayName: 'Awai Account policies',
  primaryKeyPropertyApiName: 'policyId', titlePropertyApiName: 'name',
  properties: {
    policyId: text, name: text, identifier: text, deviceIdentifier: text,
    setupOwner: text, setupPolicy: text, custody: text, lifecycle: text, runtimeStatus: text, sourceUrl: text,
  },
});

export const awaiAccountAuthentication = defineObject({
  apiName: 'AwaiAccountAuthentication', displayName: 'Awai Account authentication',
  pluralDisplayName: 'Awai Account authentication methods',
  primaryKeyPropertyApiName: 'authId', titlePropertyApiName: 'name',
  properties: {
    authId: text, policyId: text, name: text, didMethod: text, ceremony: text, verification: text, sourceUrl: text,
  },
});

export const awaiAccountAppGrant = defineObject({
  apiName: 'AwaiAccountAppGrantPolicy', displayName: 'Awai Account app grant policy',
  pluralDisplayName: 'Awai Account app grant policies',
  primaryKeyPropertyApiName: 'grantId', titlePropertyApiName: 'name',
  properties: {
    grantId: text, policyId: text, appId: text, name: text, scope: text,
    proofSchema: text, preconditions: text, lifetime: text, freshApproval: text,
    denial: text, status: text, runtimeEvidence: text, sourceUrl: text,
  },
});

defineLink({
  apiName: 'awai-account-authentications',
  one: { object: awaiAccountPolicy, metadata: { apiName: 'authenticationMethods' } },
  toMany: { object: awaiAccountAuthentication, metadata: { apiName: 'accountPolicy' } },
  manyForeignKeyProperty: 'policyId',
});

defineLink({
  apiName: 'awai-account-grant-policies',
  one: { object: awaiAccountPolicy, metadata: { apiName: 'grantPolicies' } },
  toMany: { object: awaiAccountAppGrant, metadata: { apiName: 'accountPolicy' } },
  manyForeignKeyProperty: 'policyId',
});

defineLink({
  apiName: 'android-app-account-grant-policies',
  one: { object: androidApp, metadata: { apiName: 'accountGrantPolicies' } },
  toMany: { object: awaiAccountAppGrant, metadata: { apiName: 'app' } },
  manyForeignKeyProperty: 'appId',
});

export const initialAppUxSurface = defineObject({
  apiName: 'AndroidInitialAppUxSurface', displayName: 'Initial Android app UX surface',
  pluralDisplayName: 'Initial Android app UX surfaces',
  primaryKeyPropertyApiName: 'surfaceId', titlePropertyApiName: 'name',
  properties: { surfaceId: text, name: text, packageName: text, distribution: text,
    primaryTask: text, composition: text, sourceUrl: text },
});

export const initialAppUxMetric = defineObject({
  apiName: 'AndroidInitialAppUxMetric', displayName: 'Initial Android app UX metric',
  pluralDisplayName: 'Initial Android app UX metrics',
  primaryKeyPropertyApiName: 'metricId', titlePropertyApiName: 'name',
  properties: { metricId: text, name: text, direction: text, threshold: integer, unit: text,
    protocol: text, referenceId: text },
});

export const initialAppUxObservation = defineObject({
  apiName: 'AndroidInitialAppUxObservation', displayName: 'Initial Android app UX observation',
  pluralDisplayName: 'Initial Android app UX observations',
  primaryKeyPropertyApiName: 'observationId', titlePropertyApiName: 'observationId',
  properties: { observationId: text, surfaceId: text, metricId: text, value: percentage, screenshot: text,
    digest: text, finding: text, environment: text, status: text, stage: text, apkSha256: text },
});

defineLink({
  apiName: 'initial-app-ux-observations-by-surface',
  one: { object: initialAppUxSurface, metadata: { apiName: 'observations' } },
  toMany: { object: initialAppUxObservation, metadata: { apiName: 'surface' } },
  manyForeignKeyProperty: 'surfaceId',
});
defineLink({
  apiName: 'initial-app-ux-observations-by-metric',
  one: { object: initialAppUxMetric, metadata: { apiName: 'observations' } },
  toMany: { object: initialAppUxObservation, metadata: { apiName: 'metric' } },
  manyForeignKeyProperty: 'metricId',
});
defineLink({
  apiName: 'initial-app-ux-codex-reference',
  one: { object: designReference, metadata: { apiName: 'initialAppUxMetrics' } },
  toMany: { object: initialAppUxMetric, metadata: { apiName: 'reference' } },
  manyForeignKeyProperty: 'referenceId',
});

export const generationSemantics = defineObject({
  apiName: 'AndroidGenerationSemantics', displayName: 'Android generation semantics',
  pluralDisplayName: 'Android generation semantics', primaryKeyPropertyApiName: 'caseId', titlePropertyApiName: 'name',
  properties: { caseId: text, name: text, modality: text, surfaceId: text, modelId: text,
    route: text, dataBoundary: text, acceptance: text, expectedSequence: text, artifactType: text },
});

export const generationDynamic = defineObject({
  apiName: 'AndroidGenerationDynamic', displayName: 'Android generation run',
  pluralDisplayName: 'Android generation runs', primaryKeyPropertyApiName: 'runId', titlePropertyApiName: 'runId',
  properties: { runId: text, caseId: text, model: text, engine: text, environment: text, outcome: text,
    outcomeDetail: text, artifactSha256: text, artifactBytes: integer, artifactRef: text, elapsedMs: integer },
});

export const generationKinetics = defineObject({
  apiName: 'AndroidGenerationKinetics', displayName: 'Android generation event',
  pluralDisplayName: 'Android generation events', primaryKeyPropertyApiName: 'eventId', titlePropertyApiName: 'state',
  properties: { eventId: text, runId: text, state: text, sequence: integer, elapsedMs: integer, detail: text },
});

defineLink({
  apiName: 'android-generation-semantics-runs',
  one: { object: generationSemantics, metadata: { apiName: 'runs' } },
  toMany: { object: generationDynamic, metadata: { apiName: 'semantics' } },
  manyForeignKeyProperty: 'caseId',
});
defineLink({
  apiName: 'android-generation-run-kinetics',
  one: { object: generationDynamic, metadata: { apiName: 'kinetics' } },
  toMany: { object: generationKinetics, metadata: { apiName: 'run' } },
  manyForeignKeyProperty: 'runId',
});
defineLink({
  apiName: 'android-generation-surface-semantics',
  one: { object: initialAppUxSurface, metadata: { apiName: 'generationSemantics' } },
  toMany: { object: generationSemantics, metadata: { apiName: 'surface' } },
  manyForeignKeyProperty: 'surfaceId',
});

export const murakumoOpenAiApiRoute = defineObject({
  apiName: 'MurakumoOpenAiApiRoute',
  displayName: 'Murakumo OpenAI API route',
  pluralDisplayName: 'Murakumo OpenAI API routes',
  primaryKeyPropertyApiName: 'routeId',
  titlePropertyApiName: 'routeId',
  properties: { routeId: text, method: text, path: text, status: text, baseUrl: text,
    semantics: text, kinetics: text, dynamic: text, referenceUrl: text },
});
