import { defineCreateObjectAction, defineLink, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const ts = () => ({ type: "timestamp" as const });

const oneOf = (values: readonly string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((value) => ({
    label: value,
    value: { type: "string" as const, string: value },
  })),
});

export const vaultItemMetadata = defineObject({
  apiName: "VaultItemMetadata",
  displayName: "Vault Item Metadata",
  pluralDisplayName: "Vault Item Metadata",
  primaryKeyPropertyApiName: "itemId",
  titlePropertyApiName: "label",
  properties: {
    itemId: str(),
    label: str(),
    kind: str(),
    vaultState: str(),
    updatedAt: ts(),
  },
});

export const secretLeaseRequest = defineObject({
  apiName: "SecretLeaseRequest",
  displayName: "Secret Lease Request",
  pluralDisplayName: "Secret Lease Requests",
  primaryKeyPropertyApiName: "leaseId",
  titlePropertyApiName: "scope",
  properties: {
    leaseId: str(),
    itemId: str(),
    requesterPubKeyFingerprint: str(),
    scope: str(),
    ttlSeconds: int(),
    status: str(),
    actorKind: str(),
    ledgerEntryId: str(),
  },
});

export const ledgerAuditEntry = defineObject({
  apiName: "LedgerAuditEntry",
  displayName: "Ledger Audit Entry",
  pluralDisplayName: "Ledger Audit Entries",
  primaryKeyPropertyApiName: "entryId",
  titlePropertyApiName: "operationKind",
  properties: {
    entryId: str(),
    itemId: str(),
    prevHash: str(),
    entryHash: str(),
    operationKind: str(),
    targetId: str(),
    actorKind: str(),
    recordedAt: ts(),
  },
});

export const kagitabaItemLeases = defineLink({
  apiName: "kagitaba-item-leases",
  one: { object: vaultItemMetadata, metadata: { apiName: "leases" } },
  toMany: { object: secretLeaseRequest, metadata: { apiName: "vaultItem" } },
  manyForeignKeyProperty: "itemId",
});

export const kagitabaItemLedger = defineLink({
  apiName: "kagitaba-item-ledger",
  one: { object: vaultItemMetadata, metadata: { apiName: "ledgerEntries" } },
  toMany: { object: ledgerAuditEntry, metadata: { apiName: "vaultItem" } },
  manyForeignKeyProperty: "itemId",
});

export const requestSecretLease = defineCreateObjectAction({
  objectType: secretLeaseRequest,
  apiName: "request-secret-lease",
  displayName: "秘密鍵リースを申請する",
  description: "kagitaba.lease.request → SecretLeaseRequest. Request a short, scoped, sealed lease without exposing plaintext.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    leaseId: { customParameterType: "string", required: true },
    itemId: { customParameterType: "string", required: true },
    requesterPubKeyFingerprint: { customParameterType: "string", required: true },
    scope: { customParameterType: "string", required: true },
    ttlSeconds: { customParameterType: "integer", required: true },
    status: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["pending"]),
    },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human", "agent"]),
    },
    ledgerEntryId: { customParameterType: "string", required: true },
  },
});

export const approveSecretLease = defineCreateObjectAction({
  objectType: secretLeaseRequest,
  apiName: "approve-secret-lease",
  displayName: "秘密鍵リースを承認する",
  description: "kagitaba.lease.approve → SecretLeaseRequest. Irreversible human-only reauth approval bound to a ledger entry.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    leaseId: { customParameterType: "string", required: true },
    itemId: { customParameterType: "string", required: true },
    requesterPubKeyFingerprint: { customParameterType: "string", required: true },
    scope: { customParameterType: "string", required: true },
    ttlSeconds: { customParameterType: "integer", required: true },
    status: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["approved"]),
    },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human"]),
    },
    ledgerEntryId: { customParameterType: "string", required: true },
  },
});

export const revokeSecretLease = defineCreateObjectAction({
  objectType: secretLeaseRequest,
  apiName: "revoke-secret-lease",
  displayName: "秘密鍵リースを失効させる",
  description: "kagitaba.lease.revoke → SecretLeaseRequest. Revoke an active or pending secret lease.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    leaseId: { customParameterType: "string", required: true },
    itemId: { customParameterType: "string", required: true },
    requesterPubKeyFingerprint: { customParameterType: "string", required: true },
    scope: { customParameterType: "string", required: true },
    ttlSeconds: { customParameterType: "integer", required: true },
    status: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["revoked"]),
    },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human", "agent"]),
    },
    ledgerEntryId: { customParameterType: "string", required: true },
  },
});

export const appendLedgerEntry = defineCreateObjectAction({
  objectType: ledgerAuditEntry,
  apiName: "append-ledger-entry",
  displayName: "監査台帳へ追記する",
  description: "kagitaba.ledger.append → LedgerAuditEntry. Append a hash-chained audit entry before any reveal or lease.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    entryId: { customParameterType: "string", required: true },
    itemId: { customParameterType: "string", required: true },
    prevHash: { customParameterType: "string", required: true },
    entryHash: { customParameterType: "string", required: true },
    operationKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["reveal", "copy", "share", "lease-request", "lease-approve", "lease-revoke", "key-rotate"]),
    },
    targetId: { customParameterType: "string", required: true },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human", "agent"]),
    },
    recordedAt: { customParameterType: "timestamp", required: true },
  },
});
