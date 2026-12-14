import {
  defineCreateObjectAction,
  defineLink,
  defineModifyObjectAction,
  defineObject,
} from "@osdk/maker";

const string = () => ({ type: "string" }) as const;
const integer = () => ({ type: "integer" }) as const;
const boolean = () => ({ type: "boolean" }) as const;
const timestamp = () => ({ type: "timestamp" }) as const;

export const horeiJurisdiction = defineObject({
  apiName: "HoreiJurisdiction",
  displayName: "Horei Jurisdiction",
  pluralDisplayName: "Horei Jurisdictions",
  primaryKeyPropertyApiName: "jurisdictionCode",
  titlePropertyApiName: "name",
  properties: {
    jurisdictionCode: string(),
    name: string(),
    kind: string(),
    legalSystem: string(),
    legislatureCount: integer(),
    courtCount: integer(),
    lawCount: integer(),
    regulationCount: integer(),
    coverageStatus: string(),
    updatedAt: timestamp(),
  },
});

export const horeiPrimarySource = defineObject({
  apiName: "HoreiPrimarySource",
  displayName: "Horei Primary Source",
  pluralDisplayName: "Horei Primary Sources",
  primaryKeyPropertyApiName: "sourceId",
  titlePropertyApiName: "name",
  properties: {
    sourceId: string(),
    jurisdictionCode: string(),
    family: string(),
    name: string(),
    officialUrl: string(),
    urlProvenance: string(),
    licenseName: string(),
    licenseTier: string(),
    licenseProvenance: string(),
    licenseBasis: string(),
    attributionRequired: boolean(),
    attributionText: string(),
    termsUrl: string(),
    termsVerifiedAt: string(),
    scopeExclusions: string(),
    ingestionStatus: string(),
    dataladDataset: string(),
    distributionGate: string(),
    updatedAt: timestamp(),
  },
});

export const horeiProhibitedVendor = defineObject({
  apiName: "HoreiProhibitedVendor",
  displayName: "Horei Prohibited Vendor",
  pluralDisplayName: "Horei Prohibited Vendors",
  primaryKeyPropertyApiName: "vendorId",
  titlePropertyApiName: "name",
  properties: {
    vendorId: string(),
    name: string(),
    domainPatterns: string(),
    charterBasis: string(),
    reason: string(),
    updatedAt: timestamp(),
  },
});

export const horeiInstrument = defineObject({
  apiName: "HoreiInstrument",
  displayName: "Horei Instrument",
  pluralDisplayName: "Horei Instruments",
  primaryKeyPropertyApiName: "instrumentKey",
  titlePropertyApiName: "title",
  properties: {
    instrumentKey: string(),
    jurisdictionCode: string(),
    sourceId: string(),
    localId: string(),
    instrumentClass: string(),
    domainTag: string(),
    status: string(),
    lawNumber: string(),
    title: string(),
    language: string(),
    canonicalUrl: string(),
    eliUri: string(),
    revisionId: string(),
    promulgatedAt: string(),
    effectiveAt: string(),
    repealedAt: string(),
    fullTextSha256: string(),
    fullTextCid: string(),
    fullTextBytes: integer(),
    fullTextFormat: string(),
    yataverseStatus: string(),
    updatedAt: timestamp(),
  },
});

export const horeiRelationEdge = defineObject({
  apiName: "HoreiRelationEdge",
  displayName: "Horei Relation Edge",
  pluralDisplayName: "Horei Relation Edges",
  primaryKeyPropertyApiName: "edgeId",
  titlePropertyApiName: "relationKind",
  properties: {
    edgeId: string(),
    fromInstrumentKey: string(),
    toInstrumentKey: string(),
    relationKind: string(),
    sourceId: string(),
    resolvedInCorpus: boolean(),
    provenance: string(),
    evidenceText: string(),
    effectiveAt: string(),
    updatedAt: timestamp(),
  },
});

export const horeiRegulatoryObligation = defineObject({
  apiName: "HoreiRegulatoryObligation",
  displayName: "Horei Regulatory Obligation",
  pluralDisplayName: "Horei Regulatory Obligations",
  primaryKeyPropertyApiName: "obligationId",
  titlePropertyApiName: "summary",
  properties: {
    obligationId: string(),
    instrumentKey: string(),
    jurisdictionCode: string(),
    sourceId: string(),
    regulatoryAuthority: string(),
    sectorCode: string(),
    obligationType: string(),
    articleCitation: string(),
    summary: string(),
    deadlineRule: string(),
    electronicRetentionRule: string(),
    reviewStatus: string(),
    reviewBy: string(),
    updatedAt: timestamp(),
  },
});

export const horeiCourtRuling = defineObject({
  apiName: "HoreiCourtRuling",
  displayName: "Horei Court Ruling",
  pluralDisplayName: "Horei Court Rulings",
  primaryKeyPropertyApiName: "rulingId",
  titlePropertyApiName: "caseTitle",
  properties: {
    rulingId: string(),
    jurisdictionCode: string(),
    sourceId: string(),
    courtCode: string(),
    courtName: string(),
    courtTier: string(),
    caseNumber: string(),
    caseTitle: string(),
    decidedAt: string(),
    citedInstrumentKey: string(),
    fullTextSha256: string(),
    fullTextCid: string(),
    officialUrl: string(),
    updatedAt: timestamp(),
  },
});

export const horeiInstitutionPack = defineObject({
  apiName: "HoreiInstitutionPack",
  displayName: "Horei Institution Pack",
  pluralDisplayName: "Horei Institution Packs",
  primaryKeyPropertyApiName: "packId",
  titlePropertyApiName: "title",
  properties: {
    packId: string(),
    jurisdictionCode: string(),
    subdivisionCode: string(),
    packKind: string(),
    title: string(),
    statutoryGlossaryVerified: boolean(),
    reviewStatus: string(),
    reviewBy: string(),
    sourceSha256: string(),
    yataverseCid: string(),
    knownGaps: string(),
    updatedAt: timestamp(),
  },
});

export const horeiAmendmentWatch = defineObject({
  apiName: "HoreiAmendmentWatch",
  displayName: "Horei Amendment Watch",
  pluralDisplayName: "Horei Amendment Watches",
  primaryKeyPropertyApiName: "watchId",
  titlePropertyApiName: "changeSummary",
  properties: {
    watchId: string(),
    instrumentKey: string(),
    jurisdictionCode: string(),
    sourceId: string(),
    previousRevisionId: string(),
    newRevisionId: string(),
    previousSha256: string(),
    newSha256: string(),
    previousCid: string(),
    newCid: string(),
    diffKind: string(),
    changeSummary: string(),
    promulgatedAt: string(),
    effectiveAt: string(),
    aozoraDraftNoticeIncluded: boolean(),
    detectedAt: string(),
    verificationStatus: string(),
    updatedAt: timestamp(),
  },
});

export const horeiYataverseReceipt = defineObject({
  apiName: "HoreiYataverseReceipt",
  displayName: "Horei Yataverse Receipt",
  pluralDisplayName: "Horei Yataverse Receipts",
  primaryKeyPropertyApiName: "receiptId",
  titlePropertyApiName: "cid",
  properties: {
    receiptId: string(),
    targetKind: string(),
    targetId: string(),
    sha256: string(),
    cid: string(),
    bytes: integer(),
    storeClass: integer(),
    yataverseEndpoint: string(),
    localAwaiFsCached: boolean(),
    verificationState: string(),
    verifiedAt: timestamp(),
  },
});

export const horeiBotProfile = defineObject({
  apiName: "HoreiBotProfile",
  displayName: "Horei Bot Profile",
  pluralDisplayName: "Horei Bot Profiles",
  primaryKeyPropertyApiName: "profileId",
  titlePropertyApiName: "profileName",
  properties: {
    profileId: string(),
    profileName: string(),
    domainJa: string(),
    cadence: string(),
    authorityMode: string(),
    evidenceScript: string(),
    treeChecksumSha256: string(),
    sourceCount: integer(),
    lastStatus: string(),
    updatedAt: timestamp(),
  },
});

export const horeiAuditRecord = defineObject({
  apiName: "HoreiAuditRecord",
  displayName: "Horei Audit Record",
  pluralDisplayName: "Horei Audit Records",
  primaryKeyPropertyApiName: "auditId",
  titlePropertyApiName: "summary",
  properties: {
    auditId: string(),
    jurisdictionCode: string(),
    actionApiName: string(),
    targetObjectType: string(),
    targetObjectId: string(),
    actorKind: string(),
    actorId: string(),
    operationId: string(),
    route: string(),
    validationResult: string(),
    receiptDigestSha256: string(),
    summary: string(),
    recordedAt: timestamp(),
  },
});

export const horeiHarassmentRuleProfile = defineObject({
  apiName: "HoreiHarassmentRuleProfile",
  displayName: "Horei Harassment Rule Profile",
  pluralDisplayName: "Horei Harassment Rule Profiles",
  primaryKeyPropertyApiName: "ruleProfileId",
  titlePropertyApiName: "title",
  properties: {
    ruleProfileId: string(),
    jurisdictionCode: string(),
    subdivisionCode: string(),
    title: string(),
    harassmentCategory: string(),
    primaryInstrumentKey: string(),
    statutoryCitation: string(),
    requiresProtectedCharacteristic: boolean(),
    singleIncidentSufficient: boolean(),
    elementsSummary: string(),
    burdenOfProofRule: string(),
    limitationDeadlineSummary: string(),
    officialSourceUrl: string(),
    reviewStatus: string(),
    reviewBy: string(),
    updatedAt: timestamp(),
  },
});

export const horeiJurisdictionConstraintGate = defineObject({
  apiName: "HoreiJurisdictionConstraintGate",
  displayName: "Horei Jurisdiction Constraint Gate",
  pluralDisplayName: "Horei Jurisdiction Constraint Gates",
  primaryKeyPropertyApiName: "gateId",
  titlePropertyApiName: "title",
  properties: {
    gateId: string(),
    jurisdictionCode: string(),
    subdivisionCode: string(),
    title: string(),
    recordingConsentMode: string(),
    recordingWarningText: string(),
    aiRegulationTier: string(),
    emotionRecognitionProhibited: boolean(),
    personScoringProhibited: boolean(),
    uplBoundaryCitation: string(),
    privacyFramework: string(),
    defaultExternalTransmissionBlocked: boolean(),
    reviewStatus: string(),
    updatedAt: timestamp(),
  },
});

export const horeiJudgmentBenchmark = defineObject({
  apiName: "HoreiJudgmentBenchmark",
  displayName: "Horei Judgment Benchmark",
  pluralDisplayName: "Horei Judgment Benchmarks",
  primaryKeyPropertyApiName: "benchmarkId",
  titlePropertyApiName: "title",
  properties: {
    benchmarkId: string(),
    jurisdictionCode: string(),
    subdivisionCode: string(),
    ruleProfileId: string(),
    citedRulingId: string(),
    title: string(),
    authorityName: string(),
    standardOfReview: string(),
    affirmativeFactors: string(),
    countervailingFactors: string(),
    remedyAndChannelSummary: string(),
    officialUrl: string(),
    fullTextSha256: string(),
    fullTextCid: string(),
    updatedAt: timestamp(),
  },
});

export const horeiHarassmentAssessment = defineObject({
  apiName: "HoreiHarassmentAssessment",
  displayName: "Horei Harassment Assessment",
  pluralDisplayName: "Horei Harassment Assessments",
  primaryKeyPropertyApiName: "assessmentId",
  titlePropertyApiName: "summary",
  properties: {
    assessmentId: string(),
    jurisdictionCode: string(),
    subdivisionCode: string(),
    secondaryJurisdictionCode: string(),
    mode: string(),
    harassmentCategory: string(),
    ruleProfileId: string(),
    constraintGateId: string(),
    behaviorSignals: string(),
    contextFactors: string(),
    includesAudio: boolean(),
    recordingParticipant: boolean(),
    includesUnconsentedAudio: boolean(),
    criteriaCheckSummary: string(),
    reframingSuggestion: string(),
    crossBorderConflictNote: string(),
    constraintGateStatus: string(),
    inferenceBackend: string(),
    localEvidenceDigestSha256: string(),
    summary: string(),
    recordedAt: timestamp(),
  },
});

export const horeiSoudanHandoffPackage = defineObject({
  apiName: "HoreiSoudanHandoffPackage",
  displayName: "Horei Soudan Handoff Package",
  pluralDisplayName: "Horei Soudan Handoff Packages",
  primaryKeyPropertyApiName: "handoffId",
  titlePropertyApiName: "title",
  properties: {
    handoffId: string(),
    assessmentId: string(),
    schemaVersion: string(),
    jurisdictionCode: string(),
    targetChannel: string(),
    title: string(),
    timelineSummary: string(),
    userConfirmedSummary: string(),
    digestTargetSpec: string(),
    evidenceDigestSha256: string(),
    evidenceItemsJson: string(),
    applicableDeadlines: string(),
    structuredDeadlinesJson: string(),
    institutionPackId: string(),
    consentScopeNotice: string(),
    userExplicitConsentRecorded: boolean(),
    externalTransmissionPerformed: boolean(),
    createdAt: timestamp(),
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

export const jurisdictionSourcesLink = link(
  "horei-jurisdiction-sources",
  horeiJurisdiction,
  "sources",
  horeiPrimarySource,
  "jurisdiction",
  "jurisdictionCode",
);
export const jurisdictionInstrumentsLink = link(
  "horei-jurisdiction-instruments",
  horeiJurisdiction,
  "instruments",
  horeiInstrument,
  "jurisdiction",
  "jurisdictionCode",
);
export const jurisdictionObligationsLink = link(
  "horei-jurisdiction-obligations",
  horeiJurisdiction,
  "obligations",
  horeiRegulatoryObligation,
  "jurisdiction",
  "jurisdictionCode",
);
export const jurisdictionRulingsLink = link(
  "horei-jurisdiction-rulings",
  horeiJurisdiction,
  "rulings",
  horeiCourtRuling,
  "jurisdiction",
  "jurisdictionCode",
);
export const jurisdictionPacksLink = link(
  "horei-jurisdiction-packs",
  horeiJurisdiction,
  "packs",
  horeiInstitutionPack,
  "jurisdiction",
  "jurisdictionCode",
);
export const jurisdictionAuditsLink = link(
  "horei-jurisdiction-audits",
  horeiJurisdiction,
  "audits",
  horeiAuditRecord,
  "jurisdiction",
  "jurisdictionCode",
);
export const sourceInstrumentsLink = link(
  "horei-source-instruments",
  horeiPrimarySource,
  "instruments",
  horeiInstrument,
  "primarySource",
  "sourceId",
);
export const sourceObligationsLink = link(
  "horei-source-obligations",
  horeiPrimarySource,
  "obligations",
  horeiRegulatoryObligation,
  "primarySource",
  "sourceId",
);
export const sourceRulingsLink = link(
  "horei-source-rulings",
  horeiPrimarySource,
  "rulings",
  horeiCourtRuling,
  "primarySource",
  "sourceId",
);
export const sourceWatchesLink = link(
  "horei-source-watches",
  horeiPrimarySource,
  "watches",
  horeiAmendmentWatch,
  "primarySource",
  "sourceId",
);
export const instrumentEdgesOutLink = link(
  "horei-instrument-edges-out",
  horeiInstrument,
  "outgoingEdges",
  horeiRelationEdge,
  "fromInstrument",
  "fromInstrumentKey",
);
export const instrumentObligationsLink = link(
  "horei-instrument-obligations",
  horeiInstrument,
  "obligations",
  horeiRegulatoryObligation,
  "instrument",
  "instrumentKey",
);
export const instrumentRulingsLink = link(
  "horei-instrument-rulings",
  horeiInstrument,
  "rulings",
  horeiCourtRuling,
  "citedInstrument",
  "citedInstrumentKey",
);
export const instrumentWatchesLink = link(
  "horei-instrument-watches",
  horeiInstrument,
  "watches",
  horeiAmendmentWatch,
  "instrument",
  "instrumentKey",
);
export const jurisdictionHarassmentRulesLink = link(
  "horei-jurisdiction-harassment-rules",
  horeiJurisdiction,
  "harassmentRules",
  horeiHarassmentRuleProfile,
  "jurisdiction",
  "jurisdictionCode",
);
export const jurisdictionConstraintGatesLink = link(
  "horei-jurisdiction-constraint-gates",
  horeiJurisdiction,
  "constraintGates",
  horeiJurisdictionConstraintGate,
  "jurisdiction",
  "jurisdictionCode",
);
export const jurisdictionJudgmentBenchmarksLink = link(
  "horei-jurisdiction-judgment-benchmarks",
  horeiJurisdiction,
  "judgmentBenchmarks",
  horeiJudgmentBenchmark,
  "jurisdiction",
  "jurisdictionCode",
);
export const jurisdictionHarassmentAssessmentsLink = link(
  "horei-jurisdiction-harassment-assessments",
  horeiJurisdiction,
  "harassmentAssessments",
  horeiHarassmentAssessment,
  "jurisdiction",
  "jurisdictionCode",
);
export const ruleBenchmarksLink = link(
  "horei-rule-benchmarks",
  horeiHarassmentRuleProfile,
  "benchmarks",
  horeiJudgmentBenchmark,
  "ruleProfile",
  "ruleProfileId",
);
export const ruleAssessmentsLink = link(
  "horei-rule-assessments",
  horeiHarassmentRuleProfile,
  "assessments",
  horeiHarassmentAssessment,
  "ruleProfile",
  "ruleProfileId",
);
export const assessmentHandoffsLink = link(
  "horei-assessment-handoffs",
  horeiHarassmentAssessment,
  "handoffs",
  horeiSoudanHandoffPackage,
  "assessment",
  "assessmentId",
);

export const registerJurisdictionAction = defineCreateObjectAction({
  objectType: horeiJurisdiction,
  apiName: "register-jurisdiction",
  displayName: "Register Jurisdiction",
  description: "Register or update a sovereign/supranational/international-court jurisdiction catalog entry.",
  primaryKeyOption: "userInput",
});

export const registerPrimarySourceAction = defineCreateObjectAction({
  objectType: horeiPrimarySource,
  apiName: "register-primary-source",
  displayName: "Register Primary Source",
  description: "Register an official primary legislation, regulation, gazette, or court source (rejects prohibited commercial vendors).",
  primaryKeyOption: "userInput",
});

export const updateSourceLicenseGateAction = defineModifyObjectAction({
  objectType: horeiPrimarySource,
  apiName: "update-source-license-gate",
  displayName: "Update Source License Gate",
  description: "Update Legal-verified license tier, legal basis, and distribution gate (fail-closed if basis is absent).",
});

export const recordProhibitedVendorAction = defineCreateObjectAction({
  objectType: horeiProhibitedVendor,
  apiName: "record-prohibited-vendor",
  displayName: "Record Prohibited Vendor",
  description: "Record an ingestion-prohibited commercial legal vendor under Charter Rider §2(c)/§2(e).",
  primaryKeyOption: "userInput",
});

export const upsertLegalInstrumentAction = defineCreateObjectAction({
  objectType: horeiInstrument,
  apiName: "upsert-legal-instrument",
  displayName: "Upsert Legal Instrument",
  description: "Register a statute, regulation, directive, treaty, or ordinance using sha256/CIDv1 full-text locator (zero full-text embedded).",
  primaryKeyOption: "userInput",
});

export const updateInstrumentYataverseStatusAction = defineModifyObjectAction({
  objectType: horeiInstrument,
  apiName: "update-instrument-yataverse-status",
  displayName: "Update Instrument Yataverse Status",
  description: "Record verified full-text sha256, derived CIDv1 raw, byte count, and Yataverse registration status.",
});

export const recordRelationEdgeAction = defineCreateObjectAction({
  objectType: horeiRelationEdge,
  apiName: "record-relation-edge",
  displayName: "Record Relation Edge",
  description: "Record an upstream structured amendment/repeal/citation relation edge (keeps dangling historical targets honestly).",
  primaryKeyOption: "userInput",
});

export const upsertRegulatoryObligationAction = defineCreateObjectAction({
  objectType: horeiRegulatoryObligation,
  apiName: "upsert-regulatory-obligation",
  displayName: "Upsert Regulatory Obligation",
  description: "Record a structured regulatory, licensing, deadline, or electronic-retention obligation citing an official statute or regulation (non-advisory).",
  primaryKeyOption: "userInput",
});

export const reviewRegulatoryObligationAction = defineModifyObjectAction({
  objectType: horeiRegulatoryObligation,
  apiName: "review-regulatory-obligation",
  displayName: "Review Regulatory Obligation",
  description: "Record Legal or specialist review status and reviewBy horizon on a regulatory obligation.",
});

export const recordCourtRulingAction = defineCreateObjectAction({
  objectType: horeiCourtRuling,
  apiName: "record-court-ruling",
  displayName: "Record Court Ruling",
  description: "Record a supreme, constitutional, or international court judgment with official URL and optional Yataverse CID locator.",
  primaryKeyOption: "userInput",
});

export const upsertInstitutionPackAction = defineCreateObjectAction({
  objectType: horeiInstitutionPack,
  apiName: "upsert-institution-pack",
  displayName: "Upsert Institution Pack",
  description: "Register a country-specific institution pack (AWAI-4080) with verified statutory terminology and reviewBy date.",
  primaryKeyOption: "userInput",
});

export const recordAmendmentWatchAction = defineCreateObjectAction({
  objectType: horeiAmendmentWatch,
  apiName: "record-amendment-watch",
  displayName: "Record Amendment Watch",
  description: "Record an observed revision or sha256/CID change detected by Horei bot profiles for an instrument.",
  primaryKeyOption: "userInput",
});

export const verifyYataverseCidReceiptAction = defineCreateObjectAction({
  objectType: horeiYataverseReceipt,
  apiName: "verify-yataverse-cid-receipt",
  displayName: "Verify Yataverse CID Receipt",
  description: "Record a verified SHA-256 -> CIDv1 raw sha2-256 Yataverse storage receipt (storeClass 1/2).",
  primaryKeyOption: "userInput",
});

export const markAwaiFsCacheStateAction = defineModifyObjectAction({
  objectType: horeiYataverseReceipt,
  apiName: "mark-awaifs-cache-state",
  displayName: "Mark Awai FS Cache State",
  description: "Record verified on-device Awai FS block cache status after user-consented yataverse.com/ipfs/<cid>?format=raw fetch.",
});

export const syncBotProfileStatusAction = defineModifyObjectAction({
  objectType: horeiBotProfile,
  apiName: "sync-bot-profile-status",
  displayName: "Sync Bot Profile Status",
  description: "Update verified tree checksum, source count, and last evidence run status for one of the 6 Horei bot profiles.",
});

export const recordAuditAction = defineCreateObjectAction({
  objectType: horeiAuditRecord,
  apiName: "record-audit",
  displayName: "Record Audit",
  description: "Append an immutable human or AI-agent governance and legal-boundary audit record.",
  primaryKeyOption: "userInput",
});

export const upsertHarassmentRuleProfileAction = defineCreateObjectAction({
  objectType: horeiHarassmentRuleProfile,
  apiName: "upsert-harassment-rule-profile",
  displayName: "Upsert Harassment Rule Profile",
  description: "Register or update a jurisdiction/subdivision substantive harassment criteria profile referencing primary statutory sources (non-advisory).",
  primaryKeyOption: "userInput",
});

export const upsertJurisdictionConstraintGateAction = defineCreateObjectAction({
  objectType: horeiJurisdictionConstraintGate,
  apiName: "upsert-jurisdiction-constraint-gate",
  displayName: "Upsert Jurisdiction Constraint Gate",
  description: "Register or update per-country recording consent, EU AI Act emotion-recognition ban, privacy, and UPL constraint gates.",
  primaryKeyOption: "userInput",
});

export const recordJudgmentBenchmarkAction = defineCreateObjectAction({
  objectType: horeiJudgmentBenchmark,
  apiName: "record-judgment-benchmark",
  displayName: "Record Judgment Benchmark",
  description: "Record a country-specific court or administrative judgment benchmark with affirmative/countervailing factors and official URL.",
  primaryKeyOption: "userInput",
});

export const recordHarassmentAssessmentAction = defineCreateObjectAction({
  objectType: horeiHarassmentAssessment,
  apiName: "record-harassment-assessment",
  displayName: "Record Harassment Assessment",
  description: "Record an on-device, behavior-level (non-person-scoring, non-verdict) harassment criteria check and optional constructive rewrite.",
  primaryKeyOption: "userInput",
});

export const prepareSoudanHandoffAction = defineCreateObjectAction({
  objectType: horeiSoudanHandoffPackage,
  apiName: "prepare-soudan-handoff",
  displayName: "Prepare Soudan Handoff",
  description: "Prepare a consent-gated, local-only evidence digest package for Soudan, Bengoshi, or official labor agency channels (zero automatic egress).",
  primaryKeyOption: "userInput",
});
