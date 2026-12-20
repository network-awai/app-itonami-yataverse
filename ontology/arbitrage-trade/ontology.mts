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
  excludedProperties: ["tradeDesignId", "signalId", "marketId", "venue", "venueId", "asset", "side", "quantity", "limitPrice", "maxNotional", "feeAssumptionBps", "slippageAssumptionBps", "killSwitch", "execution", "createdAt", "executionEnabled", "complianceFrameworks"],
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
