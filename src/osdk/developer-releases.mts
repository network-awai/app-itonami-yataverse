// Foundry Website metadata and the OSDK CLI's Widget Registry read contract.
// Only publication metadata is returned. Never serve application bytes here.
import { websiteDenied, websiteMethod, websiteOperation, websiteRoute, type WebsiteIO, type WebsiteRoute } from './website-versions.mts';
import { StoreError } from './store.mts';

interface Locator { repositoryRid: string; repositoryVersion: string }
interface Release { version: string; locator: Locator; description?: string }
export interface DeveloperReleases {
  websites?: readonly {
    applicationRid: string;
    managed?: boolean;
    subdomains: readonly string[];
    deployedVersion?: string;
    versions: readonly string[];
  }[];
  widgetSets?: readonly {
    widgetSetRid: string;
    defaultBranch?: string;
    releases: readonly (Release & { branch?: string })[];
  }[];
}

type Route = WebsiteRoute
  | { kind: 'releases' | 'release'; rid: string; version?: string };
export function developerRoute(path: string, method = 'GET'): Route | undefined {
  const site = websiteRoute(path, method);
  if (site) return site;
  const set = /^\/api\/v2\/widgets\/widgetSets\/([\w.-]+)\/releases(?:\/([^/]+))?$/.exec(path);
  if (set) return { kind: set[2] ? 'release' : 'releases', rid: set[1], version: set[2] };
}

export function isSite(route: Route): route is WebsiteRoute {
  return route.kind !== 'release' && route.kind !== 'releases';
}

export function developerScope(route: Route) {
  // Widget scope is local policy. The CLI declares the API but not a public OAuth scope.
  return isSite(route) ? 'third-party-application:deploy-application-website' : 'yataverse:widget-releases-read';
}

function unavailable(): never {
  throw new StoreError(503, 'UNAVAILABLE', 'DeveloperReleasesUnavailable');
}

function name(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
}
function rid(value: unknown): value is string {
  return name(value) && /^ri\.[\w.-]+$/.test(value);
}

function parameters(route: Route, query: URLSearchParams) {
  const list = route.kind === 'versions' || route.kind === 'releases';
  for (const [key, value] of query) {
    const allowed = key === 'preview' ? value === 'true'
      : key === 'version' ? route.kind === 'uploadVersion' || route.kind === 'uploadSnapshotVersion'
      : key === 'snapshotIdentifier' ? route.kind === 'uploadSnapshotVersion'
      : key === 'branch' ? route.kind === 'releases'
      : list && (key === 'pageSize' || key === 'pageToken');
    if (!allowed || !name(value) || query.getAll(key).length !== 1) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidQueryParameter', { parameter: key });
    }
  }
}

async function page<T>(rows: T[], query: URLSearchParams, context: string[]) {
  const size = query.get('pageSize');
  if (size !== null && (!/^[1-9]\d*$/.test(size) || !Number.isSafeInteger(Number(size)))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize');
  }
  // Bind continuations to the filtered snapshot and principal. Authorization is
  // rechecked on every request, including when a continuation is presented.
  const token = query.get('pageToken');
  if (!token && (size === null || Number(size) >= rows.length)) return { data: rows };
  const cursor = async (offset: number) => {
    const bytes = new TextEncoder().encode(JSON.stringify([context, offset, rows]));
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const digest = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    return 'v1.' + offset + '.' + digest;
  };
  const start = token ? Number(token.split('.')[1]) : 0;
  if (token && (!Number.isSafeInteger(start) || start < 1 || start >= rows.length || token !== await cursor(start))) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageToken');
  }
  const end = size === null ? rows.length : start + Number(size);
  return { data: rows.slice(start, end), ...(end < rows.length ? { nextPageToken: await cursor(end) } : {}) };
}

export function developerCatalog(config: DeveloperReleases) {
  const sites = new Map<string, { subdomains: string[]; deployedVersion?: string; managed?: boolean; versions: string[] }>();
  type Entry = Release & { widgetSetRid: string };
  const sets = new Map<string, { defaultBranch: string; byVersion: Map<string, Entry>; branches: Map<string, Entry[]> }>();
  if (!config || typeof config !== 'object' || Array.isArray(config)
    || (config.websites !== undefined && !Array.isArray(config.websites))
    || (config.widgetSets !== undefined && !Array.isArray(config.widgetSets))) unavailable();
  for (const site of config.websites ?? []) {
    if (!rid(site?.applicationRid) || sites.has(site.applicationRid)
      || !Array.isArray(site.subdomains) || !site.subdomains.every(name)
      || !Array.isArray(site.versions) || !site.versions.every(name) || new Set(site.versions).size !== site.versions.length
      || (site.managed !== undefined && typeof site.managed !== 'boolean')
      || (site.managed && site.versions.length > 0)
      || (site.deployedVersion !== undefined && !site.versions.includes(site.deployedVersion))) unavailable();
    sites.set(site.applicationRid, {
      managed: site.managed, subdomains: [...site.subdomains], versions: [...site.versions], deployedVersion: site.deployedVersion,
    });
  }
  for (const set of config.widgetSets ?? []) {
    const defaultBranch = set?.defaultBranch === undefined ? 'main' : set.defaultBranch;
    if (!rid(set?.widgetSetRid) || sets.has(set.widgetSetRid) || !name(defaultBranch) || !Array.isArray(set.releases)) unavailable();
    const byVersion = new Map<string, Entry>();
    const branches = new Map<string, Entry[]>();
    for (const release of set.releases) {
      const branch = release?.branch === undefined ? defaultBranch : release.branch;
      if (!name(branch) || !name(release?.version) || ('widgetSetRid' in release && release.widgetSetRid !== set.widgetSetRid) || byVersion.has(release.version)
        || !rid(release.locator?.repositoryRid) || !name(release.locator.repositoryVersion)
        || (release.description !== undefined && typeof release.description !== 'string')) unavailable();
      const { repositoryRid, repositoryVersion } = release.locator;
      const entry = {
        widgetSetRid: set.widgetSetRid, version: release.version, locator: { repositoryRid, repositoryVersion },
        ...(release.description !== undefined ? { description: release.description } : {}),
      };
      byVersion.set(entry.version, entry);
      if (!branches.has(branch)) branches.set(branch, []);
      branches.get(branch)!.push(entry);
    }
    sets.set(set.widgetSetRid, { defaultBranch, byVersion, branches });
  }

  return async (route: Route, query: URLSearchParams, principal: string[] = [], io?: WebsiteIO) => {
    parameters(route, query);
    const context = [route.kind, route.rid, ...principal];
    if (isSite(route)) {
      const site = sites.get(route.rid);
      if (!site) throw new StoreError(404, 'NOT_FOUND', 'WebsiteNotFound', { thirdPartyApplicationRid: route.rid });
      return websiteOperation(route, query, site, io, rows => page(rows, query, context));
    }
    const set = sets.get(route.rid);
    if (!set) throw new StoreError(404, 'NOT_FOUND', 'WidgetSetNotFound', { widgetSetRid: route.rid });
    if (route.kind === 'release') {
      let version: string;
      try { version = decodeURIComponent(route.version!); }
      catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath'); }
      const release = set.byVersion.get(version);
      if (!release) throw new StoreError(404, 'NOT_FOUND', 'ReleaseNotFound', { widgetSetRid: route.rid, version });
      return release;
    }
    const branch = query.get('branch') ?? set.defaultBranch;
    return page(set.branches.get(branch) ?? [], query, [...context, branch]);
  };
}

interface Caller { issuer: string; subject: string; clientId?: string }
interface Reader extends Caller { applicationRids?: string[]; widgetSetRids?: string[] }

export function readDeveloperRelease(route: Route, query: URLSearchParams, raw: string | undefined, caller: Caller, io?: WebsiteIO) {
  if (!raw) throw new StoreError(404, 'NOT_FOUND', 'EndpointNotFound');
  let config: DeveloperReleases & { readers: Reader[]; writers?: Reader[] };
  try { config = JSON.parse(raw); } catch { unavailable(); }
  if (!Array.isArray(config?.readers)) unavailable();
  const { issuer, subject, clientId } = caller;
  const matches = (reader: Reader) => {
    if (reader?.issuer !== issuer || reader.subject !== subject || reader.clientId !== clientId) return false;
    const resources = isSite(route) ? reader.applicationRids : reader.widgetSetRids;
    return Array.isArray(resources) && resources.every(rid) && resources.includes(route.rid);
  };
  const readable = clientId && config.readers.some(matches);
  if (isSite(route) && websiteMethod(route.kind) !== 'GET'
    && (!readable || !Array.isArray(config.writers) || !config.writers.some(matches))) throw websiteDenied(route);
  if (!clientId || !readable) throw new StoreError(403, 'PERMISSION_DENIED', 'DeveloperReleasePermissionDenied');
  return developerCatalog(config)(route, query, [issuer, subject, clientId], io);
}
