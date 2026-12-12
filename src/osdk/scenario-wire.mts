// Scenario request and identifier contract shared by the Worker and loopback.
import { MAX_SCENARIO_AGE_MS } from './object-revisions.mts';
import { StoreError } from './store.mts';

export const SCENARIO_RID_PREFIX = 'ri.actions..scenario.';
const scenarioRid = /^ri\.actions\.\.scenario\.[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export function isScenarioRid(value: unknown): value is string {
  return typeof value === 'string' && scenarioRid.test(value);
}

export function scenarioNotFound(rid: unknown): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'OntologyScenarioNotFound', { scenarioRid: rid });
}

export function scenarioQueryParameters(search: URLSearchParams, paginated = false): void {
  const allowed = paginated ? ['preview', 'pageSize', 'pageToken'] : ['preview'];
  for (const [key, value] of search) {
    if (!allowed.includes(key) || search.getAll(key).length !== 1 || (key === 'preview' && value !== 'true')) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: key });
    }
  }
}

export function parseScenarioCreate(body: Record<string, unknown>, now: number): { branch?: string; expiresAt: number } {
  const { base, expireAfter } = body;
  let branch: string | undefined;
  if (base !== undefined) {
    const spec = base as Record<string, unknown> | null;
    if (spec?.type !== 'branch' || typeof spec.branch !== 'string' || !spec.branch) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidOntologyScenarioBase');
    }
    branch = spec.branch;
  }
  const expiresAt = expireAfter === undefined ? now + MAX_SCENARIO_AGE_MS
    : typeof expireAfter === 'string' && timestamp.test(expireAfter) ? Date.parse(expireAfter) : Number.NaN;
  if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + MAX_SCENARIO_AGE_MS) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidOntologyScenarioExpiration');
  }
  return { branch, expiresAt };
}
