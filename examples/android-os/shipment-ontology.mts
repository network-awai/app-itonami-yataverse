import { defineLink, defineObject } from '@osdk/maker';

const string = { type: 'string' } as const;

const androidSource = defineObject({
  apiName: 'AndroidSource', displayName: 'Android source', pluralDisplayName: 'Android sources',
  primaryKeyPropertyApiName: 'sourceId', titlePropertyApiName: 'label',
  properties: { sourceId: string, label: string, publisher: string, url: string, revision: string, reviewedOn: { type: 'date' } },
});

const androidTarget = defineObject({
  apiName: 'AndroidTarget', displayName: 'Android target', pluralDisplayName: 'Android targets',
  primaryKeyPropertyApiName: 'targetId', titlePropertyApiName: 'label',
  properties: { targetId: string, label: string, environment: string, architecture: string },
});

export const androidShipmentCheckpoint = defineObject({
  apiName: 'AndroidShipmentCheckpoint', displayName: 'Android shipment checkpoint',
  pluralDisplayName: 'Android shipment checkpoints',
  primaryKeyPropertyApiName: 'checkpointId', titlePropertyApiName: 'label',
  properties: {
    checkpointId: string, group: string, label: string, subject: string,
    targetId: string, sourceId: string, observedOn: { type: 'date' },
    artifact: string, publication: string, device: string,
  },
});

defineLink({
  apiName: 'target-shipment-checkpoints',
  one: { object: androidTarget, metadata: { apiName: 'shipmentCheckpoints' } },
  toMany: { object: androidShipmentCheckpoint, metadata: { apiName: 'target' } },
  manyForeignKeyProperty: 'targetId',
});

defineLink({
  apiName: 'source-shipment-checkpoints',
  one: { object: androidSource, metadata: { apiName: 'shipmentCheckpoints' } },
  toMany: { object: androidShipmentCheckpoint, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});
