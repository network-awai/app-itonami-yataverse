import { CODEC_DAG_CBOR, parseCid } from '../../src/cid.mts';
import { openPrivateOntologyCar } from '../../src/osdk/private-ontology-car.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { readDenied } from './read-deny.mts';
import type { WORKER_SNAPSHOT_LIMITS } from './ontology.mts';

type Reader = { subject: string; clientId: string };
export type SnapshotReader = { ontologyRid: string; subject: string; clientId?: string };
type PrivateSnapshotSettings = {
  FOUNDRY_PRIVATE_SNAPSHOTS?: string;
  FOUNDRY_PRIVATE_SNAPSHOT_KEY?: string;
  READ_DENY_CIDS?: string;
};
type Storage = { getPrivateOntologyCar(cid: string): Promise<Response> };
type ReadBody = (source: Response, limit: number) => Promise<Uint8Array | null>;

const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'SnapshotUnavailable');
const denied = () => new StoreError(403, 'PERMISSION_DENIED', 'SnapshotPermissionDenied');

function readersByBasis(config: string | undefined): ReadonlyMap<string, Reader[]> {
  if (config === undefined) return new Map();
  try {
    const parsed: unknown = JSON.parse(config);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw unavailable();
    return new Map(Object.entries(parsed).map(([cid, readers]) => {
      const basis = parseCid(cid);
      if (basis?.version !== 1 || basis.codec !== CODEC_DAG_CBOR || !Array.isArray(readers)
          || readers.some(reader => typeof reader?.subject !== 'string' || !reader.subject
            || typeof reader.clientId !== 'string' || !reader.clientId)) throw unavailable();
      return [cid, readers];
    }));
  } catch {
    throw unavailable();
  }
}

/** Validate access to an explicitly private basis. Return false for a public basis. */
export function requirePrivateSnapshotReader(env: PrivateSnapshotSettings, cid: string, reader: SnapshotReader): boolean {
  const allowed = readersByBasis(env.FOUNDRY_PRIVATE_SNAPSHOTS).get(cid);
  if (!allowed) return false;
  if (!allowed.some(entry => entry.subject === reader.subject && entry.clientId === reader.clientId)) throw denied();
  return true;
}

function assertReadable(cid: string, env: PrivateSnapshotSettings) {
  const refusal = readDenied(cid, env);
  if (refusal?.[0] === 451) throw new StoreError(451, 'PERMISSION_DENIED', 'SnapshotUnavailable');
  if (refusal) throw unavailable();
}

export async function readPrivateOntologySnapshot(env: PrivateSnapshotSettings, cid: string, reader: SnapshotReader,
  openStore: () => Storage | null, read: ReadBody, limits: typeof WORKER_SNAPSHOT_LIMITS,
) {
  if (!requirePrivateSnapshotReader(env, cid, reader)) return undefined;
  assertReadable(cid, env);
  let snapshot: Awaited<ReturnType<typeof openPrivateOntologyCar>>;
  try {
    const store = openStore();
    if (!store) throw unavailable();
    const response = await store.getPrivateOntologyCar(cid);
    if (!response.ok) {
      await response.body?.cancel();
      throw unavailable();
    }
    const envelope = await read(response, Math.ceil(limits.maxBytes * 4 / 3) + 4096);
    if (!envelope) throw unavailable();
    snapshot = await openPrivateOntologyCar(envelope, reader.ontologyRid, cid, env.FOUNDRY_PRIVATE_SNAPSHOT_KEY, limits);
  } catch {
    throw unavailable();
  }
  for (const blockCid of snapshot.blocks.keys()) assertReadable(blockCid, env);
  if (snapshot.parentBasisCid) assertReadable(snapshot.parentBasisCid, env);
  return snapshot;
}
