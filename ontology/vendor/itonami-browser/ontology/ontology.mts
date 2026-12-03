import { defineCreateObjectAction, defineObject } from "@osdk/maker";
import { browserActions } from "../src/browser-semantic.ts";

const string = () => ({ type: "string" } as const);
const boolean = () => ({ type: "boolean" } as const);
const integer = () => ({ type: "integer" } as const);
const timestamp = () => ({ type: "timestamp" } as const);

function object(apiName: string, label: string, key: string, properties: Parameters<typeof defineObject>[0]["properties"]) {
  return defineObject({
    apiName, displayName: label, pluralDisplayName: `${label}s`,
    primaryKeyPropertyApiName: key, titlePropertyApiName: key,
    properties: { [key]: string(), ...properties },
  });
}

export const BrowserTab = object("BrowserTab", "Browser Tab", "tabId", {
  url: string(), title: string(), isPrivate: boolean(), profileName: string(), loading: boolean(),
  progress: integer(), canGoBack: boolean(), canGoForward: boolean(), active: boolean(),
});
export const NavigationEntry = object("NavigationEntry", "Navigation Entry", "entryId", {
  url: string(), title: string(), visitedAt: timestamp(),
});
export const BrowserBookmark = object("BrowserBookmark", "Browser Bookmark", "bookmarkId", {
  url: string(), title: string(),
});
export const SitePermission = object("SitePermission", "Site Permission", "permissionId", {
  origin: string(), kind: string(), decision: string(), ephemeral: boolean(),
});
export const DownloadRequest = object("DownloadRequest", "Download Request", "downloadId", {
  tabId: string(), url: string(), fileName: string(), mimeType: string(), status: string(),
});
export const ApprovalCardRequest = object("ApprovalCardRequest", "Approval Card Request", "requestId", {
  opName: string(), targetObjectApiName: string(), actorKind: string(), impactSummaryJa: string(), dryRunPassed: boolean(), status: string(),
});
export const ContributionCandidate = object("ContributionCandidate", "Contribution Candidate", "candidateId", {
  url: string(), title: string(), label: string(), rules: string(), embeddingStatus: string(),
});

// Foundry validates typed operation envelopes. Only the privileged local handler can mutate browser state.
const browserActionRequest = object("BrowserActionRequest", "Browser Action Request", "operationId", {});
const allowedValues = {
  decision: ["allow", "deny"], scope: ["one", "all"], permission: ["camera", "microphone", "location"],
} as const;
for (const [op, action] of Object.entries(browserActions)) {
  const parameters = Object.entries(action.parameters);
  defineCreateObjectAction({
    objectType: browserActionRequest,
    apiName: action.actionApiName,
    displayName: action.label,
    description: `${op} → ${action.target}. Validate only. Browser effects require local execution.`,
    primaryKeyOption: "userInput",
    parameterConfiguration: {
      operationId: { required: true, displayName: "Operation ID" },
      ...Object.fromEntries(parameters.map(([name, kind]) => {
        const values = allowedValues[kind as keyof typeof allowedValues];
        return [name, {
          customParameterType: kind === "boolean" ? "boolean" : kind === "id" ? "long" : "string",
          required: true,
          ...(values && { allowedValues: { type: "oneOf", oneOf: values.map((value) => ({
            label: value, value: { type: "string", string: value },
          })) } }),
        }];
      })),
    },
  });
}
