// Thin Worker adapter delegating Foundry LLM OpenAI Proxy v2
// (/api/v2/llm/proxy/openai/v1/chat/completions and /embeddings)
// to the canonical shared Node/workerd implementation.
export {
  CHAT_COMPLETIONS_PATH,
  EMBEDDINGS_PATH,
  LMS_EXECUTE_SCOPE,
  LMS_PERMISSION_DENIED,
  LMS_REQUEST_HEADERS,
  UPSTREAM_CHAT_URL,
  UPSTREAM_EMBEDDINGS_URL,
  createDeterministicOpenAiProxyBackend,
  isLmsPath,
  llmProxyAllowedMethods,
  llmProxyPermissionErrorName,
  serveChatCompletion,
  serveEmbeddings,
  type DeterministicOpenAiProxyOptions,
  type LlmProxyConfig,
  type LlmProxyEndpointConfig,
  type LlmProxyPrincipal,
  type LlmProxyRouteEntry,
  type LlmProxyRouteGrant,
  type LlmProxyService,
} from '../../src/osdk/llm-openai-proxy.mts';
