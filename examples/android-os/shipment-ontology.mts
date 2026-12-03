import { defineLink, defineObject } from '@osdk/maker';

const string = { type: 'string' } as const;

const androidSource = defineObject({
  apiName: 'AndroidSource', displayName: 'Android source', pluralDisplayName: 'Android sources',
  primaryKeyPropertyApiName: 'sourceId', titlePropertyApiName: 'label',
  properties: { sourceId: string, label: string, publisher: string, url: string, revision: string, reviewedOn: { type: 'date' } },
});

const androidTarget = defineObject({
  apiName: 'AndroidTarget', displayName: 'Android target', pluralDisplayName: 'Android targets',
  primaryKeyPropertyApiName: 'targetId', titlePropertyApiName: 'label',
  properties: { targetId: string, label: string, environment: string, architecture: string },
});

export const androidShipmentCheckpoint = defineObject({
  apiName: 'AndroidShipmentCheckpoint', displayName: 'Android shipment checkpoint',
  pluralDisplayName: 'Android shipment checkpoints',
  primaryKeyPropertyApiName: 'checkpointId', titlePropertyApiName: 'label',
  properties: {
    checkpointId: string, group: string, label: string, subject: string,
    targetId: string, sourceId: string, observedOn: { type: 'date' },
    artifact: string, publication: string, device: string,
  },
});

defineLink({
  apiName: 'target-shipment-checkpoints',
  one: { object: androidTarget, metadata: { apiName: 'shipmentCheckpoints' } },
  toMany: { object: androidShipmentCheckpoint, metadata: { apiName: 'target' } },
  manyForeignKeyProperty: 'targetId',
});

defineLink({
  apiName: 'source-shipment-checkpoints',
  one: { object: androidSource, metadata: { apiName: 'shipmentCheckpoints' } },
  toMany: { object: androidShipmentCheckpoint, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});

const buildFamily = defineObject({
  apiName: 'AndroidBuildFamily', displayName: 'Android build family',
  pluralDisplayName: 'Android build families',
  primaryKeyPropertyApiName: 'familyId', titlePropertyApiName: 'label',
  properties: {
    familyId: string, label: string, upstream: string, androidApi: string, sourceId: string,
    desktopManifestSha256: string, sharedRevisionEvidence: string,
  },
});

const buildTarget = defineObject({
  apiName: 'AndroidBuildTarget', displayName: 'Android build target',
  pluralDisplayName: 'Android build targets',
  primaryKeyPropertyApiName: 'buildTargetId', titlePropertyApiName: 'productName',
  properties: {
    buildTargetId: string, targetId: string, familyId: string, sourceId: string,
    productName: string, deviceCode: string, abi: string, priority: string, qualification: string,
    deviceRevision: string, updateRoute: string, signingScope: string,
  },
});

const buildLayer = defineObject({
  apiName: 'AndroidBuildLayer', displayName: 'Android build layer',
  pluralDisplayName: 'Android build layers',
  primaryKeyPropertyApiName: 'layerId', titlePropertyApiName: 'label',
  properties: { layerId: string, familyId: string, label: string, scope: string, constraint: string },
});

defineLink({
  apiName: 'family-build-targets',
  one: { object: buildFamily, metadata: { apiName: 'buildTargets' } },
  toMany: { object: buildTarget, metadata: { apiName: 'family' } },
  manyForeignKeyProperty: 'familyId',
});

defineLink({
  apiName: 'hardware-build-targets',
  one: { object: androidTarget, metadata: { apiName: 'buildTargets' } },
  toMany: { object: buildTarget, metadata: { apiName: 'hardware' } },
  manyForeignKeyProperty: 'targetId',
});

defineLink({
  apiName: 'source-build-targets',
  one: { object: androidSource, metadata: { apiName: 'buildTargets' } },
  toMany: { object: buildTarget, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});

defineLink({
  apiName: 'source-build-families',
  one: { object: androidSource, metadata: { apiName: 'buildFamilies' } },
  toMany: { object: buildFamily, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});

defineLink({
  apiName: 'family-build-layers',
  one: { object: buildFamily, metadata: { apiName: 'layers' } },
  toMany: { object: buildLayer, metadata: { apiName: 'family' } },
  manyForeignKeyProperty: 'familyId',
});

const signingBaseline = defineObject({
  apiName: 'AndroidSigningBaseline',
  displayName: 'Android signing baseline', pluralDisplayName: 'Android signing baselines',
  primaryKeyPropertyApiName: 'baselineId', titlePropertyApiName: 'label',
  properties: {
    baselineId: string, label: string, buildTargetId: string, sourceId: string,
    approvedOn: { type: 'date' }, approvalStatus: string, installRoute: string,
    apkApexSigning: string, otaSigning: string, avbSigning: string, otaLineage: string,
    signedArtifactStatus: string, deviceAcceptanceStatus: string, publicationStatus: string,
  },
});

defineLink({
  apiName: 'build-target-signing-baselines',
  one: { object: buildTarget, metadata: { apiName: 'signingBaselines' } },
  toMany: { object: signingBaseline, metadata: { apiName: 'buildTarget' } },
  manyForeignKeyProperty: 'buildTargetId',
});

defineLink({
  apiName: 'source-signing-baselines',
  one: { object: androidSource, metadata: { apiName: 'signingBaselines' } },
  toMany: { object: signingBaseline, metadata: { apiName: 'decisionSource' } },
  manyForeignKeyProperty: 'sourceId',
});

const appPublisherSigning = defineObject({
  apiName: 'AndroidAppPublisherSigning', displayName: 'Android app publisher signing',
  pluralDisplayName: 'Android app publisher signing records',
  primaryKeyPropertyApiName: 'packageName', titlePropertyApiName: 'label',
  properties: {
    packageName: string, label: string, checkpointId: string, sourceId: string,
    approvedOn: { type: 'date' }, status: string, role: string,
    certificateEvidence: string, continuity: string,
  },
});

defineLink({
  apiName: 'checkpoint-app-publisher-signing',
  one: { object: androidShipmentCheckpoint, metadata: { apiName: 'publisherSigningRecords' } },
  toMany: { object: appPublisherSigning, metadata: { apiName: 'shipmentCheckpoint' } },
  manyForeignKeyProperty: 'checkpointId',
});

defineLink({
  apiName: 'source-app-publisher-signing',
  one: { object: androidSource, metadata: { apiName: 'publisherSigningRecords' } },
  toMany: { object: appPublisherSigning, metadata: { apiName: 'decisionSource' } },
  manyForeignKeyProperty: 'sourceId',
});
