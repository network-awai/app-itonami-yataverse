// Runtime-neutral IPLD DAG-CBOR commit nodes, CARv2 (0x0401) archive/range
// helpers, and capability-checked HeadCAS ports for zero-DO Foundry Scenarios,
// Main Ontology Publications, and Dataset Transactions / Branch Heads / Schemas
// (`AWAI-4438`, ADR-0031 D1).
//
// Strictly ZERO `node:*` imports — bundles cleanly with `esbuild --conditions=workerd`
// and runs identically in Node 22/24, browsers, and Cloudflare `workerd`.

import {
  AsyncCarV2Reader,
  packCarV2,
  type AsyncRangeReader,
  type CarV2BlockInput,
  type PackedCarV2,
} from '../snapshot-v2/carv2.mts';
import {
  CidLink,
  SnapshotV2Error,
  bytesToHex,
  cidToBytes,
  decodeCanonicalDagCbor,
  encodeCanonicalDagCbor,
  encodeDagCborBlock,
  sha256Bytes,
  verifyBlock,
} from '../snapshot-v2/codec.mts';
import {
  STORAGE_BACKEND_PROFILES,
  assertHeadCasCapable,
  getStorageBackendProfile,
  type StorageBackendId,
  type StorageBackendProfile,
} from '../snapshot-v2/tier-router.mts';

// ── Canonical IPLD DAG-CBOR Schema Identifiers ───────────────────────────────

export const FOUNDRY_SCENARIO_REVISION_SCHEMA = 'yataverse.foundry.scenario-revision/v1';
export const FOUNDRY_SCENARIO_HISTORY_ENTRY_SCHEMA = 'yataverse.foundry.scenario-history-entry/v1';
export const FOUNDRY_PUBLICATION_REVISION_SCHEMA = 'yataverse.foundry.publication-revision/v1';
export const FOUNDRY_DATASET_TRANSACTION_SCHEMA = 'yataverse.foundry.dataset-transaction/v1';
export const FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA = 'yataverse.foundry.dataset-branch-head/v1';
export const FOUNDRY_DATASET_SCHEMA_VERSION_SCHEMA = 'yataverse.foundry.dataset-schema-version/v1';
export const FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA = 'yataverse.foundry.scenario-scope-head/v1';
export const FOUNDRY_DATASET_SCOPE_HEAD_SCHEMA = 'yataverse.foundry.dataset-scope-head/v1';
export const FOUNDRY_HEAD_POINTER_SCHEMA = 'yataverse.foundry.head-pointer/v1';

export type FoundryIpldSchema =
  | typeof FOUNDRY_SCENARIO_REVISION_SCHEMA
  | typeof FOUNDRY_SCENARIO_HISTORY_ENTRY_SCHEMA
  | typeof FOUNDRY_PUBLICATION_REVISION_SCHEMA
  | typeof FOUNDRY_DATASET_TRANSACTION_SCHEMA
  | typeof FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA
  | typeof FOUNDRY_DATASET_SCHEMA_VERSION_SCHEMA
  | typeof FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA
  | typeof FOUNDRY_DATASET_SCOPE_HEAD_SCHEMA;

// ── IPLD Node Types ──────────────────────────────────────────────────────────

export interface FoundryDatasetAnchorValue {
  readonly transactionRid: string;
  readonly basisCid: string;
  readonly table: string;
}

export interface FoundryDatasetPredecessorValue {
  readonly anchor: FoundryDatasetAnchorValue | null;
  readonly table?: string;
  readonly parentTransactionRid: string | null;
}

export interface FoundryDatasetDraftValue extends FoundryDatasetPredecessorValue {
  readonly basisCid: string;
}

export interface FoundryActionReceiptValue {
  readonly id: string;
  readonly status: 'running' | 'succeeded' | 'failed' | 'interrupted';
  readonly started: number;
}

export interface FoundryActionReservationValue {
  readonly id: string;
  readonly started: number;
  readonly completed: boolean;
}

export type FoundryDatasetTransactionType = 'APPEND' | 'UPDATE' | 'SNAPSHOT' | 'DELETE';
export type FoundryDatasetTransactionStatus = 'OPEN' | 'COMMITTED' | 'ABORTED';

export interface FoundryScenarioRevisionNode {
  readonly schema: typeof FOUNDRY_SCENARIO_REVISION_SCHEMA;
  readonly scopeKey: string;
  readonly revision: string;
  readonly envelope: string;
  readonly expiresAt: number | null;
  readonly parentCid: string | null;
  readonly publicationCid: string | null;
  readonly epoch: number;
  readonly committedAt: string;
}

export interface FoundryScenarioHistoryEntryNode {
  readonly schema: typeof FOUNDRY_SCENARIO_HISTORY_ENTRY_SCHEMA;
  readonly scopeKey: string;
  readonly revision: string;
  readonly envelope: string;
  readonly index: number;
  readonly recordedAt: string;
}

export interface FoundryPublicationRevisionNode {
  readonly schema: typeof FOUNDRY_PUBLICATION_REVISION_SCHEMA;
  readonly scopeKey: string;
  readonly revision: string;
  readonly basisCid: string;
  readonly parentBasisCid?: string;
  readonly parentCid: string | null;
  readonly mainRevisionCid: string | null;
  readonly epoch: number;
  readonly committedAt: string;
}

export interface FoundryScenarioScopeHeadNode {
  readonly schema: typeof FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA;
  readonly scopeKey: string;
  readonly revisionCid: string | null;
  readonly publicationCid: string | null;
  readonly attachmentStorageId?: string;
  readonly historyEntryCids?: readonly string[];
  readonly actionReceipts?: readonly FoundryActionReceiptValue[];
  readonly actionReservations?: Readonly<Record<string, FoundryActionReservationValue>>;
  readonly parentCid: string | null;
  readonly epoch: number;
  readonly updatedAt: string;
}

export interface FoundryDatasetTransactionNode {
  readonly schema: typeof FOUNDRY_DATASET_TRANSACTION_SCHEMA;
  readonly scopeKey: string;
  readonly branch: string;
  readonly owner: string;
  readonly transactionRid: string;
  readonly transactionType: FoundryDatasetTransactionType;
  readonly status: FoundryDatasetTransactionStatus;
  readonly createdTime: string;
  readonly closedTime?: string;
  readonly predecessor?: FoundryDatasetPredecessorValue;
  readonly draft?: FoundryDatasetDraftValue;
  readonly parentCid: string | null;
  readonly epoch: number;
  readonly recordedAt: string;
}

export interface FoundryDatasetBranchHeadNode {
  readonly schema: typeof FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA;
  readonly scopeKey: string;
  readonly branch: string;
  readonly headTransactionRid: string;
  readonly transactionCid: string;
  readonly basisCid: string;
  readonly anchor: FoundryDatasetAnchorValue | null;
  readonly table?: string;
  readonly parentTransactionRid: string | null;
  readonly parentCid: string | null;
  readonly epoch: number;
  readonly committedAt: string;
}

export interface FoundryDatasetSchemaVersionNode {
  readonly schema: typeof FOUNDRY_DATASET_SCHEMA_VERSION_SCHEMA;
  readonly scopeKey: string;
  readonly view: string;
  readonly versionId: string;
  readonly envelope: string;
  readonly branch?: string;
  readonly transactionRid?: string;
  readonly parentCid: string | null;
  readonly epoch: number;
  readonly recordedAt: string;
}

export interface FoundryDatasetScopeHeadNode {
  readonly schema: typeof FOUNDRY_DATASET_SCOPE_HEAD_SCHEMA;
  readonly scopeKey: string;
  readonly openByBranch: Readonly<Record<string, string>>;
  readonly headByBranch: Readonly<Record<string, string>>;
  readonly transactionByRid: Readonly<Record<string, string>>;
  readonly publishedByRid: Readonly<Record<string, string>>;
  readonly schemaLatestByView: Readonly<Record<string, string>>;
  readonly schemaByViewVersion: Readonly<Record<string, string>>;
  readonly datasetsByRid?: Readonly<Record<string, string>>;
  readonly datasetRidByName?: Readonly<Record<string, string>>;
  readonly viewBranchesByName?: Readonly<Record<string, string>>;
  readonly branchesByName?: Readonly<Record<string, string>>;
  readonly deletedBranches?: readonly string[];
  readonly opsMetadataJson?: string;
  readonly lastCreatedMs?: number;
  readonly parentCid: string | null;
  readonly epoch: number;
  readonly updatedAt: string;
}

export type FoundryIpldNode =
  | FoundryScenarioRevisionNode
  | FoundryScenarioHistoryEntryNode
  | FoundryPublicationRevisionNode
  | FoundryScenarioScopeHeadNode
  | FoundryDatasetTransactionNode
  | FoundryDatasetBranchHeadNode
  | FoundryDatasetSchemaVersionNode
  | FoundryDatasetScopeHeadNode;

export interface EncodedIpldBlock<T extends FoundryIpldNode = FoundryIpldNode> {
  readonly cid: string;
  readonly raw: Uint8Array;
  readonly node: T;
}

// ── Canonical Wire Encoding & Fail-Closed Decoding ───────────────────────────

function toCidLinkOrNull(cid: string | null): CidLink | null {
  return cid === null ? null : new CidLink(cid, ':cid/data-root');
}

function toCidLinkRecord(record: Readonly<Record<string, string>>): Record<string, CidLink> {
  const out: Record<string, CidLink> = {};
  for (const key of Object.keys(record).sort()) {
    out[key] = new CidLink(record[key], ':cid/data-root');
  }
  return out;
}

function toSortedStringRecord(record: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(record).sort()) {
    out[key] = record[key];
  }
  return out;
}

function expectObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `${label} must be a DAG-CBOR map`);
  }
  return value as Record<string, unknown>;
}

function expectString(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `${label} must be a string`);
  }
  return value;
}

function expectOptionalString(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  return expectString(value, label);
}

function expectSafeInt(value: unknown, label: string): number {
  if (typeof value === 'bigint') {
    const n = Number(value);
    if (!Number.isSafeInteger(n) || BigInt(n) !== value) {
      throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `${label} exceeds safe integer range`);
    }
    return n;
  }
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return value;
  }
  throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `${label} must be an integer`);
}

function expectNullableSafeInt(value: unknown, label: string): number | null {
  if (value === null) return null;
  return expectSafeInt(value, label);
}

function expectCidLink(value: unknown, label: string): string {
  if (value instanceof CidLink) return value.cid;
  throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `${label} must be a CIDv1 tag-42 link`);
}

function expectNullableCidLink(value: unknown, label: string): string | null {
  if (value === null) return null;
  return expectCidLink(value, label);
}

function expectCidLinkMap(value: unknown, label: string): Record<string, string> {
  const obj = expectObject(value, label);
  const out: Record<string, string> = {};
  for (const key of Object.keys(obj).sort()) {
    out[key] = expectCidLink(obj[key], `${label}[${key}]`);
  }
  return out;
}

function expectStringMap(value: unknown, label: string): Record<string, string> {
  const obj = expectObject(value, label);
  const out: Record<string, string> = {};
  for (const key of Object.keys(obj).sort()) {
    out[key] = expectString(obj[key], `${label}[${key}]`);
  }
  return out;
}

function parseAnchor(value: unknown, label: string): FoundryDatasetAnchorValue {
  const obj = expectObject(value, label);
  return {
    transactionRid: expectString(obj.transactionRid, `${label}.transactionRid`),
    basisCid: expectString(obj.basisCid, `${label}.basisCid`),
    table: expectString(obj.table, `${label}.table`),
  };
}

function parseNullableAnchor(value: unknown, label: string): FoundryDatasetAnchorValue | null {
  if (value === null) return null;
  return parseAnchor(value, label);
}

function expectNullableString(value: unknown, label: string): string | null {
  if (value === null) return null;
  return expectString(value, label);
}

function parsePredecessor(value: unknown, label: string): FoundryDatasetPredecessorValue {
  const obj = expectObject(value, label);
  const table = expectOptionalString(obj.table, `${label}.table`);
  return {
    anchor: parseNullableAnchor(obj.anchor, `${label}.anchor`),
    ...(table !== undefined ? { table } : {}),
    parentTransactionRid: expectNullableString(obj.parentTransactionRid, `${label}.parentTransactionRid`),
  };
}

function parseDraft(value: unknown, label: string): FoundryDatasetDraftValue {
  const obj = expectObject(value, label);
  const table = expectOptionalString(obj.table, `${label}.table`);
  return {
    anchor: parseNullableAnchor(obj.anchor, `${label}.anchor`),
    ...(table !== undefined ? { table } : {}),
    parentTransactionRid: expectNullableString(obj.parentTransactionRid, `${label}.parentTransactionRid`),
    basisCid: expectString(obj.basisCid, `${label}.basisCid`),
  };
}

function parseCidLinkArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) {
    throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `${label} must be an array`);
  }
  return value.map((item, idx) => expectCidLink(item, `${label}[${idx}]`));
}

function parseStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) {
    throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `${label} must be an array`);
  }
  return value.map((item, idx) => expectString(item, `${label}[${idx}]`));
}

const VALID_ACTION_STATUSES: ReadonlySet<string> = new Set(['running', 'succeeded', 'failed', 'interrupted']);

function parseActionReceipts(value: unknown, label: string): FoundryActionReceiptValue[] {
  if (!Array.isArray(value)) {
    throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `${label} must be an array`);
  }
  return value.map((item, idx) => {
    const obj = expectObject(item, `${label}[${idx}]`);
    const status = expectString(obj.status, `${label}[${idx}].status`);
    if (!VALID_ACTION_STATUSES.has(status)) {
      throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `invalid action status: ${status}`);
    }
    return {
      id: expectString(obj.id, `${label}[${idx}].id`),
      status: status as FoundryActionReceiptValue['status'],
      started: expectSafeInt(obj.started, `${label}[${idx}].started`),
    };
  });
}

function parseActionReservations(value: unknown, label: string): Record<string, FoundryActionReservationValue> {
  const obj = expectObject(value, label);
  const out: Record<string, FoundryActionReservationValue> = {};
  for (const key of Object.keys(obj).sort()) {
    const entry = expectObject(obj[key], `${label}[${key}]`);
    if (typeof entry.completed !== 'boolean') {
      throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `${label}[${key}].completed must be a boolean`);
    }
    out[key] = {
      id: expectString(entry.id, `${label}[${key}].id`),
      started: expectSafeInt(entry.started, `${label}[${key}].started`),
      completed: entry.completed,
    };
  }
  return out;
}

function normalizeAnchor(anchor: FoundryDatasetAnchorValue | null): FoundryDatasetAnchorValue | null {
  if (anchor === null) return null;
  return {
    transactionRid: anchor.transactionRid,
    basisCid: anchor.basisCid,
    table: anchor.table,
  };
}

const VALID_TX_TYPES: ReadonlySet<string> = new Set(['APPEND', 'UPDATE', 'SNAPSHOT', 'DELETE']);
const VALID_TX_STATUSES: ReadonlySet<string> = new Set(['OPEN', 'COMMITTED', 'ABORTED']);

export function encodeScenarioRevisionBlock(
  node: Omit<FoundryScenarioRevisionNode, 'schema'>,
): EncodedIpldBlock<FoundryScenarioRevisionNode> {
  const normalized: FoundryScenarioRevisionNode = {
    schema: FOUNDRY_SCENARIO_REVISION_SCHEMA,
    scopeKey: node.scopeKey,
    revision: node.revision,
    envelope: node.envelope,
    expiresAt: node.expiresAt,
    parentCid: node.parentCid,
    publicationCid: node.publicationCid,
    epoch: node.epoch,
    committedAt: node.committedAt,
  };
  const wire = {
    schema: normalized.schema,
    scopeKey: normalized.scopeKey,
    revision: normalized.revision,
    envelope: normalized.envelope,
    expiresAt: normalized.expiresAt,
    parentCid: toCidLinkOrNull(normalized.parentCid),
    publicationCid: toCidLinkOrNull(normalized.publicationCid),
    epoch: normalized.epoch,
    committedAt: normalized.committedAt,
  };
  const { cid, raw } = encodeDagCborBlock(wire);
  return { cid, raw, node: normalized };
}

export function encodePublicationRevisionBlock(
  node: Omit<FoundryPublicationRevisionNode, 'schema'>,
): EncodedIpldBlock<FoundryPublicationRevisionNode> {
  const normalized: FoundryPublicationRevisionNode = {
    schema: FOUNDRY_PUBLICATION_REVISION_SCHEMA,
    scopeKey: node.scopeKey,
    revision: node.revision,
    basisCid: node.basisCid,
    ...(node.parentBasisCid !== undefined ? { parentBasisCid: node.parentBasisCid } : {}),
    parentCid: node.parentCid,
    mainRevisionCid: node.mainRevisionCid,
    epoch: node.epoch,
    committedAt: node.committedAt,
  };
  const wire = {
    schema: normalized.schema,
    scopeKey: normalized.scopeKey,
    revision: normalized.revision,
    basisCid: normalized.basisCid,
    ...(normalized.parentBasisCid !== undefined ? { parentBasisCid: normalized.parentBasisCid } : {}),
    parentCid: toCidLinkOrNull(normalized.parentCid),
    mainRevisionCid: toCidLinkOrNull(normalized.mainRevisionCid),
    epoch: normalized.epoch,
    committedAt: normalized.committedAt,
  };
  const { cid, raw } = encodeDagCborBlock(wire);
  return { cid, raw, node: normalized };
}

export function encodeScenarioHistoryEntryBlock(
  node: Omit<FoundryScenarioHistoryEntryNode, 'schema'>,
): EncodedIpldBlock<FoundryScenarioHistoryEntryNode> {
  const normalized: FoundryScenarioHistoryEntryNode = {
    schema: FOUNDRY_SCENARIO_HISTORY_ENTRY_SCHEMA,
    scopeKey: node.scopeKey,
    revision: node.revision,
    envelope: node.envelope,
    index: node.index,
    recordedAt: node.recordedAt,
  };
  const { cid, raw } = encodeDagCborBlock(normalized);
  return { cid, raw, node: normalized };
}

export function encodeScenarioScopeHeadBlock(
  node: Omit<FoundryScenarioScopeHeadNode, 'schema'>,
): EncodedIpldBlock<FoundryScenarioScopeHeadNode> {
  const sortedReservations =
    node.actionReservations && Object.keys(node.actionReservations).length > 0
      ? Object.fromEntries(
          Object.keys(node.actionReservations)
            .sort()
            .map(key => {
              const r = node.actionReservations![key];
              return [key, { id: r.id, started: r.started, completed: r.completed }];
            }),
        )
      : undefined;
  const receipts =
    node.actionReceipts && node.actionReceipts.length > 0
      ? node.actionReceipts.map(r => ({
          id: r.id,
          status: r.status,
          started: r.started,
        }))
      : undefined;
  const historyEntryCids =
    node.historyEntryCids && node.historyEntryCids.length > 0 ? [...node.historyEntryCids] : undefined;
  const normalized: FoundryScenarioScopeHeadNode = {
    schema: FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA,
    scopeKey: node.scopeKey,
    revisionCid: node.revisionCid,
    publicationCid: node.publicationCid,
    ...(node.attachmentStorageId !== undefined ? { attachmentStorageId: node.attachmentStorageId } : {}),
    ...(historyEntryCids !== undefined ? { historyEntryCids } : {}),
    ...(receipts !== undefined ? { actionReceipts: receipts } : {}),
    ...(sortedReservations !== undefined ? { actionReservations: sortedReservations } : {}),
    parentCid: node.parentCid,
    epoch: node.epoch,
    updatedAt: node.updatedAt,
  };
  const wire = {
    schema: normalized.schema,
    scopeKey: normalized.scopeKey,
    revisionCid: toCidLinkOrNull(normalized.revisionCid),
    publicationCid: toCidLinkOrNull(normalized.publicationCid),
    ...(normalized.attachmentStorageId !== undefined ? { attachmentStorageId: normalized.attachmentStorageId } : {}),
    ...(normalized.historyEntryCids !== undefined
      ? { historyEntryCids: normalized.historyEntryCids.map(c => new CidLink(c, ':cid/data-root')) }
      : {}),
    ...(normalized.actionReceipts !== undefined ? { actionReceipts: normalized.actionReceipts } : {}),
    ...(normalized.actionReservations !== undefined ? { actionReservations: normalized.actionReservations } : {}),
    parentCid: toCidLinkOrNull(normalized.parentCid),
    epoch: normalized.epoch,
    updatedAt: normalized.updatedAt,
  };
  const { cid, raw } = encodeDagCborBlock(wire);
  return { cid, raw, node: normalized };
}

export function encodeDatasetTransactionBlock(
  node: Omit<FoundryDatasetTransactionNode, 'schema'>,
): EncodedIpldBlock<FoundryDatasetTransactionNode> {
  if (!VALID_TX_TYPES.has(node.transactionType)) {
    throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `invalid transactionType: ${String(node.transactionType)}`);
  }
  if (!VALID_TX_STATUSES.has(node.status)) {
    throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `invalid status: ${String(node.status)}`);
  }
  const normalized: FoundryDatasetTransactionNode = {
    schema: FOUNDRY_DATASET_TRANSACTION_SCHEMA,
    scopeKey: node.scopeKey,
    branch: node.branch,
    owner: node.owner,
    transactionRid: node.transactionRid,
    transactionType: node.transactionType,
    status: node.status,
    createdTime: node.createdTime,
    ...(node.closedTime !== undefined ? { closedTime: node.closedTime } : {}),
    ...(node.predecessor !== undefined
      ? {
          predecessor: {
            anchor: normalizeAnchor(node.predecessor.anchor),
            ...(node.predecessor.table !== undefined ? { table: node.predecessor.table } : {}),
            parentTransactionRid: node.predecessor.parentTransactionRid,
          },
        }
      : {}),
    ...(node.draft !== undefined
      ? {
          draft: {
            anchor: normalizeAnchor(node.draft.anchor),
            ...(node.draft.table !== undefined ? { table: node.draft.table } : {}),
            parentTransactionRid: node.draft.parentTransactionRid,
            basisCid: node.draft.basisCid,
          },
        }
      : {}),
    parentCid: node.parentCid,
    epoch: node.epoch,
    recordedAt: node.recordedAt,
  };
  const wire = {
    schema: normalized.schema,
    scopeKey: normalized.scopeKey,
    branch: normalized.branch,
    owner: normalized.owner,
    transactionRid: normalized.transactionRid,
    transactionType: normalized.transactionType,
    status: normalized.status,
    createdTime: normalized.createdTime,
    ...(normalized.closedTime !== undefined ? { closedTime: normalized.closedTime } : {}),
    ...(normalized.predecessor !== undefined ? { predecessor: normalized.predecessor } : {}),
    ...(normalized.draft !== undefined ? { draft: normalized.draft } : {}),
    parentCid: toCidLinkOrNull(normalized.parentCid),
    epoch: normalized.epoch,
    recordedAt: normalized.recordedAt,
  };
  const { cid, raw } = encodeDagCborBlock(wire);
  return { cid, raw, node: normalized };
}

export function encodeDatasetBranchHeadBlock(
  node: Omit<FoundryDatasetBranchHeadNode, 'schema'>,
): EncodedIpldBlock<FoundryDatasetBranchHeadNode> {
  const normalized: FoundryDatasetBranchHeadNode = {
    schema: FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA,
    scopeKey: node.scopeKey,
    branch: node.branch,
    headTransactionRid: node.headTransactionRid,
    transactionCid: node.transactionCid,
    basisCid: node.basisCid,
    anchor: normalizeAnchor(node.anchor),
    ...(node.table !== undefined ? { table: node.table } : {}),
    parentTransactionRid: node.parentTransactionRid,
    parentCid: node.parentCid,
    epoch: node.epoch,
    committedAt: node.committedAt,
  };
  const wire = {
    schema: normalized.schema,
    scopeKey: normalized.scopeKey,
    branch: normalized.branch,
    headTransactionRid: normalized.headTransactionRid,
    transactionCid: new CidLink(normalized.transactionCid, ':cid/data-root'),
    basisCid: normalized.basisCid,
    anchor: normalized.anchor,
    ...(normalized.table !== undefined ? { table: normalized.table } : {}),
    parentTransactionRid: normalized.parentTransactionRid,
    parentCid: toCidLinkOrNull(normalized.parentCid),
    epoch: normalized.epoch,
    committedAt: normalized.committedAt,
  };
  const { cid, raw } = encodeDagCborBlock(wire);
  return { cid, raw, node: normalized };
}

export function encodeDatasetSchemaVersionBlock(
  node: Omit<FoundryDatasetSchemaVersionNode, 'schema'>,
): EncodedIpldBlock<FoundryDatasetSchemaVersionNode> {
  const normalized: FoundryDatasetSchemaVersionNode = {
    schema: FOUNDRY_DATASET_SCHEMA_VERSION_SCHEMA,
    scopeKey: node.scopeKey,
    view: node.view,
    versionId: node.versionId,
    envelope: node.envelope,
    ...(node.branch !== undefined ? { branch: node.branch } : {}),
    ...(node.transactionRid !== undefined ? { transactionRid: node.transactionRid } : {}),
    parentCid: node.parentCid,
    epoch: node.epoch,
    recordedAt: node.recordedAt,
  };
  const wire = {
    schema: normalized.schema,
    scopeKey: normalized.scopeKey,
    view: normalized.view,
    versionId: normalized.versionId,
    envelope: normalized.envelope,
    ...(normalized.branch !== undefined ? { branch: normalized.branch } : {}),
    ...(normalized.transactionRid !== undefined ? { transactionRid: normalized.transactionRid } : {}),
    parentCid: toCidLinkOrNull(normalized.parentCid),
    epoch: normalized.epoch,
    recordedAt: normalized.recordedAt,
  };
  const { cid, raw } = encodeDagCborBlock(wire);
  return { cid, raw, node: normalized };
}

export function encodeDatasetScopeHeadBlock(
  node: Omit<FoundryDatasetScopeHeadNode, 'schema'>,
): EncodedIpldBlock<FoundryDatasetScopeHeadNode> {
  const datasetsByRid =
    node.datasetsByRid && Object.keys(node.datasetsByRid).length > 0
      ? toSortedStringRecord(node.datasetsByRid)
      : undefined;
  const datasetRidByName =
    node.datasetRidByName && Object.keys(node.datasetRidByName).length > 0
      ? toSortedStringRecord(node.datasetRidByName)
      : undefined;
  const viewBranchesByName =
    node.viewBranchesByName && Object.keys(node.viewBranchesByName).length > 0
      ? toSortedStringRecord(node.viewBranchesByName)
      : undefined;
  const branchesByName =
    node.branchesByName && Object.keys(node.branchesByName).length > 0
      ? toSortedStringRecord(node.branchesByName)
      : undefined;
  const deletedBranches =
    node.deletedBranches && node.deletedBranches.length > 0
      ? [...new Set(node.deletedBranches)].sort()
      : undefined;
  const normalized: FoundryDatasetScopeHeadNode = {
    schema: FOUNDRY_DATASET_SCOPE_HEAD_SCHEMA,
    scopeKey: node.scopeKey,
    openByBranch: toSortedStringRecord(node.openByBranch),
    headByBranch: toSortedStringRecord(node.headByBranch),
    transactionByRid: toSortedStringRecord(node.transactionByRid),
    publishedByRid: toSortedStringRecord(node.publishedByRid),
    schemaLatestByView: toSortedStringRecord(node.schemaLatestByView),
    schemaByViewVersion: toSortedStringRecord(node.schemaByViewVersion),
    ...(datasetsByRid !== undefined ? { datasetsByRid } : {}),
    ...(datasetRidByName !== undefined ? { datasetRidByName } : {}),
    ...(viewBranchesByName !== undefined ? { viewBranchesByName } : {}),
    ...(branchesByName !== undefined ? { branchesByName } : {}),
    ...(deletedBranches !== undefined ? { deletedBranches } : {}),
    ...(node.opsMetadataJson !== undefined ? { opsMetadataJson: node.opsMetadataJson } : {}),
    ...(node.lastCreatedMs !== undefined ? { lastCreatedMs: node.lastCreatedMs } : {}),
    parentCid: node.parentCid,
    epoch: node.epoch,
    updatedAt: node.updatedAt,
  };
  const wire = {
    schema: normalized.schema,
    scopeKey: normalized.scopeKey,
    openByBranch: normalized.openByBranch,
    headByBranch: toCidLinkRecord(normalized.headByBranch),
    transactionByRid: toCidLinkRecord(normalized.transactionByRid),
    publishedByRid: toCidLinkRecord(normalized.publishedByRid),
    schemaLatestByView: normalized.schemaLatestByView,
    schemaByViewVersion: toCidLinkRecord(normalized.schemaByViewVersion),
    ...(normalized.datasetsByRid !== undefined ? { datasetsByRid: normalized.datasetsByRid } : {}),
    ...(normalized.datasetRidByName !== undefined ? { datasetRidByName: normalized.datasetRidByName } : {}),
    ...(normalized.viewBranchesByName !== undefined ? { viewBranchesByName: normalized.viewBranchesByName } : {}),
    ...(normalized.branchesByName !== undefined ? { branchesByName: normalized.branchesByName } : {}),
    ...(normalized.deletedBranches !== undefined ? { deletedBranches: normalized.deletedBranches } : {}),
    ...(normalized.opsMetadataJson !== undefined ? { opsMetadataJson: normalized.opsMetadataJson } : {}),
    ...(normalized.lastCreatedMs !== undefined ? { lastCreatedMs: normalized.lastCreatedMs } : {}),
    parentCid: toCidLinkOrNull(normalized.parentCid),
    epoch: normalized.epoch,
    updatedAt: normalized.updatedAt,
  };
  const { cid, raw } = encodeDagCborBlock(wire);
  return { cid, raw, node: normalized };
}

export function decodeFoundryIpldBlock(cid: string, raw: Uint8Array): FoundryIpldNode {
  verifyBlock(cid, raw);
  const obj = expectObject(decodeCanonicalDagCbor(raw), `block ${cid}`);
  const schema = expectString(obj.schema, 'schema');
  switch (schema) {
    case FOUNDRY_SCENARIO_REVISION_SCHEMA:
      return {
        schema,
        scopeKey: expectString(obj.scopeKey, 'scopeKey'),
        revision: expectString(obj.revision, 'revision'),
        envelope: expectString(obj.envelope, 'envelope'),
        expiresAt: expectNullableSafeInt(obj.expiresAt, 'expiresAt'),
        parentCid: expectNullableCidLink(obj.parentCid, 'parentCid'),
        publicationCid: expectNullableCidLink(obj.publicationCid, 'publicationCid'),
        epoch: expectSafeInt(obj.epoch, 'epoch'),
        committedAt: expectString(obj.committedAt, 'committedAt'),
      };
    case FOUNDRY_PUBLICATION_REVISION_SCHEMA: {
      const parentBasisCid = expectOptionalString(obj.parentBasisCid, 'parentBasisCid');
      return {
        schema,
        scopeKey: expectString(obj.scopeKey, 'scopeKey'),
        revision: expectString(obj.revision, 'revision'),
        basisCid: expectString(obj.basisCid, 'basisCid'),
        ...(parentBasisCid !== undefined ? { parentBasisCid } : {}),
        parentCid: expectNullableCidLink(obj.parentCid, 'parentCid'),
        mainRevisionCid: expectNullableCidLink(obj.mainRevisionCid, 'mainRevisionCid'),
        epoch: expectSafeInt(obj.epoch, 'epoch'),
        committedAt: expectString(obj.committedAt, 'committedAt'),
      };
    }
    case FOUNDRY_SCENARIO_HISTORY_ENTRY_SCHEMA:
      return {
        schema,
        scopeKey: expectString(obj.scopeKey, 'scopeKey'),
        revision: expectString(obj.revision, 'revision'),
        envelope: expectString(obj.envelope, 'envelope'),
        index: expectSafeInt(obj.index, 'index'),
        recordedAt: expectString(obj.recordedAt, 'recordedAt'),
      };
    case FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA: {
      const attachmentStorageId = expectOptionalString(obj.attachmentStorageId, 'attachmentStorageId');
      const historyEntryCids =
        obj.historyEntryCids !== undefined ? parseCidLinkArray(obj.historyEntryCids, 'historyEntryCids') : undefined;
      const actionReceipts =
        obj.actionReceipts !== undefined ? parseActionReceipts(obj.actionReceipts, 'actionReceipts') : undefined;
      const actionReservations =
        obj.actionReservations !== undefined
          ? parseActionReservations(obj.actionReservations, 'actionReservations')
          : undefined;
      return {
        schema,
        scopeKey: expectString(obj.scopeKey, 'scopeKey'),
        revisionCid: expectNullableCidLink(obj.revisionCid, 'revisionCid'),
        publicationCid: expectNullableCidLink(obj.publicationCid, 'publicationCid'),
        ...(attachmentStorageId !== undefined ? { attachmentStorageId } : {}),
        ...(historyEntryCids !== undefined ? { historyEntryCids } : {}),
        ...(actionReceipts !== undefined ? { actionReceipts } : {}),
        ...(actionReservations !== undefined ? { actionReservations } : {}),
        parentCid: expectNullableCidLink(obj.parentCid, 'parentCid'),
        epoch: expectSafeInt(obj.epoch, 'epoch'),
        updatedAt: expectString(obj.updatedAt, 'updatedAt'),
      };
    }
    case FOUNDRY_DATASET_TRANSACTION_SCHEMA: {
      const transactionType = expectString(obj.transactionType, 'transactionType');
      const status = expectString(obj.status, 'status');
      if (!VALID_TX_TYPES.has(transactionType)) {
        throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `invalid transactionType: ${transactionType}`);
      }
      if (!VALID_TX_STATUSES.has(status)) {
        throw new SnapshotV2Error(':ayatori.foundry/invalid-node', `invalid status: ${status}`);
      }
      const closedTime = expectOptionalString(obj.closedTime, 'closedTime');
      return {
        schema,
        scopeKey: expectString(obj.scopeKey, 'scopeKey'),
        branch: expectString(obj.branch, 'branch'),
        owner: expectString(obj.owner, 'owner'),
        transactionRid: expectString(obj.transactionRid, 'transactionRid'),
        transactionType: transactionType as FoundryDatasetTransactionType,
        status: status as FoundryDatasetTransactionStatus,
        createdTime: expectString(obj.createdTime, 'createdTime'),
        ...(closedTime !== undefined ? { closedTime } : {}),
        ...(obj.predecessor !== undefined ? { predecessor: parsePredecessor(obj.predecessor, 'predecessor') } : {}),
        ...(obj.draft !== undefined ? { draft: parseDraft(obj.draft, 'draft') } : {}),
        parentCid: expectNullableCidLink(obj.parentCid, 'parentCid'),
        epoch: expectSafeInt(obj.epoch, 'epoch'),
        recordedAt: expectString(obj.recordedAt, 'recordedAt'),
      };
    }
    case FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA: {
      const table = expectOptionalString(obj.table, 'table');
      return {
        schema,
        scopeKey: expectString(obj.scopeKey, 'scopeKey'),
        branch: expectString(obj.branch, 'branch'),
        headTransactionRid: expectString(obj.headTransactionRid, 'headTransactionRid'),
        transactionCid: expectCidLink(obj.transactionCid, 'transactionCid'),
        basisCid: expectString(obj.basisCid, 'basisCid'),
        anchor: parseNullableAnchor(obj.anchor, 'anchor'),
        ...(table !== undefined ? { table } : {}),
        parentTransactionRid: expectNullableString(obj.parentTransactionRid, 'parentTransactionRid'),
        parentCid: expectNullableCidLink(obj.parentCid, 'parentCid'),
        epoch: expectSafeInt(obj.epoch, 'epoch'),
        committedAt: expectString(obj.committedAt, 'committedAt'),
      };
    }
    case FOUNDRY_DATASET_SCHEMA_VERSION_SCHEMA: {
      const branch = expectOptionalString(obj.branch, 'branch');
      const transactionRid = expectOptionalString(obj.transactionRid, 'transactionRid');
      return {
        schema,
        scopeKey: expectString(obj.scopeKey, 'scopeKey'),
        view: expectString(obj.view, 'view'),
        versionId: expectString(obj.versionId, 'versionId'),
        envelope: expectString(obj.envelope, 'envelope'),
        ...(branch !== undefined ? { branch } : {}),
        ...(transactionRid !== undefined ? { transactionRid } : {}),
        parentCid: expectNullableCidLink(obj.parentCid, 'parentCid'),
        epoch: expectSafeInt(obj.epoch, 'epoch'),
        recordedAt: expectString(obj.recordedAt, 'recordedAt'),
      };
    }
    case FOUNDRY_DATASET_SCOPE_HEAD_SCHEMA: {
      const datasetsByRid =
        obj.datasetsByRid !== undefined ? expectStringMap(obj.datasetsByRid, 'datasetsByRid') : undefined;
      const datasetRidByName =
        obj.datasetRidByName !== undefined ? expectStringMap(obj.datasetRidByName, 'datasetRidByName') : undefined;
      const viewBranchesByName =
        obj.viewBranchesByName !== undefined
          ? expectStringMap(obj.viewBranchesByName, 'viewBranchesByName')
          : undefined;
      const branchesByName =
        obj.branchesByName !== undefined ? expectStringMap(obj.branchesByName, 'branchesByName') : undefined;
      const deletedBranches =
        obj.deletedBranches !== undefined ? parseStringArray(obj.deletedBranches, 'deletedBranches') : undefined;
      const opsMetadataJson = expectOptionalString(obj.opsMetadataJson, 'opsMetadataJson');
      const lastCreatedMs =
        obj.lastCreatedMs !== undefined ? expectSafeInt(obj.lastCreatedMs, 'lastCreatedMs') : undefined;
      return {
        schema,
        scopeKey: expectString(obj.scopeKey, 'scopeKey'),
        openByBranch: expectStringMap(obj.openByBranch, 'openByBranch'),
        headByBranch: expectCidLinkMap(obj.headByBranch, 'headByBranch'),
        transactionByRid: expectCidLinkMap(obj.transactionByRid, 'transactionByRid'),
        publishedByRid: expectCidLinkMap(obj.publishedByRid, 'publishedByRid'),
        schemaLatestByView: expectStringMap(obj.schemaLatestByView, 'schemaLatestByView'),
        schemaByViewVersion: expectCidLinkMap(obj.schemaByViewVersion, 'schemaByViewVersion'),
        ...(datasetsByRid !== undefined ? { datasetsByRid } : {}),
        ...(datasetRidByName !== undefined ? { datasetRidByName } : {}),
        ...(viewBranchesByName !== undefined ? { viewBranchesByName } : {}),
        ...(branchesByName !== undefined ? { branchesByName } : {}),
        ...(deletedBranches !== undefined ? { deletedBranches } : {}),
        ...(opsMetadataJson !== undefined ? { opsMetadataJson } : {}),
        ...(lastCreatedMs !== undefined ? { lastCreatedMs } : {}),
        parentCid: expectNullableCidLink(obj.parentCid, 'parentCid'),
        epoch: expectSafeInt(obj.epoch, 'epoch'),
        updatedAt: expectString(obj.updatedAt, 'updatedAt'),
      };
    }
    default:
      throw new SnapshotV2Error(':ayatori.foundry/unknown-schema', `unknown Foundry IPLD schema: ${schema}`);
  }
}

/** Return direct child IPLD CID links referenced by a decoded Foundry IPLD node in deterministic order. */
export function childCidsOfFoundryNode(node: FoundryIpldNode): string[] {
  const out: string[] = [];
  const push = (cid: string | null | undefined) => {
    if (cid) out.push(cid);
  };
  switch (node.schema) {
    case FOUNDRY_SCENARIO_REVISION_SCHEMA:
      push(node.parentCid);
      push(node.publicationCid);
      break;
    case FOUNDRY_PUBLICATION_REVISION_SCHEMA:
      push(node.parentCid);
      push(node.mainRevisionCid);
      break;
    case FOUNDRY_SCENARIO_HISTORY_ENTRY_SCHEMA:
      break;
    case FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA:
      push(node.revisionCid);
      push(node.publicationCid);
      if (node.historyEntryCids) {
        for (const c of node.historyEntryCids) push(c);
      }
      push(node.parentCid);
      break;
    case FOUNDRY_DATASET_TRANSACTION_SCHEMA:
      push(node.parentCid);
      break;
    case FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA:
      push(node.transactionCid);
      push(node.parentCid);
      break;
    case FOUNDRY_DATASET_SCHEMA_VERSION_SCHEMA:
      push(node.parentCid);
      break;
    case FOUNDRY_DATASET_SCOPE_HEAD_SCHEMA:
      for (const k of Object.keys(node.headByBranch).sort()) push(node.headByBranch[k]);
      for (const k of Object.keys(node.transactionByRid).sort()) push(node.transactionByRid[k]);
      for (const k of Object.keys(node.publishedByRid).sort()) push(node.publishedByRid[k]);
      for (const k of Object.keys(node.schemaByViewVersion).sort()) push(node.schemaByViewVersion[k]);
      push(node.parentCid);
      break;
  }
  return out;
}

// ── Content-Addressed Block Store (Fail-Closed on CID Mismatch) ──────────────

export interface IpldBlockStore {
  put(cid: string, bytes: Uint8Array): Promise<void>;
  get(cid: string): Promise<Uint8Array | null>;
  has?(cid: string): Promise<boolean>;
}

/** Fail-closed wrapper guaranteeing every `put` and `get` passes `verifyBlock`. */
export function createVerifiedBlockStore(backing: IpldBlockStore): IpldBlockStore {
  return {
    async put(cid: string, bytes: Uint8Array): Promise<void> {
      verifyBlock(cid, bytes);
      await backing.put(cid, bytes.slice());
    },
    async get(cid: string): Promise<Uint8Array | null> {
      cidToBytes(cid);
      const bytes = await backing.get(cid);
      if (bytes === null) return null;
      verifyBlock(cid, bytes);
      return bytes;
    },
    async has(cid: string): Promise<boolean> {
      cidToBytes(cid);
      if (backing.has) return backing.has(cid);
      return (await backing.get(cid)) !== null;
    },
  };
}

export class InMemoryIpldBlockStore implements IpldBlockStore {
  private readonly blocks = new Map<string, Uint8Array>();

  get size(): number {
    return this.blocks.size;
  }

  cids(): string[] {
    return [...this.blocks.keys()].sort();
  }

  async put(cid: string, bytes: Uint8Array): Promise<void> {
    verifyBlock(cid, bytes);
    this.blocks.set(cid, bytes.slice());
  }

  async get(cid: string): Promise<Uint8Array | null> {
    cidToBytes(cid);
    const stored = this.blocks.get(cid);
    if (!stored) return null;
    verifyBlock(cid, stored);
    return stored.slice();
  }

  async has(cid: string): Promise<boolean> {
    cidToBytes(cid);
    return this.blocks.has(cid);
  }
}

export function createInMemoryIpldBlockStore(): InMemoryIpldBlockStore {
  return new InMemoryIpldBlockStore();
}

// ── Backblaze B2 S3-Compatible Object Store Port ─────────────────────────────

export interface B2S3GetObjectResult {
  readonly status: number;
  readonly etag: string | null;
  readonly bytes: Uint8Array;
}

export interface B2S3HeadObjectResult {
  readonly status: number;
  readonly etag: string | null;
}

export interface B2S3PutObjectOptions {
  readonly contentType?: string;
  readonly ifNoneMatch?: string;
  readonly ifMatch?: string;
}

export interface B2S3PutObjectResult {
  readonly status: number;
  readonly etag: string | null;
}

/**
 * Runtime-neutral Backblaze B2 S3-compatible object store port (`GetObject`,
 * `HeadObject`, `PutObject` with HTTP conditional headers `If-None-Match` / `If-Match`).
 *
 * Strictly zero `node:*` imports; implementations wire either Yataverse's SigV4
 * Backblaze B2 client (`B2_ENDPOINT` / `B2_BUCKET` / `B2_KEY_ID` / `B2_APP_KEY` /
 * `B2_PREFIX`) or an in-memory B2 test harness (`createInMemoryB2ObjectStore`).
 */
export interface B2S3ObjectStore {
  getObject(key: string): Promise<B2S3GetObjectResult>;
  putObject(
    key: string,
    body: Uint8Array,
    options?: B2S3PutObjectOptions,
  ): Promise<B2S3PutObjectResult>;
  headObject?(key: string): Promise<B2S3HeadObjectResult>;
}

export interface InMemoryB2ObjectStore extends B2S3ObjectStore {
  readonly objects: Map<string, Uint8Array>;
  readonly etags: Map<string, string>;
  readonly stats: {
    gets: number;
    heads: number;
    puts: number;
    conditionalPuts: number;
    preconditionFailures: number;
  };
}

/**
 * Zero-egress atomic in-memory Backblaze B2 S3 mock enforcing `If-None-Match` /
 * `If-Match` preconditions (`412 Precondition Failed`) and strong ETags.
 */
export function createInMemoryB2ObjectStore(): InMemoryB2ObjectStore {
  const objects = new Map<string, Uint8Array>();
  const etags = new Map<string, string>();
  const stats = { gets: 0, heads: 0, puts: 0, conditionalPuts: 0, preconditionFailures: 0 };
  let seq = 0;

  const currentEtag = (key: string, bytes: Uint8Array): string => {
    let tag = etags.get(key);
    if (!tag) {
      tag = `"b2-init-${bytesToHex(sha256Bytes(bytes)).slice(0, 16)}"`;
      etags.set(key, tag);
    }
    return tag;
  };

  return {
    objects,
    etags,
    stats,
    async getObject(key: string): Promise<B2S3GetObjectResult> {
      await Promise.resolve();
      stats.gets += 1;
      const bytes = objects.get(key);
      if (!bytes) return { status: 404, etag: null, bytes: new Uint8Array(0) };
      return { status: 200, etag: currentEtag(key, bytes), bytes: bytes.slice() };
    },
    async headObject(key: string): Promise<B2S3HeadObjectResult> {
      await Promise.resolve();
      stats.heads += 1;
      const bytes = objects.get(key);
      if (!bytes) return { status: 404, etag: null };
      return { status: 200, etag: currentEtag(key, bytes) };
    },
    async putObject(
      key: string,
      body: Uint8Array,
      options?: B2S3PutObjectOptions,
    ): Promise<B2S3PutObjectResult> {
      await Promise.resolve();
      stats.puts += 1;
      const existing = objects.get(key);
      const ifNoneMatch = options?.ifNoneMatch;
      const ifMatch = options?.ifMatch;

      if (ifNoneMatch !== undefined || ifMatch !== undefined) {
        stats.conditionalPuts += 1;
        if (ifNoneMatch === '*' && existing !== undefined) {
          stats.preconditionFailures += 1;
          return { status: 412, etag: null };
        }
        if (
          ifNoneMatch !== undefined &&
          ifNoneMatch !== '*' &&
          existing !== undefined &&
          currentEtag(key, existing) === ifNoneMatch
        ) {
          stats.preconditionFailures += 1;
          return { status: 412, etag: null };
        }
        if (ifMatch !== undefined && (existing === undefined || currentEtag(key, existing) !== ifMatch)) {
          stats.preconditionFailures += 1;
          return { status: 412, etag: null };
        }
      }

      const copy = body.slice();
      seq += 1;
      const etag = `"b2-etag-${seq}-${bytesToHex(sha256Bytes(copy)).slice(0, 16)}"`;
      objects.set(key, copy);
      etags.set(key, etag);
      return { status: 200, etag };
    },
  };
}

export interface B2IpldBlockStoreOptions {
  readonly keyPrefix?: string;
}

/** Content-addressed Backblaze B2 IPLD block store (always wrapped with fail-closed `verifyBlock`). */
export function createB2IpldBlockStore(
  store: B2S3ObjectStore,
  options: B2IpldBlockStoreOptions = {},
): IpldBlockStore {
  const prefix = options.keyPrefix ?? 'ayatori-foundry/blocks/';
  const keyFor = (cid: string) => `${prefix}${cid}`;
  return createVerifiedBlockStore({
    async put(cid: string, bytes: Uint8Array): Promise<void> {
      const res = await store.putObject(keyFor(cid), bytes, {
        contentType: 'application/vnd.ipld.dag-cbor',
      });
      if (res.status < 200 || res.status >= 300) {
        throw new SnapshotV2Error(
          ':ayatori.foundry/b2-store-error',
          `Backblaze B2 PutObject failed for IPLD block ${cid} with status ${res.status}`,
        );
      }
    },
    async get(cid: string): Promise<Uint8Array | null> {
      const res = await store.getObject(keyFor(cid));
      if (res.status === 404) return null;
      if (res.status < 200 || res.status >= 300) {
        throw new SnapshotV2Error(
          ':ayatori.foundry/b2-store-error',
          `Backblaze B2 GetObject failed for IPLD block ${cid} with status ${res.status}`,
        );
      }
      return res.bytes;
    },
    async has(cid: string): Promise<boolean> {
      if (store.headObject) {
        const res = await store.headObject(keyFor(cid));
        if (res.status === 404) return false;
        if (res.status < 200 || res.status >= 300) {
          throw new SnapshotV2Error(
            ':ayatori.foundry/b2-store-error',
            `Backblaze B2 HeadObject failed for IPLD block ${cid} with status ${res.status}`,
          );
        }
        return true;
      }
      const res = await store.getObject(keyFor(cid));
      if (res.status === 404) return false;
      if (res.status < 200 || res.status >= 300) {
        throw new SnapshotV2Error(
          ':ayatori.foundry/b2-store-error',
          `Backblaze B2 GetObject failed for IPLD block ${cid} with status ${res.status}`,
        );
      }
      return true;
    },
  });
}

export async function getVerifiedFoundryNode<T extends FoundryIpldNode = FoundryIpldNode>(
  store: IpldBlockStore,
  cid: string,
  expectedSchema?: T['schema'],
): Promise<T> {
  cidToBytes(cid);
  const raw = await store.get(cid);
  if (raw === null) {
    throw new SnapshotV2Error(':block/missing', `IPLD block not found: ${cid}`);
  }
  const node = decodeFoundryIpldBlock(cid, raw);
  if (expectedSchema !== undefined && node.schema !== expectedSchema) {
    throw new SnapshotV2Error(
      ':ayatori.foundry/schema-mismatch',
      `expected ${expectedSchema} at ${cid}, got ${node.schema}`,
    );
  }
  return node as T;
}

// ── CARv2 (0x0401) Export & Lazy AsyncRangeReader Block Store ────────────────

/**
 * Walk every verified Foundry IPLD block reachable from `rootCids` and pack them
 * into a write-locality CARv2 (`MultihashIndexSorted 0x0401`) archive suitable
 * for immutable Backblaze B2 archival and lazy HTTP Range reads.
 */
export async function exportFoundryDagToCarV2(
  store: IpldBlockStore,
  rootCids: readonly string[],
): Promise<PackedCarV2> {
  if (rootCids.length === 0) {
    throw new SnapshotV2Error(':car/no-roots', 'exportFoundryDagToCarV2 requires at least one root CID');
  }
  const visited = new Set<string>();
  const blocks: CarV2BlockInput[] = [];
  const queue: string[] = [...rootCids];

  while (queue.length > 0) {
    const cid = queue.shift()!;
    if (visited.has(cid)) continue;
    visited.add(cid);
    const raw = await store.get(cid);
    if (raw === null) {
      throw new SnapshotV2Error(':block/missing', `missing block ${cid} while packing CARv2`);
    }
    const node = decodeFoundryIpldBlock(cid, raw);
    blocks.push({ cid, bytes: raw });
    for (const child of childCidsOfFoundryNode(node)) {
      if (!visited.has(child)) queue.push(child);
    }
  }

  return packCarV2(rootCids, blocks, { includeIndex: true, verifyInputBlocks: true });
}

export interface CarV2RangeBlockStore extends IpldBlockStore {
  readonly roots: readonly string[];
  readonly reader: AsyncCarV2Reader;
}

/**
 * Open an immutable CARv2 (`0x0401`) archive over an `AsyncRangeReader` (or bytes)
 * as a read-only verified `IpldBlockStore`, reading only the requested blocks via
 * Range requests without whole-file download.
 */
export async function openCarV2RangeBlockStore(
  source: Uint8Array | AsyncRangeReader,
): Promise<CarV2RangeBlockStore> {
  const reader = await AsyncCarV2Reader.open(source);
  return {
    roots: reader.roots,
    reader,
    async put(): Promise<void> {
      throw new SnapshotV2Error(
        ':ayatori.foundry/read-only-archive',
        'cannot write blocks into an immutable CARv2 range archive',
      );
    },
    async get(cid: string): Promise<Uint8Array | null> {
      cidToBytes(cid);
      if (!reader.hasBlock(cid)) return null;
      return reader.getBlock(cid, { verify: true });
    },
    async has(cid: string): Promise<boolean> {
      cidToBytes(cid);
      return reader.hasBlock(cid);
    },
  };
}

// ── Explicit HeadCAS Port & Fail-Closed Capability Guards ────────────────────

export type HeadCasCapability = ':conditional-cas' | ':immutable-range-only';

export interface HeadCasRecord {
  readonly scopeKey: string;
  readonly headCid: string;
  readonly version: number;
  readonly etag?: string;
  readonly receiptDigest?: string;
}

export type HeadCasCompareAndSetResult =
  | { readonly ok: true; readonly record: HeadCasRecord }
  | { readonly ok: false; readonly current: HeadCasRecord | null };

export interface AyatoriHeadCasPort {
  readonly backendId: StorageBackendId | 'memory-cas';
  readonly capability: HeadCasCapability;
  readonly storageProfile?: StorageBackendProfile;
  get(scopeKey: string): Promise<HeadCasRecord | null>;
  compareAndSet(
    scopeKey: string,
    expectedHeadCid: string | null,
    nextHeadCid: string,
    expectedRecord?: HeadCasRecord | null,
  ): Promise<HeadCasCompareAndSetResult>;
}

/**
 * Fail-closed capability guard enforcing ADR-0031 / tier-router separation:
 * accepts only `:conditional-cas` backends (Backblaze B2 conditional S3 ETag CAS,
 * Inga 2f+1 quorum CAS, or local/in-memory atomic CAS) and refuses
 * `:immutable-range-only` stores (such as immutable CARv2 range archives) with
 * `:ayatori.foundry/head-cas-unsupported`.
 */
export function assertAyatoriHeadCasCapable(
  target: AyatoriHeadCasPort | StorageBackendProfile | StorageBackendId,
): void {
  if (typeof target === 'string') {
    const profile = getStorageBackendProfile(target);
    try {
      assertHeadCasCapable(profile);
    } catch {
      throw new SnapshotV2Error(
        ':ayatori.foundry/head-cas-unsupported',
        `backend "${profile.id}" is :immutable-range-only and cannot host mutable HeadCAS pointers`,
      );
    }
    return;
  }

  if ('supportsConditionalCas' in target && !('compareAndSet' in target)) {
    try {
      assertHeadCasCapable(target);
    } catch {
      throw new SnapshotV2Error(
        ':ayatori.foundry/head-cas-unsupported',
        `backend "${target.id}" is :immutable-range-only and cannot host mutable HeadCAS pointers`,
      );
    }
    return;
  }

  const port = target as AyatoriHeadCasPort;
  if (port.capability !== ':conditional-cas') {
    throw new SnapshotV2Error(
      ':ayatori.foundry/head-cas-unsupported',
      `HeadCAS port "${port.backendId}" declares capability ${port.capability}; mutable heads require :conditional-cas`,
    );
  }

  const profileToCheck =
    port.storageProfile ??
    (port.backendId in STORAGE_BACKEND_PROFILES
      ? STORAGE_BACKEND_PROFILES[port.backendId as StorageBackendId]
      : undefined);

  if (profileToCheck) {
    try {
      assertHeadCasCapable(profileToCheck);
    } catch {
      throw new SnapshotV2Error(
        ':ayatori.foundry/head-cas-unsupported',
        `storage profile "${profileToCheck.id}" does not support conditional CAS; refusing fake CAS on immutable range store`,
      );
    }
  }
}

/** Create a sentinel `:immutable-range-only` port descriptor that fails closed on mutable CAS use. */
export function createImmutableRangeOnlyHeadCasRefusal(
  backendId: StorageBackendId = 'b2-immutable-range',
): AyatoriHeadCasPort {
  const profile = getStorageBackendProfile(backendId);
  const fail = (): never => {
    throw new SnapshotV2Error(
      ':ayatori.foundry/head-cas-unsupported',
      `backend "${profile.id}" is :immutable-range-only; mutable heads require B2 conditional HeadCAS (createB2HeadCas) or Inga HeadCAS`,
    );
  };
  return {
    backendId: profile.id,
    capability: ':immutable-range-only',
    storageProfile: profile,
    async get(): Promise<HeadCasRecord | null> {
      return fail();
    },
    async compareAndSet(): Promise<HeadCasCompareAndSetResult> {
      return fail();
    },
  };
}

// ── Adapter 1: Atomic Optimistic In-Memory HeadCAS ───────────────────────────

export function createInMemoryHeadCas(): AyatoriHeadCasPort {
  const heads = new Map<string, HeadCasRecord>();

  return {
    backendId: 'memory-cas',
    capability: ':conditional-cas',
    storageProfile: STORAGE_BACKEND_PROFILES['local-ssd'],

    async get(scopeKey: string): Promise<HeadCasRecord | null> {
      await Promise.resolve();
      const rec = heads.get(scopeKey);
      return rec ? { ...rec } : null;
    },

    async compareAndSet(
      scopeKey: string,
      expectedHeadCid: string | null,
      nextHeadCid: string,
      expectedRecord?: HeadCasRecord | null,
    ): Promise<HeadCasCompareAndSetResult> {
      cidToBytes(nextHeadCid);
      if (expectedHeadCid !== null) cidToBytes(expectedHeadCid);
      await Promise.resolve();

      const current = heads.get(scopeKey) ?? null;
      if ((current?.headCid ?? null) !== expectedHeadCid) {
        return { ok: false, current: current ? { ...current } : null };
      }
      if (expectedRecord !== undefined && (current?.version ?? 0) !== (expectedRecord?.version ?? 0)) {
        return { ok: false, current: current ? { ...current } : null };
      }

      const nextRecord: HeadCasRecord = {
        scopeKey,
        headCid: nextHeadCid,
        version: (current?.version ?? 0) + 1,
      };
      heads.set(scopeKey, nextRecord);
      return { ok: true, record: { ...nextRecord } };
    },
  };
}

// ── Adapter 2: Backblaze B2 S3-Compatible Conditional ETag HeadCAS ───────────

export interface B2HeadCasOptions {
  readonly keyPrefix?: string;
}

const HEAD_TEXT_ENCODER = new TextEncoder();
const HEAD_TEXT_DECODER = new TextDecoder();

export function b2HeadScopeKeyPath(scopeKey: string, keyPrefix = 'ayatori-foundry/heads/'): string {
  const digest = bytesToHex(sha256Bytes(HEAD_TEXT_ENCODER.encode(scopeKey)));
  return `${keyPrefix}${digest}.json`;
}

function parseB2HeadPayload(scopeKey: string, bytes: Uint8Array, etag: string): HeadCasRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(HEAD_TEXT_DECODER.decode(bytes));
  } catch {
    throw new SnapshotV2Error(':ayatori.foundry/invalid-head-pointer', `corrupt B2 head pointer JSON for ${scopeKey}`);
  }
  const obj = expectObject(parsed, 'B2 head pointer');
  if (obj.schema !== FOUNDRY_HEAD_POINTER_SCHEMA) {
    throw new SnapshotV2Error(
      ':ayatori.foundry/invalid-head-pointer',
      `unexpected B2 head pointer schema: ${String(obj.schema)}`,
    );
  }
  const storedScopeKey = expectString(obj.scopeKey, 'scopeKey');
  if (storedScopeKey !== scopeKey) {
    throw new SnapshotV2Error(
      ':ayatori.foundry/invalid-head-pointer',
      `B2 head pointer scope mismatch: expected ${scopeKey}, got ${storedScopeKey}`,
    );
  }
  const headCid = expectString(obj.headCid, 'headCid');
  cidToBytes(headCid);
  const version = expectSafeInt(obj.version, 'version');
  if (version < 1) {
    throw new SnapshotV2Error(':ayatori.foundry/invalid-head-pointer', `invalid head version ${version}`);
  }
  return { scopeKey, headCid, version, etag };
}

/**
 * Atomic HeadCAS adapter over Backblaze B2 S3-compatible `GetObject` / `PutObject`
 * using HTTP `If-None-Match: "*"` (initial create) and `If-Match: <etag>` (updates).
 *
 * - HTTP `412 Precondition Failed` / `409 Conflict` returns `{ ok: false, current }`
 *   so coordinators can retry or surface `conflict`.
 * - HTTP `501 NotImplemented` (Backblaze B2's S3 API does not implement conditional
 *   PutObject) falls back to check-then-write, the same scheme as the kiken-saito latest
 *   pointer (app-itonami-yataverse#435): re-read the head, require it to equal the expected
 *   head this call verified (headCid, version and ETag), write unconditionally with a
 *   per-write nonce, and read the head back. When a concurrent writer's head is there
 *   instead the result is `{ ok: false, current }`. A head that no longer matches the
 *   expected one is never overwritten. When the unconditional write is refused too, the
 *   call fails closed with `:ayatori.foundry/head-cas-unsupported`.
 */
export function createB2HeadCas(
  store: B2S3ObjectStore,
  options: B2HeadCasOptions = {},
): AyatoriHeadCasPort {
  const prefix = options.keyPrefix ?? 'ayatori-foundry/heads/';
  const keyFor = (scopeKey: string) => b2HeadScopeKeyPath(scopeKey, prefix);

  const readPayload = async (
    scopeKey: string,
  ): Promise<{ readonly record: HeadCasRecord; readonly writeId: string | null } | null> => {
    const res = await store.getObject(keyFor(scopeKey));
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) {
      throw new SnapshotV2Error(
        ':ayatori.foundry/b2-store-error',
        `Backblaze B2 GetObject failed for head ${scopeKey} with status ${res.status}`,
      );
    }
    if (!res.etag) {
      throw new SnapshotV2Error(
        ':ayatori.foundry/invalid-head-pointer',
        `Backblaze B2 head pointer for ${scopeKey} is missing an ETag header`,
      );
    }
    const record = parseB2HeadPayload(scopeKey, res.bytes, res.etag);
    let writeId: string | null = null;
    try {
      const raw = (JSON.parse(HEAD_TEXT_DECODER.decode(res.bytes)) as { writeId?: unknown }).writeId;
      writeId = typeof raw === 'string' ? raw : null;
    } catch {
      writeId = null;
    }
    return { record, writeId };
  };
  const readRecord = async (scopeKey: string): Promise<HeadCasRecord | null> =>
    (await readPayload(scopeKey))?.record ?? null;

  const encodeHead = (scopeKey: string, headCid: string, version: number, writeId?: string) =>
    HEAD_TEXT_ENCODER.encode(
      JSON.stringify({
        schema: FOUNDRY_HEAD_POINTER_SCHEMA,
        scopeKey,
        headCid,
        version,
        ...(writeId ? { writeId } : {}),
      }),
    );

  /** Check-then-write for stores that answer 501 to conditional PutObject (Backblaze B2). */
  const checkThenWrite = async (
    scopeKey: string,
    baseline: HeadCasRecord | null,
    nextHeadCid: string,
    nextVersion: number,
  ): Promise<HeadCasCompareAndSetResult> => {
    const recheck = await readRecord(scopeKey);
    const unchanged = baseline === null
      ? recheck === null
      : recheck !== null
        && recheck.headCid === baseline.headCid
        && recheck.version === baseline.version
        && recheck.etag === baseline.etag;
    if (!unchanged) return { ok: false, current: recheck };

    const writeId = `${Date.now().toString(36)}-${bytesToHex(crypto.getRandomValues(new Uint8Array(16)))}`;
    const putResult = await store.putObject(
      keyFor(scopeKey),
      encodeHead(scopeKey, nextHeadCid, nextVersion, writeId),
      { contentType: 'application/json' },
    );
    if (putResult.status === 501) {
      throw new SnapshotV2Error(
        ':ayatori.foundry/head-cas-unsupported',
        'Backblaze B2 endpoint returned 501 NotImplemented for both the conditional and the check-then-write HeadCAS write',
      );
    }
    if (putResult.status < 200 || putResult.status >= 300) {
      throw new SnapshotV2Error(
        ':ayatori.foundry/b2-store-error',
        `Backblaze B2 check-then-write PutObject failed with status ${putResult.status}`,
      );
    }
    // Read back: this call committed only if B2 now holds exactly this write.
    const after = await readPayload(scopeKey);
    if (
      !after
      || after.writeId !== writeId
      || after.record.headCid !== nextHeadCid
      || after.record.version !== nextVersion
    ) {
      return { ok: false, current: after?.record ?? null };
    }
    return { ok: true, record: after.record };
  };

  return {
    backendId: 'b2-conditional-cas',
    capability: ':conditional-cas',

    get: readRecord,

    async compareAndSet(
      scopeKey: string,
      expectedHeadCid: string | null,
      nextHeadCid: string,
      expectedRecord?: HeadCasRecord | null,
    ): Promise<HeadCasCompareAndSetResult> {
      cidToBytes(nextHeadCid);
      if (expectedHeadCid !== null) cidToBytes(expectedHeadCid);
      const key = keyFor(scopeKey);

      if (expectedHeadCid === null) {
        const nextVersion = 1;
        const putResult = await store.putObject(key, encodeHead(scopeKey, nextHeadCid, nextVersion), {
          contentType: 'application/json',
          ifNoneMatch: '*',
        });
        if (putResult.status === 412 || putResult.status === 409) {
          return { ok: false, current: await readRecord(scopeKey) };
        }
        if (putResult.status === 501) {
          return checkThenWrite(scopeKey, null, nextHeadCid, nextVersion);
        }
        if (putResult.status < 200 || putResult.status >= 300) {
          throw new SnapshotV2Error(
            ':ayatori.foundry/b2-store-error',
            `Backblaze B2 conditional PutObject (If-None-Match: *) failed with status ${putResult.status}`,
          );
        }
        const etag = putResult.etag ?? (await readRecord(scopeKey))?.etag;
        if (!etag) {
          throw new SnapshotV2Error(
            ':ayatori.foundry/invalid-head-pointer',
            `Backblaze B2 PutObject for ${scopeKey} returned no ETag`,
          );
        }
        return {
          ok: true,
          record: { scopeKey, headCid: nextHeadCid, version: nextVersion, etag },
        };
      }

      const baseline =
        expectedRecord && expectedRecord.headCid === expectedHeadCid && expectedRecord.etag
          ? expectedRecord
          : await readRecord(scopeKey);

      if (!baseline || baseline.headCid !== expectedHeadCid || !baseline.etag) {
        return { ok: false, current: baseline ?? null };
      }

      const nextVersion = baseline.version + 1;
      const putResult = await store.putObject(key, encodeHead(scopeKey, nextHeadCid, nextVersion), {
        contentType: 'application/json',
        ifMatch: baseline.etag,
      });
      if (putResult.status === 412 || putResult.status === 409) {
        return { ok: false, current: await readRecord(scopeKey) };
      }
      if (putResult.status === 501) {
        return checkThenWrite(scopeKey, baseline, nextHeadCid, nextVersion);
      }
      if (putResult.status < 200 || putResult.status >= 300) {
        throw new SnapshotV2Error(
          ':ayatori.foundry/b2-store-error',
          `Backblaze B2 conditional PutObject (If-Match) failed with status ${putResult.status}`,
        );
      }
      const etag = putResult.etag ?? (await readRecord(scopeKey))?.etag;
      if (!etag) {
        throw new SnapshotV2Error(
          ':ayatori.foundry/invalid-head-pointer',
          `Backblaze B2 PutObject for ${scopeKey} returned no ETag`,
        );
      }
      return {
        ok: true,
        record: { scopeKey, headCid: nextHeadCid, version: nextVersion, etag },
      };
    },
  };
}

// ── Adapter 3: Pluggable Inga 2f+1 Quorum CAS Adapter ────────────────────────

export interface IngaCasTransitionReceipt {
  readonly scopeKey: string;
  readonly expectedHeadCid: string | null;
  readonly nextHeadCid: string;
  readonly version: number;
  readonly quorumSize: number;
  readonly signaturesCount: number;
  readonly digest: string;
}

export interface IngaHeadCasClient {
  getHead(scopeKey: string): Promise<HeadCasRecord | null>;
  compareAndSet(request: {
    readonly scopeKey: string;
    readonly expectedHeadCid: string | null;
    readonly nextHeadCid: string;
    readonly expectedVersion: number;
  }): Promise<
    | { readonly ok: true; readonly record: HeadCasRecord; readonly receipt: IngaCasTransitionReceipt }
    | { readonly ok: false; readonly current: HeadCasRecord | null }
  >;
  verifyReceipt?(receipt: IngaCasTransitionReceipt): boolean | Promise<boolean>;
}

export function computeIngaTransitionDigest(
  scopeKey: string,
  expectedHeadCid: string | null,
  nextHeadCid: string,
  version: number,
): string {
  const bytes = encodeCanonicalDagCbor({
    schema: 'yataverse.foundry.inga-cas-transition/v1',
    scopeKey,
    expectedHeadCid,
    nextHeadCid,
    version,
  });
  return bytesToHex(sha256Bytes(bytes));
}

export function createIngaHeadCas(client: IngaHeadCasClient): AyatoriHeadCasPort {
  return {
    backendId: 'inga-quorum-cas',
    capability: ':conditional-cas',

    async get(scopeKey: string): Promise<HeadCasRecord | null> {
      const rec = await client.getHead(scopeKey);
      if (!rec) return null;
      cidToBytes(rec.headCid);
      return { ...rec };
    },

    async compareAndSet(
      scopeKey: string,
      expectedHeadCid: string | null,
      nextHeadCid: string,
      expectedRecord?: HeadCasRecord | null,
    ): Promise<HeadCasCompareAndSetResult> {
      cidToBytes(nextHeadCid);
      if (expectedHeadCid !== null) cidToBytes(expectedHeadCid);
      const expectedVersion = expectedHeadCid === null ? 0 : (expectedRecord?.version ?? 0);

      const response = await client.compareAndSet({
        scopeKey,
        expectedHeadCid,
        nextHeadCid,
        expectedVersion,
      });

      if (!response.ok) {
        if (response.current) cidToBytes(response.current.headCid);
        return { ok: false, current: response.current ? { ...response.current } : null };
      }

      const { record, receipt } = response;
      const expectedDigest = computeIngaTransitionDigest(scopeKey, expectedHeadCid, nextHeadCid, receipt.version);
      if (
        receipt.scopeKey !== scopeKey ||
        receipt.expectedHeadCid !== expectedHeadCid ||
        receipt.nextHeadCid !== nextHeadCid ||
        record.headCid !== nextHeadCid ||
        record.version !== receipt.version ||
        receipt.version <= expectedVersion ||
        receipt.quorumSize < 1 ||
        receipt.signaturesCount < receipt.quorumSize ||
        receipt.digest !== expectedDigest
      ) {
        throw new SnapshotV2Error(
          ':ayatori.foundry/invalid-cas-receipt',
          `Inga quorum CAS transition receipt verification failed for ${scopeKey}`,
        );
      }

      if (client.verifyReceipt) {
        const verified = await client.verifyReceipt(receipt);
        if (!verified) {
          throw new SnapshotV2Error(
            ':ayatori.foundry/invalid-cas-receipt',
            `Inga quorum CAS cryptographic receipt verification rejected for ${scopeKey}`,
          );
        }
      }

      return {
        ok: true,
        record: { ...record, receiptDigest: receipt.digest },
      };
    },
  };
}
