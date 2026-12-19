import { StoreError } from './store.mts';
import { isMediaRid, type PublicMediaItem } from './media-references.mts';
import type { MediaRecords } from './media-read.mts';

const schemas = ['AUDIO', 'CAD', 'DICOM', 'DOCUMENT', 'IMAGERY', 'MODEL_3D', 'MULTIMODAL',
  'SPREADSHEET', 'STREAMING_VIDEO', 'TILED_FORMAT', 'VIDEO', 'EMAIL'] as const;
export type MediaSetEntry = {
  rid: string;
  mediaSchema: typeof schemas[number];
  pathsRequired: boolean;
  /** Explicitly opt this set into local managed writes. Never returned as metadata. */
  writable?: boolean;
  /** Private, operator-configured read-only object namespace. Never sent by readMediaCatalog. */
  federation?: {
    prefix: string;
    grants: readonly { ontologyRid: string; subject: string; clientId: string }[];
  };
  transactionPolicy: { type: 'noTransactions' | 'batchTransactions' };
  defaultBranchName: string;
  branches: readonly { name: string; rid: string; viewRid: string }[];
};

export const MEDIA_CATALOG_ROUTE = /^\/api\/v2\/mediasets\/(ri\.mio\.[a-zA-Z0-9_-]*\.media-set\.[a-zA-Z0-9_-]+)(\/items\/getRidByPath)?$/;

export const MEDIA_SET_WRITE_ROUTE = /^\/api\/v2\/mediasets\/(ri\.mio\.[a-zA-Z0-9_-]*\.media-set\.[a-zA-Z0-9_-]+)\/(items(?:\/(?:clearAtPath|register))?|transactions)(?:\/([A-Za-z0-9_-]+)\/(commit|abort))?$/;

export function mediaSetWriteRoute(pathname: string) {
  const match = MEDIA_SET_WRITE_ROUTE.exec(pathname);
  return match && match[2] !== 'transactions' && match[3] ? null : match;
}

export function registeredMediaSet(config: readonly MediaSetEntry[] | string | undefined, rid: string): MediaSetEntry {
  const invalid = () => new StoreError(503, 'UNAVAILABLE', 'MediaSetCatalogUnavailable');
  let rows: unknown;
  try { rows = typeof config === 'string' ? JSON.parse(config) : config ?? []; }
  catch { throw invalid(); }
  if (!Array.isArray(rows)) throw invalid();
  const selected = rows.filter(item => item?.rid === rid);
  if (!selected.length || !isMediaRid(rid, 'set')) throw new StoreError(404, 'NOT_FOUND', 'MediaSetNotFound');
  const entry: MediaSetEntry = selected[0];
  const branches = entry.branches;
  if (entry.federation !== undefined) {
    const source = entry.federation;
    if (!source || typeof source.prefix !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(source.prefix)
        || !Array.isArray(source.grants) || !source.grants.every(g => g && [g.ontologyRid, g.subject, g.clientId]
          .every(value => typeof value === 'string' && value.trim() && value.length <= 512))) throw invalid();
  }
  if (selected.length !== 1 || (entry.writable !== undefined && typeof entry.writable !== 'boolean') || !schemas.includes(entry.mediaSchema) || typeof entry.pathsRequired !== 'boolean'
    || !['noTransactions', 'batchTransactions'].includes(entry.transactionPolicy?.type)
    || !Array.isArray(branches) || !branches.some(b => b?.name === entry.defaultBranchName)
    || !branches.every(b => b && typeof b.name === 'string' && b.name.trim() && b.name.length < 256
      && typeof b.rid === 'string' && b.rid.startsWith('ri.') && isMediaRid(b.viewRid, 'view'))
    || (['name', 'rid', 'viewRid'] as const).some(field => new Set(branches.map(b => b[field])).size !== branches.length)) {
    throw invalid();
  }
  return entry;
}

export async function readMediaCatalog(route: RegExpExecArray, url: URL, config: readonly MediaSetEntry[] | string | undefined,
  find: (set: string, view: string, branch: string, path: string) => Promise<string | undefined>) {
  const lookup = !!route[2];
  const names = ['branchName', 'branchRid', 'viewRid'];
  const allowed = ['preview', 'sdkVersion', 'sdkPackageRid', ...(lookup ? ['mediaItemPath', ...names] : [])];
  const params = url.searchParams;
  for (const [key, value] of params) {
    if (!allowed.includes(key) || !value || params.getAll(key).length !== 1) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter', { parameter: key });
    }
  }
  if (params.get('preview') !== 'true') throw new StoreError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
  const set = registeredMediaSet(config, route[1]);
  if (!lookup) {
    const { rid, mediaSchema, defaultBranchName, pathsRequired, transactionPolicy } = set;
    return Response.json({ rid, mediaSchema, defaultBranchName, pathsRequired, transactionPolicy: { type: transactionPolicy.type } });
  }
  const path = params.get('mediaItemPath');
  if (!path) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidMediaItemPath');
  const selectors = names.filter(key => params.has(key));
  if (selectors.length > 1) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidMediaSetBranchSelector');
  const branch = set.branches.find(b => params.has('branchRid') ? b.rid === params.get('branchRid')
    : params.has('viewRid') ? b.viewRid === params.get('viewRid') : b.name === (params.get('branchName') ?? set.defaultBranchName));
  if (!branch) throw new StoreError(404, 'NOT_FOUND', 'MediaSetBranchNotFound');
  return Response.json({ mediaItemRid: await find(set.rid, branch.viewRid, branch.name, path) });
}

// A path index is only a hint. Apply the ordinary caller-specific item read
// and recheck the authenticated path and view before disclosing an RID.
export async function resolveMediaPath(set: string, view: string, branch: string, path: string,
  lookup: (set: string, view: string, branch: string, path: string) => Promise<string | null | undefined>,
  published: () => Promise<MediaRecords>, read: (path: string[]) => Promise<PublicMediaItem>) {
  const matches = (item: PublicMediaItem) => item.mediaSetRid === set && item.mediaSetViewRids.includes(view) && item.path === path;
  const id = await lookup(set, view, branch, path);
  // An explicit clear also masks a path in an older published CAR.
  if (id === null) return;
  if (id) {
    try {
      const item = await read([set, id]);
      return item.mediaItemRid === id && matches(item) ? id : undefined;
    } catch (failure) {
      if (failure instanceof StoreError && failure.status === 404) return;
      throw failure;
    }
  }
  let result: string | undefined;
  for (const item of (await published())?.values() ?? []) {
    if (!matches(item)) continue;
    if (result && item.mediaItemRid !== result) throw new StoreError(409, 'CONFLICT', 'AmbiguousMediaItemPath');
    result = item.mediaItemRid;
  }
  return result;
}
