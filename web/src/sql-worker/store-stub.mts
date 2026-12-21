// AWAI-4640: in-memory OntologyStore stub for the browser SQL worker.
// The fs-backed store is only used by the SQL table adapter for type/pk
// lookups on snapshot tables; snapshots already carry rows, so a read-only
// in-memory model satisfies the same surface without touching disk.
export class StoreError extends Error {
  constructor(status, errorCode, errorName, parameters = {}) {
    super(errorName);
    this.status = status; this.errorCode = errorCode; this.errorName = errorName; this.parameters = parameters;
  }
}
export function pkKey(value) { return JSON.stringify(value); }
function coerceScalar(value) {
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return Number(value);
  return value;
}
export class OntologyStore {
  constructor(model) { this.model = model; }
  type(name) {
    if (!Object.hasOwn(this.model.objectTypes, name)) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: name });
    return this.model.objectTypes[name];
  }
  primaryKey(typeName, raw) {
    const type = this.type(typeName);
    const dataType = type.properties[type.primaryKey].dataType;
    const key = dataType.type === 'boolean' && (raw === 'true' || raw === 'false') ? raw === 'true' : raw;
    let value = key;
    if (dataType.type === 'integer' || dataType.type === 'short' || dataType.type === 'byte') value = coerceScalar(key);
    if (value === undefined || value === null) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPrimaryKey', { objectType: typeName, primaryKey: raw });
    return value;
  }
}
