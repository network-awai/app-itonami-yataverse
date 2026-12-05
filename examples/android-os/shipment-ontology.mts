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

const factoryInstallPolicy = defineObject({
  apiName: 'AndroidFactoryInstallPolicy', displayName: 'Android factory install policy',
  pluralDisplayName: 'Android factory install policies',
  primaryKeyPropertyApiName: 'policyId', titlePropertyApiName: 'label',
  properties: {
    policyId: string, label: string, sourceId: string, approvedOn: { type: 'date' },
    status: string, operation: string, devicePurpose: string, diskScope: string, imageChannel: string,
  },
});

const recoveryProfile = defineObject({
  apiName: 'AndroidRecoveryProfile', displayName: 'Android recovery profile',
  pluralDisplayName: 'Android recovery profiles',
  primaryKeyPropertyApiName: 'profileId', titlePropertyApiName: 'label',
  properties: {
    profileId: string, label: string, targetId: string, sourceId: string, status: string,
    bootLocation: string, bootSelection: string, imageTrust: string, diagnosticAccess: string,
    diskWritePolicy: string, completionEvidence: string,
  },
});

const firmwareTrustRole = defineObject({
  apiName: 'AndroidFirmwareTrustRole', displayName: 'Android firmware trust role',
  pluralDisplayName: 'Android firmware trust roles',
  primaryKeyPropertyApiName: 'roleId', titlePropertyApiName: 'label',
  properties: {
    roleId: string, label: string, targetId: string, sourceId: string, role: string,
    purpose: string, custody: string, status: string, enrollmentEvidence: string,
    publicFingerprint: string,
  },
});

defineLink({
  apiName: 'target-firmware-trust-roles',
  one: { object: androidTarget, metadata: { apiName: 'firmwareTrustRoles' } },
  toMany: { object: firmwareTrustRole, metadata: { apiName: 'target' } },
  manyForeignKeyProperty: 'targetId',
});

defineLink({
  apiName: 'source-firmware-trust-roles',
  one: { object: androidSource, metadata: { apiName: 'firmwareTrustRoles' } },
  toMany: { object: firmwareTrustRole, metadata: { apiName: 'definitionSource' } },
  manyForeignKeyProperty: 'sourceId',
});

defineLink({
  apiName: 'target-recovery-profiles',
  one: { object: androidTarget, metadata: { apiName: 'recoveryProfiles' } },
  toMany: { object: recoveryProfile, metadata: { apiName: 'target' } },
  manyForeignKeyProperty: 'targetId',
});

defineLink({
  apiName: 'source-recovery-profiles',
  one: { object: androidSource, metadata: { apiName: 'recoveryProfiles' } },
  toMany: { object: recoveryProfile, metadata: { apiName: 'decisionSource' } },
  manyForeignKeyProperty: 'sourceId',
});

defineLink({
  apiName: 'source-factory-install-policies',
  one: { object: androidSource, metadata: { apiName: 'factoryInstallPolicies' } },
  toMany: { object: factoryInstallPolicy, metadata: { apiName: 'decisionSource' } },
  manyForeignKeyProperty: 'sourceId',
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

const procedureStep = defineObject({
  apiName: 'AndroidReleaseProcedureStep', displayName: 'Android release procedure step',
  pluralDisplayName: 'Android release procedure steps', primaryKeyPropertyApiName: 'stepId', titlePropertyApiName: 'label',
  properties: {
    stepId: string, stageId: string, sourceId: string, label: string, evidenceScope: string,
    procedure: string, passEvidence: string, onFailure: string,
  },
});

const procedureObservation = defineObject({
  apiName: 'AndroidReleaseProcedureObservation', displayName: 'Android release procedure observation',
  pluralDisplayName: 'Android release procedure observations',
  primaryKeyPropertyApiName: 'observationId', titlePropertyApiName: 'observationId',
  properties: {
    observationId: string, stepId: string, sourceId: string, scope: string, outcome: string,
    evidence: string, resume: string, observedOn: { type: 'date' },
  },
});

defineLink({ apiName: 'release-procedure-observations',
  one: { object: procedureStep, metadata: { apiName: 'observations' } },
  toMany: { object: procedureObservation, metadata: { apiName: 'step' } }, manyForeignKeyProperty: 'stepId' });
defineLink({ apiName: 'source-release-procedure-observations',
  one: { object: androidSource, metadata: { apiName: 'procedureObservations' } },
  toMany: { object: procedureObservation, metadata: { apiName: 'source' } }, manyForeignKeyProperty: 'sourceId' });

const bootScenario = defineObject({
  apiName: 'AndroidBootDiagnosticScenario', displayName: 'Android boot diagnostic scenario',
  pluralDisplayName: 'Android boot diagnostic scenarios', primaryKeyPropertyApiName: 'scenarioId',
  titlePropertyApiName: 'hypothesis',
  properties: { scenarioId: string, observationId: string, layer: string, assessment: string,
    hypothesis: string, reasoning: string, nextObservation: string },
});
defineLink({ apiName: 'boot-diagnostic-scenarios',
  one: { object: procedureObservation, metadata: { apiName: 'diagnosticScenarios' } },
  toMany: { object: bootScenario, metadata: { apiName: 'observation' } }, manyForeignKeyProperty: 'observationId' });

const procedureDependency = defineObject({
  apiName: 'AndroidReleaseProcedureDependency', displayName: 'Android release procedure dependency',
  pluralDisplayName: 'Android release procedure dependencies',
  primaryKeyPropertyApiName: 'dependencyId', titlePropertyApiName: 'dependencyId',
  properties: { dependencyId: string, stepId: string, prerequisiteId: string },
});

defineLink({ apiName: 'release-stage-procedure-steps',
  one: { object: releaseStage, metadata: { apiName: 'procedureSteps' } },
  toMany: { object: procedureStep, metadata: { apiName: 'stage' } }, manyForeignKeyProperty: 'stageId' });
defineLink({ apiName: 'source-release-procedure-steps',
  one: { object: androidSource, metadata: { apiName: 'procedureSteps' } },
  toMany: { object: procedureStep, metadata: { apiName: 'reference' } }, manyForeignKeyProperty: 'sourceId' });
defineLink({ apiName: 'release-procedure-dependencies',
  one: { object: procedureStep, metadata: { apiName: 'prerequisites' } },
  toMany: { object: procedureDependency, metadata: { apiName: 'step' } }, manyForeignKeyProperty: 'stepId' });
defineLink({ apiName: 'release-procedure-prerequisites',
  one: { object: procedureStep, metadata: { apiName: 'requiredBy' } },
  toMany: { object: procedureDependency, metadata: { apiName: 'prerequisite' } }, manyForeignKeyProperty: 'prerequisiteId' });

const procedureGate = defineObject({
  apiName: 'AndroidReleaseProcedureGate', displayName: 'Android release procedure gate',
  pluralDisplayName: 'Android release procedure gates', primaryKeyPropertyApiName: 'gateId', titlePropertyApiName: 'label',
  properties: { gateId: string, stepId: string, sourceId: string, actor: string, kind: string, resource: string, label: string },
});
defineLink({ apiName: 'release-procedure-gates',
  one: { object: procedureStep, metadata: { apiName: 'gates' } },
  toMany: { object: procedureGate, metadata: { apiName: 'step' } }, manyForeignKeyProperty: 'stepId' });
defineLink({ apiName: 'source-release-procedure-gates',
  one: { object: androidSource, metadata: { apiName: 'procedureGates' } },
  toMany: { object: procedureGate, metadata: { apiName: 'source' } }, manyForeignKeyProperty: 'sourceId' });

const releaseRun = defineObject({
  apiName: 'AndroidReleaseRun', displayName: 'Android release run', pluralDisplayName: 'Android release runs',
  primaryKeyPropertyApiName: 'runId', titlePropertyApiName: 'runId',
  properties: { runId: string, targetId: string, deviceId: string, factoryBuild: string, targetBuild: string,
    startedOn: { type: 'date' } },
});
const procedureResult = defineObject({
  apiName: 'AndroidReleaseProcedureResult', displayName: 'Android release procedure result',
  pluralDisplayName: 'Android release procedure results', primaryKeyPropertyApiName: 'resultId', titlePropertyApiName: 'resultId',
  properties: { resultId: string, runId: string, stepId: string, outcome: string, scope: string, evidence: string,
    recordedAt: string, recordedBy: string, basis: string },
});
defineLink({ apiName: 'release-run-results',
  one: { object: releaseRun, metadata: { apiName: 'results' } },
  toMany: { object: procedureResult, metadata: { apiName: 'run' } }, manyForeignKeyProperty: 'runId' });
defineLink({ apiName: 'release-procedure-results',
  one: { object: procedureStep, metadata: { apiName: 'results' } },
  toMany: { object: procedureResult, metadata: { apiName: 'step' } }, manyForeignKeyProperty: 'stepId' });
defineLink({ apiName: 'target-release-runs',
  one: { object: androidTarget, metadata: { apiName: 'releaseRuns' } },
  toMany: { object: releaseRun, metadata: { apiName: 'target' } }, manyForeignKeyProperty: 'targetId' });

const debugRouteActivity = defineObject({
  apiName: 'AndroidDebugRouteActivity', displayName: 'Android debug route activity',
  pluralDisplayName: 'Android debug route activities', primaryKeyPropertyApiName: 'activityId', titlePropertyApiName: 'label',
  properties: { activityId: string, routeId: string, phase: string, label: string,
    optimisticSec: { type: 'integer' }, expectedSec: { type: 'integer' }, pessimisticSec: { type: 'integer' },
    basis: string, gateResource: string, note: string, sourceId: string },
});
const debugRouteDependency = defineObject({
  apiName: 'AndroidDebugRouteDependency', displayName: 'Android debug route dependency',
  pluralDisplayName: 'Android debug route dependencies', primaryKeyPropertyApiName: 'dependencyId', titlePropertyApiName: 'dependencyId',
  properties: { dependencyId: string, activityId: string, prerequisiteId: string },
});
const debugRouteCoverage = defineObject({
  apiName: 'AndroidDebugRouteCoverage', displayName: 'Android debug route coverage',
  pluralDisplayName: 'Android debug route coverage', primaryKeyPropertyApiName: 'coverageId', titlePropertyApiName: 'label',
  properties: { coverageId: string, routeId: string, question: string, label: string, answer: string, reason: string, sourceId: string },
});
defineLink({ apiName: 'debug-route-activity-dependencies',
  one: { object: debugRouteActivity, metadata: { apiName: 'prerequisites' } },
  toMany: { object: debugRouteDependency, metadata: { apiName: 'activity' } }, manyForeignKeyProperty: 'activityId' });
defineLink({ apiName: 'debug-route-activity-prerequisite',
  one: { object: debugRouteActivity, metadata: { apiName: 'requiredBy' } },
  toMany: { object: debugRouteDependency, metadata: { apiName: 'prerequisite' } }, manyForeignKeyProperty: 'prerequisiteId' });
defineLink({ apiName: 'source-debug-route-activities',
  one: { object: androidSource, metadata: { apiName: 'debugRouteActivities' } },
  toMany: { object: debugRouteActivity, metadata: { apiName: 'source' } }, manyForeignKeyProperty: 'sourceId' });
defineLink({ apiName: 'source-debug-route-coverage',
  one: { object: androidSource, metadata: { apiName: 'debugRouteCoverage' } },
  toMany: { object: debugRouteCoverage, metadata: { apiName: 'source' } }, manyForeignKeyProperty: 'sourceId' });

const releaseConfiguration = defineObject({
  apiName: 'AndroidReleaseConfiguration', displayName: 'Android release configuration',
  pluralDisplayName: 'Android release configurations', primaryKeyPropertyApiName: 'configurationId', titlePropertyApiName: 'label',
  properties: { configurationId: string, label: string, runner: string, storage: string, custody: string, qualification: string },
});

const releaseRouteDecision = defineObject({
  apiName: 'AndroidReleaseRouteDecision', displayName: 'Android release route decision',
  pluralDisplayName: 'Android release route decisions', primaryKeyPropertyApiName: 'decisionId', titlePropertyApiName: 'label',
  properties: {
    decisionId: string, label: string, stageId: string, configurationId: string, sourceId: string,
    disposition: string, scope: string, observation: string, nextValidation: string,
  },
});

defineLink({ apiName: 'release-stage-route-decisions',
  one: { object: releaseStage, metadata: { apiName: 'routeDecisions' } },
  toMany: { object: releaseRouteDecision, metadata: { apiName: 'stage' } }, manyForeignKeyProperty: 'stageId' });
defineLink({ apiName: 'release-configuration-route-decisions',
  one: { object: releaseConfiguration, metadata: { apiName: 'routeDecisions' } },
  toMany: { object: releaseRouteDecision, metadata: { apiName: 'configuration' } }, manyForeignKeyProperty: 'configurationId' });
defineLink({ apiName: 'source-release-route-decisions',
  one: { object: androidSource, metadata: { apiName: 'releaseRouteDecisions' } },
  toMany: { object: releaseRouteDecision, metadata: { apiName: 'decisionSource' } }, manyForeignKeyProperty: 'sourceId' });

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
