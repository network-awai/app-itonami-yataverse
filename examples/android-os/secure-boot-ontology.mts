// The 7735HS boot trust architecture with Secure Boot enforced, as an ontology (AWAI-4316).
// Owner instructions 2026-12-07: "secure boot を有効にしたより安全なアーキテクチャ, osdk で前提整理、制御", and
// shipments from now on are production shipments.
//
// What is modelled:
//   - keys and the firmware variables they sign (PK, KEK, db, dbx), where each key is kept and who approves its use;
//   - every boot artifact (EFI image) and whether the product db key signed it, so the set the firmware trusts is
//     an inventory, not an assumption;
//   - each unit's observed firmware trust state;
//   - premises: what the architecture takes as true, each with a status and the evidence behind it;
//   - controls: what is enforced, where (firmware, GBL, AVB, TPM, installer, fleet server, process), against which
//     threat, on which premises it rests, and the checks that verified it in a VM or on a device;
//   - signing events and owner decisions.
// Links are foreign keys; join objects carry the many-to-many relations (control-premise, threat-control).
// Actions are the only way a record changes. Functions are declared in secure-boot.mts (query definitions with a
// pure implementation; the loopback OSDK server does not serve queryTypes, docs/osdk-react-spec-gaps.md G2).
import { defineCreateObjectAction, defineLink, defineModifyObjectAction, defineObject } from '@osdk/maker';

type Property = { type: 'string' | 'boolean'; array?: true };
const string = (): Property => ({ type: 'string' });
const boolean = (): Property => ({ type: 'boolean' });
const strings = (): Property => ({ type: 'string', array: true });

const oneOf = (...values: string[]) => ({
  type: 'oneOf' as const,
  oneOf: values.map(value => ({ label: value, value: { type: 'string' as const, string: value } })),
});
const basisValues = oneOf('observed-device', 'observed-vm', 'observed-host', 'read-from-code', 'read-from-document', 'owner-statement', 'unknown');

const object = (apiName: string, displayName: string, pluralDisplayName: string, primaryKey: string, title: string,
  properties: Record<string, Property>) =>
  defineObject({ apiName, displayName, pluralDisplayName, primaryKeyPropertyApiName: primaryKey, titlePropertyApiName: title, properties });

// ---------- Objects ----------

export const source = object('AwaiSbSource', 'Source', 'Sources', 'sourceId', 'label', {
  sourceId: string(), label: string(), kind: string(), ref: string(), revision: string(), recordedOn: string(),
});

// A signing key. Public values only: the certificate fingerprint, never a vault item reference or key material.
export const key = object('AwaiSbKey', 'Key', 'Keys', 'keyId', 'label', {
  keyId: string(), label: string(), role: string(), algorithm: string(), certificateSha256: string(), notAfter: string(),
  custody: string(), approval: string(), status: string(), basis: string(), sourceId: string(), note: string(),
});

// A UEFI variable of the Secure Boot trust database, and the key whose signature the firmware requires to change it.
export const variable = object('AwaiSbVariable', 'Firmware variable', 'Firmware variables', 'variableId', 'name', {
  variableId: string(), name: string(), vendorGuid: string(), signerKeyId: string(), holds: string(), sourceId: string(),
});

export const artifact = object('AwaiSbArtifact', 'Boot artifact', 'Boot artifacts', 'artifactId', 'fileName', {
  artifactId: string(), fileName: string(), sha256: string(), kind: string(), purpose: string(), signerKeyId: string(),
  intendedToBoot: string(), writesDisk: string(), revokedInDbx: boolean(), location: string(), basis: string(), sourceId: string(),
});

export const unitState = object('AwaiSbUnitState', 'Unit trust state', 'Unit trust states', 'stateId', 'stateId', {
  stateId: string(), unitId: string(), observedAt: string(), setupMode: string(), secureBoot: string(), pkBytes: string(),
  kekBytes: string(), dbBytes: string(), dbxBytes: string(), biosSecureBootOption: string(), biosPassword: string(),
  method: string(), basis: string(), sourceId: string(),
});

export const premise = object('AwaiSbPremise', 'Premise', 'Premises', 'premiseId', 'statement', {
  premiseId: string(), statement: string(), status: string(), basis: string(), evidence: string(), howToVerify: string(),
  sourceId: string(),
});

export const threat = object('AwaiSbThreat', 'Threat', 'Threats', 'threatId', 'label', {
  threatId: string(), label: string(), actor: string(), access: string(), consequence: string(), sourceId: string(),
});

export const control = object('AwaiSbControl', 'Control', 'Controls', 'controlId', 'label', {
  controlId: string(), label: string(), layer: string(), enforcedBy: string(), codeRef: string(), requiredFor: string(),
  state: string(), sourceId: string(), note: string(),
});

export const controlPremise = object('AwaiSbControlPremise', 'Control premise', 'Control premises', 'linkId', 'linkId', {
  linkId: string(), controlId: string(), premiseId: string(),
});

export const mitigation = object('AwaiSbMitigation', 'Mitigation', 'Mitigations', 'linkId', 'linkId', {
  linkId: string(), threatId: string(), controlId: string(),
});

export const check = object('AwaiSbCheck', 'Control check', 'Control checks', 'checkId', 'checkId', {
  checkId: string(), controlId: string(), environment: string(), result: string(), observedAt: string(), method: string(),
  sourceId: string(),
});

export const signing = object('AwaiSbSigning', 'Signing event', 'Signing events', 'signingId', 'signingId', {
  signingId: string(), keyId: string(), subject: string(), subjectSha256: string(), approval: string(), signedOn: string(),
  sourceId: string(),
});

export const decision = object('AwaiSbDecision', 'Owner decision', 'Owner decisions', 'decisionId', 'question', {
  decisionId: string(), question: string(), options: strings(), state: string(), choice: string(), decidedOn: string(),
  supersedes: string(), tracker: string(), sourceId: string(),
});

// A signature algorithm and its standing under NIST's post-quantum transition.
export const algorithm = object('AwaiSbAlgorithm', 'Algorithm', 'Algorithms', 'algorithmId', 'label', {
  algorithmId: string(), label: string(), family: string(), standard: string(), quantumResistant: string(), nistStatus: string(),
  basis: string(), sourceId: string(),
});

// One place in the boot and update chain where a signature is made and checked: who verifies it, with which key and
// algorithm, and what has to change before it can move to a post-quantum algorithm.
export const cryptoUse = object('AwaiSbCryptoUse', 'Signature use', 'Signature uses', 'useId', 'label', {
  useId: string(), label: string(), layer: string(), keyId: string(), algorithmId: string(), verifier: string(),
  verifierOwner: string(), pqcPath: string(), pqcBlockedBy: string(), basis: string(), sourceId: string(),
});

// ---------- Links ----------

const link = (apiName: string, one: ReturnType<typeof defineObject>, oneSide: string,
  many: ReturnType<typeof defineObject>, manySide: string, foreignKey: string) => defineLink({
  apiName, one: { object: one, metadata: { apiName: oneSide } },
  toMany: { object: many, metadata: { apiName: manySide } }, manyForeignKeyProperty: foreignKey,
});

link('sb-key-variables', key, 'signsVariables', variable, 'signer', 'signerKeyId');
link('sb-key-artifacts', key, 'signedArtifacts', artifact, 'signer', 'signerKeyId');
link('sb-key-signings', key, 'signings', signing, 'key', 'keyId');
link('sb-control-premises', control, 'premiseLinks', controlPremise, 'control', 'controlId');
link('sb-premise-controls', premise, 'controlLinks', controlPremise, 'premise', 'premiseId');
link('sb-threat-mitigations', threat, 'mitigations', mitigation, 'threat', 'threatId');
link('sb-control-mitigations', control, 'mitigations', mitigation, 'control', 'controlId');
link('sb-control-checks', control, 'checks', check, 'control', 'controlId');
link('sb-algorithm-uses', algorithm, 'uses', cryptoUse, 'algorithm', 'algorithmId');
for (const [name, target] of [
  ['keys', key], ['variables', variable], ['artifacts', artifact], ['unitStates', unitState], ['premises', premise],
  ['threats', threat], ['controls', control], ['checks', check], ['signings', signing], ['decisions', decision],
  ['algorithms', algorithm], ['cryptoUses', cryptoUse],
] as const) link(`sb-source-${name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`, source, name, target, 'source', 'sourceId');

// ---------- Actions ----------

// A unit's firmware state enters only as an observation (read through efivarfs, the BIOS screen, or GBL's output).
defineCreateObjectAction({
  objectType: unitState, apiName: 'record-unit-trust-state',
  parameterConfiguration: { basis: { required: true, allowedValues: oneOf('observed-device', 'observed-vm') } },
});

// A boot artifact is registered with its hash and whether db signed it, read with sbverify/osslsigncode.
defineCreateObjectAction({
  objectType: artifact, apiName: 'register-boot-artifact',
  parameterConfiguration: {
    basis: { required: true, allowedValues: oneOf('observed-host', 'observed-device') },
    intendedToBoot: { required: true, allowedValues: oneOf('ship', 'factory', 'service', 'lab-only', 'superseded', 'unknown') },
  },
});

// Revocation is an authenticated dbx append signed by KEK; the record changes only after a device read-back.
defineModifyObjectAction({
  objectType: artifact, apiName: 'record-artifact-revoked',
  excludedProperties: ['fileName', 'sha256', 'kind', 'purpose', 'signerKeyId', 'intendedToBoot', 'writesDisk', 'location'],
  parameterConfiguration: { basis: { required: true, allowedValues: oneOf('observed-device') } },
});

// A premise moves to verified or refuted only on an observed basis; owner statements stay 'assumed'.
defineModifyObjectAction({
  objectType: premise, apiName: 'set-premise-status',
  excludedProperties: ['statement', 'howToVerify'],
  parameterConfiguration: {
    status: { required: true, allowedValues: oneOf('verified', 'refuted', 'assumed', 'unverified') },
    basis: { required: true, allowedValues: basisValues },
  },
});

defineCreateObjectAction({
  objectType: check, apiName: 'record-control-check',
  parameterConfiguration: {
    environment: { required: true, allowedValues: oneOf('device', 'vm', 'host') },
    result: { required: true, allowedValues: oneOf('pass', 'fail') },
  },
});

defineModifyObjectAction({
  objectType: control, apiName: 'set-control-state',
  excludedProperties: ['label', 'layer', 'enforcedBy', 'requiredFor'],
  parameterConfiguration: { state: { required: true, allowedValues: oneOf('in-place', 'partial', 'missing', 'planned') } },
});

// Every use of a product key is recorded with how it was approved.
defineCreateObjectAction({
  objectType: signing, apiName: 'record-signing',
  parameterConfiguration: { approval: { required: true, allowedValues: oneOf('owner-1password-prompt', 'delegated-ledger') } },
});

// A signature use changes algorithm only with the verifier's support observed (VM or device).
defineModifyObjectAction({
  objectType: cryptoUse, apiName: 'record-crypto-use-change',
  excludedProperties: ['label', 'layer', 'verifierOwner'],
  parameterConfiguration: { basis: { required: true, allowedValues: oneOf('observed-device', 'observed-vm', 'read-from-code') } },
});

defineModifyObjectAction({
  objectType: decision, apiName: 'record-sb-owner-decision',
  excludedProperties: ['question', 'options', 'tracker'],
  parameterConfiguration: { state: { required: true, allowedValues: oneOf('decided') } },
});
