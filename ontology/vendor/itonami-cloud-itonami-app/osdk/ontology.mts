import { defineCreateObjectAction, defineLink, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

const oneOf = (values: readonly string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((value) => ({
    label: value,
    value: { type: "string" as const, string: value },
  })),
});

export const itonamiSession = defineObject({
  apiName: "ItonamiSession",
  displayName: "Itonami Session",
  pluralDisplayName: "Itonami Sessions",
  primaryKeyPropertyApiName: "sessionId",
  titlePropertyApiName: "sessionId",
  properties: {
    sessionId: str(),
    accountDid: str(),
    deviceId: str(),
    status: str(),
    linkedAt: ts(),
    actorKind: str(),
  },
});

export const itonamiApproval = defineObject({
  apiName: "ItonamiApproval",
  displayName: "Itonami Approval",
  pluralDisplayName: "Itonami Approvals",
  primaryKeyPropertyApiName: "approvalId",
  titlePropertyApiName: "operationName",
  properties: {
    approvalId: str(),
    sessionId: str(),
    operationName: str(),
    endpointOrigin: str(),
    dataCategories: str(),
    actorKind: str(),
    decision: str(),
    decidedAt: ts(),
  },
});

export const manimaniRecording = defineObject({
  apiName: "ManimaniRecording",
  displayName: "Manimani Recording",
  pluralDisplayName: "Manimani Recordings",
  primaryKeyPropertyApiName: "recordingId",
  titlePropertyApiName: "recordingId",
  properties: {
    recordingId: str(),
    sessionId: str(),
    status: str(),
    credentialRedactionEnabled: bool(),
    actorKind: str(),
    startedAt: ts(),
  },
});

export const itonamiSessionApprovals = defineLink({
  apiName: "itonami-session-approvals",
  one: { object: itonamiSession, metadata: { apiName: "approvals" } },
  toMany: { object: itonamiApproval, metadata: { apiName: "session" } },
  manyForeignKeyProperty: "sessionId",
});

export const itonamiSessionRecordings = defineLink({
  apiName: "itonami-session-recordings",
  one: { object: itonamiSession, metadata: { apiName: "recordings" } },
  toMany: { object: manimaniRecording, metadata: { apiName: "session" } },
  manyForeignKeyProperty: "sessionId",
});

export const linkItonamiSession = defineCreateObjectAction({
  objectType: itonamiSession,
  apiName: "link-itonami-session",
  displayName: "セッションを連携する",
  description: "itonami.session.link → ItonamiSession. Link an Itonami account session to this device.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    sessionId: { customParameterType: "string", required: true },
    accountDid: { customParameterType: "string", required: true },
    deviceId: { customParameterType: "string", required: true },
    status: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["linked", "pending"]),
    },
    linkedAt: { customParameterType: "timestamp", required: true },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human", "agent"]),
    },
  },
});

export const grantItonamiApproval = defineCreateObjectAction({
  objectType: itonamiApproval,
  apiName: "grant-itonami-approval",
  displayName: "外部操作承認を確定する",
  description: "itonami.approval.grant → ItonamiApproval. Irreversible human-only operation consent record.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    approvalId: { customParameterType: "string", required: true },
    sessionId: { customParameterType: "string", required: true },
    operationName: { customParameterType: "string", required: true },
    endpointOrigin: { customParameterType: "string", required: true },
    dataCategories: { customParameterType: "string", required: true },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human"]),
    },
    decision: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["approved", "denied"]),
    },
    decidedAt: { customParameterType: "timestamp", required: true },
  },
});

export const startManimaniRecording = defineCreateObjectAction({
  objectType: manimaniRecording,
  apiName: "start-manimani-recording",
  displayName: "Manimani 録画を開始する",
  description: "manimani.recording.start → ManimaniRecording. Start Manimani capture with credential redaction.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    recordingId: { customParameterType: "string", required: true },
    sessionId: { customParameterType: "string", required: true },
    status: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["recording", "paused", "stopped"]),
    },
    credentialRedactionEnabled: { customParameterType: "boolean", required: true },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human", "agent"]),
    },
    startedAt: { customParameterType: "timestamp", required: true },
  },
});
