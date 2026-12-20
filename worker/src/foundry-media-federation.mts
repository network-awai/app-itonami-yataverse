import { base64url } from 'jose';
import type { MediaSetEntry } from '../../src/osdk/media-catalog.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { audioMetadata, isAudioType } from './foundry-media-audio.mts';
import { emlMetadata, EML_MEDIA_TYPE } from './foundry-media-email.mts';
import { decodeMapImage, TIFF_MEDIA_TYPE } from './foundry-media-image-pdf.mts';
import { pdfPageDimensions } from './foundry-media-pdf.mts';
import { decodePngRaster } from './foundry-media-raster.mts';
import { spreadsheetFormat, spreadsheetMetadata } from './foundry-media-spreadsheet.mts';

export type FederatedStore = {
  get(key: string): Promise<{ size: number; body: ReadableStream<Uint8Array> } | null>;
};
export type RegisteredSource = { prefix: string; physicalItemName: string; digest: string };
type Principal = { ontologyRid: string; subject: string; clientId?: string };
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'FederatedMediaStoreUnavailable');
const missing = () => new StoreError(404, 'NOT_FOUND', 'MediaItemNotFound');
const invalid = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPhysicalItemName');

export function hasStoreGrant(set: MediaSetEntry, principal: Principal) {
  return !!set.federation?.grants.some(g => g.ontologyRid === principal.ontologyRid
    && g.subject === principal.subject && g.clientId === principal.clientId);
}

// The adapter receives an object key, never a URL or an absolute filesystem path.
function validName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= 1024
    && !/[\u0000-\u001f\u007f\\:%?#\ud800-\udfff]/u.test(name)
    && name.split('/').every(p => p && p.trim() === p && p !== '.' && p !== '..');
}

export async function readRegistration(request: Request, read: (r: Request, cap: number) => Promise<Uint8Array | null>) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new StoreError(415, 'INVALID_ARGUMENT', 'UnsupportedMediaType');
  }
  const bytes = await read(request, 16 * 1024);
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'MediaUploadTooLarge');
  let body;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument'); }
  if (!body || Array.isArray(body) || typeof body !== 'object' ||
      Object.keys(body).some(k => k !== 'physicalItemName' && k !== 'mediaItemPath')) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument');
  }
  if (!validName(body.physicalItemName)) throw invalid();
  const path = body.mediaItemPath;
  if (path !== undefined && (typeof path !== 'string' || !path || [...path].length >= 256)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidMediaItemPath');
  }
  return { physicalItemName: body.physicalItemName as string, path: (path ?? null) as string | null };
}

export async function federatedObject(store: FederatedStore | undefined, set: MediaSetEntry, reader: Principal,
  name: string, cap: number, prior?: RegisteredSource, charge?: (size: number) => Promise<void>) {
  const prefix = set.federation?.prefix;
  if (!prefix || !hasStoreGrant(set, reader) || (prior && prior.prefix !== prefix)) throw missing();
  if (!validName(name) || new TextEncoder().encode(prefix + '/' + name).length > 1024) throw invalid();
  if (!store) throw unavailable();
  let file;
  try { file = await store.get(prefix + '/' + name); }
  catch { throw unavailable(); }
  if (!file) throw missing();
  const stream = file.body.getReader();
  let done = false;
  try {
    if (!Number.isSafeInteger(file.size) || file.size < 0) throw unavailable();
    if (file.size > cap) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'MediaUploadTooLarge');
    await charge?.(file.size);
    const bytes = new Uint8Array(file.size);
    let offset = 0;
    for (;;) {
      const chunk = await stream.read().catch(() => { throw unavailable(); });
      if (chunk.done) { done = true; break; }
      if (chunk.value.byteLength > file.size - offset) throw unavailable();
      bytes.set(chunk.value, offset);
      offset += chunk.value.byteLength;
    }
    if (offset !== bytes.length) throw unavailable();
    const digest = base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
    if (prior && prior.digest !== digest) throw missing();
    return { bytes, source: { physicalItemName: name, prefix, digest } };
  } finally {
    if (!done) await stream.cancel().catch(() => {});
    stream.releaseLock();
  }
}

function imagery(format: string, width: number, height: number, channels: number) {
  const colors = channels < 3 ? ['GRAY'] : ['RED', 'GREEN', 'BLUE'];
  if (channels === 2 || channels === 4) colors.push('ALPHA');
  return { type: 'imagery', format, dimensions: { width, height }, attributes: {},
    bands: colors.map(colorInterpretation => ({ colorInterpretation })) };
}

async function extract(bytes: Uint8Array<ArrayBuffer>, mime: string) {
  if (mime === 'image/png') {
    const frame = await decodePngRaster(bytes, 4 * 1024 * 1024);
    return imagery('PNG', frame.width, frame.height, frame.channels);
  }
  if (mime === TIFF_MEDIA_TYPE) {
    const frame = await decodeMapImage(bytes);
    return imagery('TIFF', frame.width, frame.height, frame.samplesPerPixel);
  }
  if (mime === 'image/jpeg') {
    const { default: jpeg } = await import('jpeg-js');
    const frame = jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: 4, maxMemoryUsageInMB: 96, tolerantDecoding: false });
    return imagery('JPG', frame.width, frame.height, 3);
  }
  if (isAudioType(mime)) return audioMetadata(bytes, mime);
  if (mime === EML_MEDIA_TYPE) return emlMetadata(bytes);
  const sheet = spreadsheetFormat(mime);
  if (sheet) return spreadsheetMetadata(bytes, sheet);
  if (mime === 'application/pdf') {
    const dimensions = JSON.parse(await pdfPageDimensions(bytes, 65536));
    if (dimensions.length) return { type: 'document', format: 'PDF', pages: dimensions.length };
  }
}

export async function registrationMetadata(set: MediaSetEntry, path: string | null, bytes: Uint8Array<ArrayBuffer>, mime: string) {
  const metadata = await extract(bytes, mime).catch(() => undefined);
  if (!metadata || (set.mediaSchema !== 'MULTIMODAL' && set.mediaSchema !== metadata.type.toUpperCase())) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidMediaItemSchema', { mediaSetRid: set.rid, path });
  }
  return metadata;
}
