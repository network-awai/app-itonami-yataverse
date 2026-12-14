import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import { actionTypeRid } from '../../src/osdk/actions.mts';
import type { HistoryBlock, HistorySource } from '../../src/osdk/edit-history.mts';
import { StoreError, type Change } from '../../src/osdk/store.mts';
import type { ScenarioRevisions } from './foundry-scenarios.mts';

const historyType = 'yataverse+foundry-action-history';
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'EditHistoryUnavailable');
type Audience = { clientId?: string; issuer: string; userId: string };
export type HistoryWrite = Audience & { actionTypeRid: string; basisCid: string };
export type HistoryPage = { items: { revision: string; envelope: string }[]; more: boolean };

export function historyWrite(scope, action: string, actor: Audience, model) {
  return { ...actor, actionTypeRid: actionTypeRid(model, action), basisCid: scope.snapshot.basisCid };
}

// The revision, ontology, and main/scenario name are authenticated along with
// the edit. The storage coordinator never receives decrypted properties.
export async function sealHistory(key: Uint8Array, ontology: string, partition: string, revision: string,
  actor: HistoryWrite | undefined, changes: Change[], operationId?: string) {
  if (!actor || !changes.length) return undefined;
  try {
    const block = { ...actor, operationId: operationId ?? crypto.randomUUID(), timestamp: new Date().toISOString(), changes };
    const bytes = new TextEncoder().encode(JSON.stringify({ ontology, partition, revision, block }));
    return await new CompactEncrypt(bytes).setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: historyType }).encrypt(key);
  } catch { throw unavailable(); }
}

export function workerHistory(
  revisions: ScenarioRevisions | undefined, encodedKey: unknown, ontology: string, partition: string,
  revision: string | null, basisCid: string, actor: Audience,
): HistorySource {
  return async function* (offset, oldest) {
    if (revision === null) return;
    if (!revisions || typeof encodedKey !== 'string') throw unavailable();
    try {
      const key = base64url.decode(encodedKey);
      if (key.length !== 32 || base64url.encode(key) !== encodedKey) throw unavailable();
      const stub = revisions.getByName(partition);
      if (!stub.getHistoryPage) throw unavailable();
      for (;;) {
        const page = await stub.getHistoryPage(revision, offset, oldest);
        if (page === null) throw new StoreError(409, 'CONFLICT', 'EditHistoryRevisionChanged');
        for (const item of page.items) {
          const { plaintext, protectedHeader } = await compactDecrypt(item.envelope, key, {
            keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
          });
          const saved = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext));
          if (protectedHeader.typ !== historyType || saved.ontology !== ontology
              || saved.partition !== partition || saved.revision !== item.revision) throw unavailable();
          const block = saved.block;
          // Count every batch in the cursor, even if a revoked publication or
          // a different OAuth client makes its contents invisible.
          const visible = block.basisCid === basisCid && block.userId === actor.userId
            && block.clientId === actor.clientId && block.issuer === actor.issuer;
          yield (visible ? block : { ...block, changes: [] }) as HistoryBlock;
          offset++;
        }
        if (!page.more) break;
        if (!page.items.length) throw unavailable();
      }
    } catch (failure) {
      if (failure instanceof StoreError) throw failure;
      throw unavailable();
    }
  };
}
