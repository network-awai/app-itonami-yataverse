import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import { SCENARIO_RID_PREFIX, isScenarioRid, scenarioNotFound } from '../../src/osdk/scenario-wire.mts';
import { StoreError } from '../../src/osdk/store.mts';

interface ScenarioBasis {
  basisCid: string;
  branch?: string;
  expiresAt: number;
}
interface ScenarioStorage {
  getScenario: (id: string) => Promise<Response>;
  putScenario: (id: string, bytes: Uint8Array) => Promise<Response>;
}
type ReadBody = (source: Response, limit: number) => Promise<Uint8Array | null>;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const maxBytes = 16 * 1024;
const envelopeType = 'yataverse+foundry-scenario';

const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'OntologyScenariosUnavailable');

/** Store the authenticated creation record once, under a server-generated random RID. */
export function workerScenarios(
  openStore: () => ScenarioStorage | null, encodedKey: unknown, read: ReadBody,
  subject: string, ontology: string, now: () => Date,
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

  return {
    async create(basis: ScenarioBasis): Promise<string> {
      const { store, key } = configuration();
      const id = crypto.randomUUID();
      const rid = SCENARIO_RID_PREFIX + id;
      try {
        const value = { version: 1, rid, subject, ontology, ...basis };
        const encrypted = await new CompactEncrypt(encoder.encode(JSON.stringify(value)))
          .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: envelopeType }).encrypt(key);
        const bytes = encoder.encode(encrypted);
        if (bytes.byteLength > maxBytes) throw unavailable();
        const response = await store.putScenario(id, bytes);
        await response.body?.cancel();
        if (!response.ok) throw unavailable();
        return rid;
      } catch {
        throw unavailable();
      }
    },

    async get(rid: unknown): Promise<ScenarioBasis> {
      if (!isScenarioRid(rid)) throw scenarioNotFound(rid);
      const { store, key } = configuration();
      let saved;
      try {
        const response = await store.getScenario(rid.slice(SCENARIO_RID_PREFIX.length));
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status !== 404) throw unavailable();
        } else {
          const bytes = await read(response, maxBytes);
          if (!bytes) throw unavailable();
          const { plaintext, protectedHeader } = await compactDecrypt(decoder.decode(bytes), key, {
            keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
          });
          if (protectedHeader.typ !== envelopeType) throw unavailable();
          saved = JSON.parse(decoder.decode(plaintext));
        }
      } catch {
        throw unavailable();
      }
      if (saved?.version !== 1 || saved.rid !== rid || saved.ontology !== ontology || saved.subject !== subject
          || !Number.isSafeInteger(saved.expiresAt) || saved.expiresAt <= now().getTime()) {
        throw scenarioNotFound(rid);
      }
      if (typeof saved.basisCid !== 'string' || (saved.branch !== undefined && typeof saved.branch !== 'string')) {
        throw unavailable();
      }
      return { basisCid: saved.basisCid, branch: saved.branch, expiresAt: saved.expiresAt };
    },
  };
}
