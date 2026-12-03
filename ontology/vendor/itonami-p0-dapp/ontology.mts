import { defineCreateObjectAction, defineLink, defineModifyObjectAction, defineObject } from "@osdk/maker";

const string = { type: "string" } as const;
const timestamp = { type: "timestamp" } as const;
const integer = { type: "integer" } as const;
const double = { type: "double" } as const;
const boolean = { type: "boolean" } as const;

export const p0AppProgram = defineObject({
  apiName: "P0AppProgram",
  displayName: "P0 App Program",
  pluralDisplayName: "P0 App Programs",
  primaryKeyPropertyApiName: "programId",
  titlePropertyApiName: "itemRef",
  properties: {
    programId: string,
    shipmentRef: string,
    itemRef: string,
    owner: string,
    packageManager: string,
    forbiddenPackageManagers: string,
    packageManagerPolicy: string,
  },
});

export const p0ToolchainPolicy = defineObject({
  apiName: "P0ToolchainPolicy",
  displayName: "P0 Toolchain Policy",
  pluralDisplayName: "P0 Toolchain Policies",
  primaryKeyPropertyApiName: "policyId",
  titlePropertyApiName: "title",
  properties: {
    policyId: string,
    programId: string,
    scope: string,
    title: string,
    preferredTool: string,
    forbiddenTools: string,
    commandExamples: string,
    authority: string,
    effectiveDate: string,
    enforcement: string,
  },
});

export const p0Dapp = defineObject({
  apiName: "P0Dapp",
  displayName: "P0 DApp",
  pluralDisplayName: "P0 DApps",
  primaryKeyPropertyApiName: "appId",
  titlePropertyApiName: "name",
  properties: {
    appId: string,
    programId: string,
    name: string,
    tier: string,
    repo: string,
    packageId: string,
    implOwnerBot: string,
    qaOwnerBot: string,
    designOwnerBot: string,
    gamenSpecPath: string,
    primaryPrUrl: string,
    linearRefs: string,
  },
});

export const p0DappGate = defineObject({
  apiName: "P0DappGate",
  displayName: "P0 DApp Gate",
  pluralDisplayName: "P0 DApp Gates",
  primaryKeyPropertyApiName: "gateId",
  titlePropertyApiName: "label",
  properties: {
    gateId: string,
    appId: string,
    track: string,
    code: string,
    label: string,
    criteria: string,
    requiredForShipment: boolean,
  },
});

export const p0DappEvidence = defineObject({
  apiName: "P0DappEvidence",
  displayName: "P0 DApp Evidence",
  pluralDisplayName: "P0 DApp Evidence Records",
  primaryKeyPropertyApiName: "evidenceId",
  titlePropertyApiName: "sourceRef",
  properties: {
    evidenceId: string,
    appId: string,
    gateId: string,
    track: string,
    observedAt: timestamp,
    sourceRef: string,
    headSha: string,
    scope: string,
    outcome: string,
    summary: string,
  },
});

export const p0DesignEvaluation = defineObject({
  apiName: "P0DesignEvaluation",
  displayName: "P0 Design Evaluation",
  pluralDisplayName: "P0 Design Evaluations",
  primaryKeyPropertyApiName: "evalId",
  titlePropertyApiName: "verdict",
  properties: {
    evalId: string,
    appId: string,
    runId: string,
    observedAt: timestamp,
    sourceRef: string,
    figmaSpecPresent: string,
    appDesignDocPresent: string,
    screenshotsPresent: string,
    semanticOpsDefined: string,
    structuredStateDefined: string,
    sharedHumanAgentOps: string,
    irreversibleGuardDefined: string,
    noJpGoDds: string,
    crestIconCompliant: string,
    designTokenCompliant: string,
    i18nMf2Ready: string,
    a11y48dpContrast: string,
    evaluatedCriteriaCount: integer,
    passedCriteriaCount: integer,
    scorePct: double,
    designStage: string,
    designPriorityWave: string,
    verdict: string,
    gaps: string,
  },
});

export const p0QaEvaluation = defineObject({
  apiName: "P0QaEvaluation",
  displayName: "P0 QA Evaluation",
  pluralDisplayName: "P0 QA Evaluations",
  primaryKeyPropertyApiName: "qaEvalId",
  titlePropertyApiName: "verdict",
  properties: {
    qaEvalId: string,
    appId: string,
    runId: string,
    observedAt: timestamp,
    sourceRef: string,
    unitTestsStatus: string,
    abiArm64Status: string,
    abiX8664Status: string,
    page16KbStatus: string,
    isolatedVmStatus: string,
    storeInstallUpdateStatus: string,
    restartPersistenceStatus: string,
    physicalDeviceStatus: string,
    manimaniRedactionStatus: string,
    evaluatedChecks: integer,
    passedChecks: integer,
    scorePct: double,
    verdict: string,
    gaps: string,
  },
});

export const p0LoopRun = defineObject({
  apiName: "P0LoopRun",
  displayName: "P0 Loop Run",
  pluralDisplayName: "P0 Loop Runs",
  primaryKeyPropertyApiName: "runId",
  titlePropertyApiName: "observedAt",
  properties: {
    runId: string,
    programId: string,
    observedAt: timestamp,
    totalCoreApps: integer,
    implMergedCount: integer,
    implReadyOrMergedCount: integer,
    qaStaticOrIsolatedPassCount: integer,
    qaPhysicalPassCount: integer,
    designEvaluatedCount: integer,
    designPassCount: integer,
    openBlockerCount: integer,
    executableActionCount: integer,
    gaugeProgressAvg: double,
    gaugeQualityAvg: double,
    gaugeCompletionAvg: double,
    gaugeDeliveryAvg: double,
    unavailableSources: string,
  },
});

export const p0Blocker = defineObject({
  apiName: "P0Blocker",
  displayName: "P0 Blocker",
  pluralDisplayName: "P0 Blockers",
  primaryKeyPropertyApiName: "blockerId",
  titlePropertyApiName: "cause",
  properties: {
    blockerId: string,
    appId: string,
    runId: string,
    track: string,
    category: string,
    cause: string,
    causeConfirmed: boolean,
    downstreamImpactCount: integer,
    evidenceRef: string,
    status: string,
    selectedActionId: string,
  },
});

export const p0InferenceAction = defineObject({
  apiName: "P0InferenceAction",
  displayName: "P0 Inference Action",
  pluralDisplayName: "P0 Inference Actions",
  primaryKeyPropertyApiName: "actionId",
  titlePropertyApiName: "proposedAction",
  properties: {
    actionId: string,
    blockerId: string,
    appId: string,
    runId: string,
    track: string,
    priorityScore: double,
    ownerBot: string,
    environment: string,
    actionKind: string,
    prerequisite: string,
    proposedAction: string,
    verification: string,
    stopCondition: string,
    executionStatus: string,
    dispatchRef: string,
  },
});

export const workPlan = defineObject({
  apiName: "KanjiWorkPlan",
  displayName: "Kanji Work Plan",
  pluralDisplayName: "Kanji Work Plans",
  primaryKeyPropertyApiName: "planId",
  titlePropertyApiName: "goal",
  properties: {
    planId: string,
    goal: string,
  },
});

export const workAction = defineObject({
  apiName: "KanjiWorkAction",
  displayName: "Kanji Work Action",
  pluralDisplayName: "Kanji Work Actions",
  primaryKeyPropertyApiName: "actionId",
  titlePropertyApiName: "target",
  properties: {
    actionId: string,
    planId: string,
    kind: string,
    target: string,
    intendedResult: string,
    authority: string,
    requires: string,
    verification: string,
    onFailure: string,
    decision: string,
    blockers: string,
    source: string,
  },
});

export const cloudItonamiAppTrack = defineObject({
  apiName: "CloudItonamiAppTrack",
  displayName: "Cloud Itonami App Track",
  pluralDisplayName: "Cloud Itonami App Tracks",
  primaryKeyPropertyApiName: "trackId",
  titlePropertyApiName: "name",
  properties: {
    trackId: string,
    programId: string,
    appId: string,
    name: string,
    priorityLayer: string,
    priorityRank: integer,
    repo: string,
    packageId: string,
    ownerBot: string,
    semanticWave: string,
    osdkMaturityLevel: string,
    osdkAdoptionScore: double,
    semanticUiStage: string,
    yataverseOsdkConnected: boolean,
    pnpmTsCompliant: boolean,
    targetMaturityLevel: string,
    nextImplementationSlice: string,
  },
});

export const osdkSemanticOperation = defineObject({
  apiName: "OsdkSemanticOperation",
  displayName: "OSDK Semantic Operation",
  pluralDisplayName: "OSDK Semantic Operations",
  primaryKeyPropertyApiName: "opId",
  titlePropertyApiName: "nounVerb",
  properties: {
    opId: string,
    trackId: string,
    nounVerb: string,
    summaryJa: string,
    actionApiName: string,
    targetObjectApiName: string,
    effect: string,
    reversible: boolean,
    confirmMode: string,
    supportsDryRun: boolean,
    requiresActorKind: boolean,
    screens: string,
    parameterSchemaJson: string,
    wiringStatus: string,
  },
});

export const osdkSemanticScreen = defineObject({
  apiName: "OsdkSemanticScreen",
  displayName: "OSDK Semantic Screen",
  pluralDisplayName: "OSDK Semantic Screens",
  primaryKeyPropertyApiName: "screenId",
  titlePropertyApiName: "screenKey",
  properties: {
    screenId: string,
    trackId: string,
    screenKey: string,
    primaryObjectApiName: string,
    statusKey: string,
    supportedOps: string,
    paginationCursorSupported: boolean,
    zeroNetworkSafe: boolean,
    i18nLocaleDefault: string,
    honestDisclosureRequired: boolean,
    gamenSpecRef: string,
  },
});

export const osdkMaturityAssessment = defineObject({
  apiName: "OsdkMaturityAssessment",
  displayName: "OSDK Maturity Assessment",
  pluralDisplayName: "OSDK Maturity Assessments",
  primaryKeyPropertyApiName: "assessmentId",
  titlePropertyApiName: "level",
  properties: {
    assessmentId: string,
    trackId: string,
    runId: string,
    observedAt: timestamp,
    level: string,
    hasMakerOntology: boolean,
    hasGeneratedSdk: boolean,
    hasClientAdapter: boolean,
    hasSemanticProjection: boolean,
    hasDryRunApprovalAudit: boolean,
    hasRuntimeUiTests: boolean,
    scorePct: double,
    gaps: string,
  },
});

function link(
  apiName: string,
  one: ReturnType<typeof defineObject>,
  list: string,
  many: ReturnType<typeof defineObject>,
  single: string,
  foreignKey: string,
) {
  return defineLink({
    apiName,
    one: { object: one, metadata: { apiName: list } },
    toMany: { object: many, metadata: { apiName: single } },
    manyForeignKeyProperty: foreignKey,
  });
}

export const programDapps = link("p0-program-dapps", p0AppProgram, "dapps", p0Dapp, "program", "programId");
export const programRuns = link("p0-program-runs", p0AppProgram, "loopRuns", p0LoopRun, "program", "programId");
export const programToolchainPolicies = link(
  "p0-program-toolchain-policies",
  p0AppProgram,
  "toolchainPolicies",
  p0ToolchainPolicy,
  "program",
  "programId",
);
export const dappGates = link("p0-dapp-gates", p0Dapp, "gates", p0DappGate, "dapp", "appId");
export const dappEvidence = link("p0-dapp-evidence", p0Dapp, "evidence", p0DappEvidence, "dapp", "appId");
export const gateEvidence = link("p0-gate-evidence", p0DappGate, "evidence", p0DappEvidence, "gate", "gateId");
export const dappDesignEvaluations = link("p0-dapp-design-evals", p0Dapp, "designEvaluations", p0DesignEvaluation, "dapp", "appId");
export const dappQaEvaluations = link("p0-dapp-qa-evals", p0Dapp, "qaEvaluations", p0QaEvaluation, "dapp", "appId");
export const dappBlockers = link("p0-dapp-blockers", p0Dapp, "blockers", p0Blocker, "dapp", "appId");
export const dappInferenceActions = link("p0-dapp-inference-actions", p0Dapp, "inferenceActions", p0InferenceAction, "dapp", "appId");
export const runDesignEvaluations = link("p0-run-design-evals", p0LoopRun, "designEvaluations", p0DesignEvaluation, "loopRun", "runId");
export const runQaEvaluations = link("p0-run-qa-evals", p0LoopRun, "qaEvaluations", p0QaEvaluation, "loopRun", "runId");
export const runBlockers = link("p0-run-blockers", p0LoopRun, "blockers", p0Blocker, "loopRun", "runId");
export const runInferenceActions = link("p0-run-inference-actions", p0LoopRun, "inferenceActions", p0InferenceAction, "loopRun", "runId");
export const blockerInferenceActions = link("p0-blocker-inference-actions", p0Blocker, "inferenceActions", p0InferenceAction, "blocker", "blockerId");
export const plannedActions = link("kanji-work-plan-actions", workPlan, "actions", workAction, "plan", "planId");
export const programCloudItonamiTracks = link("p0-program-cloud-itonami-tracks", p0AppProgram, "cloudItonamiTracks", cloudItonamiAppTrack, "program", "programId");
export const trackSemanticOperations = link("track-semantic-operations", cloudItonamiAppTrack, "semanticOperations", osdkSemanticOperation, "track", "trackId");
export const trackSemanticScreens = link("track-semantic-screens", cloudItonamiAppTrack, "semanticScreens", osdkSemanticScreen, "track", "trackId");
export const trackMaturityAssessments = link("track-maturity-assessments", cloudItonamiAppTrack, "maturityAssessments", osdkMaturityAssessment, "track", "trackId");
export const runMaturityAssessments = link("run-maturity-assessments", p0LoopRun, "maturityAssessments", osdkMaturityAssessment, "loopRun", "runId");

export const recordP0Evidence = defineCreateObjectAction({
  objectType: p0DappEvidence,
  apiName: "record-p0-evidence",
  displayName: "Record P0 Evidence",
  description: "Record primary verification evidence (implementation, QA, design, or delivery) for a P0 DApp gate.",
  primaryKeyOption: "userInput",
});

export const recordOsdkMaturityAssessment = defineCreateObjectAction({
  objectType: osdkMaturityAssessment,
  apiName: "record-osdk-maturity-assessment",
  displayName: "Record OSDK Maturity Assessment",
  description: "Record an M0-M4 osdk-ts + Semantic UI maturity evaluation snapshot for a cloud-itonami app track.",
  primaryKeyOption: "userInput",
});

export const registerSemanticOperation = defineCreateObjectAction({
  objectType: osdkSemanticOperation,
  apiName: "register-semantic-operation",
  displayName: "Register Semantic Operation",
  description: "Register a noun.verb Semantic UI operation backed by an OSDK action contract.",
  primaryKeyOption: "userInput",
});

export const registerSemanticScreen = defineCreateObjectAction({
  objectType: osdkSemanticScreen,
  apiName: "register-semantic-screen",
  displayName: "Register Semantic Screen",
  description: "Register a Semantic UI screen schema (screen/status separated from domain status).",
  primaryKeyOption: "userInput",
});

export const updateAppTrackMaturity = defineModifyObjectAction({
  objectType: cloudItonamiAppTrack,
  apiName: "update-app-track-maturity",
  displayName: "Update App Track Maturity",
  description: "Update a CloudItonamiAppTrack maturity level, score, Semantic UI stage, and next implementation slice.",
});

export const recordP0InferenceAction = defineCreateObjectAction({
  objectType: p0InferenceAction,
  apiName: "record-p0-inference-action",
  displayName: "Record P0 Inference Action",
  description: "Record a prioritized P0 blocker resolution action and dispatch reference.",
  primaryKeyOption: "userInput",
});
