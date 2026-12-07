import {
  defineCreateObjectAction,
  defineLink,
  defineModifyObjectAction,
  defineObject,
} from "@osdk/maker";

const string = { type: "string" } as const;
const integer = { type: "integer" } as const;
const double = { type: "double" } as const;
const boolean = { type: "boolean" } as const;
const timestamp = { type: "timestamp" } as const;

export const syachiHost = defineObject({
  apiName: "SyachiHost",
  displayName: "Syachi Host",
  pluralDisplayName: "Syachi Hosts",
  primaryKeyPropertyApiName: "hostId",
  titlePropertyApiName: "name",
  properties: {
    hostId: string,
    name: string,
    kind: string,
    status: string,
    cpuCores: integer,
    workerCap: integer,
    worktreeCap: integer,
    activeWorkers: integer,
    activeWorktrees: integer,
    loadPerCore: double,
    osdkEndpoint: string,
    updatedAt: timestamp,
  },
});

export const syachiProject = defineObject({
  apiName: "SyachiProject",
  displayName: "Syachi Project",
  pluralDisplayName: "Syachi Projects",
  primaryKeyPropertyApiName: "projectId",
  titlePropertyApiName: "name",
  properties: {
    projectId: string,
    hostId: string,
    name: string,
    repoSlug: string,
    rootPath: string,
    defaultBranch: string,
    status: string,
    updatedAt: timestamp,
  },
});

export const syachiWorktree = defineObject({
  apiName: "SyachiWorktree",
  displayName: "Syachi Worktree",
  pluralDisplayName: "Syachi Worktrees",
  primaryKeyPropertyApiName: "worktreeId",
  titlePropertyApiName: "name",
  properties: {
    worktreeId: string,
    projectId: string,
    hostId: string,
    parentWorktreeId: string,
    name: string,
    branch: string,
    path: string,
    baseRef: string,
    status: string,
    dirtyFilesCount: integer,
    aheadCount: integer,
    behindCount: integer,
    prUrl: string,
    prState: string,
    updatedAt: timestamp,
  },
});

export const syachiBot = defineObject({
  apiName: "SyachiBot",
  displayName: "Syachi Bot",
  pluralDisplayName: "Syachi Bots",
  primaryKeyPropertyApiName: "botId",
  titlePropertyApiName: "name",
  properties: {
    botId: string,
    hostId: string,
    name: string,
    purpose: string,
    defaultAgent: string,
    status: string,
    soulSummary: string,
    homePath: string,
    connectorsSummary: string,
    updatedAt: timestamp,
  },
});

export const syachiWorkItem = defineObject({
  apiName: "SyachiWorkItem",
  displayName: "Syachi Work Item",
  pluralDisplayName: "Syachi Work Items",
  primaryKeyPropertyApiName: "itemId",
  titlePropertyApiName: "title",
  properties: {
    itemId: string,
    botId: string,
    worktreeId: string,
    title: string,
    doneMeans: string,
    status: string,
    priority: string,
    version: integer,
    needsYouQuestion: string,
    needsYouOptionsJson: string,
    recommendedOption: string,
    waitsOn: string,
    prUrl: string,
    updatedAt: timestamp,
  },
});

export const syachiSession = defineObject({
  apiName: "SyachiSession",
  displayName: "Syachi Session",
  pluralDisplayName: "Syachi Sessions",
  primaryKeyPropertyApiName: "sessionId",
  titlePropertyApiName: "title",
  properties: {
    sessionId: string,
    botId: string,
    worktreeId: string,
    itemId: string,
    parentSessionId: string,
    title: string,
    mode: string,
    agentKind: string,
    status: string,
    lastPrompt: string,
    lastReply: string,
    ptyId: string,
    updatedAt: timestamp,
  },
});

export const syachiMessage = defineObject({
  apiName: "SyachiMessage",
  displayName: "Syachi Message",
  pluralDisplayName: "Syachi Messages",
  primaryKeyPropertyApiName: "messageId",
  titlePropertyApiName: "body",
  properties: {
    messageId: string,
    sessionId: string,
    itemId: string,
    senderKind: string,
    senderName: string,
    kind: string,
    body: string,
    filePath: string,
    lineNumber: integer,
    createdAt: timestamp,
  },
});

export const syachiAutomation = defineObject({
  apiName: "SyachiAutomation",
  displayName: "Syachi Automation",
  pluralDisplayName: "Syachi Automations",
  primaryKeyPropertyApiName: "automationId",
  titlePropertyApiName: "name",
  properties: {
    automationId: string,
    botId: string,
    name: string,
    triggerKind: string,
    triggerRule: string,
    deadlineAt: timestamp,
    enabled: boolean,
    lastRunStatus: string,
    lastRunAt: timestamp,
    updatedAt: timestamp,
  },
});

export const syachiAuditRecord = defineObject({
  apiName: "SyachiAuditRecord",
  displayName: "Syachi Audit Record",
  pluralDisplayName: "Syachi Audit Records",
  primaryKeyPropertyApiName: "auditId",
  titlePropertyApiName: "summary",
  properties: {
    auditId: string,
    actionName: string,
    targetObjectType: string,
    targetObjectId: string,
    actorKind: string,
    actorName: string,
    validationResult: string,
    approvalReceiptId: string,
    outcome: string,
    summary: string,
    recordedAt: timestamp,
  },
});

function link(
  apiName: string,
  one: ReturnType<typeof defineObject>,
  list: string,
  many: ReturnType<typeof defineObject>,
  single: string,
  foreignKey: string,
) {
  return defineLink({
    apiName,
    one: { object: one, metadata: { apiName: list } },
    toMany: { object: many, metadata: { apiName: single } },
    manyForeignKeyProperty: foreignKey,
  });
}

export const hostProjects = link("syachi-host-projects", syachiHost, "projects", syachiProject, "host", "hostId");
export const hostBots = link("syachi-host-bots", syachiHost, "bots", syachiBot, "host", "hostId");
export const projectWorktrees = link("syachi-project-worktrees", syachiProject, "worktrees", syachiWorktree, "project", "projectId");
export const botItems = link("syachi-bot-items", syachiBot, "items", syachiWorkItem, "bot", "botId");
export const botSessions = link("syachi-bot-sessions", syachiBot, "sessions", syachiSession, "bot", "botId");
export const botAutomations = link("syachi-bot-automations", syachiBot, "automations", syachiAutomation, "bot", "botId");
export const worktreeSessions = link("syachi-worktree-sessions", syachiWorktree, "sessions", syachiSession, "worktree", "worktreeId");
export const itemSessions = link("syachi-item-sessions", syachiWorkItem, "sessions", syachiSession, "item", "itemId");
export const sessionMessages = link("syachi-session-messages", syachiSession, "messages", syachiMessage, "session", "sessionId");
export const itemMessages = link("syachi-item-messages", syachiWorkItem, "messages", syachiMessage, "item", "itemId");

export const createWorktreeAction = defineCreateObjectAction({
  objectType: syachiWorktree,
  apiName: "create-worktree",
  displayName: "Create Worktree",
  description: "Create an isolated Git worktree for parallel agent development within host policy caps.",
  primaryKeyOption: "userInput",
  parameterConfiguration: { worktreeId: { required: true, displayName: "worktreeId" } },
});

export const modifyWorktreeAction = defineModifyObjectAction({
  objectType: syachiWorktree,
  apiName: "modify-worktree",
  displayName: "Modify Worktree",
  description: "Update worktree branch status, dirty file count, or linked pull request metadata.",
});

export const createBotAction = defineCreateObjectAction({
  objectType: syachiBot,
  apiName: "create-bot",
  displayName: "Create Bot",
  description: "Register a governed Syachi/Orca bot with SOUL summary and connector scope.",
  primaryKeyOption: "userInput",
  parameterConfiguration: { botId: { required: true, displayName: "botId" } },
});

export const createWorkItemAction = defineCreateObjectAction({
  objectType: syachiWorkItem,
  apiName: "create-work-item",
  displayName: "Create Work Item",
  description: "Create a deliverable work item owned by a bot with explicit done-means criteria.",
  primaryKeyOption: "userInput",
  parameterConfiguration: { itemId: { required: true, displayName: "itemId" } },
});

export const modifyWorkItemAction = defineModifyObjectAction({
  objectType: syachiWorkItem,
  apiName: "modify-work-item",
  displayName: "Modify Work Item",
  description: "Transition a work item (including resolving Needs you decisions or recording Waiting dependencies).",
});

export const startSessionAction = defineCreateObjectAction({
  objectType: syachiSession,
  apiName: "start-session",
  displayName: "Start Session",
  description: "Start a coordinator or child worker session attached to a worktree in Chat or Terminal mode.",
  primaryKeyOption: "userInput",
  parameterConfiguration: { sessionId: { required: true, displayName: "sessionId" } },
});

export const modifySessionAction = defineModifyObjectAction({
  objectType: syachiSession,
  apiName: "modify-session",
  displayName: "Modify Session",
  description: "Switch between Chat and Terminal modes or update session execution status.",
});

export const postMessageAction = defineCreateObjectAction({
  objectType: syachiMessage,
  apiName: "post-message",
  displayName: "Post Message",
  description: "Post a chat prompt, agent reply, decision response, or line-pinned diff review note.",
  primaryKeyOption: "userInput",
  parameterConfiguration: { messageId: { required: true, displayName: "messageId" } },
});

export const createAutomationAction = defineCreateObjectAction({
  objectType: syachiAutomation,
  apiName: "create-automation",
  displayName: "Create Automation",
  description: "Schedule a cron, event trigger, wait-by deadline, or watch-pr automation rule.",
  primaryKeyOption: "userInput",
  parameterConfiguration: { automationId: { required: true, displayName: "automationId" } },
});

export const modifyAutomationAction = defineModifyObjectAction({
  objectType: syachiAutomation,
  apiName: "modify-automation",
  displayName: "Modify Automation",
  description: "Enable, pause, or update last-run telemetry on an automation rule.",
});

export const recordAuditAction = defineCreateObjectAction({
  objectType: syachiAuditRecord,
  apiName: "record-audit",
  displayName: "Record Audit",
  description: "Append an immutable human or AI-agent action audit record.",
  primaryKeyOption: "userInput",
  parameterConfiguration: { auditId: { required: true, displayName: "auditId" } },
});
