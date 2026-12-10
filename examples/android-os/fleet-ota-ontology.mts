// 7735HS fleet setup and OTA debug as an ontology (AWAI-4316, owner instruction 2026-12-07):
//   "憶測で進めずに, 全体工程を厳格に osdk で詳細に整えて ... 全てのリソースが object, link, action, function に基づく粒度で"
//
// Every resource of the process is an object type: the units, their hardware model, the fleet, the factory
// image, the installer, the hosts (gad, Comet Q, the Mac), the services on them, the KVM operations, the stages,
// the installer steps and the reports they send, stage measurements, blockers, owner decisions, observations
// and sources. Links are foreign keys. Actions are the only ways a record is created or changed.
// Functions are not definable in @osdk/maker; they are declared in fleet-ota.mts as query definitions with a
// pure implementation each (the loopback OSDK server does not serve queryTypes, docs/osdk-react-spec-gaps.md G2).
//
// Each value carries a basis: observed-device, observed-vm, observed-host (read on gad, the Mac or the Comet),
// read-from-code, owner-statement, or unknown. Nothing is inferred into a fact; an unknown stays 'unknown'.
import { defineCreateObjectAction, defineLink, defineModifyObjectAction, defineObject } from '@osdk/maker';

// A fresh object per property: maker writes the display name into the object it is given, so a shared
// constant would give every property the display name of the last one defined.
type Property = { type: 'string' | 'integer' | 'long' | 'boolean'; array?: true };
const string = (): Property => ({ type: 'string' });
const integer = (): Property => ({ type: 'integer' });
const long = (): Property => ({ type: 'long' });
const boolean = (): Property => ({ type: 'boolean' });
const strings = (): Property => ({ type: 'string', array: true });

const oneOf = (...values: string[]) => ({
  type: 'oneOf' as const,
  oneOf: values.map(value => ({ label: value, value: { type: 'string' as const, string: value } })),
});
const basisValues = oneOf('observed-device', 'observed-vm', 'observed-host', 'read-from-code', 'owner-statement', 'unknown');

const object = (apiName: string, displayName: string, pluralDisplayName: string, primaryKey: string, title: string,
  properties: Record<string, Property>) =>
  defineObject({ apiName, displayName, pluralDisplayName, primaryKeyPropertyApiName: primaryKey, titlePropertyApiName: title, properties });

// ---------- Objects ----------

export const source = object('AwaiFleetSource', 'Source', 'Sources', 'sourceId', 'label', {
  sourceId: string(), label: string(), kind: string(), ref: string(), revision: string(), recordedOn: string(),
});

export const hardwareModel = object('AwaiFleetHardwareModel', 'Hardware model', 'Hardware models', 'modelId', 'cpu', {
  modelId: string(), cpu: string(), bios: string(), basis: string(), sourceId: string(), note: string(),
});

export const image = object('AwaiFleetImage', 'Factory image', 'Factory images', 'imageId', 'fileName', {
  imageId: string(), fileName: string(), build: string(), rawBytes: long(), rawSha256: string(), zstSha256: string(),
  diskGuid: string(), partitionCount: integer(), osLine: string(), osLineBasis: string(), sourceId: string(),
});

export const host = object('AwaiFleetHost', 'Host', 'Hosts', 'hostId', 'label', {
  hostId: string(), label: string(), kind: string(), address: string(), firmware: string(), basis: string(), sourceId: string(), note: string(),
});

export const service = object('AwaiFleetService', 'Service', 'Services', 'serviceId', 'label', {
  serviceId: string(), hostId: string(), label: string(), endpoint: string(), code: string(), state: string(),
  observedAt: string(), basis: string(), sourceId: string(),
});

export const fleet = object('AwaiFleet', 'Fleet', 'Fleets', 'fleetId', 'fleetId', {
  fleetId: string(), reference: string(), idPrefix: string(), serviceId: string(), imageId: string(),
  lanPool: string(), probePool: string(), plannedUnits: string(), plannedUnitsBasis: string(), sourceId: string(),
});

export const installer = object('AwaiFleetInstaller', 'Installer', 'Installers', 'installerId', 'fileName', {
  installerId: string(), fleetId: string(), fileName: string(), sha256: string(), bytes: long(), builtOn: string(),
  builtWith: string(), location: string(), verifiedIn: string(), sourceId: string(),
});

export const unit = object('AwaiFleetUnit', 'Unit', 'Units', 'unitId', 'label', {
  unitId: string(), label: string(), modelId: string(), fleetId: string(), lanMac: string(), smbiosUuid: string(),
  diskBytes: string(), currentOs: string(), network: string(), state: string(), basis: string(), sourceId: string(), note: string(),
});

export const kvmOperation = object('AwaiFleetKvmOperation', 'KVM operation', 'KVM operations', 'operationId', 'operationId', {
  operationId: string(), hostId: string(), operationClass: string(), purpose: string(), kvmdApi: strings(), state: string(),
  basis: string(), note: string(),
});

export const stage = object('AwaiFleetStage', 'Setup stage', 'Setup stages', 'stageId', 'label', {
  stageId: string(), order: integer(), label: string(), actor: string(), hostId: string(), needsPerson: boolean(),
  targetSeconds: integer(), gate: string(), state: string(), basis: string(), note: string(),
});

export const installerStep = object('AwaiFleetInstallerStep', 'Installer step', 'Installer steps', 'stepId', 'stepId', {
  stepId: string(), stageId: string(), outcome: string(), meaning: string(), codeRef: string(),
});

export const installerReport = object('AwaiFleetInstallerReport', 'Installer report', 'Installer reports', 'reportId', 'reportId', {
  reportId: string(), unitId: string(), stepId: string(), sender: string(), receivedAt: string(), environment: string(), serviceId: string(),
});

export const stageRun = object('AwaiFleetStageRun', 'Stage measurement', 'Stage measurements', 'runId', 'runId', {
  runId: string(), stageId: string(), unitId: string(), environment: string(), seconds: integer(), observedOn: string(), sourceId: string(), note: string(),
});

export const decision = object('AwaiFleetDecision', 'Owner decision', 'Owner decisions', 'decisionId', 'question', {
  decisionId: string(), question: string(), options: strings(), state: string(), choice: string(), decidedOn: string(),
  tracker: string(), sourceId: string(),
});

export const blocker = object('AwaiFleetBlocker', 'Blocker', 'Blockers', 'blockerId', 'label', {
  blockerId: string(), label: string(), decisionId: string(), unitId: string(), tracker: strings(), state: string(), resolution: string(), sourceId: string(), note: string(),
});

export const stageBlock = object('AwaiFleetStageBlock', 'Stage block', 'Stage blocks', 'blockId', 'blockId', {
  blockId: string(), stageId: string(), blockerId: string(),
});

export const observation = object('AwaiFleetObservation', 'Observation', 'Observations', 'observationId', 'fact', {
  observationId: string(), subjectKind: string(), unitId: string(), hostId: string(), fact: string(), method: string(),
  observedAt: string(), basis: string(), sourceId: string(),
});

// ---------- Links (all one-to-many through a foreign key on the many side) ----------

const link = (apiName: string, one: ReturnType<typeof defineObject>, oneSide: string,
  many: ReturnType<typeof defineObject>, manySide: string, key: string) => defineLink({
  apiName, one: { object: one, metadata: { apiName: oneSide } },
  toMany: { object: many, metadata: { apiName: manySide } }, manyForeignKeyProperty: key,
});

link('fleet-model-units', hardwareModel, 'units', unit, 'hardwareModel', 'modelId');
link('fleet-units', fleet, 'units', unit, 'fleet', 'fleetId');
link('fleet-image-fleets', image, 'fleets', fleet, 'image', 'imageId');
link('fleet-service-fleets', service, 'fleets', fleet, 'server', 'serviceId');
link('fleet-installers', fleet, 'installers', installer, 'fleet', 'fleetId');
link('fleet-host-services', host, 'services', service, 'host', 'hostId');
link('fleet-host-kvm-operations', host, 'kvmOperations', kvmOperation, 'kvm', 'hostId');
link('fleet-host-stages', host, 'stages', stage, 'host', 'hostId');
link('fleet-stage-steps', stage, 'installerSteps', installerStep, 'stage', 'stageId');
link('fleet-step-reports', installerStep, 'reports', installerReport, 'step', 'stepId');
link('fleet-unit-reports', unit, 'installerReports', installerReport, 'unit', 'unitId');
link('fleet-service-reports', service, 'reports', installerReport, 'receiver', 'serviceId');
link('fleet-stage-runs', stage, 'runs', stageRun, 'stage', 'stageId');
link('fleet-unit-runs', unit, 'stageRuns', stageRun, 'unit', 'unitId');
link('fleet-stage-blocks', stage, 'blocks', stageBlock, 'stage', 'stageId');
link('fleet-blocker-blocks', blocker, 'blocks', stageBlock, 'blocker', 'blockerId');
link('fleet-decision-blockers', decision, 'blockers', blocker, 'decision', 'decisionId');
link('fleet-unit-blockers', unit, 'blockers', blocker, 'unit', 'unitId');
link('fleet-unit-observations', unit, 'observations', observation, 'unit', 'unitId');
link('fleet-host-observations', host, 'observations', observation, 'host', 'hostId');
for (const [name, target] of [
  ['models', hardwareModel], ['images', image], ['hosts', host], ['services', service], ['fleets', fleet],
  ['installers', installer], ['units', unit], ['runs', stageRun], ['decisions', decision], ['blockers', blocker],
  ['observations', observation],
] as const) link(`fleet-source-${name}`, source, name, target, 'source', 'sourceId');

// ---------- Actions ----------

// fleet-server.py POST /probe: a unit the installer identified gets an id and a LAN address.
defineCreateObjectAction({
  objectType: unit, apiName: 'register-fleet-unit',
  parameterConfiguration: {
    state: { required: true, allowedValues: oneOf('registered') },
    basis: { required: true, allowedValues: oneOf('observed-device') },
  },
});

// A unit moves only along observed states; 'written' and 'accepted' need a report or a run behind them.
defineModifyObjectAction({
  objectType: unit, apiName: 'set-fleet-unit-state',
  excludedProperties: ['label', 'modelId', 'fleetId', 'lanMac', 'smbiosUuid', 'diskBytes'],
  parameterConfiguration: {
    state: { required: true, allowedValues: oneOf('seen-on-lan', 'awaiting-owner-decision', 'registered', 'refused', 'written', 'accepted', 'shipped') },
    basis: { required: true, allowedValues: basisValues },
  },
});

// fleet-server.py GET /report/<step>?unit=<id>.
defineCreateObjectAction({
  objectType: installerReport, apiName: 'record-installer-report',
  parameterConfiguration: { environment: { required: true, allowedValues: oneOf('device', 'vm') } },
});

// One timed stage. A VM run never counts as a device measurement.
defineCreateObjectAction({
  objectType: stageRun, apiName: 'record-stage-run',
  parameterConfiguration: { environment: { required: true, allowedValues: oneOf('device', 'vm') } },
});

// Any fact about a unit or host enters as an observation with its method, time and source.
defineCreateObjectAction({
  objectType: observation, apiName: 'record-fleet-observation',
  parameterConfiguration: {
    basis: { required: true, allowedValues: basisValues },
    subjectKind: { required: true, allowedValues: oneOf('unit', 'host') },
  },
});

defineCreateObjectAction({
  objectType: blocker, apiName: 'open-fleet-blocker',
  parameterConfiguration: { state: { required: true, allowedValues: oneOf('open') } },
});

defineModifyObjectAction({
  objectType: blocker, apiName: 'resolve-fleet-blocker',
  excludedProperties: ['label', 'decisionId', 'unitId', 'tracker', 'note'],
  parameterConfiguration: { state: { required: true, allowedValues: oneOf('resolved') } },
});

// Only the owner decides. The record keeps the question and the options that were offered.
defineModifyObjectAction({
  objectType: decision, apiName: 'record-owner-decision',
  excludedProperties: ['question', 'options', 'tracker'],
  parameterConfiguration: { state: { required: true, allowedValues: oneOf('decided') } },
});

defineModifyObjectAction({
  objectType: stage, apiName: 'set-fleet-stage-state',
  excludedProperties: ['order', 'label', 'actor', 'hostId', 'needsPerson', 'targetSeconds', 'gate'],
  parameterConfiguration: { state: { required: true, allowedValues: oneOf('ready', 'needs-build', 'blocked') } },
});
