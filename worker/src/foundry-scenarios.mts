import { sealHistory, type HistoryWrite, type HistoryPage } from './foundry-edit-history.mts';
import type { Change } from '../../src/osdk/store.mts';
import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import { SCENARIO_RID_PREFIX, isScenarioRid, scenarioNotFound } from '../../src/osdk/scenario-wire.mts';
import { StoreError, type Edit } from '../../src/osdk/store.mts';
import type { CarLinkEdit } from './foundry-car-link-edits.mts';

type RevisionWrite = () => Promise<'committed' | 'conflict' | 'expired'>;
export type RevisionGuard = (write: RevisionWrite) => ReturnType<RevisionWrite>;

export interface ScenarioBase {
  basisCid: string;
  baseEdits?: Edit[];
  baseLinkEdits?: CarLinkEdit[];
  baseRevision?: string;
  baseObjectRevisions?: Record<string, string>;
}
export interface ScenarioBasis extends ScenarioBase {
  branch?: string;
  expiresAt: number;
  edits?: Edit[];
  linkEdits?: CarLinkEdit[];
}
interface ScenarioStorage {
  getScenario: (id: string) => Promise<Response>;
  putScenario: (id: string, bytes: Uint8Array) => Promise<Response>;
}
export interface ScenarioRevision {
  revision: string;
  envelope: string;
  expiresAt: number | null;
}
import type { ActionClaim } from '../../src/osdk/action-idempotency.mts';
export interface ScenarioRevisions {
  getByName(rid: string): {
    getRevision(): Promise<ScenarioRevision | null>;
    getHistoryPage?(expected: string, offset: number, oldest: boolean): Promise<HistoryPage | null>;
    reserveAction?(digest: string): Promise<{ id: string; state: 'reserved' | 'running' | 'completed' }>;
    settleAction?(claim: ActionClaim, success: boolean): Promise<boolean>;
    beginAction?(): Promise<string | null>;
    finishAction?(id: string, status: 'succeeded' | 'failed'): Promise<boolean>;
    compareAndSet(expected: string | null, next: ScenarioRevision, expectedPublication?: string | null, operationId?: string | ActionClaim, history?: string):
      ReturnType<RevisionWrite>;
  };
}
type ReadBody = (source: Response, limit: number) => Promise<Uint8Array | null>;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
export const WORKER_SCENARIO_ENVELOPE_CAP = 16 * 1024;
export const WORKER_PINNED_SCENARIO_ENVELOPE_CAP = 256 * 1024;
export const WORKER_MAIN_ENVELOPE_CAP = 128 * 1024;
export const SCENARIO_REVISION_FEED_PATH = '/revision-feed';
const envelopeType = 'yataverse+foundry-scenario';

const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'OntologyScenariosUnavailable');

/** The encrypted creation record is immutable. Revisions live in the per-RID coordinator. */
export function workerScenarios(
  openStore: () => ScenarioStorage | null, encodedKey: unknown, read: ReadBody,
  subject: string, ontology: string, now: () => Date,
  revisions?: ScenarioRevisions,
) {
  function configuration() {
    if (typeof encodedKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(encodedKey)) throw unavailable();
    try {
      const key = base64url.decode(encodedKey);
      const store = openStore();
      if (store && base64url.encode(key) === encodedKey) return { store, key };
    } catch {
      // Invalid infrastructure configuration has the same public error as a missing key.
    }
    throw unavailable();
  }

  async function encrypt(rid: string, basis: ScenarioBasis, key: Uint8Array): Promise<string> {
    const version = basis.baseLinkEdits?.length || basis.linkEdits?.length ? 2 : 1;
    const value = { version, rid, subject, ontology, ...basis };
    const envelope = await new CompactEncrypt(encoder.encode(JSON.stringify(value)))
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: envelopeType }).encrypt(key);
    const cap = basis.baseRevision === undefined ? WORKER_SCENARIO_ENVELOPE_CAP : WORKER_PINNED_SCENARIO_ENVELOPE_CAP;
    if (envelope.length > cap) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'OntologyScenarioEditLimitExceeded');
    }
    return envelope;
  }

  async function load(rid: unknown) {
    if (!isScenarioRid(rid)) throw scenarioNotFound(rid);
    const { store, key } = configuration();
    let saved, version: ScenarioRevision | null | undefined;
    try {
      const coordinator = revisions?.getByName(rid);
      version = coordinator ? await coordinator.getRevision() : null;
      if (version !== null && (!version || typeof version.revision !== 'string' || typeof version.envelope !== 'string'
          || version.envelope.length > WORKER_PINNED_SCENARIO_ENVELOPE_CAP)) throw unavailable();
      let envelope = version?.envelope;
      if (version === null) {
        const response = await store.getScenario(rid.slice(SCENARIO_RID_PREFIX.length));
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status !== 404) throw unavailable();
        } else {
          const bytes = await read(response, WORKER_PINNED_SCENARIO_ENVELOPE_CAP);
          if (!bytes) throw unavailable();
          envelope = decoder.decode(bytes);
        }
      }
      if (envelope !== undefined) {
        const { plaintext, protectedHeader } = await compactDecrypt(envelope, key, {
          keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
        });
        if (protectedHeader.typ !== envelopeType) throw unavailable();
        saved = JSON.parse(decoder.decode(plaintext));
      }
    } catch {
      throw unavailable();
    }
    if (![1, 2].includes(saved?.version) || saved.rid !== rid || saved.ontology !== ontology || saved.subject !== subject
        || !Number.isSafeInteger(saved.expiresAt) || saved.expiresAt <= now().getTime()) {
      throw scenarioNotFound(rid);
    }
    if (typeof saved.basisCid !== 'string' || (saved.branch !== undefined && typeof saved.branch !== 'string')
        || (saved.edits !== undefined && !Array.isArray(saved.edits))
        || (saved.baseEdits !== undefined && !Array.isArray(saved.baseEdits))
        || (saved.linkEdits !== undefined && !Array.isArray(saved.linkEdits))
        || (saved.baseLinkEdits !== undefined && !Array.isArray(saved.baseLinkEdits))
        || (saved.baseRevision !== undefined && typeof saved.baseRevision !== 'string')
        || (saved.baseObjectRevisions !== undefined && (!saved.baseObjectRevisions || Array.isArray(saved.baseObjectRevisions)
          || typeof saved.baseObjectRevisions !== 'object' || Object.values(saved.baseObjectRevisions).some(value => typeof value !== 'string')))
        || (version && saved.expiresAt !== version.expiresAt)) {
      throw unavailable();
    }
    const basis: ScenarioBasis = {
      basisCid: saved.basisCid, baseEdits: saved.baseEdits, baseLinkEdits: saved.baseLinkEdits, baseRevision: saved.baseRevision,
      baseObjectRevisions: saved.baseObjectRevisions,
      branch: saved.branch, expiresAt: saved.expiresAt, edits: saved.edits, linkEdits: saved.linkEdits,
    };
    return { key, basis, revision: version?.revision ?? null };
  }

  async function update<T>(
    rid: string, plan: (basis: ScenarioBasis) => Promise<{ output: T; next?: ScenarioBasis; guard?: RevisionGuard; history?: { actor: HistoryWrite; changes: Change[] } }>, claim?: ActionClaim,
  ): Promise<T> {
    const { key, basis, revision } = await load(rid);
    const { output, next, history, guard } = await plan(basis);
    if (basis.expiresAt <= now().getTime()) throw scenarioNotFound(rid);
    if (!next) return output;
    if (!revisions) throw unavailable();
    const envelope = await encrypt(rid, next, key);
    const id = crypto.randomUUID();
    let sealed: string | undefined;
    try {
      sealed = history && await sealHistory(key, ontology, rid, id, history.actor, history.changes, claim?.id);
    } catch {
      throw unavailable();
    }
    const write = async () => {
      try {
        return await revisions.getByName(rid).compareAndSet(revision, {
          revision: id, envelope, expiresAt: basis.expiresAt,
        }, null, claim, sealed);
      } catch {
        throw unavailable();
      }
    };
    const result = await (guard ? guard(write) : write());
    if (result === 'expired') throw scenarioNotFound(rid);
    if (result === 'conflict') throw new StoreError(409, 'CONFLICT', 'OntologyScenarioRevisionConflict', { scenarioRid: rid });
    if (result !== 'committed') throw unavailable();
    return output;
  }

  return {
    async create(basis: ScenarioBasis): Promise<string> {
      const { store, key } = configuration();
      const id = crypto.randomUUID();
      const rid = SCENARIO_RID_PREFIX + id;
      try {
        const response = await store.putScenario(id, encoder.encode(await encrypt(rid, basis, key)));
        await response.body?.cancel();
        if (!response.ok) throw unavailable();
        return rid;
      } catch (failure) {
        if (failure instanceof StoreError) throw failure;
        throw unavailable();
      }
    },

    async get(rid: unknown) {
      const { basis, revision } = await load(rid);
      return { ...basis, revision };
    },

    update,

    async rebase(rid: string, resolveBasis: (basis: ScenarioBasis) => Promise<ScenarioBase>): Promise<void> {
      return update(rid, async basis => {
        if (!revisions) throw unavailable();
        const nextBase = await resolveBasis(basis);
        const unchanged = nextBase.basisCid === basis.basisCid && nextBase.baseRevision === basis.baseRevision;
        return { output: undefined, next: unchanged ? undefined : { ...basis, ...nextBase } };
      });
    },
  };
}
