import {
  OntologyEntityTypeEnum,
  defineCreateObjectAction,
  defineLink,
  defineModifyObjectAction,
  defineObject,
  importOntologyEntity,
} from "@osdk/maker";

const str = () => ({ type: "string" as const });
const dbl = () => ({ type: "double" as const });
const int = () => ({ type: "integer" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

const oneOf = (...values: string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((value) => ({
    label: value,
    value: { type: "string" as const, string: value },
  })),
  otherValueAllowed: false,
});

// Torihiki owns Market and VenueStatus. Import their API shape as foreign
// references; rows remain in the Torihiki store, never in this ontology.
const marketReference = {
  __type: OntologyEntityTypeEnum.OBJECT_TYPE,
  apiName: "Market",
  displayName: "Market",
  pluralDisplayName: "Markets",
  primaryKeyPropertyApiName: "marketId",
  titlePropertyApiName: "symbol",
  properties: [
    { apiName: "marketId", type: "string", displayName: "Market ID" },
    { apiName: "venueId", type: "string", displayName: "Venue ID" },
    { apiName: "symbol", type: "string", displayName: "Symbol" },
    { apiName: "markPrice", type: "integer", displayName: "Mark Price" },
    { apiName: "oraclePrice", type: "integer", displayName: "Oracle Price" },
    { apiName: "lastPrice", type: "integer", displayName: "Last Trade" },
    { apiName: "openInterest", type: "integer", displayName: "Open Interest" },
    { apiName: "fundingRate", type: "integer", displayName: "Funding Rate" },
    { apiName: "maxLeverage", type: "integer", displayName: "Max Leverage" },
    { apiName: "oracleStale", type: "boolean", displayName: "Oracle Stale" },
    { apiName: "oraclePublishers", type: "integer", displayName: "Oracle Publishers" },
    { apiName: "spread", type: "integer", displayName: "Spread" },
    { apiName: "dataLoaded", type: "boolean", displayName: "Data Loaded" },
    { apiName: "readAt", type: "string", displayName: "Last Read" },
  ],
};
importOntologyEntity(marketReference as any);

const venueStatusReference = {
  __type: OntologyEntityTypeEnum.OBJECT_TYPE,
  apiName: "VenueStatus",
  displayName: "Venue Status",
  pluralDisplayName: "Venue Statuses",
  primaryKeyPropertyApiName: "venueId",
  titlePropertyApiName: "chainId",
  properties: [
    { apiName: "venueId", type: "string", displayName: "Venue ID" },
    { apiName: "chainId", type: "string", displayName: "Chain ID" },
    { apiName: "height", type: "integer", displayName: "Height" },
    { apiName: "consensus", type: "string", displayName: "Consensus" },
    { apiName: "collateral", type: "string", displayName: "Collateral" },
    { apiName: "stateRoot", type: "string", displayName: "State Root" },
    { apiName: "singleSequencer", type: "boolean", displayName: "Single Sequencer" },
    { apiName: "unbackedCollateral", type: "boolean", displayName: "Unbacked Collateral" },
    { apiName: "warningsJson", type: "string", displayName: "Warnings" },
    { apiName: "dataLoaded", type: "boolean", displayName: "Data Loaded" },
    { apiName: "endpoint", type: "string", displayName: "Endpoint" },
    { apiName: "readAt", type: "string", displayName: "Last Read" },
  ],
};
importOntologyEntity(venueStatusReference as any);

export const arbitrageOpportunity = defineObject({
  apiName: "ArbitrageOpportunity",
  displayName: "Arbitrage Opportunity",
  pluralDisplayName: "Arbitrage Opportunities",
  description: "Observed or proposed price or non-financial asymmetry. Phase A records a design proposal only; it never grants execution.",
  primaryKeyPropertyApiName: "opportunityId",
  titlePropertyApiName: "title",
  properties: {
    opportunityId: str(),
    title: str(),
    kind: str(),
    severity: str(),
    scope: str(),
    topicCategory: str(),
    status: str(),
    evidenceRefs: str(),
    estimatedAffectedPopulation: int(),
    generatedAt: ts(),
    createdAt: ts(),
    executionEnabled: bool(),
    complianceFrameworks: str(),
    requiresOwner: bool(),
  },
});

export const priceObservation = defineObject({
  apiName: "PriceObservation",
  displayName: "Price Observation",
  pluralDisplayName: "Price Observations",
  description: "One observed venue/asset quote under awai-arb.price-observation.v1. Missing prices remain null and unknown values are never zero-filled.",
  primaryKeyPropertyApiName: "observationId",
  titlePropertyApiName: "observationId",
  properties: {
    observationId: str(),
    opportunityId: str(),
    signalId: str(),
    venue: str(),
    venueId: str(),
    asset: str(),
    marketId: str(),
    bid: dbl(),
    ask: dbl(),
    mid: dbl(),
    last: dbl(),
    spot: dbl(),
    fetchedAt: ts(),
    fresh: bool(),
    comparable: bool(),
    spreadBps: dbl(),
    schemaVersion: str(),
    sourceUrl: str(),
    evidenceCid: str(),
    unknownReason: str(),
  },
});

export const arbitrageSignal = defineObject({
  apiName: "ArbitrageSignal",
  displayName: "Arbitrage Signal",
  pluralDisplayName: "Arbitrage Signals",
  description: "A proposal derived from fresh comparable observations. Paper PnL is an estimation, not investment advice, and no guaranteed yield. Phase A permits publication and estimation only; execution is always none.",
  primaryKeyPropertyApiName: "signalId",
  titlePropertyApiName: "signalId",
  properties: {
    signalId: str(),
    opportunityId: str(),
    venuePair: str(),
    asset: str(),
    spreadBps: dbl(),
    durationSeconds: int(),
    paperPnl: dbl(),
    paperPnlLabel: str(),
    feeAssumptionBps: dbl(),
    slippageAssumptionBps: dbl(),
    execution: str(),
    status: str(),
    publishedAt: ts(),
    evidenceRefs: str(),
    executionEnabled: bool(),
    complianceFrameworks: str(),
  },
});

export const tradeDesign = defineObject({
  apiName: "TradeDesign",
  displayName: "Trade Design",
  pluralDisplayName: "Trade Designs",
  description: "Design-only draft linked to a signal and Torihiki market reference. It records limits, fee assumptions and review state, with no submit or execution path. Live activation requiresOwner and remains disabled.",
  primaryKeyPropertyApiName: "tradeDesignId",
  titlePropertyApiName: "tradeDesignId",
  properties: {
    tradeDesignId: str(),
    signalId: str(),
    marketId: str(),
    venue: str(),
    venueId: str(),
    asset: str(),
    side: str(),
    quantity: dbl(),
    limitPrice: dbl(),
    maxNotional: dbl(),
    feeAssumptionBps: dbl(),
    slippageAssumptionBps: dbl(),
    costPerformanceScore: dbl(),
    costEvidenceRef: str(),
    killSwitch: bool(),
    requiresOwner: bool(),
    execution: str(),
    state: str(),
    reviewNote: str(),
    reviewedAt: ts(),
    createdAt: ts(),
    executionEnabled: bool(),
    complianceFrameworks: str(),
  },
});

export const donationIntake = defineObject({
  apiName: "DonationIntake",
  displayName: "Donation Intake",
  pluralDisplayName: "Donation Intakes",
  description: "ADR 0033 donation receipt reference. It records an intake and public receipt CID; it does not bind a wallet, sign, or move money.",
  primaryKeyPropertyApiName: "intakeId",
  titlePropertyApiName: "intakeId",
  properties: {
    intakeId: str(),
    amount: dbl(),
    asset: str(),
    receiptCid: str(),
    receivedAt: ts(),
    payerRef: str(),
    status: str(),
    liveRail: bool(),
    requiresOwner: bool(),
    executionEnabled: bool(),
  },
});

export const revenueAllocation = defineObject({
  apiName: "RevenueAllocation",
  displayName: "Revenue Allocation",
  pluralDisplayName: "Revenue Allocations",
  description: "ADR 0033 allocation of a donation receipt to running cost or relief pool. Intake total must equal allocation total for a net-zero check.",
  primaryKeyPropertyApiName: "allocationId",
  titlePropertyApiName: "allocationId",
  properties: {
    allocationId: str(),
    intakeId: str(),
    purpose: str(),
    amount: dbl(),
    asset: str(),
    receiptCid: str(),
    allocatedAt: ts(),
    status: str(),
    liveRail: bool(),
    requiresOwner: bool(),
    executionEnabled: bool(),
  },
});

// ADR 0057 (AWAI-4556) Phase B activation gate definitions. These record gate
// evidence and policy only. No object here enables execution: executionEnabled
// stays false and requiresOwner stays true on every activation record.
export const gateEvaluation = defineObject({
  apiName: "GateEvaluation",
  displayName: "Gate Evaluation",
  pluralDisplayName: "Gate Evaluations",
  description: "Read-only evaluation result of one ADR 0033 / ADR 0057 gate. Missing or unknown evidence is not-ready, never ready. A ready result is an input for an owner decision, not execution permission.",
  primaryKeyPropertyApiName: "gateEvaluationId",
  titlePropertyApiName: "gateEvaluationId",
  properties: {
    gateEvaluationId: str(),
    activationRequestId: str(),
    gate: str(),
    status: str(),
    evidenceRef: str(),
    evidenceDigest: str(),
    observedAt: ts(),
    expiresAt: ts(),
    note: str(),
    schemaVersion: str(),
    executionEnabled: bool(),
    requiresOwner: bool(),
  },
});

export const capPolicy = defineObject({
  apiName: "CapPolicy",
  displayName: "Cap Policy",
  pluralDisplayName: "Cap Policies",
  description: "Phase B exposure limits. perTrade, daily and total exposure limits are governed values; null or non-positive limits stay unknown and never permit execution.",
  primaryKeyPropertyApiName: "capPolicyId",
  titlePropertyApiName: "capPolicyId",
  properties: {
    capPolicyId: str(),
    currency: str(),
    perTradeLimit: dbl(),
    dailyLimit: dbl(),
    totalExposureLimit: dbl(),
    status: str(),
    effectiveFrom: ts(),
    reviewedAt: ts(),
    evidenceRef: str(),
    requiresOwner: bool(),
    executionEnabled: bool(),
  },
});

export const allowlistEntry = defineObject({
  apiName: "AllowlistEntry",
  displayName: "Allowlist Entry",
  pluralDisplayName: "Allowlist Entries",
  description: "Phase B venue or asset allowlist entry. Only entries with kind venue or asset and status active are usable; unknown venues or assets are denied.",
  primaryKeyPropertyApiName: "allowlistEntryId",
  titlePropertyApiName: "allowlistEntryId",
  properties: {
    allowlistEntryId: str(),
    kind: str(),
    venueId: str(),
    asset: str(),
    status: str(),
    evidenceRef: str(),
    addedAt: ts(),
    requiresOwner: bool(),
    executionEnabled: bool(),
  },
});

export const killSwitch = defineObject({
  apiName: "KillSwitch",
  displayName: "Kill Switch",
  pluralDisplayName: "Kill Switches",
  description: "Phase B kill switch state. Default is engaged (execution off). Only the owner can release it; engagement halts new orders.",
  primaryKeyPropertyApiName: "killSwitchId",
  titlePropertyApiName: "killSwitchId",
  properties: {
    killSwitchId: str(),
    state: str(),
    scope: str(),
    reason: str(),
    changedAt: ts(),
    changedBy: str(),
    requiresOwner: bool(),
    executionEnabled: bool(),
  },
});

export const activationRequest = defineObject({
  apiName: "ActivationRequest",
  displayName: "Activation Request",
  pluralDisplayName: "Activation Requests",
  description: "Request to evaluate Phase B activation. It records evidence references only. requiresOwner is always true and executionEnabled is always false; a request never activates execution.",
  primaryKeyPropertyApiName: "activationRequestId",
  titlePropertyApiName: "activationRequestId",
  properties: {
    activationRequestId: str(),
    requestedBy: str(),
    adrApprovalRef: str(),
    adrApprovalDigest: str(),
    s3GateReceiptRef: str(),
    s3GateReceiptDigest: str(),
    legalReviewRef: str(),
    legalReviewDigest: str(),
    venueId: str(),
    asset: str(),
    capPolicyId: str(),
    killSwitchId: str(),
    status: str(),
    createdAt: ts(),
    requiresOwner: bool(),
    execution: str(),
    executionEnabled: bool(),
  },
});

// AWAI-4567: ontology-calculated market analysis, paper forecast and
// recommendation scorecards. These records are assessment/design artifacts.
// They never bind a broker, order route, signing key or execution path.
export const marketAnalysis = defineObject({
  apiName: "MarketAnalysis",
  displayName: "Market Analysis",
  pluralDisplayName: "Market Analyses",
  description: "Deterministic per venue-pair/asset analysis over observed signals and observations. It reports observed spread and duration metrics only, with no future-return prediction and no execution.",
  primaryKeyPropertyApiName: "marketAnalysisId",
  titlePropertyApiName: "marketAnalysisId",
  properties: {
    marketAnalysisId: str(),
    venuePair: str(),
    asset: str(),
    signalCount: int(),
    observationCount: int(),
    minSpreadBps: dbl(),
    maxSpreadBps: dbl(),
    avgSpreadBps: dbl(),
    minDurationSeconds: int(),
    maxDurationSeconds: int(),
    avgDurationSeconds: dbl(),
    freshRatio: dbl(),
    comparableRatio: dbl(),
    freshKnownCount: int(),
    comparableKnownCount: int(),
    evidenceRefs: str(),
    schemaVersion: str(),
    analysisLabel: str(),
    execution: str(),
    executionEnabled: bool(),
    requiresOwner: bool(),
  },
});

export const paperSpreadForecast = defineObject({
  apiName: "PaperSpreadForecast",
  displayName: "Paper Spread Forecast",
  pluralDisplayName: "Paper Spread Forecasts",
  description: "Paper-only persistence estimate from observed spread duration, observation count and signal count. It is an estimation, not a market-price prediction or expected profit, and execution remains none.",
  primaryKeyPropertyApiName: "paperForecastId",
  titlePropertyApiName: "paperForecastId",
  properties: {
    paperForecastId: str(),
    tradeDesignId: str(),
    signalId: str(),
    venuePair: str(),
    asset: str(),
    observedDurationSeconds: int(),
    signalCount: int(),
    observationCount: int(),
    freshRatio: dbl(),
    comparableRatio: dbl(),
    freshKnownCount: int(),
    comparableKnownCount: int(),
    netSpreadBps: dbl(),
    feeAssumptionBps: dbl(),
    slippageAssumptionBps: dbl(),
    persistenceEstimate: dbl(),
    persistenceHorizonSeconds: int(),
    assumptions: str(),
    evidenceRefs: str(),
    inputsDigest: str(),
    schemaVersion: str(),
    forecastLabel: str(),
    forecastKind: str(),
    execution: str(),
    executionEnabled: bool(),
    requiresOwner: bool(),
  },
});

export const recommendationScorecard = defineObject({
  apiName: "RecommendationScorecard",
  displayName: "Recommendation Scorecard",
  pluralDisplayName: "Recommendation Scorecards",
  description: "DesignDecision-shaped ontology scorecard for an arbitrage design suggestion. Weights come from canonical policy and never from the deciding agent; a score is assessment-only and never grants authority.",
  primaryKeyPropertyApiName: "scorecardId",
  titlePropertyApiName: "scorecardId",
  properties: {
    scorecardId: str(),
    question: str(),
    scope: str(),
    scopeType: str(),
    signalId: str(),
    tradeDesignId: str(),
    optionsConsidered: str(),
    criteria: str(),
    criteriaSetId: str(),
    criteriaVersion: str(),
    weightsVersion: str(),
    weightsDigest: str(),
    criteriaJson: str(),
    scoreBreakdownJson: str(),
    criterionEvidenceJson: str(),
    optionTotalsJson: str(),
    totalScore: dbl(),
    chosenOption: str(),
    ownerDecisionRequired: bool(),
    ownerReason: str(),
    gateStateEvidence: str(),
    evidenceRefs: str(),
    inputsDigest: str(),
    schemaVersion: str(),
    decisionStatus: str(),
    execution: str(),
    executionEnabled: bool(),
    requiresOwner: bool(),
    grantsAuthority: bool(),
  },
});

export const recommendationGateEvidence = defineObject({
  apiName: "RecommendationGateEvidence",
  displayName: "Recommendation Gate Evidence",
  pluralDisplayName: "Recommendation Gate Evidence",
  description: "Read-only snapshot of Phase B cap, allowlist and kill-switch evidence attached to a scorecard. It never changes or lifts a gate.",
  primaryKeyPropertyApiName: "evidenceId",
  titlePropertyApiName: "evidenceId",
  properties: {
    evidenceId: str(),
    scorecardId: str(),
    capPolicyId: str(),
    capStatus: str(),
    perTradeLimit: dbl(),
    dailyLimit: dbl(),
    totalExposureLimit: dbl(),
    venueId: str(),
    venueAllowlisted: bool(),
    asset: str(),
    assetAllowlisted: bool(),
    killSwitchId: str(),
    killSwitchState: str(),
    gateSummary: str(),
    execution: str(),
    executionEnabled: bool(),
    requiresOwner: bool(),
  },
});

export const tradeRecommendation = defineObject({
  apiName: "TradeRecommendation",
  displayName: "Trade Recommendation Suggest",
  pluralDisplayName: "Trade Recommendation Suggests",
  description: "Read-only suggestion for owner/design review. It carries a RecommendationScorecard, is labelled estimation, requires owner review and never authorizes trade execution.",
  primaryKeyPropertyApiName: "recommendationId",
  titlePropertyApiName: "recommendationId",
  properties: {
    recommendationId: str(),
    scorecardId: str(),
    signalId: str(),
    tradeDesignId: str(),
    suggestion: str(),
    rationale: str(),
    chosenOption: str(),
    totalScore: dbl(),
    ownerDecisionRequired: bool(),
    ownerReason: str(),
    recommendationLabel: str(),
    evidenceRefs: str(),
    inputsDigest: str(),
    schemaVersion: str(),
    execution: str(),
    executionEnabled: bool(),
    requiresOwner: bool(),
    grantsAuthority: bool(),
  },
});

// AWAI-4610: multi-strategy catalog. Catalog rows record required data,
// availability and missing evidence only. Unobserved strategies carry null
// counts and costs; nothing here invents prices, PnL or profitability.
export const arbitrageStrategy = defineObject({
  apiName: "ArbitrageStrategy",
  displayName: "Arbitrage Strategy",
  pluralDisplayName: "Arbitrage Strategies",
  description: "Registered paper-stage arbitrage strategy hypothesis. It records strategy class, required data kinds, data availability, known friction model and missing evidence. Execution stays none and requiresOwner stays true; registration never authorizes trading.",
  primaryKeyPropertyApiName: "strategyId",
  titlePropertyApiName: "title",
  properties: {
    strategyId: str(),
    title: str(),
    strategyClass: str(),
    requiredDataKinds: str(),
    dataAvailability: str(),
    knownFrictionModel: str(),
    missingEvidenceFields: str(),
    evidenceRef: str(),
    observedEpisodeCount: int(),
    clearHurdleCount: int(),
    hurdleBps: dbl(),
    feeAssumptionBps: dbl(),
    slippageAssumptionBps: dbl(),
    paperCostScore: dbl(),
    paperCostEvidenceRef: str(),
    schemaVersion: str(),
    execution: str(),
    executionEnabled: bool(),
    requiresOwner: bool(),
  },
});

export const opportunityObservations = defineLink({
  apiName: "opportunity-observations",
  one: {
    object: arbitrageOpportunity,
    metadata: { apiName: "observations" },
  },
  toMany: {
    object: priceObservation,
    metadata: { apiName: "opportunity" },
  },
  manyForeignKeyProperty: "opportunityId",
});

export const signalOpportunity = defineLink({
  apiName: "signal-opportunity",
  one: {
    object: arbitrageOpportunity,
    metadata: { apiName: "signals" },
  },
  toMany: {
    object: arbitrageSignal,
    metadata: { apiName: "opportunity" },
  },
  manyForeignKeyProperty: "opportunityId",
});

export const signalObservations = defineLink({
  apiName: "signal-observations",
  one: {
    object: arbitrageSignal,
    metadata: { apiName: "observations" },
  },
  toMany: {
    object: priceObservation,
    metadata: { apiName: "signal" },
  },
  manyForeignKeyProperty: "signalId",
});

export const observationVenue = defineLink({
  apiName: "observation-venue",
  one: {
    object: venueStatusReference as any,
    metadata: { apiName: "observations" },
  },
  toMany: {
    object: priceObservation,
    metadata: { apiName: "venue" },
  },
  manyForeignKeyProperty: "venueId",
});

export const tradeDesignSignal = defineLink({
  apiName: "trade-design-signal",
  one: {
    object: arbitrageSignal,
    metadata: { apiName: "tradeDesigns" },
  },
  toMany: {
    object: tradeDesign,
    metadata: { apiName: "signal" },
  },
  manyForeignKeyProperty: "signalId",
});

export const tradeDesignMarket = defineLink({
  apiName: "trade-design-market",
  one: {
    object: marketReference,
    metadata: { apiName: "tradeDesigns" },
  },
  toMany: {
    object: tradeDesign,
    metadata: { apiName: "market" },
  },
  manyForeignKeyProperty: "marketId",
});

export const tradeDesignVenue = defineLink({
  apiName: "trade-design-venue",
  one: {
    object: venueStatusReference as any,
    metadata: { apiName: "tradeDesigns" },
  },
  toMany: {
    object: tradeDesign,
    metadata: { apiName: "venue" },
  },
  manyForeignKeyProperty: "venueId",
});

export const allocationIntake = defineLink({
  apiName: "allocation-intake",
  one: {
    object: donationIntake,
    metadata: { apiName: "allocations" },
  },
  toMany: {
    object: revenueAllocation,
    metadata: { apiName: "intake" },
  },
  manyForeignKeyProperty: "intakeId",
});

export const activationGateEvaluations = defineLink({
  apiName: "activation-gate-evaluations",
  one: {
    object: activationRequest,
    metadata: { apiName: "gateEvaluations" },
  },
  toMany: {
    object: gateEvaluation,
    metadata: { apiName: "activationRequest" },
  },
  manyForeignKeyProperty: "activationRequestId",
});

export const activationCapPolicy = defineLink({
  apiName: "activation-cap-policy",
  one: {
    object: capPolicy,
    metadata: { apiName: "activationRequests" },
  },
  toMany: {
    object: activationRequest,
    metadata: { apiName: "capPolicy" },
  },
  manyForeignKeyProperty: "capPolicyId",
});

export const activationKillSwitch = defineLink({
  apiName: "activation-kill-switch",
  one: {
    object: killSwitch,
    metadata: { apiName: "activationRequests" },
  },
  toMany: {
    object: activationRequest,
    metadata: { apiName: "killSwitch" },
  },
  manyForeignKeyProperty: "killSwitchId",
});

export const scorecardTradeDesign = defineLink({
  apiName: "scorecard-trade-design",
  one: {
    object: tradeDesign,
    metadata: { apiName: "scorecards" },
  },
  toMany: {
    object: recommendationScorecard,
    metadata: { apiName: "tradeDesign" },
  },
  manyForeignKeyProperty: "tradeDesignId",
});

export const scorecardRecommendations = defineLink({
  apiName: "recommendation-scorecard",
  one: {
    object: recommendationScorecard,
    metadata: { apiName: "recommendations" },
  },
  toMany: {
    object: tradeRecommendation,
    metadata: { apiName: "scorecard" },
  },
  manyForeignKeyProperty: "scorecardId",
});

export const scorecardGateEvidence = defineLink({
  apiName: "scorecard-gate-evidence",
  one: {
    object: recommendationScorecard,
    metadata: { apiName: "gateEvidence" },
  },
  toMany: {
    object: recommendationGateEvidence,
    metadata: { apiName: "scorecard" },
  },
  manyForeignKeyProperty: "scorecardId",
});

export const registerArbitrageOpportunity = defineCreateObjectAction({
  objectType: arbitrageOpportunity,
  apiName: "register-arbitrage-opportunity",
  displayName: "Register Arbitrage Opportunity",
  description: "Design-layer VALIDATE_ONLY record of an observed or proposed opportunity. No trade execution is authorized.",
  primaryKeyOption: "userInput",
  nonParameterMappings: {
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    complianceFrameworks: { type: "staticValue", staticValue: { type: "string", string: "NoExecution,EducationalOnly" } },
  },
  parameterConfiguration: {
    kind: { required: true, allowedValues: oneOf("information", "goods", "procedural", "social") },
    severity: { required: true, allowedValues: oneOf("low", "mid", "high", "critical") },
    status: { required: true, allowedValues: oneOf("observed", "proposed") },
  },
});

export const recordPriceObservation = defineCreateObjectAction({
  objectType: priceObservation,
  apiName: "record-price-observation",
  displayName: "Record Price Observation",
  description: "Design-layer VALIDATE_ONLY record of a price observation. Missing values stay null; unknown is never zero-filled.",
  primaryKeyOption: "userInput",
  nonParameterMappings: {
    schemaVersion: { type: "staticValue", staticValue: { type: "string", string: "awai-arb.price-observation.v1" } },
  },
  parameterConfiguration: {
    fresh: { required: true },
    comparable: { required: true },
  },
});

export const publishArbitrageSignal = defineCreateObjectAction({
  objectType: arbitrageSignal,
  apiName: "publish-arbitrage-signal",
  displayName: "Publish Arbitrage Signal",
  description: "Proposal-only signal publication. The action fixes execution to none and keeps executionEnabled false.",
  primaryKeyOption: "userInput",
  nonParameterMappings: {
    execution: { type: "staticValue", staticValue: { type: "string", string: "none" } },
    paperPnlLabel: { type: "staticValue", staticValue: { type: "string", string: "estimation" } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    complianceFrameworks: { type: "staticValue", staticValue: { type: "string", string: "NoExecution,EducationalOnly" } },
  },
  parameterConfiguration: {
    status: { required: true, allowedValues: oneOf("proposed", "published") },
  },
});

export const createTradeDesignDraft = defineCreateObjectAction({
  objectType: tradeDesign,
  apiName: "create-trade-design-draft",
  displayName: "Create Trade Design Draft",
  description: "Create a design-only draft for review. Live activation requires owner approval; execution is none.",
  primaryKeyOption: "userInput",
  excludedProperties: ["reviewNote", "reviewedAt"],
  nonParameterMappings: {
    killSwitch: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    execution: { type: "staticValue", staticValue: { type: "string", string: "none" } },
    state: { type: "staticValue", staticValue: { type: "string", string: "draft" } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    complianceFrameworks: { type: "staticValue", staticValue: { type: "string", string: "NoExecution,EducationalOnly" } },
    createdAt: { type: "currentTime" },
  },
  parameterConfiguration: {
    side: { required: true, allowedValues: oneOf("buy", "sell", "research", "unspecified") },
  },
});

export const reviewTradeDesignDraft = defineModifyObjectAction({
  objectType: tradeDesign,
  apiName: "review-trade-design-draft",
  displayName: "Review Trade Design Draft",
  description: "Record review of a design-only draft. Review never activates execution and never clears the owner gate.",
  excludedProperties: ["tradeDesignId", "signalId", "marketId", "venue", "venueId", "asset", "side", "quantity", "limitPrice", "maxNotional", "feeAssumptionBps", "slippageAssumptionBps", "costPerformanceScore", "costEvidenceRef", "killSwitch", "execution", "createdAt", "executionEnabled", "complianceFrameworks"],
  nonParameterMappings: {
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
  },
  parameterConfiguration: {
    state: { required: true, allowedValues: oneOf("reviewed", "rejected") },
  },
  parameterOrdering: ["objectToModifyParameter", "state", "reviewNote", "reviewedAt"],
});

export const recordDonationIntake = defineCreateObjectAction({
  objectType: donationIntake,
  apiName: "record-donation-intake",
  displayName: "Record Donation Intake",
  description: "ADR 0033 design-layer record of a donation receipt. No wallet, signing key, or live rail is bound.",
  primaryKeyOption: "userInput",
  excludedProperties: ["liveRail", "requiresOwner", "executionEnabled"],
  nonParameterMappings: {
    liveRail: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
  },
  parameterConfiguration: {
    status: { required: true, allowedValues: oneOf("recorded", "unknown") },
  },
});

export const allocateRevenue = defineCreateObjectAction({
  objectType: revenueAllocation,
  apiName: "allocate-revenue",
  displayName: "Allocate Revenue",
  description: "ADR 0033 design-layer allocation of a donation receipt to running cost or relief pool. No live money movement.",
  primaryKeyOption: "userInput",
  excludedProperties: ["liveRail", "requiresOwner", "executionEnabled"],
  nonParameterMappings: {
    liveRail: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
  },
  parameterConfiguration: {
    purpose: { required: true, allowedValues: oneOf("runningCost", "reliefPool") },
    status: { required: true, allowedValues: oneOf("recorded", "unknown") },
  },
});


// ADR 0057 (AWAI-4556) Phase B gate recording actions. Every guard is a static
// non-parameter value: callers cannot override execution, owner, kill switch,
// or executionEnabled. These actions record gate inputs only; none activates
// execution and none can release the kill switch.
export const recordGateEvaluation = defineCreateObjectAction({
  objectType: gateEvaluation,
  apiName: "record-gate-evaluation",
  displayName: "Record Gate Evaluation",
  description: "Record one Phase B gate evaluation. Missing or unknown evidence stays not-ready; a ready result never grants execution.",
  primaryKeyOption: "userInput",
  excludedProperties: ["executionEnabled", "requiresOwner"],
  nonParameterMappings: {
    schemaVersion: { type: "staticValue", staticValue: { type: "string", string: "awai-arb.phase-b-gate.v1" } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
  },
  parameterConfiguration: {
    gate: { required: true, allowedValues: oneOf("G0", "G1", "G2", "G3", "G4", "G5", "S3") },
    status: { required: true, allowedValues: oneOf("satisfied", "missing", "unknown", "failed") },
  },
});

export const defineCapPolicy = defineCreateObjectAction({
  objectType: capPolicy,
  apiName: "define-cap-policy",
  displayName: "Define Cap Policy",
  description: "Record a Phase B cap policy draft with per-trade, daily and total exposure limits. Limits are governed values; agents cannot change them and execution stays disabled.",
  primaryKeyOption: "userInput",
  excludedProperties: ["requiresOwner", "executionEnabled"],
  nonParameterMappings: {
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
  },
  parameterConfiguration: {
    status: { required: true, allowedValues: oneOf("draft", "active", "revoked", "unknown") },
  },
});

export const registerAllowlistEntry = defineCreateObjectAction({
  objectType: allowlistEntry,
  apiName: "register-allowlist-entry",
  displayName: "Register Allowlist Entry",
  description: "Record a Phase B venue or asset allowlist entry. Only active entries are usable; adding or removing entries stays with the owner and execution stays disabled.",
  primaryKeyOption: "userInput",
  excludedProperties: ["requiresOwner", "executionEnabled"],
  nonParameterMappings: {
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
  },
  parameterConfiguration: {
    kind: { required: true, allowedValues: oneOf("venue", "asset") },
    status: { required: true, allowedValues: oneOf("active", "inactive", "revoked", "unknown") },
  },
});

export const recordKillSwitch = defineCreateObjectAction({
  objectType: killSwitch,
  apiName: "record-kill-switch",
  displayName: "Record Kill Switch",
  description: "Record a Phase B kill switch state. Engaged (off) is the default. Releasing it requires an owner decision and remains outside agent automation.",
  primaryKeyOption: "userInput",
  excludedProperties: ["requiresOwner", "executionEnabled"],
  nonParameterMappings: {
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
  },
  parameterConfiguration: {
    state: { required: true, allowedValues: oneOf("engaged", "released") },
  },
});

export const requestActivation = defineCreateObjectAction({
  objectType: activationRequest,
  apiName: "request-activation",
  displayName: "Request Activation",
  description: "Record an owner-gated Phase B activation request with ADR approval, S3 gate receipt and legal review references. The action never enables execution; execution stays none and executionEnabled stays false.",
  primaryKeyOption: "userInput",
  excludedProperties: ["requiresOwner", "execution", "executionEnabled"],
  nonParameterMappings: {
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    execution: { type: "staticValue", staticValue: { type: "string", string: "none" } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
  },
  parameterConfiguration: {
    status: { required: true, allowedValues: oneOf("requested", "evaluated", "rejected") },
  },
});

// AWAI-4567 read-only assessment artifacts. These actions are validation-only
// records; they never submit an order or enable execution.
export const recordMarketAnalysis = defineCreateObjectAction({
  objectType: marketAnalysis,
  apiName: "record-market-analysis",
  displayName: "Record Market Analysis",
  description: "Record a deterministic observed-market analysis. No future-return prediction, investment advice or execution.",
  primaryKeyOption: "userInput",
  excludedProperties: ["analysisLabel", "execution", "executionEnabled", "requiresOwner"],
  nonParameterMappings: {
    analysisLabel: { type: "staticValue", staticValue: { type: "string", string: "observed-only" } },
    execution: { type: "staticValue", staticValue: { type: "string", string: "none" } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    schemaVersion: { type: "staticValue", staticValue: { type: "string", string: "awai-arb.market-analysis.v1" } },
  },
  parameterConfiguration: {
    venuePair: { required: true },
    asset: { required: true },
  },
});

export const recordPaperSpreadForecast = defineCreateObjectAction({
  objectType: paperSpreadForecast,
  apiName: "record-paper-spread-forecast",
  displayName: "Record Paper Spread Forecast",
  description: "Record a paper-only persistence estimate with explicit assumptions and evidence. It is not a market-price prediction or expected profit.",
  primaryKeyOption: "userInput",
  excludedProperties: ["forecastLabel", "forecastKind", "execution", "executionEnabled", "requiresOwner"],
  nonParameterMappings: {
    forecastLabel: { type: "staticValue", staticValue: { type: "string", string: "estimation" } },
    forecastKind: { type: "staticValue", staticValue: { type: "string", string: "paper-persistence-estimate" } },
    execution: { type: "staticValue", staticValue: { type: "string", string: "none" } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    schemaVersion: { type: "staticValue", staticValue: { type: "string", string: "awai-arb.paper-spread-forecast.v1" } },
  },
  parameterConfiguration: {
    tradeDesignId: { required: true },
    signalId: { required: true },
  },
});

export const recordRecommendationScorecard = defineCreateObjectAction({
  objectType: recommendationScorecard,
  apiName: "record-recommendation-scorecard",
  displayName: "Record Recommendation Scorecard",
  description: "Record a DesignDecision-shaped scorecard. Weights are canonical policy inputs; the score is assessment-only and never grants authority.",
  primaryKeyOption: "userInput",
  excludedProperties: ["criteriaSetId", "criteriaVersion", "weightsVersion", "weightsDigest", "execution", "executionEnabled", "requiresOwner", "grantsAuthority"],
  nonParameterMappings: {
    criteriaSetId: { type: "staticValue", staticValue: { type: "string", string: "design-default" } },
    criteriaVersion: { type: "staticValue", staticValue: { type: "string", string: "design-default@2026-12-18.2" } },
    weightsVersion: { type: "staticValue", staticValue: { type: "string", string: "design-default@2026-12-18.2" } },
    weightsDigest: { type: "staticValue", staticValue: { type: "string", string: "01c099e10191e4a805e9d2dddcbddea6e4a1c3ea5606c1d41c00b82f3a0bd859" } },
    execution: { type: "staticValue", staticValue: { type: "string", string: "none" } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    grantsAuthority: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    schemaVersion: { type: "staticValue", staticValue: { type: "string", string: "awai-arb.recommendation-scorecard.v1" } },
  },
  parameterConfiguration: {
    question: { required: true },
    scope: { required: true },
    chosenOption: { required: true, allowedValues: oneOf("observe-only", "draft-design", "reject", "owner-decision") },
    decisionStatus: { required: true, allowedValues: oneOf("estimation", "owner-decision-required") },
  },
});

export const recordRecommendationGateEvidence = defineCreateObjectAction({
  objectType: recommendationGateEvidence,
  apiName: "record-recommendation-gate-evidence",
  displayName: "Record Recommendation Gate Evidence",
  description: "Attach read-only cap, allowlist and kill-switch evidence to a scorecard. This action never changes or lifts a gate.",
  primaryKeyOption: "userInput",
  excludedProperties: ["execution", "executionEnabled", "requiresOwner"],
  nonParameterMappings: {
    execution: { type: "staticValue", staticValue: { type: "string", string: "none" } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
  },
  parameterConfiguration: {
    scorecardId: { required: true },
  },
});

export const recordTradeRecommendation = defineCreateObjectAction({
  objectType: tradeRecommendation,
  apiName: "record-trade-recommendation",
  displayName: "Record Trade Recommendation Suggest",
  description: "Record a design-only suggestion for owner review. It never authorizes execution and requiresOwner remains true.",
  primaryKeyOption: "userInput",
  excludedProperties: ["recommendationLabel", "execution", "executionEnabled", "requiresOwner", "grantsAuthority"],
  nonParameterMappings: {
    recommendationLabel: { type: "staticValue", staticValue: { type: "string", string: "estimation" } },
    execution: { type: "staticValue", staticValue: { type: "string", string: "none" } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
    grantsAuthority: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    schemaVersion: { type: "staticValue", staticValue: { type: "string", string: "awai-arb.trade-recommendation.v1" } },
  },
  parameterConfiguration: {
    scorecardId: { required: true },
    suggestion: { required: true },
  },
});

// AWAI-4610: register a catalog strategy hypothesis. Static guards cannot be
// overridden by callers; closed value sets reject unknown classes and
// availability values. Registration records missing evidence faithfully.
export const recordArbitrageStrategy = defineCreateObjectAction({
  objectType: arbitrageStrategy,
  apiName: "record-arbitrage-strategy",
  displayName: "Record Arbitrage Strategy",
  description: "Record a paper-stage strategy hypothesis with required data kinds, data availability, known friction model and missing evidence. Execution stays none, executionEnabled stays false and requiresOwner stays true.",
  primaryKeyOption: "userInput",
  excludedProperties: ["execution", "executionEnabled", "requiresOwner", "schemaVersion"],
  nonParameterMappings: {
    schemaVersion: { type: "staticValue", staticValue: { type: "string", string: "awai-arb.arbitrage-strategy.v1" } },
    execution: { type: "staticValue", staticValue: { type: "string", string: "none" } },
    executionEnabled: { type: "staticValue", staticValue: { type: "boolean", boolean: false } },
    requiresOwner: { type: "staticValue", staticValue: { type: "boolean", boolean: true } },
  },
  parameterConfiguration: {
    strategyClass: { required: true, allowedValues: oneOf("cex-spot", "cex-dex-spot", "triangular-spot", "fx-regional-spread", "funding-rate-basis", "lending-rate-spread", "compute-inference-arbitrage") },
    dataAvailability: { required: true, allowedValues: oneOf("observed", "partial", "unobserved") },
  },
});
