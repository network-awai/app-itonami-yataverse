// Both servers use a single conditional revision per application. Archives
// never appear in Website, Version, or list responses.
import { ZipReader, Uint8ArrayReader } from '@zip.js/zip.js/lib/zip-core-native.js';
import { base64url } from 'jose';
import semver from 'semver';
import type { DevModeState } from './widget-dev-mode.mts';
import type { WidgetState, WidgetRoute } from './widget-releases.mts';
import { StoreError } from './store.mts';

type Kind = 'application' | 'website' | 'versions' | 'getVersion' | 'deleteVersion' | 'deployWebsite' | 'undeployWebsite'
  | 'uploadVersion' | 'uploadSnapshotVersion';
export type WebsiteRoute = { kind: Kind; rid: string; version?: string };
type Archive = { version: string; zip: string };
export type WebsiteState = {
  deployedVersion?: string;
  versions: Archive[];
  snapshots: Array<Archive & { identifier: string }>;
};
export type WebsiteStore<T = WebsiteState> = {
  get(id: string): Promise<{ revision: string; state: T } | undefined>;
  save(id: string, revision: string | null, state: T): Promise<boolean>;
};
export type WebsiteIO = {
  store(): WebsiteStore;
  widgets?(): WebsiteStore<WidgetState>;
  devMode?(): WebsiteStore<DevModeState>;
  contentType?: string;
  body(max: number): Promise<Uint8Array | null>;
};
type Website = { versions: string[]; subdomains: string[]; deployedVersion?: string; managed?: boolean };

const mib = 1024 * 1024;
// https://www.palantir.com/docs/foundry/developer-console/deploy-custom-application-on-foundry
const fileCountLimit = 1000;
export const websiteFileLimit = 20 * mib;
const fileSizeBytesLimit = websiteFileLimit;
// Independent local limits on compressed input, total expansion and storage.
export const websiteStateLimit = 12 * mib;
export const maxArchive = 4 * mib;
const versionLimit = 100;

export function websiteRoute(path: string, method: string): WebsiteRoute | undefined {
  const app = /^\/api\/v2\/thirdPartyApplications\/([\w.-]+)$/.exec(path);
  if (app) return { rid: app[1], kind: 'application' };
  const match = /^\/api\/v2\/thirdPartyApplications\/([\w.-]+)\/website(?:\/(deploy|undeploy|versions)(?:\/([^/]+))?)?$/.exec(path);
  if (!match) return;
  const [, rid, operation, version] = match;
  if (!operation) return { rid, kind: 'website' };
  if (operation !== 'versions') {
    if (!version) return { rid, kind: operation === 'deploy' ? 'deployWebsite' : 'undeployWebsite' };
    return;
  }
  if (!version) return { rid, kind: 'versions' };
  if (version === 'upload' || version === 'uploadSnapshot') {
    return { rid, kind: version === 'upload' ? 'uploadVersion' : 'uploadSnapshotVersion' };
  }
  return { rid, version, kind: method === 'DELETE' ? 'deleteVersion' : 'getVersion' };
}

export function websiteMethod(kind: Kind | WidgetRoute['kind']) {
  switch (kind) {
    case 'deleteRelease': case 'deleteVersion': return 'DELETE';
    case 'publishRelease': case 'uploadVersion': case 'uploadSnapshotVersion': case 'deployWebsite': case 'undeployWebsite':
    case 'devModeEnable': case 'devModeSetWidgetSetById': case 'devModeV2Enable': case 'devModeV2SetWidgetSetManifest':
      return 'POST';
    default: return 'GET';
  }
}

export function websiteDenied(route: WebsiteRoute) {
  const action = route.kind;
  const parameters: Record<string, string> = { thirdPartyApplicationRid: route.rid };
  if (route.kind === 'deleteVersion') {
    try { parameters.versionVersion = decodeURIComponent(route.version!); }
    catch { parameters.versionVersion = route.version!; }
  }
  return new StoreError(403, 'PERMISSION_DENIED', action[0].toUpperCase() + action.slice(1) + 'PermissionDenied', parameters);
}

export function websiteUnavailable() {
  return new StoreError(503, 'UNAVAILABLE', 'WebsiteStorageUnavailable');
}

function invalid(errorName: string, parameters = {}): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', errorName, parameters);
}

export function invalidReleaseVersion(value: unknown): never {
  // Never echo arbitrary JSON input or an unbounded request parameter in errors.
  invalid('InvalidVersion', { version: typeof value === 'string' && value.length <= 256 ? value : null });
}

function validVersion(value: unknown): string {
  if (typeof value !== 'string' || !/^\d/.test(value) || value !== value.trim() || !semver.valid(value)) invalidReleaseVersion(value);
  return value;
}

export async function checkedArchive(bytes: Uint8Array,
  capture?: { path: string; files: Set<string>; data: Uint8Array | undefined }) {
  if (bytes[0] !== 80 || bytes[1] !== 75 || bytes[2] !== 3 || bytes[3] !== 4) invalid('InvalidWebsiteArchive');
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  const names = new Set<string>();
  let files = 0;
  let remaining = 32 * mib;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      const path = entry.directory ? entry.filename.replace(/\/$/, '') : entry.filename;
      if (entry.encrypted || entry.zipCrypto || /[\\\x00-\x1f]/.test(path) || /^[A-Za-z]:/.test(path)
          || path.split('/').some(part => !part || part === '.' || part === '..') || names.has(path)
          || (entry.externalFileAttributes >>> 16 & 0xf000) === 0xa000) invalid('InvalidWebsiteArchive');
      names.add(path);
      if (names.size > 4096) invalid('InvalidWebsiteArchive');
      if (entry.directory) {
        if (entry.uncompressedSize) invalid('InvalidWebsiteArchive');
        continue;
      }
      if (++files > fileCountLimit) invalid('FileCountLimitExceeded', { fileCountLimit });
      const size = entry.uncompressedSize;
      if (!Number.isSafeInteger(size) || size < 0) invalid('InvalidWebsiteArchive');
      if (size > fileSizeBytesLimit) invalid('FileSizeLimitExceeded', {
        currentFilePath: path, currentFileSizeBytes: size, fileSizeBytesLimit,
      });
      if (size > remaining) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'WebsiteExpansionLimitExceeded');
      capture?.files.add(path);
      if (capture?.path === path && size > mib) invalid('InvalidManifest', {
        reason: 'Widget manifest exceeds the size limit', value: null,
      });
      const captured = capture?.path === path ? new Uint8Array(size) : undefined;
      let written = 0;
      await entry.getData(new WritableStream<Uint8Array>({
        write(chunk) {
          written += chunk.length;
          if (written > size) invalid('InvalidWebsiteArchive');
          captured?.set(chunk, written - chunk.length);
        },
      }), { checkSignature: true, useWebWorkers: false });
      if (written !== size) invalid('InvalidWebsiteArchive');
      if (capture && captured) capture.data = captured;
      remaining -= written;
    }
    if (!files) invalid('InvalidWebsiteArchive');
  } catch (error) {
    if (error instanceof StoreError) throw error;
    invalid('InvalidWebsiteArchive');
  } finally {
    await reader.close();
  }
  return base64url.encode(bytes);
}

async function change(route: WebsiteRoute, query: URLSearchParams, io: WebsiteIO) {
  const { kind } = route;
  const upload = kind === 'uploadVersion' || kind === 'uploadSnapshotVersion';
  const media = io.contentType?.split(';')[0].trim().toLowerCase();
  if ((upload && media !== 'application/octet-stream') || (kind === 'deployWebsite' && media !== 'application/json')) {
    invalid('InvalidContentType');
  }
  const bytes = await io.body(upload ? maxArchive : 4096);
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  if (upload) {
    const version = validVersion(query.get('version'));
    const identifier = query.get('snapshotIdentifier') ?? '';
    if (identifier.length > 256 || /[\x00-\x1f]/.test(identifier)) invalid('InvalidSnapshotIdentifier');
    const zip = await checkedArchive(bytes);
    return (state: WebsiteState) => {
      if (kind === 'uploadSnapshotVersion') {
        const index = state.snapshots.findIndex(item => item.version === version && item.identifier === identifier);
        if (index >= 0) state.snapshots.splice(index, 1);
        state.snapshots.push({ version, identifier, zip });
      } else {
        if (state.versions.some(item => item.version === version)) throw new StoreError(409, 'CONFLICT', 'VersionAlreadyExists', { version });
        state.versions.push({ version, zip });
      }
      if (state.versions.length + state.snapshots.length > versionLimit) invalid('VersionLimitExceeded', { versionLimit });
      return { version };
    };
  }
  if (kind === 'deployWebsite') {
    let body: unknown;
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { invalid('InvalidJsonBody'); }
    if (!body || typeof body !== 'object' || !('version' in body) || Object.keys(body).length !== 1) invalid('InvalidJsonBody');
    const version = validVersion(body.version);
    return (state: WebsiteState) => {
      if (!state.versions.some(item => item.version === version)) throw notFound(route.rid, version);
      state.deployedVersion = version;
    };
  }
  if (bytes.length) invalid('InvalidRequestBody');
  if (kind === 'undeployWebsite') return (state: WebsiteState) => { delete state.deployedVersion; };
  const version = pathVersion(route);
  return (state: WebsiteState) => {
    const index = state.versions.findIndex(item => item.version === version);
    if (index < 0) throw notFound(route.rid, version);
    if (state.deployedVersion === version) throw new StoreError(409, 'CONFLICT', 'CannotDeleteDeployedVersion', { version });
    state.versions.splice(index, 1);
  };
}

function pathVersion(route: WebsiteRoute) {
  try { return decodeURIComponent(route.version!); }
  catch { invalid('InvalidPath'); }
}

function notFound(thirdPartyApplicationRid: string, versionVersion: string) {
  return new StoreError(404, 'NOT_FOUND', 'VersionNotFound', { thirdPartyApplicationRid, versionVersion });
}

export function validateWebsiteState(state: WebsiteState) {
  const complete = (entry: Archive) => typeof entry?.version === 'string' && !!semver.valid(entry.version)
    && typeof entry.zip === 'string' && entry.zip.length > 0;
  if (!Array.isArray(state?.versions) || !Array.isArray(state.snapshots)
    || !state.versions.every(complete) || !state.snapshots.every(row => complete(row) && typeof row.identifier === 'string')
    || new Set(state.versions.map(item => item.version)).size !== state.versions.length
    || (state.deployedVersion !== undefined && !state.versions.some(item => item.version === state.deployedVersion))) {
    throw websiteUnavailable();
  }
}

export async function websiteOperation(route: WebsiteRoute, query: URLSearchParams, site: Website,
  io: WebsiteIO | undefined, list: (rows: { version: string }[]) => Promise<{ data: { version: string }[]; nextPageToken?: string }>) {
  const { rid, kind } = route;
  if (kind === 'application') return { rid };
  const writing = websiteMethod(kind) !== 'GET';
  if (writing && !site.managed) throw websiteDenied(route);
  if (site.managed && !io) throw websiteUnavailable();
  const read = (versions: readonly { version: string }[], deployedVersion?: string) => {
    if (kind === 'website') return { subdomains: site.subdomains, deployedVersion };
    if (kind === 'versions') return list(versions.map(({ version }) => ({ version })));
    const version = pathVersion(route);
    if (!versions.some(item => item.version === version)) throw notFound(rid, version);
    return { version };
  };
  if (!site.managed) return read(site.versions.map(version => ({ version })), site.deployedVersion);
  const store = io!.store();
  const apply = writing ? await change(route, query, io!) : undefined;
  // Retry against the latest revision. Check all preconditions again, including
  // the active deployment and uniqueness, without reading the request twice.
  for (let attempt = 0; attempt < 6; attempt++) {
    const current = await store.get(rid);
    const state: WebsiteState = current ? current.state : { versions: [], snapshots: [] };
    validateWebsiteState(state);
    if (!apply) return read(state.versions, state.deployedVersion);
    const result = apply(state);
    if (await store.save(rid, current?.revision ?? null, state)) {
      if (kind === 'undeployWebsite') return { subdomains: site.subdomains };
      return kind === 'deployWebsite' ? { subdomains: site.subdomains, deployedVersion: state.deployedVersion } : result;
    }
  }
  throw new StoreError(409, 'CONFLICT', 'WebsiteRevisionConflict');
}
