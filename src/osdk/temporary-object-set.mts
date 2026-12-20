import { StoreError } from './store.mts';

export const TEMPORARY_OBJECT_SET_TTL_MS = 60 * 60 * 1000;
export const TEMPORARY_OBJECT_SET_RID_PREFIX = 'ri.object-set.main.temporary-object-set.';
const temporaryRid = /^ri\.object-set\.main\.temporary-object-set\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function isTemporaryObjectSetRid(rid: unknown): rid is string {
  return typeof rid === 'string' && temporaryRid.test(rid);
}

export function objectSetNotFound(rid: unknown): StoreError {
  return new StoreError(404, 'NOT_FOUND', 'ObjectSetNotFound', { objectSetRid: rid });
}

export function validateTemporaryObjectSetQuery(url: URL, create: boolean): void {
  for (const [name, value] of url.searchParams) {
    const valid = name === 'preview'
      ? value === 'true'
      : create && (name === 'sdkPackageRid' || name === 'sdkVersion') && value.length > 0;
    if (!valid || url.searchParams.getAll(name).length > 1) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter', { parameter: name });
    }
  }
}
