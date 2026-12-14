import { defineCreateObjectAction, defineObject } from '@osdk/maker';
const log = defineObject({
  apiName: 'Entry', displayName: 'Entry', pluralDisplayName: 'Entries',
  primaryKeyPropertyApiName: 'id', titlePropertyApiName: 'label',
  properties: { id: { type: 'string' }, copyId: { type: 'string' }, label: { type: 'string' },
    created: { type: 'timestamp' }, mirrored: { type: 'timestamp' } },
});
defineCreateObjectAction({
  apiName: 'add-entry', objectType: log, parameterConfiguration: { label: { required: true } },
  nonParameterMappings: {
    id: { type: 'uuid', linkId: 'new-key' }, copyId: { type: 'uuid', linkId: 'new-key' },
    created: { type: 'currentTime' }, mirrored: { type: 'currentTime' },
  },
});
