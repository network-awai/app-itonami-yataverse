import { attachmentCardinality, attachmentReferences, isAttachmentRid } from '../../src/osdk/attachment-values.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import { StoreError } from '../../src/osdk/store.mts';
import type { PrivateAttachment, WorkerPrivateAttachments } from './foundry-private-attachments.mts';

type CarAttachment = { rid: string; filename: string; mediaType: string; bytes: Uint8Array<ArrayBuffer> };
type AttachmentRecords = Map<string, CarAttachment>;
type Attachment = CarAttachment | PrivateAttachment;

export const ATTACHMENT_UPLOAD_ROUTE = '/api/v2/ontologies/attachments/upload';
export function attachmentUploadRoute(path: string) {
  if (path === ATTACHMENT_UPLOAD_ROUTE) return { segment: undefined };
  if (!path.startsWith(ATTACHMENT_UPLOAD_ROUTE + '/')) return undefined;
  const segment = path.slice(ATTACHMENT_UPLOAD_ROUTE.length + 1);
  if (!segment.includes('/')) return { segment };
}

export const ATTACHMENT_ROUTE = /^\/api\/v2\/ontologies\/attachments\/([^/]+)(?:\/(content))?$/;
export const ATTACHMENT_PROPERTY_ROUTE = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/([^/]+)\/([^/]+)\/attachments\/([^/]+)(?:\/([^/]+))?(?:\/(content))?$/;

function notFound(rid?: string) {
  return new StoreError(404, 'NOT_FOUND', 'AttachmentNotFound', rid === undefined ? {} : { attachmentRid: rid });
}

export function attachmentMetadata(attachment: Attachment) {
  const { rid, filename, mediaType } = attachment;
  return { rid, filename, sizeBytes: String('bytes' in attachment ? attachment.bytes.byteLength : attachment.size), mediaType };
}

async function contents(attachment: Attachment, uploads: WorkerPrivateAttachments) {
  const { mediaType } = attachment;
  const bytes = 'bytes' in attachment ? attachment.bytes : await uploads.content(attachment);
  return new Response(bytes, {
    headers: {
      'content-type': mediaType,
      'content-disposition': 'attachment',
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
    },
  });
}

function pathSegments(segments: (string | undefined)[]) {
  try {
    return segments.map(segment => segment === undefined ? undefined : decodeURIComponent(segment));
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath');
  }
}

export function hasAttachmentReference(store: EvalContext['store'], rid: string): boolean {
  for (const type of Object.values(store.model.objectTypes)) {
    const fields = Object.entries(type.properties).flatMap(([name, { dataType }]) => {
      const cardinality = attachmentCardinality(dataType);
      return cardinality ? [{ name, cardinality }] : [];
    });
    if (fields.length && store.all(type.apiName).some(row => fields.some(({ name, cardinality }) =>
      attachmentReferences(cardinality, row[name])?.some(reference => reference.rid === rid)))) {
      return true;
    }
  }
  return false;
}

export async function canUseAttachment(
  store: EvalContext['store'], records: AttachmentRecords | undefined, uploads: WorkerPrivateAttachments, rid: string,
): Promise<boolean> {
  if (records?.has(rid)) return hasAttachmentReference(store, rid);
  const file = await uploads.get(rid);
  return Boolean(file && (uploads.pendingForCaller(file) || hasAttachmentReference(store, rid)));
}

export async function readAttachmentByRid(
  store: EvalContext['store'], records: AttachmentRecords | undefined, uploads: WorkerPrivateAttachments, path: RegExpExecArray,
): Promise<Response> {
  const [rid, content] = pathSegments(path.slice(1));
  if (!isAttachmentRid(rid)) throw notFound(rid);
  const record = records?.get(rid) ?? await uploads.get(rid);
  const pending = record && !('bytes' in record) && uploads.pendingForCaller(record);
  if (!record || (!pending && !hasAttachmentReference(store, rid))) throw notFound(rid);
  return content ? contents(record, uploads) : Response.json(attachmentMetadata(record));
}

export async function readAttachmentProperty(
  store: EvalContext['store'], records: AttachmentRecords | undefined, uploads: WorkerPrivateAttachments, path: RegExpExecArray,
): Promise<Response> {
  const [typeName, key, property, selector, tail] = pathSegments(path.slice(2));
  const type = store.type(typeName!);
  const primaryKey = store.primaryKey(type.apiName, key);
  const row = store.get(type.apiName, primaryKey);
  if (!row) throw new StoreError(404, 'NOT_FOUND', 'ObjectNotFound', { objectType: type.apiName, primaryKey });
  const schema = Object.hasOwn(type.properties, property!) ? type.properties[property!] : undefined;
  const cardinality = schema && attachmentCardinality(schema.dataType);
  if (!cardinality) throw new StoreError(404, 'NOT_FOUND', 'PropertyNotFound', { objectType: type.apiName, property });

  const references = attachmentReferences(cardinality, row[property!]);
  if (!references) throw notFound();
  const rid = selector === 'content' && !tail ? undefined : selector;
  const content = Boolean(tail || selector === 'content');
  if (!rid && cardinality === 'multiple') {
    if (content) throw new StoreError(400, 'INVALID_ARGUMENT', 'AttachmentRidRequired', { property });
    const data = [];
    for (const reference of references) {
      const record = records?.get(reference.rid) ?? await uploads.get(reference.rid);
      if (!record) throw notFound(reference.rid);
      data.push(attachmentMetadata(record));
    }
    return Response.json({ type: 'multiple', data });
  }
  const reference = rid ? references.find(entry => entry.rid === rid) : references[0];
  if (!reference) throw notFound(rid);
  const attachment = records?.get(reference.rid) ?? await uploads.get(reference.rid);
  if (!attachment) throw notFound(reference.rid);
  if (content) return contents(attachment, uploads);
  return Response.json(rid ? attachmentMetadata(attachment) : { type: 'single', ...attachmentMetadata(attachment) });
}
