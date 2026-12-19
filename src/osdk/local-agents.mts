import type { IncomingMessage } from 'node:http';
import { AGENTS_READ_SCOPE, readAgentDefinitionVersion, type AgentReader } from './foundry-agent-definitions.mts';
import { AGENTS_WRITE_SCOPE, agentSessionMethod, registerHostedAgents, serveAgentSession,
  type agentSessionRoute, type HostedAgent } from './foundry-agent-sessions.mts';
import { localSealedBucket } from './local-sealed-bucket.mts';
import { StoreError } from './store.mts';

export type LocalAgents = {
  ontologyRid: string;
  definitions: string;
  principal: AgentReader & { clientId: string };
  scopes: readonly (typeof AGENTS_READ_SCOPE | typeof AGENTS_WRITE_SCOPE)[];
  sessions?: { directory: string; key: string; agents: readonly HostedAgent[] };
};

export function localAgents(config: LocalAgents, models: readonly { rid: string; apiName: string }[]) {
  const ontology = models.find(m => m.rid === config.ontologyRid);
  if (!ontology || !config.principal.subject?.trim() || !config.principal.clientId?.trim()) {
    throw new Error('Unbound Agent principal or ontology');
  }
  const { definitions, sessions } = config;
  const principal = structuredClone(config.principal);
  const scopes = new Set(config.scopes);
  const registry = registerHostedAgents(sessions?.agents ?? []);
  const bucket = sessions && localSealedBucket(sessions.directory);
  const key = sessions?.key;
  return async (request: IncomingMessage, url: URL, version: RegExpExecArray | null, session: ReturnType<typeof agentSessionRoute>) => {
    const method = session ? agentSessionMethod(session) : 'GET';
    if (request.method !== method) throw new StoreError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
    if (!scopes.has(method === 'POST' ? AGENTS_WRITE_SCOPE : AGENTS_READ_SCOPE)) {
      const name = session ? {
        create: 'CreateAgentSessionPermissionDenied', get: 'GetSessionPermissionDenied',
        getSessionState: 'GetSessionStatePermissionDenied', sendEvent: 'SendEventPermissionDenied',
      }[session.kind] : 'GetAgentDefinitionVersionPermissionDenied';
      throw new StoreError(403, 'PERMISSION_DENIED', name);
    }
    if (version) return readAgentDefinitionVersion(version, url, definitions, ontology, principal);
    if (!session) throw new StoreError(404, 'NOT_FOUND', 'RouteNotFound');
    const read = async (_: Request, cap: number) => {
      if (Number(request.headers['content-length']) > cap) return null;
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        if ((length += chunk.length) > cap) { request.resume(); return null; }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks, length);
    };
    return serveAgentSession(session, new Request(url, { method }), url, read, definitions, bucket, key,
      ontology, principal, registry, async () => {});
  };
}
