// Foundry Language Models v2 contract (@osdk/foundry.languagemodels) shared by
// Node and workerd. Strictly offline deterministic synthesis (Green-Cross ADR-2608130100:
// zero external egress).
import { StoreError } from './store.mts';

export const LANGUAGE_MODELS_EXECUTE_SCOPE = 'api:language-models-execute';
export const LANGUAGE_MODELS_REQUEST_HEADERS = ['attribution'] as const;

export type LanguageModelRoute =
  | { kind: 'anthropicMessages'; modelId: string; invalidPath?: boolean }
  | { kind: 'openAiEmbeddings'; modelId: string; invalidPath?: boolean };

export interface LanguageModelGrant {
  issuer: string;
  subject: string;
  clientId?: string;
  attribution?: readonly string[];
}

export interface LanguageModelDefinition {
  modelId: string;
  provider: 'anthropic' | 'openAi';
  languageModelRid?: string;
  available?: boolean;
  defaultDimensions?: number;
  maxDimensions?: number;
  grants?: readonly LanguageModelGrant[];
}

export interface LanguageModelsConfig {
  models: readonly LanguageModelDefinition[];
}

export interface LanguageModelCaller {
  issuer: string;
  subject: string;
  clientId?: string;
}

export interface LanguageModelIO {
  contentType?: string;
  attribution?: string;
  body(max: number): Promise<Uint8Array | null>;
}

const MAX_LM_BODY_BYTES = 4 * 1024 * 1024;
const MAX_EMBEDDING_INPUTS = 2048;
const MAX_ANTHROPIC_TOKENS = 200_000;
const ANTHROPIC_EFFORTS = new Set(['LOW', 'MEDIUM', 'HIGH', 'MAX']);
const ANTHROPIC_MEDIA_TYPES = new Set(['IMAGE_JPEG', 'IMAGE_PNG', 'IMAGE_GIF', 'IMAGE_WEBP']);
const ANTHROPIC_REQUEST_KEYS = new Set([
  'messages', 'maxTokens', 'stopSequences', 'system', 'temperature',
  'thinking', 'toolChoice', 'tools', 'topK', 'topP', 'outputConfig',
]);
const OPENAI_EMBEDDINGS_KEYS = new Set(['input', 'dimensions', 'encodingFormat']);

const DEFAULT_MODELS: readonly LanguageModelDefinition[] = [
  {
    modelId: 'claude-3-5-sonnet-20241022',
    provider: 'anthropic',
    languageModelRid: 'ri.language-model-service..language-model.claude-3-5-sonnet-20241022',
    available: true,
  },
  {
    modelId: 'claude-sonnet-4-5',
    provider: 'anthropic',
    languageModelRid: 'ri.language-model-service..language-model.claude-sonnet-4-5',
    available: true,
  },
  {
    modelId: 'text-embedding-3-small',
    provider: 'openAi',
    languageModelRid: 'ri.language-model-service..language-model.text-embedding-3-small',
    available: true,
    defaultDimensions: 16,
    maxDimensions: 1536,
  },
  {
    modelId: 'text-embedding-3-large',
    provider: 'openAi',
    languageModelRid: 'ri.language-model-service..language-model.text-embedding-3-large',
    available: true,
    defaultDimensions: 16,
    maxDimensions: 3072,
  },
];

export function languageModelRoute(path: string): LanguageModelRoute | undefined {
  const anthropic = /^\/api\/v2\/languageModels\/anthropic\/([^/]+)\/messages$/.exec(path);
  if (anthropic) {
    try {
      return { kind: 'anthropicMessages', modelId: decodeURIComponent(anthropic[1]) };
    } catch {
      return { kind: 'anthropicMessages', modelId: anthropic[1], invalidPath: true };
    }
  }
  const openAi = /^\/api\/v2\/languageModels\/openAi\/([^/]+)\/embeddings$/.exec(path);
  if (openAi) {
    try {
      return { kind: 'openAiEmbeddings', modelId: decodeURIComponent(openAi[1]) };
    } catch {
      return { kind: 'openAiEmbeddings', modelId: openAi[1], invalidPath: true };
    }
  }
  return undefined;
}

export function languageModelOperationPath(route: LanguageModelRoute): string {
  return route.kind === 'anthropicMessages'
    ? '/api/v2/languageModels/anthropic/{anthropicModelModelId}/messages'
    : '/api/v2/languageModels/openAi/{openAiModelModelId}/embeddings';
}

export function languageModelPermissionError(route: LanguageModelRoute): {
  errorName: 'AnthropicMessagesPermissionDenied' | 'OpenAiEmbeddingsPermissionDenied';
  parameters: Record<string, string>;
} {
  if (route.kind === 'anthropicMessages') {
    return {
      errorName: 'AnthropicMessagesPermissionDenied',
      parameters: { anthropicModelModelId: route.modelId },
    };
  }
  return {
    errorName: 'OpenAiEmbeddingsPermissionDenied',
    parameters: { openAiModelModelId: route.modelId },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function invalidRequest(message: string, params: Record<string, unknown> = {}): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidRequest', { message, params });
}

function unavailable(): never {
  throw new StoreError(503, 'UNAVAILABLE', 'LanguageModelServiceUnavailable');
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(value);
}

interface NormalizedModel {
  modelId: string;
  provider: 'anthropic' | 'openAi';
  languageModelRid: string;
  available: boolean;
  defaultDimensions: number;
  maxDimensions: number;
  grants?: Array<{
    issuer: string;
    subject: string;
    clientId?: string;
    attribution?: Set<string>;
  }>;
}

export function normalizeLanguageModelsConfig(config?: LanguageModelsConfig | string): Map<string, NormalizedModel> {
  let rawModels: readonly LanguageModelDefinition[];
  if (config === undefined) {
    rawModels = DEFAULT_MODELS;
  } else {
    let parsed: unknown = config;
    if (typeof config === 'string') {
      try {
        parsed = JSON.parse(config);
      } catch {
        unavailable();
      }
    }
    if (Array.isArray(parsed)) {
      rawModels = parsed as LanguageModelDefinition[];
    } else if (isPlainObject(parsed) && Array.isArray(parsed.models)) {
      rawModels = parsed.models as LanguageModelDefinition[];
    } else {
      unavailable();
    }
  }
  const map = new Map<string, NormalizedModel>();
  for (const item of rawModels) {
    if (!isPlainObject(item) || !nonEmptyString(item.modelId)
        || (item.provider !== 'anthropic' && item.provider !== 'openAi')) {
      unavailable();
    }
    const key = `${item.provider}:${item.modelId}`;
    if (map.has(key)) unavailable();
    const available = item.available === undefined ? true : item.available;
    if (typeof available !== 'boolean') unavailable();
    const languageModelRid = item.languageModelRid === undefined
      ? `ri.language-model-service..language-model.${item.modelId}`
      : item.languageModelRid;
    if (!nonEmptyString(languageModelRid)) unavailable();
    const defaultDimensions = item.defaultDimensions === undefined ? 16 : item.defaultDimensions;
    const maxDimensions = item.maxDimensions === undefined ? 3072 : item.maxDimensions;
    if (!Number.isSafeInteger(defaultDimensions) || defaultDimensions < 1
        || !Number.isSafeInteger(maxDimensions) || maxDimensions < defaultDimensions) {
      unavailable();
    }
    let grants: NormalizedModel['grants'];
    if (item.grants !== undefined) {
      if (!Array.isArray(item.grants)) unavailable();
      grants = item.grants.map(grant => {
        if (!isPlainObject(grant) || !nonEmptyString(grant.issuer) || !nonEmptyString(grant.subject)
            || (grant.clientId !== undefined && !nonEmptyString(grant.clientId))
            || (grant.attribution !== undefined && (!Array.isArray(grant.attribution) || !grant.attribution.every(nonEmptyString)))) {
          unavailable();
        }
        return {
          issuer: grant.issuer,
          subject: grant.subject,
          ...(grant.clientId !== undefined ? { clientId: grant.clientId } : {}),
          ...(grant.attribution !== undefined ? { attribution: new Set(grant.attribution) } : {}),
        };
      });
    }
    map.set(key, {
      modelId: item.modelId,
      provider: item.provider,
      languageModelRid,
      available,
      defaultDimensions,
      maxDimensions,
      ...(grants !== undefined ? { grants } : {}),
    });
  }
  return map;
}

function validateQuery(query: URLSearchParams): void {
  const previews = query.getAll('preview');
  if (previews.length !== 1 || previews[0] !== 'true') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
  }
  for (const [key] of query) {
    if (key !== 'preview') {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidQueryParameter', { parameter: key });
    }
  }
}

function validateAttributionHeader(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const values = raw.split(',').map(part => part.trim());
  if (!values.length || values.some(part => !nonEmptyString(part) || part.length > 256)) {
    invalidRequest('Invalid attribution header');
  }
  return [...new Set(values)];
}

async function readJsonBody(io: LanguageModelIO): Promise<Record<string, unknown>> {
  const media = io.contentType?.split(';')[0].trim().toLowerCase();
  if (media !== 'application/json') {
    invalidRequest('Content-Type must be application/json');
  }
  const bytes = await io.body(MAX_LM_BODY_BYTES);
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    invalidRequest('Malformed JSON request body');
  }
  if (!isPlainObject(parsed)) {
    invalidRequest('Request body must be a JSON object');
  }
  return parsed;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return '{' + entries.map(([k, v]) => JSON.stringify(k) + ':' + canonicalJson(v)).join(',') + '}';
  }
  return JSON.stringify(value);
}

async function sha256Bytes(input: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)));
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = await sha256Bytes(input);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 1;
  return Math.max(1, trimmed.split(/\s+/).length);
}

function validateCacheControl(value: unknown): boolean {
  if (value === undefined) return false;
  if (!isPlainObject(value) || value.type !== 'ephemeral' || Object.keys(value).length !== 1) {
    invalidRequest('Invalid cacheControl block');
  }
  return true;
}

function sampleValueFromSchema(schema: Record<string, unknown>, keyHint = 'value'): unknown {
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if ('const' in schema) return schema.const;
  const type = schema.type;
  if (type === 'object' || isPlainObject(schema.properties)) {
    const props = isPlainObject(schema.properties) ? schema.properties : {};
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(props).sort()) {
      const prop = props[key];
      out[key] = isPlainObject(prop) ? sampleValueFromSchema(prop, key) : key;
    }
    return out;
  }
  if (type === 'array') {
    const item = isPlainObject(schema.items) ? sampleValueFromSchema(schema.items, keyHint) : keyHint;
    return [item];
  }
  if (type === 'integer') return 1;
  if (type === 'number') return 1;
  if (type === 'boolean') return true;
  if (type === 'null') return null;
  return `deterministic-${keyHint}`;
}

interface ParsedDocumentRef {
  documentIndex: number;
  title?: string;
  text: string;
}

async function runAnthropicMessages(modelId: string, body: Record<string, unknown>) {
  for (const key of Object.keys(body)) {
    if (!ANTHROPIC_REQUEST_KEYS.has(key)) {
      invalidRequest(`Unsupported field: ${key}`, { field: key });
    }
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    invalidRequest('messages must be a non-empty array');
  }
  if (typeof body.maxTokens !== 'number' || !Number.isSafeInteger(body.maxTokens)
      || body.maxTokens < 1 || body.maxTokens > MAX_ANTHROPIC_TOKENS) {
    invalidRequest('maxTokens must be a positive integer');
  }
  const maxTokens = body.maxTokens;

  let hasCacheControl = false;
  let systemText = '';
  if (body.system !== undefined) {
    if (!Array.isArray(body.system)) invalidRequest('system must be an array');
    if (body.system.length > 1) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'MultipleSystemPromptsNotSupported', {
        systemPromptSize: body.system.length,
      });
    }
    if (body.system.length === 1) {
      const sys = body.system[0];
      if (!isPlainObject(sys) || sys.type !== 'text' || typeof sys.text !== 'string') {
        invalidRequest('system entries must be text blocks');
      }
      if (validateCacheControl(sys.cacheControl)) hasCacheControl = true;
      systemText = sys.text;
    }
  }

  let stopSequences: string[] | undefined;
  if (body.stopSequences !== undefined) {
    if (!Array.isArray(body.stopSequences) || !body.stopSequences.every(s => typeof s === 'string' && s.length > 0)) {
      invalidRequest('stopSequences must be an array of non-empty strings');
    }
    stopSequences = body.stopSequences;
  }

  if (body.temperature !== undefined) {
    if (typeof body.temperature !== 'number' || !Number.isFinite(body.temperature)
        || body.temperature < 0 || body.temperature > 1) {
      invalidRequest('temperature must be between 0 and 1');
    }
  }
  if (body.topP !== undefined) {
    if (typeof body.topP !== 'number' || !Number.isFinite(body.topP) || body.topP < 0 || body.topP > 1) {
      invalidRequest('topP must be between 0 and 1');
    }
  }
  if (body.topK !== undefined) {
    if (typeof body.topK !== 'number' || !Number.isSafeInteger(body.topK) || body.topK < 1) {
      invalidRequest('topK must be a positive integer');
    }
  }

  let thinkingBudget: number | undefined;
  if (body.thinking !== undefined) {
    if (!isPlainObject(body.thinking)) invalidRequest('thinking must be an object');
    if (body.thinking.type === 'disabled') {
      if (Object.keys(body.thinking).length !== 1) invalidRequest('Invalid disabled thinking config');
    } else if (body.thinking.type === 'enabled') {
      if (typeof body.thinking.budgetTokens !== 'number' || !Number.isSafeInteger(body.thinking.budgetTokens)
          || body.thinking.budgetTokens < 1 || body.thinking.budgetTokens >= maxTokens) {
        invalidRequest('thinking.budgetTokens must be a positive integer less than maxTokens');
      }
      thinkingBudget = body.thinking.budgetTokens;
    } else {
      invalidRequest('Invalid thinking type');
    }
  }

  const tools: Array<{ name: string; description?: string; inputSchema: Record<string, unknown> }> = [];
  const toolNames = new Set<string>();
  if (body.tools !== undefined) {
    if (!Array.isArray(body.tools)) invalidRequest('tools must be an array');
    for (const tool of body.tools) {
      if (!isPlainObject(tool) || tool.type !== 'custom' || !nonEmptyString(tool.name)
          || !isPlainObject(tool.inputSchema)
          || (tool.description !== undefined && typeof tool.description !== 'string')) {
        invalidRequest('Invalid custom tool definition');
      }
      if (toolNames.has(tool.name)) invalidRequest('Duplicate tool name', { name: tool.name });
      toolNames.add(tool.name);
      tools.push({
        name: tool.name,
        ...(tool.description !== undefined ? { description: tool.description } : {}),
        inputSchema: tool.inputSchema,
      });
    }
  }

  let toolChoice: { type: 'auto' | 'none' | 'any' | 'tool'; name?: string } | undefined;
  if (body.toolChoice !== undefined) {
    if (!isPlainObject(body.toolChoice) || typeof body.toolChoice.type !== 'string') {
      invalidRequest('Invalid toolChoice');
    }
    const { type } = body.toolChoice;
    if (type === 'auto' || type === 'any') {
      if (body.toolChoice.disableParallelToolUse !== undefined
          && typeof body.toolChoice.disableParallelToolUse !== 'boolean') {
        invalidRequest('Invalid disableParallelToolUse');
      }
      toolChoice = { type };
    } else if (type === 'none') {
      if (Object.keys(body.toolChoice).length !== 1) invalidRequest('Invalid none toolChoice');
      toolChoice = { type };
    } else if (type === 'tool') {
      if (!nonEmptyString(body.toolChoice.name) || !toolNames.has(body.toolChoice.name)
          || (body.toolChoice.disableParallelToolUse !== undefined
            && typeof body.toolChoice.disableParallelToolUse !== 'boolean')) {
        invalidRequest('toolChoice references unknown tool');
      }
      toolChoice = { type, name: body.toolChoice.name };
    } else {
      invalidRequest('Unsupported toolChoice type');
    }
  }

  let jsonSchema: Record<string, unknown> | undefined;
  if (body.outputConfig !== undefined) {
    if (!isPlainObject(body.outputConfig)) invalidRequest('outputConfig must be an object');
    for (const key of Object.keys(body.outputConfig)) {
      if (key !== 'format' && key !== 'effort') invalidRequest(`Unsupported outputConfig field: ${key}`);
    }
    if (body.outputConfig.effort !== undefined
        && (typeof body.outputConfig.effort !== 'string' || !ANTHROPIC_EFFORTS.has(body.outputConfig.effort))) {
      invalidRequest('Invalid outputConfig.effort');
    }
    if (body.outputConfig.format !== undefined) {
      const fmt = body.outputConfig.format;
      if (!isPlainObject(fmt) || fmt.type !== 'jsonSchema' || !isPlainObject(fmt.schema)) {
        invalidRequest('Invalid outputConfig.format');
      }
      jsonSchema = fmt.schema;
    }
  }

  const promptTexts: string[] = [];
  const citedDocs: ParsedDocumentRef[] = [];
  let documentIndex = 0;

  for (const msg of body.messages) {
    if (!isPlainObject(msg) || (msg.role !== 'USER' && msg.role !== 'ASSISTANT')
        || !Array.isArray(msg.content) || msg.content.length === 0) {
      invalidRequest('Each message must have role USER|ASSISTANT and non-empty content');
    }
    for (const block of msg.content) {
      if (!isPlainObject(block) || typeof block.type !== 'string') {
        invalidRequest('Invalid message content block');
      }
      switch (block.type) {
        case 'text': {
          if (typeof block.text !== 'string') invalidRequest('text block requires string text');
          if (validateCacheControl(block.cacheControl)) hasCacheControl = true;
          promptTexts.push(block.text);
          break;
        }
        case 'image': {
          if (!isPlainObject(block.source) || block.source.type !== 'base64'
              || typeof block.source.data !== 'string' || !block.source.data
              || typeof block.source.mediaType !== 'string' || !ANTHROPIC_MEDIA_TYPES.has(block.source.mediaType)) {
            invalidRequest('Invalid image content block');
          }
          if (validateCacheControl(block.cacheControl)) hasCacheControl = true;
          promptTexts.push(`[image:${block.source.mediaType}]`);
          break;
        }
        case 'document': {
          if (!isPlainObject(block.source) || (block.source.type !== 'text' && block.source.type !== 'pdf')
              || typeof block.source.data !== 'string' || !block.source.data) {
            invalidRequest('Invalid document content block');
          }
          if (block.citations !== undefined
              && (!isPlainObject(block.citations) || typeof block.citations.enabled !== 'boolean')) {
            invalidRequest('Invalid document citations setting');
          }
          if (block.title !== undefined && typeof block.title !== 'string') {
            invalidRequest('Invalid document title');
          }
          if (validateCacheControl(block.cacheControl)) hasCacheControl = true;
          if (block.source.type === 'text') {
            promptTexts.push(block.source.data);
            if (isPlainObject(block.citations) && block.citations.enabled === true) {
              citedDocs.push({
                documentIndex,
                ...(typeof block.title === 'string' ? { title: block.title } : {}),
                text: block.source.data,
              });
            }
          } else {
            promptTexts.push('[document:pdf]');
          }
          documentIndex++;
          break;
        }
        case 'toolUse': {
          if (!nonEmptyString(block.id) || !nonEmptyString(block.name) || !('input' in block)) {
            invalidRequest('Invalid toolUse content block');
          }
          if (validateCacheControl(block.cacheControl)) hasCacheControl = true;
          promptTexts.push(block.name);
          break;
        }
        case 'toolResult': {
          if (!nonEmptyString(block.toolUseId)
              || (block.isError !== undefined && typeof block.isError !== 'boolean')) {
            invalidRequest('Invalid toolResult content block');
          }
          if (block.content !== undefined) {
            if (!Array.isArray(block.content)) invalidRequest('toolResult.content must be an array');
            if (block.content.length > 1) {
              throw new StoreError(400, 'INVALID_ARGUMENT', 'MultipleToolResultContentsNotSupported', {
                toolResultContentsSize: block.content.length,
              });
            }
            for (const item of block.content) {
              if (!isPlainObject(item) || item.type !== 'text' || typeof item.text !== 'string') {
                invalidRequest('toolResult.content items must be text blocks');
              }
              promptTexts.push(item.text);
            }
          }
          if (validateCacheControl(block.cacheControl)) hasCacheControl = true;
          break;
        }
        case 'thinking': {
          if (typeof block.thinking !== 'string' || typeof block.signature !== 'string') {
            invalidRequest('Invalid thinking content block');
          }
          break;
        }
        case 'redactedThinking': {
          if (typeof block.data !== 'string') invalidRequest('Invalid redactedThinking content block');
          break;
        }
        default:
          invalidRequest(`Unsupported content block type: ${block.type}`);
      }
    }
  }

  const hash = await sha256Hex(`anthropic-messages-v2\0${modelId}\0${canonicalJson(body)}`);
  const id = `msg_${hash.slice(0, 24)}`;
  const content: Array<Record<string, unknown>> = [];
  let stopReason = 'end_turn';
  let stopSequence: string | undefined;

  if (thinkingBudget !== undefined) {
    content.push({
      type: 'thinking',
      thinking: `Offline deterministic analysis for ${modelId} (budget=${thinkingBudget})`,
      signature: `sig_${hash.slice(0, 16)}`,
    });
  }

  const selectedTool = toolChoice?.type === 'tool'
    ? tools.find(t => t.name === toolChoice.name)
    : toolChoice?.type === 'any'
      ? tools[0]
      : undefined;

  if (selectedTool) {
    content.push({
      type: 'toolUse',
      id: `toolu_${hash.slice(0, 16)}`,
      name: selectedTool.name,
      input: sampleValueFromSchema(selectedTool.inputSchema, selectedTool.name),
    });
    stopReason = 'tool_use';
  } else if (jsonSchema) {
    content.push({
      type: 'text',
      text: JSON.stringify(sampleValueFromSchema(jsonSchema, 'result')),
    });
  } else {
    const promptJoined = promptTexts.join(' ').trim();
    const prefix = systemText ? `[${systemText}] ` : '';
    let generated = `${prefix}Offline response (${modelId}): ${promptJoined}`;
    if (stopSequences?.length) {
      let bestIndex = -1;
      let matchedSeq: string | undefined;
      for (const seq of stopSequences) {
        const idx = generated.indexOf(seq);
        if (idx >= 0 && (bestIndex < 0 || idx < bestIndex)) {
          bestIndex = idx;
          matchedSeq = seq;
        }
      }
      if (bestIndex >= 0 && matchedSeq !== undefined) {
        generated = generated.slice(0, bestIndex);
        stopReason = 'stop_sequence';
        stopSequence = matchedSeq;
      }
    }
    const words = generated.trim() ? generated.trim().split(/\s+/) : [];
    if (words.length > maxTokens) {
      generated = words.slice(0, maxTokens).join(' ');
      stopReason = 'max_tokens';
      stopSequence = undefined;
    }
    const textBlock: Record<string, unknown> = { type: 'text', text: generated };
    if (citedDocs.length > 0) {
      const firstDoc = citedDocs[0];
      const endCharIndex = Math.min(firstDoc.text.length, 64);
      textBlock.citations = [{
        type: 'charLocation',
        citedText: firstDoc.text.slice(0, endCharIndex),
        documentIndex: firstDoc.documentIndex,
        ...(firstDoc.title !== undefined ? { documentTitle: firstDoc.title } : {}),
        startCharIndex: 0,
        endCharIndex,
      }];
    }
    content.push(textBlock);
  }

  const inputTokens = estimateTokens([systemText, ...promptTexts].join(' '));
  const outputTokens = content.reduce((sum, block) => {
    if (block.type === 'text' && typeof block.text === 'string') return sum + estimateTokens(block.text);
    if (block.type === 'thinking' && typeof block.thinking === 'string') return sum + estimateTokens(block.thinking);
    if (block.type === 'toolUse') return sum + estimateTokens(JSON.stringify(block.input));
    return sum + 1;
  }, 0);

  return {
    id,
    model: modelId,
    role: 'ASSISTANT' as const,
    content,
    stopReason,
    ...(stopSequence !== undefined ? { stopSequence } : {}),
    usage: {
      inputTokens,
      outputTokens,
      ...(hasCacheControl ? { cacheCreationInputTokens: inputTokens, cacheReadInputTokens: 0 } : {}),
    },
  };
}

async function deterministicEmbeddingVector(modelId: string, text: string, dimensions: number): Promise<number[]> {
  const raw: number[] = [];
  let blockIndex = 0;
  while (raw.length < dimensions) {
    const hash = await sha256Bytes(`openai-embedding-v2\0${modelId}\0${text}\0${blockIndex++}`);
    for (let i = 0; i + 1 < hash.length && raw.length < dimensions; i += 2) {
      const uint16 = (hash[i] << 8) | hash[i + 1];
      raw.push((uint16 / 32767.5) - 1);
    }
  }
  const norm = Math.sqrt(raw.reduce((sum, v) => sum + v * v, 0)) || 1;
  return raw.map(v => Math.round((v / norm) * 1_000_000) / 1_000_000);
}

async function runOpenAiEmbeddings(model: NormalizedModel, body: Record<string, unknown>) {
  for (const key of Object.keys(body)) {
    if (!OPENAI_EMBEDDINGS_KEYS.has(key)) {
      invalidRequest(`Unsupported field: ${key}`, { field: key });
    }
  }
  if (!Array.isArray(body.input) || body.input.length === 0 || body.input.length > MAX_EMBEDDING_INPUTS
      || !body.input.every(item => typeof item === 'string')) {
    invalidRequest('input must be a non-empty array of strings');
  }
  let dimensions = model.defaultDimensions;
  if (body.dimensions !== undefined) {
    if (typeof body.dimensions !== 'number' || !Number.isSafeInteger(body.dimensions)
        || body.dimensions < 1 || body.dimensions > model.maxDimensions) {
      invalidRequest(`dimensions must be an integer between 1 and ${model.maxDimensions}`);
    }
    dimensions = body.dimensions;
  }
  if (body.encodingFormat !== undefined && body.encodingFormat !== 'FLOAT' && body.encodingFormat !== 'BASE64') {
    invalidRequest('encodingFormat must be FLOAT or BASE64');
  }

  const data: number[][] = [];
  let promptTokens = 0;
  for (const text of body.input) {
    data.push(await deterministicEmbeddingVector(model.modelId, text, dimensions));
    promptTokens += estimateTokens(text);
  }
  return {
    data,
    model: model.modelId,
    usage: { promptTokens },
  };
}

export async function handleLanguageModelRequest(
  route: LanguageModelRoute,
  query: URLSearchParams,
  io: LanguageModelIO,
  config?: LanguageModelsConfig | string,
  caller?: LanguageModelCaller,
) {
  if (route.invalidPath || !nonEmptyString(route.modelId)) {
    invalidRequest('Malformed modelId path segment');
  }
  validateQuery(query);
  const requestedAttribution = validateAttributionHeader(io.attribution);
  const catalog = normalizeLanguageModelsConfig(config);
  const provider = route.kind === 'anthropicMessages' ? 'anthropic' : 'openAi';
  const model = catalog.get(`${provider}:${route.modelId}`);
  if (!model) {
    throw new StoreError(404, 'NOT_FOUND', 'LanguageModelNotFound', { modelId: route.modelId });
  }
  if (model.grants !== undefined) {
    if (!caller) {
      throw new StoreError(403, 'PERMISSION_DENIED', 'LanguageModelPermissionDenied', {
        languageModelRid: model.languageModelRid,
      });
    }
    const grant = model.grants.find(item =>
      item.issuer === caller.issuer
      && item.subject === caller.subject
      && (item.clientId === undefined || item.clientId === caller.clientId),
    );
    if (!grant) {
      throw new StoreError(403, 'PERMISSION_DENIED', 'LanguageModelPermissionDenied', {
        languageModelRid: model.languageModelRid,
      });
    }
    if (requestedAttribution && grant.attribution
        && requestedAttribution.some(value => !grant.attribution!.has(value))) {
      throw new StoreError(403, 'PERMISSION_DENIED', 'LanguageModelPermissionDenied', {
        languageModelRid: model.languageModelRid,
      });
    }
  }
  if (!model.available) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'LanguageModelNotAvailable');
  }
  const body = await readJsonBody(io);
  if (route.kind === 'anthropicMessages') {
    return runAnthropicMessages(model.modelId, body);
  }
  return runOpenAiEmbeddings(model, body);
}
