import { CODEC_DAG_CBOR, parseCid } from '../../src/cid.mts';
import { snapshotCarLimit, applyOntologyOverlay, findOntologyBranch, firstOntologyFallbackBranch } from '../../src/ontology.mts';
import { openPrivateOntologyCar } from '../../src/osdk/private-ontology-car.mts';
import { isScenarioRid } from '../../src/osdk/scenario-wire.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { readDenied } from './read-deny.mts';
import { accessViewRevision, parsePrivateAccessView, projectPrivateAccessView, restrictedOntologySnapshot,
  type PrivateAccessView } from './foundry-private-access-view.mts';
import { restoreScenarioLinks } from './foundry-saved-links.mts';
import { isMainBranch } from './foundry-main-writeback.mts';
import type { ScenarioBasis } from './foundry-scenarios.mts';
import type { WORKER_SNAPSHOT_LIMITS } from './ontology.mts';

type ScenarioGrant = { revision: string | null; view: PrivateAccessView };
type Reader = {
  subject: string; clientId: string; view?: PrivateAccessView;
  branches?: ReadonlyMap<string, PrivateAccessView>;
  scenarios?: ReadonlyMap<string, ScenarioGrant>;
};
export type SnapshotReader = { ontologyRid: string; subject: string; clientId?: string };
export type SnapshotBranchSelection = string | string[];
export type SnapshotScenarioSelection = {
  rid: string;
  requestedBranch?: string;
  state: ScenarioBasis & { revision: string | null };
};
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
      const identities = new Set<string>();
      const parsedReaders = readers.map(reader => {
        const { subject, clientId } = reader;
        const identity = JSON.stringify([subject, clientId]);
        if (identities.has(identity)) throw unavailable();
        identities.add(identity);
        const view = Object.hasOwn(reader, 'view') ? parsePrivateAccessView(reader.view) : undefined;
        let branches: Reader['branches'];
        if (Object.hasOwn(reader, 'branches')) {
          if (!view || !reader.branches || typeof reader.branches !== 'object' || Array.isArray(reader.branches)) throw unavailable();
          branches = new Map(Object.entries(reader.branches).map(([name, branchView]) => {
            if (isMainBranch(name) || !name) throw unavailable();
            return [name, parsePrivateAccessView(branchView)];
          }));
        }
        let scenarios: Reader['scenarios'];
        if (Object.hasOwn(reader, 'scenarios')) {
          if (!view || !reader.scenarios || typeof reader.scenarios !== 'object' || Array.isArray(reader.scenarios)) throw unavailable();
          scenarios = new Map(Object.entries(reader.scenarios).map(([rid, value]) => {
            if (!isScenarioRid(rid) || !value || typeof value !== 'object'
                || Object.keys(value).length !== 2 || !('revision' in value) || !('view' in value)
                || (value.revision !== null && (typeof value.revision !== 'string' || !value.revision))) throw unavailable();
            return [rid, { revision: value.revision, view: parsePrivateAccessView(value.view) }];
          }));
        }
        return { subject, clientId, view, branches, scenarios };
      });
      return [cid, parsedReaders];
    }));
  } catch {
    throw unavailable();
  }
}

function configuredReader(env: PrivateSnapshotSettings, cid: string, reader: SnapshotReader): Reader | undefined {
  const allowed = readersByBasis(env.FOUNDRY_PRIVATE_SNAPSHOTS).get(cid);
  if (!allowed) return undefined;
  const grant = allowed.find(entry => entry.subject === reader.subject && entry.clientId === reader.clientId);
  if (!grant) throw denied();
  return grant;
}

/** Validate access to an explicitly private basis. Return false for a public basis. */
export function requirePrivateSnapshotReader(env: PrivateSnapshotSettings, cid: string, reader: SnapshotReader): boolean {
  return configuredReader(env, cid, reader) !== undefined;
}

function assertReadable(cid: string, env: PrivateSnapshotSettings) {
  const refusal = readDenied(cid, env);
  if (refusal?.[0] === 451) throw new StoreError(451, 'PERMISSION_DENIED', 'SnapshotUnavailable');
  if (refusal) throw unavailable();
}

// The encrypted envelope can be larger than any individual block. Fill one
// bounded buffer for a known identity response instead of retaining every
// chunk and a second concatenated copy. Never trust the declared length alone.
export async function readPrivateEnvelope(response: Response, cap: number, read: ReadBody) {
  const header = response.headers.get('content-length');
  if (header === null || response.headers.has('content-encoding')) return read(response, cap);
  const length = Number(header);
  if (!/^[0-9]+$/.test(header) || !Number.isSafeInteger(length) || length <= 0 || length > cap || !response.body) {
    await response.body?.cancel();
    return null;
  }
  const bytes = new Uint8Array(length);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return offset === length ? bytes : null;
      if (value.length > length - offset) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function readPrivateOntologySnapshot(env: PrivateSnapshotSettings, cid: string, reader: SnapshotReader,
  openStore: () => Storage | null, read: ReadBody, limits: typeof WORKER_SNAPSHOT_LIMITS,
  selection?: SnapshotBranchSelection, scenario?: SnapshotScenarioSelection,
) {
  const grant = configuredReader(env, cid, reader);
  if (!grant) return undefined;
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
    const envelope = await readPrivateEnvelope(response, Math.ceil(snapshotCarLimit(limits) * 4 / 3) + 4096, read);
    if (!envelope) throw unavailable();
    snapshot = await openPrivateOntologyCar(envelope, reader.ontologyRid, cid, env.FOUNDRY_PRIVATE_SNAPSHOT_KEY, limits);
  } catch {
    throw unavailable();
  }
  for (const blockCid of snapshot.blocks.keys()) assertReadable(blockCid, env);
  if (snapshot.packedFacts) assertReadable(snapshot.packedFacts.contentCid, env);
  if (snapshot.packedRdf) assertReadable(snapshot.packedRdf.contentCid, env);
  if (snapshot.parentBasisCid) assertReadable(snapshot.parentBasisCid, env);
  if (!grant.view) return snapshot;
  const revision = accessViewRevision(env.FOUNDRY_PRIVATE_SNAPSHOTS)!;
  const branch = scenario ? scenario.state.branch
    : Array.isArray(selection) ? firstOntologyFallbackBranch(snapshot.branches, selection) : selection;
  const main = isMainBranch(branch);
  const overlay = main ? undefined : findOntologyBranch(snapshot.branches, branch);
  const canonicalName = overlay
    ? Object.keys(snapshot.branches ?? {}).find(name => snapshot.branches[name] === overlay)
    : undefined;
  if (!main && canonicalName === undefined) throw restrictedOntologySnapshot();
  let view = main ? grant.view : canonicalName ? grant.branches?.get(canonicalName) : undefined;
  if (scenario) {
    const authorization = grant.scenarios?.get(scenario.rid);
    if (!authorization || scenario.state.basisCid !== cid || authorization.revision !== scenario.state.revision) {
      throw restrictedOntologySnapshot();
    }
    if (scenario.requestedBranch !== undefined) {
      const sameBranch = main ? isMainBranch(scenario.requestedBranch)
        : findOntologyBranch(snapshot.branches, scenario.requestedBranch) === overlay;
      if (!sameBranch) throw new StoreError(400, 'INVALID_ARGUMENT', 'ScenarioBranchMismatch', { branch: scenario.requestedBranch });
    }
    view = authorization.view;
  }
  if (!view) throw restrictedOntologySnapshot();
  try {
    const branchIdentity = canonicalName ? { name: canonicalName, rid: overlay.rid } : undefined;
    const scenarioIdentity = scenario ? { rid: scenario.rid, revision: scenario.state.revision } : undefined;
    // Apply legacy FK edits before redaction, never reattach their edges to
    // filtered tables when a property or an endpoint was not granted.
    const saved = scenario && restoreScenarioLinks(snapshot, overlay, scenario.state);
    const effectiveOverlay = saved ? {
      ...overlay, edits: [...(overlay?.edits ?? []), ...(saved.baseEdits ?? []), ...(saved.edits ?? [])],
    } : overlay;
    const projected = projectPrivateAccessView(applyOntologyOverlay(snapshot, effectiveOverlay), view, revision, limits, branchIdentity, scenarioIdentity);
    // The projection is new for this request. Spreading it would load its RDF.
    return saved ? Object.assign(projected, {
      accessViewLinkEdits: [...(saved.baseLinkEdits ?? []), ...(saved.linkEdits ?? [])],
    }) : projected;
  } catch {
    throw unavailable();
  }
}
