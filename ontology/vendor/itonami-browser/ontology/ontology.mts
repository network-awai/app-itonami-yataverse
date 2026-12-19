import { defineAction, defineLink, defineObject } from "@osdk/maker";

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
  progress: integer(), canGoBack: boolean(), canGoForward: boolean(), cdpTargetId: string(), active: boolean(),
});
export const NavigationEntry = object("NavigationEntry", "Navigation Entry", "entryId", {
  tabId: string(), url: string(), title: string(), visitedAt: timestamp(),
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

export const CdpSession = object("CdpSession", "CDP Session", "sessionId", {
  targetTabId: string(), clientId: string(), loopbackOnly: boolean(), consentGrantId: string(), state: string(),
});
export const BrowserPluginBinding = object("BrowserPluginBinding", "Browser Plugin Binding", "bindingId", {
  tabId: string(), pluginId: string(), transport: string(), endpoint: string(), state: string(), supportsMcpApps: boolean(),
});

function tabLink(apiName: string, name: string, target: ReturnType<typeof defineObject>, foreignKey: string) {
  return defineLink({
    apiName,
    one: { object: BrowserTab, metadata: { apiName: name } },
    toMany: { object: target, metadata: { apiName: "tab" } },
    manyForeignKeyProperty: foreignKey,
  });
}
export const tabNavigation = tabLink("browser-tab-navigation", "navigationEntries", NavigationEntry, "tabId");
export const tabDownloads = tabLink("browser-tab-downloads", "downloadRequests", DownloadRequest, "tabId");
export const tabSessions = tabLink("browser-tab-cdp-sessions", "cdpSessions", CdpSession, "targetTabId");
export const tabPlugins = tabLink("browser-tab-plugin-bindings", "pluginBindings", BrowserPluginBinding, "tabId");

// This table is kept in the standalone Maker entry for vendoring. Tests compare every
// name, parameter and target against the shell registry before accepting a generated SDK.
type Kind = "id" | "boolean" | "text" | "url" | "origin" | "permission" | "decision" | "scope";
type Definition = [
  operation: string, apiName: string, title: string, target: ReturnType<typeof defineObject>,
  key: string, fields: Record<string, Kind>,
];
const actions: Definition[] = [
  ["browser.tab.open", "open-browser-tab", "タブを開く", BrowserTab, "tabId", { url: "url", isPrivate: "boolean" }],
  ["browser.tab.navigate", "navigate-browser-tab", "移動する", BrowserTab, "tabId", { tabId: "id", url: "url" }],
  ["browser.tab.select", "select-browser-tab", "タブを選ぶ", BrowserTab, "tabId", { tabId: "id" }],
  ["browser.tab.close", "close-browser-tab", "タブを閉じる", BrowserTab, "tabId", { tabId: "id" }],
  ["browser.history.clear", "clear-navigation-history", "履歴を消す", NavigationEntry, "entryId", {}],
  ["browser.bookmark.toggle", "toggle-browser-bookmark", "ブックマークを切り替える", BrowserBookmark, "bookmarkId", { url: "url" }],
  ["browser.permission.set", "set-site-permission", "サイト権限を設定する", SitePermission, "permissionId", { requestId: "id", origin: "origin", decision: "decision" }],
  ["browser.permission.revoke", "revoke-site-permission", "サイト権限を取り消す", SitePermission, "permissionId", { origin: "origin", kind: "permission" }],
  ["browser.download.decide", "decide-browser-download", "保存するか決める", DownloadRequest, "downloadId", { downloadId: "id", accept: "boolean" }],
  ["browser.search.kumade", "search-kumade", "Kumade で探す", NavigationEntry, "entryId", { query: "text", safeSearch: "boolean" }],
  ["browser.contribution.queue", "queue-contribution-candidate", "協力候補に加える", ContributionCandidate, "candidateId", { url: "url" }],
  ["browser.contribution.delete", "delete-contribution-candidate", "協力候補を消す", ContributionCandidate, "candidateId", { scope: "scope" }],
  ["browser.cdp.attach", "attach-cdp-session", "ローカルデバッグを接続", CdpSession, "sessionId", { targetTabId: "id", clientId: "text" }],
  ["browser.cdp.detach", "detach-cdp-session", "ローカルデバッグを切断", CdpSession, "sessionId", { sessionId: "text" }],
  ["browser.plugin.import", "import-browser-plugin", "拡張をプレビュー", BrowserPluginBinding, "bindingId", { pluginId: "text" }],
  ["browser.plugin.enable", "enable-browser-plugin", "拡張の接続を許可", BrowserPluginBinding, "bindingId", { bindingId: "text" }],
  ["browser.plugin.revoke", "revoke-browser-plugin", "拡張の接続を取り消す", BrowserPluginBinding, "bindingId", { bindingId: "text" }],
];
const allowedValues = {
  decision: ["allow", "deny"], scope: ["one", "all"], permission: ["camera", "microphone", "location"],
} as const;
for (const [operation, apiName, title, target, key, fields] of actions) {
  defineAction({
    apiName,
    displayName: title,
    description: `${operation} → ${target.apiName}. Validate-only projection; local handlers own browser effects.`,
    status: "active",
    parameters: [
      { id: "operationId", displayName: "Operation ID", type: "string", validation: { required: true, allowedValues: { type: "text" } } },
      ...Object.entries(fields).map(([id, kind]) => {
        const values = allowedValues[kind as keyof typeof allowedValues];
        return {
          id, displayName: id, type: kind === "boolean" ? "boolean" as const : kind === "id" ? "long" as const : "string" as const,
          validation: {
            required: true,
            allowedValues: values ? { type: "oneOf" as const, oneOf: values.map((value) => ({
              label: value, value: { type: "string" as const, string: value },
            })) } : { type: kind === "boolean" ? "boolean" as const : kind === "id" ? "range" as const : "text" as const },
          },
        };
      }),
    ],
    entities: { affectedObjectTypes: [target.apiName], affectedInterfaceTypes: [], affectedLinkTypes: [], typeGroups: [] },
    rules: [{
      type: "addObjectRule",
      addObjectRule: { objectTypeId: target.apiName,
        propertyValues: { [key]: { type: "parameterId", parameterId: "operationId" } }, structFieldValues: {} },
    }],
  });
}
