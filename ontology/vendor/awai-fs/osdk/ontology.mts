import { defineCreateObjectAction, defineLink, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

export const privateForestRoot = defineObject({
  apiName: "PrivateForestRoot",
  displayName: "Private Forest Root",
  pluralDisplayName: "Private Forest Roots",
  description: "WNFS 0.3.0 private forest root commitment (24-byte XChaCha nonces only; SHA-256 default CID hash).",
  primaryKeyPropertyApiName: "rootObjectId",
  titlePropertyApiName: "rootCid",
  properties: {
    rootObjectId: str(),
    ownerDid: str(),
    wnfsSpecVersion: str(),
    cidHash: str(),
    rootCid: str(),
    nonceBytes: int(),
    blockCount: int(),
    sealedAt: ts(),
  },
});

export const ciphertextPack = defineObject({
  apiName: "CiphertextPack",
  displayName: "Ciphertext Pack",
  pluralDisplayName: "Ciphertext Packs",
  description: "CARv1 ciphertext pack bounded to 10,000 blocks and 256 MiB total size.",
  primaryKeyPropertyApiName: "packId",
  titlePropertyApiName: "carVersion",
  properties: {
    packId: str(),
    rootObjectId: str(),
    carVersion: str(),
    cidHash: str(),
    blockCount: int(),
    byteLength: int(),
    maxBlockPlaintextBytes: int(),
    verified: bool(),
    recordedAt: ts(),
  },
});

export const custodyEnvelope = defineObject({
  apiName: "CustodyEnvelope",
  displayName: "Custody Envelope",
  pluralDisplayName: "Custody Envelopes",
  description: "External Kotoba hybrid envelope wrapping WNFS root capability with explicit caller-supplied root and no implicit rollback.",
  primaryKeyPropertyApiName: "envelopeId",
  titlePropertyApiName: "envelopeFormat",
  properties: {
    envelopeId: str(),
    rootObjectId: str(),
    ownerDid: str(),
    envelopeFormat: str(),
    implicitRollbackAllowed: bool(),
    callerSuppliedRoot: bool(),
    sealedAt: ts(),
  },
});

export const rootCiphertextPacks = defineLink({
  apiName: "root-ciphertext-packs",
  one: { object: privateForestRoot, metadata: { apiName: "ciphertextPacks" } },
  toMany: { object: ciphertextPack, metadata: { apiName: "forestRoot" } },
  manyForeignKeyProperty: "rootObjectId",
});

export const rootCustodyEnvelopes = defineLink({
  apiName: "root-custody-envelopes",
  one: { object: privateForestRoot, metadata: { apiName: "custodyEnvelopes" } },
  toMany: { object: custodyEnvelope, metadata: { apiName: "forestRoot" } },
  manyForeignKeyProperty: "rootObjectId",
});

export const sealForestRoot = defineCreateObjectAction({
  objectType: privateForestRoot,
  apiName: "seal-forest-root",
  displayName: "Seal Forest Root",
  description: "Record a WNFS private forest root with 24-byte nonce and verified CID hash metadata.",
  primaryKeyOption: "userInput",
});

export const registerCiphertextPack = defineCreateObjectAction({
  objectType: ciphertextPack,
  apiName: "register-ciphertext-pack",
  displayName: "Register Ciphertext Pack",
  description: "Register a CARv1 ciphertext pack within WNFS admission limits.",
  primaryKeyOption: "userInput",
});

export const sealCustodyEnvelope = defineCreateObjectAction({
  objectType: custodyEnvelope,
  apiName: "seal-custody-envelope",
  displayName: "Seal Custody Envelope",
  description: "Wrap a caller-supplied root capability in an external Kotoba envelope without implicit rollback.",
  primaryKeyOption: "userInput",
});
