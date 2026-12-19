// OSDK CLI Widget Registry. Archive entries are checked in memory, never
// extracted, executed, or served. Only the public release descriptor is returned.
import semver from 'semver';
import { StoreError } from './store.mts';
import { checkedArchive, invalidReleaseVersion, maxArchive, type WebsiteIO } from './website-versions.mts';
import type { DevModeRouteKind } from './widget-dev-mode.mts';

export type WidgetRoute = {
  kind: 'widgetSet' | 'repository' | 'releases' | 'release' | 'publishRelease' | 'deleteRelease' | DevModeRouteKind;
  rid: string;
  version?: string;
};
export type WidgetRepository = {
  rid: string;
  widgetSetRid?: string;
};
export type WidgetRelease = {
  widgetSetRid: string;
  version: string;
  locator: { repositoryRid: string; repositoryVersion: string };
  description?: string;
};
export type WidgetState = {
  releases: Array<{ version: string; repositoryRid: string; branch: string; zip: string }>;
};
export type WidgetSet = {
  defaultBranch: string;
  byVersion: Map<string, WidgetRelease>;
  branches: Map<string, WidgetRelease[]>;
  repositories: Set<string>;
  publishRepositoryRid?: string;
  widgets?: Map<string, string>;
  managed: boolean;
};

export function widgetDenied(route: WidgetRoute) {
  // Report only identifiers from the request URL, never the target discovered in an archive.
  if (route.kind === 'devModeEnable') {
    return new StoreError(403, 'PERMISSION_DENIED', 'EnableDevModeSettingsPermissionDenied');
  }
  if (route.kind === 'devModeSetWidgetSetById') {
    return new StoreError(403, 'PERMISSION_DENIED', 'SetWidgetSetDevModeSettingsByIdPermissionDenied');
  }
  if (route.kind === 'devModeV2Enable') {
    return new StoreError(403, 'PERMISSION_DENIED', 'EnableDevModeSettingsV2PermissionDenied');
  }
  if (route.kind === 'devModeV2SetWidgetSetManifest') {
    return new StoreError(403, 'PERMISSION_DENIED', 'SetWidgetSetManifestDevModeSettingsV2PermissionDenied');
  }
  if (route.kind === 'deleteRelease') {
    let releaseVersion = route.version!;
    try { releaseVersion = decodeURIComponent(releaseVersion); } catch { /* retain the denied URL segment */ }
    return new StoreError(403, 'PERMISSION_DENIED', 'DeleteReleasePermissionDenied', {
      widgetSetRid: route.rid, releaseVersion,
    });
  }
  return new StoreError(403, 'PERMISSION_DENIED', 'PublishReleasePermissionDenied', { repositoryRid: route.rid });
}

function invalid(): never {
  // Manifest contents may be private. Return the required fields without the archive contents.
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidManifest', { reason: 'Malformed widget manifest', value: null });
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function manifest(data: Uint8Array | undefined, files: Set<string>, expected: string) {
  if (!data) invalid();
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)); }
  catch { invalid(); }
  if (!object(value) || value.manifestVersion !== '1.0.0' || !object(value.widgetSet)) invalid();
  const { rid, version, widgets } = value.widgetSet;
  if (!text(rid) || version !== expected || !object(widgets) || !Object.keys(widgets).length) invalid();
  const ids = new Set<string>();
  for (const widget of Object.values(widgets)) {
    if (!object(widget) || widget.type !== 'workshopWidgetV1' || !text(widget.id) || ids.has(widget.id)
      || !text(widget.name) || !object(widget.parameters) || !object(widget.events)
      || !Array.isArray(widget.entrypointJs) || !widget.entrypointJs.length
      || !widget.entrypointJs.every(item => object(item) && text(item.path) && files.has(item.path)
        && (item.type === 'module' || item.type === 'text/javascript'))
      || (widget.entrypointCss !== undefined && (!Array.isArray(widget.entrypointCss)
        || !widget.entrypointCss.every(item => object(item) && text(item.path) && files.has(item.path))))) invalid();
    ids.add(widget.id);
  }
  return rid;
}

function notFound(widgetSetRid: string, version: string) {
  return new StoreError(404, 'NOT_FOUND', 'ReleaseNotFound', { widgetSetRid, releaseVersion: version });
}

export async function widgetOperation(route: WidgetRoute, query: URLSearchParams, sets: Map<string, WidgetSet>,
  io: WebsiteIO | undefined, targets: ReadonlySet<string> | undefined,
  page: (rows: WidgetRelease[], branch: string) => Promise<{ data: WidgetRelease[]; nextPageToken?: string }>) {
  const { kind, rid } = route;
  const publishing = kind === 'publishRelease';
  const writing = publishing || kind === 'deleteRelease';
  let widgetSetRid = rid;
  let zip: string | undefined;
  let version = '';
  if (publishing) {
    if (!io || ![...sets].some(([id, set]) => set.managed && (!targets || targets.has(id))
        && (id === rid || set.repositories.has(rid)))) throw widgetDenied(route);
    const requested = query.get('repositoryVersion');
    if (!requested || !/^\d/.test(requested) || requested !== requested.trim() || !semver.valid(requested)) {
      invalidReleaseVersion(requested);
    }
    version = requested;
    if (io.contentType?.split(';')[0].trim().toLowerCase() !== 'application/octet-stream') {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidContentType');
    }
    const bytes = await io.body(maxArchive);
    if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
    const capture = { path: '.palantir/widgets.config.json', files: new Set<string>(), data: undefined as Uint8Array | undefined };
    zip = await checkedArchive(bytes, capture);
    widgetSetRid = manifest(capture.data, capture.files, version);
  } else if (route.version !== undefined) {
    try { version = decodeURIComponent(route.version); }
    catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath'); }
  }
  const set = sets.get(widgetSetRid);
  if (writing && (!set?.managed || (targets && !targets.has(widgetSetRid))
    || (publishing && widgetSetRid !== rid && !set.repositories.has(rid)))) throw widgetDenied(route);
  if (!set) throw new StoreError(404, 'NOT_FOUND', 'WidgetSetNotFound', { widgetSetRid });
  const branch = query.get('branch') ?? set.defaultBranch;
  if (!set.managed) {
    if (kind === 'releases') return page(set.branches.get(branch) ?? [], branch);
    const release = set.byVersion.get(version);
    if (!release) throw notFound(widgetSetRid, version);
    return release;
  }
  if (!io?.widgets) throw new StoreError(503, 'UNAVAILABLE', 'WidgetStorageUnavailable');
  if (kind === 'deleteRelease' && (await io.body(1))?.byteLength !== 0) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidRequestBody');
  }
  const store = io.widgets();
  const id = 'widget:' + widgetSetRid;
  const descriptor = (item: WidgetState['releases'][number]): WidgetRelease => ({
    widgetSetRid, version: item.version, locator: { repositoryRid: item.repositoryRid, repositoryVersion: item.version },
  });
  for (let attempt = 0; attempt < 6; attempt++) {
    const current = await store.get(id);
    const state: WidgetState = current ? current.state : { releases: [] };
    if (!Array.isArray(state?.releases) || !state.releases.every(item => text(item?.version)
      && text(item.repositoryRid) && text(item.branch) && text(item.zip))) {
      throw new StoreError(503, 'UNAVAILABLE', 'WidgetStorageUnavailable');
    }
    const { releases } = state;
    if (kind === 'releases') return page(releases.filter(item => item.branch === branch).map(descriptor), branch);
    const index = releases.findIndex(item => item.version === version);
    if (publishing) {
      if (index >= 0) throw new StoreError(409, 'CONFLICT', 'VersionAlreadyExists', { version });
      releases.push({ version, branch, repositoryRid: rid, zip: zip! });
    } else {
      if (index < 0) throw notFound(widgetSetRid, version);
      if (kind === 'release') return descriptor(releases[index]);
      releases.splice(index, 1);
    }
    if (await store.save(id, current?.revision ?? null, state)) {
      return publishing ? descriptor(releases[releases.length - 1]) : undefined;
    }
  }
  throw new StoreError(409, 'CONFLICT', 'WidgetRevisionConflict');
}
