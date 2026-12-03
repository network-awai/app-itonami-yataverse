import { defineAction, defineLink, defineObject } from '@osdk/maker';

const text = { type: 'string' } as const;
export const modulePolicy = defineObject({
  apiName: 'AndroidModulePolicy', displayName: 'Android module policy', pluralDisplayName: 'Android module policies',
  primaryKeyPropertyApiName: 'moduleId', titlePropertyApiName: 'name',
  properties: {
    moduleId: text, name: text, implementation: text, adoption: text, moduleTarget: text,
    applicability: text, developmentUpdate: text, productionUpdate: text, evidence: text, upstream: text,
    validationScope: text,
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
