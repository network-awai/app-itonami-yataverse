import {
  defineCreateObjectAction,
  defineLink,
  defineModifyObjectAction,
  defineObject,
} from "@osdk/maker";

const string = { type: "string" } as const;
const timestamp = { type: "timestamp" } as const;
const integer = { type: "integer" } as const;
const double = { type: "double" } as const;
const boolean = { type: "boolean" } as const;

type IrValue =
  | { type: "parameterId"; parameterId: string }
  | {
      type: "staticValue";
      staticValue:
        | { type: "string"; string: string }
        | { type: "stringList"; stringList: { strings: string[] } }
        | { type: "boolean"; boolean: boolean };
    };

const param = (parameterId: string): IrValue => ({ type: "parameterId", parameterId });
const texts = (values: string[]): IrValue => ({
  type: "staticValue",
  staticValue: { type: "stringList", stringList: { strings: values } },
});
const cmp = (operator: string, left: IrValue, right: IrValue) =>
  ({ type: "comparison", comparison: { operator, left, right } }) as never;
const rule = (condition: unknown, failureMessage: string) =>
  ({ condition, displayMetadata: { failureMessage, typeClasses: [] } }) as never;

// ── 12 Object Types ──────────────────────────────────────────────────────────

export const measurementRun = defineObject({
  apiName: "MeasurementRun",
  displayName: "Measurement Run",
  pluralDisplayName: "Measurement Runs",
  primaryKeyPropertyApiName: "runId",
  titlePropertyApiName: "label",
  properties: {
    runId: string,
    label: string,
    hostId: string,
    scope: string,
    measuredAt: timestamp,
    status: string,
    primaryConstraintId: string,
    primaryConstraintTitle: string,
    flowEfficiencyPct: double,
    overallHealthScore: double,
    andonRedCount: integer,
    andonYellowCount: integer,
    totalOpenIssues: integer,
    totalOpenPrs: integer,
    totalMergedPrs7d: integer,
    totalDoneIssues7d: integer,
    summaryNotes: string,
  },
});

export const valueStream = defineObject({
  apiName: "ValueStream",
  displayName: "Value Stream",
  pluralDisplayName: "Value Streams",
  primaryKeyPropertyApiName: "streamId",
  titlePropertyApiName: "name",
  properties: {
    streamId: string,
    runId: string,
    streamKind: string,
    code: string,
    name: string,
    leadBot: string,
    throughput7d: integer,
    inventoryOpen: integer,
    wipInProgress: integer,
    staleWip7d: integer,
    blockedCount: integer,
    littlesLawLeadDays: double,
    backlogDrainWeeks: double,
    taktTimeHours: double,
    cycleTimeHours: double,
    flowEfficiencyPct: double,
    wipLimit: integer,
    wipOverrunRatio: double,
    heijunkaHealth: string,
    status: string,
  },
});

export const workstationCapacity = defineObject({
  apiName: "WorkstationCapacity",
  displayName: "Workstation Capacity",
  pluralDisplayName: "Workstation Capacities",
  primaryKeyPropertyApiName: "stationId",
  titlePropertyApiName: "name",
  properties: {
    stationId: string,
    runId: string,
    name: string,
    layer: string,
    constraintType: string,
    unit: string,
    capacityLimit: double,
    currentLoad: double,
    utilizationPct: double,
    isBottleneck: boolean,
    status: string,
    evidence: string,
  },
});

export const tocThroughputAccounting = defineObject({
  apiName: "TocThroughputAccounting",
  displayName: "TOC Throughput Accounting",
  pluralDisplayName: "TOC Throughput Accountings",
  primaryKeyPropertyApiName: "accountingId",
  titlePropertyApiName: "label",
  properties: {
    accountingId: string,
    runId: string,
    label: string,
    measuredAt: timestamp,
    throughputIssues7d: integer,
    throughputPrs7d: integer,
    throughputPrs30d: integer,
    shippedHardwareCount: integer,
    inventoryLinearOpen: integer,
    inventoryLinearInProgress: integer,
    inventoryLinearStale7d: integer,
    inventoryOpenPrs: integer,
    inventoryDraftPrs: integer,
    inventoryStalePrs7d: integer,
    inventoryOpenItems: integer,
    inventoryWaitingItems: integer,
    inventoryNeedsYouItems: integer,
    inventoryActiveItems: integer,
    inventoryProposedDispatches: integer,
    inventoryOpenHandoffs: integer,
    operatingExpenseProcs: integer,
    operatingExpenseOverBudgetCats: integer,
    operatingExpenseOverheadRamGib: double,
    operatingExpenseEnabledAutos: integer,
    operatingExpenseNonCompliantBots: integer,
    operatingExpenseInfoGaps: integer,
    valueAddItemRatioPct: double,
    wipStaleRatioPct: double,
    prDraftRatioPct: double,
    prStaleRatioPct: double,
    estimateCoveragePct: double,
    cycleCoveragePct: double,
    littlesLawGlobalWipDays: double,
    littlesLawGlobalBacklogWeeks: double,
  },
});

export const tocConstraint = defineObject({
  apiName: "TocConstraint",
  displayName: "TOC Constraint",
  pluralDisplayName: "TOC Constraints",
  primaryKeyPropertyApiName: "constraintId",
  titlePropertyApiName: "title",
  properties: {
    constraintId: string,
    runId: string,
    stationId: string,
    rank: integer,
    title: string,
    constraintKind: string,
    severity: string,
    impactScore: double,
    impactedStreamsCsv: string,
    impactedUnitCount: integer,
    evidenceSummary: string,
    step1Identify: string,
    step2Exploit: string,
    step3Subordinate: string,
    step4Elevate: string,
    step5PreventInertia: string,
    ownerBot: string,
    authorityTier: string,
    status: string,
  },
});

export const dbrBuffer = defineObject({
  apiName: "DbrBuffer",
  displayName: "DBR Buffer",
  pluralDisplayName: "DBR Buffers",
  primaryKeyPropertyApiName: "bufferId",
  titlePropertyApiName: "name",
  properties: {
    bufferId: string,
    runId: string,
    bufferKind: string,
    name: string,
    unit: string,
    targetMargin: double,
    currentRemaining: double,
    penetrationPct: double,
    zone: string,
    ropePolicy: string,
    ownerBot: string,
    evidence: string,
  },
});

export const tpsWasteRecord = defineObject({
  apiName: "TpsWasteRecord",
  displayName: "TPS Waste Record",
  pluralDisplayName: "TPS Waste Records",
  primaryKeyPropertyApiName: "wasteId",
  titlePropertyApiName: "title",
  properties: {
    wasteId: string,
    runId: string,
    wasteType: string,
    japaneseName: string,
    title: string,
    severityScore: double,
    quantifiedCount: double,
    quantifiedUnit: string,
    estimatedDragPct: double,
    primaryEvidence: string,
    rootCause: string,
    kaizenCountermeasure: string,
    ownerBot: string,
  },
});

export const andonSignal = defineObject({
  apiName: "AndonSignal",
  displayName: "Andon Signal",
  pluralDisplayName: "Andon Signals",
  primaryKeyPropertyApiName: "andonId",
  titlePropertyApiName: "title",
  properties: {
    andonId: string,
    runId: string,
    stationId: string,
    level: string,
    signalCode: string,
    title: string,
    observedValue: string,
    thresholdValue: string,
    lineStopped: boolean,
    escalationBot: string,
    remediationCommand: string,
    detectedAt: timestamp,
    status: string,
  },
});

export const kanbanPolicy = defineObject({
  apiName: "KanbanPolicy",
  displayName: "Kanban Policy",
  pluralDisplayName: "Kanban Policies",
  primaryKeyPropertyApiName: "kanbanId",
  titlePropertyApiName: "scopeName",
  properties: {
    kanbanId: string,
    runId: string,
    scopeName: string,
    metricKind: string,
    currentWip: integer,
    recommendedWipLimit: integer,
    overrunCount: integer,
    overrunRatio: double,
    pullTriggerRule: string,
    enforcementStatus: string,
    ownerBot: string,
  },
});

export const upstreamBlocker = defineObject({
  apiName: "UpstreamBlocker",
  displayName: "Upstream Blocker",
  pluralDisplayName: "Upstream Blockers",
  primaryKeyPropertyApiName: "blockerId",
  titlePropertyApiName: "title",
  properties: {
    blockerId: string,
    runId: string,
    issueKey: string,
    title: string,
    stateType: string,
    ownerBot: string,
    blockedCount: integer,
    downstreamBotsCsv: string,
    isCrossBot: boolean,
    tocImpactScore: double,
    unblockAction: string,
  },
});

export const kaizenActionPlan = defineObject({
  apiName: "KaizenActionPlan",
  displayName: "Kaizen Action Plan",
  pluralDisplayName: "Kaizen Action Plans",
  primaryKeyPropertyApiName: "planId",
  titlePropertyApiName: "title",
  properties: {
    planId: string,
    runId: string,
    targetConstraintId: string,
    targetWasteType: string,
    priorityRank: integer,
    horizon: string,
    title: string,
    authorityTier: string,
    ownerBot: string,
    expectedThroughputGain: string,
    expectedLeadTimeCutPct: double,
    verificationMetric: string,
    executionSteps: string,
    status: string,
  },
});

export const dataSourceAudit = defineObject({
  apiName: "DataSourceAudit",
  displayName: "Data Source Audit",
  pluralDisplayName: "Data Source Audits",
  primaryKeyPropertyApiName: "sourceId",
  titlePropertyApiName: "name",
  properties: {
    sourceId: string,
    runId: string,
    name: string,
    sourceKind: string,
    location: string,
    freshnessIso: timestamp,
    sha256: string,
    recordCount: integer,
    status: string,
    gapNote: string,
  },
});

// ── v2 End-to-End Value Chain Object Types (6 Added -> Total 18) ─────────────

export const procurementItem = defineObject({
  apiName: "ProcurementItem",
  displayName: "Procurement Item",
  pluralDisplayName: "Procurement Items",
  primaryKeyPropertyApiName: "procurementId",
  titlePropertyApiName: "name",
  properties: {
    procurementId: string,
    runId: string,
    category: string,
    name: string,
    supplierOrSource: string,
    leadTimeDays: double,
    requiredQty: integer,
    readyQty: integer,
    fulfillmentPct: double,
    bottleneckRisk: string,
    blockerSummary: string,
    ownerBot: string,
    authorityTier: string,
    status: string,
  },
});

export const sreSloBudget = defineObject({
  apiName: "SreSloBudget",
  displayName: "SRE SLO Budget",
  pluralDisplayName: "SRE SLO Budgets",
  primaryKeyPropertyApiName: "sloId",
  titlePropertyApiName: "serviceName",
  properties: {
    sloId: string,
    runId: string,
    serviceName: string,
    sliMetric: string,
    windowDays: integer,
    targetPct: double,
    observedPct: double,
    errorBudgetRemainingPct: double,
    burnRate: double,
    policyAction: string,
    canaryGuardEnabled: boolean,
    evidence: string,
    ownerBot: string,
  },
});

export const doraDeliveryMetric = defineObject({
  apiName: "DoraDeliveryMetric",
  displayName: "DORA Delivery Metric",
  pluralDisplayName: "DORA Delivery Metrics",
  primaryKeyPropertyApiName: "doraId",
  titlePropertyApiName: "trackName",
  properties: {
    doraId: string,
    runId: string,
    trackName: string,
    deployFreqPerWeek: double,
    leadTimeForChangesHours: double,
    changeFailureRatePct: double,
    mttrHours: double,
    performanceTier: string,
    measurementStatus: string,
    gapNote: string,
    ownerBot: string,
  },
});

export const bowtieStage = defineObject({
  apiName: "BowtieStage",
  displayName: "Bowtie Stage",
  pluralDisplayName: "Bowtie Stages",
  primaryKeyPropertyApiName: "stageId",
  titlePropertyApiName: "name",
  properties: {
    stageId: string,
    runId: string,
    wing: string,
    stageOrder: integer,
    name: string,
    conversionMetric: string,
    observedValue: string,
    targetValue: string,
    conversionRatePct: double,
    stageWipLimit: integer,
    currentWip: integer,
    cycleDays: double,
    isBottleneck: boolean,
    telemetryStatus: string,
    constraintReason: string,
    kaizenAction: string,
    ownerBot: string,
    linkedSloId: string,
  },
});

export const resilienceGuard = defineObject({
  apiName: "ResilienceGuard",
  displayName: "Resilience Guard",
  pluralDisplayName: "Resilience Guards",
  primaryKeyPropertyApiName: "guardId",
  titlePropertyApiName: "scenarioName",
  properties: {
    guardId: string,
    runId: string,
    woodsConcept: string,
    scenarioName: string,
    tested: boolean,
    recoveryMinutes: double,
    fallbackRoute: string,
    singlePointOfFailure: string,
    status: string,
    ownerBot: string,
  },
});

export const endToEndBottleneckBridge = defineObject({
  apiName: "EndToEndBottleneckBridge",
  displayName: "End-to-End Bottleneck Bridge",
  pluralDisplayName: "End-to-End Bottleneck Bridges",
  primaryKeyPropertyApiName: "bridgeId",
  titlePropertyApiName: "title",
  properties: {
    bridgeId: string,
    runId: string,
    upstreamLayer: string,
    downstreamLayer: string,
    title: string,
    causalChain: string,
    doNotExpandRule: string,
    releaseCondition: string,
    severity: string,
    ownerBot: string,
  },
});

// ── 13 Link Types ────────────────────────────────────────────────────────────

export const runToValueStreams = defineLink({
  apiName: "MeasurementRunToValueStreams",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: valueStream,
    metadata: { apiName: "valueStreams", displayName: "Value Stream", pluralDisplayName: "Value Streams", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToWorkstations = defineLink({
  apiName: "MeasurementRunToWorkstations",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: workstationCapacity,
    metadata: { apiName: "workstations", displayName: "Workstation Capacity", pluralDisplayName: "Workstation Capacities", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToAccounting = defineLink({
  apiName: "MeasurementRunToAccounting",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: tocThroughputAccounting,
    metadata: { apiName: "accountings", displayName: "TOC Accounting", pluralDisplayName: "TOC Accountings", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToConstraints = defineLink({
  apiName: "MeasurementRunToConstraints",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: tocConstraint,
    metadata: { apiName: "constraints", displayName: "TOC Constraint", pluralDisplayName: "TOC Constraints", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToBuffers = defineLink({
  apiName: "MeasurementRunToBuffers",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: dbrBuffer,
    metadata: { apiName: "buffers", displayName: "DBR Buffer", pluralDisplayName: "DBR Buffers", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToWastes = defineLink({
  apiName: "MeasurementRunToWastes",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: tpsWasteRecord,
    metadata: { apiName: "wastes", displayName: "TPS Waste", pluralDisplayName: "TPS Wastes", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToAndons = defineLink({
  apiName: "MeasurementRunToAndons",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: andonSignal,
    metadata: { apiName: "andons", displayName: "Andon Signal", pluralDisplayName: "Andon Signals", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToKanbans = defineLink({
  apiName: "MeasurementRunToKanbans",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: kanbanPolicy,
    metadata: { apiName: "kanbanPolicies", displayName: "Kanban Policy", pluralDisplayName: "Kanban Policies", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToBlockers = defineLink({
  apiName: "MeasurementRunToBlockers",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: upstreamBlocker,
    metadata: { apiName: "upstreamBlockers", displayName: "Upstream Blocker", pluralDisplayName: "Upstream Blockers", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToKaizenPlans = defineLink({
  apiName: "MeasurementRunToKaizenPlans",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: kaizenActionPlan,
    metadata: { apiName: "kaizenPlans", displayName: "Kaizen Action Plan", pluralDisplayName: "Kaizen Action Plans", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToSourceAudits = defineLink({
  apiName: "MeasurementRunToSourceAudits",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: dataSourceAudit,
    metadata: { apiName: "sourceAudits", displayName: "Data Source Audit", pluralDisplayName: "Data Source Audits", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const stationToConstraints = defineLink({
  apiName: "WorkstationToConstraints",
  one: {
    object: workstationCapacity,
    metadata: { apiName: "station", displayName: "Workstation", pluralDisplayName: "Workstations", visibility: "NORMAL" },
  },
  toMany: {
    object: tocConstraint,
    metadata: { apiName: "constraints", displayName: "TOC Constraint", pluralDisplayName: "TOC Constraints", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "stationId",
});

export const constraintToKaizenPlans = defineLink({
  apiName: "ConstraintToKaizenPlans",
  one: {
    object: tocConstraint,
    metadata: { apiName: "targetConstraint", displayName: "Target Constraint", pluralDisplayName: "Target Constraints", visibility: "NORMAL" },
  },
  toMany: {
    object: kaizenActionPlan,
    metadata: { apiName: "kaizenPlans", displayName: "Kaizen Plan", pluralDisplayName: "Kaizen Plans", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "targetConstraintId",
});

// ── v2 End-to-End Link Types (7 Added -> Total 20) ───────────────────────────

export const runToProcurements = defineLink({
  apiName: "MeasurementRunToProcurements",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: procurementItem,
    metadata: { apiName: "procurements", displayName: "Procurement Item", pluralDisplayName: "Procurement Items", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToSreSlos = defineLink({
  apiName: "MeasurementRunToSreSlos",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: sreSloBudget,
    metadata: { apiName: "sreSlos", displayName: "SRE SLO Budget", pluralDisplayName: "SRE SLO Budgets", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToDoraMetrics = defineLink({
  apiName: "MeasurementRunToDoraMetrics",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: doraDeliveryMetric,
    metadata: { apiName: "doraMetrics", displayName: "DORA Metric", pluralDisplayName: "DORA Metrics", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToBowtieStages = defineLink({
  apiName: "MeasurementRunToBowtieStages",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: bowtieStage,
    metadata: { apiName: "bowtieStages", displayName: "Bowtie Stage", pluralDisplayName: "Bowtie Stages", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToResilienceGuards = defineLink({
  apiName: "MeasurementRunToResilienceGuards",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: resilienceGuard,
    metadata: { apiName: "resilienceGuards", displayName: "Resilience Guard", pluralDisplayName: "Resilience Guards", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const runToBottleneckBridges = defineLink({
  apiName: "MeasurementRunToBottleneckBridges",
  one: {
    object: measurementRun,
    metadata: { apiName: "run", displayName: "Measurement Run", pluralDisplayName: "Measurement Runs", visibility: "NORMAL" },
  },
  toMany: {
    object: endToEndBottleneckBridge,
    metadata: { apiName: "bottleneckBridges", displayName: "Bottleneck Bridge", pluralDisplayName: "Bottleneck Bridges", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "runId",
});

export const sloToBowtieStages = defineLink({
  apiName: "SloToBowtieStages",
  one: {
    object: sreSloBudget,
    metadata: { apiName: "linkedSlo", displayName: "Linked SRE SLO", pluralDisplayName: "Linked SRE SLOs", visibility: "NORMAL" },
  },
  toMany: {
    object: bowtieStage,
    metadata: { apiName: "dependentBowtieStages", displayName: "Dependent Bowtie Stage", pluralDisplayName: "Dependent Bowtie Stages", visibility: "NORMAL" },
  },
  manyForeignKeyProperty: "linkedSloId",
});

// ── 15 Action Types ──────────────────────────────────────────────────────────

export const createMeasurementRun = defineCreateObjectAction({
  objectType: measurementRun,
  apiName: "create-measurement-run",
  displayName: "Create Measurement Run",
  actionLevelValidation: [
    rule(
      cmp("EQUALS", param("scope"), { type: "staticValue", staticValue: { type: "string", string: "awai-kotoba-jun" } }),
      "scope must be awai-kotoba-jun (GFTD/MITHRIL prohibited)",
    ),
  ],
});

export const updateMeasurementRun = defineModifyObjectAction({
  objectType: measurementRun,
  apiName: "update-measurement-run",
  displayName: "Update Measurement Run",
  excludedProperties: ["hostId", "scope", "measuredAt"],
});

export const createValueStream = defineCreateObjectAction({
  objectType: valueStream,
  apiName: "create-value-stream",
  displayName: "Create Value Stream",
});

export const createWorkstationCapacity = defineCreateObjectAction({
  objectType: workstationCapacity,
  apiName: "create-workstation-capacity",
  displayName: "Create Workstation Capacity",
});

export const createTocAccounting = defineCreateObjectAction({
  objectType: tocThroughputAccounting,
  apiName: "create-toc-accounting",
  displayName: "Record TOC Throughput Accounting",
});

export const createTocConstraint = defineCreateObjectAction({
  objectType: tocConstraint,
  apiName: "create-toc-constraint",
  displayName: "Register TOC Constraint",
  actionLevelValidation: [
    rule(
      cmp("INTERSECTS", param("authorityTier"), texts(["L2-auto", "L3-delegated", "L4-owner"])),
      "authorityTier must be L2-auto, L3-delegated, or L4-owner",
    ),
  ],
});

export const updateTocConstraint = defineModifyObjectAction({
  objectType: tocConstraint,
  apiName: "update-toc-constraint",
  displayName: "Update TOC Constraint",
  excludedProperties: ["runId", "stationId"],
});

export const createDbrBuffer = defineCreateObjectAction({
  objectType: dbrBuffer,
  apiName: "create-dbr-buffer",
  displayName: "Record DBR Buffer",
  actionLevelValidation: [
    rule(
      cmp("INTERSECTS", param("zone"), texts(["green", "yellow", "red"])),
      "zone must be green, yellow, or red",
    ),
  ],
});

export const createTpsWaste = defineCreateObjectAction({
  objectType: tpsWasteRecord,
  apiName: "create-tps-waste",
  displayName: "Record TPS Waste",
  actionLevelValidation: [
    rule(
      cmp(
        "INTERSECTS",
        param("wasteType"),
        texts(["overproduction", "waiting", "transport", "overprocessing", "inventory", "motion", "defects"]),
      ),
      "wasteType must be one of the 7 TPS wastes",
    ),
  ],
});

export const createAndonSignal = defineCreateObjectAction({
  objectType: andonSignal,
  apiName: "create-andon-signal",
  displayName: "Raise Andon Signal",
  actionLevelValidation: [
    rule(
      cmp("INTERSECTS", param("level"), texts(["red-stop", "yellow-warn", "green-ok"])),
      "level must be red-stop, yellow-warn, or green-ok",
    ),
  ],
});

export const updateAndonSignal = defineModifyObjectAction({
  objectType: andonSignal,
  apiName: "update-andon-signal",
  displayName: "Update Andon Signal",
  excludedProperties: ["runId", "stationId", "signalCode", "detectedAt"],
});

export const createKanbanPolicy = defineCreateObjectAction({
  objectType: kanbanPolicy,
  apiName: "create-kanban-policy",
  displayName: "Record Kanban Policy",
});

export const createUpstreamBlocker = defineCreateObjectAction({
  objectType: upstreamBlocker,
  apiName: "create-upstream-blocker",
  displayName: "Register Upstream Blocker",
});

export const createKaizenPlan = defineCreateObjectAction({
  objectType: kaizenActionPlan,
  apiName: "create-kaizen-plan",
  displayName: "Create Kaizen Action Plan",
  actionLevelValidation: [
    rule(
      cmp("INTERSECTS", param("horizon"), texts(["P0-immediate", "P1-short", "P2-structural"])),
      "horizon must be P0-immediate, P1-short, or P2-structural",
    ),
  ],
});

export const createSourceAudit = defineCreateObjectAction({
  objectType: dataSourceAudit,
  apiName: "create-source-audit",
  displayName: "Record Data Source Audit",
});

// ── v2 End-to-End Action Types (8 Added -> Total 23) ─────────────────────────

export const createProcurementItem = defineCreateObjectAction({
  objectType: procurementItem,
  apiName: "create-procurement-item",
  displayName: "Record Procurement Item",
  actionLevelValidation: [
    rule(
      cmp(
        "INTERSECTS",
        param("category"),
        texts(["hardware", "compute-node", "storage", "cert-dns", "signing-key", "quota-license", "legal-compliance"]),
      ),
      "invalid procurement category",
    ),
    rule(
      cmp("INTERSECTS", param("authorityTier"), texts(["L2-auto", "L3-delegated", "L4-owner"])),
      "authorityTier must be L2-auto, L3-delegated, or L4-owner",
    ),
  ],
});

export const createSreSloBudget = defineCreateObjectAction({
  objectType: sreSloBudget,
  apiName: "create-sre-slo-budget",
  displayName: "Record SRE SLO & Error Budget",
  actionLevelValidation: [
    rule(
      cmp("INTERSECTS", param("policyAction"), texts(["normal-release", "canary-only", "freeze-stabilize"])),
      "policyAction must be normal-release, canary-only, or freeze-stabilize",
    ),
  ],
});

export const updateSreSloBudget = defineModifyObjectAction({
  objectType: sreSloBudget,
  apiName: "update-sre-slo-budget",
  displayName: "Update SRE SLO & Error Budget",
  excludedProperties: ["runId", "serviceName"],
});

export const createDoraDeliveryMetric = defineCreateObjectAction({
  objectType: doraDeliveryMetric,
  apiName: "create-dora-delivery-metric",
  displayName: "Record DORA Delivery Metric",
  actionLevelValidation: [
    rule(
      cmp("INTERSECTS", param("performanceTier"), texts(["elite", "high", "medium", "low", "unknown"])),
      "performanceTier must be elite, high, medium, low, or unknown",
    ),
  ],
});

export const createBowtieStage = defineCreateObjectAction({
  objectType: bowtieStage,
  apiName: "create-bowtie-stage",
  displayName: "Record Bowtie Value Stage",
  actionLevelValidation: [
    rule(
      cmp("INTERSECTS", param("wing"), texts(["left-acquisition", "center-commit", "right-retention-expansion"])),
      "wing must be left-acquisition, center-commit, or right-retention-expansion",
    ),
    rule(
      cmp("INTERSECTS", param("telemetryStatus"), texts(["measured", "partial", "unknown-unwired"])),
      "telemetryStatus must be measured, partial, or unknown-unwired",
    ),
  ],
});

export const updateBowtieStage = defineModifyObjectAction({
  objectType: bowtieStage,
  apiName: "update-bowtie-stage",
  displayName: "Update Bowtie Value Stage",
  excludedProperties: ["runId", "wing", "stageOrder"],
});

export const createResilienceGuard = defineCreateObjectAction({
  objectType: resilienceGuard,
  apiName: "create-resilience-guard",
  displayName: "Record Resilience Engineering Guard",
  actionLevelValidation: [
    rule(
      cmp(
        "INTERSECTS",
        param("woodsConcept"),
        texts(["rebound", "robustness", "graceful-extensibility", "sustained-adaptability"]),
      ),
      "woodsConcept must be rebound, robustness, graceful-extensibility, or sustained-adaptability",
    ),
  ],
});

export const createEndToEndBridge = defineCreateObjectAction({
  objectType: endToEndBottleneckBridge,
  apiName: "create-end-to-end-bridge",
  displayName: "Record End-to-End Bottleneck Bridge",
});
