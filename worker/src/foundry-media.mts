import { isMediaRid, mediaItemKey, referencedMediaItem, type PublicMediaItem } from '../../src/osdk/media-references.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { byteRange } from './byte-range.mts';
import { audioMetadata, isAudioType } from './foundry-media-audio.mts';
import { EML_MEDIA_TYPE, emlMetadata } from './foundry-media-email.mts';
import { spreadsheetFormat, spreadsheetMetadata } from './foundry-media-spreadsheet.mts';

export const FOUNDRY_MEDIA_SETS = '/api/v2/mediasets';
export const MEDIA_SET_READ_SCOPE = 'api:mediasets-read';
export const MEDIA_PROPERTY_ROUTE = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/([^/]+)\/([^/]+)\/media\/([^/]+)\/(content|metadata)$/;
export const MEDIA_ITEM_ROUTE = /^\/api\/v2\/mediasets\/([^/]+)\/items\/([^/]+)(?:\/(content|metadata))?$/;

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
): Promise<Response> {
  const [typeName, key, property, representation] = mediaPathSegments(route.slice(2));
  const type = store.type(typeName);
  const primaryKey = store.primaryKey(type.apiName, key);
  const row = store.get(type.apiName, primaryKey);
  if (!row) throw new StoreError(404, 'NOT_FOUND', 'ObjectNotFound', { objectType: type.apiName, primaryKey });
  const typeOfProperty = Object.hasOwn(type.properties, property) && type.properties[property].dataType.type;
  if (typeOfProperty !== 'mediaReference') throw new StoreError(404, 'NOT_FOUND', 'PropertyNotFound', { objectType: type.apiName, property });
  const item = referencedMediaItem(row[property], items) ?? await uploaded?.(row[property]);
  if (!item) throw new StoreError(404, 'NOT_FOUND', 'MediaItemNotFound');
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

export async function mediaItemResponse(item: PublicMediaItem, representation: string | undefined, request: Request): Promise<Response> {
  if (representation === 'content') return content(item, request);
  const sizeBytes = item.bytes.length;
  const sizeBytesLong = String(sizeBytes);
  if (representation === 'metadata') {
    const sheetFormat = spreadsheetFormat(item.mediaType);
    const parsed = item.mediaType.toLowerCase() === EML_MEDIA_TYPE
      ? await emlMetadata(item.bytes).catch(() => undefined)
      : sheetFormat ? await spreadsheetMetadata(item.bytes, sheetFormat).catch(() => undefined)
      : isAudioType(item.mediaType) ? await audioMetadata(item.bytes, item.mediaType) : undefined;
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
