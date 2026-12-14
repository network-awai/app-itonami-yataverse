import { base64url } from 'jose';
import type { WireDataType } from '../../src/osdk/model.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import { StoreError, type Change } from '../../src/osdk/store.mts';
import { mediaReferenceFromWire, type PublicMediaItem, type PublicMediaReference } from '../../src/osdk/media-references.mts';
import { hasWavSignature, WAV_MEDIA_TYPE } from './foundry-media-audio.mts';
import { detectMediaContainer } from './foundry-media-containers.mts';
import { DICOM_MEDIA_TYPE, hasDicomSignature } from './foundry-media-dicom.mts';
import { EML_MEDIA_TYPE, parseEml } from './foundry-media-email.mts';
import { hasMp3Signature, MP3_MEDIA_TYPE } from './foundry-media-mp3.mts';
import { hasTiffSignature, TIFF_MEDIA_TYPE } from './foundry-media-image-pdf.mts';
import { CSV_MEDIA_TYPE, XLSX_MEDIA_TYPE, spreadsheetMetadata } from './foundry-media-spreadsheet.mts';
import { sealedR2 } from './foundry-r2-envelope.mts';

export const MEDIA_UPLOAD_ROUTE = '/api/v2/mediasets/media/upload';
export const MEDIA_UPLOAD_CAP = 8 * 1024 * 1024;
const pendingTime = 60 * 60 * 1000;
const itemId = /^ri\.mio\.main\.media-item\.[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$/;
type Reader = { ontologyRid: string; subject: string; clientId?: string };
type Expired = { expired: true };
type StoredMedia = { retention?: 'temporary' | 'reserved' | 'protected'; reservations?: string[] } & Omit<PublicMediaItem, 'bytes' | 'originalFile'> & { data: string; reader: Reader; pendingUntil: number };
type UploadedMedia = PublicMediaItem & { reader: Reader; pendingUntil: number };
type UsableMedia = (reference: PublicMediaReference) => Promise<boolean>;

export function mediaReferenceKey(value: PublicMediaReference) {
  const { mediaSetRid, mediaSetViewRid, mediaItemRid } = value.reference.mediaSetViewItem;
  return JSON.stringify([mediaSetRid, mediaSetViewRid, mediaItemRid, value.mimeType]);
}

function filenamePath(name: string | null): name is string {
  return name !== null && name.length <= 1024 && !/[\u0000-\u001f\u007f\\]/.test(name)
    && name.split('/').every(part => part.trim() && part !== '.' && part !== '..');
}

async function inferMediaType(bytes: Uint8Array, filename: string) {
  const text = new TextDecoder().decode(bytes.subarray(0, 16));
  if (bytes[0] === 0x89 && text.slice(1, 4) === 'PNG') return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (text.startsWith('GIF87a') || text.startsWith('GIF89a')) return 'image/gif';
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return 'image/webp';
  if (hasDicomSignature(bytes)) return DICOM_MEDIA_TYPE;
  if (hasWavSignature(bytes)) return WAV_MEDIA_TYPE;
  if (hasMp3Signature(bytes)) return MP3_MEDIA_TYPE;
  if (hasTiffSignature(bytes)) return TIFF_MEDIA_TYPE;
  if (text.startsWith('%PDF-')) return 'application/pdf';
  if (/\.eml$/i.test(filename) && await parseEml(bytes).catch(() => undefined)) return EML_MEDIA_TYPE;
  if (/\.xlsx$/i.test(filename) && await spreadsheetMetadata(bytes, 'XLSX').catch(() => undefined)) return XLSX_MEDIA_TYPE;
  if (/\.csv$/i.test(filename) && await spreadsheetMetadata(bytes, 'CSV').catch(() => undefined)) return CSV_MEDIA_TYPE;
  return await detectMediaContainer(bytes) ?? 'application/octet-stream';
}

export function mediaNotFound() {
  return new StoreError(404, 'NOT_FOUND', 'MediaItemNotFound');
}

function referenceFor(item: Pick<PublicMediaItem, 'mediaSetRid' | 'mediaItemRid' | 'mediaSetViewRids' | 'mediaType'>): PublicMediaReference {
  return {
    mimeType: item.mediaType, reference: { type: 'mediaSetViewItem', mediaSetViewItem: {
      mediaSetRid: item.mediaSetRid, mediaSetViewRid: item.mediaSetViewRids[0], mediaItemRid: item.mediaItemRid,
    } },
  };
}

export interface MediaExpiryIndex {
  track(id: string, until: number): Promise<void>;
  due(now: number): Promise<{ id: string; until: number }[]>;
  forget(id: string, until: number): Promise<void>;
}

export function workerMediaUploads(
  bucket: Parameters<typeof sealedR2>[0], key: unknown, reader: Reader, now: () => Date, expiry?: MediaExpiryIndex,
) {
  const scope = reader.ontologyRid.split('.').at(-1)!;
  const mediaSetRid = 'ri.mio.main.media-set.yataverse-uploads-' + scope;
  const mediaSetViewRid = 'ri.mio.main.view.yataverse-uploads-' + scope;
  const store = () => sealedR2<StoredMedia | Expired>(bucket, key, {
    prefix: 'media/uploads/' + scope + '/', type: 'yataverse-media-upload-v1', limit: 12 * 1024 * 1024,
    unavailable: 'MediaUploadStorageUnavailable', tooLarge: 'MediaUploadTooLarge',
  });
  function ownsReference(reference: PublicMediaReference) {
    return reference.reference.mediaSetViewItem.mediaSetRid === mediaSetRid;
  }
  // Retention and content share an authenticated revision. A filtered view
  // cannot prove absence of links in other views or old records.
  async function stored(id: string) {
    const storage = store();
    for (let attempt = 0; attempt < 4; attempt++) {
      const entry = await storage.get(id);
      if (!entry || 'expired' in entry.value) return;
      const item = entry.value;
      if (item.mediaItemRid !== id || item.mediaSetRid !== mediaSetRid || item.reader.ontologyRid !== reader.ontologyRid) {
        throw mediaNotFound();
      }
      if (item.retention !== 'temporary' || !(item.pendingUntil <= now().getTime())) {
        return { item, etag: entry.etag };
      }
      // Drop the bytes and principal but keep the RID unavailable for reuse.
      if (await storage.save(id, { expired: true }, entry.etag)) return;
    }
    throw new StoreError(503, 'UNAVAILABLE', 'MediaUploadStorageUnavailable');
  }

  async function sweep() {
    if (!expiry || !bucket || key === undefined) return;
    const due = await expiry.due(now().getTime());
    let failed = false;
    for (const { id, until } of due) {
      try {
        if (!itemId.test(id) || !Number.isSafeInteger(until) || until > now().getTime()) continue;
        const row = await stored(id);
        if (row?.item.retention === 'reserved' && row.item.pendingUntil <= until) {
          // A page of interrupted writers must not starve later deadlines.
          // Only move the hint. Never extend access or infer a graph outcome.
          // Write first so a failure leaves the original retry reachable.
          const next = (Math.floor(Math.max(now().getTime(), until) / 60_000) + 1) * 60_000;
          await expiry.track(id, next);
        }
        if (!row || row.item.retention !== 'temporary' || row.item.pendingUntil !== until) await expiry.forget(id, until);
      } catch { failed = true; }
    }
    if (failed) throw new StoreError(503, 'UNAVAILABLE', 'MediaUploadStorageUnavailable');
  }

  // Never undo a different writer's reservation. A committed or ambiguous
  // write protects the bytes permanently, even if every other writer aborts.
  async function settle(id: string, token: string, keep: boolean) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const row = await stored(id);
      if (!row || row.item.retention !== 'reserved' || !row.item.reservations?.includes(token)) return;
      const { reservations, ...item } = row.item;
      const other = reservations.filter(value => value !== token);
      const next: StoredMedia | Expired = keep ? { ...item, retention: 'protected' }
        : other.length ? { ...item, reservations: other }
        : item.pendingUntil <= now().getTime() ? { expired: true } : { ...item, retention: 'temporary' };
      if (await store().save(id, next, row.etag)) return;
    }
    throw new StoreError(503, 'UNAVAILABLE', 'MediaUploadStorageUnavailable');
  }

  async function protectChanges<T>(view: Pick<ObjectView, 'type'>, changes: Change[],
    write: (beforePersist: () => void) => T | Promise<T>, rejected?: (value: T) => boolean): Promise<T> {
    const token = crypto.randomUUID();
    const pending = new Set<string>();
    const seen = new Set<string>();
    let keep = false;
    let deadline = Infinity;
    async function reserve(reference: PublicMediaReference) {
      const { mediaItemRid: id, mediaSetViewRid: requestedView } = reference.reference.mediaSetViewItem;
      if (!itemId.test(id) || requestedView !== mediaSetViewRid) throw mediaNotFound();
      for (let attempt = 0; attempt < 4; attempt++) {
        const row = await stored(id);
        if (!row || row.item.mediaType !== reference.mimeType) throw mediaNotFound();
        if (row.item.retention !== 'temporary' && row.item.retention !== 'reserved') return;
        if (!pendingForCaller(row.item)) throw mediaNotFound();
        const tokens = row.item.reservations ?? [];
        if (tokens.length >= 32) break;
        pending.add(id);
        if (await store().save(id, { ...row.item, retention: 'reserved', reservations: [...tokens, token] }, row.etag)) {
          deadline = Math.min(deadline, row.item.pendingUntil);
          return;
        }
      }
      throw new StoreError(503, 'UNAVAILABLE', 'MediaUploadStorageUnavailable');
    }
    try {
      for (const change of changes) {
        if (!change.after) continue;
        const type = view.type(change.objectType);
        const before = new Set(rowMediaReferences(type, change.before ?? {}).map(mediaReferenceKey));
        for (const ref of rowMediaReferences(type, change.after)) {
          const key = mediaReferenceKey(ref);
          if (ownsReference(ref) && !seen.has(key) && !before.has(key)) {
            await reserve(ref);
            seen.add(key);
          }
        }
      }
      if (deadline !== Infinity && deadline <= now().getTime()) throw mediaNotFound();
      const result = await write(() => { keep = true; });
      keep = !rejected?.(result);
      return result;
    } finally {
      // An interrupted cleanup leaves a durable reservation. Do not report a
      // successful graph write as failed or replace the original error.
      for (const id of pending) await settle(id, token, keep).catch(() => {});
    }
  }

  function guardRevision(view: Pick<ObjectView, 'type'>, changes: Change[]): import('./foundry-scenarios.mts').RevisionGuard {
    return write => protectChanges(view, changes, begin => {
      begin();
      return write();
    }, result => result === 'conflict' || result === 'expired');
  }

  async function get(set: string, id: string): Promise<UploadedMedia | undefined> {
    if (set !== mediaSetRid || !itemId.test(id) || !bucket || key === undefined) return undefined;
    const entry = await stored(id);
    if (!entry) return undefined;
    const { data, retention: _retention, reservations: _private, ...item } = entry.item;
    // The upload envelope stores the input verbatim. Transform results live
    // in separate records and can never stand in for the original.
    const bytes = Uint8Array.from(base64url.decode(data));
    return { ...item, bytes, originalFile: { bytes, mediaType: item.mediaType } };
  }
  async function fromReference(reference: PublicMediaReference) {
    if (!ownsReference(reference)) return undefined;
    const parts = reference.reference.mediaSetViewItem;
    if (parts.mediaSetViewRid !== mediaSetViewRid) return undefined;
    const item = await get(parts.mediaSetRid, parts.mediaItemRid);
    return item?.mediaType === reference.mimeType ? item : undefined;
  }
  function pendingForCaller(item: Pick<UploadedMedia, 'reader' | 'pendingUntil'>) {
    return item.reader.ontologyRid === reader.ontologyRid && item.reader.subject === reader.subject
      && item.reader.clientId === reader.clientId && item.pendingUntil > now().getTime();
  }
  return {
    mediaSetRid, ownsReference, fromReference, get, pendingForCaller, sweep, protectChanges, guardRevision,
    async upload(url: URL, request: Request, read: (request: Request, cap: number) => Promise<Uint8Array | null>,
      charge: (size: number) => Promise<void>) {
      const name = url.searchParams.get('filename');
      if (!filenamePath(name)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidMediaItemPath');
      const supplied = url.searchParams.get('mediaItemRid');
      if (supplied !== null && !itemId.test(supplied)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidMediaItemRid');
      if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/octet-stream') {
        throw new StoreError(415, 'INVALID_ARGUMENT', 'UnsupportedMediaType');
      }
      const storage = store();
      const bytes = await read(request, MEDIA_UPLOAD_CAP);
      if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'MediaUploadTooLarge');
      await charge(bytes.byteLength);
      const id = (supplied ?? 'ri.mio.main.media-item.' + crypto.randomUUID()).toLowerCase();
      if (supplied && await storage.get(id)) {
        throw new StoreError(409, 'CONFLICT', 'MediaItemRidAlreadyExists', { mediaItemRid: id });
      }
      const timestamp = now();
      const item: StoredMedia = {
        mediaSetRid, mediaItemRid: id, mediaSetViewRids: [mediaSetViewRid], mediaType: await inferMediaType(bytes, name),
        path: name, viewRid: mediaSetViewRid, logicalTimestamp: String(timestamp.getTime()),
        data: base64url.encode(bytes), reader, retention: 'temporary', pendingUntil: timestamp.getTime() + pendingTime,
      };
      // An orphan deadline is safe. Never acknowledge bytes without their deadline.
      await expiry?.track(id, item.pendingUntil);
      if (!await storage.save(id, item)) {
        throw new StoreError(409, 'CONFLICT', 'MediaItemRidAlreadyExists', { mediaItemRid: id });
      }
      return referenceFor(item);
    },
  };
}

type ObjectView = Pick<EvalContext['store'], 'model' | 'type' | 'all'>;

export function typedMediaReferences(type: WireDataType, value: unknown): PublicMediaReference[] {
  const single = (value: unknown) => {
    const reference = mediaReferenceFromWire(value);
    return reference ? [reference] : [];
  };
  if (type.type === 'mediaReference') return single(value);
  const item = type.subType as WireDataType | undefined;
  return type.type === 'array' && item?.type === 'mediaReference' && Array.isArray(value) ? value.flatMap(single) : [];
}

export function rowMediaReferences(type: ReturnType<ObjectView['type']>, row: Record<string, unknown>) {
  return Object.entries(type.properties).flatMap(([name, { dataType }]) => typedMediaReferences(dataType, row[name]));
}

export function visibleMediaReference(store: ObjectView, item: PublicMediaItem) {
  const key = mediaReferenceKey(referenceFor(item));
  return Object.values(store.model.objectTypes).some(type =>
    Object.values(type.properties).some(({ dataType }) => dataType.type === 'mediaReference'
      || (dataType.subType as WireDataType | undefined)?.type === 'mediaReference')
    && store.all(type.apiName).some(row => rowMediaReferences(type, row).some(reference => mediaReferenceKey(reference) === key)));
}

export async function validateStagedMedia(store: Pick<ObjectView, 'type'>, changes: Change[], canUse: UsableMedia) {
  for (const change of changes) {
    if (!change.after) continue;
    const type = store.type(change.objectType);
    const previous = new Set(rowMediaReferences(type, change.before ?? {}).map(mediaReferenceKey));
    for (const reference of rowMediaReferences(type, change.after)) {
      if (!previous.has(mediaReferenceKey(reference)) && !await canUse(reference)) throw mediaNotFound();
    }
  }
}
