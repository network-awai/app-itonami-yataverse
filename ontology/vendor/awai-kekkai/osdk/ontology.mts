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

export const kekkaiNode = defineObject({
  apiName: "KekkaiNode",
  displayName: "Kekkai Node",
  pluralDisplayName: "Kekkai Nodes",
  primaryKeyPropertyApiName: "nodeId",
  titlePropertyApiName: "hostname",
  properties: {
    nodeId: str(),
    hostname: str(),
    tailnetIp: str(),
    agentState: str(),
    spkiFingerprint: str(),
  },
});

export const netmapSnapshot = defineObject({
  apiName: "NetmapSnapshot",
  displayName: "Netmap Snapshot",
  pluralDisplayName: "Netmap Snapshots",
  primaryKeyPropertyApiName: "snapshotId",
  titlePropertyApiName: "nodeId",
  properties: {
    snapshotId: str(),
    nodeId: str(),
    authoritySpki: str(),
    revision: int(),
    verifiedAt: ts(),
  },
});

export const enrollmentRequest = defineObject({
  apiName: "EnrollmentRequest",
  displayName: "Enrollment Request",
  pluralDisplayName: "Enrollment Requests",
  primaryKeyPropertyApiName: "enrollmentId",
  titlePropertyApiName: "nodeId",
  properties: {
    enrollmentId: str(),
    nodeId: str(),
    managerOrigin: str(),
    approvalState: str(),
    requestedByActor: str(),
  },
});

export const kekkaiNodeNetmaps = defineLink({
  apiName: "kekkai-node-netmaps",
  one: { object: kekkaiNode, metadata: { apiName: "netmaps" } },
  toMany: { object: netmapSnapshot, metadata: { apiName: "node" } },
  manyForeignKeyProperty: "nodeId",
});

export const kekkaiNodeEnrollments = defineLink({
  apiName: "kekkai-node-enrollments",
  one: { object: kekkaiNode, metadata: { apiName: "enrollments" } },
  toMany: { object: enrollmentRequest, metadata: { apiName: "node" } },
  manyForeignKeyProperty: "nodeId",
});

// Charter G2: machine approval happens only by a human on the manager (`bb manager approve`);
// no self-approval action is defined here.
export const requestNodeEnrollment = defineCreateObjectAction({
  objectType: enrollmentRequest,
  apiName: "request-node-enrollment",
  displayName: "ノード登録を申請する",
  description: "kekkai.enrollment.request → EnrollmentRequest. Submit a pending enrollment request to the declared manager.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    enrollmentId: { customParameterType: "string", required: true },
    nodeId: { customParameterType: "string", required: true },
    managerOrigin: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["https://21mbp.tail110d8b.ts.net"]),
    },
    approvalState: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["pending"]),
    },
    requestedByActor: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human", "agent"]),
    },
  },
});

export const verifyNetmapSnapshot = defineCreateObjectAction({
  objectType: netmapSnapshot,
  apiName: "verify-netmap-snapshot",
  displayName: "Netmap 署名を検証する",
  description: "kekkai.netmap.verify → NetmapSnapshot. Verify netmap against pinned authority SPKI and self nodeId.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    snapshotId: { customParameterType: "string", required: true },
    nodeId: { customParameterType: "string", required: true },
    authoritySpki: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["MCowBQYDK2VwAyEAdBiYraXQvFNsc3NLpuPl3qsZ+72LnzwlHfA0Twr3iuQ="]),
    },
    revision: { customParameterType: "integer", required: true },
    verifiedAt: { customParameterType: "timestamp", required: true },
  },
});

export const recordAgentStatus = defineCreateObjectAction({
  objectType: kekkaiNode,
  apiName: "record-agent-status",
  displayName: "常駐エージェント状態を記録する",
  description: "kekkai.agent.status → KekkaiNode. Record local kekkai agent and tailnet state.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    nodeId: { customParameterType: "string", required: true },
    hostname: { customParameterType: "string", required: true },
    tailnetIp: { customParameterType: "string", required: true },
    agentState: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["stopped", "running", "needs-key", "needs-netmap"]),
    },
    spkiFingerprint: { customParameterType: "string", required: true },
  },
});
