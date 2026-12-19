import { defineCreateObjectAction, defineLink, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

export const corporateDecision = defineObject({
  apiName: "CorporateDecision",
  displayName: "Corporate Decision",
  pluralDisplayName: "Corporate Decisions",
  description: "Japanese corporate resolution/filing candidate tracked under local Kaisha rules (unreviewed legal status).",
  primaryKeyPropertyApiName: "decisionId",
  titlePropertyApiName: "resolutionKind",
  properties: {
    decisionId: str(),
    companyType: str(),
    resolutionKind: str(),
    reviewStatus: str(),
    representativeAuthorityVerified: bool(),
    proposerId: str(),
    status: str(),
    updatedAt: ts(),
  },
});

export const ringiApproval = defineObject({
  apiName: "RingiApproval",
  displayName: "Ringi Approval",
  pluralDisplayName: "Ringi Approvals",
  description: "Human-only Ringi approval record enforcing proposer self-approval prohibition.",
  primaryKeyPropertyApiName: "approvalId",
  titlePropertyApiName: "approvalDecision",
  properties: {
    approvalId: str(),
    decisionId: str(),
    proposerId: str(),
    approverId: str(),
    actorKind: str(),
    approvalDecision: str(),
    confirmationCardId: str(),
    decidedAt: ts(),
  },
});

export const companyLedgerSnapshot = defineObject({
  apiName: "CompanyLedgerSnapshot",
  displayName: "Company Ledger Snapshot",
  pluralDisplayName: "Company Ledger Snapshots",
  description: "Balanced trial balance snapshot imported into Kaisha financial reporting workflow.",
  primaryKeyPropertyApiName: "snapshotId",
  titlePropertyApiName: "fiscalPeriod",
  properties: {
    snapshotId: str(),
    decisionId: str(),
    fiscalPeriod: str(),
    trialBalanceSha256: str(),
    debitTotalMinor: int(),
    creditTotalMinor: int(),
    stage: str(),
    recordedAt: ts(),
  },
});

export const decisionRingiApprovals = defineLink({
  apiName: "decision-ringi-approvals",
  one: { object: corporateDecision, metadata: { apiName: "ringiApprovals" } },
  toMany: { object: ringiApproval, metadata: { apiName: "decision" } },
  manyForeignKeyProperty: "decisionId",
});

export const decisionLedgerSnapshots = defineLink({
  apiName: "decision-ledger-snapshots",
  one: { object: corporateDecision, metadata: { apiName: "ledgerSnapshots" } },
  toMany: { object: companyLedgerSnapshot, metadata: { apiName: "decision" } },
  manyForeignKeyProperty: "decisionId",
});

export const recordCorporateDecision = defineCreateObjectAction({
  objectType: corporateDecision,
  apiName: "record-corporate-decision",
  displayName: "Record Corporate Decision",
  description: "Record a corporate decision item for kk or gk with unreviewed legal pack disclosure.",
  primaryKeyOption: "userInput",
});

export const approveKaishaRingi = defineCreateObjectAction({
  objectType: ringiApproval,
  apiName: "approve-kaisha-ringi",
  displayName: "Approve Kaisha Ringi",
  description: "Record a human-confirmed Ringi approval (proposer self-approval prohibited).",
  primaryKeyOption: "userInput",
});

export const importTrialBalanceSnapshot = defineCreateObjectAction({
  objectType: companyLedgerSnapshot,
  apiName: "import-trial-balance-snapshot",
  displayName: "Import Trial Balance Snapshot",
  description: "Import a balanced trial balance snapshot linked to a corporate decision.",
  primaryKeyOption: "userInput",
});
