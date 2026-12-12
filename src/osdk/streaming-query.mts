import semver, { type Range } from 'semver';
import { StoreError } from './store.mts';

export const STREAMING_QUERY_ROUTE = /^\/api\/v2\/functions\/queries\/([A-Za-z0-9_-]+)\/(streamingExecute(?:Events)?)$/;
export const FUNCTIONS_EXECUTE_SCOPE = 'api:functions-execute';
export const FUNCTION_EVENT_STREAM = 'text/event-stream';

export type QuerySelection = {
  version?: string;
  latestVersionResolution: 'SEMANTIC_VERSION' | 'PUBLISH_TIME';
  includePrerelease?: boolean;
};

export type OntologyQuerySelection = {
  kind: 'ontologyQuery';
  version?: string;
  execution?: { range?: Range };
};

type StreamingQueryRequest = QuerySelection & {
  ontology?: string;
  branch?: string;
  parameters: Record<string, unknown>;
};

type QueryVersion = {
  apiName: string;
  version?: string;
  publishedAt?: string;
};

const semanticVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*))?(?:\+[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/;
const queryFields = new Set(['preview', 'transactionId', 'sdkPackageRid', 'sdkVersion']);
const bodyFields = new Set(['ontology', 'branch', 'version', 'parameters', 'latestVersionResolution', 'includePrerelease']);

function invalid(field: string): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidStreamingExecuteQueryRequest', { field });
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function requireStreamingQueryPreview(url: URL, fields = queryFields) {
  const query = url.searchParams;
  const previews = query.getAll('preview');
  if (previews.length !== 1 || previews[0] !== 'true') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
  }
  for (const [name, value] of query) {
    if (!fields.has(name) || !value || query.getAll(name).length !== 1) invalid(name);
  }
}

export function parseStreamingQueryRequest(value: unknown, allowsOntology = true): StreamingQueryRequest {
  if (!record(value)) invalid('body');
  for (const field of Object.keys(value)) {
    if (!bodyFields.has(field) || (field === 'ontology' && !allowsOntology)) invalid(field);
  }
  const { ontology, branch, version, parameters, includePrerelease } = value;
  const latestVersionResolution = value.latestVersionResolution === undefined ? 'SEMANTIC_VERSION' : value.latestVersionResolution;
  const request: StreamingQueryRequest = {
    ontology: undefined, branch: undefined, version: undefined, parameters: {},
    latestVersionResolution: 'SEMANTIC_VERSION', includePrerelease: undefined,
  };
  if (ontology !== undefined) {
    if (typeof ontology !== 'string' || !ontology.trim()) invalid('ontology');
    request.ontology = ontology;
  }
  if (branch !== undefined) {
    if (typeof branch !== 'string' || !branch.trim()) invalid('branch');
    request.branch = branch;
  }
  if (version !== undefined) {
    if (typeof version !== 'string' || !semanticVersion.test(version)) invalid('version');
    request.version = version;
  }
  if (parameters !== undefined) {
    if (!record(parameters)) invalid('parameters');
    request.parameters = parameters;
  }
  if (latestVersionResolution !== 'SEMANTIC_VERSION' && latestVersionResolution !== 'PUBLISH_TIME') invalid('latestVersionResolution');
  request.latestVersionResolution = latestVersionResolution;
  if (includePrerelease !== undefined) {
    if (typeof includePrerelease !== 'boolean' || version !== undefined) invalid('includePrerelease');
    request.includePrerelease = includePrerelease;
  }
  return request;
}

function numericCompare(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : Number(a > b));
}

function compareSemanticVersions(a: RegExpExecArray, b: RegExpExecArray): number {
  const core = numericCompare(a[1], b[1]) || numericCompare(a[2], b[2]) || numericCompare(a[3], b[3]);
  if (core || a[4] === b[4]) return core;
  if (!a[4] || !b[4]) return a[4] ? -1 : 1;
  const left = a[4].split('.');
  const right = b[4].split('.');
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    const x = left[i], y = right[i];
    if (x === y) continue;
    const xNumber = /^\d+$/.test(x), yNumber = /^\d+$/.test(y);
    if (xNumber && yNumber) return numericCompare(x, y);
    if (xNumber !== yNumber) return xNumber ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return left.length - right.length;
}

export function selectStreamingQuery<T extends QueryVersion>(
  definitions: Iterable<T>, apiName: string, selection: QuerySelection,
): T | undefined {
  const candidates = [...definitions].filter(definition => definition?.apiName === apiName);
  if (selection.version !== undefined) return candidates.find(definition => (definition.version ?? '1.0.0') === selection.version);
  const byPublishTime = selection.latestVersionResolution === 'PUBLISH_TIME';
  const includePrerelease = selection.includePrerelease ?? byPublishTime;
  const versions = candidates.flatMap(definition => {
    const version = semanticVersion.exec(definition.version ?? '1.0.0');
    return version && (!version[4] || includePrerelease) ? [{ definition, version }] : [];
  });
  if (byPublishTime && versions.length > 1) {
    const dated = versions.map(entry => ({ ...entry, time: Date.parse(entry.definition.publishedAt ?? '') }));
    if (dated.some(entry => !Number.isFinite(entry.time))) {
      throw new StoreError(503, 'UNAVAILABLE', 'QueryPublishTimeUnavailable', { queryApiName: apiName });
    }
    return dated.sort((a, b) => b.time - a.time || compareSemanticVersions(b.version, a.version))[0].definition;
  }
  return versions.sort((a, b) => compareSemanticVersions(b.version, a.version))[0]?.definition;
}

function invalidOntologyQueryVersion(): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidQueryVersion', { parameter: 'version' });
}

export function ontologyQueryExecution(query: URLSearchParams): OntologyQuerySelection {
  const versions = query.getAll('version');
  const [version] = versions;
  if (versions.length > 1 || (version !== undefined && !version.trim())) invalidOntologyQueryVersion();
  if (version === undefined) return { kind: 'ontologyQuery' };
  try {
    return { kind: 'ontologyQuery', version, execution: { range: new semver.Range(version) } };
  } catch (failure) {
    if (!(failure instanceof TypeError)) throw failure;
    // Older registrations may have a literal version that is not an npm range.
    return { kind: 'ontologyQuery', version, execution: {} };
  }
}

export function selectOntologyQueryVersion<T extends QueryVersion>(
  definitions: Iterable<T>, apiName: string, selection?: string | OntologyQuerySelection,
): T | undefined {
  const candidates = [...definitions].filter(definition => definition?.apiName === apiName);
  const version = typeof selection === 'string' ? selection : selection?.version;
  if (typeof selection === 'object' && selection.execution && version !== undefined) {
    const registeredVersion = (definition: T) => definition.version ?? '1.0.0';
    const { range } = selection.execution;
    if (!range || semver.valid(version)) {
      const exact = candidates.find(definition => registeredVersion(definition) === version);
      if (exact) return exact;
    }
    if (!range) invalidOntologyQueryVersion();
    const highest = semver.maxSatisfying(candidates.map(registeredVersion), range);
    return highest === null ? undefined : candidates.find(definition => registeredVersion(definition) === highest);
  }
  // Legacy SQL definitions can have no recorded publication time.
  const hasPublicationTimes = candidates.every(definition => Number.isFinite(Date.parse(definition.publishedAt ?? '')));
  return selectStreamingQuery(candidates, apiName, {
    version,
    latestVersionResolution: hasPublicationTimes ? 'PUBLISH_TIME' : 'SEMANTIC_VERSION',
  });
}

export function queryNotFound(queryApiName: string): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'QueryTypeNotFound', { queryType: queryApiName });
}

export function functionDataEvent(value: unknown): string {
  return `data: ${JSON.stringify({ type: 'data', value })}\n\n`;
}

export function functionErrorEvent(
  errorCode: string, errorName: string, parameters: Record<string, unknown> = {}, errorDescription?: string,
): string {
  const event = { type: 'error', errorCode, errorName, errorInstanceId: crypto.randomUUID(), errorDescription, parameters };
  return `data: ${JSON.stringify(event)}\n\n`;
}
