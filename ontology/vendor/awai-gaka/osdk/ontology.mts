import { defineCreateObjectAction, defineLink, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

const oneOf = (values: readonly string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((value) => ({
    label: value,
    value: { type: "string" as const, string: value },
  })),
});

export const murakumoReadiness = defineObject({
  apiName: "MurakumoReadiness",
  displayName: "Murakumo Readiness",
  pluralDisplayName: "Murakumo Readiness",
  primaryKeyPropertyApiName: "readinessId",
  titlePropertyApiName: "status",
  properties: {
    readinessId: str(),
    status: str(),
    approvedModelSet: str(),
    checkedAt: ts(),
  },
});

export const imageGenerationJob = defineObject({
  apiName: "ImageGenerationJob",
  displayName: "Image Generation Job",
  pluralDisplayName: "Image Generation Jobs",
  primaryKeyPropertyApiName: "jobId",
  titlePropertyApiName: "promptSummary",
  properties: {
    jobId: str(),
    promptSummary: str(),
    modelSet: str(),
    width: int(),
    height: int(),
    status: str(),
    actorKind: str(),
    requestedAt: ts(),
  },
});

export const savedImageAsset = defineObject({
  apiName: "SavedImageAsset",
  displayName: "Saved Image Asset",
  pluralDisplayName: "Saved Image Assets",
  primaryKeyPropertyApiName: "assetId",
  titlePropertyApiName: "targetPath",
  properties: {
    assetId: str(),
    jobId: str(),
    targetPath: str(),
    sha256: str(),
    verifiedReadback: bool(),
    actorKind: str(),
    savedAt: ts(),
  },
});

export const gakaJobSavedAssets = defineLink({
  apiName: "gaka-job-saved-assets",
  one: { object: imageGenerationJob, metadata: { apiName: "savedAssets" } },
  toMany: { object: savedImageAsset, metadata: { apiName: "job" } },
  manyForeignKeyProperty: "jobId",
});

export const checkImageInfo = defineCreateObjectAction({
  objectType: murakumoReadiness,
  apiName: "check-image-info",
  displayName: "Murakumo 状態を確認する",
  description: "image.info → MurakumoReadiness. Query local Murakumo image engine readiness.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    readinessId: { customParameterType: "string", required: true },
    status: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["ready", "not-ready", "model-disabled"]),
    },
    approvedModelSet: { customParameterType: "string", required: true },
    checkedAt: { customParameterType: "timestamp", required: true },
  },
});

export const openMurakumo = defineCreateObjectAction({
  objectType: murakumoReadiness,
  apiName: "open-murakumo",
  displayName: "Murakumo を開く",
  description: "murakumo.open → MurakumoReadiness. Open local Murakumo provider UI.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    readinessId: { customParameterType: "string", required: true },
    status: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["opening", "ready"]),
    },
    approvedModelSet: { customParameterType: "string", required: true },
    checkedAt: { customParameterType: "timestamp", required: true },
  },
});

export const generateImage = defineCreateObjectAction({
  objectType: imageGenerationJob,
  apiName: "generate-image",
  displayName: "画像を生成する",
  description: "image.generate → ImageGenerationJob. Generate a 512x512 local image via approved Murakumo modelSet.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    jobId: { customParameterType: "string", required: true },
    promptSummary: { customParameterType: "string", required: true },
    modelSet: { customParameterType: "string", required: true },
    width: { customParameterType: "integer", required: true },
    height: { customParameterType: "integer", required: true },
    status: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["queued", "completed", "blocked"]),
    },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human", "agent"]),
    },
    requestedAt: { customParameterType: "timestamp", required: true },
  },
});

export const saveImageAsset = defineCreateObjectAction({
  objectType: savedImageAsset,
  apiName: "save-image-asset",
  displayName: "ギャラリーに保存する",
  description: "image.save → SavedImageAsset. Irreversible local gallery save requiring human confirmation and readback digest.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    assetId: { customParameterType: "string", required: true },
    jobId: { customParameterType: "string", required: true },
    targetPath: { customParameterType: "string", required: true },
    sha256: { customParameterType: "string", required: true },
    verifiedReadback: { customParameterType: "boolean", required: true },
    actorKind: {
      customParameterType: "string",
      required: true,
      allowedValues: oneOf(["human"]),
    },
    savedAt: { customParameterType: "timestamp", required: true },
  },
});
