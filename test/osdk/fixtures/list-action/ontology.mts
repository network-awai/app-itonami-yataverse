import { defineObject, defineCreateObjectAction } from '@osdk/maker';

const list = defineObject({
  apiName: 'ListSample', displayName: 'List', pluralDisplayName: 'Lists',
  primaryKeyPropertyApiName: 'id', titlePropertyApiName: 'id',
  properties: {
    id: { type: 'string' }, tags: { type: 'string', array: true }, limit: { type: 'integer' },
  },
});
const length = {
  type: 'parameterLength' as const, parameterLength: { type: 'parameterId' as const, parameterId: 'tags' },
};
defineCreateObjectAction({
  apiName: 'record-list', objectType: list, parameterOrdering: ['id', 'tags', 'limit'],
  parameterConfiguration: {
    id: { required: true },
    tags: {
      required: { listLength: { min: 2, max: 3 } }, allowedValues: { type: 'text', minLength: 1 },
    },
    limit: {
      allowedValues: { type: 'range', max: length },
      conditionalOverrides: [{ type: 'required', condition: { type: 'comparison', comparison: {
        left: length, operator: 'EQUALS', right: { type: 'staticValue', staticValue: { type: 'integer', integer: 3 } },
      } } }],
    },
  },
});
