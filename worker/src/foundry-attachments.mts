import { attachmentCardinality, attachmentReferences, isAttachmentRid } from '../../src/osdk/attachment-values.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import { StoreError } from '../../src/osdk/store.mts';

type Attachment = { rid: string; filename: string; mediaType: string; bytes: Uint8Array<ArrayBuffer> };
type AttachmentRecords = Map<string, Attachment>;

export const ATTACHMENT_ROUTE = /^\/api\/v2\/ontologies\/attachments\/([^/]+)(?:\/(content))?$/;
export const ATTACHMENT_PROPERTY_ROUTE = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/([^/]+)\/([^/]+)\/attachments\/([^/]+)(?:\/([^/]+))?(?:\/(content))?$/;

function notFound(rid?: string) {
  return new StoreError(404, 'NOT_FOUND', 'AttachmentNotFound', rid === undefined ? {} : { attachmentRid: rid });
}

function metadata({ rid, filename, mediaType, bytes }: Attachment) {
  return { rid, filename, sizeBytes: String(bytes.byteLength), mediaType };
}

function contents({ mediaType, bytes }: Attachment) {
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

export function readAttachmentByRid(store: EvalContext['store'], records: AttachmentRecords | undefined, path: RegExpExecArray): Response {
  const [rid, content] = pathSegments(path.slice(1));
  const record = isAttachmentRid(rid) ? records?.get(rid) : undefined;
  if (!record) throw notFound(rid);

  // Knowing an RID cannot grant access after all readable references are removed.
  for (const type of Object.values(store.model.objectTypes)) {
    const fields = Object.entries(type.properties).flatMap(([name, { dataType }]) => {
      const cardinality = attachmentCardinality(dataType);
      return cardinality ? [{ name, cardinality }] : [];
    });
    if (fields.length && store.all(type.apiName).some(row => fields.some(({ name, cardinality }) =>
      attachmentReferences(cardinality, row[name])?.some(reference => reference.rid === rid)))) {
      return content ? contents(record) : Response.json(metadata(record));
    }
  }
  throw notFound(rid);
}

export function readAttachmentProperty(store: EvalContext['store'], records: AttachmentRecords | undefined, path: RegExpExecArray): Response {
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
  const attachments = references.map(({ rid }) => {
    const record = records?.get(rid);
    if (!record) throw notFound(rid);
    return record;
  });
  const rid = selector === 'content' && !tail ? undefined : selector;
  const content = Boolean(tail || selector === 'content');
  if (!rid && cardinality === 'multiple') {
    if (content) throw new StoreError(400, 'INVALID_ARGUMENT', 'AttachmentRidRequired', { property });
    return Response.json({ type: 'multiple', data: attachments.map(metadata) });
  }
  const attachment = rid ? attachments.find(entry => entry.rid === rid) : attachments[0];
  if (!attachment) throw notFound(rid);
  if (content) return contents(attachment);
  return Response.json(rid ? metadata(attachment) : { type: 'single', ...metadata(attachment) });
}
