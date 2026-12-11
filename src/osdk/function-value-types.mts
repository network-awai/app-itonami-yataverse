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
