import { defineCreateObjectAction, defineObject } from '@osdk/maker';

const property = () => ({ type: 'string' as const });
const item = defineObject({
  apiName: 'Decision', displayName: 'Decision', pluralDisplayName: 'Decisions',
  primaryKeyPropertyApiName: 'id', titlePropertyApiName: 'id',
  properties: { id: property(), zone: property(), label: property(), detail: property(), code: property() },
});

const fixed = (value: string) => ({
  type: 'staticValue' as const, staticValue: { type: 'string' as const, string: value },
});
const matches = (parameterId: string, value: string) => ({
  type: 'parameter' as const, parameterId, matches: fixed(value),
});
defineCreateObjectAction({
  apiName: 'record-decision', objectType: item, parameterOrdering: ['id', 'zone', 'label', 'detail', 'code'],
  parameterConfiguration: {
    id: { required: true }, zone: { defaultValue: fixed('east') },
    label: {
      defaultValue: fixed('base'),
      conditionalOverrides: [
        { type: 'defaultValue', condition: matches('zone', 'east'), defaultValue: fixed('preferred') },
        { type: 'defaultValue', condition: { type: 'or', conditions: [matches('zone', 'east'), matches('zone', 'west')] }, defaultValue: fixed('second') },
      ],
    },
    detail: { required: false, conditionalOverrides: [{ type: 'required', condition: matches('label', 'preferred') }] },
    code: { conditionalOverrides: [{ type: 'constraint', condition: matches('zone', 'east'),
      constraint: { type: 'oneOf', oneOf: [{ label: 'OK', value: { type: 'string', string: 'ok' } }] } }] },
  },
});
