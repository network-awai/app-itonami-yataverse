import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import type { TestContext } from 'node:test';
import {
  AIP_AGENTS_ROOT,
  AIP_AGENTS_SESSION_TTL_MS,
  type AipAgentCatalogEntry,
} from '../../src/osdk/aip-agents.mts';

const require = createRequire(import.meta.url);

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

export const AIP_AGENTS_ISSUER = 'https://auth.awai.network';
export const AIP_AGENTS_CLIENT_ID = 'aip-agents-parity-client';
export const AIP_PRIMARY_AGENT_RID = 'ri.aip-agents..agent.parity-primary';
export const AIP_SECONDARY_AGENT_RID = 'ri.aip-agents..agent.parity-secondary';
export const AIP_READONLY_AGENT_RID = 'ri.aip-agents..agent.parity-readonly';
export const AIP_HIDDEN_AGENT_RID = 'ri.aip-agents..agent.parity-hidden';
export const AIP_MISSING_AGENT_RID = 'ri.aip-agents..agent.parity-missing';
export const AIP_MISSING_SESSION_RID = 'ri.aip-agents..session.00000000-0000-4000-8000-000000000000';

const SESSION_RID_PATTERN = /^ri\.aip-agents\.\.session\.[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ISO_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function buildAipAgentsCatalogFixture(subjects: readonly string[]): AipAgentCatalogEntry[] {
  const principals = subjects.map(subject => ({
    issuer: AIP_AGENTS_ISSUER,
    subject,
    clientId: AIP_AGENTS_CLIENT_ID,
  }));
  const otherOnly = [{
    issuer: AIP_AGENTS_ISSUER,
    subject: 'other-hidden-owner',
    clientId: AIP_AGENTS_CLIENT_ID,
  }];
  return [
    {
      rid: AIP_PRIMARY_AGENT_RID,
      latestVersion: '2.0',
      metadata: {
        displayName: 'Primary Parity Agent',
        description: 'Catalog and session CRUD parity agent',
        inputPlaceholder: 'Ask primary agent...',
        suggestedPrompts: ['Summarize active work', 'List open blockers'],
      },
      versions: [
        {
          version: '1.0',
          model: 'ri.language-model-service..language-model.offline-aip-v1',
          metadata: {
            displayName: 'Primary Parity Agent v1',
            suggestedPrompts: ['Legacy prompt'],
          },
          parameters: {
            topic: {
              parameterType: { type: 'string', defaultValue: 'general' },
              access: 'READ_ONLY',
              description: 'Topic filter',
            },
          },
        },
        {
          version: '1.2',
          model: 'ri.language-model-service..language-model.offline-aip-v12',
          parameters: {
            topic: {
              parameterType: { type: 'string', defaultValue: 'ops' },
              access: 'READ_WRITE',
            },
          },
        },
        {
          version: '2.0',
          model: 'ri.language-model-service..language-model.offline-aip-v2',
          parameters: {
            topic: {
              parameterType: { type: 'string', defaultValue: 'parity' },
              access: 'READ_WRITE',
              description: 'Active topic',
            },
            selection: {
              parameterType: { type: 'objectSet', expectedObjectTypes: ['Widget', 'Order'] },
              access: 'READ_ONLY',
              description: 'Selected objects',
            },
          },
        },
      ],
      readers: principals,
      writers: principals,
    },
    {
      rid: AIP_SECONDARY_AGENT_RID,
      latestVersion: '1.0',
      versions: [
        {
          version: '1.0',
          model: 'ri.language-model-service..language-model.offline-aip-secondary',
        },
      ],
      readers: principals,
      writers: principals,
    },
    {
      rid: AIP_READONLY_AGENT_RID,
      latestVersion: '1.0',
      metadata: {
        displayName: 'Read-Only Parity Agent',
        suggestedPrompts: ['Inspect status'],
      },
      versions: [
        {
          version: '1.0',
          model: 'ri.language-model-service..language-model.offline-aip-ro',
        },
      ],
      readers: principals,
      writers: otherOnly,
    },
    {
      rid: AIP_HIDDEN_AGENT_RID,
      latestVersion: '1.0',
      metadata: {
        displayName: 'Hidden Agent',
        suggestedPrompts: [],
      },
      versions: [
        {
          version: '1.0',
          model: 'ri.language-model-service..language-model.offline-aip-hidden',
        },
      ],
      readers: otherOnly,
      writers: otherOnly,
    },
  ];
}

// Exact @osdk/foundry.aipagents v2 endpoint tuples executed through each OSDK version's
// @osdk/shared.net.platformapi foundryPlatformFetch engine.
const EP_AGENT_GET = [0, '/v2/aipAgents/agents/{0}', 2] as const;
const EP_VERSIONS_LIST = [0, '/v2/aipAgents/agents/{0}/agentVersions', 2] as const;
const EP_VERSION_GET = [0, '/v2/aipAgents/agents/{0}/agentVersions/{1}', 2] as const;
const EP_ALL_SESSIONS = [0, '/v2/aipAgents/agents/allSessions', 2] as const;
const EP_SESSIONS_LIST = [0, '/v2/aipAgents/agents/{0}/sessions', 2] as const;
const EP_SESSIONS_CREATE = [1, '/v2/aipAgents/agents/{0}/sessions', 3] as const;
const EP_SESSION_GET = [0, '/v2/aipAgents/agents/{0}/sessions/{1}', 2] as const;
const EP_SESSION_DELETE = [3, '/v2/aipAgents/agents/{0}/sessions/{1}', 2] as const;

type PlatformFetch = (
  client: unknown,
  endpoint: readonly [number, string, number],
  ...args: unknown[]
) => Promise<unknown>;

function createAipAgentsClient(platform: unknown, foundryPlatformFetch: PlatformFetch) {
  return {
    Agents: {
      get: (agentRid: string, query?: { version?: string; preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_AGENT_GET, agentRid, query) as Promise<{
          rid: string;
          version: string;
          metadata: { displayName: string; description?: string; inputPlaceholder?: string; suggestedPrompts: string[] };
          parameters: Record<string, unknown>;
        }>,
    },
    AgentVersions: {
      list: (agentRid: string, query?: { pageSize?: number; pageToken?: string; preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_VERSIONS_LIST, agentRid, query) as Promise<{
          data: Array<{ string: string; version: { major: number; minor: number } }>;
          nextPageToken?: string;
        }>,
      get: (agentRid: string, agentVersionString: string, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_VERSION_GET, agentRid, agentVersionString, query) as Promise<{
          string: string;
          version: { major: number; minor: number };
        }>,
    },
    Sessions: {
      allSessions: (query?: { pageSize?: number; pageToken?: string; preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_ALL_SESSIONS, query) as Promise<{
          data: Array<{
            rid: string;
            agentRid: string;
            agentVersion: string;
            metadata: {
              createdTime: string;
              updatedTime: string;
              estimatedExpiresTime: string;
              messageCount: number;
              title: string;
            };
          }>;
          nextPageToken?: string;
        }>,
      list: (agentRid: string, query?: { pageSize?: number; pageToken?: string; preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_SESSIONS_LIST, agentRid, query) as Promise<{
          data: Array<{
            rid: string;
            agentRid: string;
            agentVersion: string;
            metadata: {
              createdTime: string;
              updatedTime: string;
              estimatedExpiresTime: string;
              messageCount: number;
              title: string;
            };
          }>;
          nextPageToken?: string;
        }>,
      create: (agentRid: string, body: Record<string, unknown>, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_SESSIONS_CREATE, agentRid, body, query) as Promise<{
          rid: string;
          agentRid: string;
          agentVersion: string;
          metadata: {
            createdTime: string;
            updatedTime: string;
            estimatedExpiresTime: string;
            messageCount: number;
            title: string;
          };
        }>,
      get: (agentRid: string, sessionRid: string, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_SESSION_GET, agentRid, sessionRid, query) as Promise<{
          rid: string;
          agentRid: string;
          agentVersion: string;
          metadata: {
            createdTime: string;
            updatedTime: string;
            estimatedExpiresTime: string;
            messageCount: number;
            title: string;
          };
        }>,
      delete: (agentRid: string, sessionRid: string, query?: { preview?: boolean }) =>
        foundryPlatformFetch(platform, EP_SESSION_DELETE, agentRid, sessionRid, query) as Promise<void>,
    },
  };
}

function createParityObserver(base: string, transport: typeof fetch) {
  const origin = new URL(base).origin;
  const observations: string[] = [];
  const counts: Record<string, number> = {};
  const sessionTags = new Map<string, string>();
  const pageTokens = new Map<string, string>();
  let calls = 0;

  const tagSessionRid = (value: string): string => {
    if (value === AIP_MISSING_SESSION_RID) return value;
    let tag = sessionTags.get(value);
    if (!tag) {
      tag = `<session-${sessionTags.size + 1}>`;
      sessionTags.set(value, tag);
    }
    return tag;
  };

  const tagPageToken = (value: string): string => {
    let tag = pageTokens.get(value);
    if (!tag) {
      tag = `<page-token-${pageTokens.size + 1}>`;
      pageTokens.set(value, tag);
    }
    return tag;
  };

  const normalizeSessionString = (value: string): string => {
    if (sessionTags.has(value)) return sessionTags.get(value)!;
    if (SESSION_RID_PATTERN.test(value) && value !== AIP_MISSING_SESSION_RID) return tagSessionRid(value);
    return value;
  };

  const normalizePath = (pathname: string) =>
    pathname.split('/').map(segment => {
      try {
        const decoded = decodeURIComponent(segment);
        const mapped = normalizeSessionString(decoded);
        return mapped === decoded ? segment : mapped;
      } catch {
        return segment;
      }
    }).join('/');

  const normalizeSearch = (url: URL) => {
    const entries = [...url.searchParams.entries()].map(([k, v]) => [
      k,
      k === 'pageToken' ? (pageTokens.get(v) ?? v) : v,
    ] as [string, string]);
    entries.sort(([ka, va], [kb, vb]) => ka.localeCompare(kb) || va.localeCompare(vb));
    return entries;
  };

  const normalizeValue = (value: unknown, parentKey?: string): unknown => {
    if (typeof value === 'string') {
      if (parentKey === 'nextPageToken') return tagPageToken(value);
      if (parentKey === 'pageToken') return pageTokens.get(value) ?? value;
      if (parentKey === 'createdTime' || parentKey === 'updatedTime' || parentKey === 'estimatedExpiresTime') {
        assert.match(value, ISO_TIME_PATTERN);
        return '<iso-time>';
      }
      return normalizeSessionString(value);
    }
    if (Array.isArray(value)) return value.map(item => normalizeValue(item));
    if (value && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>);
      entries.sort(([a], [b]) => a.localeCompare(b));
      const out: Record<string, unknown> = {};
      for (const [k, v] of entries) {
        if (k === 'errorInstanceId') {
          assert.equal(typeof v, 'string');
          assert.ok((v as string).length > 0);
          continue;
        }
        if (k === 'errorDescription') continue;
        out[k] = normalizeValue(v, k);
      }
      return out;
    }
    return value;
  };

  const observe: typeof fetch = async (input, init) => {
    const req = new Request(input instanceof Request ? input.clone() : input, init);
    const url = new URL(req.url);
    assert.equal(url.origin, origin, 'unexpected outbound host: ' + url.origin);
    const reqBytes = new Uint8Array(await req.clone().arrayBuffer());
    const reqType = req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    let reqSummary: unknown = null;
    if (reqBytes.byteLength > 0) {
      if (reqType === 'application/json') {
        try {
          reqSummary = normalizeValue(JSON.parse(new TextDecoder().decode(reqBytes)));
        } catch {
          reqSummary = { rawText: new TextDecoder().decode(reqBytes) };
        }
      } else {
        reqSummary = { bytes: reqBytes.byteLength, sha256: digest(reqBytes) };
      }
    }

    const res = await transport(input, init);
    const resBytes = new Uint8Array(await res.clone().arrayBuffer());
    const resType = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    let resSummary: unknown = null;
    if (res.status !== 204 && resBytes.byteLength > 0) {
      if (resType === 'application/json') {
        resSummary = normalizeValue(JSON.parse(new TextDecoder().decode(resBytes)));
      } else {
        resSummary = { bytes: resBytes.byteLength, sha256: digest(resBytes) };
      }
    }

    const normPath = normalizePath(url.pathname);
    const signature = `${req.method} ${normPath.replace(/<session-\d+>/g, '{sessionRid}')}`;
    calls++;
    counts[signature] = (counts[signature] ?? 0) + 1;
    observations.push(JSON.stringify({
      method: req.method,
      path: normPath,
      search: normalizeSearch(url),
      reqType: reqBytes.byteLength > 0 ? reqType : '',
      req: reqSummary,
      status: res.status,
      resType,
      allow: res.status === 405 ? (res.headers.get('allow') ?? '') : undefined,
      res: resSummary,
    }));
    return res;
  };

  return {
    observe,
    summary: () => ({ calls, counts, observations, digest: digest(observations.join('\n')) }),
  };
}

export interface AipAgentsCatalogSessionsTarget {
  base: string;
  token: string;
  transport: typeof fetch;
  close?: () => void | Promise<void>;
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Verifies the 8 AIP Agents 1/2 (Catalog / Versions / Session CRUD & Listing)
 * operations across all 3 official @osdk/client versions (2.95.0 / 2.96.0 / 2.105.0):
 *   1. GET    /api/v2/aipAgents/agents/{agentRid}
 *   2. GET    /api/v2/aipAgents/agents/{agentRid}/agentVersions
 *   3. GET    /api/v2/aipAgents/agents/{agentRid}/agentVersions/{agentVersionString}
 *   4. GET    /api/v2/aipAgents/agents/allSessions
 *   5. GET    /api/v2/aipAgents/agents/{agentRid}/sessions
 *   6. POST   /api/v2/aipAgents/agents/{agentRid}/sessions
 *   7. GET    /api/v2/aipAgents/agents/{agentRid}/sessions/{sessionRid}
 *   8. DELETE /api/v2/aipAgents/agents/{agentRid}/sessions/{sessionRid}
 */
export async function assertAipAgentsCatalogSessionsClients(
  t: TestContext,
  createTarget: (version: string) => Promise<AipAgentsCatalogSessionsTarget>,
) {
  const reference: string[] = [];
  for (const [version, specifier] of implementations) {
    await t.test('AIP Agents 1/2 (8 ops) contract with OSDK ' + version, async sub => {
      const target = await createTarget(version);
      sub.after(() => target.close?.());
      const { base, token, transport } = target;
      const clientPkg = await import(specifier);
      const fromClient = createRequire(require.resolve(specifier));
      const { foundryPlatformFetch } = fromClient('@osdk/shared.net.platformapi') as {
        foundryPlatformFetch: PlatformFetch;
      };

      const { observe, summary } = createParityObserver(base, transport);
      const platform = clientPkg.createPlatformClient(base, async () => token, undefined, observe);
      const sdk = createAipAgentsClient(platform, foundryPlatformFetch);
      const raw = (path: string, init: RequestInit = {}) =>
        observe(new URL(path, base).toString(), init);
      const authed = (path: string, init: RequestInit = {}) =>
        raw(path, { ...init, headers: { authorization: 'Bearer ' + token, ...init.headers } });

      // =========================================================================
      // 1. Agents.get — GET /api/v2/aipAgents/agents/{agentRid}
      // =========================================================================
      const primaryLatest = await sdk.Agents.get(AIP_PRIMARY_AGENT_RID, { preview: true });
      assert.deepEqual(primaryLatest, {
        rid: AIP_PRIMARY_AGENT_RID,
        version: '2.0',
        metadata: {
          displayName: 'Primary Parity Agent',
          description: 'Catalog and session CRUD parity agent',
          inputPlaceholder: 'Ask primary agent...',
          suggestedPrompts: ['Summarize active work', 'List open blockers'],
        },
        parameters: {
          topic: {
            parameterType: { type: 'string', defaultValue: 'parity' },
            access: 'READ_WRITE',
            description: 'Active topic',
          },
          selection: {
            parameterType: { type: 'objectSet', expectedObjectTypes: ['Widget', 'Order'] },
            access: 'READ_ONLY',
            description: 'Selected objects',
          },
        },
      });

      const primaryV1 = await sdk.Agents.get(AIP_PRIMARY_AGENT_RID, { version: '1.0', preview: true });
      assert.deepEqual(primaryV1, {
        rid: AIP_PRIMARY_AGENT_RID,
        version: '1.0',
        metadata: {
          displayName: 'Primary Parity Agent v1',
          suggestedPrompts: ['Legacy prompt'],
        },
        parameters: {
          topic: {
            parameterType: { type: 'string', defaultValue: 'general' },
            access: 'READ_ONLY',
            description: 'Topic filter',
          },
        },
      });

      const secondaryDefault = await sdk.Agents.get(AIP_SECONDARY_AGENT_RID, { preview: true });
      assert.deepEqual(secondaryDefault, {
        rid: AIP_SECONDARY_AGENT_RID,
        version: '1.0',
        metadata: { displayName: AIP_SECONDARY_AGENT_RID, suggestedPrompts: [] },
        parameters: {},
      });

      const readOnlyAgent = await sdk.Agents.get(AIP_READONLY_AGENT_RID, { preview: true });
      assert.equal(readOnlyAgent.rid, AIP_READONLY_AGENT_RID);
      assert.equal(readOnlyAgent.metadata.displayName, 'Read-Only Parity Agent');

      await assert.rejects(
        sdk.Agents.get(AIP_PRIMARY_AGENT_RID, { version: '9.9', preview: true }),
        { statusCode: 404, errorName: 'AgentVersionNotFound' },
      );
      await assert.rejects(
        sdk.Agents.get(AIP_HIDDEN_AGENT_RID, { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.Agents.get(AIP_MISSING_AGENT_RID, { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.Agents.get(AIP_PRIMARY_AGENT_RID, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        sdk.Agents.get(AIP_PRIMARY_AGENT_RID, { preview: false }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const unknownParamRes = await authed(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}?preview=true&extra=1`);
      assert.equal(unknownParamRes.status, 400);
      assert.equal((await unknownParamRes.json()).errorName, 'InvalidStreamingExecuteQueryRequest');

      // =========================================================================
      // 2. AgentVersions.list — GET /api/v2/aipAgents/agents/{agentRid}/agentVersions
      // =========================================================================
      const allVersions = await sdk.AgentVersions.list(AIP_PRIMARY_AGENT_RID, { preview: true });
      assert.deepEqual(allVersions, {
        data: [
          { string: '2.0', version: { major: 2, minor: 0 } },
          { string: '1.2', version: { major: 1, minor: 2 } },
          { string: '1.0', version: { major: 1, minor: 0 } },
        ],
      });

      const versionsPage1 = await sdk.AgentVersions.list(AIP_PRIMARY_AGENT_RID, { pageSize: 2, preview: true });
      assert.deepEqual(versionsPage1.data, [
        { string: '2.0', version: { major: 2, minor: 0 } },
        { string: '1.2', version: { major: 1, minor: 2 } },
      ]);
      assert.ok(versionsPage1.nextPageToken);

      const versionsPage2 = await sdk.AgentVersions.list(AIP_PRIMARY_AGENT_RID, {
        pageSize: 2,
        pageToken: versionsPage1.nextPageToken,
        preview: true,
      });
      assert.deepEqual(versionsPage2, {
        data: [{ string: '1.0', version: { major: 1, minor: 0 } }],
      });

      await assert.rejects(
        sdk.AgentVersions.list(AIP_PRIMARY_AGENT_RID, { pageSize: 0, preview: true }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        sdk.AgentVersions.list(AIP_PRIMARY_AGENT_RID, { pageToken: 'not-a-valid-token', preview: true }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );
      await assert.rejects(
        sdk.AgentVersions.list(AIP_HIDDEN_AGENT_RID, { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.AgentVersions.list(AIP_PRIMARY_AGENT_RID, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 3. AgentVersions.get — GET /api/v2/aipAgents/agents/{agentRid}/agentVersions/{agentVersionString}
      // =========================================================================
      assert.deepEqual(
        await sdk.AgentVersions.get(AIP_PRIMARY_AGENT_RID, '2.0', { preview: true }),
        { string: '2.0', version: { major: 2, minor: 0 } },
      );
      assert.deepEqual(
        await sdk.AgentVersions.get(AIP_PRIMARY_AGENT_RID, '1.2', { preview: true }),
        { string: '1.2', version: { major: 1, minor: 2 } },
      );
      assert.deepEqual(
        await sdk.AgentVersions.get(AIP_READONLY_AGENT_RID, '1.0', { preview: true }),
        { string: '1.0', version: { major: 1, minor: 0 } },
      );
      await assert.rejects(
        sdk.AgentVersions.get(AIP_PRIMARY_AGENT_RID, '9.9', { preview: true }),
        { statusCode: 404, errorName: 'AgentVersionNotFound' },
      );
      await assert.rejects(
        sdk.AgentVersions.get(AIP_HIDDEN_AGENT_RID, '1.0', { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.AgentVersions.get(AIP_PRIMARY_AGENT_RID, '2.0', {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 4. Initial Empty Listing — Sessions.list & Sessions.allSessions
      // =========================================================================
      assert.deepEqual(await sdk.Sessions.list(AIP_PRIMARY_AGENT_RID, { preview: true }), { data: [] });
      assert.deepEqual(await sdk.Sessions.list(AIP_READONLY_AGENT_RID, { preview: true }), { data: [] });
      assert.deepEqual(await sdk.Sessions.allSessions({ preview: true }), { data: [] });

      // =========================================================================
      // 5. Sessions.create — POST /api/v2/aipAgents/agents/{agentRid}/sessions
      // =========================================================================
      const session1 = await sdk.Sessions.create(AIP_PRIMARY_AGENT_RID, {}, { preview: true });
      assert.match(session1.rid, SESSION_RID_PATTERN);
      assert.equal(session1.agentRid, AIP_PRIMARY_AGENT_RID);
      assert.equal(session1.agentVersion, '2.0');
      assert.equal(session1.metadata.messageCount, 0);
      assert.equal(session1.metadata.title, '');
      assert.equal(
        Date.parse(session1.metadata.estimatedExpiresTime) - Date.parse(session1.metadata.updatedTime),
        AIP_AGENTS_SESSION_TTL_MS,
      );

      // Ensure strictly monotonic timestamps for deterministic descending order across runtimes.
      await sleep(5);
      const session2 = await sdk.Sessions.create(AIP_PRIMARY_AGENT_RID, { agentVersion: '1.0' }, { preview: true });
      assert.match(session2.rid, SESSION_RID_PATTERN);
      assert.notEqual(session2.rid, session1.rid);
      assert.equal(session2.agentVersion, '1.0');

      await sleep(5);
      const session3 = await sdk.Sessions.create(AIP_SECONDARY_AGENT_RID, {}, { preview: true });
      assert.match(session3.rid, SESSION_RID_PATTERN);
      assert.equal(session3.agentRid, AIP_SECONDARY_AGENT_RID);
      assert.equal(session3.agentVersion, '1.0');

      // Sessions.create validation & ACL errors
      await assert.rejects(
        sdk.Sessions.create(AIP_PRIMARY_AGENT_RID, { agentVersion: '9.9' }, { preview: true }),
        { statusCode: 404, errorName: 'AgentVersionNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.create(AIP_PRIMARY_AGENT_RID, { agentVersion: '' }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidArgument' },
      );
      await assert.rejects(
        sdk.Sessions.create(AIP_PRIMARY_AGENT_RID, { agentVersion: 42 }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidArgument' },
      );
      await assert.rejects(
        sdk.Sessions.create(AIP_PRIMARY_AGENT_RID, { unexpected: true }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidArgument' },
      );
      const invalidBodyArray = await authed(`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '[]',
      });
      assert.equal(invalidBodyArray.status, 400);
      assert.equal((await invalidBodyArray.json()).errorName, 'InvalidArgument');

      await assert.rejects(
        sdk.Sessions.create(AIP_READONLY_AGENT_RID, {}, { preview: true }),
        { statusCode: 403, errorName: 'AipStudioSessionPermissionDenied' },
      );
      await assert.rejects(
        sdk.Sessions.create(AIP_HIDDEN_AGENT_RID, {}, { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.create(AIP_PRIMARY_AGENT_RID, {}, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 6. Sessions.get — GET /api/v2/aipAgents/agents/{agentRid}/sessions/{sessionRid}
      // =========================================================================
      assert.deepEqual(
        await sdk.Sessions.get(AIP_PRIMARY_AGENT_RID, session1.rid, { preview: true }),
        session1,
      );
      assert.deepEqual(
        await sdk.Sessions.get(AIP_PRIMARY_AGENT_RID, session2.rid, { preview: true }),
        session2,
      );
      assert.deepEqual(
        await sdk.Sessions.get(AIP_SECONDARY_AGENT_RID, session3.rid, { preview: true }),
        session3,
      );
      // Cross-agent lookup returns SessionNotFound
      await assert.rejects(
        sdk.Sessions.get(AIP_PRIMARY_AGENT_RID, session3.rid, { preview: true }),
        { statusCode: 404, errorName: 'SessionNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.get(AIP_PRIMARY_AGENT_RID, AIP_MISSING_SESSION_RID, { preview: true }),
        { statusCode: 404, errorName: 'SessionNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.get(AIP_HIDDEN_AGENT_RID, AIP_MISSING_SESSION_RID, { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.get(AIP_PRIMARY_AGENT_RID, session1.rid, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 7. Sessions.list — GET /api/v2/aipAgents/agents/{agentRid}/sessions
      // =========================================================================
      const primaryList = await sdk.Sessions.list(AIP_PRIMARY_AGENT_RID, { preview: true });
      assert.deepEqual(primaryList.data.map(item => item.rid), [session2.rid, session1.rid]);
      assert.equal(primaryList.nextPageToken, undefined);

      const listPage1 = await sdk.Sessions.list(AIP_PRIMARY_AGENT_RID, { pageSize: 1, preview: true });
      assert.deepEqual(listPage1.data.map(item => item.rid), [session2.rid]);
      assert.ok(listPage1.nextPageToken);

      const listPage2 = await sdk.Sessions.list(AIP_PRIMARY_AGENT_RID, {
        pageSize: 1,
        pageToken: listPage1.nextPageToken,
        preview: true,
      });
      assert.deepEqual(listPage2.data.map(item => item.rid), [session1.rid]);
      assert.equal(listPage2.nextPageToken, undefined);

      await assert.rejects(
        sdk.Sessions.list(AIP_PRIMARY_AGENT_RID, { pageSize: 101, preview: true }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        sdk.Sessions.list(AIP_PRIMARY_AGENT_RID, { pageSize: 0, preview: true }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        sdk.Sessions.list(AIP_PRIMARY_AGENT_RID, { pageToken: 'tampered-token', preview: true }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );
      await assert.rejects(
        sdk.Sessions.list(AIP_HIDDEN_AGENT_RID, { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.list(AIP_PRIMARY_AGENT_RID, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 8. Sessions.allSessions — GET /api/v2/aipAgents/agents/allSessions
      // =========================================================================
      const allSessions = await sdk.Sessions.allSessions({ preview: true });
      assert.deepEqual(allSessions.data.map(item => item.rid), [session3.rid, session2.rid, session1.rid]);
      assert.equal(allSessions.nextPageToken, undefined);

      const allPage1 = await sdk.Sessions.allSessions({ pageSize: 2, preview: true });
      assert.deepEqual(allPage1.data.map(item => item.rid), [session3.rid, session2.rid]);
      assert.ok(allPage1.nextPageToken);

      const allPage2 = await sdk.Sessions.allSessions({
        pageSize: 2,
        pageToken: allPage1.nextPageToken,
        preview: true,
      });
      assert.deepEqual(allPage2.data.map(item => item.rid), [session1.rid]);
      assert.equal(allPage2.nextPageToken, undefined);

      await assert.rejects(
        sdk.Sessions.allSessions({ pageSize: 101, preview: true }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        sdk.Sessions.allSessions({ pageToken: 'tampered-all-token', preview: true }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );
      await assert.rejects(
        sdk.Sessions.allSessions({}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 9. Sessions.delete — DELETE /api/v2/aipAgents/agents/{agentRid}/sessions/{sessionRid}
      // =========================================================================
      const deleted = await sdk.Sessions.delete(AIP_PRIMARY_AGENT_RID, session1.rid, { preview: true });
      assert.equal(deleted, undefined);

      await assert.rejects(
        sdk.Sessions.get(AIP_PRIMARY_AGENT_RID, session1.rid, { preview: true }),
        { statusCode: 404, errorName: 'SessionNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.delete(AIP_PRIMARY_AGENT_RID, session1.rid, { preview: true }),
        { statusCode: 404, errorName: 'SessionNotFound' },
      );

      const primaryAfterDelete = await sdk.Sessions.list(AIP_PRIMARY_AGENT_RID, { preview: true });
      assert.deepEqual(primaryAfterDelete.data.map(item => item.rid), [session2.rid]);

      const allAfterDelete = await sdk.Sessions.allSessions({ preview: true });
      assert.deepEqual(allAfterDelete.data.map(item => item.rid), [session3.rid, session2.rid]);

      await assert.rejects(
        sdk.Sessions.delete(AIP_READONLY_AGENT_RID, AIP_MISSING_SESSION_RID, { preview: true }),
        { statusCode: 403, errorName: 'AipStudioSessionPermissionDenied' },
      );
      await assert.rejects(
        sdk.Sessions.delete(AIP_HIDDEN_AGENT_RID, AIP_MISSING_SESSION_RID, { preview: true }),
        { statusCode: 404, errorName: 'AgentNotFound' },
      );
      await assert.rejects(
        sdk.Sessions.delete(AIP_PRIMARY_AGENT_RID, session2.rid, {}),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );

      // =========================================================================
      // 10. Method Validation (405 + Allow) & Auth (401) across all 8 endpoints
      // =========================================================================
      const agentPath = `${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}?preview=true`;
      const versionsPath = `${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/agentVersions?preview=true`;
      const versionItemPath = `${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/agentVersions/2.0?preview=true`;
      const allSessionsPath = `${AIP_AGENTS_ROOT}/allSessions?preview=true`;
      const sessionsPath = `${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true`;
      const sessionItemPath = `${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions/${session2.rid}?preview=true`;

      for (const [method, path, expectedAllow] of [
        ['POST', agentPath, 'GET'],
        ['POST', versionsPath, 'GET'],
        ['DELETE', versionItemPath, 'GET'],
        ['POST', allSessionsPath, 'GET'],
        ['DELETE', sessionsPath, 'GET, POST'],
        ['PUT', sessionItemPath, 'GET, DELETE'],
      ] as const) {
        const res = await authed(path, { method });
        assert.equal(res.status, 405, `${method} ${path}`);
        assert.equal(res.headers.get('allow'), expectedAllow, `Allow header for ${method} ${path}`);
        assert.equal((await res.json()).errorName, 'MethodNotAllowed');
      }

      for (const [method, path] of [
        ['GET', agentPath],
        ['GET', versionsPath],
        ['GET', versionItemPath],
        ['GET', allSessionsPath],
        ['GET', sessionsPath],
        ['POST', sessionsPath],
        ['GET', sessionItemPath],
        ['DELETE', sessionItemPath],
      ] as const) {
        const missingAuth = await raw(path, { method });
        assert.equal(missingAuth.status, 401, `missing auth ${method} ${path}`);
        assert.equal((await missingAuth.json()).errorName, 'MissingCredentials');

        const badAuth = await raw(path, {
          method,
          headers: { authorization: 'Bearer invalid-token' },
        });
        assert.equal(badAuth.status, 401, `bad auth ${method} ${path}`);
        assert.equal((await badAuth.json()).errorName, 'Default:Unauthorized');
      }

      const result = summary();
      assert.ok(result.calls >= 70, `expected >= 70 calls, got ${result.calls}`);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((entry, i) => assert.equal(entry, reference[i], `request ${i}`));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_PLATFORM_OBSERVED ' + JSON.stringify({
        version,
        suite: 'aip_agents_catalog_sessions',
        calls: result.calls,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
