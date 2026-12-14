import { isMediaType, isMediaRid, isPublicMediaReference, mediaItemKey, referencedMediaItem, type PublicMediaItem } from './media-references.mts';
import type { EvalContext } from './query.mts';
import { StoreError } from './store.mts';
import { byteRange } from './byte-range.mts';

export const FOUNDRY_MEDIA_SETS = '/api/v2/mediasets';
export const MEDIA_SET_READ_SCOPE = 'api:mediasets-read';
export const MEDIA_PROPERTY_UPLOAD_ROUTE = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objectTypes\/([^/]+)\/media\/([^/]+)\/upload$/;
export const MEDIA_PROPERTY_ROUTE = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/([^/]+)\/([^/]+)\/media\/([^/]+)\/(content|metadata)$/;
export const MEDIA_ITEM_ROUTE = /^\/api\/v2\/mediasets\/([^/]+)\/items\/([^/]+)(?:\/(content|metadata|original|reference|tiles\.json|tiles(?:\/.*)?|transform\/imagery\/thumbnail\/(?:calculate|retrieve)))?$/;

export type MediaRecords = ReadonlyMap<string, PublicMediaItem> | undefined;

export function mediaPathSegments(path: string[]): string[] {
  try { return path.map(decodeURIComponent); }
  catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath'); }
}

function content(item: PublicMediaItem, request: Request): Response {
  const { bytes } = item;
  const headers = new Headers({
    'content-type': item.mediaType,
    'content-disposition': 'attachment',
    'content-security-policy': 'sandbox',
    'x-content-type-options': 'nosniff',
    'accept-ranges': 'bytes',
  });
  const range = request.headers.has('if-range') ? null : byteRange(request.headers.get('range'), bytes.length, false);
  if (range && 'unsatisfiable' in range) {
    headers.set('content-range', `bytes */${bytes.length}`);
    headers.set('content-length', '0');
    return new Response(null, { status: 416, headers });
  }
  if (range) {
    const part = bytes.subarray(range.start, range.end + 1);
    headers.set('content-range', `bytes ${range.start}-${range.end}/${bytes.length}`);
    headers.set('content-length', String(part.length));
    return new Response(part, { status: 206, headers });
  }
  headers.set('content-length', String(bytes.length));
  return new Response(bytes, { headers });
}

export async function readMediaProperty(
  store: EvalContext['store'], items: MediaRecords, route: RegExpExecArray, request: Request,
  uploaded?: (reference: unknown) => Promise<PublicMediaItem | undefined>,
  visible?: (item: PublicMediaItem, view?: string) => Promise<boolean>,
): Promise<Response> {
  const [typeName, key, property, representation] = mediaPathSegments(route.slice(2));
  const type = store.type(typeName);
  const primaryKey = store.primaryKey(type.apiName, key);
  const row = store.get(type.apiName, primaryKey);
  if (!row) throw new StoreError(404, 'NOT_FOUND', 'ObjectNotFound', { objectType: type.apiName, primaryKey });
  const typeOfProperty = Object.hasOwn(type.properties, property) && type.properties[property].dataType.type;
  if (typeOfProperty !== 'mediaReference') throw new StoreError(404, 'NOT_FOUND', 'PropertyNotFound', { objectType: type.apiName, property });
  const ref = row[property];
  const snapshot = referencedMediaItem(ref, items);
  const item = snapshot ?? await uploaded?.(ref);
  if (!item || (snapshot && visible && isPublicMediaReference(ref)
    && !await visible(snapshot, ref.reference.mediaSetViewItem.mediaSetViewRid))) throw new StoreError(404, 'NOT_FOUND', 'MediaItemNotFound');
  return representation === 'content' ? content(item, request) : Response.json({
    ...(item.path === undefined ? {} : { path: item.path }),
    mediaType: item.mediaType, sizeBytes: String(item.bytes.length),
  });
}

export function requireMediaItem(items: MediaRecords, path: string[]): PublicMediaItem {
  const [mediaSetRid, mediaItemRid] = mediaPathSegments(path);
  const item = isMediaRid(mediaSetRid, 'set') && isMediaRid(mediaItemRid, 'item')
    ? items?.get(mediaItemKey(mediaSetRid, mediaItemRid)) : undefined;
  if (!item) throw new StoreError(404, 'NOT_FOUND', 'MediaItemNotFound');
  return item;
}

export async function mediaItemResponse(item: PublicMediaItem, representation: string | undefined, request: Request,
  parse?: (item: PublicMediaItem) => Promise<object | undefined>): Promise<Response> {
  if (representation?.startsWith('tiles')) {
    const { serveMediaTiles } = await import('../../worker/src/foundry-media-tiles.mts');
    return serveMediaTiles(item, representation, request);
  }
  if (representation === 'content') return content(item, request);
  if (representation === 'reference') {
    const mediaSetViewRid = item.viewRid ?? (item.mediaSetViewRids.length === 1 ? item.mediaSetViewRids[0] : undefined);
    if (!mediaSetViewRid || !item.mediaSetViewRids.includes(mediaSetViewRid)) {
      throw new StoreError(404, 'NOT_FOUND', 'MediaItemNotFound');
    }
    return Response.json({ mimeType: item.mediaType, reference: {
      type: 'mediaSetViewItem', mediaSetViewItem: {
        mediaSetRid: item.mediaSetRid, mediaSetViewRid, mediaItemRid: item.mediaItemRid,
      },
    } });
  }
  if (representation === 'original') {
    const original = item.originalFile;
    // Neither the displayed content nor its MIME type proves provenance.
    if (!(original?.bytes instanceof Uint8Array) || !isMediaType(original.mediaType)) {
      throw new StoreError(404, 'NOT_FOUND', 'MediaItemNotFound');
    }
    return content({ ...item, bytes: original.bytes, mediaType: original.mediaType }, request);
  }
  const sizeBytes = item.bytes.length;
  const sizeBytesLong = String(sizeBytes);
  if (representation === 'metadata') {
    const parsed = await parse?.(item);
    return Response.json({ ...(item.metadata ?? { type: 'untyped' }), ...parsed, sizeBytes, sizeBytesLong });
  }
  return Response.json({
    viewRid: item.viewRid ?? item.mediaSetViewRids[0],
    path: item.path,
    logicalTimestamp: item.logicalTimestamp,
    attribution: item.attribution,
    originallyUploadedFileMimeType: item.originallyUploadedFileMimeType,
    mimeType: item.mediaType,
    ...(sizeBytes <= 0x7fffffff ? { sizeBytes } : {}),
    sizeBytesLong,
  });
}
