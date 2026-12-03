import { pageUrl } from "./url.js";

const permissionKinds = ["camera", "microphone", "location"] as const;
type Scalar = string | number | boolean;
type Fields = Record<string, Scalar>;
type Parameter = "id" | "text" | "boolean" | "url" | "origin" | "permission" | "decision" | "scope";
type Action = {
  actionApiName: string;
  target: string;
  label: string;
  parameters: Record<string, Parameter>;
  approval?: boolean;
};

export const browserActions = {
  "browser.tab.open": { actionApiName: "open-browser-tab", target: "BrowserTab", label: "タブを開く", parameters: { url: "url", isPrivate: "boolean" } },
  "browser.tab.navigate": { actionApiName: "navigate-browser-tab", target: "BrowserTab", label: "移動する", parameters: { tabId: "id", url: "url" } },
  "browser.tab.select": { actionApiName: "select-browser-tab", target: "BrowserTab", label: "タブを選ぶ", parameters: { tabId: "id" } },
  "browser.tab.close": { actionApiName: "close-browser-tab", target: "BrowserTab", label: "タブを閉じる", parameters: { tabId: "id" } },
  "browser.history.clear": { actionApiName: "clear-navigation-history", target: "NavigationEntry", label: "履歴を消す", parameters: {}, approval: true },
  "browser.bookmark.toggle": { actionApiName: "toggle-browser-bookmark", target: "BrowserBookmark", label: "ブックマークを切り替える", parameters: { url: "url" } },
  "browser.permission.set": { actionApiName: "set-site-permission", target: "SitePermission", label: "サイト権限を設定する", parameters: { requestId: "id", origin: "origin", decision: "decision" }, approval: true },
  "browser.permission.revoke": { actionApiName: "revoke-site-permission", target: "SitePermission", label: "サイト権限を取り消す", parameters: { origin: "origin", kind: "permission" } },
  "browser.download.decide": { actionApiName: "decide-browser-download", target: "DownloadRequest", label: "保存するか決める", parameters: { downloadId: "id", accept: "boolean" }, approval: true },
  "browser.search.kumade": { actionApiName: "search-kumade", target: "NavigationEntry", label: "Kumade で探す", parameters: { query: "text", safeSearch: "boolean" } },
  "browser.contribution.queue": { actionApiName: "queue-contribution-candidate", target: "ContributionCandidate", label: "協力候補に加える", parameters: { url: "url" } },
  "browser.contribution.delete": { actionApiName: "delete-contribution-candidate", target: "ContributionCandidate", label: "協力候補を消す", parameters: { scope: "scope" }, approval: true },
} as const satisfies Record<string, Action>;

export const PRIVATE_DELETION_DISCLOSURE = "キャッシュ・履歴・サイトの保存データと Cookie の消去を開始します。残ったプロファイルは次回起動時に削除を再試行します。端末上のデータが直ちに完全消去される保証はありません。元に戻せません。（ZB6-041）";
export type Operation = keyof typeof browserActions;
type Actor = { kind: "human" | "agent"; id: string };
type Route = "local" | "osdk";
type Outcome = "dry-run-only" | "approval-required" | "rejected" | "applied" | "error" | "cancelled";
type AuditEntry = {
  op: Operation;
  targetObjectApiName: string;
  actor: Actor | null;
  route: Route;
  outcome: Outcome;
  approvalReceiptId: string | null;
  timestamp: string;
  code?: string;
};
type ValidateOnly = (action: Action, parameters: Fields, options: { $validateOnly: true }) => Promise<void>;
type Binding<T> = {
  target: string;
  validate: () => boolean;
  requiresApproval?: boolean;
  apply: () => T | Promise<T>;
};
type Approval = { id: string; fingerprint: string; expires: number };

function valid(parameter: Parameter, value: Scalar): boolean {
  switch (parameter) {
    case "id": return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
    case "boolean": return typeof value === "boolean";
    case "text": return typeof value === "string" && value.trim().length > 0 && value.length <= 4096;
    case "url": return typeof value === "string" && pageUrl(value) === value;
    case "origin": return typeof value === "string" && pageUrl(value) === `${value}/` && new URL(value).origin === value;
    case "permission": return permissionKinds.some((kind) => kind === value);
    case "decision": return value === "allow" || value === "deny";
    case "scope": return value === "one" || value === "all";
  }
}

export function createBrowserSemantic(audit: (entry: AuditEntry) => void, osdkValidate?: ValidateOnly) {
  const issued = new WeakSet<Approval>();
  const route = osdkValidate ? "osdk" : "local";
  const contract = (op: Operation): Action => browserActions[op];
  const fingerprint = (op: Operation, fields: Fields, revision: string) =>
    JSON.stringify([op, Object.entries(fields).sort(), revision]);

  function record(op: Operation, actor: Actor | null, outcome: Outcome, receipt?: Approval, code?: string) {
    audit({ op, targetObjectApiName: contract(op).target, actor, route, outcome,
      approvalReceiptId: receipt?.id ?? null, timestamp: new Date().toISOString(), ...(code && { code }) });
  }

  function grant(op: Operation, fields: Fields, revision: string): Approval {
    const receipt = Object.freeze({ id: crypto.randomUUID(), fingerprint: fingerprint(op, fields, revision), expires: Date.now() + 60_000 });
    issued.add(receipt);
    return receipt;
  }

  async function execute<T>(
    op: Operation, fields: Fields, actor: Actor, binding: Binding<T>,
    options: { $validateOnly?: boolean; approval?: Approval; revision?: string } = {},
  ): Promise<{ status: Outcome; value?: T; code?: string }> {
    const action = contract(op);
    const fail = (status: Outcome, code: string) => {
      record(op, actor, status, options.approval, code);
      return { status, code };
    };
    if ((actor?.kind !== "human" && actor?.kind !== "agent") || !actor.id?.trim()) {
      record(op, null, "rejected", undefined, "INVALID_ACTOR_KIND");
      return { status: "rejected", code: "INVALID_ACTOR_KIND" };
    }
    if (action.target !== binding.target) return fail("rejected", "TARGET_OBJECT_MISMATCH");
    const parameters = Object.entries(action.parameters);
    if (Object.keys(fields).length !== parameters.length
      || !parameters.every(([name, parameter]) => Object.hasOwn(fields, name) && valid(parameter, fields[name]))) {
      return fail("rejected", "INVALID_PARAMETERS");
    }
    if (!binding.validate()) return fail("rejected", "STALE_TARGET");
    try {
      if (osdkValidate) await osdkValidate(action, fields, { $validateOnly: true });
    } catch {
      return fail("rejected", "OSDK_VALIDATION_FAILED");
    }
    if (options.$validateOnly) {
      record(op, actor, "dry-run-only");
      return { status: "dry-run-only" };
    }
    if (action.approval || binding.requiresApproval) {
      const receipt = options.approval;
      if (!receipt || !issued.delete(receipt) || receipt.expires < Date.now()
        || receipt.fingerprint !== fingerprint(op, fields, options.revision ?? "")) {
        return fail("approval-required", "FRESH_APPROVAL_REQUIRED");
      }
    }
    if (!binding.validate()) return fail("rejected", "STALE_TARGET");
    try {
      const value = await binding.apply();
      record(op, actor, "applied", options.approval);
      return { status: "applied", value };
    } catch (error) {
      record(op, actor, "error", options.approval);
      throw error;
    }
  }

  return { route, execute, grant, record };
}

export function buildBrowserScreen(screen: string, primaryObject: string, count: number, offered: Operation[],
  pending: { op: Operation; requestId: string; disclosure: string } | null, route: Route, nextCursor: string | null = null) {
  return {
    "screen/id": `browser.${screen}`,
    "screen/status": count || pending ? "ready" : "empty",
    nextCursor: screen === "tabs" ? nextCursor : null, error: null, data: { count },
    ops: offered,
    disabledOps: Object.entries(browserActions).filter(([op, action]) =>
      action.target === primaryObject && !offered.some((candidate) => candidate === op))
      .map(([op]) => ({ op, disabledReason: "現在の画面では実行できません" })),
    forms: offered.map((op) => ({ op, ...browserActions[op] })),
    pending: pending ? [pending] : [],
    auditMeta: { route, ontologyApiName: "itonami-browser", primaryObjectApiName: primaryObject },
  };
}
