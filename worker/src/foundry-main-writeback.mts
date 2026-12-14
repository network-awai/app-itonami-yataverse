import { sealHistory, type HistoryWrite } from './foundry-edit-history.mts';
import type { ActionClaim } from '../../src/osdk/action-idempotency.mts';
import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import type { EvalContext } from '../../src/osdk/query.mts';
import type { MainPublicationState } from './foundry-publication.mts';
import { pkKey, StoreError, type Change, type Edit, type PrimaryKey, type Row } from '../../src/osdk/store.mts';
import { stageCarScenarioEdits } from './foundry-scenario-actions.mts';
import { mergeCarLinkEdits, type CarLinkEdit } from './foundry-car-link-edits.mts';
import { WORKER_MAIN_ENVELOPE_CAP, type RevisionGuard, type ScenarioRevisions } from './foundry-scenarios.mts';

type Store = EvalContext['store'];
type ObjectLocator = { objectType: string; primaryKey: PrimaryKey };
type UserEdit = ObjectLocator & { lastRevision?: string } & (
  | { type: 'addObject'; row: Row; createdRevision?: string }
  | { type: 'modifyObject'; values: Row; fallback: Row }
  | { type: 'deleteObject' }
);
export interface MainRevision {
  revision: string | null;
  edits: UserEdit[];
  linkEdits?: CarLinkEdit[];
}

const envelopeType = 'yataverse+foundry-main-writeback';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'OntologyWritebackUnavailable');

export function mainRevisionName(ontology: string): string {
  return `main:${ontology}`;
}

export function isMainBranch(branch: string | undefined): boolean {
  return branch === undefined || branch === 'main' || branch === 'master';
}

function locatorKey({ objectType, primaryKey }: ObjectLocator): string {
  return `${objectType}\0${pkKey(primaryKey)}`;
}

export function mainObjectRevisions(saved: MainRevision): Record<string, string> {
  return Object.fromEntries(saved.edits.flatMap(edit =>
    edit.lastRevision === undefined ? [] : [[locatorKey(edit), edit.lastRevision]]));
}

/** User edits override the edited properties of later source publications. */
export function projectMainEdits(base: Store, saved: MainRevision): Edit[] {
  const edits: Edit[] = [];
  for (const { objectType, primaryKey, ...edit } of saved.edits) {
    const exists = base.get(objectType, primaryKey) !== undefined;
    if (edit.type === 'deleteObject') {
      if (exists) edits.push({ type: 'deleteObject', objectType, primaryKey });
    } else if (edit.type === 'modifyObject' && exists) {
      edits.push({ type: 'modifyObject', objectType, primaryKey, values: edit.values });
    } else {
      if (exists) edits.push({ type: 'deleteObject', objectType, primaryKey });
      edits.push({ type: 'addObject', objectType, row: edit.type === 'addObject' ? edit.row : edit.fallback });
    }
  }
  return stageCarScenarioEdits(base, edits).edits;
}

/** Collapse each committed transaction to one record per object. */
function mergeEdits(saved: MainRevision, edits: Edit[], changes: Change[], lastRevision: string): UserEdit[] {
  const merged = new Map(saved.edits.map(edit => [locatorKey(edit), edit]));
  for (const [index, edit] of edits.entries()) {
    const { objectType, primaryKey, after } = changes[index];
    const locator = { objectType, primaryKey, lastRevision };
    const key = locatorKey(locator);
    const prior = merged.get(key);
    if (edit.type === 'deleteObject') {
      merged.set(key, { ...locator, type: 'deleteObject' });
    } else if (edit.type === 'addObject') {
      merged.set(key, { ...locator, type: 'addObject', row: after!, createdRevision: lastRevision });
    } else if (prior?.type === 'addObject') {
      // A property edit preserves the lifetime of an inserted row, even for
      // legacy records whose original creation revision was never recorded.
      merged.set(key, { ...locator, type: 'addObject', row: after!, createdRevision: prior.createdRevision });
    } else {
      const values = { ...(prior?.type === 'modifyObject' ? prior.values : {}), ...edit.values };
      merged.set(key, { ...locator, type: 'modifyObject', values, fallback: after! });
    }
  }
  return [...merged.values()];
}

export function workerMainWriteback(
  ontology: string,
  encodedKey: unknown,
  revisions: ScenarioRevisions | undefined,
  writerConfigured: boolean,
  pin?: MainPublicationState,
) {
  function key(): Uint8Array {
    if (typeof encodedKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(encodedKey)) throw unavailable();
    const bytes = base64url.decode(encodedKey);
    if (bytes.length !== 32 || base64url.encode(bytes) !== encodedKey) throw unavailable();
    return bytes;
  }

  return {
    async load(): Promise<MainRevision> {
      try {
        if (!revisions && (writerConfigured || encodedKey !== undefined)) throw unavailable();
        const record = pin ? pin.revision : await revisions?.getByName(mainRevisionName(ontology)).getRevision();
        if (record == null) return { revision: null, edits: [] };
        if (record.expiresAt !== null || typeof record.revision !== 'string'
            || typeof record.envelope !== 'string' || record.envelope.length > WORKER_MAIN_ENVELOPE_CAP) throw unavailable();
        const { plaintext, protectedHeader } = await compactDecrypt(record.envelope, key(), {
          keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
        });
        const saved = JSON.parse(decoder.decode(plaintext));
        if (protectedHeader.typ !== envelopeType || ![1, 2].includes(saved.version) || saved.ontology !== ontology
            || saved.revision !== record.revision || !Array.isArray(saved.edits)
            || (saved.linkEdits !== undefined && !Array.isArray(saved.linkEdits))) throw unavailable();
        return { revision: record.revision, edits: saved.edits, linkEdits: saved.linkEdits };
      } catch {
        throw unavailable();
      }
    },

    async submit(context: { waitUntil(task: Promise<void>): void } | undefined, run: (id: string) => Promise<Response>) {
      if (!context || !revisions) throw unavailable();
      key(); // Do not accept a write if the main encryption key is unavailable.
      const coordinator = revisions.getByName(mainRevisionName(ontology));
      if (!coordinator.beginAction || !coordinator.finishAction) throw unavailable();
      let operationId;
      try { operationId = await coordinator.beginAction(); } catch { throw unavailable(); }
      if (!operationId) throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'ActionOperationCapacityExceeded');
      // Schedule before allowing any edits. A failed scheduler cannot start an unacknowledged write.
      let start!: (accepted: boolean) => void;
      const admission = new Promise<boolean>(resolve => { start = resolve; });
      const task = admission.then(async accepted => {
        let succeeded = false;
        if (accepted) {
          try {
            const response = await run(operationId);
            succeeded = response.ok && (await response.json() as { validation?: { result: string } }).validation?.result === 'VALID';
          } catch { /* Record failure without exposing inputs or errors. */ }
        }
        // A successful write already marked the operation in the revision transaction.
        // Only failures and no-op successes can still be running.
        await coordinator.finishAction!(operationId, succeeded ? 'succeeded' : 'failed');
      });
      try {
        context.waitUntil(task);
      } catch {
        start(false);
        await task.catch(() => {});
        throw unavailable();
      }
      start(true);
      return { operationId };
    },

    async commit(saved: MainRevision, edits: Edit[], changes: Change[], linkEdits: CarLinkEdit[], operationId?: string | ActionClaim, actor?: HistoryWrite, guard?: RevisionGuard): Promise<void> {
      if (!revisions) throw unavailable();
      const revision = crypto.randomUUID();
      const nextLinks = linkEdits.length
        ? mergeCarLinkEdits(saved.linkEdits ?? [], linkEdits.map(edit => ({ ...edit, lastRevision: revision })))
        : saved.linkEdits;
      const value = {
        version: nextLinks?.length ? 2 : 1, ontology, revision, edits: mergeEdits(saved, edits, changes, revision), linkEdits: nextLinks,
      };
      let envelope: string;
      try {
        envelope = await new CompactEncrypt(encoder.encode(JSON.stringify(value)))
          .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: envelopeType }).encrypt(key());
      } catch {
        throw unavailable();
      }
      if (envelope.length > WORKER_MAIN_ENVELOPE_CAP) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'OntologyWritebackEditLimitExceeded');
      }
      let sealed: string | undefined;
      try {
        sealed = await sealHistory(key(), ontology, mainRevisionName(ontology), revision, actor, changes,
          typeof operationId === 'string' ? operationId : operationId?.id);
      } catch {
        throw unavailable();
      }
      const write = async () => {
        try {
          return await revisions.getByName(mainRevisionName(ontology)).compareAndSet(saved.revision, {
            revision, envelope, expiresAt: null,
          }, pin?.publication?.revision ?? null, operationId, sealed);
        } catch {
          throw unavailable();
        }
      };
      const result = await (guard ? guard(write) : write());
      if (result === 'conflict') throw new StoreError(409, 'CONFLICT', 'OntologyWritebackRevisionConflict');
      if (result !== 'committed') throw unavailable();
    },
  };
}
