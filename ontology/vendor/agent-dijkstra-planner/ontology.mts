import {
  defineCreateObjectAction,
  defineLink,
  defineModifyObjectAction,
  defineObject,
} from "@osdk/maker";

const string = { type: "string" } as const;
const integer = { type: "integer" } as const;
const double = { type: "double" } as const;
const boolean = { type: "boolean" } as const;
const timestamp = { type: "timestamp" } as const;

export const ONTOLOGY_RID = "ri.ontology.yataverse.ontology.agent-dijkstra-planner";

/**
 * Palantir Foundry OSDK Ontology for:
 * 1) Full Codebase & Knowledge Graph Mapping (Repos, Modules, KnowledgeNodes, KnowledgeFacts, GraphNodes, GraphEdges)
 * 2) Dijkstra Shortest-Path Agent Work Planning & Dynamic Replanning (DijkstraPlan, PlanStep)
 * 3) Structured Ontologization, Analysis & Closed-Loop Feedback of Every Agent Work Outcome
 *    (AgentWorkRun, AgentResultArtifact, AgentFinding, EdgeCostObservation, AgentLoopFeedback)
 *
 * 13 Object Types / 16 Link Types / 14 Actions.
 */

export const codebaseRepository = defineObject({
  apiName: "CodebaseRepository",
  displayName: "Codebase Repository",
  pluralDisplayName: "Codebase Repositories",
  description: "21mbp 上の AWAI / KOTOBA / JUN / Itonami 対象リポジトリと境界ポリシー（GFTD 除外・MITHRIL 読取専用分離）。",
  primaryKeyPropertyApiName: "repoId",
  titlePropertyApiName: "repoName",
  properties: {
    repoId: string,
    orgName: string,
    repoName: string,
    rootPath: string,
    repoKind: string, // awai-os | itonami-app | kotoba | osdk-ontology | infra | workspace | other
    primaryLanguage: string,
    accessPolicy: string, // read-write | read-only-mithril
    hasOsdk: boolean,
    hasTests: boolean,
    moduleCount: integer,
    fileCount: integer,
    headSha: string,
    isDirty: boolean,
    graphNodeId: string,
    indexedAt: timestamp,
  },
});

export const codebaseModule = defineObject({
  apiName: "CodebaseModule",
  displayName: "Codebase Module",
  pluralDisplayName: "Codebase Modules",
  description: "リポジトリ内部のパッケージ・クレート・OSDK スキーマ・サブシステム・検証エントリポイント。",
  primaryKeyPropertyApiName: "moduleId",
  titlePropertyApiName: "moduleName",
  properties: {
    moduleId: string,
    repoId: string,
    moduleName: string,
    relativePath: string,
    moduleKind: string, // ts-osdk | rust-crate | clojure-kotoba | react-ui | android-aosp | python-tool | skill | config
    fileCount: integer,
    keySymbolsJson: string,
    dependenciesJson: string,
    verifyCommand: string,
    graphNodeId: string,
    indexedAt: timestamp,
  },
});

export const knowledgeNode = defineObject({
  apiName: "KnowledgeNode",
  displayName: "Knowledge Node",
  pluralDisplayName: "Knowledge Nodes",
  description: "21mbp 全 bot の MEMORY.md・memory/*.md・skills/*/SKILL.md・SOUL.md・稼働 OSDK カタログ・先例を統一表現する知識ノード。",
  primaryKeyPropertyApiName: "knowledgeId",
  titlePropertyApiName: "title",
  properties: {
    knowledgeId: string,
    kind: string, // memory-index | memory-topic | skill | ontology-catalog | decision-precedent | soul-policy | agent-promoted
    botName: string,
    title: string,
    filePath: string,
    sha256: string,
    lineCount: integer,
    bytes: integer,
    tagsJson: string,
    linearKeysJson: string,
    repoRefsJson: string,
    summary: string,
    graphNodeId: string,
    indexedAt: timestamp,
  },
});

export const knowledgeFact = defineObject({
  apiName: "KnowledgeFact",
  displayName: "Knowledge Fact",
  pluralDisplayName: "Knowledge Facts",
  description: "KnowledgeNode または AgentFinding から抽出した構造化事実・決定・メトリクス・手順・不変条件。",
  primaryKeyPropertyApiName: "factId",
  titlePropertyApiName: "headline",
  properties: {
    factId: string,
    knowledgeId: string,
    factKind: string, // decision | metric | rule | architecture | blocker | procedure | finding
    headline: string,
    body: string,
    confidence: double,
    recordedAt: timestamp,
  },
});

export const graphNode = defineObject({
  apiName: "GraphNode",
  displayName: "Graph Node",
  pluralDisplayName: "Graph Nodes",
  description: "ダイクストラ法計画グラフ上の統一頂点（repo / module / knowledge / skill / ontology / bot / gate / verification / goal）。",
  primaryKeyPropertyApiName: "nodeId",
  titlePropertyApiName: "label",
  properties: {
    nodeId: string,
    nodeKind: string, // repo | module | knowledge | skill | ontology | bot | gate | verification | goal
    label: string,
    refType: string,
    refId: string,
    domain: string,
    ownerBot: string,
    accessPolicy: string, // read-write | read-only
    baseCost: double,
    riskScore: double,
    readinessScore: double,
    metadataJson: string,
    updatedAt: timestamp,
  },
});

export const graphEdge = defineObject({
  apiName: "GraphEdge",
  displayName: "Graph Edge",
  pluralDisplayName: "Graph Edges",
  description: "ダイクストラ法の非負重み付き有向辺（実行結果の観測から動的に重みを更新）。",
  primaryKeyPropertyApiName: "edgeId",
  titlePropertyApiName: "edgeKind",
  properties: {
    edgeId: string,
    fromNodeId: string,
    toNodeId: string,
    edgeKind: string, // depends-on | contains | documented-by | uses-skill | owned-by | verified-by | gates | achieves | informs | learned-from | handoff-to
    baseCost: double,
    tokenCost: double,
    latencyCost: double,
    riskCost: double,
    failurePenalty: double,
    effectiveWeight: double, // strictly >= 0.01 (Dijkstra non-negativity invariant)
    traversals: integer,
    successes: integer,
    failures: integer,
    avgDurationMs: double,
    avgTokens: double,
    blocked: boolean,
    blockReason: string,
    rationale: string,
    updatedAt: timestamp,
  },
});

export const dijkstraPlan = defineObject({
  apiName: "DijkstraPlan",
  displayName: "Dijkstra Plan",
  pluralDisplayName: "Dijkstra Plans",
  description: "コードベース＋Knowledge OSDK グラフ上でダイクストラ法により計算された最短コスト Agent 実行計画。",
  primaryKeyPropertyApiName: "planId",
  titlePropertyApiName: "goalText",
  properties: {
    planId: string,
    actor: string,
    goalText: string,
    startNodeIdsJson: string,
    targetNodeIdsJson: string,
    status: string, // planned | in-progress | replanned | completed | failed
    totalCost: double,
    stepCount: integer,
    runnerUpCost: double,
    runnerUpPathJson: string,
    algorithm: string, // dijkstra-binary-heap-v1
    weightFormula: string,
    parentPlanId: string,
    replanReason: string,
    createdAt: timestamp,
    updatedAt: timestamp,
  },
});

export const planStep = defineObject({
  apiName: "PlanStep",
  displayName: "Plan Step",
  pluralDisplayName: "Plan Steps",
  description: "DijkstraPlan を構成する各遷移ステップ（辺・コスト・指示・進捗・紐づく実行結果）。",
  primaryKeyPropertyApiName: "stepId",
  titlePropertyApiName: "instruction",
  properties: {
    stepId: string,
    planId: string,
    stepIndex: integer,
    fromNodeId: string,
    toNodeId: string,
    edgeId: string,
    actionKind: string,
    instruction: string,
    edgeWeight: double,
    cumulativeCost: double,
    expectedTokens: double,
    expectedDurationMs: double,
    status: string, // pending | in-progress | completed | failed | skipped | blocked
    runId: string,
    updatedAt: timestamp,
  },
});

export const agentWorkRun = defineObject({
  apiName: "AgentWorkRun",
  displayName: "Agent Work Run",
  pluralDisplayName: "Agent Work Runs",
  description: "毎回の Agent 実行ターン・ワーカー作業を構造化 OSDK Object として記録した実行レコード。",
  primaryKeyPropertyApiName: "runId",
  titlePropertyApiName: "summary",
  properties: {
    runId: string,
    planId: string,
    stepId: string,
    actor: string,
    agentKind: string, // antigravity | codex | claude | itonami | worker | automation
    goal: string,
    targetNodeId: string,
    repoId: string,
    status: string, // ok | partial | failed | blocked
    durationMs: double,
    promptTokens: integer,
    completionTokens: integer,
    totalTokens: integer,
    costScore: double,
    gateAdmissionId: string,
    gateReceiptId: string,
    summary: string,
    contentSha256: string,
    startedAt: timestamp,
    finishedAt: timestamp,
  },
});

export const agentResultArtifact = defineObject({
  apiName: "AgentResultArtifact",
  displayName: "Agent Result Artifact",
  pluralDisplayName: "Agent Result Artifacts",
  description: "Agent 実行結果から抽出された成果物・証跡（PR/SHA/テスト/OSDK生成物/知識更新・メトリクス前後比較）。",
  primaryKeyPropertyApiName: "artifactId",
  titlePropertyApiName: "summary",
  properties: {
    artifactId: string,
    runId: string,
    artifactKind: string, // code-change | pr | commit | test-report | osdk-build | knowledge-update | command-output | handoff
    uriOrPath: string,
    sha256: string,
    verificationStatus: string, // passed | failed | unverified
    metricsBeforeJson: string,
    metricsAfterJson: string,
    summary: string,
    recordedAt: timestamp,
  },
});

export const agentFinding = defineObject({
  apiName: "AgentFinding",
  displayName: "Agent Finding",
  pluralDisplayName: "Agent Findings",
  description: "Agent 実行結果の内容から抽出・オントロジー化された構造化知見（原因・修正・仕様ギャップ・ブロッカー・パターン・最適化）。",
  primaryKeyPropertyApiName: "findingId",
  titlePropertyApiName: "headline",
  properties: {
    findingId: string,
    runId: string,
    findingKind: string, // root-cause | bug-fix | spec-gap | blocker | decision | pattern | optimization | regression | knowledge-update
    severity: string, // info | low | medium | high | critical
    confidence: double,
    headline: string,
    detail: string,
    linkedNodeId: string,
    promotedToKnowledgeId: string,
    recordedAt: timestamp,
  },
});

export const edgeCostObservation = defineObject({
  apiName: "EdgeCostObservation",
  displayName: "Edge Cost Observation",
  pluralDisplayName: "Edge Cost Observations",
  description: "Agent 実行結果に基づくグラフ辺の実測コストとダイクストラ重み更新履歴。",
  primaryKeyPropertyApiName: "observationId",
  titlePropertyApiName: "reason",
  properties: {
    observationId: string,
    runId: string,
    planId: string,
    stepId: string,
    edgeId: string,
    outcome: string, // ok | failed | blocked
    observedDurationMs: double,
    observedTokens: integer,
    weightBefore: double,
    weightAfter: double,
    deltaWeight: double,
    reason: string,
    observedAt: timestamp,
  },
});

export const agentLoopFeedback = defineObject({
  apiName: "AgentLoopFeedback",
  displayName: "Agent Loop Feedback",
  pluralDisplayName: "Agent Loop Feedbacks",
  description: "蓄積された Agent 実行結果・知見・辺観測の横断分析から生成され、次回 Agent ループの計画に還流するフィードバック。",
  primaryKeyPropertyApiName: "feedbackId",
  titlePropertyApiName: "headline",
  properties: {
    feedbackId: string,
    analysisId: string,
    feedbackKind: string, // bottleneck-edge | recurring-failure | high-yield-path | knowledge-gap | replan-recommendation | cost-optimization
    priority: string, // low | medium | high | critical
    targetNodeId: string,
    targetEdgeId: string,
    headline: string,
    recommendation: string,
    supportingRunIdsJson: string,
    expectedCostReductionPct: double,
    status: string, // open | applied | resolved
    generatedAt: timestamp,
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

// 16 Directed Links
export const repoModulesLink = link("planner-repo-modules", codebaseRepository, "modules", codebaseModule, "repository", "repoId");
export const knowledgeFactsLink = link("planner-knowledge-facts", knowledgeNode, "facts", knowledgeFact, "knowledgeNode", "knowledgeId");
export const nodeOutgoingEdgesLink = link("planner-node-outgoing-edges", graphNode, "outgoingEdges", graphEdge, "fromNode", "fromNodeId");
export const nodeIncomingEdgesLink = link("planner-node-incoming-edges", graphNode, "incomingEdges", graphEdge, "toNode", "toNodeId");
export const planStepsLink = link("planner-plan-steps", dijkstraPlan, "steps", planStep, "plan", "planId");
export const edgePlanStepsLink = link("planner-edge-plan-steps", graphEdge, "planSteps", planStep, "edge", "edgeId");
export const planRunsLink = link("planner-plan-runs", dijkstraPlan, "runs", agentWorkRun, "plan", "planId");
export const stepRunsLink = link("planner-step-runs", planStep, "runs", agentWorkRun, "step", "stepId");
export const nodeRunsLink = link("planner-node-runs", graphNode, "runs", agentWorkRun, "targetNode", "targetNodeId");
export const runArtifactsLink = link("planner-run-artifacts", agentWorkRun, "artifacts", agentResultArtifact, "run", "runId");
export const runFindingsLink = link("planner-run-findings", agentWorkRun, "findings", agentFinding, "run", "runId");
export const nodeFindingsLink = link("planner-node-findings", graphNode, "findings", agentFinding, "linkedNode", "linkedNodeId");
export const runEdgeObsLink = link("planner-run-edge-observations", agentWorkRun, "edgeObservations", edgeCostObservation, "run", "runId");
export const edgeCostObsLink = link("planner-edge-cost-observations", graphEdge, "costObservations", edgeCostObservation, "edge", "edgeId");
export const nodeFeedbacksLink = link("planner-node-feedbacks", graphNode, "loopFeedbacks", agentLoopFeedback, "targetNode", "targetNodeId");
export const edgeFeedbacksLink = link("planner-edge-feedbacks", graphEdge, "loopFeedbacks", agentLoopFeedback, "targetEdge", "targetEdgeId");

// 14 Non-Destructive Typed OSDK Actions
export const indexCodebaseRepoAction = defineCreateObjectAction({
  objectType: codebaseRepository,
  apiName: "index-codebase-repository",
  displayName: "Index Codebase Repository",
  description: "Register or refresh a codebase repository in the OSDK graph (excluding GFTD; enforcing MITHRIL read-only boundary).",
  primaryKeyOption: "userInput",
});

export const indexCodebaseModuleAction = defineCreateObjectAction({
  objectType: codebaseModule,
  apiName: "index-codebase-module",
  displayName: "Index Codebase Module",
  description: "Register a package, crate, subsystem, or OSDK module inside a codebase repository.",
  primaryKeyOption: "userInput",
});

export const indexKnowledgeNodeAction = defineCreateObjectAction({
  objectType: knowledgeNode,
  apiName: "index-knowledge-node",
  displayName: "Index Knowledge Node",
  description: "Register a bot memory, skill, SOUL policy, or OSDK catalog entry in the unified knowledge graph.",
  primaryKeyOption: "userInput",
});

export const extractKnowledgeFactAction = defineCreateObjectAction({
  objectType: knowledgeFact,
  apiName: "extract-knowledge-fact",
  displayName: "Extract Knowledge Fact",
  description: "Record a structured atomic fact, metric, decision, or rule extracted from a knowledge node or agent run.",
  primaryKeyOption: "userInput",
});

export const upsertGraphNodeAction = defineCreateObjectAction({
  objectType: graphNode,
  apiName: "upsert-graph-node",
  displayName: "Upsert Graph Node",
  description: "Register a unified vertex for Dijkstra shortest-path agent planning.",
  primaryKeyOption: "userInput",
});

export const upsertGraphEdgeAction = defineCreateObjectAction({
  objectType: graphEdge,
  apiName: "upsert-graph-edge",
  displayName: "Upsert Graph Edge",
  description: "Register a non-negative weighted directed edge for Dijkstra shortest-path planning.",
  primaryKeyOption: "userInput",
});

export const updateGraphEdgeWeightAction = defineModifyObjectAction({
  objectType: graphEdge,
  apiName: "update-graph-edge-weight",
  displayName: "Update Graph Edge Weight",
  description: "Update empirical Dijkstra edge cost, failure penalty, and block status from agent run observations.",
});

export const computeDijkstraPlanAction = defineCreateObjectAction({
  objectType: dijkstraPlan,
  apiName: "compute-dijkstra-plan",
  displayName: "Compute Dijkstra Plan",
  description: "Compute and persist the minimum-cost shortest-path agent execution plan over the OSDK graph.",
  primaryKeyOption: "userInput",
});

export const createPlanStepAction = defineCreateObjectAction({
  objectType: planStep,
  apiName: "create-plan-step",
  displayName: "Create Plan Step",
  description: "Record an ordered step in a Dijkstra execution plan.",
  primaryKeyOption: "userInput",
});

export const recordAgentWorkRunAction = defineCreateObjectAction({
  objectType: agentWorkRun,
  apiName: "record-agent-work-run",
  displayName: "Record Agent Work Run",
  description: "Ontologize an agent work execution turn, cost metrics, and outcome into a first-class OSDK object.",
  primaryKeyOption: "userInput",
});

export const recordAgentArtifactAction = defineCreateObjectAction({
  objectType: agentResultArtifact,
  apiName: "record-agent-result-artifact",
  displayName: "Record Agent Result Artifact",
  description: "Record a structured deliverable, PR/SHA, verification verdict, or metric delta produced by an agent run.",
  primaryKeyOption: "userInput",
});

export const recordAgentFindingAction = defineCreateObjectAction({
  objectType: agentFinding,
  apiName: "record-agent-finding",
  displayName: "Record Agent Finding",
  description: "Extract and persist a structured finding (root-cause, fix, blocker, spec-gap, optimization) from agent output.",
  primaryKeyOption: "userInput",
});

export const recordEdgeCostObservationAction = defineCreateObjectAction({
  objectType: edgeCostObservation,
  apiName: "record-edge-cost-observation",
  displayName: "Record Edge Cost Observation",
  description: "Record an empirical traversal cost observation and resulting Dijkstra edge weight adjustment.",
  primaryKeyOption: "userInput",
});

export const publishLoopFeedbackAction = defineCreateObjectAction({
  objectType: agentLoopFeedback,
  apiName: "publish-agent-loop-feedback",
  displayName: "Publish Agent Loop Feedback",
  description: "Publish an analytical recommendation synthesized from agent runs to steer subsequent agent planning loops.",
  primaryKeyOption: "userInput",
});
