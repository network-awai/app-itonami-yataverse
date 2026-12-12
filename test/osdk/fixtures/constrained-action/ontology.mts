import { defineCreateObjectAction, defineObject } from '@osdk/maker';

const item = defineObject({
  apiName: 'Decision', displayName: 'Decision', pluralDisplayName: 'Decisions',
  primaryKeyPropertyApiName: 'id', titlePropertyApiName: 'id',
  properties: { id: { type: 'string' }, zone: { type: 'string' }, code: { type: 'string' },
    floor: { type: 'integer' }, amount: { type: 'integer' } },
});
const integer = (integer: number) => ({
  type: 'staticValue' as const, staticValue: { type: 'integer' as const, integer },
});
const east = {
  type: 'parameter' as const, parameterId: 'zone',
  matches: { type: 'staticValue' as const, staticValue: { type: 'string' as const, string: 'east' } },
};
defineCreateObjectAction({
  apiName: 'record-decision', objectType: item, parameterOrdering: ['id', 'zone', 'floor', 'amount', 'code'],
  parameterConfiguration: {
    id: { required: true },
    floor: { defaultValue: integer(10) },
    code: {
      allowedValues: { type: 'text', maxLength: 1 },
      conditionalOverrides: [{ type: 'constraint', condition: east,
        constraint: { type: 'text', minLength: 2, maxLength: 5, regex: '[A-Z]+' } }],
    },
    amount: {
      allowedValues: { type: 'range', min: integer(1), max: integer(5) },
      conditionalOverrides: [{ type: 'constraint', condition: east, constraint: {
        type: 'range', min: { type: 'parameterId', parameterId: 'floor' }, max: integer(20),
      } }],
    },
  },
});
