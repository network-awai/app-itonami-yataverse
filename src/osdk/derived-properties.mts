import { int64ToJson } from '../ontology-sql-int64.mts';
import { longExpression, longOperand } from './long-calculations.mts';
import { compareSqlTimestamps } from '../ontology-sql-datetime.mts';
import type { ObjectTypeModel, WireDataType } from './model.mts';
import { supportsDerivedProperties } from './object-set-validation.mts';
import { findLink, matches, objectSetRow, propertyMetric, traverse, validateFilterFields, type EvalContext, type Hit, type ObjectSetResult } from './query.mts';
import { pkKey, StoreError } from './store.mts';

type Json = Record<string, any>;
type Expression = { dataType: WireDataType; read: (hit: Hit) => unknown };
type Traversal = { type: ObjectTypeModel; many: boolean; read: (hit: Hit) => Hit[] };

const invalid = (errorName: string, parameters: Json = {}) =>
  new StoreError(400, 'INVALID_ARGUMENT', errorName, parameters);
const numberTypes = new Set(['byte', 'short', 'integer', 'long', 'float', 'double']);
const integerTypes = new Set(['byte', 'short', 'integer', 'long']);

function property(type: ObjectTypeModel, name: string) {
  if (!Object.hasOwn(type.properties, name)) {
    throw invalid('PropertyNotFound', { objectType: type.apiName, property: name });
  }
  const dataType = type.properties[name].dataType;
  if (dataType.type === 'vector') throw invalid('UnsupportedDerivedVectorProperty', { property: name });
  return dataType;
}

function compileSource(node: Json, type: ObjectTypeModel, ctx: EvalContext, charge: (count: number) => void): Traversal {
  if (node.type === 'methodInput') return { type, many: false, read: hit => [hit] };
  const source = compileSource(node.objectSet, type, ctx, charge);
  if (node.type === 'filter') {
    validateFilterFields(node.where, source.type);
    return { ...source, read: hit => source.read(hit).filter(row => matches(node.where, row.row, source.type)) };
  }
  const link = findLink(ctx.store.model, source.type.apiName, node.link);
  const target = ctx.store.type(link.targetType);
  return {
    type: target, many: source.many || link.cardinality === 'MANY',
    read(hit) {
      const rows = new Map<string, Hit>();
      for (const item of source.read(hit)) {
        charge(1);
        const linked = ctx.followLink ? ctx.followLink(link, item.row) : traverse(ctx.store, link, item.row);
        charge(linked.length);
        for (const row of linked) rows.set(pkKey(row[target.primaryKey]), { type: target.apiName, row });
      }
      return [...rows.values()];
    },
  };
}

function compileSelection(node: Json, type: ObjectTypeModel, ctx: EvalContext, charge: (count: number) => void): Expression {
  const source = compileSource(node.objectSet, type, ctx, charge);
  const operation = node.operation;
  if (operation.type === 'count') {
    return { dataType: { type: 'integer' }, read: hit => source.read(hit).length };
  }
  const field: string = operation.selectedPropertyApiName;
  const dataType = property(source.type, field);
  if (operation.type === 'get') {
    if (source.many) throw invalid('InvalidDerivedPropertySelection', { property: field });
    return { dataType, read: hit => source.read(hit)[0]?.row[field] };
  }
  if (operation.type === 'collectSet' || operation.type === 'collectList') {
    return {
      dataType: { type: 'array', subType: dataType },
      read(hit) {
        const values = source.read(hit).map(item => item.row[field]).filter(value => value != null);
        const unique = operation.type === 'collectSet' ? [...new Map(values.map(value => [pkKey(value), value])).values()] : values;
        return unique.slice(0, operation.limit);
      },
    };
  }
  const resultType = operation.type.endsWith('Distinct') ? { type: 'integer' }
    : ['sum', 'avg', 'approximatePercentile'].includes(operation.type) ? { type: 'double' } : dataType;
  if (['sum', 'avg', 'approximatePercentile'].includes(operation.type) && !numberTypes.has(dataType.type)) {
    throw invalid('InvalidAggregationProperty', { property: field, metric: operation.type });
  }
  return {
    dataType: resultType,
    read(hit) {
      const rows = source.read(hit).map(item => item.row);
      if (operation.type === 'sum' && !rows.some(row => row[field] != null)) return undefined;
      const value = propertyMetric({ ...operation, field }, rows, source.type);
      if (dataType.type !== 'long' || value === undefined) return value;
      // Linked sum, mean and percentile are declared doubles. Min and max
      // retain the selected property type until the object is projected.
      if (resultType.type === 'double') return Number(value);
      return typeof value === 'bigint' ? int64ToJson(value) : value;
    },
  };
}

function numericValue(value: unknown, type: WireDataType): number | undefined {
  if (value == null) return undefined;
  if (type.type === 'long') return Number(longOperand(value));
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  throw invalid('InvalidDerivedPropertyOperand', { type: type.type });
}

function compileExpression(node: Json, type: ObjectTypeModel, input: ObjectSetResult,
  ctx: EvalContext, charge: (count: number) => void): Expression {
  if (node.type === 'property') {
    const dataType = property(type, node.apiName);
    return { dataType, read: hit => objectSetRow(hit, input.scope)[node.apiName] };
  }
  if (node.type === 'selection') {
    if (input.scope && node.objectSet.type !== 'methodInput') throw invalid('UnsupportedDerivedInterfaceLink');
    const selection = compileSelection(node, type, ctx, charge);
    return { ...selection, read: hit => selection.read({ ...hit, row: objectSetRow(hit, input.scope) }) };
  }
  let rawOperands: Json[];
  switch (node.type) {
    case 'absoluteValue': case 'negate': case 'extract':
      rawOperands = [node.property];
      break;
    case 'subtract': case 'divide':
      rawOperands = [node.left, node.right];
      break;
    default:
      rawOperands = node.properties;
  }
  const operands = rawOperands.map(value => compileExpression(value, type, input, ctx, charge));
  const temporal = operands.every(value => ['date', 'timestamp'].includes(value.dataType.type));
  if (node.type === 'extract' || (temporal && ['least', 'greatest'].includes(node.type))) {
    if (!temporal) throw invalid('InvalidDerivedPropertyOperand', { type: node.type });
    return {
      dataType: node.type === 'extract' ? { type: 'string' } : operands[0].dataType,
      read(hit) {
        const values = operands.map(value => value.read(hit));
        if (node.type === 'extract') {
          if (typeof values[0] !== 'string') return undefined;
          const date = new Date(values[0]);
          if (!Number.isFinite(date.getTime())) return undefined;
          const month = date.getUTCMonth();
          if (node.part === 'YEARS') return String(date.getUTCFullYear());
          if (node.part === 'QUARTERS') return String(Math.floor(month / 3) + 1);
          if (node.part === 'MONTHS') return String(month + 1);
          return String(date.getUTCDate());
        }
        const dates = values.filter((value): value is string => typeof value === 'string');
        return dates.reduce<string | undefined>((selected, value) => {
          if (selected === undefined) return value;
          const delta = compareSqlTimestamps(value, selected) ?? Date.parse(value) - Date.parse(selected);
          return (node.type === 'least' ? delta < 0 : delta > 0) ? value : selected;
        }, undefined);
      },
    };
  }
  if (operands.some(value => !numberTypes.has(value.dataType.type))) {
    throw invalid('InvalidDerivedPropertyOperand', { type: node.type });
  }
  const dataType = { type: operands.every(value => integerTypes.has(value.dataType.type))
    ? (operands.some(value => value.dataType.type === 'long') ? 'long' : 'integer') : 'double' };
  return {
    dataType,
    read(hit) {
      if (dataType.type === 'long') return longExpression(node.type, operands.map(operand => operand.read(hit)));
      const values = operands.map(operand => numericValue(operand.read(hit), operand.dataType));
      const present = values.filter((value): value is number => value !== undefined);
      if (!present.length) return undefined;
      let result: number;
      if (node.type === 'least') result = Math.min(...present);
      else if (node.type === 'greatest') result = Math.max(...present);
      else {
        if (present.length !== values.length) return undefined;
        const [left, right] = present;
        switch (node.type) {
          case 'add': result = present.reduce((sum, value) => sum + value); break;
          case 'multiply': result = present.reduce((product, value) => product * value); break;
          case 'subtract': result = left - right; break;
          case 'divide': result = left / right; break;
          case 'absoluteValue': result = Math.abs(left); break;
          case 'negate': result = -left; break;
          default: throw invalid('UnsupportedDerivedProperty', { type: node.type });
        }
      }
      if (!Number.isFinite(result)) return undefined;
      return integerTypes.has(dataType.type) ? Math.trunc(result) : result;
    },
  };
}

export function withDerivedProperties(definitions: unknown, input: ObjectSetResult, ctx: EvalContext): ObjectSetResult {
  if (!supportsDerivedProperties(definitions)) throw invalid('InvalidDerivedProperties');
  const [typeName] = input.types;
  const type = input.scope?.type ?? (input.types.size === 1 ? ctx.store.type(typeName) : undefined);
  if (!type) throw invalid('UnsupportedDerivedPropertyObjectTypes');
  const extended = { ...type, properties: { ...type.properties, ...input.derivedProperties } };
  let remaining = 100_000;
  function charge(count: number) {
    remaining -= count;
    if (remaining < 0) throw invalid('DerivedPropertyEvaluationLimitExceeded');
  }
  const expressions = Object.entries(definitions).map(([name, expression]) => {
    if (Object.hasOwn(type.properties, name)) throw invalid('DerivedPropertyNameConflict', { property: name });
    return [name, compileExpression(expression, extended, input, ctx, charge)] as const;
  });
  const derivedProperties = { ...input.derivedProperties, ...Object.fromEntries(expressions.map(([name, value]) =>
    [name, { dataType: value.dataType }])) };
  const hits = input.hits.map(hit => {
    const derived = { ...hit.derived };
    for (const [name, expression] of expressions) {
      charge(1);
      const value = expression.read(hit);
      if (value == null) delete derived[name];
      else derived[name] = value;
    }
    return { ...hit, derived };
  });
  return { ...input, hits, derivedProperties };
}
