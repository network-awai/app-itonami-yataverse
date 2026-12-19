import { defineCreateObjectAction, defineLink, defineModifyObjectAction, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const ts = () => ({ type: "timestamp" as const });
const int = () => ({ type: "integer" as const });
const bool = () => ({ type: "boolean" as const });

export const kaikeiLedger = defineObject({
  apiName: "KaikeiLedger",
  displayName: "Kaikei Ledger",
  pluralDisplayName: "Kaikei Ledgers",
  primaryKeyPropertyApiName: "ledgerId",
  titlePropertyApiName: "entityName",
  properties: {
    ledgerId: str(),
    fiscalYear: int(),
    entityName: str(),
    currency: str(),
    accountingStandard: str(),
    status: str(),
    lastSeq: int(),
    retentionBoundaryPolicy: str(),
    updatedAt: ts(),
  },
});

export const kaikeiAccount = defineObject({
  apiName: "KaikeiAccount",
  displayName: "Kaikei Account",
  pluralDisplayName: "Kaikei Accounts",
  primaryKeyPropertyApiName: "accountId",
  titlePropertyApiName: "nameJa",
  properties: {
    accountId: str(),
    ledgerId: str(),
    code: str(),
    nameJa: str(),
    category: str(),
    normalSide: str(),
    taxCategory: str(),
    active: bool(),
  },
});

export const kaikeiJournalEntry = defineObject({
  apiName: "KaikeiJournalEntry",
  displayName: "Kaikei Journal Entry",
  pluralDisplayName: "Kaikei Journal Entries",
  primaryKeyPropertyApiName: "entryId",
  titlePropertyApiName: "description",
  properties: {
    entryId: str(),
    ledgerId: str(),
    fiscalYear: int(),
    entryDate: str(),
    description: str(),
    debitAccountId: str(),
    creditAccountId: str(),
    amountMinor: int(),
    currency: str(),
    taxRateBps: int(),
    status: str(),
    reversalOfEntryId: str(),
    reversedByEntryId: str(),
    evidenceIdsJson: str(),
    createdByKind: str(),
    createdById: str(),
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const kaikeiEvidenceDocument = defineObject({
  apiName: "KaikeiEvidenceDocument",
  displayName: "Kaikei Evidence Document",
  pluralDisplayName: "Kaikei Evidence Documents",
  primaryKeyPropertyApiName: "evidenceId",
  titlePropertyApiName: "fileName",
  properties: {
    evidenceId: str(),
    ledgerId: str(),
    fiscalYear: int(),
    docKind: str(),
    fileName: str(),
    sha256: str(),
    byteLength: int(),
    storageState: str(),
    issuerRegistrationNo: str(),
    invoiceMatchStatus: str(),
    retainedOnLedgerReset: bool(),
    recordedAt: ts(),
  },
});

export const kaikeiStatementImport = defineObject({
  apiName: "KaikeiStatementImport",
  displayName: "Kaikei Statement Import",
  pluralDisplayName: "Kaikei Statement Imports",
  primaryKeyPropertyApiName: "importId",
  titlePropertyApiName: "sourceKind",
  properties: {
    importId: str(),
    ledgerId: str(),
    sourceKind: str(),
    sha256: str(),
    rowCount: int(),
    reconciledCount: int(),
    status: str(),
    importedAt: ts(),
  },
});

export const kaikeiInvoice = defineObject({
  apiName: "KaikeiInvoice",
  displayName: "Kaikei Invoice",
  pluralDisplayName: "Kaikei Invoices",
  primaryKeyPropertyApiName: "invoiceId",
  titlePropertyApiName: "counterpartyName",
  properties: {
    invoiceId: str(),
    ledgerId: str(),
    direction: str(),
    counterpartyName: str(),
    registrationNumber: str(),
    qualifiedInvoiceValid: bool(),
    subtotalMinor: int(),
    taxMinor: int(),
    totalMinor: int(),
    dueDate: str(),
    status: str(),
    journalEntryId: str(),
    updatedAt: ts(),
  },
});

export const kaikeiTaxFilingDraft = defineObject({
  apiName: "KaikeiTaxFilingDraft",
  displayName: "Kaikei Tax Filing Draft",
  pluralDisplayName: "Kaikei Tax Filing Drafts",
  primaryKeyPropertyApiName: "filingId",
  titlePropertyApiName: "taxType",
  properties: {
    filingId: str(),
    ledgerId: str(),
    fiscalYear: int(),
    taxType: str(),
    grossIncomeMinor: int(),
    deductionsMinor: int(),
    estimatedTaxMinor: int(),
    status: str(),
    preparedByKind: str(),
    preparedById: str(),
    approvedByHumanId: str(),
    manualChecklistCompleted: bool(),
    autoSubmitProhibited: bool(),
    updatedAt: ts(),
  },
});

export const kaikeiApprovalCard = defineObject({
  apiName: "KaikeiApprovalCard",
  displayName: "Kaikei Approval Card",
  pluralDisplayName: "Kaikei Approval Cards",
  primaryKeyPropertyApiName: "approvalId",
  titlePropertyApiName: "op",
  properties: {
    approvalId: str(),
    ledgerId: str(),
    op: str(),
    targetObjectApiName: str(),
    targetObjectId: str(),
    argsSha256: str(),
    confirmMode: str(),
    requestedByKind: str(),
    requestedById: str(),
    decidedByHumanId: str(),
    status: str(),
    honestDisclosure: str(),
    dryRunSummaryJson: str(),
    createdAt: ts(),
    expiresAt: ts(),
  },
});

export const kaikeiAuditRecord = defineObject({
  apiName: "KaikeiAuditRecord",
  displayName: "Kaikei Audit Record",
  pluralDisplayName: "Kaikei Audit Records",
  primaryKeyPropertyApiName: "auditId",
  titlePropertyApiName: "op",
  properties: {
    auditId: str(),
    ledgerId: str(),
    seq: int(),
    op: str(),
    actionApiName: str(),
    targetObjectApiName: str(),
    targetObjectId: str(),
    argsSha256: str(),
    actorKind: str(),
    actorId: str(),
    approvalId: str(),
    outcome: str(),
    summary: str(),
    retainedOnReset: bool(),
    recordedAt: ts(),
  },
});

export const kaikeiStatutoryExport = defineObject({
  apiName: "KaikeiStatutoryExport",
  displayName: "Kaikei Statutory Export",
  pluralDisplayName: "Kaikei Statutory Exports",
  primaryKeyPropertyApiName: "exportId",
  titlePropertyApiName: "format",
  properties: {
    exportId: str(),
    ledgerId: str(),
    fiscalYear: int(),
    format: str(),
    unmaskedStatutoryFields: bool(),
    entryCount: int(),
    sha256: str(),
    exportedByKind: str(),
    exportedAt: ts(),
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

export const kaikeiLedgerAccounts = link("kaikei-ledger-accounts", kaikeiLedger, "accounts", kaikeiAccount, "ledger", "ledgerId");
export const kaikeiLedgerEntries = link("kaikei-ledger-entries", kaikeiLedger, "journalEntries", kaikeiJournalEntry, "ledger", "ledgerId");
export const kaikeiLedgerEvidence = link("kaikei-ledger-evidence", kaikeiLedger, "evidenceDocuments", kaikeiEvidenceDocument, "ledger", "ledgerId");
export const kaikeiLedgerImports = link("kaikei-ledger-imports", kaikeiLedger, "statementImports", kaikeiStatementImport, "ledger", "ledgerId");
export const kaikeiLedgerInvoices = link("kaikei-ledger-invoices", kaikeiLedger, "invoices", kaikeiInvoice, "ledger", "ledgerId");
export const kaikeiLedgerTaxDrafts = link("kaikei-ledger-tax-drafts", kaikeiLedger, "taxFilingDrafts", kaikeiTaxFilingDraft, "ledger", "ledgerId");
export const kaikeiLedgerApprovals = link("kaikei-ledger-approvals", kaikeiLedger, "approvalCards", kaikeiApprovalCard, "ledger", "ledgerId");
export const kaikeiLedgerAudits = link("kaikei-ledger-audits", kaikeiLedger, "auditRecords", kaikeiAuditRecord, "ledger", "ledgerId");
export const kaikeiLedgerExports = link("kaikei-ledger-exports", kaikeiLedger, "statutoryExports", kaikeiStatutoryExport, "ledger", "ledgerId");
export const kaikeiEntryInvoices = link("kaikei-entry-invoices", kaikeiJournalEntry, "linkedInvoices", kaikeiInvoice, "journalEntry", "journalEntryId");
export const kaikeiApprovalAudits = link("kaikei-approval-audits", kaikeiApprovalCard, "auditRecords", kaikeiAuditRecord, "approvalCard", "approvalId");

// Append-only accounting model (AWAI-4171 / AWAI-4151 / AWAI-4076): zero destructive delete actions.
export const createKaikeiLedger = defineCreateObjectAction({
  objectType: kaikeiLedger,
  apiName: "create-kaikei-ledger",
  displayName: "Create Kaikei Ledger",
  description: "Create a fiscal-year accounting ledger with explicit reset retention boundary.",
  primaryKeyOption: "userInput",
});

export const updateKaikeiLedger = defineModifyObjectAction({
  objectType: kaikeiLedger,
  apiName: "update-kaikei-ledger",
  displayName: "Update Kaikei Ledger",
  description: "Update ledger sequence counter or reset status while preserving retained audit/evidence boundaries.",
});

export const createKaikeiAccount = defineCreateObjectAction({
  objectType: kaikeiAccount,
  apiName: "create-kaikei-account",
  displayName: "Create Kaikei Account",
  description: "Register an account in the chart of accounts.",
  primaryKeyOption: "userInput",
});

export const recordJournalEntry = defineCreateObjectAction({
  objectType: kaikeiJournalEntry,
  apiName: "record-journal-entry",
  displayName: "Record Journal Entry",
  description: "Append a new posted or reversing journal entry.",
  primaryKeyOption: "userInput",
});

export const markJournalEntryReversed = defineModifyObjectAction({
  objectType: kaikeiJournalEntry,
  apiName: "mark-journal-entry-reversed",
  displayName: "Mark Journal Entry Reversed",
  description: "Link an existing posted entry to its reversing entry without deleting history (AWAI-4171).",
});

export const registerEvidenceDocument = defineCreateObjectAction({
  objectType: kaikeiEvidenceDocument,
  apiName: "register-evidence-document",
  displayName: "Register Evidence Document",
  description: "Record receipt/invoice evidence metadata and SHA-256 digest retained across ledger resets (AWAI-4151).",
  primaryKeyOption: "userInput",
});

export const stageStatementImport = defineCreateObjectAction({
  objectType: kaikeiStatementImport,
  apiName: "stage-statement-import",
  displayName: "Stage Statement Import",
  description: "Record a read-only statement import batch and SHA-256 digest.",
  primaryKeyOption: "userInput",
});

export const recordKaikeiInvoice = defineCreateObjectAction({
  objectType: kaikeiInvoice,
  apiName: "record-kaikei-invoice",
  displayName: "Record Kaikei Invoice",
  description: "Record an invoice and offline qualified-invoice registration verification result.",
  primaryKeyOption: "userInput",
});

export const createTaxFilingDraft = defineCreateObjectAction({
  objectType: kaikeiTaxFilingDraft,
  apiName: "create-tax-filing-draft",
  displayName: "Create Tax Filing Draft",
  description: "Create an isolated fiscal-year tax filing draft (AWAI-4076; autoSubmitProhibited=true).",
  primaryKeyOption: "userInput",
});

export const updateTaxFilingDraft = defineModifyObjectAction({
  objectType: kaikeiTaxFilingDraft,
  apiName: "update-tax-filing-draft",
  displayName: "Update Tax Filing Draft",
  description: "Record human approval and manual submission checklist completion for a tax filing draft.",
});

export const requestKaikeiApproval = defineCreateObjectAction({
  objectType: kaikeiApprovalCard,
  apiName: "request-kaikei-approval",
  displayName: "Request Kaikei Approval",
  description: "Create an approval card bound to op, target object, and canonical args SHA-256.",
  primaryKeyOption: "userInput",
});

export const decideKaikeiApproval = defineModifyObjectAction({
  objectType: kaikeiApprovalCard,
  apiName: "decide-kaikei-approval",
  displayName: "Decide Kaikei Approval",
  description: "Record a human approval or denial decision on a Kaikei approval card.",
});

export const recordKaikeiAudit = defineCreateObjectAction({
  objectType: kaikeiAuditRecord,
  apiName: "record-kaikei-audit",
  displayName: "Record Kaikei Audit",
  description: "Append an immutable audit record retained across ledger resets.",
  primaryKeyOption: "userInput",
});

export const recordStatutoryExport = defineCreateObjectAction({
  objectType: kaikeiStatutoryExport,
  apiName: "record-statutory-export",
  displayName: "Record Statutory Export",
  description: "Record an unmasked statutory ledger/tax export receipt (AWAI-4171 ZB6-036).",
  primaryKeyOption: "userInput",
});
