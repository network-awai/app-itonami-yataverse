import { defineCreateObjectAction, defineLink, defineModifyObjectAction, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const ts = () => ({ type: "timestamp" as const });
const int = () => ({ type: "integer" as const });
const dbl = () => ({ type: "double" as const });
const bool = () => ({ type: "boolean" as const });

export const p0AppProgram = defineObject({
  apiName: "P0AppProgram",
  displayName: "P0 App Program",
  pluralDisplayName: "P0 App Programs",
  primaryKeyPropertyApiName: "programId",
  titlePropertyApiName: "itemRef",
  properties: {
    programId: str(),
    shipmentRef: str(),
    itemRef: str(),
    owner: str(),
    packageManager: str(),
    forbiddenPackageManagers: str(),
    packageManagerPolicy: str(),
  },
});

export const p0ToolchainPolicy = defineObject({
  apiName: "P0ToolchainPolicy",
  displayName: "P0 Toolchain Policy",
  pluralDisplayName: "P0 Toolchain Policies",
  primaryKeyPropertyApiName: "policyId",
  titlePropertyApiName: "title",
  properties: {
    policyId: str(),
    programId: str(),
    scope: str(),
    title: str(),
    preferredTool: str(),
    forbiddenTools: str(),
    commandExamples: str(),
    authority: str(),
    effectiveDate: str(),
    enforcement: str(),
  },
});

export const p0Dapp = defineObject({
  apiName: "P0Dapp",
  displayName: "P0 DApp",
  pluralDisplayName: "P0 DApps",
  primaryKeyPropertyApiName: "appId",
  titlePropertyApiName: "name",
  properties: {
    appId: str(),
    programId: str(),
    name: str(),
    tier: str(),
    repo: str(),
    packageId: str(),
    implOwnerBot: str(),
    qaOwnerBot: str(),
    designOwnerBot: str(),
    gamenSpecPath: str(),
    primaryPrUrl: str(),
    linearRefs: str(),
  },
});

export const p0DappGate = defineObject({
  apiName: "P0DappGate",
  displayName: "P0 DApp Gate",
  pluralDisplayName: "P0 DApp Gates",
  primaryKeyPropertyApiName: "gateId",
  titlePropertyApiName: "label",
  properties: {
    gateId: str(),
    appId: str(),
    track: str(),
    code: str(),
    label: str(),
    criteria: str(),
    requiredForShipment: bool(),
  },
});

export const p0DappEvidence = defineObject({
  apiName: "P0DappEvidence",
  displayName: "P0 DApp Evidence",
  pluralDisplayName: "P0 DApp Evidence Records",
  primaryKeyPropertyApiName: "evidenceId",
  titlePropertyApiName: "sourceRef",
  properties: {
    evidenceId: str(),
    appId: str(),
    gateId: str(),
    track: str(),
    observedAt: ts(),
    sourceRef: str(),
    headSha: str(),
    scope: str(),
    outcome: str(),
    summary: str(),
  },
});

export const p0DesignEvaluation = defineObject({
  apiName: "P0DesignEvaluation",
  displayName: "P0 Design Evaluation",
  pluralDisplayName: "P0 Design Evaluations",
  primaryKeyPropertyApiName: "evalId",
  titlePropertyApiName: "verdict",
  properties: {
    evalId: str(),
    appId: str(),
    runId: str(),
    observedAt: ts(),
    sourceRef: str(),
    figmaSpecPresent: str(),
    appDesignDocPresent: str(),
    screenshotsPresent: str(),
    semanticOpsDefined: str(),
    structuredStateDefined: str(),
    sharedHumanAgentOps: str(),
    irreversibleGuardDefined: str(),
    noJpGoDds: str(),
    crestIconCompliant: str(),
    designTokenCompliant: str(),
    i18nMf2Ready: str(),
    a11y48dpContrast: str(),
    evaluatedCriteriaCount: int(),
    passedCriteriaCount: int(),
    scorePct: dbl(),
    designStage: str(),
    designPriorityWave: str(),
    verdict: str(),
    gaps: str(),
  },
});

export const p0QaEvaluation = defineObject({
  apiName: "P0QaEvaluation",
  displayName: "P0 QA Evaluation",
  pluralDisplayName: "P0 QA Evaluations",
  primaryKeyPropertyApiName: "qaEvalId",
  titlePropertyApiName: "verdict",
  properties: {
    qaEvalId: str(),
    appId: str(),
    runId: str(),
    observedAt: ts(),
    sourceRef: str(),
    unitTestsStatus: str(),
    abiArm64Status: str(),
    abiX8664Status: str(),
    page16KbStatus: str(),
    isolatedVmStatus: str(),
    storeInstallUpdateStatus: str(),
    restartPersistenceStatus: str(),
    physicalDeviceStatus: str(),
    manimaniRedactionStatus: str(),
    evaluatedChecks: int(),
    passedChecks: int(),
    scorePct: dbl(),
    verdict: str(),
    gaps: str(),
  },
});

export const p0LoopRun = defineObject({
  apiName: "P0LoopRun",
  displayName: "P0 Loop Run",
  pluralDisplayName: "P0 Loop Runs",
  primaryKeyPropertyApiName: "runId",
  titlePropertyApiName: "observedAt",
  properties: {
    runId: str(),
    programId: str(),
    observedAt: ts(),
    totalCoreApps: int(),
    implMergedCount: int(),
    implReadyOrMergedCount: int(),
    qaStaticOrIsolatedPassCount: int(),
    qaPhysicalPassCount: int(),
    designEvaluatedCount: int(),
    designPassCount: int(),
    openBlockerCount: int(),
    executableActionCount: int(),
    gaugeProgressAvg: dbl(),
    gaugeQualityAvg: dbl(),
    gaugeCompletionAvg: dbl(),
    gaugeDeliveryAvg: dbl(),
    unavailableSources: str(),
  },
});

export const p0Blocker = defineObject({
  apiName: "P0Blocker",
  displayName: "P0 Blocker",
  pluralDisplayName: "P0 Blockers",
  primaryKeyPropertyApiName: "blockerId",
  titlePropertyApiName: "cause",
  properties: {
    blockerId: str(),
    appId: str(),
    runId: str(),
    track: str(),
    category: str(),
    cause: str(),
    causeConfirmed: bool(),
    downstreamImpactCount: int(),
    evidenceRef: str(),
    status: str(),
    selectedActionId: str(),
  },
});

export const p0InferenceAction = defineObject({
  apiName: "P0InferenceAction",
  displayName: "P0 Inference Action",
  pluralDisplayName: "P0 Inference Actions",
  primaryKeyPropertyApiName: "actionId",
  titlePropertyApiName: "proposedAction",
  properties: {
    actionId: str(),
    blockerId: str(),
    appId: str(),
    runId: str(),
    track: str(),
    priorityScore: dbl(),
    ownerBot: str(),
    environment: str(),
    actionKind: str(),
    prerequisite: str(),
    proposedAction: str(),
    verification: str(),
    stopCondition: str(),
    executionStatus: str(),
    dispatchRef: str(),
  },
});

export const workPlan = defineObject({
  apiName: "KanjiWorkPlan",
  displayName: "Kanji Work Plan",
  pluralDisplayName: "Kanji Work Plans",
  primaryKeyPropertyApiName: "planId",
  titlePropertyApiName: "goal",
  properties: {
    planId: str(),
    goal: str(),
  },
});

export const workAction = defineObject({
  apiName: "KanjiWorkAction",
  displayName: "Kanji Work Action",
  pluralDisplayName: "Kanji Work Actions",
  primaryKeyPropertyApiName: "actionId",
  titlePropertyApiName: "target",
  properties: {
    actionId: str(),
    planId: str(),
    kind: str(),
    target: str(),
    intendedResult: str(),
    authority: str(),
    requires: str(),
    verification: str(),
    onFailure: str(),
    decision: str(),
    blockers: str(),
    source: str(),
  },
});

export const cloudItonamiAppTrack = defineObject({
  apiName: "CloudItonamiAppTrack",
  displayName: "Cloud Itonami App Track",
  pluralDisplayName: "Cloud Itonami App Tracks",
  primaryKeyPropertyApiName: "trackId",
  titlePropertyApiName: "name",
  properties: {
    trackId: str(),
    programId: str(),
    appId: str(),
    name: str(),
    priorityLayer: str(),
    priorityRank: int(),
    repo: str(),
    packageId: str(),
    ownerBot: str(),
    semanticWave: str(),
    osdkMaturityLevel: str(),
    osdkAdoptionScore: dbl(),
    semanticUiStage: str(),
    yataverseOsdkConnected: bool(),
    pnpmTsCompliant: bool(),
    targetMaturityLevel: str(),
    nextImplementationSlice: str(),
  },
});

export const osdkSemanticOperation = defineObject({
  apiName: "OsdkSemanticOperation",
  displayName: "OSDK Semantic Operation",
  pluralDisplayName: "OSDK Semantic Operations",
  primaryKeyPropertyApiName: "opId",
  titlePropertyApiName: "nounVerb",
  properties: {
    opId: str(),
    trackId: str(),
    nounVerb: str(),
    summaryJa: str(),
    actionApiName: str(),
    targetObjectApiName: str(),
    effect: str(),
    reversible: bool(),
    confirmMode: str(),
    supportsDryRun: bool(),
    requiresActorKind: bool(),
    screens: str(),
    parameterSchemaJson: str(),
    wiringStatus: str(),
  },
});

export const osdkSemanticScreen = defineObject({
  apiName: "OsdkSemanticScreen",
  displayName: "OSDK Semantic Screen",
  pluralDisplayName: "OSDK Semantic Screens",
  primaryKeyPropertyApiName: "screenId",
  titlePropertyApiName: "screenKey",
  properties: {
    screenId: str(),
    trackId: str(),
    screenKey: str(),
    primaryObjectApiName: str(),
    statusKey: str(),
    supportedOps: str(),
    paginationCursorSupported: bool(),
    zeroNetworkSafe: bool(),
    i18nLocaleDefault: str(),
    honestDisclosureRequired: bool(),
    gamenSpecRef: str(),
  },
});

export const osdkMaturityAssessment = defineObject({
  apiName: "OsdkMaturityAssessment",
  displayName: "OSDK Maturity Assessment",
  pluralDisplayName: "OSDK Maturity Assessments",
  primaryKeyPropertyApiName: "assessmentId",
  titlePropertyApiName: "level",
  properties: {
    assessmentId: str(),
    trackId: str(),
    runId: str(),
    observedAt: ts(),
    level: str(),
    hasMakerOntology: bool(),
    hasGeneratedSdk: bool(),
    hasClientAdapter: bool(),
    hasSemanticProjection: bool(),
    hasDryRunApprovalAudit: bool(),
    hasRuntimeUiTests: bool(),
    scorePct: dbl(),
    gaps: str(),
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
