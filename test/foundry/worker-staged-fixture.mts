import { __EXPERIMENTAL__NOT_SUPPORTED_YET__executeStreamingFunction as streamingFunction } from '@osdk/api/unstable';
import { Actions, OntologyTransactions } from '@osdk/foundry.ontologies';
import { createWriteableClient, flushEdits } from '@osdk/functions/unstable-do-not-use';
import { buildOntologySnapshot } from '../../src/ontology.mts';
import type { ActionTypeModel } from '../../src/osdk/model.mts';
import type { WorkerStagedAction, WorkerStagedActionContext } from '../../worker/src/foundry-staged-actions.mts';

export const parent = { type: 'object', apiName: 'Parent' } as any;
export const child = { type: 'object', apiName: 'Child' } as any;
export const staged = { type: 'action', apiName: 'stage-children' } as const;
export const describe = { type: 'action', apiName: 'stage-parent' } as const;
export const functionBranchRid = 'ri.branch..branch.worker-query-lab';
export const setLabel = { type: 'action', apiName: 'set-child-label' } as const;
const sqlFn = { type: 'query', apiName: 'readStagedChildren' } as any;
export const sqlFunctions = JSON.stringify([{ apiName: sqlFn.apiName, sql: 'SELECT id, label FROM Child ORDER BY id' }]);

const action = (apiName: string, parameters: ActionTypeModel['parameters'] = {}, rules: ActionTypeModel['rules'] = []): ActionTypeModel =>
  ({ apiName, displayName: apiName, parameters, parameterOrdering: Object.keys(parameters), criteria: [], rules });
const text = { dataType: { type: 'string' } as const, required: true };
export function stagedSnapshot({ withLinkAction = false } = {}) {
  return buildOntologySnapshot({
    id: 'worker-staged-actions',
    connectors: [{ id: 'parents', objectType: parent.apiName }, { id: 'children', objectType: child.apiName }],
    objectTypes: [parent, child].map(type => ({
      id: type.apiName, key: ['id'], attributes: { id: 'string', label: 'string' },
    })),
    facts: [
      { connectorId: 'parents', id: 'p', label: 'parent' },
      { connectorId: 'children', id: 'old', label: 'before' },
      { connectorId: 'children', id: 'other', label: 'unrelated' },
    ],
    branches: { lab: { rid: functionBranchRid, modifies: [
      { objectType: child.apiName, primaryKey: 'other', properties: { label: 'branch only' } },
    ] } },
    relations: [{
      sourceObjectType: parent.apiName, targetObjectType: child.apiName,
      sourceRelationApiName: 'children', targetRelationApiName: 'parents',
      links: [{ source: 'p', target: 'old' }],
    }],
    actionTypes: {
      [staged.apiName]: { ...action(staged.apiName, { mode: text }), execution: 'staged' },
      [describe.apiName]: { ...action(describe.apiName), execution: 'staged' },
      ...(withLinkAction ? {
        'attach-child': action('attach-child', {
          parent: { dataType: { type: 'object', objectTypeApiName: parent.apiName }, required: true },
          child: { dataType: { type: 'object', objectTypeApiName: child.apiName }, required: true },
        }, [{
          type: 'addLink', relationRid: 'ri.ontology.main.relation.Parent_children',
          sourceParameter: 'parent', targetParameter: 'child',
        }]),
      } : {}),
      [setLabel.apiName]: action(setLabel.apiName, {
        id: { dataType: { type: 'object', objectTypeApiName: child.apiName }, required: true }, label: text,
      }, [{
        type: 'modifyObject', objectType: child.apiName, objectParameter: 'id',
        propertyValues: { label: { type: 'parameterId', parameterId: 'label' } },
      }]),
    },
  });
}

function clientFor(context: WorkerStagedActionContext) {
  return createWriteableClient<any>(context.transactionId, context.baseUrl, context.ontologyRid,
    async () => context.token, undefined, context.fetch);
}

export function hostedStagedActions(wait?: (context: WorkerStagedActionContext) => Promise<void>): WorkerStagedAction[] {
  return [{
    ontology: 'yataverse', actionType: staged.apiName, editObjectTypes: [child.apiName],
    editLinks: [{ objectType: parent.apiName, linkType: 'children' }], invokeActions: [describe.apiName],
    async execute(context, { mode }) {
      const client = clientFor(context);
      if (mode === 'nested-denied') {
        try {
          await Actions.apply(client, context.ontologyRid, setLabel.apiName, { parameters: { id: 'other', label: 'nested' } });
        } catch (error) {
          const { statusCode, errorName, parameters } = error as { statusCode: number; errorName: string; parameters: unknown };
          return { statusCode, errorName, parameters };
        }
        throw new Error('Expected nested Action denial');
      }
      if (mode === 'missing-endpoint') {
        try {
          await OntologyTransactions.postEdits(client, context.ontologyRid, context.transactionId, { edits: [
            { type: 'addLink', objectType: 'Parent', primaryKey: 'p', linkType: 'children', linkedObjectPrimaryKey: 'other' },
            { type: 'addLink', objectType: 'Parent', primaryKey: 'p', linkType: 'children', linkedObjectPrimaryKey: 'missing' },
          ] }, { preview: true });
        } catch (error) {
          const { statusCode, errorName, parameters } = error as { statusCode: number; errorName: string; parameters: unknown };
          return { statusCode, errorName, parameters };
        }
        throw new Error('Expected missing link endpoint');
      }
      const p = await client(parent).fetchOne('p');
      const previous = await client(child).fetchOne('old');
      if (mode === 'wait-before-edit') await wait?.(context);
      await client.create(child, { id: 'new', label: 'first' });
      const row = await client(child).fetchOne('new');
      await client.update(row, { label: 'staged' });
      await client.unlink(p, 'children', previous);
      await client.link(p, 'children', row);
      await client.delete(previous);
      await client(describe).applyAction({});
      await flushEdits(client);
      if (mode === 'fail') throw new Error('staged fixture aborted');
      if (mode === 'wait-after-edit') await wait?.(context);
      const linked = await client(parent).where({ id: 'p' }).pivotTo('children').fetchPage();
      const report = mode === 'stream-commit'
        ? await Array.fromAsync(client(streamingFunction).executeStreamingFunction(sqlFn, {}))
        : await client(sqlFn).executeFunction({});
      return {
        label: (await client(parent).fetchOne('p')).label,
        linked: linked.data.map(item => [item.$primaryKey, item.label]),
        report: report.map(({ id, label }) => [id, label]),
      };
    },
  }, {
    ontology: 'yataverse', actionType: describe.apiName, editObjectTypes: [parent.apiName],
    async execute(context) {
      const client = clientFor(context);
      const fresh = await client(child).fetchOne('new');
      await client.update(await client(parent).fetchOne('p'), { label: fresh.label });
      await flushEdits(client);
    },
  }];
}
