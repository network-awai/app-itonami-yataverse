// Drop-in zero-Durable-Object Foundry Scenario, Main Ontology Publication, and
// Dataset Transaction / Branch Head / Schema / Views / Ops coordinators backed
// by verified IPLD DAG-CBOR commit chains, CARv2 (`0x0401`) archival packs,
// Ayatori datom materialization, and explicit capability-checked HeadCAS
// (`AWAI-4438`, `JUN-1661`, ADR-0031 D1).
//
// Behavioral parity targets:
//   - `worker/src/foundry-scenario-revision-do.mts` (`FoundryScenarioRevision`)
//   - `worker/src/foundry-dataset-revision-do.mts` (`FoundryDatasetRevision`)
//
// Strictly ZERO `cloudflare:workers` runtime imports and ZERO Durable Objects.

import type { Transaction } from '@osdk/foundry.datasets';
import {
  AyatoriFoundryIndex,
  FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA,
  FOUNDRY_DATASET_SCHEMA_VERSION_SCHEMA,
  FOUNDRY_DATASET_SCOPE_HEAD_SCHEMA,
  FOUNDRY_DATASET_TRANSACTION_SCHEMA,
  FOUNDRY_PUBLICATION_REVISION_SCHEMA,
  FOUNDRY_SCENARIO_HISTORY_ENTRY_SCHEMA,
  FOUNDRY_SCENARIO_REVISION_SCHEMA,
  FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA,
  assertAyatoriHeadCasCapable,
  createB2HeadCas,
  createB2IpldBlockStore,
  createVerifiedBlockStore,
  encodeDatasetBranchHeadBlock,
  encodeDatasetSchemaVersionBlock,
  encodeDatasetScopeHeadBlock,
  encodeDatasetTransactionBlock,
  encodePublicationRevisionBlock,
  encodeScenarioHistoryEntryBlock,
  encodeScenarioRevisionBlock,
  encodeScenarioScopeHeadBlock,
  exportFoundryDagToCarV2,
  getVerifiedFoundryNode,
  materializeFoundryDatoms,
  type AyatoriHeadCasPort,
  type B2S3GetObjectResult,
  type B2S3HeadObjectResult,
  type B2S3ObjectStore,
  type B2S3PutObjectOptions,
  type B2S3PutObjectResult,
  type DatomVisibleFn,
  type FoundryActionReceiptValue,
  type FoundryActionReservationValue,
  type FoundryDatasetBranchHeadNode,
  type FoundryDatasetSchemaVersionNode,
  type FoundryDatasetScopeHeadNode,
  type FoundryDatasetTransactionNode,
  type FoundryPublicationRevisionNode,
  type FoundryScenarioHistoryEntryNode,
  type FoundryScenarioRevisionNode,
  type FoundryScenarioScopeHeadNode,
  type HeadCasRecord,
  type IpldBlockStore,
  type MaterializeFoundryResult,
} from '../../src/ayatori-foundry/index.mts';
import { regionFromEndpoint, sha256Hex, signV4 } from './sigv4.mts';
import {
  mergeDatasetOpsMetadata,
  validateDatasetOpsMetadata,
  type DatasetOpsMetadata,
} from '../../src/foundry-dataset-ops.mts';
import type { FoundryViewBackingDatasetWire, FoundryViewPrimaryKeyWire } from '../../src/foundry-dataset-views.mts';
import type { ActionClaim } from '../../src/osdk/action-idempotency.mts';
import {
  ACTION_RUN_MS,
  admitAction,
  finishAction as finishActionReceipt,
  interruptActions,
  type ActionReceipt,
} from '../../src/osdk/action-receipts.mts';
import type { PackedCarV2 } from '../../src/snapshot-v2/carv2.mts';
import { SnapshotV2Error } from '../../src/snapshot-v2/codec.mts';
import type {
  DatasetAnchor,
  DatasetPredecessor,
  DatasetSchemaHead,
  DatasetSchemaRecord,
  DatasetTransactionRecord,
  FoundryDatasetRevision,
  ManagedBranchRecord,
  ManagedDatasetRecord,
  ManagedViewBranchRecord,
  PublishedDatasetTransaction,
} from './foundry-dataset-revision-do.mts';
import type { HistoryPage } from './foundry-edit-history.mts';
import type { MainPublicationState, PublicationRevision } from './foundry-publication.mts';
import { SCENARIO_REVISION_FEED_PATH, type ScenarioRevision, type ScenarioRevisions } from './foundry-scenarios.mts';

/** Byte/char envelope caps matching `worker/src/foundry-scenarios.mts`. */
export const WORKER_MAIN_ENVELOPE_CAP = 128 * 1024;
export const WORKER_PINNED_SCENARIO_ENVELOPE_CAP = 256 * 1024;

type OpenTransaction = Omit<Transaction, 'status' | 'closedTime'> & { status: 'OPEN' };
type ClosedTransaction = Omit<Transaction, 'status' | 'closedTime'> & {
  closedTime: string;
  status: 'ABORTED' | 'COMMITTED';
};
export type DatasetDraft = DatasetPredecessor & { basisCid: string };

export interface ScenarioRevisionSignal {
  readonly version: number;
  readonly revision: string;
  readonly headCid: string;
  readonly expiresAt: number | null;
}

export interface ScenarioRevisionNotifyHub {
  readonly signals: Map<string, ScenarioRevisionSignal>;
  readonly activeSockets: Map<string, number>;
}

export interface AyatoriRevisionCoordinatorOptions {
  readonly blockStore: IpldBlockStore;
  readonly headCas: AyatoriHeadCasPort;
  readonly now?: () => number | Date;
  readonly notifyHub?: ScenarioRevisionNotifyHub;
}

const MAX_CAS_RETRIES = 32;
const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const DIGEST_PATTERN = /^[a-f0-9]{64}$/;
const MAX_HISTORY_RECORD_LEN = 4 * 1024 * 1024;
const MAX_HISTORY_PAGE_ITEMS = 16;
const MAX_HISTORY_PAGE_BYTES = 512 * 1024;
const MAX_FEED_SOCKETS_PER_SCOPE = 256;
const FEED_SIGNAL_POLL_MS = 20;
const FEED_HEAD_CAS_POLL_TICKS = 25;

// Module-level pure-JS revision signal table per Worker isolate. Writer requests
// only update this plain Map (zero cross-request I/O); each subscription feed
// polls from its own Request IoContext and calls `server.send(...)` safely
// within its own IoContext — with zero Durable Objects.
const defaultNotifyHub: ScenarioRevisionNotifyHub = {
  signals: new Map(),
  activeSockets: new Map(),
};

function resolveNowMs(now?: () => number | Date): number {
  if (!now) return Date.now();
  const value = now();
  return value instanceof Date ? value.getTime() : value;
}

function emptyMaterialization(): MaterializeFoundryResult {
  return {
    datoms: [],
    index: new AyatoriFoundryIndex([]),
    visitedCids: [],
    nodeCount: 0,
  };
}

function checkActionDigest(digest: string): void {
  if (!DIGEST_PATTERN.test(digest)) throw new Error('Invalid Action digest');
}

function activeReceipts(items: readonly FoundryActionReceiptValue[] | undefined, nowMs: number): ActionReceipt[] {
  return interruptActions(
    items ? items.map(item => ({ id: item.id, status: item.status, started: item.started })) : [],
    nowMs - ACTION_RUN_MS,
  );
}

function notifyRevisionSubscribers(
  hub: ScenarioRevisionNotifyHub,
  scopeKey: string,
  revision: string,
  headCid: string,
  expiresAt: number | null,
): void {
  const prev = hub.signals.get(scopeKey);
  hub.signals.set(scopeKey, {
    version: (prev?.version ?? 0) + 1,
    revision,
    headCid,
    expiresAt,
  });
}

function preserveScenarioExtras(
  scopeHead: FoundryScenarioScopeHeadNode | null,
  overrides: {
    attachmentStorageId?: string;
    historyEntryCids?: readonly string[];
    actionReceipts?: readonly FoundryActionReceiptValue[];
    actionReservations?: Readonly<Record<string, FoundryActionReservationValue>>;
  } = {},
) {
  const attachmentStorageId =
    overrides.attachmentStorageId !== undefined ? overrides.attachmentStorageId : scopeHead?.attachmentStorageId;
  const historyEntryCids =
    overrides.historyEntryCids !== undefined ? overrides.historyEntryCids : scopeHead?.historyEntryCids;
  const actionReceipts =
    overrides.actionReceipts !== undefined ? overrides.actionReceipts : scopeHead?.actionReceipts;
  const actionReservations =
    overrides.actionReservations !== undefined ? overrides.actionReservations : scopeHead?.actionReservations;
  return {
    ...(attachmentStorageId !== undefined ? { attachmentStorageId } : {}),
    ...(historyEntryCids !== undefined ? { historyEntryCids } : {}),
    ...(actionReceipts !== undefined ? { actionReceipts } : {}),
    ...(actionReservations !== undefined ? { actionReservations } : {}),
  };
}

// ── Scenario & Publication Zero-DO Coordinator ───────────────────────────────

export interface AyatoriScenarioScopeCoordinator {
  fetch(request: Request | string, init?: RequestInit): Promise<Response>;
  attachmentStorageId(): Promise<string | null>;
  publishAttachment(id: string): Promise<boolean>;
  getRevision(): Promise<ScenarioRevision | null>;
  getHistoryPage(expected: string, offset: number, oldest: boolean): Promise<HistoryPage | null>;
  getMainState(): Promise<MainPublicationState>;
  reserveAction(digest: string): Promise<{ id: string; state: 'reserved' | 'running' | 'completed' }>;
  settleAction(claim: ActionClaim, success: boolean): Promise<boolean>;
  beginAction(): Promise<string | null>;
  actionStatus(id: string): Promise<ActionReceipt['status'] | undefined>;
  finishAction(id: string, status: 'succeeded' | 'failed'): Promise<boolean>;
  compareAndSet(
    expected: string | null,
    next: ScenarioRevision,
    expectedPublication?: string | null,
    operationId?: string | ActionClaim,
    history?: string,
  ): Promise<'committed' | 'conflict' | 'expired'>;
  compareAndSetPublication(
    expected: string | null,
    mainRevision: string | null,
    next: PublicationRevision,
  ): Promise<'committed' | 'conflict' | 'unchanged'>;
  getCommitHistoryCids(): Promise<string[]>;
  packCommitChainCarV2(): Promise<PackedCarV2>;
  materialize(visibleFn?: DatomVisibleFn): Promise<MaterializeFoundryResult>;
}

export interface AyatoriScenarioRevisions extends ScenarioRevisions {
  getByName(scopeKey: string): AyatoriScenarioScopeCoordinator;
}

function toScenarioRevision(node: FoundryScenarioRevisionNode): ScenarioRevision {
  return {
    revision: node.revision,
    envelope: node.envelope,
    expiresAt: node.expiresAt,
  };
}

function toPublicationRevision(node: FoundryPublicationRevisionNode): PublicationRevision {
  return {
    revision: node.revision,
    basisCid: node.basisCid,
    ...(node.parentBasisCid !== undefined ? { parentBasisCid: node.parentBasisCid } : {}),
  };
}

export function createAyatoriScenarioRevisions(
  options: AyatoriRevisionCoordinatorOptions,
): AyatoriScenarioRevisions {
  assertAyatoriHeadCasCapable(options.headCas);
  const store = createVerifiedBlockStore(options.blockStore);
  const { headCas, now } = options;
  const notifyHub = options.notifyHub ?? defaultNotifyHub;

  async function loadScenarioScope(scopeKey: string): Promise<{
    headRec: HeadCasRecord | null;
    scopeHead: FoundryScenarioScopeHeadNode | null;
    revisionNode: FoundryScenarioRevisionNode | null;
    publicationNode: FoundryPublicationRevisionNode | null;
  }> {
    const headRec = await headCas.get(scopeKey);
    if (!headRec) {
      return { headRec: null, scopeHead: null, revisionNode: null, publicationNode: null };
    }
    const scopeHead = await getVerifiedFoundryNode<FoundryScenarioScopeHeadNode>(
      store,
      headRec.headCid,
      FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA,
    );
    const revisionNode = scopeHead.revisionCid
      ? await getVerifiedFoundryNode<FoundryScenarioRevisionNode>(
          store,
          scopeHead.revisionCid,
          FOUNDRY_SCENARIO_REVISION_SCHEMA,
        )
      : null;
    const publicationNode = scopeHead.publicationCid
      ? await getVerifiedFoundryNode<FoundryPublicationRevisionNode>(
          store,
          scopeHead.publicationCid,
          FOUNDRY_PUBLICATION_REVISION_SCHEMA,
        )
      : null;
    return { headRec, scopeHead, revisionNode, publicationNode };
  }

  return {
    getByName(scopeKey: string): AyatoriScenarioScopeCoordinator {
      return {
        async fetch(request: Request | string, init?: RequestInit): Promise<Response> {
          const req = typeof request === 'string' ? new Request(request, init) : request;
          if (new URL(req.url).pathname !== SCENARIO_REVISION_FEED_PATH) {
            return new Response(null, { status: 404 });
          }
          if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
            return new Response(null, { status: 426 });
          }
          const currentCount = notifyHub.activeSockets.get(scopeKey) ?? 0;
          if (currentCount >= MAX_FEED_SOCKETS_PER_SCOPE) {
            return new Response(null, { status: 429 });
          }
          const PairCtor = (globalThis as { WebSocketPair?: new () => { 0: WebSocket; 1: WebSocket } }).WebSocketPair;
          if (!PairCtor) {
            return new Response(null, { status: 503 });
          }
          const initialScope = await loadScenarioScope(scopeKey).catch(() => null);
          const { 0: client, 1: server } = new PairCtor();
          (server as WebSocket & { accept(): void }).accept();
          notifyHub.activeSockets.set(scopeKey, currentCount + 1);

          let closed = false;
          let lastVersion = notifyHub.signals.get(scopeKey)?.version ?? 0;
          let lastHeadCid = initialScope?.headRec?.headCid ?? null;
          let trackedExpiresAt = initialScope?.revisionNode?.expiresAt ?? null;
          let ticks = 0;
          let checkingRemote = false;

          const cleanup = () => {
            if (closed) return;
            closed = true;
            clearInterval(timer);
            const remaining = (notifyHub.activeSockets.get(scopeKey) ?? 1) - 1;
            if (remaining <= 0) notifyHub.activeSockets.delete(scopeKey);
            else notifyHub.activeSockets.set(scopeKey, remaining);
          };

          const timer = setInterval(() => {
            if (closed) return;
            const signal = notifyHub.signals.get(scopeKey);
            if (signal && signal.version !== lastVersion) {
              lastVersion = signal.version;
              lastHeadCid = signal.headCid;
              if (signal.expiresAt !== null) trackedExpiresAt = signal.expiresAt;
              try {
                server.send(signal.revision);
              } catch {
                cleanup();
                return;
              }
            }
            if (trackedExpiresAt !== null && trackedExpiresAt <= resolveNowMs(now)) {
              cleanup();
              try {
                server.close(1000, 'Scenario expired');
              } catch {
                /* already closed */
              }
              return;
            }
            ticks += 1;
            if (ticks >= FEED_HEAD_CAS_POLL_TICKS && !checkingRemote) {
              ticks = 0;
              checkingRemote = true;
              void headCas
                .get(scopeKey)
                .then(rec => {
                  if (closed) return;
                  const nextCid = rec?.headCid ?? null;
                  if (nextCid && nextCid !== lastHeadCid) {
                    lastHeadCid = nextCid;
                    try {
                      server.send(nextCid);
                    } catch {
                      cleanup();
                    }
                  }
                })
                .catch(() => undefined)
                .finally(() => {
                  checkingRemote = false;
                });
            }
          }, FEED_SIGNAL_POLL_MS);

          server.addEventListener('message', () => {
            cleanup();
            try {
              server.close(1008, 'Revision feed is receive-only');
            } catch {
              /* ignore */
            }
          });
          server.addEventListener('close', cleanup);
          server.addEventListener('error', cleanup);
          return new Response(null, { status: 101, webSocket: client } as ResponseInit);
        },

        async attachmentStorageId(): Promise<string | null> {
          const { scopeHead } = await loadScenarioScope(scopeKey);
          return scopeHead?.attachmentStorageId ?? null;
        },

        async publishAttachment(id: string): Promise<boolean> {
          assertAyatoriHeadCasCapable(headCas);
          if (!UUID_PATTERN.test(id)) throw new Error('Invalid attachment storage ID');
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadScenarioScope(scopeKey);
            if (scopeHead?.attachmentStorageId !== undefined) return false;
            const nowIso = new Date(resolveNowMs(now)).toISOString();
            const nextScopeBlock = encodeScenarioScopeHeadBlock({
              scopeKey,
              revisionCid: scopeHead?.revisionCid ?? null,
              publicationCid: scopeHead?.publicationCid ?? null,
              ...preserveScenarioExtras(scopeHead, { attachmentStorageId: id }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);
            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return true;
          }
          return false;
        },

        async getRevision(): Promise<ScenarioRevision | null> {
          const { revisionNode } = await loadScenarioScope(scopeKey);
          if (!revisionNode) return null;
          if (revisionNode.expiresAt !== null && revisionNode.expiresAt <= resolveNowMs(now)) {
            return null;
          }
          return toScenarioRevision(revisionNode);
        },

        async getHistoryPage(expected: string, offset: number, oldest: boolean): Promise<HistoryPage | null> {
          if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid history offset');
          const { scopeHead, revisionNode } = await loadScenarioScope(scopeKey);
          const nowMs = resolveNowMs(now);
          if (
            !revisionNode ||
            revisionNode.revision !== expected ||
            (revisionNode.expiresAt !== null && revisionNode.expiresAt <= nowMs)
          ) {
            return null;
          }
          const cids = scopeHead?.historyEntryCids ?? [];
          const count = cids.length;
          const items: { revision: string; envelope: string }[] = [];
          let bytes = 0;
          for (let i = offset; i < count && items.length < MAX_HISTORY_PAGE_ITEMS && bytes < MAX_HISTORY_PAGE_BYTES; i++) {
            const cid = cids[oldest ? i : count - i - 1];
            const entry = await getVerifiedFoundryNode<FoundryScenarioHistoryEntryNode>(
              store,
              cid,
              FOUNDRY_SCENARIO_HISTORY_ENTRY_SCHEMA,
            );
            items.push({ revision: entry.revision, envelope: entry.envelope });
            bytes += entry.envelope.length;
          }
          return { items, more: offset + items.length < count };
        },

        async getMainState(): Promise<MainPublicationState> {
          const { revisionNode, publicationNode } = await loadScenarioScope(scopeKey);
          const nowMs = resolveNowMs(now);
          const activeRevision =
            revisionNode && (revisionNode.expiresAt === null || revisionNode.expiresAt > nowMs)
              ? toScenarioRevision(revisionNode)
              : null;
          return {
            publication: publicationNode ? toPublicationRevision(publicationNode) : null,
            revision: activeRevision,
          };
        },

        async reserveAction(digest: string): Promise<{ id: string; state: 'reserved' | 'running' | 'completed' }> {
          assertAyatoriHeadCasCapable(headCas);
          checkActionDigest(digest);
          const id = crypto.randomUUID();
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadScenarioScope(scopeKey);
            const nowMs = resolveNowMs(now);
            const previous = scopeHead?.actionReservations?.[digest];
            if (previous && (previous.completed || previous.started + ACTION_RUN_MS > nowMs)) {
              return { id: previous.id, state: previous.completed ? 'completed' : 'running' };
            }
            const nextReservations: Record<string, FoundryActionReservationValue> = {
              ...(scopeHead?.actionReservations ?? {}),
              [digest]: { id, started: nowMs, completed: false },
            };
            const nowIso = new Date(nowMs).toISOString();
            const nextScopeBlock = encodeScenarioScopeHeadBlock({
              scopeKey,
              revisionCid: scopeHead?.revisionCid ?? null,
              publicationCid: scopeHead?.publicationCid ?? null,
              ...preserveScenarioExtras(scopeHead, { actionReservations: nextReservations }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);
            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return { id, state: 'reserved' };
          }
          throw new SnapshotV2Error(':ayatori.foundry/cas-retries-exhausted', `CAS retries exhausted reserving action`);
        },

        async settleAction(claim: ActionClaim, success: boolean): Promise<boolean> {
          assertAyatoriHeadCasCapable(headCas);
          checkActionDigest(claim.digest);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadScenarioScope(scopeKey);
            const nowMs = resolveNowMs(now);
            const record = scopeHead?.actionReservations?.[claim.digest];
            // Successful revisions already recorded completion in compareAndSet.
            if (record?.id === claim.id && record.completed) return success;
            if (!record || record.id !== claim.id) return false;
            if (success && record.started + ACTION_RUN_MS <= nowMs) return false;

            const nextReservations: Record<string, FoundryActionReservationValue> = {
              ...(scopeHead?.actionReservations ?? {}),
            };
            if (!success) {
              delete nextReservations[claim.digest];
            } else {
              nextReservations[claim.digest] = { ...record, completed: true };
            }
            const nowIso = new Date(nowMs).toISOString();
            const nextScopeBlock = encodeScenarioScopeHeadBlock({
              scopeKey,
              revisionCid: scopeHead?.revisionCid ?? null,
              publicationCid: scopeHead?.publicationCid ?? null,
              ...preserveScenarioExtras(scopeHead, { actionReservations: nextReservations }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);
            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return true;
          }
          return false;
        },

        async beginAction(): Promise<string | null> {
          assertAyatoriHeadCasCapable(headCas);
          const id = crypto.randomUUID();
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadScenarioScope(scopeKey);
            const nowMs = resolveNowMs(now);
            const next = admitAction(activeReceipts(scopeHead?.actionReceipts, nowMs), id, nowMs);
            if (!next) return null;
            const nowIso = new Date(nowMs).toISOString();
            const nextScopeBlock = encodeScenarioScopeHeadBlock({
              scopeKey,
              revisionCid: scopeHead?.revisionCid ?? null,
              publicationCid: scopeHead?.publicationCid ?? null,
              ...preserveScenarioExtras(scopeHead, { actionReceipts: next }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);
            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return id;
          }
          return null;
        },

        async actionStatus(id: string): Promise<ActionReceipt['status'] | undefined> {
          const { scopeHead } = await loadScenarioScope(scopeKey);
          return activeReceipts(scopeHead?.actionReceipts, resolveNowMs(now)).find(item => item.id === id)?.status;
        },

        async finishAction(id: string, status: 'succeeded' | 'failed'): Promise<boolean> {
          assertAyatoriHeadCasCapable(headCas);
          if (status !== 'succeeded' && status !== 'failed') throw new Error('Invalid Action state');
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadScenarioScope(scopeKey);
            const nowMs = resolveNowMs(now);
            const next = finishActionReceipt(activeReceipts(scopeHead?.actionReceipts, nowMs), id, status);
            if (!next) return false;
            const nowIso = new Date(nowMs).toISOString();
            const nextScopeBlock = encodeScenarioScopeHeadBlock({
              scopeKey,
              revisionCid: scopeHead?.revisionCid ?? null,
              publicationCid: scopeHead?.publicationCid ?? null,
              ...preserveScenarioExtras(scopeHead, { actionReceipts: next }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);
            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return true;
          }
          return false;
        },

        async compareAndSet(
          expected: string | null,
          next: ScenarioRevision,
          expectedPublication: string | null = null,
          operationId?: string | ActionClaim,
          history?: string,
        ): Promise<'committed' | 'conflict' | 'expired'> {
          assertAyatoriHeadCasCapable(headCas);
          const cap = next.expiresAt === null ? WORKER_MAIN_ENVELOPE_CAP : WORKER_PINNED_SCENARIO_ENVELOPE_CAP;
          if (
            typeof next.envelope !== 'string' ||
            next.envelope.length === 0 ||
            next.envelope.length > cap ||
            typeof next.revision !== 'string' ||
            (next.expiresAt !== null && !Number.isSafeInteger(next.expiresAt))
          ) {
            throw new Error('Invalid ontology revision');
          }
          if (history !== undefined && (!history || history.length > MAX_HISTORY_RECORD_LEN)) {
            throw new Error('Invalid encrypted history record');
          }

          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead, revisionNode, publicationNode } = await loadScenarioScope(scopeKey);
            const nowMs = resolveNowMs(now);
            const currentExpired =
              revisionNode !== null && revisionNode.expiresAt !== null && revisionNode.expiresAt <= nowMs;
            const activeCurrent = currentExpired ? null : revisionNode;

            // Preserve DO parity when a caller attempts to update a pinned revision whose deadline just elapsed.
            if (
              currentExpired &&
              revisionNode !== null &&
              revisionNode.revision === expected &&
              next.expiresAt !== null &&
              next.expiresAt <= nowMs
            ) {
              return 'expired';
            }

            if ((activeCurrent?.revision ?? null) !== expected) return 'conflict';
            if (next.expiresAt === null) {
              if ((publicationNode?.revision ?? null) !== expectedPublication) return 'conflict';
            }
            if (next.expiresAt !== null && next.expiresAt <= nowMs) return 'expired';
            if (
              activeCurrent &&
              (next.expiresAt !== activeCurrent.expiresAt || next.revision === activeCurrent.revision)
            ) {
              throw new Error('Invalid ontology revision transition');
            }

            let nextActionReceipts = scopeHead?.actionReceipts;
            let nextActionReservations = scopeHead?.actionReservations;

            if (typeof operationId === 'object') {
              checkActionDigest(operationId.digest);
              const record = scopeHead?.actionReservations?.[operationId.digest];
              if (!record || record.id !== operationId.id || record.completed || record.started + ACTION_RUN_MS <= nowMs) {
                return 'expired';
              }
              nextActionReservations = {
                ...(scopeHead?.actionReservations ?? {}),
                [operationId.digest]: { ...record, completed: true },
              };
            } else if (operationId !== undefined) {
              if (next.expiresAt !== null) throw new Error('Async Action requires a main revision');
              const done = finishActionReceipt(activeReceipts(scopeHead?.actionReceipts, nowMs), operationId, 'succeeded');
              if (!done) return 'expired';
              nextActionReceipts = done;
            }

            const committedAt = new Date(nowMs).toISOString();
            const baseHistoryCids = currentExpired ? [] : [...(scopeHead?.historyEntryCids ?? [])];
            let nextHistoryCids: readonly string[] | undefined =
              baseHistoryCids.length > 0 ? baseHistoryCids : undefined;

            if (history !== undefined) {
              const historyBlock = encodeScenarioHistoryEntryBlock({
                scopeKey,
                revision: next.revision,
                envelope: history,
                index: baseHistoryCids.length,
                recordedAt: committedAt,
              });
              await store.put(historyBlock.cid, historyBlock.raw);
              nextHistoryCids = [...baseHistoryCids, historyBlock.cid];
            }

            const revBlock = encodeScenarioRevisionBlock({
              scopeKey,
              revision: next.revision,
              envelope: next.envelope,
              expiresAt: next.expiresAt,
              parentCid: scopeHead?.revisionCid ?? null,
              publicationCid: scopeHead?.publicationCid ?? null,
              epoch: (revisionNode?.epoch ?? 0) + 1,
              committedAt,
            });
            await store.put(revBlock.cid, revBlock.raw);

            const nextScopeBlock = encodeScenarioScopeHeadBlock({
              scopeKey,
              revisionCid: revBlock.cid,
              publicationCid: scopeHead?.publicationCid ?? null,
              ...preserveScenarioExtras(scopeHead, {
                historyEntryCids: nextHistoryCids ?? [],
                actionReceipts: nextActionReceipts,
                actionReservations: nextActionReservations,
              }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: committedAt,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);

            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) {
              notifyRevisionSubscribers(notifyHub, scopeKey, next.revision, nextScopeBlock.cid, next.expiresAt);
              return 'committed';
            }
          }

          return 'conflict';
        },

        async compareAndSetPublication(
          expected: string | null,
          mainRevision: string | null,
          next: PublicationRevision,
        ): Promise<'committed' | 'conflict' | 'unchanged'> {
          assertAyatoriHeadCasCapable(headCas);
          if (
            typeof next.revision !== 'string' ||
            !next.revision ||
            typeof next.basisCid !== 'string' ||
            !next.basisCid ||
            next.basisCid.length > 128 ||
            (next.parentBasisCid !== undefined &&
              (typeof next.parentBasisCid !== 'string' || next.parentBasisCid.length > 128))
          ) {
            throw new Error('Invalid publication revision');
          }

          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead, revisionNode, publicationNode } = await loadScenarioScope(scopeKey);
            const nowMs = resolveNowMs(now);
            const activeRevision =
              revisionNode && (revisionNode.expiresAt === null || revisionNode.expiresAt > nowMs)
                ? revisionNode
                : null;

            if (
              (publicationNode?.revision ?? null) !== expected ||
              (activeRevision?.revision ?? null) !== mainRevision
            ) {
              return 'conflict';
            }
            if (activeRevision && activeRevision.expiresAt !== null) {
              throw new Error('Publication requires a main revision coordinator');
            }
            if (
              publicationNode?.basisCid === next.basisCid &&
              publicationNode.parentBasisCid === next.parentBasisCid
            ) {
              return 'unchanged';
            }
            if (publicationNode?.revision === next.revision) {
              throw new Error('Invalid publication revision transition');
            }

            const committedAt = new Date(nowMs).toISOString();
            const pubBlock = encodePublicationRevisionBlock({
              scopeKey,
              revision: next.revision,
              basisCid: next.basisCid,
              ...(next.parentBasisCid !== undefined ? { parentBasisCid: next.parentBasisCid } : {}),
              parentCid: scopeHead?.publicationCid ?? null,
              mainRevisionCid: scopeHead?.revisionCid ?? null,
              epoch: (publicationNode?.epoch ?? 0) + 1,
              committedAt,
            });
            await store.put(pubBlock.cid, pubBlock.raw);

            const nextScopeBlock = encodeScenarioScopeHeadBlock({
              scopeKey,
              revisionCid: scopeHead?.revisionCid ?? null,
              publicationCid: pubBlock.cid,
              ...preserveScenarioExtras(scopeHead),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: committedAt,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);

            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) {
              notifyRevisionSubscribers(notifyHub, scopeKey, next.revision, nextScopeBlock.cid, null);
              return 'committed';
            }
          }

          return 'conflict';
        },

        async getCommitHistoryCids(): Promise<string[]> {
          const headRec = await headCas.get(scopeKey);
          if (!headRec) return [];

          const history: string[] = [];
          const seenCommits = new Set<string>();
          const seenScopes = new Set<string>();
          let cursor: string | null = headRec.headCid;

          while (cursor && !seenScopes.has(cursor)) {
            seenScopes.add(cursor);
            const scopeHead = await getVerifiedFoundryNode<FoundryScenarioScopeHeadNode>(
              store,
              cursor,
              FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA,
            );
            const parentScope = scopeHead.parentCid
              ? await getVerifiedFoundryNode<FoundryScenarioScopeHeadNode>(
                  store,
                  scopeHead.parentCid,
                  FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA,
                )
              : null;

            if (scopeHead.revisionCid && scopeHead.revisionCid !== parentScope?.revisionCid) {
              if (!seenCommits.has(scopeHead.revisionCid)) {
                seenCommits.add(scopeHead.revisionCid);
                history.push(scopeHead.revisionCid);
              }
            }
            if (scopeHead.publicationCid && scopeHead.publicationCid !== parentScope?.publicationCid) {
              if (!seenCommits.has(scopeHead.publicationCid)) {
                seenCommits.add(scopeHead.publicationCid);
                history.push(scopeHead.publicationCid);
              }
            }
            cursor = scopeHead.parentCid;
          }

          return history;
        },

        async packCommitChainCarV2(): Promise<PackedCarV2> {
          const headRec = await headCas.get(scopeKey);
          if (!headRec) {
            throw new SnapshotV2Error(
              ':ayatori.foundry/empty-history',
              `no scenario/publication commits recorded for scope ${scopeKey}`,
            );
          }
          return exportFoundryDagToCarV2(store, [headRec.headCid]);
        },

        async materialize(visibleFn?: DatomVisibleFn): Promise<MaterializeFoundryResult> {
          const headRec = await headCas.get(scopeKey);
          if (!headRec) return emptyMaterialization();
          return materializeFoundryDatoms(store, [headRec.headCid], visibleFn);
        },
      };
    },
  };
}

// ── Dataset Transaction, Branch Head, Schema, Views & Ops Zero-DO Coordinator

function sameAnchor(left: DatasetAnchor | null, right: DatasetAnchor | null): boolean {
  if (left === null && right === null) return true;
  if (left === null || right === null) return false;
  return (
    left.transactionRid === right.transactionRid &&
    left.basisCid === right.basisCid &&
    left.table === right.table
  );
}

function samePredecessor(left: DatasetPredecessor, right: DatasetPredecessor): boolean {
  return (
    left.parentTransactionRid === right.parentTransactionRid &&
    sameAnchor(left.anchor, right.anchor) &&
    (left.anchor?.table ?? left.table ?? 'files') === (right.anchor?.table ?? right.table ?? 'files')
  );
}

function closeTime(createdTime: string, candidate: string): string {
  return candidate < createdTime ? createdTime : candidate;
}

function schemaVersionKey(view: string, versionId: string): string {
  return `${view}\0${versionId}`;
}

function datasetNameKey(parentFolderRid: string, name: string): string {
  return JSON.stringify([parentFolderRid, name]);
}

function preserveDatasetExtras(
  scopeHead: FoundryDatasetScopeHeadNode | null,
  overrides: {
    datasetsByRid?: Readonly<Record<string, string>>;
    datasetRidByName?: Readonly<Record<string, string>>;
    viewBranchesByName?: Readonly<Record<string, string>>;
    branchesByName?: Readonly<Record<string, string>>;
    deletedBranches?: readonly string[];
    opsMetadataJson?: string;
    lastCreatedMs?: number;
  } = {},
) {
  const datasetsByRid = overrides.datasetsByRid !== undefined ? overrides.datasetsByRid : scopeHead?.datasetsByRid;
  const datasetRidByName =
    overrides.datasetRidByName !== undefined ? overrides.datasetRidByName : scopeHead?.datasetRidByName;
  const viewBranchesByName =
    overrides.viewBranchesByName !== undefined ? overrides.viewBranchesByName : scopeHead?.viewBranchesByName;
  const branchesByName = overrides.branchesByName !== undefined ? overrides.branchesByName : scopeHead?.branchesByName;
  const deletedBranches =
    overrides.deletedBranches !== undefined ? overrides.deletedBranches : scopeHead?.deletedBranches;
  const opsMetadataJson =
    overrides.opsMetadataJson !== undefined ? overrides.opsMetadataJson : scopeHead?.opsMetadataJson;
  const lastCreatedMs = overrides.lastCreatedMs !== undefined ? overrides.lastCreatedMs : scopeHead?.lastCreatedMs;
  return {
    ...(datasetsByRid !== undefined ? { datasetsByRid } : {}),
    ...(datasetRidByName !== undefined ? { datasetRidByName } : {}),
    ...(viewBranchesByName !== undefined ? { viewBranchesByName } : {}),
    ...(branchesByName !== undefined ? { branchesByName } : {}),
    ...(deletedBranches !== undefined ? { deletedBranches } : {}),
    ...(opsMetadataJson !== undefined ? { opsMetadataJson } : {}),
    ...(lastCreatedMs !== undefined ? { lastCreatedMs } : {}),
  };
}

function toTransactionRecord(node: FoundryDatasetTransactionNode): DatasetTransactionRecord {
  const transaction: OpenTransaction | ClosedTransaction =
    node.status === 'OPEN'
      ? {
          rid: node.transactionRid,
          transactionType: node.transactionType,
          status: 'OPEN',
          createdTime: node.createdTime,
        }
      : {
          rid: node.transactionRid,
          transactionType: node.transactionType,
          status: node.status,
          createdTime: node.createdTime,
          closedTime: node.closedTime!,
        };

  return {
    branch: node.branch,
    owner: node.owner,
    transaction,
    ...(node.predecessor !== undefined ? { predecessor: node.predecessor } : {}),
    ...(node.draft !== undefined ? { draft: node.draft } : {}),
  };
}

function toPublishedTransaction(
  headNode: FoundryDatasetBranchHeadNode,
  txNode: FoundryDatasetTransactionNode,
): PublishedDatasetTransaction {
  return {
    anchor: headNode.anchor,
    ...(headNode.table !== undefined ? { table: headNode.table } : {}),
    parentTransactionRid: headNode.parentTransactionRid,
    basisCid: headNode.basisCid,
    branch: headNode.branch,
    transaction: {
      rid: txNode.transactionRid,
      transactionType: txNode.transactionType,
      status: txNode.status as 'ABORTED' | 'COMMITTED',
      createdTime: txNode.createdTime,
      closedTime: txNode.closedTime!,
    },
  };
}

export type FoundryDatasetCoordinatorContract = Pick<
  FoundryDatasetRevision,
  | 'createDataset'
  | 'getDataset'
  | 'createViewBranch'
  | 'getViewBranch'
  | 'putViewBranch'
  | 'addViewPrimaryKey'
  | 'createBranch'
  | 'deleteBranch'
  | 'getOpsMetadata'
  | 'putOpsMetadata'
  | 'abort'
  | 'getTransaction'
  | 'save'
  | 'publishImplicit'
  | 'getDatasetSchema'
  | 'putDatasetSchema'
>;

export interface AyatoriDatasetScopeCoordinator extends FoundryDatasetCoordinatorContract {
  create(
    record: DatasetTransactionRecord & { transaction: OpenTransaction; predecessor: DatasetPredecessor },
  ): Promise<'open' | 'conflict' | 'created'>;
  published(): Promise<{ heads: [string, string][]; transactions: PublishedDatasetTransaction[] }>;
  getSchema(view: string, versionId?: string): Promise<DatasetSchemaRecord | null>;
  putSchema(
    view: string,
    record: DatasetSchemaRecord,
    expectedHead?: DatasetSchemaHead,
  ): Promise<'conflict' | 'stored'>;
  getHead(branch: string): Promise<string | null>;
  getPublished(rid: string): Promise<PublishedDatasetTransaction | null>;
  getCommitHistoryCids(branch: string): Promise<string[]>;
  packBranchHistoryCarV2(branch: string): Promise<PackedCarV2>;
  packScopeCarV2(): Promise<PackedCarV2>;
  materialize(visibleFn?: DatomVisibleFn): Promise<MaterializeFoundryResult>;
}

export interface AyatoriWorkerDatasetScopeCoordinator extends FoundryDatasetCoordinatorContract {
  create(
    record: DatasetTransactionRecord & { transaction: OpenTransaction; predecessor: DatasetPredecessor },
  ): Promise<OpenTransaction | 'open' | 'conflict'>;
  published(): Promise<{
    heads: [string, string][];
    transactions: PublishedDatasetTransaction[];
    branches: ManagedBranchRecord[];
    deletedBranches: string[];
    ops: DatasetOpsMetadata | null;
  }>;
  getSchema(view: string, versionId?: string): Promise<DatasetSchemaRecord | null>;
  putSchema(
    view: string,
    record: DatasetSchemaRecord,
    expectedHead?: DatasetSchemaHead,
  ): Promise<'conflict' | 'stored'>;
  getHead(branch: string): Promise<string | null>;
  getPublished(rid: string): Promise<PublishedDatasetTransaction | null>;
  getCommitHistoryCids(branch: string): Promise<string[]>;
  packBranchHistoryCarV2(branch: string): Promise<PackedCarV2>;
  packScopeCarV2(): Promise<PackedCarV2>;
  materialize(visibleFn?: DatomVisibleFn): Promise<MaterializeFoundryResult>;
}

export interface AyatoriDatasetRevisions {
  getByName(scopeKey: string): AyatoriDatasetScopeCoordinator;
}

export interface AyatoriWorkerDatasetRevisions {
  getByName(scopeKey: string): AyatoriWorkerDatasetScopeCoordinator;
}

function buildDatasetRevisionsInternal(
  options: AyatoriRevisionCoordinatorOptions,
  workerContract: boolean,
) {
  assertAyatoriHeadCasCapable(options.headCas);
  const store = createVerifiedBlockStore(options.blockStore);
  const { headCas, now } = options;

  async function loadDatasetScope(scopeKey: string): Promise<{
    headRec: HeadCasRecord | null;
    scopeHead: FoundryDatasetScopeHeadNode | null;
  }> {
    const headRec = await headCas.get(scopeKey);
    if (!headRec) return { headRec: null, scopeHead: null };
    const scopeHead = await getVerifiedFoundryNode<FoundryDatasetScopeHeadNode>(
      store,
      headRec.headCid,
      FOUNDRY_DATASET_SCOPE_HEAD_SCHEMA,
    );
    return { headRec, scopeHead };
  }

  async function resolveBranchHeadNode(
    scopeHead: FoundryDatasetScopeHeadNode | null,
    branch: string,
  ): Promise<{ cid: string; node: FoundryDatasetBranchHeadNode } | null> {
    const cid = scopeHead?.headByBranch[branch];
    if (!cid) return null;
    const node = await getVerifiedFoundryNode<FoundryDatasetBranchHeadNode>(
      store,
      cid,
      FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA,
    );
    return { cid, node };
  }

  async function currentBranchHead(
    scopeHead: FoundryDatasetScopeHeadNode | null,
    branch: string,
    predecessor: DatasetPredecessor,
  ): Promise<string | null> {
    const branchHead = await resolveBranchHeadNode(scopeHead, branch);
    if (branchHead) return branchHead.node.headTransactionRid;
    const rawManaged = scopeHead?.branchesByName?.[branch];
    if (rawManaged) {
      const managed = JSON.parse(rawManaged) as ManagedBranchRecord;
      return managed.initialTransactionRid;
    }
    return predecessor.anchor?.transactionRid ?? null;
  }

  function monotonicTimestamp(
    scopeHead: FoundryDatasetScopeHeadNode | null,
    candidateIso: string,
  ): { createdTime: string; monotonicMs: number } {
    const prevMs = scopeHead?.lastCreatedMs;
    const parsedMs = Date.parse(candidateIso);
    if (!Number.isFinite(parsedMs)) {
      return { createdTime: candidateIso, monotonicMs: prevMs ?? resolveNowMs(now) };
    }
    const monotonicMs = prevMs !== undefined && parsedMs <= prevMs ? prevMs + 1 : parsedMs;
    const createdTime = monotonicMs === parsedMs ? candidateIso : new Date(monotonicMs).toISOString();
    return { createdTime, monotonicMs };
  }

  return {
    getByName(scopeKey: string) {
      const getSchemaImpl = async (view: string, versionId?: string): Promise<DatasetSchemaRecord | null> => {
        const { scopeHead } = await loadDatasetScope(scopeKey);
        if (!scopeHead) return null;
        const version = versionId ?? scopeHead.schemaLatestByView[view];
        if (!version) return null;
        const schemaCid = scopeHead.schemaByViewVersion[schemaVersionKey(view, version)];
        if (!schemaCid) return null;
        const node = await getVerifiedFoundryNode<FoundryDatasetSchemaVersionNode>(
          store,
          schemaCid,
          FOUNDRY_DATASET_SCHEMA_VERSION_SCHEMA,
        );
        return { versionId: node.versionId, envelope: node.envelope };
      };

      const putSchemaImpl = async (
        view: string,
        record: DatasetSchemaRecord,
        expectedHead?: DatasetSchemaHead,
      ): Promise<'conflict' | 'stored'> => {
        assertAyatoriHeadCasCapable(headCas);
        for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
          const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
          if (expectedHead) {
            const branchHead = await resolveBranchHeadNode(scopeHead, expectedHead.branch);
            const currentRid = branchHead?.node.headTransactionRid ?? expectedHead.originalTransactionRid;
            if (currentRid !== expectedHead.transactionRid) return 'conflict';
          }

          const prevVersionId = scopeHead?.schemaLatestByView[view];
          const prevSchemaCid = prevVersionId
            ? (scopeHead?.schemaByViewVersion[schemaVersionKey(view, prevVersionId)] ?? null)
            : null;
          const prevSchemaNode = prevSchemaCid
            ? await getVerifiedFoundryNode<FoundryDatasetSchemaVersionNode>(
                store,
                prevSchemaCid,
                FOUNDRY_DATASET_SCHEMA_VERSION_SCHEMA,
              )
            : null;

          const nowIso = new Date(resolveNowMs(now)).toISOString();
          const schemaBlock = encodeDatasetSchemaVersionBlock({
            scopeKey,
            view,
            versionId: record.versionId,
            envelope: record.envelope,
            ...(expectedHead ? { branch: expectedHead.branch, transactionRid: expectedHead.transactionRid } : {}),
            parentCid: prevSchemaCid,
            epoch: (prevSchemaNode?.epoch ?? 0) + 1,
            recordedAt: nowIso,
          });
          await store.put(schemaBlock.cid, schemaBlock.raw);

          const nextScopeBlock = encodeDatasetScopeHeadBlock({
            scopeKey,
            openByBranch: { ...(scopeHead?.openByBranch ?? {}) },
            headByBranch: { ...(scopeHead?.headByBranch ?? {}) },
            transactionByRid: { ...(scopeHead?.transactionByRid ?? {}) },
            publishedByRid: { ...(scopeHead?.publishedByRid ?? {}) },
            schemaLatestByView: {
              ...(scopeHead?.schemaLatestByView ?? {}),
              [view]: record.versionId,
            },
            schemaByViewVersion: {
              ...(scopeHead?.schemaByViewVersion ?? {}),
              [schemaVersionKey(view, record.versionId)]: schemaBlock.cid,
            },
            ...preserveDatasetExtras(scopeHead),
            parentCid: headRec?.headCid ?? null,
            epoch: (scopeHead?.epoch ?? 0) + 1,
            updatedAt: nowIso,
          });
          await store.put(nextScopeBlock.cid, nextScopeBlock.raw);

          const cas = await headCas.compareAndSet(
            scopeKey,
            headRec?.headCid ?? null,
            nextScopeBlock.cid,
            headRec,
          );
          if (cas.ok) return 'stored';
        }
        return 'conflict';
      };

      return {
        getDatasetSchema: getSchemaImpl,
        getSchema: getSchemaImpl,
        putDatasetSchema: putSchemaImpl,
        putSchema: putSchemaImpl,

        async createDataset(record: ManagedDatasetRecord): Promise<'created' | 'exists'> {
          assertAyatoriHeadCasCapable(headCas);
          const nKey = datasetNameKey(record.parentFolderRid, record.name);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
            if (scopeHead?.datasetRidByName?.[nKey] !== undefined) return 'exists';
            if (scopeHead?.datasetsByRid?.[record.rid] !== undefined) throw new Error('Duplicate Dataset RID');
            const nowIso = new Date(resolveNowMs(now)).toISOString();
            const nextScopeBlock = encodeDatasetScopeHeadBlock({
              scopeKey,
              openByBranch: { ...(scopeHead?.openByBranch ?? {}) },
              headByBranch: { ...(scopeHead?.headByBranch ?? {}) },
              transactionByRid: { ...(scopeHead?.transactionByRid ?? {}) },
              publishedByRid: { ...(scopeHead?.publishedByRid ?? {}) },
              schemaLatestByView: { ...(scopeHead?.schemaLatestByView ?? {}) },
              schemaByViewVersion: { ...(scopeHead?.schemaByViewVersion ?? {}) },
              ...preserveDatasetExtras(scopeHead, {
                datasetsByRid: { ...(scopeHead?.datasetsByRid ?? {}), [record.rid]: JSON.stringify(record) },
                datasetRidByName: { ...(scopeHead?.datasetRidByName ?? {}), [nKey]: record.rid },
              }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);
            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return 'created';
          }
          throw new SnapshotV2Error(':ayatori.foundry/cas-retries-exhausted', `CAS retries exhausted creating dataset`);
        },

        async getDataset(rid: string): Promise<ManagedDatasetRecord | null> {
          const { scopeHead } = await loadDatasetScope(scopeKey);
          const raw = scopeHead?.datasetsByRid?.[rid];
          return raw ? (JSON.parse(raw) as ManagedDatasetRecord) : null;
        },

        async createViewBranch(record: ManagedViewBranchRecord): Promise<'created' | 'exists'> {
          assertAyatoriHeadCasCapable(headCas);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
            if (scopeHead?.viewBranchesByName?.[record.branch] !== undefined) return 'exists';
            const nowIso = new Date(resolveNowMs(now)).toISOString();
            const nextScopeBlock = encodeDatasetScopeHeadBlock({
              scopeKey,
              openByBranch: { ...(scopeHead?.openByBranch ?? {}) },
              headByBranch: { ...(scopeHead?.headByBranch ?? {}) },
              transactionByRid: { ...(scopeHead?.transactionByRid ?? {}) },
              publishedByRid: { ...(scopeHead?.publishedByRid ?? {}) },
              schemaLatestByView: { ...(scopeHead?.schemaLatestByView ?? {}) },
              schemaByViewVersion: { ...(scopeHead?.schemaByViewVersion ?? {}) },
              ...preserveDatasetExtras(scopeHead, {
                viewBranchesByName: {
                  ...(scopeHead?.viewBranchesByName ?? {}),
                  [record.branch]: JSON.stringify(record),
                },
              }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);
            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return 'created';
          }
          throw new SnapshotV2Error(':ayatori.foundry/cas-retries-exhausted', `CAS retries exhausted creating view branch`);
        },

        async getViewBranch(branch: string): Promise<ManagedViewBranchRecord | null> {
          const { scopeHead } = await loadDatasetScope(scopeKey);
          const raw = scopeHead?.viewBranchesByName?.[branch];
          return raw ? (JSON.parse(raw) as ManagedViewBranchRecord) : null;
        },

        async putViewBranch(record: ManagedViewBranchRecord): Promise<'stored'> {
          assertAyatoriHeadCasCapable(headCas);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
            const nowIso = new Date(resolveNowMs(now)).toISOString();
            const nextScopeBlock = encodeDatasetScopeHeadBlock({
              scopeKey,
              openByBranch: { ...(scopeHead?.openByBranch ?? {}) },
              headByBranch: { ...(scopeHead?.headByBranch ?? {}) },
              transactionByRid: { ...(scopeHead?.transactionByRid ?? {}) },
              publishedByRid: { ...(scopeHead?.publishedByRid ?? {}) },
              schemaLatestByView: { ...(scopeHead?.schemaLatestByView ?? {}) },
              schemaByViewVersion: { ...(scopeHead?.schemaByViewVersion ?? {}) },
              ...preserveDatasetExtras(scopeHead, {
                viewBranchesByName: {
                  ...(scopeHead?.viewBranchesByName ?? {}),
                  [record.branch]: JSON.stringify(record),
                },
              }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);
            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return 'stored';
          }
          throw new SnapshotV2Error(':ayatori.foundry/cas-retries-exhausted', `CAS retries exhausted storing view branch`);
        },

        async addViewPrimaryKey(
          branch: string,
          primaryKey: FoundryViewPrimaryKeyWire,
        ): Promise<ManagedViewBranchRecord | 'missing' | 'exists' | 'no_backing'> {
          assertAyatoriHeadCasCapable(headCas);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
            const raw = scopeHead?.viewBranchesByName?.[branch];
            if (!raw) return 'missing';
            const existing = JSON.parse(raw) as ManagedViewBranchRecord;
            if (existing.primaryKey !== undefined) return 'exists';
            if (existing.backingDatasets.length === 0) return 'no_backing';
            const updated: ManagedViewBranchRecord = { ...existing, primaryKey };
            const nowIso = new Date(resolveNowMs(now)).toISOString();
            const nextScopeBlock = encodeDatasetScopeHeadBlock({
              scopeKey,
              openByBranch: { ...(scopeHead?.openByBranch ?? {}) },
              headByBranch: { ...(scopeHead?.headByBranch ?? {}) },
              transactionByRid: { ...(scopeHead?.transactionByRid ?? {}) },
              publishedByRid: { ...(scopeHead?.publishedByRid ?? {}) },
              schemaLatestByView: { ...(scopeHead?.schemaLatestByView ?? {}) },
              schemaByViewVersion: { ...(scopeHead?.schemaByViewVersion ?? {}) },
              ...preserveDatasetExtras(scopeHead, {
                viewBranchesByName: {
                  ...(scopeHead?.viewBranchesByName ?? {}),
                  [branch]: JSON.stringify(updated),
                },
              }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);
            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return updated;
          }
          throw new SnapshotV2Error(':ayatori.foundry/cas-retries-exhausted', `CAS retries exhausted adding view PK`);
        },

        async createBranch(
          branch: ManagedBranchRecord,
          existingStaticBranches: string[],
        ): Promise<'created' | 'exists'> {
          assertAyatoriHeadCasCapable(headCas);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
            const existing = scopeHead?.branchesByName?.[branch.name];
            const deleted = scopeHead?.deletedBranches?.includes(branch.name) ?? false;
            if (existing || (existingStaticBranches.includes(branch.name) && !deleted)) {
              return 'exists';
            }
            const nextDeleted = (scopeHead?.deletedBranches ?? []).filter(name => name !== branch.name);
            const nextHeads = { ...(scopeHead?.headByBranch ?? {}) };
            delete nextHeads[branch.name];
            const nowIso = new Date(resolveNowMs(now)).toISOString();
            const nextScopeBlock = encodeDatasetScopeHeadBlock({
              scopeKey,
              openByBranch: { ...(scopeHead?.openByBranch ?? {}) },
              headByBranch: nextHeads,
              transactionByRid: { ...(scopeHead?.transactionByRid ?? {}) },
              publishedByRid: { ...(scopeHead?.publishedByRid ?? {}) },
              schemaLatestByView: { ...(scopeHead?.schemaLatestByView ?? {}) },
              schemaByViewVersion: { ...(scopeHead?.schemaByViewVersion ?? {}) },
              ...preserveDatasetExtras(scopeHead, {
                branchesByName: { ...(scopeHead?.branchesByName ?? {}), [branch.name]: JSON.stringify(branch) },
                deletedBranches: nextDeleted,
              }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);
            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return 'created';
          }
          throw new SnapshotV2Error(':ayatori.foundry/cas-retries-exhausted', `CAS retries exhausted creating branch`);
        },

        async deleteBranch(
          name: string,
          existingStaticBranches: string[],
        ): Promise<'deleted' | 'missing' | 'open'> {
          assertAyatoriHeadCasCapable(headCas);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
            const existing = scopeHead?.branchesByName?.[name];
            const deleted = scopeHead?.deletedBranches?.includes(name) ?? false;
            const isStatic = existingStaticBranches.includes(name);
            if (!existing && (!isStatic || deleted)) return 'missing';
            if (scopeHead?.openByBranch[name] !== undefined) return 'open';

            const nextBranches = { ...(scopeHead?.branchesByName ?? {}) };
            delete nextBranches[name];
            const nextHeads = { ...(scopeHead?.headByBranch ?? {}) };
            delete nextHeads[name];
            const nextDeleted = isStatic
              ? [...new Set([...(scopeHead?.deletedBranches ?? []), name])].sort()
              : [...(scopeHead?.deletedBranches ?? [])];

            const nowIso = new Date(resolveNowMs(now)).toISOString();
            const nextScopeBlock = encodeDatasetScopeHeadBlock({
              scopeKey,
              openByBranch: { ...(scopeHead?.openByBranch ?? {}) },
              headByBranch: nextHeads,
              transactionByRid: { ...(scopeHead?.transactionByRid ?? {}) },
              publishedByRid: { ...(scopeHead?.publishedByRid ?? {}) },
              schemaLatestByView: { ...(scopeHead?.schemaLatestByView ?? {}) },
              schemaByViewVersion: { ...(scopeHead?.schemaByViewVersion ?? {}) },
              ...preserveDatasetExtras(scopeHead, {
                branchesByName: nextBranches,
                deletedBranches: nextDeleted,
              }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);
            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return 'deleted';
          }
          throw new SnapshotV2Error(':ayatori.foundry/cas-retries-exhausted', `CAS retries exhausted deleting branch`);
        },

        async getOpsMetadata(): Promise<DatasetOpsMetadata | null> {
          const { scopeHead } = await loadDatasetScope(scopeKey);
          return scopeHead?.opsMetadataJson ? (JSON.parse(scopeHead.opsMetadataJson) as DatasetOpsMetadata) : null;
        },

        async putOpsMetadata(ops: DatasetOpsMetadata, defaultBranch = 'master'): Promise<'stored'> {
          assertAyatoriHeadCasCapable(headCas);
          const validated = validateDatasetOpsMetadata(ops, defaultBranch);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
            const existing = scopeHead?.opsMetadataJson
              ? (JSON.parse(scopeHead.opsMetadataJson) as DatasetOpsMetadata)
              : undefined;
            const merged = mergeDatasetOpsMetadata(existing, validated);
            if (!merged) return 'stored';
            const nowIso = new Date(resolveNowMs(now)).toISOString();
            const nextScopeBlock = encodeDatasetScopeHeadBlock({
              scopeKey,
              openByBranch: { ...(scopeHead?.openByBranch ?? {}) },
              headByBranch: { ...(scopeHead?.headByBranch ?? {}) },
              transactionByRid: { ...(scopeHead?.transactionByRid ?? {}) },
              publishedByRid: { ...(scopeHead?.publishedByRid ?? {}) },
              schemaLatestByView: { ...(scopeHead?.schemaLatestByView ?? {}) },
              schemaByViewVersion: { ...(scopeHead?.schemaByViewVersion ?? {}) },
              ...preserveDatasetExtras(scopeHead, { opsMetadataJson: JSON.stringify(merged) }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);
            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return 'stored';
          }
          throw new SnapshotV2Error(':ayatori.foundry/cas-retries-exhausted', `CAS retries exhausted storing ops`);
        },

        async getTransaction(rid: string, owner: string): Promise<DatasetTransactionRecord | null> {
          if (typeof owner !== 'string') return null;
          const { scopeHead } = await loadDatasetScope(scopeKey);
          const txCid = scopeHead?.transactionByRid[rid];
          if (!txCid) return null;
          const node = await getVerifiedFoundryNode<FoundryDatasetTransactionNode>(
            store,
            txCid,
            FOUNDRY_DATASET_TRANSACTION_SCHEMA,
          );
          return node.owner === owner ? toTransactionRecord(node) : null;
        },

        async getHead(branch: string): Promise<string | null> {
          const { scopeHead } = await loadDatasetScope(scopeKey);
          const branchHead = await resolveBranchHeadNode(scopeHead, branch);
          return branchHead?.node.headTransactionRid ?? null;
        },

        async getPublished(rid: string): Promise<PublishedDatasetTransaction | null> {
          const { scopeHead } = await loadDatasetScope(scopeKey);
          const headCid = scopeHead?.publishedByRid[rid];
          if (!headCid) return null;
          const headNode = await getVerifiedFoundryNode<FoundryDatasetBranchHeadNode>(
            store,
            headCid,
            FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA,
          );
          const txNode = await getVerifiedFoundryNode<FoundryDatasetTransactionNode>(
            store,
            headNode.transactionCid,
            FOUNDRY_DATASET_TRANSACTION_SCHEMA,
          );
          return toPublishedTransaction(headNode, txNode);
        },

        async published() {
          const { scopeHead } = await loadDatasetScope(scopeKey);
          if (!scopeHead) {
            return workerContract
              ? { heads: [], transactions: [], branches: [], deletedBranches: [], ops: null }
              : { heads: [], transactions: [] };
          }

          const heads: [string, string][] = [];
          for (const branch of Object.keys(scopeHead.headByBranch).sort()) {
            const headNode = await getVerifiedFoundryNode<FoundryDatasetBranchHeadNode>(
              store,
              scopeHead.headByBranch[branch],
              FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA,
            );
            heads.push([branch, headNode.headTransactionRid]);
          }

          const transactions: PublishedDatasetTransaction[] = [];
          for (const rid of Object.keys(scopeHead.publishedByRid).sort()) {
            const headNode = await getVerifiedFoundryNode<FoundryDatasetBranchHeadNode>(
              store,
              scopeHead.publishedByRid[rid],
              FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA,
            );
            const txNode = await getVerifiedFoundryNode<FoundryDatasetTransactionNode>(
              store,
              headNode.transactionCid,
              FOUNDRY_DATASET_TRANSACTION_SCHEMA,
            );
            transactions.push(toPublishedTransaction(headNode, txNode));
          }

          if (!workerContract) {
            return { heads, transactions };
          }

          const branches: ManagedBranchRecord[] = Object.keys(scopeHead.branchesByName ?? {})
            .sort()
            .map(name => JSON.parse(scopeHead.branchesByName![name]) as ManagedBranchRecord);
          const deletedBranches = [...(scopeHead.deletedBranches ?? [])];
          const ops = scopeHead.opsMetadataJson ? (JSON.parse(scopeHead.opsMetadataJson) as DatasetOpsMetadata) : null;

          return { heads, transactions, branches, deletedBranches, ops };
        },

        async create(
          record: DatasetTransactionRecord & { transaction: OpenTransaction; predecessor: DatasetPredecessor },
        ) {
          assertAyatoriHeadCasCapable(headCas);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
            if (scopeHead?.deletedBranches?.includes(record.branch)) return 'conflict' as const;
            if (scopeHead?.openByBranch[record.branch] !== undefined) return 'open' as const;
            if (scopeHead?.transactionByRid[record.transaction.rid] !== undefined) {
              throw new Error('Duplicate Dataset transaction RID');
            }
            if ((await currentBranchHead(scopeHead, record.branch, record.predecessor)) !== record.predecessor.parentTransactionRid) {
              return 'conflict' as const;
            }

            const { createdTime, monotonicMs } = monotonicTimestamp(scopeHead, record.transaction.createdTime);
            const transaction: OpenTransaction = { ...record.transaction, createdTime };
            const nowIso = new Date(resolveNowMs(now)).toISOString();
            const txBlock = encodeDatasetTransactionBlock({
              scopeKey,
              branch: record.branch,
              owner: record.owner,
              transactionRid: transaction.rid,
              transactionType: transaction.transactionType,
              status: 'OPEN',
              createdTime: transaction.createdTime,
              predecessor: record.predecessor,
              ...(record.draft !== undefined ? { draft: record.draft } : {}),
              parentCid: null,
              epoch: 1,
              recordedAt: nowIso,
            });
            await store.put(txBlock.cid, txBlock.raw);

            const nextScopeBlock = encodeDatasetScopeHeadBlock({
              scopeKey,
              openByBranch: {
                ...(scopeHead?.openByBranch ?? {}),
                [record.branch]: transaction.rid,
              },
              headByBranch: { ...(scopeHead?.headByBranch ?? {}) },
              transactionByRid: {
                ...(scopeHead?.transactionByRid ?? {}),
                [transaction.rid]: txBlock.cid,
              },
              publishedByRid: { ...(scopeHead?.publishedByRid ?? {}) },
              schemaLatestByView: { ...(scopeHead?.schemaLatestByView ?? {}) },
              schemaByViewVersion: { ...(scopeHead?.schemaByViewVersion ?? {}) },
              ...preserveDatasetExtras(scopeHead, { lastCreatedMs: monotonicMs }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: nowIso,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);

            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return workerContract ? transaction : ('created' as const);
          }
          return 'conflict' as const;
        },

        async save(
          rid: string,
          owner: string,
          expectedDraft: string | null,
          draft: DatasetDraft,
          committedAt?: string,
        ): Promise<ClosedTransaction | null | ClosedTransaction['status'] | 'conflict' | 'staged'> {
          assertAyatoriHeadCasCapable(headCas);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
            const txCid = scopeHead?.transactionByRid[rid];
            if (!txCid) return null;
            const txNode = await getVerifiedFoundryNode<FoundryDatasetTransactionNode>(
              store,
              txCid,
              FOUNDRY_DATASET_TRANSACTION_SCHEMA,
            );
            if (txNode.owner !== owner) return null;
            if (txNode.status !== 'OPEN') return txNode.status;
            if (scopeHead!.openByBranch[txNode.branch] !== rid) {
              throw new Error('Inconsistent Dataset transaction lock');
            }

            if (
              (txNode.draft?.basisCid ?? null) !== expectedDraft ||
              (txNode.predecessor && !samePredecessor(txNode.predecessor, draft)) ||
              (await currentBranchHead(scopeHead, txNode.branch, draft)) !== draft.parentTransactionRid
            ) {
              return 'conflict';
            }

            const nowIso = new Date(resolveNowMs(now)).toISOString();

            if (committedAt === undefined) {
              const { anchor, table, parentTransactionRid } = draft;
              const stagedTxBlock = encodeDatasetTransactionBlock({
                scopeKey,
                branch: txNode.branch,
                owner: txNode.owner,
                transactionRid: rid,
                transactionType: txNode.transactionType,
                status: 'OPEN',
                createdTime: txNode.createdTime,
                predecessor: {
                  anchor,
                  ...(table !== undefined ? { table } : {}),
                  parentTransactionRid,
                },
                draft,
                parentCid: txCid,
                epoch: txNode.epoch + 1,
                recordedAt: nowIso,
              });
              await store.put(stagedTxBlock.cid, stagedTxBlock.raw);

              const nextScopeBlock = encodeDatasetScopeHeadBlock({
                scopeKey,
                openByBranch: { ...scopeHead!.openByBranch },
                headByBranch: { ...scopeHead!.headByBranch },
                transactionByRid: { ...scopeHead!.transactionByRid, [rid]: stagedTxBlock.cid },
                publishedByRid: { ...scopeHead!.publishedByRid },
                schemaLatestByView: { ...scopeHead!.schemaLatestByView },
                schemaByViewVersion: { ...scopeHead!.schemaByViewVersion },
                ...preserveDatasetExtras(scopeHead),
                parentCid: headRec?.headCid ?? null,
                epoch: scopeHead!.epoch + 1,
                updatedAt: nowIso,
              });
              await store.put(nextScopeBlock.cid, nextScopeBlock.raw);

              const cas = await headCas.compareAndSet(
                scopeKey,
                headRec?.headCid ?? null,
                nextScopeBlock.cid,
                headRec,
              );
              if (cas.ok) return 'staged';
              continue;
            }

            if (expectedDraft !== null && draft.basisCid !== expectedDraft) {
              throw new Error('Inconsistent Dataset commit CAR');
            }

            const finalCloseTime = closeTime(txNode.createdTime, committedAt);
            const closedTx: ClosedTransaction = {
              rid,
              transactionType: txNode.transactionType,
              status: 'COMMITTED',
              createdTime: txNode.createdTime,
              closedTime: finalCloseTime,
            };

            const committedTxBlock = encodeDatasetTransactionBlock({
              scopeKey,
              branch: txNode.branch,
              owner,
              transactionRid: rid,
              transactionType: txNode.transactionType,
              status: 'COMMITTED',
              createdTime: txNode.createdTime,
              closedTime: finalCloseTime,
              parentCid: txCid,
              epoch: txNode.epoch + 1,
              recordedAt: finalCloseTime,
            });
            await store.put(committedTxBlock.cid, committedTxBlock.raw);

            const branchHead = await resolveBranchHeadNode(scopeHead, txNode.branch);
            const branchHeadBlock = encodeDatasetBranchHeadBlock({
              scopeKey,
              branch: txNode.branch,
              headTransactionRid: rid,
              transactionCid: committedTxBlock.cid,
              basisCid: draft.basisCid,
              anchor: draft.anchor,
              ...(draft.table !== undefined ? { table: draft.table } : {}),
              parentTransactionRid: draft.parentTransactionRid,
              parentCid: branchHead?.cid ?? null,
              epoch: (branchHead?.node.epoch ?? 0) + 1,
              committedAt: finalCloseTime,
            });
            await store.put(branchHeadBlock.cid, branchHeadBlock.raw);

            const nextOpen = { ...scopeHead!.openByBranch };
            delete nextOpen[txNode.branch];

            const nextScopeBlock = encodeDatasetScopeHeadBlock({
              scopeKey,
              openByBranch: nextOpen,
              headByBranch: { ...scopeHead!.headByBranch, [txNode.branch]: branchHeadBlock.cid },
              transactionByRid: { ...scopeHead!.transactionByRid, [rid]: committedTxBlock.cid },
              publishedByRid: { ...scopeHead!.publishedByRid, [rid]: branchHeadBlock.cid },
              schemaLatestByView: { ...scopeHead!.schemaLatestByView },
              schemaByViewVersion: { ...scopeHead!.schemaByViewVersion },
              ...preserveDatasetExtras(scopeHead),
              parentCid: headRec?.headCid ?? null,
              epoch: scopeHead!.epoch + 1,
              updatedAt: finalCloseTime,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);

            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return closedTx;
          }
          return 'conflict';
        },

        async publishImplicit(
          branch: string,
          owner: string,
          transaction: ClosedTransaction,
          draft: DatasetDraft,
        ): Promise<'open' | 'conflict' | 'committed'> {
          assertAyatoriHeadCasCapable(headCas);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
            if (scopeHead?.deletedBranches?.includes(branch)) return 'conflict';
            if (scopeHead?.openByBranch[branch] !== undefined) return 'open';
            if (scopeHead?.transactionByRid[transaction.rid] !== undefined || transaction.status !== 'COMMITTED') {
              throw new Error('Invalid implicit Dataset transaction');
            }
            if ((await currentBranchHead(scopeHead, branch, draft)) !== draft.parentTransactionRid) {
              return 'conflict';
            }

            const { createdTime, monotonicMs } = monotonicTimestamp(scopeHead, transaction.createdTime);
            const finalCloseTime = closeTime(createdTime, transaction.closedTime);
            const committedTxBlock = encodeDatasetTransactionBlock({
              scopeKey,
              branch,
              owner,
              transactionRid: transaction.rid,
              transactionType: transaction.transactionType,
              status: 'COMMITTED',
              createdTime,
              closedTime: finalCloseTime,
              parentCid: null,
              epoch: 1,
              recordedAt: finalCloseTime,
            });
            await store.put(committedTxBlock.cid, committedTxBlock.raw);

            const branchHead = await resolveBranchHeadNode(scopeHead, branch);
            const branchHeadBlock = encodeDatasetBranchHeadBlock({
              scopeKey,
              branch,
              headTransactionRid: transaction.rid,
              transactionCid: committedTxBlock.cid,
              basisCid: draft.basisCid,
              anchor: draft.anchor,
              ...(draft.table !== undefined ? { table: draft.table } : {}),
              parentTransactionRid: draft.parentTransactionRid,
              parentCid: branchHead?.cid ?? null,
              epoch: (branchHead?.node.epoch ?? 0) + 1,
              committedAt: finalCloseTime,
            });
            await store.put(branchHeadBlock.cid, branchHeadBlock.raw);

            const nextScopeBlock = encodeDatasetScopeHeadBlock({
              scopeKey,
              openByBranch: { ...(scopeHead?.openByBranch ?? {}) },
              headByBranch: { ...(scopeHead?.headByBranch ?? {}), [branch]: branchHeadBlock.cid },
              transactionByRid: { ...(scopeHead?.transactionByRid ?? {}), [transaction.rid]: committedTxBlock.cid },
              publishedByRid: { ...(scopeHead?.publishedByRid ?? {}), [transaction.rid]: branchHeadBlock.cid },
              schemaLatestByView: { ...(scopeHead?.schemaLatestByView ?? {}) },
              schemaByViewVersion: { ...(scopeHead?.schemaByViewVersion ?? {}) },
              ...preserveDatasetExtras(scopeHead, { lastCreatedMs: monotonicMs }),
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: finalCloseTime,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);

            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return 'committed';
          }
          return 'conflict';
        },

        async abort(
          rid: string,
          owner: string,
          closedTime: string,
        ): Promise<ClosedTransaction | null | ClosedTransaction['status']> {
          assertAyatoriHeadCasCapable(headCas);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
            const txCid = scopeHead?.transactionByRid[rid];
            if (!txCid) return null;
            const txNode = await getVerifiedFoundryNode<FoundryDatasetTransactionNode>(
              store,
              txCid,
              FOUNDRY_DATASET_TRANSACTION_SCHEMA,
            );
            if (txNode.owner !== owner) return null;
            if (txNode.status !== 'OPEN') return txNode.status;
            if (scopeHead!.openByBranch[txNode.branch] !== rid) {
              throw new Error('Inconsistent Dataset transaction lock');
            }

            const finalCloseTime = closeTime(txNode.createdTime, closedTime);
            const abortedTx: ClosedTransaction = {
              rid,
              transactionType: txNode.transactionType,
              status: 'ABORTED',
              createdTime: txNode.createdTime,
              closedTime: finalCloseTime,
            };

            const abortedTxBlock = encodeDatasetTransactionBlock({
              scopeKey,
              branch: txNode.branch,
              owner,
              transactionRid: rid,
              transactionType: txNode.transactionType,
              status: 'ABORTED',
              createdTime: txNode.createdTime,
              closedTime: finalCloseTime,
              parentCid: txCid,
              epoch: txNode.epoch + 1,
              recordedAt: finalCloseTime,
            });
            await store.put(abortedTxBlock.cid, abortedTxBlock.raw);

            const nextOpen = { ...scopeHead!.openByBranch };
            delete nextOpen[txNode.branch];

            const nextScopeBlock = encodeDatasetScopeHeadBlock({
              scopeKey,
              openByBranch: nextOpen,
              headByBranch: { ...scopeHead!.headByBranch },
              transactionByRid: { ...scopeHead!.transactionByRid, [rid]: abortedTxBlock.cid },
              publishedByRid: { ...scopeHead!.publishedByRid },
              schemaLatestByView: { ...scopeHead!.schemaLatestByView },
              schemaByViewVersion: { ...scopeHead!.schemaByViewVersion },
              ...preserveDatasetExtras(scopeHead),
              parentCid: headRec?.headCid ?? null,
              epoch: scopeHead!.epoch + 1,
              updatedAt: finalCloseTime,
            });
            await store.put(nextScopeBlock.cid, nextScopeBlock.raw);

            const cas = await headCas.compareAndSet(
              scopeKey,
              headRec?.headCid ?? null,
              nextScopeBlock.cid,
              headRec,
            );
            if (cas.ok) return abortedTx;
          }
          throw new SnapshotV2Error(':ayatori.foundry/cas-retries-exhausted', `CAS retries exhausted aborting ${rid}`);
        },

        async getCommitHistoryCids(branch: string): Promise<string[]> {
          const { scopeHead } = await loadDatasetScope(scopeKey);
          const headCid = scopeHead?.headByBranch[branch];
          if (!headCid) return [];

          const history: string[] = [];
          const seen = new Set<string>();
          let cursor: string | null = headCid;

          while (cursor && !seen.has(cursor)) {
            seen.add(cursor);
            history.push(cursor);
            const node = await getVerifiedFoundryNode<FoundryDatasetBranchHeadNode>(
              store,
              cursor,
              FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA,
            );
            cursor = node.parentCid;
          }
          return history;
        },

        async packBranchHistoryCarV2(branch: string): Promise<PackedCarV2> {
          const { scopeHead } = await loadDatasetScope(scopeKey);
          const headCid = scopeHead?.headByBranch[branch];
          if (!headCid) {
            throw new SnapshotV2Error(
              ':ayatori.foundry/empty-history',
              `no commits recorded on branch "${branch}" for scope ${scopeKey}`,
            );
          }
          return exportFoundryDagToCarV2(store, [headCid]);
        },

        async packScopeCarV2(): Promise<PackedCarV2> {
          const headRec = await headCas.get(scopeKey);
          if (!headRec) {
            throw new SnapshotV2Error(
              ':ayatori.foundry/empty-history',
              `no dataset history recorded for scope ${scopeKey}`,
            );
          }
          return exportFoundryDagToCarV2(store, [headRec.headCid]);
        },

        async materialize(visibleFn?: DatomVisibleFn): Promise<MaterializeFoundryResult> {
          const headRec = await headCas.get(scopeKey);
          if (!headRec) return emptyMaterialization();
          return materializeFoundryDatoms(store, [headRec.headCid], visibleFn);
        },
      };
    },
  };
}

export function createAyatoriDatasetRevisions(
  options: AyatoriRevisionCoordinatorOptions,
): AyatoriDatasetRevisions {
  return buildDatasetRevisionsInternal(options, false) as AyatoriDatasetRevisions;
}

export function createAyatoriWorkerDatasetRevisions(
  options: AyatoriRevisionCoordinatorOptions,
): AyatoriWorkerDatasetRevisions {
  return buildDatasetRevisionsInternal(options, true) as AyatoriWorkerDatasetRevisions;
}

// ── Worker Env Resolver (Zero-DO IPLD × Ayatori over Backblaze B2) ───────────

const B2_EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const B2_AYATORI_TIMEOUT_MS = 30_000;
const DEFAULT_FETCH_IMPL: typeof fetch = (input, init) => fetch(input, init);

export interface WorkerAyatoriB2Store {
  getAyatoriObject(key: string): Promise<Response>;
  headAyatoriObject?(key: string): Promise<Response>;
  putAyatoriObject(
    key: string,
    bytes: Uint8Array,
    options?: B2S3PutObjectOptions,
  ): Promise<Response>;
}

export interface FoundryCoordinatorEnv {
  FOUNDRY_AYATORI_ZERO_DO?: string;
  B2_ENDPOINT?: string;
  B2_BUCKET?: string;
  B2_KEY_ID?: string;
  B2_APP_KEY?: string;
  B2_PREFIX?: string;
  B2_REGION?: string;
  AYATORI_HEAD_CAS_PREFIX?: string;
  AYATORI_IPLD_BLOCK_PREFIX?: string;
  /** Optional test/harness-injected in-memory B2 store (zero external egress). */
  AYATORI_B2_STORE?: B2S3ObjectStore;
  FOUNDRY_SCENARIO_REVISIONS?: unknown;
  FOUNDRY_DATASET_REVISIONS?: unknown;
}

export interface ResolveFoundryCoordinatorsOptions {
  readonly now?: () => Date;
  readonly fetchImpl?: typeof fetch;
  readonly openStore?: () => WorkerAyatoriB2Store | null | undefined;
  readonly b2Store?: B2S3ObjectStore;
}

export interface ResolvedFoundryCoordinators {
  readonly mode: 'ayatori-ipld' | 'ayatori-ipld-unconfigured' | 'legacy-do';
  readonly scenarioRevisions: unknown;
  readonly datasetRevisions: unknown;
}

async function drainResponseBody(res: Response): Promise<void> {
  try {
    if (res.body) await res.body.cancel();
  } catch {
    // Ignore body cancellation errors on already-consumed/aborted responses.
  }
}

/** Adapt Yataverse's existing `worker/src/index.mts` `b2(env, deps)` store to `B2S3ObjectStore`. */
export function createB2S3ObjectStoreFromWorkerStore(store: WorkerAyatoriB2Store): B2S3ObjectStore {
  return {
    async getObject(key: string): Promise<B2S3GetObjectResult> {
      const res = await store.getAyatoriObject(key);
      const etag = res.headers.get('etag');
      if (res.status >= 200 && res.status < 300) {
        return { status: res.status, etag, bytes: new Uint8Array(await res.arrayBuffer()) };
      }
      await drainResponseBody(res);
      return { status: res.status, etag, bytes: new Uint8Array(0) };
    },
    async headObject(key: string): Promise<B2S3HeadObjectResult> {
      const res = store.headAyatoriObject
        ? await store.headAyatoriObject(key)
        : await store.getAyatoriObject(key);
      const etag = res.headers.get('etag');
      await drainResponseBody(res);
      return { status: res.status, etag };
    },
    async putObject(
      key: string,
      body: Uint8Array,
      options?: B2S3PutObjectOptions,
    ): Promise<B2S3PutObjectResult> {
      const res = await store.putAyatoriObject(key, body, options);
      const etag = res.headers.get('etag');
      await drainResponseBody(res);
      return { status: res.status, etag };
    },
  };
}

/**
 * Create a SigV4-signed Backblaze B2 S3-compatible object store directly from
 * Yataverse's canonical `B2_*` environment variables (`B2_ENDPOINT`, `B2_BUCKET`,
 * `B2_KEY_ID`, `B2_APP_KEY`, `B2_PREFIX`, `B2_REGION`). Returns `null` when
 * configuration is incomplete or invalid (fail-closed).
 */
export function createB2S3ObjectStoreFromEnv(
  env: FoundryCoordinatorEnv,
  options: { readonly fetchImpl?: typeof fetch; readonly now?: () => Date } = {},
): B2S3ObjectStore | null {
  if (!env.B2_ENDPOINT || !env.B2_BUCKET || !env.B2_KEY_ID || !env.B2_APP_KEY) return null;
  let endpoint: URL;
  try {
    endpoint = new URL(env.B2_ENDPOINT);
  } catch {
    return null;
  }
  if (endpoint.protocol !== 'https:' || endpoint.pathname !== '/') return null;
  const region = env.B2_REGION || regionFromEndpoint(env.B2_ENDPOINT);
  if (!region) return null;
  const prefix = env.B2_PREFIX ?? 'ipld/';
  const fetchImpl = options.fetchImpl ?? DEFAULT_FETCH_IMPL;
  const now = options.now ?? (() => new Date());
  const keyId = env.B2_KEY_ID;
  const secret = env.B2_APP_KEY;
  const bucket = env.B2_BUCKET;

  const objectUrl = (key: string): string => new URL(`/${bucket}/${prefix}${key}`, endpoint).toString();

  const call = (
    method: 'GET' | 'HEAD' | 'PUT',
    key: string,
    opts: { body?: Uint8Array; payloadHash?: string; headers?: Record<string, string> } = {},
  ): Promise<Response> => {
    const url = objectUrl(key);
    const signed = signV4({
      method,
      url,
      headers: opts.headers ?? {},
      payloadHash: opts.payloadHash ?? B2_EMPTY_SHA256,
      keyId,
      secret,
      region,
      now: now(),
    });
    return fetchImpl(url, {
      method,
      headers: signed,
      body: opts.body as BodyInit | undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(B2_AYATORI_TIMEOUT_MS),
    });
  };

  return {
    async getObject(key: string): Promise<B2S3GetObjectResult> {
      const res = await call('GET', key);
      const etag = res.headers.get('etag');
      if (res.status >= 200 && res.status < 300) {
        return { status: res.status, etag, bytes: new Uint8Array(await res.arrayBuffer()) };
      }
      await drainResponseBody(res);
      return { status: res.status, etag, bytes: new Uint8Array(0) };
    },
    async headObject(key: string): Promise<B2S3HeadObjectResult> {
      const res = await call('HEAD', key);
      const etag = res.headers.get('etag');
      await drainResponseBody(res);
      return { status: res.status, etag };
    },
    async putObject(
      key: string,
      body: Uint8Array,
      putOptions?: B2S3PutObjectOptions,
    ): Promise<B2S3PutObjectResult> {
      const headers: Record<string, string> = {
        'content-type': putOptions?.contentType ?? 'application/octet-stream',
      };
      if (putOptions?.ifNoneMatch !== undefined) headers['if-none-match'] = putOptions.ifNoneMatch;
      if (putOptions?.ifMatch !== undefined) headers['if-match'] = putOptions.ifMatch;
      const res = await call('PUT', key, {
        body,
        payloadHash: sha256Hex(body),
        headers,
      });
      const etag = res.headers.get('etag');
      await drainResponseBody(res);
      return { status: res.status, etag };
    },
  };
}

function normalizePrefix(prefix: string | undefined, fallback: string): string {
  const raw = prefix?.trim();
  if (!raw) return fallback;
  return raw.endsWith('/') ? raw : `${raw}/`;
}

export function resolveFoundryCoordinators(
  env: FoundryCoordinatorEnv,
  optionsOrNow?: ResolveFoundryCoordinatorsOptions | (() => Date),
): ResolvedFoundryCoordinators {
  const options: ResolveFoundryCoordinatorsOptions =
    typeof optionsOrNow === 'function' ? { now: optionsOrNow } : (optionsOrNow ?? {});
  const now = options.now ?? (() => new Date());

  if (env.FOUNDRY_AYATORI_ZERO_DO === 'false') {
    return {
      mode: 'legacy-do',
      scenarioRevisions: env.FOUNDRY_SCENARIO_REVISIONS,
      datasetRevisions: env.FOUNDRY_DATASET_REVISIONS,
    };
  }

  const explicitStore = options.b2Store ?? env.AYATORI_B2_STORE;
  const wantsZeroDo = env.FOUNDRY_AYATORI_ZERO_DO === 'true' || explicitStore !== undefined;

  if (wantsZeroDo) {
    let b2Store: B2S3ObjectStore | null = explicitStore ?? null;
    if (!b2Store && options.openStore) {
      const workerStore = options.openStore();
      if (workerStore && typeof workerStore.getAyatoriObject === 'function' && typeof workerStore.putAyatoriObject === 'function') {
        b2Store = createB2S3ObjectStoreFromWorkerStore(workerStore);
      }
    }
    if (!b2Store) {
      b2Store = createB2S3ObjectStoreFromEnv(env, { fetchImpl: options.fetchImpl, now });
    }
    if (!b2Store) {
      return {
        mode: 'ayatori-ipld-unconfigured',
        scenarioRevisions: undefined,
        datasetRevisions: undefined,
      };
    }

    const blockPrefix = normalizePrefix(env.AYATORI_IPLD_BLOCK_PREFIX, 'foundry-ipld/');
    const headBase = normalizePrefix(env.AYATORI_HEAD_CAS_PREFIX, 'foundry-heads/');
    const blockStore = createB2IpldBlockStore(b2Store, { keyPrefix: blockPrefix });
    const scenarioHeadCas = createB2HeadCas(b2Store, { keyPrefix: `${headBase}scenario/` });
    const datasetHeadCas = createB2HeadCas(b2Store, { keyPrefix: `${headBase}dataset/` });
    return {
      mode: 'ayatori-ipld',
      scenarioRevisions: createAyatoriScenarioRevisions({ blockStore, headCas: scenarioHeadCas, now }),
      datasetRevisions: createAyatoriWorkerDatasetRevisions({ blockStore, headCas: datasetHeadCas, now }),
    };
  }

  return {
    mode: 'legacy-do',
    scenarioRevisions: env.FOUNDRY_SCENARIO_REVISIONS,
    datasetRevisions: env.FOUNDRY_DATASET_REVISIONS,
  };
}
