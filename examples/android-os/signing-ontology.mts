// Signing key custody for Awai OS (AWAI-4304, owner decision 2026-12-06): every signing key lives in 1Password.
// Objects say which key exists, where it is kept and what it may sign. Actions are the only ways a key is
// issued, used or retired. No private material and no 1Password item identifier belongs in these objects.
import { defineCreateObjectAction, defineLink, defineModifyObjectAction, defineObject } from '@osdk/maker';

const string = { type: 'string' } as const;
const date = { type: 'date' } as const;

const oneOf = (...values: string[]) => ({
  type: 'oneOf' as const,
  oneOf: values.map(value => ({ label: value, value: { type: 'string' as const, string: value } })),
});

export const keyStore = defineObject({
  apiName: 'AwaiKeyStore', displayName: 'Key store', pluralDisplayName: 'Key stores',
  primaryKeyPropertyApiName: 'storeId', titlePropertyApiName: 'label',
  properties: { storeId: string, label: string, kind: string, access: string, policy: string, decidedOn: date, note: string },
});

export const signingKey = defineObject({
  apiName: 'AwaiSigningKey', displayName: 'Signing key', pluralDisplayName: 'Signing keys',
  primaryKeyPropertyApiName: 'keyId', titlePropertyApiName: 'label',
  properties: {
    keyId: string, label: string, storeId: string, algorithm: string, approval: string, status: string,
    publicFingerprint: string, issuedOn: date, tracker: string, note: string,
  },
});

export const signingUse = defineObject({
  apiName: 'AwaiSigningUse', displayName: 'Signing use', pluralDisplayName: 'Signing uses',
  primaryKeyPropertyApiName: 'useId', titlePropertyApiName: 'label',
  properties: { useId: string, keyId: string, label: string, artifactKind: string, tool: string, verifiedBy: string, onDevice: string },
});

export const signingRecord = defineObject({
  apiName: 'AwaiSigningRecord', displayName: 'Signing record', pluralDisplayName: 'Signing records',
  primaryKeyPropertyApiName: 'recordId', titlePropertyApiName: 'recordId',
  properties: {
    recordId: string, keyId: string, useId: string, build: string, artifactSha256: string, issue: string,
    signedOn: date, approval: string, ledgerEntry: string,
  },
});

defineLink({ apiName: 'key-store-signing-keys',
  one: { object: keyStore, metadata: { apiName: 'signingKeys' } },
  toMany: { object: signingKey, metadata: { apiName: 'store' } }, manyForeignKeyProperty: 'storeId' });
defineLink({ apiName: 'signing-key-uses',
  one: { object: signingKey, metadata: { apiName: 'uses' } },
  toMany: { object: signingUse, metadata: { apiName: 'key' } }, manyForeignKeyProperty: 'keyId' });
defineLink({ apiName: 'signing-key-records',
  one: { object: signingKey, metadata: { apiName: 'records' } },
  toMany: { object: signingRecord, metadata: { apiName: 'key' } }, manyForeignKeyProperty: 'keyId' });
defineLink({ apiName: 'signing-use-records',
  one: { object: signingUse, metadata: { apiName: 'records' } },
  toMany: { object: signingRecord, metadata: { apiName: 'use' } }, manyForeignKeyProperty: 'useId' });

// Issue a key: the owner approved it and 1Password generated it. The object starts without a fingerprint only
// when the key is planned; an active key always names one.
defineCreateObjectAction({
  objectType: signingKey,
  apiName: 'issue-signing-key',
  parameterConfiguration: {
    approval: { required: true, allowedValues: oneOf('owner-each-time', 'delegated') },
    status: { required: true, allowedValues: oneOf('planned', 'active') },
    algorithm: { required: true, allowedValues: oneOf('ed25519', 'rsa-4096', 'ecdsa-p256') },
  },
});

// Record one signature. The private key is read from 1Password for that one command; this object holds
// only what was signed, for which build and issue, and how it was approved.
defineCreateObjectAction({
  objectType: signingRecord,
  apiName: 'record-signature',
  parameterConfiguration: {
    approval: { required: true, allowedValues: oneOf('owner-prompt', 'delegated-ledger') },
  },
});

// Retire a key: it stays as an object so that older signatures can still be explained.
defineModifyObjectAction({
  objectType: signingKey,
  apiName: 'retire-signing-key',
  excludedProperties: ['label', 'storeId', 'algorithm', 'approval', 'publicFingerprint', 'issuedOn', 'tracker'],
  parameterConfiguration: {
    status: { required: true, allowedValues: oneOf('retired', 'lost') },
  },
});
