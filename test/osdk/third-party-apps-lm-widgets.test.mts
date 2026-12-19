import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { startOsdkServer } from '../../src/osdk/server.mts';
import {
  assertThirdPartyAppsLmWidgetsClients,
  PLATFORM_DOMAINS_CATALOG,
  PLATFORM_DOMAINS_MODELS,
} from '../foundry/third-party-apps-lm-widgets.mts';
import { deleteProbe } from './load.mts';

test('ThirdPartyApps + LanguageModels + Widgets (9 ops) contract matches across three official TypeScript clients on Node', async t => {
  await assertThirdPartyAppsLmWidgetsClients(t, async () => {
    const token = randomBytes(32).toString('base64url');
    const server = await startOsdkServer({
      models: [deleteProbe()],
      token,
      seed: false,
      developerReleases: PLATFORM_DOMAINS_CATALOG,
      languageModels: PLATFORM_DOMAINS_MODELS,
    });
    return {
      base: server.url,
      token,
      transport: fetch,
      close: () => server.close(),
    };
  });
});
