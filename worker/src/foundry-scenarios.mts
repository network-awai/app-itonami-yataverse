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
export interface ScenarioRevision {
  revision: string;
  envelope: string;
  expiresAt: number;
}
interface ScenarioRevisions {
  getByName(rid: string): {
    getRevision(): Promise<ScenarioRevision | null>;
    compareAndSet(expected: string | null, next: ScenarioRevision): Promise<'committed' | 'conflict' | 'expired'>;
  };
}
type ReadBody = (source: Response, limit: number) => Promise<Uint8Array | null>;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
export const WORKER_SCENARIO_ENVELOPE_CAP = 16 * 1024;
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
    const value = { version: 1, rid, subject, ontology, ...basis };
    const envelope = await new CompactEncrypt(encoder.encode(JSON.stringify(value)))
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: envelopeType }).encrypt(key);
    if (envelope.length > WORKER_SCENARIO_ENVELOPE_CAP) throw unavailable();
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
          || version.envelope.length > WORKER_SCENARIO_ENVELOPE_CAP)) throw unavailable();
      let envelope = version?.envelope;
      if (version === null) {
        const response = await store.getScenario(rid.slice(SCENARIO_RID_PREFIX.length));
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status !== 404) throw unavailable();
        } else {
          const bytes = await read(response, WORKER_SCENARIO_ENVELOPE_CAP);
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
    if (saved?.version !== 1 || saved.rid !== rid || saved.ontology !== ontology || saved.subject !== subject
        || !Number.isSafeInteger(saved.expiresAt) || saved.expiresAt <= now().getTime()) {
      throw scenarioNotFound(rid);
    }
    if (typeof saved.basisCid !== 'string' || (saved.branch !== undefined && typeof saved.branch !== 'string')
        || (version && saved.expiresAt !== version.expiresAt)) {
      throw unavailable();
    }
    const basis: ScenarioBasis = { basisCid: saved.basisCid, branch: saved.branch, expiresAt: saved.expiresAt };
    return { key, basis, revision: version?.revision ?? null };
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
      } catch {
        throw unavailable();
      }
    },

    async get(rid: unknown): Promise<ScenarioBasis> {
      return (await load(rid)).basis;
    },

    async rebase(rid: string, resolveBasis: (basis: ScenarioBasis) => Promise<string>): Promise<void> {
      const { key, basis, revision } = await load(rid);
      if (!revisions) throw unavailable();
      const basisCid = await resolveBasis(basis);
      if (basis.expiresAt <= now().getTime()) throw scenarioNotFound(rid);
      if (basisCid === basis.basisCid) return;
      let result;
      try {
        const envelope = await encrypt(rid, { ...basis, basisCid }, key);
        result = await revisions.getByName(rid).compareAndSet(revision, {
          revision: crypto.randomUUID(), envelope, expiresAt: basis.expiresAt,
        });
      } catch {
        throw unavailable();
      }
      if (result === 'expired') throw scenarioNotFound(rid);
      if (result === 'conflict') throw new StoreError(409, 'CONFLICT', 'OntologyScenarioRevisionConflict', { scenarioRid: rid });
      if (result !== 'committed') throw unavailable();
    },
  };
}
