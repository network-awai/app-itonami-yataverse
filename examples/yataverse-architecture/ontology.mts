import { defineLink, defineObject } from '@osdk/maker';

const string = { type: 'string' } as const;
const integer = { type: 'integer' } as const;

const source = defineObject({
  apiName: 'YataverseSource', displayName: 'Source', pluralDisplayName: 'Sources',
  primaryKeyPropertyApiName: 'sourceId', titlePropertyApiName: 'label',
  properties: { sourceId: string, label: string, url: string, revision: string },
});
const component = defineObject({
  apiName: 'YataverseComponent', displayName: 'Component', pluralDisplayName: 'Components',
  primaryKeyPropertyApiName: 'componentId', titlePropertyApiName: 'label',
  properties: { componentId: string, label: string, layer: string, summary: string, sourceId: string },
});
const flow = defineObject({
  apiName: 'YataverseFlow', displayName: 'Data flow', pluralDisplayName: 'Data flows',
  primaryKeyPropertyApiName: 'flowId', titlePropertyApiName: 'label',
  properties: { flowId: string, label: string, route: string, summary: string, sourceId: string },
});
const step = defineObject({
  apiName: 'YataverseFlowStep', displayName: 'Flow step', pluralDisplayName: 'Flow steps',
  primaryKeyPropertyApiName: 'stepId', titlePropertyApiName: 'label',
  properties: { stepId: string, flowId: string, componentId: string, sequence: integer, label: string, summary: string },
});
const metric = defineObject({
  apiName: 'YataverseMetric', displayName: 'Metric', pluralDisplayName: 'Metrics',
  primaryKeyPropertyApiName: 'metricId', titlePropertyApiName: 'label',
  properties: {
    metricId: string, label: string, value: integer, unit: string, kind: string,
    scope: string, componentId: string, sourceId: string,
  },
});

defineLink({
  apiName: 'source-components', one: { object: source, metadata: { apiName: 'components' } },
  toMany: { object: component, metadata: { apiName: 'source' } }, manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'source-flows', one: { object: source, metadata: { apiName: 'flows' } },
  toMany: { object: flow, metadata: { apiName: 'source' } }, manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'flow-steps', one: { object: flow, metadata: { apiName: 'steps' } },
  toMany: { object: step, metadata: { apiName: 'flow' } }, manyForeignKeyProperty: 'flowId',
});
defineLink({
  apiName: 'component-steps', one: { object: component, metadata: { apiName: 'steps' } },
  toMany: { object: step, metadata: { apiName: 'component' } }, manyForeignKeyProperty: 'componentId',
});
defineLink({
  apiName: 'source-metrics', one: { object: source, metadata: { apiName: 'metrics' } },
  toMany: { object: metric, metadata: { apiName: 'source' } }, manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'component-metrics', one: { object: component, metadata: { apiName: 'metrics' } },
  toMany: { object: metric, metadata: { apiName: 'component' } }, manyForeignKeyProperty: 'componentId',
});
