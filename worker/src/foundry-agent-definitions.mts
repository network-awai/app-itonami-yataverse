import { StoreError } from '../../src/osdk/store.mts';
import { requireStreamingQueryPreview } from '../../src/osdk/streaming-query.mts';

export const AGENTS_READ_SCOPE = 'api:agents-read';
const definitionPath = /^\/api\/v2\/agents\/agentDefinitions\/([^/]+)\/versions\/([^/]+)$/;
const queryFields = new Set(['preview', 'ontology']);
const versionPattern = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/;

type RecordValue = Record<string, unknown>;
type Reader = { subject: string; clientId: string };
export type AgentReader = { subject: string; clientId?: string; agentApiNames?: readonly string[] };
export type AgentVersion = Readonly<{
  version: string;
  createdTime: string;
  createdBy: string;
  agentStateType: RecordValue;
  argumentDefinitions: RecordValue[];
  eventDefinitions: RecordValue[];
  contextItemDefinitions: RecordValue[];
}>;
type AgentDefinition = {
  readers: Reader[];
  writers: Reader[];
  versions: Map<string, AgentVersion>;
};
type Catalog = Map<string, AgentDefinition>;

function record(value: unknown): value is RecordValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function records(value: unknown): value is RecordValue[] {
  return Array.isArray(value) && value.every(record);
}

function metadata(value: unknown): AgentVersion {
  if (!record(value)) throw new Error('Invalid agent version');
  const { version, createdTime, createdBy, agentStateType, argumentDefinitions, eventDefinitions, contextItemDefinitions } = value;
  if (typeof version !== 'string' || !versionPattern.test(version)
      || typeof createdTime !== 'string' || !Number.isFinite(Date.parse(createdTime))
      || !nonempty(createdBy) || !record(agentStateType) || !nonempty(agentStateType.type)
      || (argumentDefinitions !== undefined && !records(argumentDefinitions))
      || (eventDefinitions !== undefined && !records(eventDefinitions))
      || (contextItemDefinitions !== undefined && !records(contextItemDefinitions))) {
    throw new Error('Invalid agent version');
  }
  return {
    version, createdTime, createdBy, agentStateType,
    argumentDefinitions: argumentDefinitions ?? [],
    eventDefinitions: eventDefinitions ?? [],
    contextItemDefinitions: contextItemDefinitions ?? [],
  };
}

function parseCatalog(source: unknown, ontologyRid: string): Catalog {
  const catalog: Catalog = new Map();
  if (source === undefined) return catalog;
  const entries: unknown = typeof source === 'string' ? JSON.parse(source) : undefined;
  if (!records(entries)) throw new Error('Invalid agent catalog');
  for (const { ontology, apiName, readers, writers = [], versions } of entries) {
    if (ontology !== ontologyRid || typeof apiName !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(apiName)
        || catalog.has(apiName) || !records(readers) || !readers.length
        || !records(writers) || !Array.isArray(versions) || !versions.length) {
      throw new Error('Invalid or duplicate agent definition');
    }
    const grants = (entries: RecordValue[]) => entries.map(({ subject, clientId }) => {
      if (!nonempty(subject) || !nonempty(clientId)) throw new Error('Invalid agent reader');
      return { subject, clientId };
    });
    const versionMap = new Map<string, AgentVersion>();
    for (const value of versions) {
      const version = metadata(value);
      if (versionMap.has(version.version)) throw new Error('Duplicate agent version');
      versionMap.set(version.version, version);
    }
    catalog.set(apiName, { readers: grants(readers), writers: grants(writers), versions: versionMap });
  }
  return catalog;
}

export function agentDefinitionVersionRoute(path: string) {
  return definitionPath.exec(path);
}

export function readAgentDefinitionVersion(
  route: RegExpExecArray, url: URL, config: unknown,
  ontology: { rid: string; apiName: string }, reader: AgentReader,
): AgentVersion {
  requireStreamingQueryPreview(url, queryFields);
  const selector = url.searchParams.get('ontology');
  if (!selector || (selector !== ontology.rid && selector !== ontology.apiName)) {
    throw new StoreError(404, 'NOT_FOUND', 'OntologyNotFound', { apiName: selector ?? '' });
  }
  let agentDefinitionApiName: string;
  let agentDefinitionVersionVersion: string;
  try {
    agentDefinitionApiName = decodeURIComponent(route[1]);
    agentDefinitionVersionVersion = decodeURIComponent(route[2]);
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath');
  }
  return permittedAgentVersion(config, ontology.rid, reader, agentDefinitionApiName, agentDefinitionVersionVersion);
}

export function permittedAgentVersion(
  config: unknown, ontologyRid: string, reader: AgentReader,
  agentDefinitionApiName: string, agentDefinitionVersionVersion: string, writeError?: string,
): AgentVersion {
  let catalog: Catalog;
  try {
    catalog = parseCatalog(config, ontologyRid);
  } catch {
    throw new StoreError(503, 'UNAVAILABLE', 'AgentDefinitionsUnavailable');
  }
  const definition = catalog.get(agentDefinitionApiName);
  const permits = (grant: Reader) => grant.subject === reader.subject && grant.clientId === reader.clientId;
  if (!definition?.readers.some(permits) || (reader.agentApiNames && !reader.agentApiNames.includes(agentDefinitionApiName))) {
    throw new StoreError(404, 'NOT_FOUND', 'AgentDefinitionNotFound', { agentDefinitionApiName });
  }
  if (writeError && !definition.writers.some(permits)) {
    throw new StoreError(403, 'PERMISSION_DENIED', writeError);
  }
  const version = definition.versions.get(agentDefinitionVersionVersion);
  if (!version) {
    throw new StoreError(404, 'NOT_FOUND', 'AgentDefinitionVersionNotFound',
      { agentDefinitionApiName, agentDefinitionVersionVersion });
  }
  return version;
}
