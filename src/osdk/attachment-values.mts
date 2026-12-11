import type { ObjectTypeModel, WireDataType } from './model.mts';

type AttachmentReference = { rid: string };

export const ATTACHMENT_UPLOAD_LIMIT = 200_000_000;
export const ATTACHMENT_PENDING_TTL_MS = 60 * 60 * 1000;

export function validAttachmentFilename(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && value.length <= 255 && !/[\u0000-\u001f\u007f/\\]/.test(value);
}

export function validAttachmentMediaType(value: unknown): value is string {
  return typeof value === 'string' && /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/.test(value);
}

export function isAttachmentRid(value: unknown): value is string {
  return typeof value === 'string' && /^ri\.attachments\.[A-Za-z0-9_-]*\.attachment\.[A-Za-z0-9_-]{1,160}$/.test(value);
}

export function attachmentCardinality(dataType: WireDataType): 'single' | 'multiple' | undefined {
  if (dataType.type === 'attachment') return 'single';
  const item = dataType.subType;
  if (dataType.type === 'array' && item && typeof item === 'object' && 'type' in item && item.type === 'attachment') {
    return 'multiple';
  }
}

export function isAttachmentReference(value: unknown): value is AttachmentReference {
  return Boolean(value && typeof value === 'object' && Object.keys(value).length === 1
    && 'rid' in value && isAttachmentRid(value.rid));
}

export function attachmentReferences(cardinality: 'single' | 'multiple', value: unknown): AttachmentReference[] | undefined {
  if (value == null) return [];
  if (cardinality === 'single') return isAttachmentReference(value) ? [value] : undefined;
  return Array.isArray(value) && value.every(isAttachmentReference) ? value : undefined;
}

export function rowAttachmentRids(type: ObjectTypeModel, row: Record<string, unknown>): string[] {
  return Object.entries(type.properties).flatMap(([name, { dataType }]) => {
    const cardinality = attachmentCardinality(dataType);
    return cardinality ? (attachmentReferences(cardinality, row[name]) ?? []).map(reference => reference.rid) : [];
  });
}
