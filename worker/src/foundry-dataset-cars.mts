import { buildOntologySnapshot, type DatasetFileChange } from '../../src/ontology.mts';
import { openPrivateOntologyCar, sealPrivateOntologyCar } from '../../src/osdk/private-ontology-car.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { WORKER_SNAPSHOT_LIMITS } from './ontology.mts';
import { readDenied } from './read-deny.mts';

type Storage = {
  getDatasetTransactionCar(key: string): Promise<Response>;
  putDatasetTransactionCar(key: string, bytes: Uint8Array): Promise<Response>;
};
type Settings = { FOUNDRY_DATASET_TRANSACTION_KEY?: string; READ_DENY_CIDS?: string };

export const datasetTransactionUnavailable = () => new StoreError(503, 'UNAVAILABLE', 'DatasetTransactionUnavailable');
export const datasetFileBytesLimit = WORKER_SNAPSHOT_LIMITS.maxBytes;

export function datasetTransactionCars(
  env: Settings, ontologyRid: string, openStore: () => Storage | null,
  read: (response: Response, limit: number) => Promise<Uint8Array | null>,
) {
  const key = env.FOUNDRY_DATASET_TRANSACTION_KEY;
  const storagePath = (dataset: string, transaction: string, cid: string) => [dataset, transaction, cid].join('/');
  function assertReadable(cid: string) {
    const failure = readDenied(cid, env);
    if (failure?.[0] === 451) throw new StoreError(451, 'PERMISSION_DENIED', 'SnapshotUnavailable');
    if (failure) throw datasetTransactionUnavailable();
  }

  async function load(dataset: string, transaction: string, cid: string) {
    assertReadable(cid);
    let snapshot: Awaited<ReturnType<typeof openPrivateOntologyCar>>;
    try {
      const response = await openStore()?.getDatasetTransactionCar(storagePath(dataset, transaction, cid));
      if (!response?.ok) {
        await response?.body?.cancel();
        throw datasetTransactionUnavailable();
      }
      const envelope = await read(response, Math.ceil(WORKER_SNAPSHOT_LIMITS.maxBytes * 4 / 3) + 4096);
      if (!envelope) throw datasetTransactionUnavailable();
      snapshot = await openPrivateOntologyCar(envelope, ontologyRid, cid, key, WORKER_SNAPSHOT_LIMITS);
    } catch { throw datasetTransactionUnavailable(); }
    for (const block of snapshot.blocks.keys()) assertReadable(block);
    return snapshot;
  }

  return {
    load,
    async save(dataset: string, transaction: string, table: string, changes: DatasetFileChange[]) {
      let car: Uint8Array;
      try {
        car = buildOntologySnapshot({
          id: transaction, datasetFileChanges: { [table]: changes },
        }, { limits: WORKER_SNAPSHOT_LIMITS }).carBytes;
      } catch (failure) {
        if ((failure as { code?: string })?.code !== 'limit-exceeded') throw datasetTransactionUnavailable();
        throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'DatasetTransactionTooLarge', { datasetRid: dataset });
      }
      if (car.byteLength > WORKER_SNAPSHOT_LIMITS.maxBytes) {
        throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'DatasetTransactionTooLarge', { datasetRid: dataset });
      }
      let basisCid: string;
      try {
        const encrypted = await sealPrivateOntologyCar(car, ontologyRid, key, WORKER_SNAPSHOT_LIMITS);
        basisCid = encrypted.basisCid;
        const object = await openStore()?.putDatasetTransactionCar(
          storagePath(dataset, transaction, basisCid), new TextEncoder().encode(encrypted.envelope),
        );
        await object?.body?.cancel();
        if (!object?.ok) throw datasetTransactionUnavailable();
      } catch { throw datasetTransactionUnavailable(); }
      await load(dataset, transaction, basisCid);
      return basisCid;
    },
  };
}

export type DatasetTransactionCars = ReturnType<typeof datasetTransactionCars>;
