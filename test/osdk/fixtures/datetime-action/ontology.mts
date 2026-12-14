import { defineCreateObjectAction, defineObject } from '@osdk/maker';

const period = defineObject({
  apiName: 'Period', displayName: 'Period', pluralDisplayName: 'Periods',
  primaryKeyPropertyApiName: 'id', titlePropertyApiName: 'id',
  properties: {
    id: { type: 'string' }, start: { type: 'date' }, end: { type: 'date' },
    event: { type: 'timestamp' }, cutoff: { type: 'timestamp' },
  },
});
const fixed = (dateValue: string) => ({
  type: 'staticValue' as const, staticValue: { type: 'date' as const, date: { dateValue } },
});
const special = {
  type: 'parameter' as const, parameterId: 'id',
  matches: { type: 'staticValue' as const, staticValue: { type: 'string' as const, string: 'special' } },
};
defineCreateObjectAction({
  apiName: 'add-period', objectType: period, parameterOrdering: ['id', 'start', 'end', 'event', 'cutoff'],
  parameterConfiguration: {
    id: { required: true },
    start: {
      defaultValue: fixed('2026-01-01'),
      allowedValues: { type: 'datetime', minimum: { inclusive: true, value: { type: 'fixed', fixed: fixed('2026-01-01') } } },
      conditionalOverrides: [{ type: 'constraint', condition: special, constraint: {
        type: 'datetime', maximum: { inclusive: false, value: { type: 'now', now: {} } },
      } }],
    },
    end: { allowedValues: { type: 'datetime', minimum: {
      inclusive: false, value: { type: 'fixed', fixed: { type: 'parameterId', parameterId: 'start' } },
    } } },
    event: { allowedValues: { type: 'datetime',
      minimum: { inclusive: true, value: { type: 'relative', relative: { duration: 1, unit: 'WEEK', tense: 'PAST' } } },
      maximum: { inclusive: false, value: { type: 'relative', relative: { duration: 5, unit: 'MINUTE', tense: 'FUTURE' } } },
    } },
    cutoff: { allowedValues: { type: 'datetime', maximum: { inclusive: true, value: {
      type: 'fixed', fixed: { type: 'staticValue', staticValue: { type: 'timestamp', timestamp: '2026-06-01T00:00:00.000001Z' } },
    } } } },
  },
});
