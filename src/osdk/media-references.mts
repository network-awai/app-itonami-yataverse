export interface MediaSetViewItem {
  mediaSetRid: string;
  mediaSetViewRid: string;
  mediaItemRid: string;
}

export interface PublicMediaReference {
  mimeType: string;
  reference: { type: 'mediaSetViewItem'; mediaSetViewItem: MediaSetViewItem };
}

export interface PublicMediaItem {
  mediaSetRid: string;
  mediaItemRid: string;
  mediaSetViewRids: string[];
  mediaType: string;
  viewRid?: string;
  logicalTimestamp?: string;
  originallyUploadedFileMimeType?: string;
  /** Present only when the source supplies the original file itself. */
  originalFile?: { mediaType: string; bytes: Uint8Array<ArrayBuffer> };
  attribution?: { creatorId: string; creationTimestamp: string };
  path?: string;
  metadata?: Record<string, unknown>;
  bytes: Uint8Array<ArrayBuffer>;
}

const mediaRids = {
  set: /^ri\.mio\.[A-Za-z0-9_-]*\.media-set\.[A-Za-z0-9_-]{1,160}$/,
  item: /^ri\.mio\.[A-Za-z0-9_-]*\.media-item\.[A-Za-z0-9_-]{1,160}$/,
  view: /^ri\.mio\.[A-Za-z0-9_-]*\.view\.[A-Za-z0-9_-]{1,160}$/,
};

export function isMediaRid(value: unknown, type: keyof typeof mediaRids): value is string {
  return typeof value === 'string' && mediaRids[type].test(value);
}

export function isMediaType(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 127
    && /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(value);
}

export function mediaItemKey(mediaSetRid: string, mediaItemRid: string): string {
  return mediaSetRid + '/' + mediaItemRid;
}

function objectWithKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function isPublicMediaReference(value: unknown): value is PublicMediaReference {
  if (!objectWithKeys(value, ['mimeType', 'reference']) || !isMediaType(value.mimeType)
      || !objectWithKeys(value.reference, ['type', 'mediaSetViewItem']) || value.reference.type !== 'mediaSetViewItem') return false;
  const item = value.reference.mediaSetViewItem;
  return objectWithKeys(item, ['mediaSetRid', 'mediaSetViewRid', 'mediaItemRid'])
    && isMediaRid(item.mediaSetRid, 'set') && isMediaRid(item.mediaItemRid, 'item') && isMediaRid(item.mediaSetViewRid, 'view');
}

/** Wire read tokens authorize retrieval and are never part of a stored media value. */
export function mediaReferenceFromWire(value: unknown): PublicMediaReference | undefined {
  if (isPublicMediaReference(value)) return value;
  if (!objectWithKeys(value, ['mimeType', 'reference'])
      || !objectWithKeys(value.reference, ['type', 'mediaSetViewItem'])
      || !objectWithKeys(value.reference.mediaSetViewItem, ['mediaSetRid', 'mediaSetViewRid', 'mediaItemRid', 'token'])
      || typeof value.reference.mediaSetViewItem.token !== 'string') return undefined;
  const { token: _token, ...parts } = value.reference.mediaSetViewItem;
  const reference = { ...value, reference: { ...value.reference, mediaSetViewItem: parts } };
  return isPublicMediaReference(reference) ? reference : undefined;
}

export function referencedMediaItem(value: unknown, items: ReadonlyMap<string, PublicMediaItem> | undefined): PublicMediaItem | undefined {
  if (!isPublicMediaReference(value)) return undefined;
  const { mediaSetRid, mediaItemRid, mediaSetViewRid } = value.reference.mediaSetViewItem;
  const item = items?.get(mediaItemKey(mediaSetRid, mediaItemRid));
  return item?.mediaSetViewRids.includes(mediaSetViewRid) && item.mediaType === value.mimeType ? item : undefined;
}
