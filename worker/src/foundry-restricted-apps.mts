const publicPath = /^\/api\/v2(?:\/[A-Za-z0-9_.~-]+)+$/;
const temporaryObjectSetParameter = /^(\/api\/v2\/ontologies\/[A-Za-z0-9_.-]+\/objectSets\/)\{objectSetRid\}$/;
const scenarioParameter = /^(\/api\/v2\/ontologies\/[A-Za-z0-9_.-]+\/scenarios\/)\{scenarioRid\}(?=\/)/;
const sqlQueryParameter = /^(\/api\/v2\/sqlQueries\/)\{sqlQueryId\}(?=\/(?:getStatus|getResults|cancel)$)/;
const executionParameter = /^(\/api\/v2\/functions\/executions\/)\{executionId\}(?=\/(?:getResult|cancel)$)/;
const agentSessionParameter = /^(\/api\/v2\/agents\/agentSessions\/)\{agentSessionId\}(?=\/(?:getSessionState|sendEvent)$|$)/;
const studioVersionParameter = /^(\/api\/v2\/aipAgents\/agents\/ri\.aip-agents\.[A-Za-z0-9_-]*\.agent\.[A-Za-z0-9_-]+\/agentVersions\/)\{agentVersionString\}$/;
const studioTraceParameter = /^(\/api\/v2\/aipAgents\/agents\/ri\.aip-agents\.[A-Za-z0-9_-]*\.agent\.[A-Za-z0-9_-]+\/sessions\/session\/sessionTraces\/)\{sessionTraceId\}$/;
const studioSessionParameter = /^(\/api\/v2\/aipAgents\/agents\/ri\.aip-agents\.[A-Za-z0-9_-]*\.agent\.[A-Za-z0-9_-]+\/sessions\/)\{sessionRid\}(?=\/(?:content|blockingContinue|streamingContinue|cancel|updateTitle|ragContext|sessionTraces\/\{sessionTraceId\})$|$)/;
const agentApiName = /^[A-Za-z][A-Za-z0-9_]*$/;
const functionRid = /^ri\.function-registry\.[A-Za-z0-9_-]+\.function\.[A-Za-z0-9_-]+$/;
const clientIdPattern = /^[A-Za-z0-9_.-]{1,128}$/;
const methods = new Set(['GET', 'POST']);

export function usesRestrictedScopes(scopes: readonly string[], standaloneLmsScope: string): boolean {
  return scopes.some(scope => scope.startsWith('api:use-') && scope !== standaloneLmsScope);
}

type RestrictedGrant = {
  functionRids: readonly string[];
  agentApiNames: readonly string[];
};

export function restrictedOperationGrant(raw: unknown, clientId: string, method: string, path: string,
  operationTemplate?: string): RestrictedGrant | undefined {
  if (typeof raw !== 'string' || !clientIdPattern.test(clientId)) return undefined;
  try {
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries)) return undefined;
    const seen = new Set<string>();
    let granted: RestrictedGrant | undefined;
    for (const entry of entries) {
      if (typeof entry?.clientId !== 'string' || !clientIdPattern.test(entry.clientId)
          || seen.has(entry.clientId) || !Array.isArray(entry.operations)) return undefined;
      const functions = entry.functionRids === undefined ? [] : entry.functionRids;
      if (!Array.isArray(functions) || functions.length > 1000 || new Set(functions).size !== functions.length
          || functions.some(rid => typeof rid !== 'string' || rid.length > 256 || !functionRid.test(rid))) return undefined;
      const agents = entry.agentApiNames === undefined ? [] : entry.agentApiNames;
      if (!Array.isArray(agents) || agents.length > 1000 || new Set(agents).size !== agents.length
          || agents.some(name => typeof name !== 'string' || name.length > 128 || !agentApiName.test(name))) return undefined;
      seen.add(entry.clientId);
      for (const operation of entry.operations) {
        const operationPath = operation?.path;
        if (typeof operationPath !== 'string') return undefined;
        const studioPath = operationPath.replace(studioSessionParameter, '$1session')
          .replace(studioTraceParameter, '$1trace').replace(studioVersionParameter, '$1version');
        const studioMethod = studioPath !== operationPath && (
          operation.method === 'PUT' && (studioPath.endsWith('/updateTitle') || studioPath.endsWith('/ragContext'))
          || operation.method === 'DELETE' && studioPath.endsWith('/sessions/session'));
        if (!methods.has(operation.method) && !studioMethod) return undefined;
        const pathname = studioPath.replace(temporaryObjectSetParameter, '$1objectSet')
          .replace(scenarioParameter, '$1scenario').replace(sqlQueryParameter, '$1query')
          .replace(executionParameter, '$1execution').replace(agentSessionParameter, '$1session');
        if (!publicPath.test(pathname) || pathname.split('/').some(segment => segment === '.' || segment === '..')) return undefined;
        if (entry.clientId === clientId && operation.method === method
            && (operationPath === path || operationPath === operationTemplate)) granted = { functionRids: functions, agentApiNames: agents };
      }
    }
    return granted;
  } catch {
    return undefined;
  }
}
