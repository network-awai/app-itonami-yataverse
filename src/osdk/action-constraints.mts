import type { ActionParameterValidation, ParameterAllowedValues } from '@osdk/foundry.ontologies';
import { datetimeFailures, validDatetimeBounds, type DatetimeConstraint } from './action-datetime.mts';
import { RE2JS } from 're2js';
import type { ActionParameterModel, WireDataType } from './model.mts';

type Bound = { inclusive: boolean } & ({ value: number } | { parameterId: string; length?: true });
type Text = { type: 'text'; minLength?: number; maxLength?: number; regex?: string; configuredFailureMessage?: string };
export type ActionConstraint = Text | DatetimeConstraint | { type: 'range'; minimum?: Bound; maximum?: Bound };

const compiled = new WeakMap<Text, RE2JS>();
function pattern(text: Text): RE2JS {
  let regex = compiled.get(text);
  if (!regex) {
    if (typeof text.regex !== 'string' || text.regex.length > 1024) throw new Error('invalid Action pattern');
    regex = RE2JS.compile(text.regex);
    compiled.set(text, regex);
  }
  return regex;
}

function numeric(kind: string, value: unknown): value is number {
  return typeof value === 'number' && (kind === 'integer'
    ? Number.isInteger(value) && value >= -2147483648 && value <= 2147483647
    : kind === 'double' && Number.isFinite(value));
}

// Check compiled inputs as well as Maker IR. References may only read earlier scalars.
export function checkActionConstraints(param: ActionParameterModel, earlier: ReadonlyMap<string, WireDataType>, path: string) {
  const fail = (): never => { throw new Error('invalid Action constraint at ' + path); };
  const type = param.dataType;
  if (param.typeClasses !== undefined && (!Array.isArray(param.typeClasses)
      || param.typeClasses.some(t => typeof t?.kind !== 'string' || typeof t?.name !== 'string'))) fail();
  if (param.suggestedValues !== undefined && (param.allowedValues !== undefined || param.constraint !== undefined
      || !Array.isArray(param.suggestedValues) || param.suggestedValues.some(v => !['string', 'boolean', 'number'].includes(typeof v)))) fail();
  const kind = type.type === 'array' ? (type.subType as WireDataType)?.type : type.type;
  if (param.conditionalOverrides !== undefined && !Array.isArray(param.conditionalOverrides)) fail();
  for (const block of [param, ...(param.conditionalOverrides ?? [])]) {
    if (block.arraySize !== undefined) {
      const size = block.arraySize;
      if (type.type !== 'array' || !size || typeof size !== 'object'
          || Object.keys(size).some(k => k !== 'gte' && k !== 'lte')
          || (size.gte === undefined && size.lte === undefined)) fail();
      for (const n of [size.gte, size.lte]) if (n !== undefined && (!Number.isSafeInteger(n) || n < 0)) fail();
      if ((size.gte ?? 0) > (size.lte ?? Infinity) || block.required !== ((size.gte ?? 0) > 0)) fail();
    }
    const options = block.allowedValues ?? (block === param ? param.suggestedValues : undefined);
    if (block.optionLabels !== undefined && (!Array.isArray(block.optionLabels)
        || block.optionLabels.length !== options?.length || block.optionLabels.some(label => typeof label !== 'string'))) fail();
    const c = block.constraint;
    if (c === undefined) continue;
    if (!c || block.allowedValues !== undefined) fail();
    if (c.type === 'text') {
      if (kind !== 'string' || (c.minLength === undefined && c.maxLength === undefined && c.regex === undefined)) fail();
      for (const n of [c.minLength, c.maxLength]) if (n !== undefined && (!Number.isSafeInteger(n) || n < 0)) fail();
      if ((c.minLength ?? 0) > (c.maxLength ?? Infinity)) fail();
      if (c.configuredFailureMessage !== undefined && (c.regex === undefined || typeof c.configuredFailureMessage !== 'string')) fail();
      if (c.regex !== undefined) {
        try { pattern(c); } catch { fail(); }
      }
    } else if (c.type === 'datetime') {
      if ((kind !== 'timestamp' && kind !== 'date') || c.kind !== kind || !validDatetimeBounds(c, earlier)) fail();
    } else if (c.type === 'range') {
      if (!['integer', 'double'].includes(kind) || (!c.minimum && !c.maximum)) fail();
      for (const bound of [c.minimum, c.maximum]) {
        if (bound === undefined) continue;
        if (!bound || typeof bound !== 'object' || typeof bound.inclusive !== 'boolean') fail();
        if ('value' in bound) {
          if ('parameterId' in bound || 'length' in bound || !numeric(kind, bound.value)) fail();
        } else if ('length' in bound) {
          if (bound.length !== true || earlier.get(bound.parameterId)?.type !== 'array') fail();
        } else if (earlier.get(bound.parameterId)?.type !== kind) fail();
      }
      const { minimum: lo, maximum: hi } = c;
      if (lo && hi && 'value' in lo && 'value' in hi
          && (lo.value > hi.value || (lo.value === hi.value && !(lo.inclusive && hi.inclusive)))) fail();
    } else fail();
  }
}

export function optionList(values: Array<string | number | boolean>, labels?: string[]) {
  return values.map((value, i) => ({ displayName: labels?.[i] ?? String(value), value }));
}

// Project base validation only. Never expose prefills or conditional branches.
export function parameterValidation(param: ActionParameterModel): { validation?: ActionParameterValidation } {
  const c = param.constraint;
  let allowedValues: ParameterAllowedValues;
  if (c?.type === 'datetime') {
    allowedValues = { type: 'datetime', ...c.bounds };
  } else if (c?.type === 'text') {
    const { minLength: gte, maxLength: lte, regex, configuredFailureMessage } = c;
    allowedValues = { type: 'text', ...(gte !== undefined ? { gte } : {}), ...(lte !== undefined ? { lte } : {}),
      ...(regex !== undefined ? { regex } : {}), ...(configuredFailureMessage !== undefined ? { configuredFailureMessage } : {}) };
  } else if (c?.type === 'range') {
    allowedValues = { type: 'range' };
    for (const [op, bound] of [['gt', c.minimum], ['lt', c.maximum]] as const) {
      if (!bound) continue;
      const key = bound.inclusive ? (op === 'gt' ? 'gte' : 'lte') : op;
      allowedValues[key] = 'value' in bound ? { type: 'static', value: bound.value }
        : bound.length ? { type: 'parameterLength', parameterId: bound.parameterId }
        : { type: 'parameterValue', parameterId: bound.parameterId };
    }
  } else {
    const options = param.allowedValues ?? param.suggestedValues;
    if (!options) return param.arraySize ? { validation: { defaultValidation: { arraySize: param.arraySize } } } : {};
    allowedValues = { type: 'oneOf', options: optionList(options, param.optionLabels), otherValuesAllowed: !param.allowedValues };
  }
  return { validation: { defaultValidation: { allowedValues, ...(param.arraySize ? { arraySize: param.arraySize } : {}) } } };
}

export function constraintFailures(c: ActionConstraint, value: unknown, earlier: (id: string) => unknown, now: string) {
  const values = Array.isArray(value) ? value : [value];
  const failures: Record<string, unknown>[] = [];
  if (!values.length) return failures;
  // A null array entry is not an omitted optional parameter.
  if (values.some(entry => entry == null)) return [{ type: 'parameterType', reason: 'expected a non-null entry' }];
  if (c.type === 'datetime') return datetimeFailures(c, values, earlier, now);
  if (c.type === 'text') {
    const { minLength: gte, maxLength: lte, regex, configuredFailureMessage } = c;
    if ((gte !== undefined || lte !== undefined) && values.some(s => {
      // Count Unicode code points without allocating a copy of the string.
      let length = 0;
      for (const _ of s) length++;
      return (gte !== undefined && length < gte) || (lte !== undefined && length > lte);
    })) failures.push({ type: 'stringLength', ...(gte !== undefined ? { gte } : {}), ...(lte !== undefined ? { lte } : {}) });
    if (regex !== undefined && values.some(s => !pattern(c).matches(s))) {
      failures.push({ type: 'stringRegexMatch', regex, ...(configuredFailureMessage !== undefined ? { configuredFailureMessage } : {}) });
    }
  } else {
    const range: Record<string, number> = {};
    let failed = false;
    for (const [op, bound] of [['gt', c.minimum], ['lt', c.maximum]] as const) {
      if (!bound) continue;
      let limit = 'value' in bound ? bound.value : earlier(bound.parameterId);
      if ('length' in bound) limit = Array.isArray(limit) ? limit.length : undefined;
      if (typeof limit !== 'number' || !Number.isFinite(limit)) return [{ type: 'unevaluable' }];
      range[op + (bound.inclusive ? 'e' : '')] = limit;
      if (values.some(n => n === limit ? !bound.inclusive : op === 'gt' ? n < limit : n > limit)) failed = true;
    }
    if (failed) failures.push({ type: 'range', ...range });
  }
  return failures;
}
