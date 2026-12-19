import { StoreError } from '../../src/osdk/store.mts';
import type { ScenarioRevision } from './foundry-scenarios.mts';

export interface PublicationRevision {
  revision: string;
  basisCid: string;
  parentBasisCid?: string;
}

export interface MainPublicationState {
  publication: PublicationRevision | null;
  revision: ScenarioRevision | null;
}

interface PublicationCoordinator {
  getMainState(): Promise<MainPublicationState>;
  compareAndSetPublication(expected: string | null, mainRevision: string | null, next: PublicationRevision):
    Promise<'committed' | 'conflict' | 'unchanged'>;
}

interface PublicationSettings {
  FOUNDRY_PUBLICATIONS_ENABLED?: string;
  FOUNDRY_SNAPSHOT_CID?: string;
  FOUNDRY_ADDITIONAL_SNAPSHOT_CID?: string;
  FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS?: string;
  FOUNDRY_PARENT_SNAPSHOT_CID?: string;
  FOUNDRY_SCENARIO_REVISIONS?: { getByName(name: string): PublicationCoordinator };
}

export const mainPublicationPin = Symbol('foundryMainPublicationPin');
export const publicationUnavailable = () => new StoreError(503, 'UNAVAILABLE', 'OntologyPublicationUnavailable');

function approvedCids(env: PublicationSettings): Array<string | undefined> {
  const additional = typeof env.FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS === 'string'
    ? env.FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS.split(',').map(cid => cid.trim()).filter(Boolean) : [];
  return [env.FOUNDRY_SNAPSHOT_CID, env.FOUNDRY_ADDITIONAL_SNAPSHOT_CID, ...additional];
}

export function approvedSnapshot(env: PublicationSettings, requested = env.FOUNDRY_SNAPSHOT_CID) {
  return env.FOUNDRY_SNAPSHOT_CID && approvedCids(env).includes(requested) ? requested : undefined;
}

export function publicationEnabled(env: PublicationSettings): boolean {
  return env.FOUNDRY_PUBLICATIONS_ENABLED === 'true';
}

export function publicationScope<T extends PublicationSettings>(config: T, state: MainPublicationState) {
  const publication = state.publication;
  if (publication && !approvedSnapshot(config, publication.basisCid)) throw publicationUnavailable();
  const current = publication?.basisCid ?? config.FOUNDRY_SNAPSHOT_CID;
  const parent = current === config.FOUNDRY_SNAPSHOT_CID ? config.FOUNDRY_PARENT_SNAPSHOT_CID : publication?.parentBasisCid;
  return {
    ...config,
    FOUNDRY_SNAPSHOT_CID: current,
    FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS: approvedCids(config).filter(Boolean).join(','),
    FOUNDRY_PARENT_SNAPSHOT_CID: parent && (current === config.FOUNDRY_SNAPSHOT_CID || approvedSnapshot(config, parent))
      ? parent : undefined,
    [mainPublicationPin]: state,
  };
}

export function publicationCoordinator(config: PublicationSettings, name: string): PublicationCoordinator {
  if (!config.FOUNDRY_SCENARIO_REVISIONS) throw publicationUnavailable();
  return config.FOUNDRY_SCENARIO_REVISIONS.getByName(name);
}

export async function loadPublicationScope<T extends PublicationSettings>(config: T, name: string) {
  if (!publicationEnabled(config)) return config;
  try {
    const state = await publicationCoordinator(config, name).getMainState();
    return publicationScope(config, state);
  } catch {
    throw publicationUnavailable();
  }
}
