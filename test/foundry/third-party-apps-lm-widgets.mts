import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import { Anthropic, OpenAi } from '@osdk/foundry.languagemodels';
import { ThirdPartyApplications } from '@osdk/foundry.thirdpartyapplications';
import {
  Repositories,
  WidgetsDevModeSettings,
  WidgetsDevModeSettingsV2,
  WidgetSets,
} from '@osdk/foundry.widgets';
import type { DeveloperReleases } from '../../src/osdk/developer-releases.mts';
import type { LanguageModelsConfig } from '../../src/osdk/language-models.mts';

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

export const APP_RID = 'ri.third-party-applications.main.application.platform-app-1';
export const MISSING_APP_RID = 'ri.third-party-applications.main.application.platform-missing';
export const WIDGET_SET_RID = 'ri.widget.main.widget-set.platform-ws-1';
export const WIDGET_SET_NO_REPO_RID = 'ri.widget.main.widget-set.platform-ws-2';
export const MISSING_WIDGET_SET_RID = 'ri.widget.main.widget-set.platform-ws-missing';
export const REPO_RID = 'ri.stemma.main.repository.platform-repo-1';
export const STANDALONE_REPO_RID = 'ri.stemma.main.repository.platform-repo-standalone';
export const MISSING_REPO_RID = 'ri.stemma.main.repository.platform-repo-missing';
export const KNOWN_WIDGET_ID = 'metricsCard';
export const KNOWN_WIDGET_RID = 'ri.widget.main.widget.11111111-2222-4333-a444-555555555555';
export const SDK_PACKAGE_RID = 'ri.ontology-sdk.main.package.platform-sdk-1';
export const ATTRIBUTION_RID = 'ri.compass.main.project.platform-parity';

export const ANTHROPIC_MODEL = 'claude-3-5-sonnet-20241022';
export const ANTHROPIC_UNAVAILABLE = 'claude-unavailable';
export const ANTHROPIC_MISSING = 'claude-does-not-exist';
export const OPENAI_MODEL = 'text-embedding-3-small';
export const OPENAI_UNAVAILABLE = 'text-embedding-unavailable';
export const OPENAI_MISSING = 'text-embedding-missing';

export const PLATFORM_DOMAINS_CATALOG: DeveloperReleases = {
  websites: [
    {
      applicationRid: APP_RID,
      subdomains: ['platform-app.example.com'],
      versions: ['1.0.0'],
      deployedVersion: '1.0.0',
    },
  ],
  widgetSets: [
    {
      widgetSetRid: WIDGET_SET_RID,
      publishRepositoryRid: REPO_RID,
      repositoryRids: [REPO_RID],
      widgets: { [KNOWN_WIDGET_ID]: KNOWN_WIDGET_RID },
      releases: [],
    },
    {
      widgetSetRid: WIDGET_SET_NO_REPO_RID,
      releases: [],
    },
  ],
  repositories: [
    { repositoryRid: STANDALONE_REPO_RID },
  ],
};

export const PLATFORM_DOMAINS_MODELS: LanguageModelsConfig = {
  models: [
    {
      modelId: ANTHROPIC_MODEL,
      provider: 'anthropic',
      languageModelRid: 'ri.language-model-service..language-model.claude-3-5-sonnet-20241022',
      available: true,
    },
    {
      modelId: ANTHROPIC_UNAVAILABLE,
      provider: 'anthropic',
      languageModelRid: 'ri.language-model-service..language-model.claude-unavailable',
      available: false,
    },
    {
      modelId: OPENAI_MODEL,
      provider: 'openAi',
      languageModelRid: 'ri.language-model-service..language-model.text-embedding-3-small',
      available: true,
      defaultDimensions: 16,
      maxDimensions: 1536,
    },
    {
      modelId: OPENAI_UNAVAILABLE,
      provider: 'openAi',
      languageModelRid: 'ri.language-model-service..language-model.text-embedding-unavailable',
      available: false,
      defaultDimensions: 16,
      maxDimensions: 1536,
    },
  ],
};

function createPlatformDomainsObserver(base: string, transport: typeof fetch) {
  const origin = new URL(base).origin;
  const observations: string[] = [];
  const counts: Record<string, number> = {};
  let calls = 0;

  const normalizeSearch = (url: URL) => {
    const entries = [...url.searchParams.entries()];
    entries.sort(([ka, va], [kb, vb]) => ka.localeCompare(kb) || va.localeCompare(vb));
    return entries;
  };

  const normalizeValue = (value: unknown): unknown => {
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
        out[k] = normalizeValue(v);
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

    const signature = `${req.method} ${url.pathname}`;
    calls++;
    counts[signature] = (counts[signature] ?? 0) + 1;
    observations.push(JSON.stringify({
      method: req.method,
      path: url.pathname,
      search: normalizeSearch(url),
      reqType: reqBytes.byteLength > 0 ? reqType : '',
      req: reqSummary,
      status: res.status,
      resType,
      res: resSummary,
    }));
    return res;
  };

  return {
    observe,
    summary: () => ({ calls, counts, observations, digest: digest(observations.join('\n')) }),
  };
}

export interface PlatformDomainsTarget {
  base: string;
  token: string;
  transport: typeof fetch;
  close?: () => void | Promise<void>;
}

/**
 * Verifies the 9 non-Datasets/non-Admin Foundry v2 operations across all 3 official
 * @osdk/client versions (2.95.0 / 2.96.0 / 2.105.0):
 *   Third Party Applications (1): ThirdPartyApplications.get
 *   Language Models (2):          Anthropic.messages, OpenAi.embeddings
 *   Widgets (6):                  WidgetSets.get, Repositories.get,
 *                                 WidgetsDevModeSettings.enable, WidgetsDevModeSettings.setWidgetSetById,
 *                                 WidgetsDevModeSettingsV2.enable, WidgetsDevModeSettingsV2.setWidgetSetManifest
 */
export async function assertThirdPartyAppsLmWidgetsClients(
  t: TestContext,
  createTarget: (version: string) => Promise<PlatformDomainsTarget>,
) {
  const reference: string[] = [];
  for (const [version, specifier] of implementations) {
    await t.test('ThirdPartyApps + LanguageModels + Widgets (9 ops) contract with OSDK ' + version, async sub => {
      const target = await createTarget(version);
      sub.after(() => target.close?.());
      const { base, token, transport } = target;
      const { createPlatformClient } = await import(specifier);
      const { observe, summary } = createPlatformDomainsObserver(base, transport);
      const platform = createPlatformClient(base, async () => token, undefined, observe);
      const raw = (path: string, init: RequestInit = {}) =>
        observe(new URL(path, base).toString(), init);
      const authed = (path: string, init: RequestInit = {}) =>
        raw(path, { ...init, headers: { authorization: 'Bearer ' + token, ...init.headers } });

      // =========================================================================
      // 1. Third Party Applications (1 op): ThirdPartyApplications.get
      // =========================================================================
      assert.deepEqual(
        await ThirdPartyApplications.get(platform, APP_RID, { preview: true }),
        { rid: APP_RID },
      );
      await assert.rejects(
        ThirdPartyApplications.get(platform, APP_RID),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        ThirdPartyApplications.get(platform, APP_RID, { preview: false }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const appBadQuery = await authed(`/api/v2/thirdPartyApplications/${APP_RID}?preview=true&extra=1`);
      assert.equal(appBadQuery.status, 400);
      assert.equal((await appBadQuery.json()).errorName, 'InvalidQueryParameter');
      await assert.rejects(
        ThirdPartyApplications.get(platform, MISSING_APP_RID, { preview: true }),
        { statusCode: 404, errorName: 'ThirdPartyApplicationNotFound', parameters: { thirdPartyApplicationRid: MISSING_APP_RID } },
      );

      // =========================================================================
      // 2. Language Models (2 ops): Anthropic.messages & OpenAi.embeddings
      // =========================================================================
      const basicAnthropic = await Anthropic.messages(
        platform,
        ANTHROPIC_MODEL,
        {
          system: [{ type: 'text', text: 'System guidance' }],
          messages: [{ role: 'USER', content: [{ type: 'text', text: 'Summarize Foundry v2 parity' }] }],
          maxTokens: 64,
          temperature: 0,
        },
        { preview: true },
        { attribution: ATTRIBUTION_RID },
      );
      assert.equal(basicAnthropic.model, ANTHROPIC_MODEL);
      assert.equal(basicAnthropic.role, 'ASSISTANT');
      assert.equal(basicAnthropic.stopReason, 'end_turn');
      assert.equal(basicAnthropic.content.length, 1);
      assert.equal(basicAnthropic.content[0].type, 'text');
      assert.ok(basicAnthropic.id.startsWith('msg_'));
      assert.ok(basicAnthropic.usage.inputTokens > 0 && basicAnthropic.usage.outputTokens > 0);

      // Extended thinking + citations + ephemeral cache control
      const richAnthropic = await Anthropic.messages(
        platform,
        ANTHROPIC_MODEL,
        {
          system: [{ type: 'text', text: 'Cite sources', cacheControl: { type: 'ephemeral' } }],
          messages: [{
            role: 'USER',
            content: [
              {
                type: 'document',
                title: 'Spec Notes',
                citations: { enabled: true },
                source: { type: 'text', data: 'Palantir OSDK contract verified offline without egress.' },
              },
              { type: 'text', text: 'Quote the note' },
            ],
          }],
          maxTokens: 128,
          thinking: { type: 'enabled', budgetTokens: 32 },
        },
        { preview: true },
      );
      assert.equal(richAnthropic.content.length, 2);
      assert.equal(richAnthropic.content[0].type, 'thinking');
      assert.equal(richAnthropic.content[1].type, 'text');
      if (richAnthropic.content[1].type === 'text') {
        assert.equal(richAnthropic.content[1].citations?.length, 1);
        assert.equal(richAnthropic.content[1].citations?.[0].type, 'charLocation');
        assert.equal(richAnthropic.content[1].citations?.[0].documentTitle, 'Spec Notes');
      }
      assert.equal(richAnthropic.usage.cacheCreationInputTokens, richAnthropic.usage.inputTokens);
      assert.equal(richAnthropic.usage.cacheReadInputTokens, 0);

      // Tool use
      const toolAnthropic = await Anthropic.messages(
        platform,
        ANTHROPIC_MODEL,
        {
          messages: [{ role: 'USER', content: [{ type: 'text', text: 'Look up metric latency' }] }],
          maxTokens: 64,
          tools: [{
            type: 'custom',
            name: 'lookupMetric',
            description: 'Read a deterministic metric',
            inputSchema: {
              type: 'object',
              properties: { metric: { type: 'string' }, windowSec: { type: 'integer' } },
              required: ['metric'],
            },
          }],
          toolChoice: { type: 'tool', name: 'lookupMetric', disableParallelToolUse: true },
        },
        { preview: true },
      );
      assert.equal(toolAnthropic.stopReason, 'tool_use');
      assert.equal(toolAnthropic.content[0].type, 'toolUse');
      if (toolAnthropic.content[0].type === 'toolUse') {
        assert.equal(toolAnthropic.content[0].name, 'lookupMetric');
        assert.deepEqual(toolAnthropic.content[0].input, { metric: 'deterministic-metric', windowSec: 1 });
      }

      // Structured JSON schema output
      const schemaAnthropic = await Anthropic.messages(
        platform,
        ANTHROPIC_MODEL,
        {
          messages: [{ role: 'USER', content: [{ type: 'text', text: 'Return structured status' }] }],
          maxTokens: 64,
          outputConfig: {
            effort: 'LOW',
            format: {
              type: 'jsonSchema',
              schema: {
                type: 'object',
                properties: { ok: { type: 'boolean' }, status: { enum: ['READY', 'HOLD'] } },
              },
            },
          },
        },
        { preview: true },
      );
      assert.equal(schemaAnthropic.content[0].type, 'text');
      if (schemaAnthropic.content[0].type === 'text') {
        assert.deepEqual(JSON.parse(schemaAnthropic.content[0].text), { ok: true, status: 'READY' });
      }

      // Stop sequence & maxTokens truncation
      const stoppedAnthropic = await Anthropic.messages(
        platform,
        ANTHROPIC_MODEL,
        {
          messages: [{ role: 'USER', content: [{ type: 'text', text: 'alpha STOP_HERE omega' }] }],
          maxTokens: 64,
          stopSequences: ['STOP_HERE'],
        },
        { preview: true },
      );
      assert.equal(stoppedAnthropic.stopReason, 'stop_sequence');
      assert.equal(stoppedAnthropic.stopSequence, 'STOP_HERE');

      const truncatedAnthropic = await Anthropic.messages(
        platform,
        ANTHROPIC_MODEL,
        {
          messages: [{ role: 'USER', content: [{ type: 'text', text: 'one two three four five six' }] }],
          maxTokens: 2,
        },
        { preview: true },
      );
      assert.equal(truncatedAnthropic.stopReason, 'max_tokens');

      // Anthropic error cases
      await assert.rejects(
        Anthropic.messages(platform, ANTHROPIC_MODEL, {
          messages: [{ role: 'USER', content: [{ type: 'text', text: 'hi' }] }],
          maxTokens: 16,
        }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        Anthropic.messages(platform, ANTHROPIC_MODEL, {
          messages: [{ role: 'USER', content: [{ type: 'text', text: 'hi' }] }],
          maxTokens: 16,
        }, { preview: false }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        Anthropic.messages(platform, ANTHROPIC_MODEL, {
          system: [{ type: 'text', text: 'sys1' }, { type: 'text', text: 'sys2' }],
          messages: [{ role: 'USER', content: [{ type: 'text', text: 'hi' }] }],
          maxTokens: 16,
        }, { preview: true }),
        { statusCode: 400, errorName: 'MultipleSystemPromptsNotSupported', parameters: { systemPromptSize: 2 } },
      );
      await assert.rejects(
        Anthropic.messages(platform, ANTHROPIC_MODEL, {
          messages: [{
            role: 'USER',
            content: [{
              type: 'toolResult',
              toolUseId: 'toolu_1',
              content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }],
            }],
          }],
          maxTokens: 16,
        }, { preview: true }),
        { statusCode: 400, errorName: 'MultipleToolResultContentsNotSupported', parameters: { toolResultContentsSize: 2 } },
      );
      await assert.rejects(
        Anthropic.messages(platform, ANTHROPIC_MODEL, {
          messages: [],
          maxTokens: 16,
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidRequest' },
      );
      await assert.rejects(
        Anthropic.messages(platform, ANTHROPIC_UNAVAILABLE, {
          messages: [{ role: 'USER', content: [{ type: 'text', text: 'hi' }] }],
          maxTokens: 16,
        }, { preview: true }),
        { statusCode: 400, errorName: 'LanguageModelNotAvailable' },
      );
      await assert.rejects(
        Anthropic.messages(platform, ANTHROPIC_MISSING, {
          messages: [{ role: 'USER', content: [{ type: 'text', text: 'hi' }] }],
          maxTokens: 16,
        }, { preview: true }),
        { statusCode: 404, errorName: 'LanguageModelNotFound', parameters: { modelId: ANTHROPIC_MISSING } },
      );
      const lmBadQuery = await authed(`/api/v2/languageModels/anthropic/${ANTHROPIC_MODEL}/messages?preview=true&bad=1`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'USER', content: [{ type: 'text', text: 'hi' }] }], maxTokens: 8 }),
      });
      assert.equal(lmBadQuery.status, 400);
      assert.equal((await lmBadQuery.json()).errorName, 'InvalidQueryParameter');

      // OpenAi.embeddings
      const defaultEmbed = await OpenAi.embeddings(
        platform,
        OPENAI_MODEL,
        { input: ['hello foundry', 'osdk parity check'] },
        { preview: true },
        { attribution: ATTRIBUTION_RID },
      );
      assert.equal(defaultEmbed.model, OPENAI_MODEL);
      assert.equal(defaultEmbed.data.length, 2);
      assert.equal(defaultEmbed.data[0].length, 16);
      assert.equal(defaultEmbed.data[1].length, 16);
      const norm0 = Math.sqrt(defaultEmbed.data[0].reduce((s, v) => s + v * v, 0));
      assert.ok(Math.abs(norm0 - 1) < 1e-4, `expected unit norm, got ${norm0}`);
      assert.equal(defaultEmbed.usage.promptTokens, 5);

      const customEmbed = await OpenAi.embeddings(
        platform,
        OPENAI_MODEL,
        { input: ['vector eight'], dimensions: 8, encodingFormat: 'FLOAT' },
        { preview: true },
      );
      assert.equal(customEmbed.data.length, 1);
      assert.equal(customEmbed.data[0].length, 8);
      assert.equal(customEmbed.usage.promptTokens, 2);

      // OpenAi.embeddings error cases
      await assert.rejects(
        OpenAi.embeddings(platform, OPENAI_MODEL, { input: ['hi'] }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        OpenAi.embeddings(platform, OPENAI_MODEL, { input: ['hi'] }, { preview: false }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        OpenAi.embeddings(platform, OPENAI_MODEL, { input: [] }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidRequest' },
      );
      await assert.rejects(
        OpenAi.embeddings(platform, OPENAI_MODEL, { input: ['hi'], dimensions: 9999 }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidRequest' },
      );
      await assert.rejects(
        OpenAi.embeddings(platform, OPENAI_UNAVAILABLE, { input: ['hi'] }, { preview: true }),
        { statusCode: 400, errorName: 'LanguageModelNotAvailable' },
      );
      await assert.rejects(
        OpenAi.embeddings(platform, OPENAI_MISSING, { input: ['hi'] }, { preview: true }),
        { statusCode: 404, errorName: 'LanguageModelNotFound', parameters: { modelId: OPENAI_MISSING } },
      );

      // =========================================================================
      // 3. Widgets (6 ops): WidgetSets.get, Repositories.get, DevModeSettings (2), DevModeSettingsV2 (2)
      // =========================================================================
      assert.deepEqual(
        await WidgetSets.get(platform, WIDGET_SET_RID, { preview: true }),
        { rid: WIDGET_SET_RID, publishRepositoryRid: REPO_RID },
      );
      assert.deepEqual(
        await WidgetSets.get(platform, WIDGET_SET_NO_REPO_RID, { preview: true }),
        { rid: WIDGET_SET_NO_REPO_RID },
      );
      await assert.rejects(
        WidgetSets.get(platform, WIDGET_SET_RID),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        WidgetSets.get(platform, WIDGET_SET_RID, { preview: false }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        WidgetSets.get(platform, MISSING_WIDGET_SET_RID, { preview: true }),
        { statusCode: 404, errorName: 'WidgetSetNotFound', parameters: { widgetSetRid: MISSING_WIDGET_SET_RID } },
      );

      assert.deepEqual(
        await Repositories.get(platform, REPO_RID, { preview: true }),
        { rid: REPO_RID, widgetSetRid: WIDGET_SET_RID },
      );
      assert.deepEqual(
        await Repositories.get(platform, STANDALONE_REPO_RID, { preview: true }),
        { rid: STANDALONE_REPO_RID },
      );
      await assert.rejects(
        Repositories.get(platform, REPO_RID),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        Repositories.get(platform, MISSING_REPO_RID, { preview: true }),
        { statusCode: 404, errorName: 'RepositoryNotFound', parameters: { repositoryRid: MISSING_REPO_RID } },
      );

      // DevModeSettings v1: enable + setWidgetSetById
      const enabledV1 = await WidgetsDevModeSettings.enable(platform, { preview: true });
      assert.deepEqual(enabledV1, { status: 'ENABLED', widgetSetSettings: {} });

      const updatedV1 = await WidgetsDevModeSettings.setWidgetSetById(
        platform,
        {
          widgetSetRid: WIDGET_SET_RID,
          settings: {
            baseHref: 'http://localhost:5173',
            widgetSettings: {
              [KNOWN_WIDGET_ID]: {
                scriptEntrypoints: [
                  { filePath: 'http://localhost:5173/src/main.js', scriptType: 'MODULE' },
                  { filePath: 'http://localhost:5173/src/legacy.js', scriptType: 'DEFAULT' },
                ],
                stylesheetEntrypoints: [
                  { filePath: 'http://localhost:5173/src/main.css' },
                ],
              },
            },
          },
        },
        { preview: true },
      );
      assert.deepEqual(updatedV1, {
        status: 'ENABLED',
        widgetSetSettings: {
          [WIDGET_SET_RID]: {
            baseHref: 'http://localhost:5173',
            widgetSettings: {
              [KNOWN_WIDGET_RID]: {
                scriptEntrypoints: [
                  { filePath: 'http://localhost:5173/src/main.js', scriptType: 'MODULE' },
                  { filePath: 'http://localhost:5173/src/legacy.js', scriptType: 'DEFAULT' },
                ],
                stylesheetEntrypoints: [
                  { filePath: 'http://localhost:5173/src/main.css' },
                ],
              },
            },
          },
        },
      });
      // Re-enabling preserves widgetSetSettings
      assert.deepEqual(await WidgetsDevModeSettings.enable(platform, { preview: true }), updatedV1);

      // DevModeSettings v1 errors
      await assert.rejects(
        WidgetsDevModeSettings.enable(platform),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const enableV1Body = await authed('/api/v2/widgets/devModeSettings/enable?preview=true', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(enableV1Body.status, 400);
      assert.equal((await enableV1Body.json()).errorName, 'InvalidRequestBody');
      await assert.rejects(
        WidgetsDevModeSettings.setWidgetSetById(platform, {
          widgetSetRid: WIDGET_SET_RID,
          settings: { baseHref: 'https://remote.example.com', widgetSettings: {} },
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidDevModeBaseHref' },
      );
      await assert.rejects(
        WidgetsDevModeSettings.setWidgetSetById(platform, {
          widgetSetRid: WIDGET_SET_RID,
          settings: {
            baseHref: 'http://localhost:5173',
            widgetSettings: {
              [KNOWN_WIDGET_ID]: {
                scriptEntrypoints: [{ filePath: 'https://remote.example.com/a.js', scriptType: 'MODULE' }],
                stylesheetEntrypoints: [],
              },
            },
          },
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidDevModeFilePath' },
      );
      await assert.rejects(
        WidgetsDevModeSettings.setWidgetSetById(platform, {
          widgetSetRid: WIDGET_SET_RID,
          settings: {
            baseHref: 'http://localhost:5173',
            widgetSettings: {
              '123invalid': { scriptEntrypoints: [], stylesheetEntrypoints: [] },
            },
          },
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidWidgetId' },
      );
      await assert.rejects(
        WidgetsDevModeSettings.setWidgetSetById(platform, {
          widgetSetRid: WIDGET_SET_RID,
          settings: {
            baseHref: 'http://localhost:5173',
            widgetSettings: {
              unknownWidget: { scriptEntrypoints: [], stylesheetEntrypoints: [] },
            },
          },
        }, { preview: true }),
        { statusCode: 404, errorName: 'WidgetIdNotFound', parameters: { widgetSetRid: WIDGET_SET_RID, widgetId: 'unknownWidget' } },
      );
      await assert.rejects(
        WidgetsDevModeSettings.setWidgetSetById(platform, {
          widgetSetRid: MISSING_WIDGET_SET_RID,
          settings: { baseHref: 'http://localhost:5173', widgetSettings: {} },
        }, { preview: true }),
        { statusCode: 404, errorName: 'WidgetSetNotFound', parameters: { widgetSetRid: MISSING_WIDGET_SET_RID } },
      );

      // DevModeSettingsV2: enable + setWidgetSetManifest
      const enabledV2 = await WidgetsDevModeSettingsV2.enable(platform, { preview: true });
      assert.deepEqual(enabledV2, { status: 'ENABLED' });

      const manifest = {
        manifestVersion: '1.0.0',
        devSettings: {
          baseHref: 'http://localhost:5173/',
          widgets: {
            [KNOWN_WIDGET_ID]: {
              id: KNOWN_WIDGET_ID,
              name: 'Metrics Card',
              description: 'Displays deterministic metrics',
              type: 'workshopWidgetV1',
              entrypointJs: [{ path: 'http://localhost:5173/src/main.js', type: 'module' }],
              entrypointCss: [{ path: 'http://localhost:5173/src/main.css' }],
              parameters: {},
              events: {},
            },
          },
          inputSpec: {
            discovered: {
              sdks: [{ rid: SDK_PACKAGE_RID, version: '1.2.3' }],
            },
          },
        },
      };
      const updatedV2 = await WidgetsDevModeSettingsV2.setWidgetSetManifest(
        platform,
        { widgetSetRid: WIDGET_SET_RID, manifest },
        { preview: true },
      );
      assert.equal(updatedV2.status, 'ENABLED');
      assert.ok(updatedV2.snapshot?.snapshotId.startsWith('snapshot-'));
      assert.deepEqual(updatedV2.snapshot?.widgetSetSettings, {
        [WIDGET_SET_RID]: {
          baseHref: 'http://localhost:5173/',
          inputSpec: { sdks: [{ sdkPackageRid: SDK_PACKAGE_RID, sdkVersion: '1.2.3' }] },
          widgetSettings: {
            [KNOWN_WIDGET_ID]: {
              name: 'Metrics Card',
              description: 'Displays deterministic metrics',
              scriptEntrypoints: [{ filePath: 'http://localhost:5173/src/main.js', scriptType: 'MODULE' }],
              stylesheetEntrypoints: [{ filePath: 'http://localhost:5173/src/main.css' }],
            },
          },
        },
      });
      // Content-addressed snapshotId is deterministic across identical submissions
      const updatedV2Again = await WidgetsDevModeSettingsV2.setWidgetSetManifest(
        platform,
        { widgetSetRid: WIDGET_SET_RID, manifest },
        { preview: true },
      );
      assert.equal(updatedV2Again.snapshot?.snapshotId, updatedV2.snapshot?.snapshotId);
      assert.deepEqual(await WidgetsDevModeSettingsV2.enable(platform, { preview: true }), updatedV2);

      // DevModeSettingsV2 errors
      await assert.rejects(
        WidgetsDevModeSettingsV2.enable(platform),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        WidgetsDevModeSettingsV2.setWidgetSetManifest(platform, { widgetSetRid: WIDGET_SET_RID, manifest }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        WidgetsDevModeSettingsV2.setWidgetSetManifest(platform, {
          widgetSetRid: WIDGET_SET_RID,
          manifest: { manifestVersion: '2.0.0', devSettings: {} },
        }, { preview: true }),
        { statusCode: 400, errorName: 'InvalidManifest' },
      );
      await assert.rejects(
        WidgetsDevModeSettingsV2.setWidgetSetManifest(platform, {
          widgetSetRid: MISSING_WIDGET_SET_RID,
          manifest,
        }, { preview: true }),
        { statusCode: 404, errorName: 'WidgetSetNotFound', parameters: { widgetSetRid: MISSING_WIDGET_SET_RID } },
      );

      // =========================================================================
      // 4. Method Validation (405) across all 9 endpoints & Auth (401)
      // =========================================================================
      for (const [method, path] of [
        ['POST', `/api/v2/thirdPartyApplications/${APP_RID}?preview=true`],
        ['GET', `/api/v2/languageModels/anthropic/${ANTHROPIC_MODEL}/messages?preview=true`],
        ['GET', `/api/v2/languageModels/openAi/${OPENAI_MODEL}/embeddings?preview=true`],
        ['POST', `/api/v2/widgets/widgetSets/${WIDGET_SET_RID}?preview=true`],
        ['POST', `/api/v2/widgets/repositories/${REPO_RID}?preview=true`],
        ['GET', '/api/v2/widgets/devModeSettings/enable?preview=true'],
        ['GET', '/api/v2/widgets/devModeSettings/setWidgetSetById?preview=true'],
        ['GET', '/api/v2/widgets/devModeSettingsV2/enable?preview=true'],
        ['GET', '/api/v2/widgets/devModeSettingsV2/setWidgetSetManifest?preview=true'],
      ] as const) {
        const res = await authed(path, { method });
        assert.equal(res.status, 405, `${method} ${path}`);
        assert.equal((await res.json()).errorName, 'MethodNotAllowed');
      }

      for (const [method, path] of [
        ['GET', `/api/v2/thirdPartyApplications/${APP_RID}?preview=true`],
        ['POST', `/api/v2/languageModels/anthropic/${ANTHROPIC_MODEL}/messages?preview=true`],
        ['POST', `/api/v2/languageModels/openAi/${OPENAI_MODEL}/embeddings?preview=true`],
        ['GET', `/api/v2/widgets/widgetSets/${WIDGET_SET_RID}?preview=true`],
        ['POST', '/api/v2/widgets/devModeSettingsV2/enable?preview=true'],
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
      assert.ok(result.calls >= 60, `expected >= 60 calls, got ${result.calls}`);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((entry, i) => assert.equal(entry, reference[i], `request ${i}`));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_PLATFORM_OBSERVED ' + JSON.stringify({
        version,
        suite: 'third_party_apps_lm_widgets',
        calls: result.calls,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
