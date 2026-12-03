import { defineLink, defineObject } from '@osdk/maker';

const string = { type: 'string' } as const;
const integer = { type: 'integer' } as const;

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
    certificateEvidence: string, continuity: string, signedCandidateVersionCode: { type: 'integer' },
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

const releaseStage = defineObject({
  apiName: 'AndroidReleaseStage', displayName: 'Android release stage', pluralDisplayName: 'Android release stages',
  primaryKeyPropertyApiName: 'stageId', titlePropertyApiName: 'label',
  properties: { stageId: string, label: string, buildTargetId: string, checkpointId: string, acceptance: string },
});

const stageDependency = defineObject({
  apiName: 'AndroidReleaseDependency', displayName: 'Android release dependency',
  pluralDisplayName: 'Android release dependencies', primaryKeyPropertyApiName: 'dependencyId', titlePropertyApiName: 'dependencyId',
  properties: { dependencyId: string, stageId: string, prerequisiteId: string },
});

const releaseConfiguration = defineObject({
  apiName: 'AndroidReleaseConfiguration', displayName: 'Android release configuration',
  pluralDisplayName: 'Android release configurations', primaryKeyPropertyApiName: 'configurationId', titlePropertyApiName: 'label',
  properties: { configurationId: string, label: string, runner: string, storage: string, custody: string, qualification: string },
});

const releaseAttempt = defineObject({
  apiName: 'AndroidReleaseAttempt', displayName: 'Android release attempt', pluralDisplayName: 'Android release attempts',
  primaryKeyPropertyApiName: 'attemptId', titlePropertyApiName: 'attemptId',
  properties: {
    attemptId: string, releaseId: string, stageId: string, configurationId: string, sourceId: string, status: string,
    scope: string, workload: string, inputIdentity: string, recordedAt: { type: 'timestamp' }, outcome: string,
  },
});

const releaseMeasurement = defineObject({
  apiName: 'AndroidReleaseMeasurement', displayName: 'Android release measurement',
  pluralDisplayName: 'Android release measurements', primaryKeyPropertyApiName: 'measurementId', titlePropertyApiName: 'metric',
  properties: { measurementId: string, attemptId: string, metric: string, value: { type: 'integer' }, unit: string },
});

const releaseSchedule = defineObject({
  apiName: 'AndroidReleaseSchedule', displayName: 'Android release schedule', pluralDisplayName: 'Android release schedules',
  primaryKeyPropertyApiName: 'scheduleId', titlePropertyApiName: 'label',
  properties: { scheduleId: string, buildTargetId: string, sourceId: string, label: string, status: string,
    gadThreads: integer, gadMemoryGiB: integer, workSlots: integer, assumptions: string,
    parallelMinMinutes: integer, parallelMaxMinutes: integer, serialMinMinutes: integer, serialMaxMinutes: integer },
});

const releaseScheduleStep = defineObject({
  apiName: 'AndroidReleaseScheduleStep', displayName: 'Android release schedule step', pluralDisplayName: 'Android release schedule steps',
  primaryKeyPropertyApiName: 'stepId', titlePropertyApiName: 'label',
  properties: { stepId: string, scheduleId: string, stageId: string, label: string,
    minMinutes: integer, maxMinutes: integer, gadThreads: integer, gadMemoryGiB: integer,
    exclusiveResource: string, requiredApproval: string, basis: string },
});

const releaseScheduleDependency = defineObject({
  apiName: 'AndroidReleaseScheduleDependency', displayName: 'Android release schedule dependency',
  pluralDisplayName: 'Android release schedule dependencies',
  primaryKeyPropertyApiName: 'dependencyId', titlePropertyApiName: 'dependencyId',
  properties: { dependencyId: string, stepId: string, prerequisiteId: string },
});

defineLink({ apiName: 'build-target-release-schedules',
  one: { object: buildTarget, metadata: { apiName: 'releaseSchedules' } },
  toMany: { object: releaseSchedule, metadata: { apiName: 'buildTarget' } }, manyForeignKeyProperty: 'buildTargetId' });
defineLink({ apiName: 'source-release-schedules',
  one: { object: androidSource, metadata: { apiName: 'releaseSchedules' } },
  toMany: { object: releaseSchedule, metadata: { apiName: 'basis' } }, manyForeignKeyProperty: 'sourceId' });
defineLink({ apiName: 'release-schedule-steps',
  one: { object: releaseSchedule, metadata: { apiName: 'steps' } },
  toMany: { object: releaseScheduleStep, metadata: { apiName: 'schedule' } }, manyForeignKeyProperty: 'scheduleId' });
defineLink({ apiName: 'release-stage-schedule-steps',
  one: { object: releaseStage, metadata: { apiName: 'scheduleSteps' } },
  toMany: { object: releaseScheduleStep, metadata: { apiName: 'releaseStage' } }, manyForeignKeyProperty: 'stageId' });
defineLink({ apiName: 'release-schedule-step-dependencies',
  one: { object: releaseScheduleStep, metadata: { apiName: 'dependencies' } },
  toMany: { object: releaseScheduleDependency, metadata: { apiName: 'step' } }, manyForeignKeyProperty: 'stepId' });
defineLink({ apiName: 'release-schedule-prerequisite-steps',
  one: { object: releaseScheduleStep, metadata: { apiName: 'requiredBy' } },
  toMany: { object: releaseScheduleDependency, metadata: { apiName: 'prerequisite' } }, manyForeignKeyProperty: 'prerequisiteId' });

const releaseResource = defineObject({
  apiName: 'AndroidReleaseResource', displayName: 'Android release resource', pluralDisplayName: 'Android release resources',
  primaryKeyPropertyApiName: 'resourceId', titlePropertyApiName: 'label',
  properties: { resourceId: string, label: string, kind: string, location: string, status: string, stageId: string,
    sourceId: string, detail: string, fingerprint: string, sizeBytes: string },
});

const releaseResourceUse = defineObject({
  apiName: 'AndroidReleaseResourceUse', displayName: 'Android release resource use', pluralDisplayName: 'Android release resource uses',
  primaryKeyPropertyApiName: 'useId', titlePropertyApiName: 'role',
  properties: { useId: string, stepId: string, resourceId: string, role: string },
});

const releaseResourceRelation = defineObject({
  apiName: 'AndroidReleaseResourceRelation', displayName: 'Android release resource relation',
  pluralDisplayName: 'Android release resource relations', primaryKeyPropertyApiName: 'relationId', titlePropertyApiName: 'relationKind',
  properties: { relationId: string, resourceId: string, relatedResourceId: string, relationKind: string },
});

defineLink({ apiName: 'release-stage-resources',
  one: { object: releaseStage, metadata: { apiName: 'stageResources' } },
  toMany: { object: releaseResource, metadata: { apiName: 'recordStage' } }, manyForeignKeyProperty: 'stageId' });
defineLink({ apiName: 'source-release-resources',
  one: { object: androidSource, metadata: { apiName: 'releaseResources' } },
  toMany: { object: releaseResource, metadata: { apiName: 'evidence' } }, manyForeignKeyProperty: 'sourceId' });
defineLink({ apiName: 'release-schedule-step-resource-uses',
  one: { object: releaseScheduleStep, metadata: { apiName: 'resourceUses' } },
  toMany: { object: releaseResourceUse, metadata: { apiName: 'step' } }, manyForeignKeyProperty: 'stepId' });
defineLink({ apiName: 'release-resource-uses',
  one: { object: releaseResource, metadata: { apiName: 'stepUses' } },
  toMany: { object: releaseResourceUse, metadata: { apiName: 'resource' } }, manyForeignKeyProperty: 'resourceId' });
defineLink({ apiName: 'release-resource-outgoing-relations',
  one: { object: releaseResource, metadata: { apiName: 'outgoingRelations' } },
  toMany: { object: releaseResourceRelation, metadata: { apiName: 'resource' } }, manyForeignKeyProperty: 'resourceId' });
defineLink({ apiName: 'release-resource-incoming-relations',
  one: { object: releaseResource, metadata: { apiName: 'incomingRelations' } },
  toMany: { object: releaseResourceRelation, metadata: { apiName: 'relatedResource' } }, manyForeignKeyProperty: 'relatedResourceId' });

defineLink({ apiName: 'build-target-release-stages',
  one: { object: buildTarget, metadata: { apiName: 'releaseStages' } },
  toMany: { object: releaseStage, metadata: { apiName: 'buildTarget' } }, manyForeignKeyProperty: 'buildTargetId' });
defineLink({ apiName: 'checkpoint-release-stages',
  one: { object: androidShipmentCheckpoint, metadata: { apiName: 'releaseStages' } },
  toMany: { object: releaseStage, metadata: { apiName: 'checkpoint' } }, manyForeignKeyProperty: 'checkpointId' });
defineLink({ apiName: 'release-stage-dependencies',
  one: { object: releaseStage, metadata: { apiName: 'dependencies' } },
  toMany: { object: stageDependency, metadata: { apiName: 'stage' } }, manyForeignKeyProperty: 'stageId' });
defineLink({ apiName: 'release-stage-prerequisites',
  one: { object: releaseStage, metadata: { apiName: 'requiredBy' } },
  toMany: { object: stageDependency, metadata: { apiName: 'prerequisite' } }, manyForeignKeyProperty: 'prerequisiteId' });
defineLink({ apiName: 'release-stage-attempts',
  one: { object: releaseStage, metadata: { apiName: 'attempts' } },
  toMany: { object: releaseAttempt, metadata: { apiName: 'stage' } }, manyForeignKeyProperty: 'stageId' });
defineLink({ apiName: 'release-configuration-attempts',
  one: { object: releaseConfiguration, metadata: { apiName: 'attempts' } },
  toMany: { object: releaseAttempt, metadata: { apiName: 'configuration' } }, manyForeignKeyProperty: 'configurationId' });
defineLink({ apiName: 'source-release-attempts',
  one: { object: androidSource, metadata: { apiName: 'releaseAttempts' } },
  toMany: { object: releaseAttempt, metadata: { apiName: 'evidence' } }, manyForeignKeyProperty: 'sourceId' });
defineLink({ apiName: 'release-attempt-measurements',
  one: { object: releaseAttempt, metadata: { apiName: 'measurements' } },
  toMany: { object: releaseMeasurement, metadata: { apiName: 'attempt' } }, manyForeignKeyProperty: 'attemptId' });

const optimizationPlan = defineObject({
  apiName: 'AndroidReleaseOptimizationPlan',
  displayName: 'Android release optimization plan', pluralDisplayName: 'Android release optimization plans',
  primaryKeyPropertyApiName: 'planId', titlePropertyApiName: 'label',
  properties: {
    planId: string, label: string, stageId: string, sourceId: string, status: string,
    wave: { type: 'integer' }, hypothesis: string, comparison: string, metric: string, unit: string,
    minimumRunsPerArm: { type: 'integer' }, acceptance: string, releaseGate: string, fallback: string,
  },
});

const optimizationDependency = defineObject({
  apiName: 'AndroidReleaseOptimizationDependency',
  displayName: 'Android release optimization dependency', pluralDisplayName: 'Android release optimization dependencies',
  primaryKeyPropertyApiName: 'dependencyId', titlePropertyApiName: 'dependencyId',
  properties: { dependencyId: string, planId: string, prerequisiteId: string },
});

const optimizationEvidence = defineObject({
  apiName: 'AndroidReleaseOptimizationEvidence',
  displayName: 'Android release optimization evidence', pluralDisplayName: 'Android release optimization evidence',
  primaryKeyPropertyApiName: 'evidenceId', titlePropertyApiName: 'evidenceId',
  properties: { evidenceId: string, planId: string, attemptId: string },
});

defineLink({ apiName: 'release-stage-optimization-plans',
  one: { object: releaseStage, metadata: { apiName: 'optimizationPlans' } },
  toMany: { object: optimizationPlan, metadata: { apiName: 'stage' } }, manyForeignKeyProperty: 'stageId' });
defineLink({ apiName: 'source-optimization-plans',
  one: { object: androidSource, metadata: { apiName: 'optimizationPlans' } },
  toMany: { object: optimizationPlan, metadata: { apiName: 'planSource' } }, manyForeignKeyProperty: 'sourceId' });
defineLink({ apiName: 'optimization-plan-dependencies',
  one: { object: optimizationPlan, metadata: { apiName: 'prerequisites' } },
  toMany: { object: optimizationDependency, metadata: { apiName: 'plan' } }, manyForeignKeyProperty: 'planId' });
defineLink({ apiName: 'optimization-plan-prerequisite',
  one: { object: optimizationPlan, metadata: { apiName: 'requiredBy' } },
  toMany: { object: optimizationDependency, metadata: { apiName: 'prerequisite' } }, manyForeignKeyProperty: 'prerequisiteId' });
defineLink({ apiName: 'optimization-plan-evidence',
  one: { object: optimizationPlan, metadata: { apiName: 'observations' } },
  toMany: { object: optimizationEvidence, metadata: { apiName: 'plan' } }, manyForeignKeyProperty: 'planId' });
defineLink({ apiName: 'optimization-evidence-attempt',
  one: { object: releaseAttempt, metadata: { apiName: 'optimizationEvidence' } },
  toMany: { object: optimizationEvidence, metadata: { apiName: 'attempt' } }, manyForeignKeyProperty: 'attemptId' });

const repositorySigning = defineObject({
  apiName: 'AndroidRepositorySigning', displayName: 'Android repository signing',
  pluralDisplayName: 'Android repository signing records', primaryKeyPropertyApiName: 'repositorySigningId',
  titlePropertyApiName: 'role',
  properties: {
    repositorySigningId: string, checkpointId: string, sourceId: string, role: string, repositoryUrl: string,
    certificateSha256: string, custodyStatus: string, publicationStatus: string, approvedOn: { type: 'date' },
  },
});

defineLink({
  apiName: 'checkpoint-repository-signing',
  one: { object: androidShipmentCheckpoint, metadata: { apiName: 'repositorySigningRecords' } },
  toMany: { object: repositorySigning, metadata: { apiName: 'shipmentCheckpoint' } },
  manyForeignKeyProperty: 'checkpointId',
});

defineLink({
  apiName: 'source-repository-signing',
  one: { object: androidSource, metadata: { apiName: 'repositorySigningDecisions' } },
  toMany: { object: repositorySigning, metadata: { apiName: 'decisionSource' } },
  manyForeignKeyProperty: 'sourceId',
});
