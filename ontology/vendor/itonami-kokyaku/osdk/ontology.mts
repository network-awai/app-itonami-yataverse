import { defineCreateObjectAction, defineLink, defineModifyObjectAction, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const ts = () => ({ type: "timestamp" as const });
const int = () => ({ type: "integer" as const });
const bool = () => ({ type: "boolean" as const });

// Sealed-only E2EE CRM ontology: zero plaintext customer PII, searchable attributes, or key material.
export const crmSealedRecord = defineObject({
  apiName: "CrmSealedRecord",
  displayName: "CRM Sealed Record",
  pluralDisplayName: "CRM Sealed Records",
  primaryKeyPropertyApiName: "sealedRowId",
  titlePropertyApiName: "logicalKey",
  properties: {
    sealedRowId: str(),
    logicalKey: str(),
    objectType: str(),
    recordId: str(),
    seq: int(),
    envelopeVersion: int(),
    kdfSpec: str(),
    ciphertextCid: str(),
    payloadSchemaVersion: int(),
    classification: str(),
    archived: bool(),
    mergedIntoLogicalKey: str(),
    updatedAt: ts(),
  },
});

export const crmPipeline = defineObject({
  apiName: "CrmPipeline",
  displayName: "CRM Pipeline",
  pluralDisplayName: "CRM Pipelines",
  primaryKeyPropertyApiName: "pipelineId",
  titlePropertyApiName: "label",
  properties: {
    pipelineId: str(),
    objectType: str(),
    label: str(),
    stagesJson: str(),
    terminalStagesJson: str(),
    isDefault: bool(),
    archived: bool(),
    updatedAt: ts(),
  },
});

export const crmDealStageState = defineObject({
  apiName: "CrmDealStageState",
  displayName: "CRM Deal Stage State",
  pluralDisplayName: "CRM Deal Stage States",
  primaryKeyPropertyApiName: "dealKey",
  titlePropertyApiName: "stageId",
  properties: {
    dealKey: str(),
    pipelineId: str(),
    latestSealedRowId: str(),
    stageId: str(),
    stageBucket: str(),
    isTerminal: bool(),
    archived: bool(),
    seq: int(),
    updatedAt: ts(),
  },
});

export const crmAssociation = defineObject({
  apiName: "CrmAssociation",
  displayName: "CRM Association",
  pluralDisplayName: "CRM Associations",
  primaryKeyPropertyApiName: "associationId",
  titlePropertyApiName: "associationType",
  properties: {
    associationId: str(),
    fromLogicalKey: str(),
    toLogicalKey: str(),
    associationType: str(),
    label: str(),
    active: bool(),
    updatedAt: ts(),
  },
});

export const crmList = defineObject({
  apiName: "CrmList",
  displayName: "CRM List",
  pluralDisplayName: "CRM Lists",
  primaryKeyPropertyApiName: "listId",
  titlePropertyApiName: "label",
  properties: {
    listId: str(),
    objectType: str(),
    listType: str(),
    label: str(),
    memberCount: int(),
    archived: bool(),
    updatedAt: ts(),
  },
});

export const crmListMembership = defineObject({
  apiName: "CrmListMembership",
  displayName: "CRM List Membership",
  pluralDisplayName: "CRM List Memberships",
  primaryKeyPropertyApiName: "membershipId",
  titlePropertyApiName: "logicalKey",
  properties: {
    membershipId: str(),
    listId: str(),
    logicalKey: str(),
    addedAt: ts(),
    active: bool(),
  },
});

export const crmMergeOperation = defineObject({
  apiName: "CrmMergeOperation",
  displayName: "CRM Merge Operation",
  pluralDisplayName: "CRM Merge Operations",
  primaryKeyPropertyApiName: "mergeId",
  titlePropertyApiName: "idTo",
  properties: {
    mergeId: str(),
    objectType: str(),
    idFrom: str(),
    idTo: str(),
    primarySealedRowId: str(),
    keptPrimaryKeysCount: int(),
    lostSecondaryKeysCount: int(),
    movedAssociationCount: int(),
    status: str(),
    approvalId: str(),
    executedAt: ts(),
  },
});

export const crmApprovalCard = defineObject({
  apiName: "CrmApprovalCard",
  displayName: "CRM Approval Card",
  pluralDisplayName: "CRM Approval Cards",
  primaryKeyPropertyApiName: "approvalId",
  titlePropertyApiName: "op",
  properties: {
    approvalId: str(),
    op: str(),
    summaryJa: str(),
    targetObjectApiName: str(),
    targetId: str(),
    argsSha256: str(),
    confirmMode: str(),
    requestedByKind: str(),
    requestedById: str(),
    decidedByHumanId: str(),
    freshSessionVerified: bool(),
    tokenConsumed: bool(),
    status: str(),
    dryRunJson: str(),
    createdAt: ts(),
    expiresAt: ts(),
  },
});

export const crmAuditEntry = defineObject({
  apiName: "CrmAuditEntry",
  displayName: "CRM Audit Entry",
  pluralDisplayName: "CRM Audit Entries",
  primaryKeyPropertyApiName: "auditId",
  titlePropertyApiName: "op",
  properties: {
    auditId: str(),
    seq: int(),
    op: str(),
    argsSha256: str(),
    actorKind: str(),
    actorId: str(),
    onBehalfOf: str(),
    approvalId: str(),
    outcome: str(),
    recordedAt: ts(),
  },
});

export const crmSyncCheckpoint = defineObject({
  apiName: "CrmSyncCheckpoint",
  displayName: "CRM Sync Checkpoint",
  pluralDisplayName: "CRM Sync Checkpoints",
  primaryKeyPropertyApiName: "checkpointId",
  titlePropertyApiName: "deviceDid",
  properties: {
    checkpointId: str(),
    deviceDid: str(),
    lastSeq: int(),
    sealedRowCount: int(),
    syncStatus: str(),
    updatedAt: ts(),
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

export const crmPipelineDeals = link("crm-pipeline-deals", crmPipeline, "deals", crmDealStageState, "pipeline", "pipelineId");
export const crmSealedRowDeals = link("crm-sealed-row-deals", crmSealedRecord, "dealStates", crmDealStageState, "latestSealedRow", "latestSealedRowId");
export const crmListMemberships = link("crm-list-memberships", crmList, "memberships", crmListMembership, "list", "listId");
export const crmApprovalMerges = link("crm-approval-merges", crmApprovalCard, "mergeOperations", crmMergeOperation, "approvalCard", "approvalId");
export const crmApprovalAudits = link("crm-approval-audits", crmApprovalCard, "auditEntries", crmAuditEntry, "approvalCard", "approvalId");
export const crmSealedRowMerges = link("crm-sealed-row-merges", crmSealedRecord, "primaryMerges", crmMergeOperation, "primarySealedRow", "primarySealedRowId");

export const appendSealedRecord = defineCreateObjectAction({
  objectType: crmSealedRecord,
  apiName: "append-sealed-record",
  displayName: "Append Sealed Record",
  description: "Append an E2EE sealed CRM record version (ciphertext CID + sequence only; zero plaintext PII).",
  primaryKeyOption: "userInput",
});

export const updateSealedRecordFlags = defineModifyObjectAction({
  objectType: crmSealedRecord,
  apiName: "update-sealed-record-flags",
  displayName: "Update Sealed Record Flags",
  description: "Update archive or irreversible merge target flags on a sealed record row.",
});

export const createCrmPipeline = defineCreateObjectAction({
  objectType: crmPipeline,
  apiName: "create-crm-pipeline",
  displayName: "Create CRM Pipeline",
  description: "Register a deal pipeline and its terminal stage definitions.",
  primaryKeyOption: "userInput",
});

export const updateCrmPipeline = defineModifyObjectAction({
  objectType: crmPipeline,
  apiName: "update-crm-pipeline",
  displayName: "Update CRM Pipeline",
  description: "Update pipeline stages or archive an unused empty pipeline.",
});

export const createDealStageState = defineCreateObjectAction({
  objectType: crmDealStageState,
  apiName: "create-deal-stage-state",
  displayName: "Create Deal Stage State",
  description: "Record initial deal stage state inside a pipeline (won and lost tracked separately).",
  primaryKeyOption: "userInput",
});

export const transitionDealStageState = defineModifyObjectAction({
  objectType: crmDealStageState,
  apiName: "transition-deal-stage-state",
  displayName: "Transition Deal Stage State",
  description: "Move a deal across pipeline stages (terminal stages require card+reauth approval).",
});

export const createCrmAssociation = defineCreateObjectAction({
  objectType: crmAssociation,
  apiName: "create-crm-association",
  displayName: "Create CRM Association",
  description: "Link two CRM logical records without exposing plaintext attributes.",
  primaryKeyOption: "userInput",
});

export const updateCrmAssociation = defineModifyObjectAction({
  objectType: crmAssociation,
  apiName: "update-crm-association",
  displayName: "Update CRM Association",
  description: "Retarget or deactivate an association during merge or disassociation.",
});

export const createCrmList = defineCreateObjectAction({
  objectType: crmList,
  apiName: "create-crm-list",
  displayName: "Create CRM List",
  description: "Create a STATIC or DYNAMIC CRM segment list.",
  primaryKeyOption: "userInput",
});

export const updateCrmList = defineModifyObjectAction({
  objectType: crmList,
  apiName: "update-crm-list",
  displayName: "Update CRM List",
  description: "Update member count or archive a CRM list.",
});

export const addListMembership = defineCreateObjectAction({
  objectType: crmListMembership,
  apiName: "add-list-membership",
  displayName: "Add List Membership",
  description: "Add a logical record to a STATIC CRM list.",
  primaryKeyOption: "userInput",
});

export const updateListMembership = defineModifyObjectAction({
  objectType: crmListMembership,
  apiName: "update-list-membership",
  displayName: "Update List Membership",
  description: "Deactivate a membership on a STATIC CRM list.",
});

export const recordCrmMerge = defineCreateObjectAction({
  objectType: crmMergeOperation,
  apiName: "record-crm-merge",
  displayName: "Record CRM Merge",
  description: "Record an irreversible idFrom -> idTo merge executed under card+reauth approval.",
  primaryKeyOption: "userInput",
});

export const requestCrmApproval = defineCreateObjectAction({
  objectType: crmApprovalCard,
  apiName: "request-crm-approval",
  displayName: "Request CRM Approval",
  description: "Create an approval card bound to op, canonical args SHA-256, and dry-run impact diff.",
  primaryKeyOption: "userInput",
});

export const decideCrmApproval = defineModifyObjectAction({
  objectType: crmApprovalCard,
  apiName: "decide-crm-approval",
  displayName: "Decide CRM Approval",
  description: "Record a human approval/denial and single-use token consumption on an approval card.",
});

export const recordCrmAudit = defineCreateObjectAction({
  objectType: crmAuditEntry,
  apiName: "record-crm-audit",
  displayName: "Record CRM Audit",
  description: "Append an audit entry for write or irreversible CRM operations (actor.kind required).",
  primaryKeyOption: "userInput",
});

export const recordSyncCheckpoint = defineCreateObjectAction({
  objectType: crmSyncCheckpoint,
  apiName: "record-sync-checkpoint",
  displayName: "Record Sync Checkpoint",
  description: "Record a device DID sync sequence checkpoint.",
  primaryKeyOption: "userInput",
});
