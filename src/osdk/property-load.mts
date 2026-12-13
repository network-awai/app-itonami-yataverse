import type { ObjectTypeModel, PropertyModel, WireDataType } from './model.mts';
import { record } from './object-set-validation.mts';
import type { PropertyModifiers } from './property-modifiers.mts';
import { comparable } from './query.mts';
import { StoreError } from './store.mts';

type Json = Record<string, any>;
const levels = new Set(['noLoadLevel', 'applyReducers', 'extractMainValue', 'applyReducersAndExtractMainValue']);

function validLevel(level: unknown): boolean {
  return record(level) && levels.has(level.type) && Object.keys(level).length === 1;
}

function identifier(entry: unknown): boolean {
  return record(entry) && (entry.type === 'primaryKeyProperty' || entry.type === 'titleProperty'
    || (entry.type === 'property' && typeof entry.apiName === 'string' && entry.apiName.length > 0));
}

export function supportsProjection(body: Json): boolean {
  return (body.defaultLoadLevel === undefined || validLevel(body.defaultLoadLevel))
    && (body.select === undefined || (Array.isArray(body.select) && body.select.every(name => typeof name === 'string')))
    && (body.selectV2 === undefined || (Array.isArray(body.selectV2) && body.selectV2.every(entry =>
      identifier(entry) || (record(entry) && entry.type === 'propertyWithLoadLevel'
        && identifier(entry.propertyIdentifier) && validLevel(entry.loadLevel)))));
}

function reducedIndex(values: unknown[], element: WireDataType, rules: NonNullable<PropertyModifiers['reducers']>) {
  // Stable first match for ties. Nulls sort last in either direction.
  function before(a: unknown, b: unknown) {
    for (const { field, direction } of rules) {
      const left = field === undefined ? a : record(a) ? a[field] : null;
      const right = field === undefined ? b : record(b) ? b[field] : null;
      if (left == null && right == null) continue;
      if (left == null || right == null) return right == null;
      const kind = field === undefined ? element.type : element.structFieldTypes?.find(f => f.apiName === field)?.dataType.type;
      const [x, y] = comparable(left, right, kind);
      if (x !== y) return direction === 'ASCENDING_NULLS_LAST' ? x < y : x > y;
    }
    return false;
  }
  let best = 0;
  for (let i = 1; i < values.length; i++) if (before(values[i], values[best])) best = i;
  return best;
}

function transform(value: unknown, type: WireDataType, level: string, key: string, indices?: Map<string, number>) {
  const rules = type.reducers as PropertyModifiers['reducers'];
  if (level !== 'extractMainValue' && type.type === 'array' && rules?.length && Array.isArray(value)) {
    type = type.subType as WireDataType;
    if (!value.length) return null;
    const index = reducedIndex(value, type, rules);
    indices?.set(key, index);
    value = value[index];
  }
  const main = type.mainValue as PropertyModifiers['mainValue'];
  if (level === 'applyReducers' || type.type !== 'struct' || !main?.fields.length || !record(value)) return value;
  const row = value;
  const read = (field: string) => Object.hasOwn(row, field) ? row[field] : null;
  return main.fields.length === 1 ? read(main.fields[0]) : Object.fromEntries(main.fields.map(key => [key, read(key)]));
}

export function projection(body: Json, type?: ObjectTypeModel, resolve = (name: string) => name) {
  const names: string[] = (body.select ?? []).map(resolve);
  const overrides = new Map<string, string>();
  for (const entry of body.selectV2 ?? []) {
    const wrapped = entry.type === 'propertyWithLoadLevel';
    const id = wrapped ? entry.propertyIdentifier : entry;
    const name = id.type === 'property' ? id.apiName : id.type === 'titleProperty' ? type?.titleProperty : type?.primaryKey;
    if (!name) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedPropertyIdentifier');
    const key = resolve(name);
    names.push(key);
    if (wrapped) overrides.set(key, entry.loadLevel.type);
  }
  function apply(row: Json, properties: Record<string, PropertyModel>, mapping?: Record<string, string>, indices?: Map<string, number>) {
    if (!overrides.size && !body.defaultLoadLevel) return;
    const levels = mapping ? new Map([...overrides].map(([key, value]) => [mapping[key], value])) : overrides;
    for (const key of Object.keys(row)) {
      const level = levels.get(key) ?? body.defaultLoadLevel?.type;
      if (level && level !== 'noLoadLevel' && Object.hasOwn(properties, key)) {
        row[key] = transform(row[key], properties[key].dataType, level, key, indices);
      }
    }
  }
  return { select: names.length ? names : undefined, apply };
}
