import { StoreError } from '../../src/osdk/store.mts';
import type { ContextIdentity } from './foundry-aip-studio-objects.mts';
import { isStudioRecord } from './foundry-aip-studio-context.mts';
import { studioExecutionFailed, type ModelTool, type ModelToolCall } from './foundry-aip-studio-variables.mts';

type ReadBody = (response: Response, limit: number) => Promise<Uint8Array | null>;
export type ModelMessage = { role: string; content: string | null; tool_calls?: ModelToolCall[]; tool_call_id?: string };
export type ModelResponse = (messages: ModelMessage[]) => Promise<Response | undefined>;

const maxFrame = 128 * 1024;
const maxText = 16 * 1024;
const maxCalls = 16;
const maxModelIterations = 4;

export const clarificationTool: ModelTool = { type: 'function', function: {
  name: 'request_clarification',
  description: 'Ask the user one question to resolve missing information. Call alone. Wait for their next message.',
  parameters: {
    type: 'object', properties: { question: { type: 'string', minLength: 1, maxLength: maxText } },
    required: ['question'], additionalProperties: false,
  },
} };

async function* sseData(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      for (;;) {
        const boundary = /\r?\n\r?\n/.exec(buffer);
        if (!boundary) break;
        const event = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        if (event.length > maxFrame) throw studioExecutionFailed();
        const payload = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).replace(/^ /, '')).join('\n');
        if (!payload) continue;
        if (payload === '[DONE]') return;
        yield JSON.parse(payload);
      }
      if (buffer.length > maxFrame || done) throw studioExecutionFailed();
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function* modelFrames(response: Response, streaming: boolean, read: ReadBody) {
  if (streaming) {
    if (!response.body) throw studioExecutionFailed();
    for await (const frame of sseData(response.body)) {
      if (!frame || frame.error) throw studioExecutionFailed();
      yield { message: frame.choices?.[0]?.delta, tokens: frame.usage?.total_tokens, finish: frame.choices?.[0]?.finish_reason };
    }
  } else {
    const bytes = await read(response, 512 * 1024);
    if (!bytes) throw studioExecutionFailed();
    const frame = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const message = frame?.choices?.[0]?.message;
    if (!isStudioRecord(message) || (typeof message.content !== 'string'
        && (!Array.isArray(message.tool_calls) || !message.tool_calls.length))) throw studioExecutionFailed();
    yield { message, tokens: frame.usage?.total_tokens, finish: frame.choices[0].finish_reason };
  }
}

function accumulateCalls(parts: Map<number, ModelToolCall>, toolCalls: unknown, streaming: boolean) {
  if (toolCalls === undefined || toolCalls === null) return;
  if (!Array.isArray(toolCalls) || toolCalls.length > maxCalls) throw studioExecutionFailed();
  for (const [position, item] of toolCalls.entries()) {
    if (!isStudioRecord(item) || (item.type !== undefined && item.type !== 'function')
        || (item.id !== undefined && typeof item.id !== 'string')) throw studioExecutionFailed();
    const index = streaming ? item.index : position;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= maxCalls) throw studioExecutionFailed();
    const call = parts.get(index) ?? { id: '', type: 'function', function: { name: '', arguments: '' } };
    if (typeof item.id === 'string') call.id += item.id;
    const fragment = item.function;
    if (fragment !== undefined) {
      if (!isStudioRecord(fragment)
        || (fragment.name !== undefined && typeof fragment.name !== 'string')
        || (fragment.arguments !== undefined && typeof fragment.arguments !== 'string')) throw studioExecutionFailed();
      if (typeof fragment.name === 'string') call.function.name += fragment.name;
      if (typeof fragment.arguments === 'string') call.function.arguments += fragment.arguments;
    }
    if (call.id.length > 256 || call.function.name.length > 128 || call.function.arguments.length > 24 * 1024) {
      throw studioExecutionFailed();
    }
    parts.set(index, call);
  }
}

export async function* studioGenerate(first: Response, next: ModelResponse, streaming: boolean, read: ReadBody,
  tools: (calls: ModelToolCall[]) => Promise<ModelMessage[] | undefined>, signal: AbortSignal,
  identity: ContextIdentity, pause?: (question: string) => Promise<boolean>) {
  let response: Response | undefined = first;
  const transcript: ModelMessage[] = [];
  const seenCallIds = new Set<string>();
  let answer = '';
  let usage = 0;
  let usageComplete = true;
  for (let round = 1; round <= maxModelIterations; round++) {
    signal.throwIfAborted();
    if (!response) return { text: answer, usage: usageComplete ? usage : undefined };
    const parts = new Map<number, ModelToolCall>();
    let text = '';
    let tokens: number | undefined;
    let finish: string | undefined;
    for await (const frame of modelFrames(response, streaming, read)) {
      if (Number.isSafeInteger(frame.tokens) && frame.tokens >= 0) tokens = frame.tokens;
      if (typeof frame.finish === 'string') finish = frame.finish;
      accumulateCalls(parts, frame.message?.tool_calls, streaming);
      const addition = frame.message?.content;
      if (addition === undefined || addition === null || addition === '') continue;
      if (typeof addition !== 'string' || answer.length + addition.length > maxText) throw studioExecutionFailed();
      text += addition;
      answer += addition;
      if (streaming) yield addition;
    }
    if (tokens === undefined || !Number.isSafeInteger(usage + tokens)) usageComplete = false;
    else usage += tokens;
    const calls = Array.from(parts).sort(([a], [b]) => a - b).map(([, call]) => call);
    if (!calls.length) {
      if (finish === 'tool_calls') throw studioExecutionFailed();
      return { text: answer, usage: usageComplete ? usage : undefined };
    }
    if (finish !== 'tool_calls' || new Set(calls.map(call => call.id)).size !== calls.length
        || calls.some(call => !call.id || !call.function.name || seenCallIds.has(call.id))) throw studioExecutionFailed();
    // Clarification ends this exchange. Never dispatch other calls alongside it
    // or synthesize a tool result on the user's behalf.
    if (calls.some(call => call.function.name === clarificationTool.function.name)) {
      if (!pause || calls.length !== 1) throw studioExecutionFailed();
      let input: unknown;
      try { input = JSON.parse(calls[0].function.arguments); } catch { throw studioExecutionFailed(); }
      if (!isStudioRecord(input) || Object.keys(input).length !== 1 ||
          typeof input.question !== 'string' || !input.question.trim()) throw studioExecutionFailed();
      const suffix = (answer ? '\n\n' : '') + input.question;
      if (answer.length + suffix.length > maxText) throw studioExecutionFailed();
      signal.throwIfAborted();
      if (await pause(input.question)) {
        signal.throwIfAborted();
        answer += suffix;
        if (streaming) yield suffix;
      }
      return { text: answer, usage: usageComplete ? usage : undefined };
    }
    // Reject malformed calls above, and never run a tool without a remaining model turn.
    if (round === maxModelIterations) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'AgentIterationsExceededLimit', {
        ...identity, details: 'The agent reached its maximum number of model iterations.',
      });
    }
    for (const call of calls) seenCallIds.add(call.id);
    const messages = await tools(calls);
    if (!messages) return { text: answer, usage: usageComplete ? usage : undefined };
    transcript.push({ role: 'assistant', content: text || null, tool_calls: calls }, ...messages);
    response = await next(transcript);
  }
  throw studioExecutionFailed();
}
