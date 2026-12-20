import type { DatetimeAllowedValues, ParameterDatetimeValue, RelativeDatetimeUnit } from '@osdk/foundry.ontologies';
import { compareSqlTimestamps, parseSqlCalendar, sqlCalendarText } from '../ontology-sql-datetime.mts';
import type { WireDataType } from './model.mts';

type Json = Record<string, any>;
type Kind = 'date' | 'timestamp';
export type DatetimeConstraint = { type: 'datetime'; kind: Kind; bounds: DatetimeAllowedValues };
const units: Record<RelativeDatetimeUnit, number> = { SECOND: 1, MINUTE: 60, HOUR: 3600, DAY: 86400, WEEK: 604800 };
const operators = ['gt', 'gte', 'lt', 'lte'] as const;

// Keep the public bound shape. Maker durations are numbers, Platform represents them as strings.
export function datetimeConstraint(ir: Json, type: WireDataType, path: string): DatetimeConstraint | null {
  const fail = (): never => { throw new Error('invalid Action constraint at ' + path); };
  const kind = type.type === 'array' ? (type.subType as WireDataType).type : type.type;
  if (!ir || typeof ir !== 'object' || Array.isArray(ir)) return fail();
  if (!Object.keys(ir).length) return null;
  if (kind !== 'date' && kind !== 'timestamp') return fail();
  const bounds: DatetimeAllowedValues = {};
  for (const [key, op] of [['minimum', 'gt'], ['maximum', 'lt']] as const) {
    const entry = ir[key];
    if (entry === undefined) continue;
    if (typeof entry?.inclusive !== 'boolean') return fail();
    const target = entry.inclusive ? (op === 'gt' ? 'gte' : 'lte') : op;
    const v = entry.value;
    if (v?.type === 'now' && v.now && typeof v.now === 'object' && !Array.isArray(v.now)) {
      bounds[target] = { type: 'now' };
    } else if (v?.type === 'relative' && Number.isSafeInteger(v.relative?.duration)) {
      const { unit, tense, duration } = v.relative;
      bounds[target] = { type: 'relative', unit, tense, duration: String(duration) };
    } else if (v?.type === 'fixed' && v.fixed?.type === 'parameterId') {
      bounds[target] = { type: 'fixed', value: { type: 'parameterValue', parameterId: v.fixed.parameterId } };
    } else if (v?.type === 'fixed' && v.fixed?.type === 'staticValue' && v.fixed.staticValue?.type === kind) {
      const value = kind === 'date' ? v.fixed.staticValue.date?.dateValue : v.fixed.staticValue.timestamp;
      bounds[target] = { type: 'fixed', value: { type: 'static', value } };
    } else return fail();
  }
  return { type: 'datetime', kind, bounds };
}

export function validDatetime(kind: Kind, value: unknown): value is string {
  return typeof value === 'string'
    && (kind === 'date' ? /^\d{4}-\d\d-\d\d$/ : /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/).test(value)
    && !!parseSqlCalendar(value, kind === 'date');
}

function compare(kind: Kind, left: string, right: string) {
  return kind === 'timestamp' ? compareSqlTimestamps(left, right) : left < right ? -1 : left > right ? 1 : 0;
}

export function validDatetimeBounds(c: DatetimeConstraint, earlier: ReadonlyMap<string, WireDataType>) {
  const { bounds, kind } = c;
  if (!bounds || typeof bounds !== 'object' || !Object.keys(bounds).length
      || Object.keys(bounds).some(key => !operators.some(op => op === key))
      || (bounds.gt && bounds.gte) || (bounds.lt && bounds.lte)) return false;
  for (const op of operators) {
    const b = bounds[op];
    if (b === undefined) continue;
    if (!b || typeof b !== 'object') return false;
    if (b.type === 'fixed') {
      if (Object.keys(b).length !== 2 || !b.value || Object.keys(b.value).length !== 2) return false;
      if (b.value.type === 'static') {
        if (!validDatetime(kind, b.value.value)) return false;
      } else if (b.value?.type !== 'parameterValue' || earlier.get(b.value.parameterId)?.type !== kind) return false;
    } else if (b.type === 'relative') {
      if (Object.keys(b).length !== 4 || typeof b.duration !== 'string' || !/^(0|[1-9]\d{0,15})$/.test(b.duration)
          || typeof b.unit !== 'string' || !Object.hasOwn(units, b.unit)
          || !Number.isSafeInteger(Number(b.duration) * units[b.unit] * 1000)
          || (b.tense !== 'PAST' && b.tense !== 'FUTURE')) return false;
    } else if (b.type !== 'now' || Object.keys(b).length !== 1) return false;
  }
  const lo = bounds.gt ?? bounds.gte, hi = bounds.lt ?? bounds.lte;
  if (lo?.type === 'fixed' && hi?.type === 'fixed' && lo.value.type === 'static' && hi.value.type === 'static') {
    const order = compare(kind, String(lo.value.value), String(hi.value.value));
    return order === -1 || (order === 0 && !bounds.gt && !bounds.lt);
  }
  return true;
}

function resolve(kind: Kind, bound: ParameterDatetimeValue, earlier: (id: string) => unknown, now: string) {
  if (bound.type === 'fixed') {
    const v = bound.value;
    return v.type === 'static' ? v.value : v.type === 'parameterValue' ? earlier(v.parameterId) : undefined;
  }
  // Use the same UTC instant for every bound and rule in one Action item.
  const instant = parseSqlCalendar(now);
  if (!instant) return undefined;
  if (bound.type === 'relative') {
    const offset = Number(bound.duration) * units[bound.unit] * (bound.tense === 'PAST' ? -1000 : 1000);
    if (!Number.isFinite(instant.date.setTime(instant.date.getTime() + offset))) return undefined;
  }
  return sqlCalendarText(instant, kind === 'date');
}

export function datetimeFailures(c: DatetimeConstraint, values: string[], earlier: (id: string) => unknown, now: string) {
  const range: Record<string, string> = {};
  let failed = false;
  for (const op of operators) {
    const bound = c.bounds[op];
    if (!bound) continue;
    const limit = resolve(c.kind, bound, earlier, now);
    if (!validDatetime(c.kind, limit)) return [{ type: 'unevaluable' }];
    range[op] = limit;
    for (const value of values) {
      const order = compare(c.kind, value, limit);
      if (order === undefined) return [{ type: 'unevaluable' }];
      if (order === 0 ? op === 'gt' || op === 'lt' : op.startsWith('g') ? order < 0 : order > 0) failed = true;
    }
  }
  return failed ? [{ type: 'range', ...range }] : [];
}
