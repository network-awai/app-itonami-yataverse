import { defineCreateObjectAction, defineLink, defineModifyObjectAction, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const ts = () => ({ type: "timestamp" as const });

export const agentSession = defineObject({
  apiName: "AgentSession",
  displayName: "Agent Session",
  pluralDisplayName: "Agent Sessions",
  description: "Top-level Antigravity agent execution session bound to Kotoba Labs Linear tracking.",
  primaryKeyPropertyApiName: "sessionId",
  titlePropertyApiName: "objectiveSummary",
  properties: {
    sessionId: str(),
    agentName: str(),
    linearIssueKey: str(),
    objectiveSummary: str(),
    status: str(),
    startedAt: ts(),
    updatedAt: ts(),
  },
});

export const taskUnit = defineObject({
  apiName: "TaskUnit",
  displayName: "Task Unit",
  pluralDisplayName: "Task Units",
  description: "Discrete repository or platform delivery unit with PR, merge commit, test, and worktree GC counts.",
  primaryKeyPropertyApiName: "unitId",
  titlePropertyApiName: "title",
  properties: {
    unitId: str(),
    sessionId: str(),
    batchId: str(),
    repo: str(),
    ontologyId: str(),
    title: str(),
    stage: str(),
    prUrl: str(),
    mergeCommitSha: str(),
    sdkFileCount: int(),
    testsPassed: int(),
    testsFailed: int(),
    durationMs: int(),
    diskReclaimedMb: int(),
    updatedAt: ts(),
  },
});

export const executionObservation = defineObject({
  apiName: "ExecutionObservation",
  displayName: "Execution Observation",
  pluralDisplayName: "Execution Observations",
  description: "Recorded bottleneck, spec-gap, sandbox boundary, or operational friction observed during execution.",
  primaryKeyPropertyApiName: "observationId",
  titlePropertyApiName: "category",
  properties: {
    observationId: str(),
    sessionId: str(),
    unitId: str(),
    category: str(),
    severity: str(),
    summary: str(),
    rootCause: str(),
    delayMs: int(),
    mitigationApplied: str(),
    observedAt: ts(),
  },
});

export const improvementProposal = defineObject({
  apiName: "ImprovementProposal",
  displayName: "Improvement Proposal",
  pluralDisplayName: "Improvement Proposals",
  description: "Concrete engineering or process improvement linked to a recorded ExecutionObservation.",
  primaryKeyPropertyApiName: "proposalId",
  titlePropertyApiName: "title",
  properties: {
    proposalId: str(),
    sessionId: str(),
    sourceObservationId: str(),
    title: str(),
    targetComponent: str(),
    expectedImpact: str(),
    status: str(),
    evidenceRef: str(),
    createdAt: ts(),
  },
});

export const qualityMetricSnapshot = defineObject({
  apiName: "QualityMetricSnapshot",
  displayName: "Quality Metric Snapshot",
  pluralDisplayName: "Quality Metric Snapshots",
  description: "Aggregated quality, test, improvement, and disk GC ledger snapshot for a batch or session.",
  primaryKeyPropertyApiName: "snapshotId",
  titlePropertyApiName: "scopeLabel",
  properties: {
    snapshotId: str(),
    sessionId: str(),
    scopeLabel: str(),
    unitsPlanned: int(),
    unitsMerged: int(),
    unitsLiveVerified: int(),
    totalTestsPassed: int(),
    totalTestsFailed: int(),
    observationCount: int(),
    appliedImprovementsCount: int(),
    reclaimedDiskMb: int(),
    recordedAt: ts(),
  },
});

export const sessionUnits = defineLink({
  apiName: "session-units",
  one: { object: agentSession, metadata: { apiName: "taskUnits" } },
  toMany: { object: taskUnit, metadata: { apiName: "session" } },
  manyForeignKeyProperty: "sessionId",
});

export const sessionObservations = defineLink({
  apiName: "session-observations",
  one: { object: agentSession, metadata: { apiName: "observations" } },
  toMany: { object: executionObservation, metadata: { apiName: "session" } },
  manyForeignKeyProperty: "sessionId",
});

export const unitObservations = defineLink({
  apiName: "unit-observations",
  one: { object: taskUnit, metadata: { apiName: "observations" } },
  toMany: { object: executionObservation, metadata: { apiName: "unit" } },
  manyForeignKeyProperty: "unitId",
});

export const observationImprovements = defineLink({
  apiName: "observation-improvements",
  one: { object: executionObservation, metadata: { apiName: "improvements" } },
  toMany: { object: improvementProposal, metadata: { apiName: "sourceObservation" } },
  manyForeignKeyProperty: "sourceObservationId",
});

export const sessionMetrics = defineLink({
  apiName: "session-metrics",
  one: { object: agentSession, metadata: { apiName: "metricSnapshots" } },
  toMany: { object: qualityMetricSnapshot, metadata: { apiName: "session" } },
  manyForeignKeyProperty: "sessionId",
});

export const registerAgentSession = defineCreateObjectAction({
  objectType: agentSession,
  apiName: "register-agent-session",
  displayName: "Register Agent Session",
  description: "Register an Antigravity agent session linked to Kotoba Labs Linear tracking.",
  primaryKeyOption: "userInput",
});

export const recordTaskUnit = defineCreateObjectAction({
  objectType: taskUnit,
  apiName: "record-task-unit",
  displayName: "Record Task Unit",
  description: "Record a task unit with PR URL, merge SHA, test counts, and reclaimed worktree disk.",
  primaryKeyOption: "userInput",
});

export const updateTaskUnit = defineModifyObjectAction({
  objectType: taskUnit,
  apiName: "update-task-unit",
  displayName: "Update Task Unit",
  description: "Update stage, PR, merge commit SHA, test counts, or disk reclaimed for an existing task unit.",
});

export const recordExecutionObservation = defineCreateObjectAction({
  objectType: executionObservation,
  apiName: "record-execution-observation",
  displayName: "Record Execution Observation",
  description: "Record an observed bottleneck, spec-gap, or execution friction event.",
  primaryKeyOption: "userInput",
});

export const proposeImprovement = defineCreateObjectAction({
  objectType: improvementProposal,
  apiName: "propose-improvement",
  displayName: "Propose Improvement",
  description: "Register a concrete improvement proposal anchored to an observed bottleneck.",
  primaryKeyOption: "userInput",
});

export const updateImprovementStatus = defineModifyObjectAction({
  objectType: improvementProposal,
  apiName: "update-improvement-status",
  displayName: "Update Improvement Status",
  description: "Transition an improvement proposal status (proposed, applied, verified, rejected) with evidence.",
});

export const recordQualityMetricSnapshot = defineCreateObjectAction({
  objectType: qualityMetricSnapshot,
  apiName: "record-quality-metric-snapshot",
  displayName: "Record Quality Metric Snapshot",
  description: "Record an aggregated quality, throughput, test, and improvement snapshot.",
  primaryKeyOption: "userInput",
});
