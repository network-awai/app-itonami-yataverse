// Foundry Website metadata and the OSDK CLI's Widget Registry contract.
// Only publication metadata is returned. Never serve application bytes here.
import { websiteDenied, websiteMethod, websiteOperation, websiteRoute, type WebsiteIO, type WebsiteRoute } from './website-versions.mts';
import { devModeOperation, type DevModeRouteKind } from './widget-dev-mode.mts';
import { widgetDenied, widgetOperation, type WidgetRepository, type WidgetRoute, type WidgetRelease, type WidgetSet } from './widget-releases.mts';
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
    managed?: boolean;
    publishRepositoryRid?: string;
    repositoryRids?: readonly string[];
    widgets?: Readonly<Record<string, string>>;
    releases: readonly (Release & { branch?: string })[];
  }[];
  repositories?: readonly {
    repositoryRid: string;
    widgetSetRid?: string;
  }[];
}

type Route = WebsiteRoute | WidgetRoute;
export function isDevModeRoute(route: Route): route is WidgetRoute & { kind: DevModeRouteKind } {
  return route.kind === 'devModeEnable'
    || route.kind === 'devModeSetWidgetSetById'
    || route.kind === 'devModeV2Enable'
    || route.kind === 'devModeV2SetWidgetSetManifest';
}

export function developerRoute(path: string, method = 'GET'): Route | undefined {
  const site = websiteRoute(path, method);
  if (site) return site;
  const widgetSet = /^\/api\/v2\/widgets\/widgetSets\/([\w.-]+)$/.exec(path);
  if (widgetSet) return { kind: 'widgetSet', rid: widgetSet[1] };
  const set = /^\/api\/v2\/widgets\/widgetSets\/([\w.-]+)\/releases(?:\/([^/]+))?$/.exec(path);
  if (set) return { kind: !set[2] ? 'releases' : method === 'DELETE' ? 'deleteRelease' : 'release', rid: set[1], version: set[2] };
  const repo = /^\/api\/v2\/widgets\/repositories\/([\w.-]+)$/.exec(path);
  if (repo) return { kind: 'repository', rid: repo[1] };
  const publish = /^\/api\/v2\/widgets\/repositories\/([\w.-]+)\/publish$/.exec(path);
  if (publish) return { kind: 'publishRelease', rid: publish[1] };
  if (path === '/api/v2/widgets/devModeSettings/enable') return { kind: 'devModeEnable', rid: '' };
  if (path === '/api/v2/widgets/devModeSettings/setWidgetSetById') return { kind: 'devModeSetWidgetSetById', rid: '' };
  if (path === '/api/v2/widgets/devModeSettingsV2/enable') return { kind: 'devModeV2Enable', rid: '' };
  if (path === '/api/v2/widgets/devModeSettingsV2/setWidgetSetManifest') return { kind: 'devModeV2SetWidgetSetManifest', rid: '' };
}

export function isSite(route: Route): route is WebsiteRoute {
  return route.kind === 'application'
    || route.kind === 'website'
    || route.kind === 'versions'
    || route.kind === 'getVersion'
    || route.kind === 'deleteVersion'
    || route.kind === 'deployWebsite'
    || route.kind === 'undeployWebsite'
    || route.kind === 'uploadVersion'
    || route.kind === 'uploadSnapshotVersion';
}

export function developerScope(route: Route, granted: readonly string[] = []) {
  if (isSite(route)) return 'third-party-application:deploy-application-website';
  // @osdk/foundry.widgets Release and Repository.publish use separate read/write scopes.
  // Honor existing tokens only for their original operation. Challenge with the canonical name.
  const read = websiteMethod(route.kind) === 'GET';
  const required = read ? 'api:widgets-read' : 'api:widgets-write';
  const legacy = read ? 'yataverse:widget-releases-read' : 'yataverse:widget-releases-write';
  return !granted.includes(required) && granted.includes(legacy) ? legacy : required;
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

function requiresAlphaPreview(route: Route): boolean {
  return route.kind === 'application'
    || route.kind === 'widgetSet'
    || route.kind === 'repository'
    || isDevModeRoute(route);
}

function parameters(route: Route, query: URLSearchParams) {
  if (requiresAlphaPreview(route)) {
    const previews = query.getAll('preview');
    if (previews.length !== 1 || previews[0] !== 'true') {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
    }
    for (const [key] of query) {
      if (key !== 'preview') {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidQueryParameter', { parameter: key });
      }
    }
    return;
  }
  const list = route.kind === 'versions' || route.kind === 'releases';
  for (const [key, value] of query) {
    const allowed = key === 'preview' ? value === 'true'
      : key === 'version' ? route.kind === 'uploadVersion' || route.kind === 'uploadSnapshotVersion'
      : key === 'snapshotIdentifier' ? route.kind === 'uploadSnapshotVersion'
      : key === 'repositoryVersion' ? route.kind === 'publishRelease'
      : key === 'branch' ? route.kind === 'releases' || route.kind === 'publishRelease'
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
  type Entry = WidgetRelease;
  const sets = new Map<string, WidgetSet>();
  const repositories = new Map<string, WidgetRepository>();
  if (!config || typeof config !== 'object' || Array.isArray(config)
    || (config.websites !== undefined && !Array.isArray(config.websites))
    || (config.widgetSets !== undefined && !Array.isArray(config.widgetSets))
    || (config.repositories !== undefined && !Array.isArray(config.repositories))) unavailable();
  for (const repo of config.repositories ?? []) {
    if (!rid(repo?.repositoryRid) || repositories.has(repo.repositoryRid)
      || (repo.widgetSetRid !== undefined && !rid(repo.widgetSetRid))) unavailable();
    repositories.set(repo.repositoryRid, {
      rid: repo.repositoryRid,
      ...(repo.widgetSetRid !== undefined ? { widgetSetRid: repo.widgetSetRid } : {}),
    });
  }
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
    if (!rid(set?.widgetSetRid) || sets.has(set.widgetSetRid) || !name(defaultBranch) || !Array.isArray(set.releases)
      || (set.managed !== undefined && typeof set.managed !== 'boolean')
      || (set.managed && set.releases.length > 0)
      || (set.publishRepositoryRid !== undefined && !rid(set.publishRepositoryRid))
      || (set.repositoryRids !== undefined && (!Array.isArray(set.repositoryRids) || !set.repositoryRids.every(rid)))
      || (set.widgets !== undefined && (!set.widgets || typeof set.widgets !== 'object' || Array.isArray(set.widgets)))) unavailable();
    let widgets: Map<string, string> | undefined;
    if (set.widgets !== undefined) {
      widgets = new Map();
      for (const [widgetId, widgetRid] of Object.entries(set.widgets)) {
        if (!name(widgetId) || !rid(widgetRid)) unavailable();
        widgets.set(widgetId, widgetRid);
      }
    }
    const byVersion = new Map<string, Entry>();
    const branches = new Map<string, Entry[]>();
    const repoSet = new Set(set.repositoryRids ?? []);
    if (set.publishRepositoryRid) repoSet.add(set.publishRepositoryRid);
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
      if (!repositories.has(repositoryRid)) {
        repositories.set(repositoryRid, { rid: repositoryRid, widgetSetRid: set.widgetSetRid });
      }
    }
    for (const repositoryRid of repoSet) {
      if (!repositories.has(repositoryRid)) {
        repositories.set(repositoryRid, { rid: repositoryRid, widgetSetRid: set.widgetSetRid });
      }
    }
    const publishRepositoryRid = set.publishRepositoryRid ?? set.repositoryRids?.[0];
    sets.set(set.widgetSetRid, {
      defaultBranch, byVersion, branches, managed: set.managed === true, repositories: repoSet,
      ...(publishRepositoryRid ? { publishRepositoryRid } : {}),
      ...(widgets ? { widgets } : {}),
    });
  }

  return async (route: Route, query: URLSearchParams, principal: string[] = [], io?: WebsiteIO, targets?: ReadonlySet<string>) => {
    parameters(route, query);
    const context = [route.kind, route.rid, ...principal];
    if (isSite(route)) {
      const site = sites.get(route.rid);
      if (!site) {
        if (route.kind === 'application') {
          throw new StoreError(404, 'NOT_FOUND', 'ThirdPartyApplicationNotFound', { thirdPartyApplicationRid: route.rid });
        }
        throw new StoreError(404, 'NOT_FOUND', 'WebsiteNotFound', { thirdPartyApplicationRid: route.rid });
      }
      return websiteOperation(route, query, site, io, rows => page(rows, query, context));
    }
    if (route.kind === 'widgetSet') {
      const set = sets.get(route.rid);
      if (!set) throw new StoreError(404, 'NOT_FOUND', 'WidgetSetNotFound', { widgetSetRid: route.rid });
      return {
        rid: route.rid,
        ...(set.publishRepositoryRid ? { publishRepositoryRid: set.publishRepositoryRid } : {}),
      };
    }
    if (route.kind === 'repository') {
      const repo = repositories.get(route.rid);
      if (!repo) throw new StoreError(404, 'NOT_FOUND', 'RepositoryNotFound', { repositoryRid: route.rid });
      return repo;
    }
    if (isDevModeRoute(route)) {
      return devModeOperation(route.kind, sets, principal, io, targets);
    }
    return widgetOperation(route, query, sets, io, targets, (rows, branch) => page(rows, query, [...context, branch]));
  };
}

interface Caller { issuer: string; subject: string; clientId?: string }
interface Reader extends Caller { applicationRids?: string[]; widgetSetRids?: string[]; repositoryRids?: string[] }

function repositoryWidgetSetRid(config: DeveloperReleases, repositoryRid: string): string | undefined {
  for (const repo of config.repositories ?? []) {
    if (repo?.repositoryRid === repositoryRid) return repo.widgetSetRid;
  }
  for (const set of config.widgetSets ?? []) {
    if (!set) continue;
    if (set.publishRepositoryRid === repositoryRid
        || (Array.isArray(set.repositoryRids) && set.repositoryRids.includes(repositoryRid))
        || (Array.isArray(set.releases) && set.releases.some(r => r?.locator?.repositoryRid === repositoryRid))) {
      return set.widgetSetRid;
    }
  }
  return undefined;
}

export function readDeveloperRelease(route: Route, query: URLSearchParams, raw: string | undefined, caller: Caller, io?: WebsiteIO) {
  if (!raw) throw new StoreError(404, 'NOT_FOUND', 'EndpointNotFound');
  let config: DeveloperReleases & { readers: Reader[]; writers?: Reader[] };
  try { config = JSON.parse(raw); } catch { unavailable(); }
  if (!Array.isArray(config?.readers)) unavailable();
  const { issuer, subject, clientId } = caller;
  const identity = (reader: Reader) => reader?.issuer === issuer && reader.subject === subject && reader.clientId === clientId;
  if (isDevModeRoute(route)) {
    if (!clientId || !Array.isArray(config.writers)) throw widgetDenied(route);
    const matchingWriters = config.writers.filter(identity);
    if (!matchingWriters.length) throw widgetDenied(route);
    if (route.kind === 'devModeEnable' || route.kind === 'devModeV2Enable') {
      return developerCatalog(config)(route, query, [issuer, subject, clientId], io);
    }
    const readableSets = new Set(config.readers.filter(identity).flatMap(grant =>
      Array.isArray(grant.widgetSetRids) && grant.widgetSetRids.every(rid) ? grant.widgetSetRids : []));
    const targets = new Set<string>();
    for (const writer of matchingWriters) {
      if (!Array.isArray(writer.widgetSetRids) || !writer.widgetSetRids.every(rid)) continue;
      for (const id of writer.widgetSetRids) {
        if (readableSets.has(id)) targets.add(id);
      }
    }
    if (!targets.size) throw widgetDenied(route);
    return developerCatalog(config)(route, query, [issuer, subject, clientId], io, targets);
  }
  if (!isSite(route) && websiteMethod(route.kind) !== 'GET') {
    if (!clientId || !Array.isArray(config.writers)) throw widgetDenied(route);
    // Publishing via a repository must authorize that source and the manifest's
    // destination on the same grant. A reader grant alone never permits writes.
    const readableSets = new Set(config.readers.filter(identity).flatMap(grant =>
      Array.isArray(grant.widgetSetRids) && grant.widgetSetRids.every(rid) ? grant.widgetSetRids : []));
    const targets = new Set<string>();
    for (const writer of config.writers.filter(identity)) {
      if (!Array.isArray(writer.widgetSetRids) || !writer.widgetSetRids.every(rid)) continue;
      const external = route.kind === 'publishRelease' && Array.isArray(writer.repositoryRids)
        && writer.repositoryRids.every(rid) && writer.repositoryRids.includes(route.rid);
      for (const id of writer.widgetSetRids) {
        if (readableSets.has(id) && (id === route.rid || external)) targets.add(id);
      }
    }
    if (!targets.size) throw widgetDenied(route);
    return developerCatalog(config)(route, query, [issuer, subject, clientId], io, targets);
  }
  if (route.kind === 'repository') {
    const linkedWidgetSetRid = repositoryWidgetSetRid(config, route.rid);
    const readable = clientId && config.readers.some(reader => {
      if (!identity(reader)) return false;
      if (Array.isArray(reader.repositoryRids) && reader.repositoryRids.every(rid) && reader.repositoryRids.includes(route.rid)) {
        return true;
      }
      if (linkedWidgetSetRid && Array.isArray(reader.widgetSetRids) && reader.widgetSetRids.every(rid)
          && reader.widgetSetRids.includes(linkedWidgetSetRid)) {
        return true;
      }
      return false;
    });
    if (!readable) throw new StoreError(403, 'PERMISSION_DENIED', 'DeveloperReleasePermissionDenied');
    return developerCatalog(config)(route, query, [issuer, subject, clientId], io);
  }
  const matches = (reader: Reader) => {
    if (!identity(reader)) return false;
    const resources = isSite(route) ? reader.applicationRids : reader.widgetSetRids;
    return Array.isArray(resources) && resources.every(rid) && resources.includes(route.rid);
  };
  const readable = clientId && config.readers.some(matches);
  if (isSite(route) && websiteMethod(route.kind) !== 'GET'
    && (!readable || !Array.isArray(config.writers) || !config.writers.some(matches))) throw websiteDenied(route);
  if (!clientId || !readable) throw new StoreError(403, 'PERMISSION_DENIED', 'DeveloperReleasePermissionDenied');
  return developerCatalog(config)(route, query, [issuer, subject, clientId], io);
}
