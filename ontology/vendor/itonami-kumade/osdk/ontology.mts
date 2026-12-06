import { defineCreateObjectAction, defineLink, defineObject } from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

export const crawlApproval = defineObject({
  apiName: "CrawlApproval",
  displayName: "Crawl Approval",
  pluralDisplayName: "Crawl Approvals",
  description: "Human-approved external crawl or Common Crawl operation consent record in Kumade.",
  primaryKeyPropertyApiName: "approvalId",
  titlePropertyApiName: "origin",
  properties: {
    approvalId: str(),
    origin: str(),
    operationName: str(),
    actorKind: str(),
    decision: str(),
    captureServiceDeclared: bool(),
    decidedAt: ts(),
  },
});

export const webSnapshot = defineObject({
  apiName: "WebSnapshot",
  displayName: "Web Snapshot",
  pluralDisplayName: "Web Snapshots",
  description: "Content-addressed HTML/Markdown snapshot respecting robots/noindex and capture declaration rules.",
  primaryKeyPropertyApiName: "snapshotSha256",
  titlePropertyApiName: "title",
  properties: {
    snapshotSha256: str(),
    approvalId: str(),
    sourceMode: str(),
    canonicalUrl: str(),
    title: str(),
    robotsAllowed: bool(),
    noindexDetected: bool(),
    byteLength: int(),
    capturedAt: ts(),
  },
});

export const localSearchIndexEntry = defineObject({
  apiName: "LocalSearchIndexEntry",
  displayName: "Local Search Index Entry",
  pluralDisplayName: "Local Search Index Entries",
  description: "Local-only BM25 search index row enforcing SafeSearch by default with zero network egress.",
  primaryKeyPropertyApiName: "entryId",
  titlePropertyApiName: "title",
  properties: {
    entryId: str(),
    snapshotSha256: str(),
    title: str(),
    safetyLabel: str(),
    safeSearchOnly: bool(),
    indexedAt: ts(),
  },
});

export const approvalSnapshots = defineLink({
  apiName: "approval-snapshots",
  one: { object: crawlApproval, metadata: { apiName: "snapshots" } },
  toMany: { object: webSnapshot, metadata: { apiName: "approval" } },
  manyForeignKeyProperty: "approvalId",
});

export const snapshotIndexEntries = defineLink({
  apiName: "snapshot-index-entries",
  one: { object: webSnapshot, metadata: { apiName: "indexEntries" } },
  toMany: { object: localSearchIndexEntry, metadata: { apiName: "snapshot" } },
  manyForeignKeyProperty: "snapshotSha256",
});

export const recordCrawlApproval = defineCreateObjectAction({
  objectType: crawlApproval,
  apiName: "record-crawl-approval",
  displayName: "Record Crawl Approval",
  description: "Record human-only explicit approval for an external fetch or Common Crawl lookup.",
  primaryKeyOption: "userInput",
});

export const saveWebSnapshot = defineCreateObjectAction({
  objectType: webSnapshot,
  apiName: "save-web-snapshot",
  displayName: "Save Web Snapshot",
  description: "Persist a verified content-addressed snapshot (refuses noindex and undeclared capture-service).",
  primaryKeyOption: "userInput",
});

export const indexLocalSnapshot = defineCreateObjectAction({
  objectType: localSearchIndexEntry,
  apiName: "index-local-snapshot",
  displayName: "Index Local Snapshot",
  description: "Add a snapshot to the local SafeSearch-enforced index without external transmission.",
  primaryKeyOption: "userInput",
});
