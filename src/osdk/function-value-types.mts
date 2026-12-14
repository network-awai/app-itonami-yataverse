import { StoreError } from './store.mts';
import { requireStreamingQueryPreview } from './streaming-query.mts';

const routePattern = /^\/api\/v2\/functions\/valueTypes\/([^/]+)(?:\/versionIds\/([^/]+))?$/;
const previewFields = new Set(['preview', 'sdkPackageRid', 'sdkVersion']);

type TaggedValue = Readonly<{ type: string; [key: string]: unknown }>;
type ValueTypeVersion = Readonly<{
  rid: string;
  version: string;
  versionId: string;
  apiName: string;
  displayName: string;
  description?: string;
  baseType?: TaggedValue;
  constraints: readonly TaggedValue[];
}>;

/** Version history published in one ontology space, with its current version explicitly selected. */
export type FunctionValueType = Readonly<{
  ontologyRid: string;
  latestVersionId: string;
  versions: readonly ValueTypeVersion[];
}>;

export function functionValueTypeRoute(path: string) {
  const match = routePattern.exec(path);
  return match ? { rid: match[1], versionId: match[2] } : undefined;
}

type ValueTypeRoute = NonNullable<ReturnType<typeof functionValueTypeRoute>>;

export function parseFunctionValueTypes(value: unknown): readonly FunctionValueType[] {
  if (value === undefined) return [];
  if (typeof value !== 'string') throw new Error('Expected JSON Function Value Type configuration');
  const definitions = JSON.parse(value);
  if (!Array.isArray(definitions)) throw new Error('Expected a Function Value Type array');
  return definitions;
}

function isTaggedValue(value: unknown): value is TaggedValue {
  return value !== null && typeof value === 'object' && 'type' in value && typeof value.type === 'string';
}

export function registerFunctionValueTypes(definitions: readonly FunctionValueType[] = []) {
  const catalog = new Map<string, {
    ontologyRid: string;
    latestVersionId: string;
    versions: Map<string, ValueTypeVersion>;
  }>();
  for (const registration of definitions) {
    if (!registration || typeof registration.ontologyRid !== 'string' || !registration.ontologyRid
      || typeof registration.latestVersionId !== 'string' || !Array.isArray(registration.versions)) {
      throw new Error('Invalid Function Value Type registration');
    }
    const { ontologyRid, latestVersionId, versions } = registration;
    const rid = versions[0]?.rid;
    if (typeof rid !== 'string' || !rid || catalog.has(rid)) throw new Error('Invalid or duplicate Function Value Type RID');
    const versionMap = new Map<string, ValueTypeVersion>();
    for (const value of versions) {
      if (!value) throw new Error('Invalid Function Value Type version');
      const { rid: entryRid, versionId, version, apiName, displayName, description, baseType, constraints } = value;
      if (entryRid !== rid || typeof versionId !== 'string' || !versionId || typeof version !== 'string' || !version
        || typeof apiName !== 'string' || !apiName || typeof displayName !== 'string' || versionMap.has(versionId)
        || (description !== undefined && typeof description !== 'string') || (baseType !== undefined && !isTaggedValue(baseType))
        || !Array.isArray(constraints) || !constraints.every(isTaggedValue)) {
        throw new Error('Invalid or duplicate Function Value Type version');
      }
      // Copy only fields on the SDK response. The catalog retains its published contents.
      versionMap.set(versionId, structuredClone({
        rid, versionId, version, apiName, displayName, description, baseType, constraints,
      }));
    }
    if (!versionMap.has(latestVersionId)) throw new Error('Unknown latest Function Value Type version ID');
    catalog.set(rid, { ontologyRid, latestVersionId, versions: versionMap });
  }
  return catalog;
}

// Functions stores versioned definitions. Ontology metadata exposes only the selected
// version, with a different discriminator for references and no internal version IDs.
function ontologyField(value: unknown, depth = 0): TaggedValue {
  const invalid = () => new StoreError(503, 'UNAVAILABLE', 'OntologyValueTypesUnavailable');
  if (!isTaggedValue(value) || depth > 64) throw invalid();
  const nested = (v: unknown): TaggedValue => ontologyField(v, depth + 1);
  const { type } = value;
  switch (type) {
    case 'date': case 'string': case 'byte': case 'double': case 'integer': case 'float':
    case 'long': case 'boolean': case 'binary': case 'short': case 'decimal': case 'timestamp':
      return { type };
    case 'valueTypeReference': return { type: 'reference' };
    case 'array': return { type, subType: nested(value.subType) };
    case 'optional': return { type, wrappedType: nested(value.wrappedType) };
    case 'map': return { type, keyType: nested(value.keyType), valueType: nested(value.valueType) };
    case 'union':
      if (!Array.isArray(value.memberTypes)) throw invalid();
      return { type, memberTypes: value.memberTypes.map(nested) };
    case 'struct':
      if (!Array.isArray(value.fields)) throw invalid();
      return { type, fields: value.fields.map(field => {
        if (!field || typeof field.name !== 'string') throw invalid();
        return { name: field.name, fieldType: nested(field.fieldType) };
      }) };
    default: throw invalid();
  }
}

function ontologyConstraint(value: TaggedValue, depth = 0): TaggedValue {
  if (!isTaggedValue(value) || depth > 64) throw new StoreError(503, 'UNAVAILABLE', 'OntologyValueTypesUnavailable');
  const { type } = value;
  switch (type) {
    case 'regex': return { type, pattern: value.pattern, partialMatch: value.partialMatch };
    case 'length': return { type, minimumLength: value.minimumLength, maximumLength: value.maximumLength };
    case 'range': return { type, minimumValue: value.minimumValue, maximumValue: value.maximumValue };
    case 'rid': case 'uuid': return { type };
    case 'enum': return { type, options: value.options };
    case 'array': return {
      type, minimumSize: value.minimumSize, maximumSize: value.maximumSize, uniqueValues: value.uniqueValues,
      valueConstraint: value.valueConstraint === undefined ? undefined
        : ontologyConstraint(value.valueConstraint as TaggedValue, depth + 1),
    };
    case 'struct': return { type, properties: value.fields };
    default: return { type: 'unsupported', unsupportedType: type, params: {} };
  }
}

export function ontologyValueTypes(catalog: ReturnType<typeof registerFunctionValueTypes>, ontologyRid: string) {
  const types = new Map<string, Record<string, unknown>>();
  for (const entry of catalog.values()) {
    if (entry.ontologyRid !== ontologyRid) continue;
    const current = entry.versions.get(entry.latestVersionId)!;
    // Functions can publish a version without a base type. Ontology requires fieldType.
    if (!current.baseType) continue;
    const { apiName, rid, displayName, description, version } = current;
    if (types.has(apiName)) throw new StoreError(503, 'UNAVAILABLE', 'OntologyValueTypesUnavailable');
    types.set(apiName, {
      apiName, rid, displayName, description, version, fieldType: ontologyField(current.baseType),
      constraints: current.constraints.map(item => ontologyConstraint(item)),
    });
  }
  return Object.fromEntries([...types].sort(([a], [b]) => a.localeCompare(b)));
}

export function readOntologyValueType(url: URL, catalog: ReturnType<typeof registerFunctionValueTypes>,
  ontologyRid: string, name?: string) {
  requireStreamingQueryPreview(url, previewFields);
  const types = ontologyValueTypes(catalog, ontologyRid);
  if (name === undefined) return { data: Object.values(types) };
  if (!Object.hasOwn(types, name)) {
    throw new StoreError(404, 'NOT_FOUND', 'ValueTypeNotFound', { valueType: name });
  }
  return types[name];
}

export function readFunctionValueType(
  route: ValueTypeRoute, url: URL, catalog: ReturnType<typeof registerFunctionValueTypes>,
  permitsOntology: (rid: string) => boolean,
) {
  requireStreamingQueryPreview(url, previewFields);
  let rid: string;
  let wantedVersion: string | undefined;
  try {
    rid = decodeURIComponent(route.rid);
    wantedVersion = route.versionId === undefined ? undefined : decodeURIComponent(route.versionId);
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath');
  }
  const entry = catalog.get(rid);
  const version = entry && permitsOntology(entry.ontologyRid)
    ? entry.versions.get(wantedVersion ?? entry.latestVersionId) : undefined;
  if (version) return version;
  if (wantedVersion === undefined) {
    throw new StoreError(404, 'NOT_FOUND', 'ValueTypeNotFound', { valueTypeRid: rid });
  }
  throw new StoreError(404, 'NOT_FOUND', 'VersionIdNotFound', { valueTypeRid: rid, versionIdVersionId: wantedVersion });
}
