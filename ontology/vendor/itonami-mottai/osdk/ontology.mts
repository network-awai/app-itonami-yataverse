import { defineCreateObjectAction, defineLink, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

export const deviceSnapshot = defineObject({
  apiName: "DeviceSnapshot",
  displayName: "Device Snapshot",
  pluralDisplayName: "Device Snapshots",
  description: "Read-only local device load measurement snapshot with zero external network egress.",
  primaryKeyPropertyApiName: "snapshotId",
  titlePropertyApiName: "snapshotId",
  properties: {
    snapshotId: str(),
    capturedAt: ts(),
    cpuBusyPct: int(),
    memoryPressurePct: int(),
    diskIoBusyPct: int(),
    isHeavy: bool(),
    externalEgressDisabled: bool(),
  },
});

export const resourceConsumer = defineObject({
  apiName: "ResourceConsumer",
  displayName: "Resource Consumer",
  pluralDisplayName: "Resource Consumers",
  description: "Observation-only process/category resource consumer without command arguments or environment variables.",
  primaryKeyPropertyApiName: "consumerId",
  titlePropertyApiName: "processName",
  properties: {
    consumerId: str(),
    snapshotId: str(),
    processName: str(),
    category: str(),
    cpuPct: int(),
    memoryMb: int(),
    confidence: str(),
    argvCollected: bool(),
  },
});

export const bottleneckFinding = defineObject({
  apiName: "BottleneckFinding",
  displayName: "Bottleneck Finding",
  pluralDisplayName: "Bottleneck Findings",
  description: "Local diagnostic bottleneck assessment computed strictly inside the device.",
  primaryKeyPropertyApiName: "findingId",
  titlePropertyApiName: "summaryJa",
  properties: {
    findingId: str(),
    snapshotId: str(),
    summaryJa: str(),
    severity: str(),
    deltaFromPrevious: int(),
    recordedAt: ts(),
  },
});

export const snapshotConsumers = defineLink({
  apiName: "snapshot-consumers",
  one: { object: deviceSnapshot, metadata: { apiName: "consumers" } },
  toMany: { object: resourceConsumer, metadata: { apiName: "snapshot" } },
  manyForeignKeyProperty: "snapshotId",
});

export const snapshotFindings = defineLink({
  apiName: "snapshot-findings",
  one: { object: deviceSnapshot, metadata: { apiName: "findings" } },
  toMany: { object: bottleneckFinding, metadata: { apiName: "snapshot" } },
  manyForeignKeyProperty: "snapshotId",
});

export const recordDeviceSnapshot = defineCreateObjectAction({
  objectType: deviceSnapshot,
  apiName: "record-device-snapshot",
  displayName: "Record Device Snapshot",
  description: "Record an observation-only local load snapshot (externalEgressDisabled must remain true).",
  primaryKeyOption: "userInput",
});

export const recordResourceConsumer = defineCreateObjectAction({
  objectType: resourceConsumer,
  apiName: "record-resource-consumer",
  displayName: "Record Resource Consumer",
  description: "Record an observation-only resource consumer (argvCollected must be false).",
  primaryKeyOption: "userInput",
});

export const recordBottleneckFinding = defineCreateObjectAction({
  objectType: bottleneckFinding,
  apiName: "record-bottleneck-finding",
  displayName: "Record Bottleneck Finding",
  description: "Record a read-only local diagnostic finding without any process mutation capability.",
  primaryKeyOption: "userInput",
});
