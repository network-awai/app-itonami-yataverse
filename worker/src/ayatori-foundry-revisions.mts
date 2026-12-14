// Drop-in zero-Durable-Object Foundry Scenario, Main Ontology Publication, and
// Dataset Transaction / Branch Head / Schema coordinators backed by verified
// IPLD DAG-CBOR commit chains, CARv2 (`0x0401`) archival packs, Ayatori datom
// materialization, and explicit capability-checked HeadCAS (`AWAI-4438`, ADR-0031 D1).
//
// Behavioral parity targets:
//   - `worker/src/foundry-scenario-revision-do.mts` (`FoundryScenarioRevision`)
//   - `worker/src/foundry-dataset-revision-do.mts` (`FoundryDatasetRevision`)
//
// Strictly ZERO `node:*` imports and ZERO `cloudflare:workers` runtime imports.

import type { Transaction } from '@osdk/foundry.datasets';
import {
  AyatoriFoundryIndex,
  FOUNDRY_DATASET_BRANCH_HEAD_SCHEMA,
  FOUNDRY_DATASET_SCHEMA_VERSION_SCHEMA,
  FOUNDRY_DATASET_SCOPE_HEAD_SCHEMA,
  FOUNDRY_DATASET_TRANSACTION_SCHEMA,
  FOUNDRY_PUBLICATION_REVISION_SCHEMA,
  FOUNDRY_SCENARIO_REVISION_SCHEMA,
  FOUNDRY_SCENARIO_SCOPE_HEAD_SCHEMA,
  assertAyatoriHeadCasCapable,
  createVerifiedBlockStore,
  encodeDatasetBranchHeadBlock,
  encodeDatasetSchemaVersionBlock,
  encodeDatasetScopeHeadBlock,
  encodeDatasetTransactionBlock,
  encodePublicationRevisionBlock,
  encodeScenarioRevisionBlock,
  encodeScenarioScopeHeadBlock,
  exportFoundryDagToCarV2,
  getVerifiedFoundryNode,
  materializeFoundryDatoms,
  type AyatoriHeadCasPort,
  type DatomVisibleFn,
  type FoundryDatasetBranchHeadNode,
  type FoundryDatasetSchemaVersionNode,
  type FoundryDatasetScopeHeadNode,
  type FoundryDatasetTransactionNode,
  type FoundryPublicationRevisionNode,
  type FoundryScenarioRevisionNode,
  type FoundryScenarioScopeHeadNode,
  type HeadCasRecord,
  type IpldBlockStore,
  type MaterializeFoundryResult,
} from '../../src/ayatori-foundry/index.mts';
import type { PackedCarV2 } from '../../src/snapshot-v2/carv2.mts';
import { SnapshotV2Error } from '../../src/snapshot-v2/codec.mts';
import type {
  DatasetPredecessor,
  DatasetSchemaHead,
  DatasetSchemaRecord,
  DatasetTransactionRecord,
  FoundryDatasetRevision,
  PublishedDatasetTransaction,
} from './foundry-dataset-revision-do.mts';
import type { MainPublicationState, PublicationRevision } from './foundry-publication.mts';
import type { ScenarioRevision, ScenarioRevisions } from './foundry-scenarios.mts';

/** Byte/char envelope caps matching `worker/src/foundry-scenarios.mts` (defined locally for zero `node:*` workerd bundling). */
export const WORKER_MAIN_ENVELOPE_CAP = 128 * 1024;
export const WORKER_PINNED_SCENARIO_ENVELOPE_CAP = 256 * 1024;

type OpenTransaction = Omit<Transaction, 'status' | 'closedTime'> & { status: 'OPEN' };
type ClosedTransaction = Omit<Transaction, 'status' | 'closedTime'> & {
  closedTime: string;
  status: 'ABORTED' | 'COMMITTED';
};
export type DatasetDraft = DatasetPredecessor & { basisCid: string };

export interface AyatoriRevisionCoordinatorOptions {
  readonly blockStore: IpldBlockStore;
  readonly headCas: AyatoriHeadCasPort;
  readonly now?: () => number | Date;
}

const MAX_CAS_RETRIES = 16;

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

// ── Scenario & Publication Zero-DO Coordinator ───────────────────────────────

export interface AyatoriScenarioScopeCoordinator {
  getRevision(): Promise<ScenarioRevision | null>;
  getMainState(): Promise<MainPublicationState>;
  compareAndSet(
    expected: string | null,
    next: ScenarioRevision,
    expectedPublication?: string | null,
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
        async getRevision(): Promise<ScenarioRevision | null> {
          const { revisionNode } = await loadScenarioScope(scopeKey);
          if (!revisionNode) return null;
          if (revisionNode.expiresAt !== null && revisionNode.expiresAt <= resolveNowMs(now)) {
            return null;
          }
          return toScenarioRevision(revisionNode);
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

        async compareAndSet(
          expected: string | null,
          next: ScenarioRevision,
          expectedPublication: string | null = null,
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

            const committedAt = new Date(nowMs).toISOString();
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
            if (cas.ok) return 'committed';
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
            if (cas.ok) return 'committed';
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

// ── Dataset Transaction, Branch Head & Schema Zero-DO Coordinator ────────────

function samePredecessor(left: DatasetPredecessor, right: DatasetPredecessor): boolean {
  return (
    left.parentTransactionRid === right.parentTransactionRid &&
    left.anchor.transactionRid === right.anchor.transactionRid &&
    left.anchor.basisCid === right.anchor.basisCid &&
    left.anchor.table === right.anchor.table
  );
}

function closeTime(createdTime: string, candidate: string): string {
  return candidate < createdTime ? createdTime : candidate;
}

function schemaVersionKey(view: string, versionId: string): string {
  return `${view}\0${versionId}`;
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
  | 'create'
  | 'abort'
  | 'getTransaction'
  | 'published'
  | 'save'
  | 'publishImplicit'
  | 'getDatasetSchema'
  | 'putDatasetSchema'
>;

export interface AyatoriDatasetScopeCoordinator extends FoundryDatasetCoordinatorContract {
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

export function createAyatoriDatasetRevisions(
  options: AyatoriRevisionCoordinatorOptions,
): AyatoriDatasetRevisions {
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

  return {
    getByName(scopeKey: string): AyatoriDatasetScopeCoordinator {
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

        async published(): Promise<{ heads: [string, string][]; transactions: PublishedDatasetTransaction[] }> {
          const { scopeHead } = await loadDatasetScope(scopeKey);
          if (!scopeHead) return { heads: [], transactions: [] };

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

          return { heads, transactions };
        },

        async create(
          record: DatasetTransactionRecord & { transaction: OpenTransaction; predecessor: DatasetPredecessor },
        ): Promise<'open' | 'conflict' | 'created'> {
          assertAyatoriHeadCasCapable(headCas);
          for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
            const { headRec, scopeHead } = await loadDatasetScope(scopeKey);
            if (scopeHead?.openByBranch[record.branch] !== undefined) return 'open';
            if (scopeHead?.transactionByRid[record.transaction.rid] !== undefined) {
              throw new Error('Duplicate Dataset transaction RID');
            }
            const branchHead = await resolveBranchHeadNode(scopeHead, record.branch);
            if (
              (branchHead?.node.headTransactionRid ?? record.predecessor.anchor.transactionRid) !==
              record.predecessor.parentTransactionRid
            ) {
              return 'conflict';
            }

            const nowIso = new Date(resolveNowMs(now)).toISOString();
            const txBlock = encodeDatasetTransactionBlock({
              scopeKey,
              branch: record.branch,
              owner: record.owner,
              transactionRid: record.transaction.rid,
              transactionType: record.transaction.transactionType,
              status: 'OPEN',
              createdTime: record.transaction.createdTime,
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
                [record.branch]: record.transaction.rid,
              },
              headByBranch: { ...(scopeHead?.headByBranch ?? {}) },
              transactionByRid: {
                ...(scopeHead?.transactionByRid ?? {}),
                [record.transaction.rid]: txBlock.cid,
              },
              publishedByRid: { ...(scopeHead?.publishedByRid ?? {}) },
              schemaLatestByView: { ...(scopeHead?.schemaLatestByView ?? {}) },
              schemaByViewVersion: { ...(scopeHead?.schemaByViewVersion ?? {}) },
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
          return 'conflict';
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

            const branchHead = await resolveBranchHeadNode(scopeHead, txNode.branch);
            if (
              (txNode.draft?.basisCid ?? null) !== expectedDraft ||
              (txNode.predecessor && !samePredecessor(txNode.predecessor, draft)) ||
              (branchHead?.node.headTransactionRid ?? draft.anchor.transactionRid) !== draft.parentTransactionRid
            ) {
              return 'conflict';
            }

            const nowIso = new Date(resolveNowMs(now)).toISOString();

            if (committedAt === undefined) {
              const { anchor, parentTransactionRid } = draft;
              const stagedTxBlock = encodeDatasetTransactionBlock({
                scopeKey,
                branch: txNode.branch,
                owner: txNode.owner,
                transactionRid: rid,
                transactionType: txNode.transactionType,
                status: 'OPEN',
                createdTime: txNode.createdTime,
                predecessor: { anchor, parentTransactionRid },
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

            const branchHeadBlock = encodeDatasetBranchHeadBlock({
              scopeKey,
              branch: txNode.branch,
              headTransactionRid: rid,
              transactionCid: committedTxBlock.cid,
              basisCid: draft.basisCid,
              anchor: draft.anchor,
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
            if (scopeHead?.openByBranch[branch] !== undefined) return 'open';
            if (scopeHead?.transactionByRid[transaction.rid] !== undefined || transaction.status !== 'COMMITTED') {
              throw new Error('Invalid implicit Dataset transaction');
            }
            const branchHead = await resolveBranchHeadNode(scopeHead, branch);
            if (
              (branchHead?.node.headTransactionRid ?? draft.anchor.transactionRid) !== draft.parentTransactionRid
            ) {
              return 'conflict';
            }

            const committedTxBlock = encodeDatasetTransactionBlock({
              scopeKey,
              branch,
              owner,
              transactionRid: transaction.rid,
              transactionType: transaction.transactionType,
              status: 'COMMITTED',
              createdTime: transaction.createdTime,
              closedTime: transaction.closedTime,
              parentCid: null,
              epoch: 1,
              recordedAt: transaction.closedTime,
            });
            await store.put(committedTxBlock.cid, committedTxBlock.raw);

            const branchHeadBlock = encodeDatasetBranchHeadBlock({
              scopeKey,
              branch,
              headTransactionRid: transaction.rid,
              transactionCid: committedTxBlock.cid,
              basisCid: draft.basisCid,
              anchor: draft.anchor,
              parentTransactionRid: draft.parentTransactionRid,
              parentCid: branchHead?.cid ?? null,
              epoch: (branchHead?.node.epoch ?? 0) + 1,
              committedAt: transaction.closedTime,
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
              parentCid: headRec?.headCid ?? null,
              epoch: (scopeHead?.epoch ?? 0) + 1,
              updatedAt: transaction.closedTime,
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
