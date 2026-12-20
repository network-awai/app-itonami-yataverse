import { base64url } from 'jose';
import type { WireDataType } from '../../src/osdk/model.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import { StoreError, type Change } from '../../src/osdk/store.mts';
import { mediaPathSegments } from '../../src/osdk/media-read.mts';
import { isMediaRid, mediaReferenceFromWire, type PublicMediaItem, type PublicMediaReference } from '../../src/osdk/media-references.mts';
import { hasWavSignature, WAV_MEDIA_TYPE } from './foundry-media-audio.mts';
import { detectMediaContainer } from './foundry-media-containers.mts';
import { DICOM_MEDIA_TYPE, hasDicomSignature } from './foundry-media-dicom.mts';
import { EML_MEDIA_TYPE, parseEml } from './foundry-media-email.mts';
import { hasMp3Signature, MP3_MEDIA_TYPE } from './foundry-media-mp3.mts';
import { hasTiffSignature, TIFF_MEDIA_TYPE } from './foundry-media-image-pdf.mts';
import { CSV_MEDIA_TYPE, XLSX_MEDIA_TYPE, spreadsheetMetadata } from './foundry-media-spreadsheet.mts';
import type { MediaSetEntry } from '../../src/osdk/media-catalog.mts';
import { mediaSetTransactions } from './foundry-media-transactions.mts';
import { federatedObject, registrationMetadata, type FederatedStore, type RegisteredSource } from './foundry-media-federation.mts';
import { sealedR2 } from './foundry-r2-envelope.mts';

export const MEDIA_UPLOAD_ROUTE = '/api/v2/mediasets/media/upload';
export type MediaPropertyBacking = {
  objectType: string; property: string;
  mediaSetRid: string; mediaSetViewRid: string; branch: string; requirePath?: boolean;
};

export const MEDIA_UPLOAD_CAP = 8 * 1024 * 1024;
const pendingTime = 60 * 60 * 1000;
const itemId = /^ri\.mio\.main\.media-item\.[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$/;
type Reader = { ontologyRid: string; subject: string; clientId?: string };
type Expired = { expired: true };
type StoredMedia = { managed?: { branch: string; tx?: string; nonce: string }; backing?: MediaPropertyBacking; retention?: 'temporary' | 'reserved' | 'protected'; reservations?: string[] } & Omit<PublicMediaItem, 'bytes' | 'originalFile'> & { reader: Reader; pendingUntil: number }
  & ({ data: string; external?: never } | { external: RegisteredSource; data?: never });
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
  propertyBackings?: readonly MediaPropertyBacking[] | string,
  catalog?: readonly MediaSetEntry[] | string,
  federatedStore?: FederatedStore,
) {
  const scope = reader.ontologyRid.split('.').at(-1)!;
  const mediaSetRid = 'ri.mio.main.media-set.yataverse-uploads-' + scope;
  const mediaSetViewRid = 'ri.mio.main.view.yataverse-uploads-' + scope;
  const store = () => sealedR2<StoredMedia | Expired>(bucket, key, {
    prefix: 'media/uploads/' + scope + '/', type: 'yataverse-media-upload-v1', limit: 12 * 1024 * 1024,
    unavailable: 'MediaUploadStorageUnavailable', tooLarge: 'MediaUploadTooLarge',
  });
  // A property upload writes to its backing set immediately. Never select
  // a branch from the caller, a visible row, or the temporary upload set.
  const propertyStore = () => sealedR2<StoredMedia | Expired>(bucket, key, {
    prefix: 'media/properties/' + scope + '/', type: 'yataverse-media-property-v1', limit: 12 * 1024 * 1024,
    unavailable: 'MediaUploadStorageUnavailable', tooLarge: 'MediaUploadTooLarge',
  });
  function bindings(): readonly MediaPropertyBacking[] {
    if (propertyBackings === undefined) return [];
    const invalid = () => new StoreError(503, 'UNAVAILABLE', 'MediaPropertyConfigurationInvalid');
    let rows: unknown;
    try { rows = typeof propertyBackings === 'string' ? JSON.parse(propertyBackings) : propertyBackings; }
    catch { throw invalid(); }
    if (!Array.isArray(rows) || !rows.every(b => b && typeof b === 'object'
      && ['objectType', 'property', 'branch'].every(field => typeof b[field] === 'string' && b[field].trim())
      && isMediaRid(b.mediaSetRid, 'set') && b.mediaSetRid !== mediaSetRid && isMediaRid(b.mediaSetViewRid, 'view')
      && (b.requirePath === undefined || typeof b.requirePath === 'boolean')
      && Object.keys(b).every(name => ['objectType','property','branch','mediaSetRid','mediaSetViewRid','requirePath'].includes(name)))) {
      throw invalid();
    }
    return rows;
  }
  function target(objectType: string, property: string) {
    const rows = bindings();
    const matches = rows.filter(b => b.objectType === objectType && b.property === property);
    if (matches.length !== 1) return;
    const only = matches[0];
    if (rows.some(b => b.mediaSetViewRid === only.mediaSetViewRid &&
        (b.branch !== only.branch || b.mediaSetRid !== only.mediaSetRid))) return;
    return only;
  }
  function propertyTarget(view: Pick<ObjectView, 'type'>, route: RegExpExecArray, url: URL) {
    for (const [name, value] of url.searchParams) {
      if (!['mediaItemPath','sdkPackageRid','sdkVersion','preview'].includes(name)
        || !value || url.searchParams.getAll(name).length !== 1) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter', { parameter: name });
      }
    }
    if (url.searchParams.get('preview') !== 'true') throw new StoreError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
    const [objectType, property] = mediaPathSegments(route.slice(2));
    const type = view.type(objectType);
    if (!Object.hasOwn(type.properties, property) || type.properties[property].dataType.type !== 'mediaReference') {
      throw new StoreError(404, 'NOT_FOUND', 'PropertyNotFound', { objectType, property });
    }
    const backing = target(type.apiName, property);
    if (!backing) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidMediaPropertyBacking', { objectType, property });
    return backing;
  }
  // Path names stay out of storage keys. Derive a dedicated lookup key and
  // bind each pointer to the ontology, backing set, view and branch.
  const pathStore = () => sealedR2<{ id: string }>(bucket, key, {
    prefix: 'media/paths/' + scope + '/', type: 'yataverse-media-path-v1', limit: 1024,
    unavailable: 'MediaUploadStorageUnavailable', tooLarge: 'MediaUploadTooLarge',
  });
  async function pathKey(set: string, view: string, branch: string, path: string) {
    try {
      const encoder = new TextEncoder();
      const base = await crypto.subtle.importKey('raw', Uint8Array.from(base64url.decode(String(key))), 'HKDF', false, ['deriveKey']);
      const hmac = await crypto.subtle.deriveKey({
        name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(reader.ontologyRid), info: encoder.encode('yataverse-media-path-v1'),
      }, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
      return base64url.encode(new Uint8Array(await crypto.subtle.sign('HMAC', hmac,
        encoder.encode(JSON.stringify([set, view, branch, path])))));
    } catch { throw new StoreError(503, 'UNAVAILABLE', 'MediaUploadStorageUnavailable'); }
  }
  const transactions = mediaSetTransactions(bucket, key, reader, catalog, {
    address: pathKey, validPath: filenamePath,
    async stage(set, branch, request, read, charge, path, supplied, tx, physicalItemName) {
      if (set.rid === mediaSetRid) throw new StoreError(503, 'UNAVAILABLE', 'MediaSetCatalogUnavailable');
      if (path !== null && !filenamePath(path)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidMediaItemPath');
      if (supplied !== null && !itemId.test(supplied)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidMediaItemRid', { mediaItemRid: supplied });
      let payload: { data: string } | { external: RegisteredSource; metadata: Record<string, unknown> };
      let mediaType: string;
      if (physicalItemName !== undefined) {
        const object = await federatedObject(federatedStore, set, reader, physicalItemName, MEDIA_UPLOAD_CAP, undefined, charge);
        mediaType = await inferMediaType(object.bytes, physicalItemName);
        payload = { external: object.source, metadata: await registrationMetadata(set, path, object.bytes, mediaType) };
      } else {
        if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/octet-stream') {
          throw new StoreError(415, 'INVALID_ARGUMENT', 'UnsupportedMediaType');
        }
        const bytes = await read(request, MEDIA_UPLOAD_CAP);
        if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'MediaUploadTooLarge');
        await charge(bytes.byteLength);
        if (!bytes.length) throw new StoreError(400, 'INVALID_ARGUMENT', 'MissingMediaItemContent', { mediaSetRid: set.rid, path });
        mediaType = await inferMediaType(bytes, path ?? '');
        payload = { data: base64url.encode(bytes) };
      }
      const id = (supplied ?? 'ri.mio.main.media-item.' + crypto.randomUUID()).toLowerCase();
      const item: StoredMedia = {
        mediaSetRid: set.rid, mediaItemRid: id, viewRid: branch.viewRid, mediaSetViewRids: [branch.viewRid],
        ...payload, mediaType, path: path ?? undefined,
        logicalTimestamp: String(now().getTime()), reader,
        managed: { branch: branch.name, tx, nonce: crypto.randomUUID() }, retention: 'protected', pendingUntil: 0,
      };
      const storage = propertyStore();
      try {
        if (await storage.save(id, item)) return { id, mediaType };
      } catch (failure) {
        // A caller can choose the RID. Only our private per-attempt nonce
        // proves that a record found after a lost reply is our write.
        const saved = (await storage.get(id).catch(() => undefined))?.value;
        if (saved && !('expired' in saved) && saved.managed?.nonce === item.managed!.nonce) return { id, mediaType };
        throw failure;
      }
      throw new StoreError(409, 'CONFLICT', 'MediaItemRidAlreadyExists', { mediaItemRid: id });
    },
    async recheck(set, id, view, tx, charge) {
      const item = (await propertyStore().get(id))?.value;
      if (!item || 'expired' in item || !item.managed || !item.external || !item.metadata || item.managed.tx !== tx
          || item.mediaSetRid !== set.rid || item.mediaItemRid !== id || item.viewRid !== view
          || item.reader.ontologyRid !== reader.ontologyRid || item.reader.subject !== reader.subject
          || item.reader.clientId !== reader.clientId || (set.mediaSchema !== 'MULTIMODAL'
            && set.mediaSchema !== String(item.metadata.type).toUpperCase())) throw mediaNotFound();
      await federatedObject(federatedStore, set, reader, item.external.physicalItemName, MEDIA_UPLOAD_CAP, item.external, charge);
    },
    async discard(set, id, tx) {
      const storage = propertyStore();
      const entry = await storage.get(id);
      if (!entry || 'expired' in entry.value) return;
      const item = entry.value;
      if (!item.managed || item.managed.tx !== tx || item.mediaSetRid !== set || item.mediaItemRid !== id
        || item.reader.ontologyRid !== reader.ontologyRid || item.reader.subject !== reader.subject
        || item.reader.clientId !== reader.clientId || !await storage.save(id, { expired: true }, entry.etag)) {
        throw new StoreError(503, 'UNAVAILABLE', 'MediaUploadStorageUnavailable');
      }
    },
  });
  async function lookup(set: string, view: string, branch: string, path: string) {
    const legacy = bindings().some(b => b.mediaSetRid === set && b.mediaSetViewRid === view && b.branch === branch);
    const writable = transactions.writable(set);
    if (!legacy && !writable && (!bucket || key === undefined)) return;
    const address = await pathKey(set, view, branch, path);
    const managed = await transactions.lookup(set, view, address, path);
    if (managed !== undefined || !legacy) return managed;
    return (await pathStore().get(address))?.value.id;
  }
  async function publishPath(backing: MediaPropertyBacking, path: string, id: string) {
    let uncertain = false;
    try {
      const address = await pathKey(backing.mediaSetRid, backing.mediaSetViewRid, backing.branch, path);
      if (transactions.writable(backing.mediaSetRid)) {
        await transactions.indexProperty(backing.mediaSetRid, backing.branch, backing.mediaSetViewRid, address, path, id,
          () => { uncertain = true; });
        return;
      }
      const paths = pathStore();
      for (let attempt = 0; attempt < 4; attempt++) {
        const old = await paths.get(address);
        try {
          if (await paths.save(address, { id }, old?.etag)) return;
        } catch (failure) {
          // A lost reply can follow a successful write. A newer writer could
          // already have replaced our entry, so absence is not a rejection.
          uncertain = true;
          const current = await paths.get(address).catch(() => undefined);
          if (current?.value.id === id) return;
          throw failure;
        }
      }
      throw new StoreError(503, 'UNAVAILABLE', 'MediaUploadStorageUnavailable');
    } catch (failure) {
      if (!uncertain) {
        // No pointer was ever published for this newly allocated RID. Leave
        // the previous path value intact and discard only our own bytes.
        const files = propertyStore();
        const record = await files.get(id).catch(() => undefined);
        if (record && !('expired' in record.value) && record.value.mediaItemRid === id
          && record.value.reader.ontologyRid === reader.ontologyRid && record.value.path === path) {
          await files.save(id, { expired: true }, record.etag).catch(() => false);
        }
      }
      throw failure;
    }
  }
  async function propertyItem(set: string, id: string) {
    if (!bindings().some(b => b.mediaSetRid === set) && !transactions.writable(set)) return;
    const item = (await propertyStore().get(id))?.value;
    if (!item || 'expired' in item || item.mediaSetRid !== set || item.mediaItemRid !== id || item.reader.ontologyRid !== reader.ontologyRid) return;
    if (item.managed) {
      if (!item.viewRid || !await transactions.published(set, item.managed.branch, item.viewRid, id)) throw mediaNotFound();
      return item;
    }
    if (!item.backing) return;
    const backing = target(item.backing.objectType, item.backing.property);
    if (backing && backing.mediaSetRid === set && backing.branch === item.backing.branch
      && backing.mediaSetViewRid === item.backing.mediaSetViewRid && backing.mediaSetViewRid === item.viewRid) return item;
  }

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
    if (!itemId.test(id) || !bucket || key === undefined) return undefined;
    const record = set === mediaSetRid ? (await stored(id))?.item : await propertyItem(set, id);
    if (!record) return undefined;
    if (set !== mediaSetRid && !await transactions.visible(record, record.viewRid)) throw mediaNotFound();
    const { data, external, retention: _retention, reservations: _private, backing, managed, ...item } = record;
    let bytes: Uint8Array<ArrayBuffer>;
    if (external) {
      const current = transactions.writable(set);
      if (!current || !managed || !item.metadata || (current.mediaSchema !== 'MULTIMODAL'
        && current.mediaSchema !== String(item.metadata.type).toUpperCase())) throw mediaNotFound();
      // Recheck the live grant and pin the registered bytes. Neither lookup
      // nor an old read token permits a replacement object under the same key.
      bytes = (await federatedObject(federatedStore, current, reader,
        external.physicalItemName, MEDIA_UPLOAD_CAP, external)).bytes;
      // An authenticated store read can outlive a simultaneous clear.
      if (!await transactions.visible(record, record.viewRid)) throw mediaNotFound();
    } else {
      bytes = Uint8Array.from(base64url.decode(data));
    }
    // Only the recorded owner may use an unlinked property upload. It
    // already belongs to a durable set, so it has no temporary deadline.
    return { ...item, pendingUntil: backing || managed ? Infinity : item.pendingUntil, bytes, originalFile: { bytes, mediaType: item.mediaType } };
  }
  async function fromReference(reference: PublicMediaReference) {
    const parts = reference.reference.mediaSetViewItem;
    const item = await get(parts.mediaSetRid, parts.mediaItemRid);
    return item?.mediaType === reference.mimeType && item.mediaSetViewRids.includes(parts.mediaSetViewRid) ? item : undefined;
  }
  function pendingForCaller(item: Pick<UploadedMedia, 'reader' | 'pendingUntil'>) {
    return item.reader.ontologyRid === reader.ontologyRid && item.reader.subject === reader.subject
      && item.reader.clientId === reader.clientId && item.pendingUntil > now().getTime();
  }
  return {
    mediaSetRid, visible: transactions.visible, managedSet: transactions.writable, writeSet: transactions.write, propertyTarget, lookup, ownsReference, fromReference, get, pendingForCaller, sweep, protectChanges, guardRevision,
    async upload(url: URL, request: Request, read: (request: Request, cap: number) => Promise<Uint8Array | null>,
      charge: (size: number) => Promise<void>, backing?: MediaPropertyBacking) {
      const name = url.searchParams.get(backing ? 'mediaItemPath' : 'filename');
      if ((name !== null || !backing || backing.requirePath) && !filenamePath(name)) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidMediaItemPath');
      }
      const supplied = backing ? null : url.searchParams.get('mediaItemRid');
      if (supplied !== null && !itemId.test(supplied)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidMediaItemRid');
      if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/octet-stream') {
        throw new StoreError(415, 'INVALID_ARGUMENT', 'UnsupportedMediaType');
      }
      const storage = backing ? propertyStore() : store();
      const bytes = await read(request, MEDIA_UPLOAD_CAP);
      if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'MediaUploadTooLarge');
      await charge(bytes.byteLength);
      const id = (supplied ?? 'ri.mio.main.media-item.' + crypto.randomUUID()).toLowerCase();
      if (supplied && await storage.get(id)) {
        throw new StoreError(409, 'CONFLICT', 'MediaItemRidAlreadyExists', { mediaItemRid: id });
      }
      const timestamp = now();
      const viewRid = backing?.mediaSetViewRid ?? mediaSetViewRid;
      const item: StoredMedia = {
        mediaSetRid: backing?.mediaSetRid ?? mediaSetRid, mediaItemRid: id, mediaSetViewRids: [viewRid],
        mediaType: await inferMediaType(bytes, name ?? ''), path: name ?? undefined, viewRid,
        logicalTimestamp: String(timestamp.getTime()), data: base64url.encode(bytes), reader,
        ...(backing ? { backing, retention: 'protected', pendingUntil: 0 }
          : { retention: 'temporary', pendingUntil: timestamp.getTime() + pendingTime }),
      };
      // An orphan deadline is safe. Never acknowledge temporary bytes without their deadline.
      if (!backing) await expiry?.track(id, item.pendingUntil);
      if (!await storage.save(id, item)) {
        throw new StoreError(409, 'CONFLICT', 'MediaItemRidAlreadyExists', { mediaItemRid: id });
      }
      if (backing && name) await publishPath(backing, name, id);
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
