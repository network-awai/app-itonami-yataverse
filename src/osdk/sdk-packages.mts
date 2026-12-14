// Standalone npm SDK publications consumed by the TypeScript generator.
// These two Conjure GETs are separate from the ontology metadata endpoints.
import semver from 'semver';
import { StoreError } from './store.mts';

export interface StandaloneSdkPackage {
  rid: string;
  repositoryRid: string;
  packageName: string;
  versions: {
    version: string;
    ontologyRid: string;
    objectTypes?: string[];
    interfaceTypes?: string[];
    linkTypes?: string[];
    actionTypes?: string[];
    functions?: string[];
    sdkPackages?: Record<string, string>;
    npmPackageName: string;
    npmGeneratorVersion: string;
    generatedAt: string;
    enableBetaFeatures?: boolean;
  }[];
}

type Lookup = { packageRid: string } | { repositoryRid: string; packageName: string; version: string };

const root = '/third-party-application-service/api/sdks/';
export function sdkLookup(path: string): Lookup | undefined {
  if (!path.startsWith(root)) return;
  const parts = path.slice(root.length).split('/');
  if (parts.length === 2 && parts[0] === 'packages') return { packageRid: parts[1] };
  if (parts.length === 3) return { repositoryRid: parts[0], packageName: parts[1], version: parts[2] };
}

function unavailable(): never {
  throw new StoreError(503, 'UNAVAILABLE', 'SdkCatalogUnavailable');
}

function rid(value: unknown): value is string {
  return typeof value === 'string' && /^ri\.[A-Za-z0-9_.-]+$/.test(value);
}

function names(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(rid)) unavailable();
  return [...value];
}

function version(value: unknown): value is string {
  return typeof value === 'string' && /^\d/.test(value) && value.trim() === value && semver.valid(value) !== null;
}

function sdkVersion(pkg: Omit<StandaloneSdkPackage, 'versions'>, data: StandaloneSdkPackage['versions'][number]) {
  if (!version(data?.version) || !rid(data.ontologyRid)
      || typeof data.npmPackageName !== 'string' || !/^(?:@[\w.-]+\/)?[\w.-]+$/.test(data.npmPackageName)
      || typeof data.npmGeneratorVersion !== 'string' || !data.npmGeneratorVersion
      || typeof data.generatedAt !== 'string' || !Number.isFinite(Date.parse(data.generatedAt))
      || (data.enableBetaFeatures !== undefined && typeof data.enableBetaFeatures !== 'boolean')) unavailable();
  const dependencies = data.sdkPackages === undefined ? {} : data.sdkPackages;
  if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)
      || !Object.entries(dependencies).every(([id, v]) => rid(id) && version(v))) unavailable();
  const ontologyV2 = {
    ontologyRid: data.ontologyRid, objectTypes: names(data.objectTypes), interfaceTypes: names(data.interfaceTypes),
    linkTypes: names(data.linkTypes), actionTypes: names(data.actionTypes), functions: names(data.functions),
    sdkPackages: { ...dependencies },
  };
  return {
    sdkPackageRid: pkg.rid, repositoryRid: pkg.repositoryRid, packageName: pkg.packageName, version: data.version,
    inputs: { dataScope: { type: 'ontologyV2', ontologyV2 } },
    npm: {
      npmPackageName: data.npmPackageName, npmGeneratorVersion: data.npmGeneratorVersion,
      status: { type: 'success', success: { timestamp: data.generatedAt } },
      enableBetaFeatures: data.enableBetaFeatures ?? false,
    },
  };
}

// Build both indexes from the same declarations. Neither response contains the
// reader list, sibling versions, or any other fields supplied by the operator.
export function sdkCatalog(packages: readonly StandaloneSdkPackage[], ontologies: ReadonlySet<string>) {
  if (!Array.isArray(packages)) unavailable();
  const byRid = new Map<string, Omit<StandaloneSdkPackage, 'versions'>>();
  const byName = new Map<string, Map<string, ReturnType<typeof sdkVersion>>>();
  for (const item of packages) {
    if (!rid(item?.rid) || !rid(item.repositoryRid) || typeof item.packageName !== 'string'
        || item.packageName.length > 100 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(item.packageName)
        || !Array.isArray(item.versions)) unavailable();
    const key = item.repositoryRid + '/' + item.packageName;
    if (byRid.has(item.rid) || byName.has(key)) unavailable();
    const pkg = { rid: item.rid, repositoryRid: item.repositoryRid, packageName: item.packageName };
    const versions = new Map<string, ReturnType<typeof sdkVersion>>();
    for (const data of item.versions) {
      const sdk = sdkVersion(pkg, data);
      if (!ontologies.has(data.ontologyRid) || versions.has(data.version)) unavailable();
      versions.set(data.version, sdk);
    }
    byRid.set(item.rid, pkg);
    byName.set(key, versions);
  }
  return (lookup: Lookup) => {
    const found = 'packageRid' in lookup ? byRid.get(lookup.packageRid)
      : byName.get(lookup.repositoryRid + '/' + lookup.packageName)?.get(lookup.version);
    if (!found) throw new StoreError(404, 'NOT_FOUND', 'packageRid' in lookup ? 'SdkPackageNotFound' : 'SdkNotFound');
    return found;
  };
}

// The generator resolves package identity and version independently. A grant
// on the package RID confers no access to the repository and vice versa.
export function readPublishedSdk(lookup: Lookup, raw: string | undefined, ontologyRid: string,
  caller: { issuer: string; subject: string; clientId?: string }) {
  if (!raw) throw new StoreError(404, 'NOT_FOUND', 'EndpointNotFound');
  let catalog: { packages: StandaloneSdkPackage[]; readers: Array<{
    issuer: string; subject: string; clientId: string; packageRids?: string[]; repositoryRids?: string[];
  }> };
  try { catalog = JSON.parse(raw); } catch { unavailable(); }
  if (!Array.isArray(catalog?.readers)) unavailable();
  const allowed = caller.clientId && catalog.readers.some(reader =>
    reader?.issuer === caller.issuer && reader.subject === caller.subject && reader.clientId === caller.clientId
      && ('packageRid' in lookup ? names(reader.packageRids).includes(lookup.packageRid)
        : names(reader.repositoryRids).includes(lookup.repositoryRid)));
  if (!allowed) throw new StoreError(403, 'PERMISSION_DENIED', 'StandaloneSdkPermissionDenied');
  return sdkCatalog(catalog.packages, new Set([ontologyRid]))(lookup);
}
