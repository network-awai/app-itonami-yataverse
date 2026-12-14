// Thin Worker adapter binding sealed-envelope coordinator session storage and
// PDFium text extraction to the canonical shared Node/workerd AIP Agents handler.
import type { HostedQueryRegistry } from '../../src/osdk/async-query.mts';
import { executionCoordinatorRpc } from '../../src/osdk/remote-function-executions.mts';
import {
  AIP_AGENTS_MAX_STATE_BYTES,
  AIP_AGENTS_SESSION_TTL_MS,
  STUDIO_READ_SCOPE,
  STUDIO_WRITE_SCOPE,
  aipAgentSessionOwnerKey,
  aipStudioAllowedMethods,
  aipStudioOperation,
  aipStudioRoute,
  aipStudioScope,
  serveAipAgentsRequest,
  type AipAgentPrincipal,
  type AipAgentSessionRecord,
  type AipAgentVersionConfig,
  type AipAgentsSessionStore,
  type AipStudioRoute,
} from '../../src/osdk/aip-agents.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { extractPdfText } from './foundry-media-pdf.mts';
import { sealedEnvelope } from './foundry-sealed-envelope.mts';
import type { DocumentAccess } from './foundry-aip-studio-documents.mts';
import type { OpenFunctionTool } from './foundry-aip-studio-functions.mts';
import type { StudioObjectQueryAccess } from './foundry-aip-studio-object-query.mts';
import type { OpenObjectAccess } from './foundry-aip-studio-objects.mts';

export { STUDIO_READ_SCOPE, STUDIO_WRITE_SCOPE, aipStudioAllowedMethods, aipStudioOperation, aipStudioRoute, aipStudioScope };

type ReadBody = (request: Request | Response, cap: number) => Promise<Uint8Array | null>;

const conflict = () => new StoreError(409, 'CONFLICT', 'SessionExchangeInProgress');

function studioStore(env, principal: AipAgentPrincipal, agentRid: string, fetcher: typeof fetch, now: () => Date) {
  const rpc = executionCoordinatorRpc(env.FOUNDRY_EXECUTION_COORDINATOR_URL, env.FOUNDRY_EXECUTION_COORDINATOR_KEY,
    fetcher, 'aip-studio-sessions');
  const owner = aipAgentSessionOwnerKey(principal, agentRid);
  const envelope = sealedEnvelope<AipAgentSessionRecord[]>(env.FOUNDRY_AIP_STUDIO_SESSION_KEY, {
    type: 'yataverse-aip-studio-sessions-v1',
    limit: AIP_AGENTS_MAX_STATE_BYTES,
    unavailable: 'AipStudioUnavailable',
    tooLarge: 'ContextSizeExceededLimit',
  });

  async function read() {
    const loaded = await rpc<{ revision: string; envelope: string } | null>('get', { owner });
    const sessions = loaded ? await envelope.decode(owner, loaded.envelope) : [];
    return {
      revision: loaded?.revision ?? null,
      sessions: sessions.filter(session => session.updated + AIP_AGENTS_SESSION_TTL_MS > now().getTime()),
    };
  }

  return {
    read,
    async change<T>(operation: (sessions: AipAgentSessionRecord[]) => T) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const { revision, sessions } = await read();
        const result = operation(sessions);
        const encoded = await envelope.encode(owner, sessions);
        const { saved } = await rpc<{ saved: boolean }>('save', { owner, revision, envelope: encoded });
        if (saved) return result;
      }
      throw conflict();
    },
  };
}

function workerSessionStoreAdapter(env, fetcher: typeof fetch, now: () => Date): AipAgentsSessionStore<AipAgentSessionRecord> {
  return {
    async read(principal, agentRid) {
      return (await studioStore(env, principal, agentRid, fetcher, now).read()).sessions;
    },
    change(principal, agentRid, operation) {
      return studioStore(env, principal, agentRid, fetcher, now).change(operation);
    },
  };
}

export async function serveAipStudio(
  route: AipStudioRoute,
  request: Request,
  url: URL,
  read: ReadBody,
  principal: AipAgentPrincipal,
  env,
  fetcher: typeof fetch,
  now: () => Date,
  chargeWrite: () => Promise<void>,
  hostedQueries: HostedQueryRegistry | undefined,
  allowsFunction: (rid: string) => boolean,
  openObjects: OpenObjectAccess,
  saveObjects: (rids: string[]) => Promise<string>,
  documentAccess: DocumentAccess,
  openFunction: OpenFunctionTool,
  objectQueryAccess: StudioObjectQueryAccess,
): Promise<Response> {
  return serveAipAgentsRequest<AipAgentVersionConfig, AipAgentSessionRecord>({
    route,
    requestUrl: url,
    signal: request.signal,
    readRequestBody: cap => read(request, cap),
    readResponseBody: (response, cap) => read(response, cap) as Promise<Uint8Array<ArrayBuffer> | null>,
    principal,
    catalogSource: env.FOUNDRY_AIP_STUDIO_AGENTS,
    store: workerSessionStoreAdapter(env, fetcher, now),
    now,
    chargeWrite,
    llm: {
      upstream: env.FOUNDRY_LMS_UPSTREAM,
      routes: env.FOUNDRY_LMS_ROUTES,
      upstreamBearer: env.FOUNDRY_LMS_UPSTREAM_BEARER,
    },
    hostedQueries,
    allowsFunction,
    openObjects,
    saveObjects,
    documentAccess: {
      ...documentAccess,
      extractPdfText: documentAccess.extractPdfText ?? extractPdfText,
    },
    openFunction,
    objectQueryAccess,
  });
}
