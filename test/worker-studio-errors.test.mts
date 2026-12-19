import assert from 'node:assert/strict';
import test from 'node:test';
import { studioParameterInputs, type StudioParameter } from '../worker/src/foundry-aip-studio-context.mts';
import { studioGenerate } from '../worker/src/foundry-aip-studio-model.mts';

const identity = { agentRid: 'ri.aip-agents..agent.test', sessionRid: 'ri.aip-agents..session.test' };
const variables: Record<string, StudioParameter> = {
  order: { parameterType: { type: 'string', defaultValue: 'A100' }, access: 'READ_ONLY' },
  selection: { parameterType: { type: 'objectSet', expectedObjectTypes: ['Child'] }, access: 'READ_ONLY' },
};

test('Studio reports mismatched variable tags without reflecting data', () => {
  for (const [parameter, input] of Object.entries({
    order: { type: 'objectSet', ontology: 'private', objectSet: { type: 'base', objectType: 'Child' } },
    selection: { type: 'string', value: 'private' },
  })) {
    assert.throws(() => studioParameterInputs({ [parameter]: input }, variables, identity), {
      status: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'InvalidParameterType',
      parameters: { ...identity, parameter, expectedType: variables[parameter].parameterType.type, receivedType: input.type },
    });
  }
});

test('Studio preserves defaults and reports unknown names and malformed inputs separately', () => {
  assert.deepEqual(studioParameterInputs({}, variables, identity), { order: { type: 'string', value: 'A100' } });
  for (const raw of [{ unknown: { type: 'string', value: 'other' } }, { order: null },
    { order: { type: 'private' } }, { order: { type: 'string', value: 2 } }]) {
    assert.throws(() => studioParameterInputs(raw, variables, identity), {
      status: 400, errorName: 'InvalidParameter', parameters: { ...identity, parameter: Object.keys(raw)[0] },
    });
  }
});

function simulate(last: 'answer' | 'continue' | 'duplicate') {
  let executions = 0;
  function response(turn: number) {
    const finish = turn === 4 && last === 'answer';
    const id = last === 'duplicate' && turn === 4 ? 'call-1' : 'call-' + turn;
    const message = finish ? { content: 'complete' } : {
      content: null, tool_calls: [{ id, type: 'function', function: { name: 'test', arguments: '{}' } }],
    };
    return Response.json({ choices: [{ message, finish_reason: finish ? 'stop' : 'tool_calls' }] });
  }
  const events = studioGenerate(response(1), async () => response(executions + 1), false,
    async res => new Uint8Array(await res.arrayBuffer()), async calls => {
      executions++;
      return [{ role: 'tool', tool_call_id: calls[0].id, content: 'done' }];
    }, new AbortController().signal, identity);
  return { result: events.next(), executions: () => executions };
}

test('Studio permits a final answer but never executes a fourth tool round', async () => {
  const success = simulate('answer');
  const result = await success.result;
  assert.equal(result.done, true);
  assert.deepEqual(result.value, { text: 'complete', usage: undefined });
  assert.equal(success.executions(), 3);
  const repeated = simulate('continue');
  await assert.rejects(repeated.result, {
    status: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'AgentIterationsExceededLimit',
    parameters: { ...identity, details: 'The agent reached its maximum number of model iterations.' },
  });
  assert.equal(repeated.executions(), 3);
  const duplicate = simulate('duplicate');
  await assert.rejects(duplicate.result, { status: 500, errorName: 'SessionExecutionFailed' });
  assert.equal(duplicate.executions(), 3);
});
