import {
  defineCreateObjectAction,
  defineLink,
  defineModifyObjectAction,
  defineObject,
} from "@osdk/maker";

const str = () => ({ type: "string" as const });
const ts = () => ({ type: "timestamp" as const });

export const itonamiAppScreen = defineObject({
  apiName: "ItonamiAppScreen",
  displayName: "Itonami App Screen",
  pluralDisplayName: "Itonami App Screens",
  primaryKeyPropertyApiName: "screenId",
  titlePropertyApiName: "title",
  properties: {
    screenId: str(),
    appId: str(),
    title: str(),
    surfaceKind: str(),
    designSpecSha: str(),
    status: str(),
    updatedAt: ts(),
  },
});

export const itonamiReviewItem = defineObject({
  apiName: "ItonamiReviewItem",
  displayName: "Itonami Review Item",
  pluralDisplayName: "Itonami Review Items",
  primaryKeyPropertyApiName: "reviewId",
  titlePropertyApiName: "summary",
  properties: {
    reviewId: str(),
    screenId: str(),
    appId: str(),
    actorKind: str(),
    criterion: str(),
    verdict: str(),
    summary: str(),
    recordedAt: ts(),
  },
});

export const screenToReviews = defineLink({
  apiName: "itonami-screen-reviews",
  one: {
    object: itonamiAppScreen,
    metadata: { apiName: "reviews" },
  },
  toMany: {
    object: itonamiReviewItem,
    metadata: { apiName: "screen" },
  },
  manyForeignKeyProperty: "screenId",
});

export const createReviewItem = defineCreateObjectAction({
  objectType: itonamiReviewItem,
  apiName: "create-review-item",
  displayName: "Create Review Item",
  description: "Record a structured human or AI-agent UI/UX evaluation finding for an Itonami app screen.",
  primaryKeyOption: "userInput",
});

export const modifyReviewItem = defineModifyObjectAction({
  objectType: itonamiReviewItem,
  apiName: "modify-review-item",
  displayName: "Modify Review Item",
  description: "Update the verdict or summary of an existing Itonami UI/UX review item.",
});
