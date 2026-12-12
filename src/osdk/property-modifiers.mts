import type { WireDataType } from './model.mts';

type Reducer = { field?: string; direction: 'ASCENDING_NULLS_LAST' | 'DESCENDING_NULLS_LAST' };
export type PropertyModifiers = { reducers?: Reducer[]; mainValue?: { fields: string[] } };

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Registry attributes retain their SQL type string. Add only explicitly declared OSDK metadata.
export function withModifiers(type: WireDataType, config: unknown): WireDataType {
  if (!object(config) || !Object.keys(config).length || Object.keys(config).some(key => !['reducers', 'mainValue'].includes(key))) {
    throw new Error('invalid property modifiers');
  }
  const array = type.type === 'array';
  let element = array ? type.subType as WireDataType : type;
  const fields = element.structFieldTypes ?? [];
  const { reducers, mainValue } = config;
  if (reducers !== undefined) {
    if (!array || !Array.isArray(reducers) || !reducers.length || !reducers.every(rule => {
      if (!object(rule) || Object.keys(rule).some(key => key !== 'field' && key !== 'direction')
        || (rule.direction !== 'ASCENDING_NULLS_LAST' && rule.direction !== 'DESCENDING_NULLS_LAST')) return false;
      const target = element.type === 'struct' ? fields.find(f => f.apiName === rule.field)?.dataType
        : rule.field === undefined ? element : undefined;
      return target && ['string', 'boolean', 'byte', 'short', 'integer', 'long', 'float', 'double', 'date', 'timestamp'].includes(target.type);
    })) throw new Error('invalid array reducers');
  }
  if (mainValue !== undefined) {
    if (!object(mainValue) || Object.keys(mainValue).length !== 1 || !Array.isArray(mainValue.fields)
      || !mainValue.fields.length || new Set(mainValue.fields).size !== mainValue.fields.length) throw new Error('invalid main value');
    const selected = mainValue.fields.map(name => {
      const field = fields.find(f => f.apiName === name);
      if (!field) throw new Error('unknown main value field');
      return field;
    });
    const mainValueType = selected.length === 1 ? selected[0].dataType : { type: 'struct', structFieldTypes: selected };
    element = { ...element, mainValue: { fields: mainValue.fields, mainValueType } };
  }
  return array ? { ...type, subType: element, ...(reducers ? { reducers } : {}) } : element;
}
