import { createHash } from 'node:crypto';
import { executionCoordinatorRpc } from '../../src/osdk/remote-function-executions.mts';
import { websiteStateLimit, websiteUnavailable, type WebsiteState, type WebsiteStore } from '../../src/osdk/website-versions.mts';
import { sealedEnvelope } from './foundry-sealed-envelope.mts';

// Each application owns its state, regardless of which authorized caller
// uploaded a version. Keep the encryption key separate from the RPC key.
export function remoteWebsites(env, fetcher: typeof fetch): WebsiteStore {
  const envelope = sealedEnvelope<WebsiteState>(env.FOUNDRY_WEBSITE_KEY, {
    type: 'yataverse-website-v1', limit: websiteStateLimit, unavailable: 'WebsiteStorageUnavailable',
    tooLarge: 'WebsiteStorageLimitExceeded',
  });
  const ownerOf = (rid: string) => createHash('sha256').update('website-v1\0' + rid).digest('hex');
  async function rpc<T>(operation: string, body: { owner: string; [field: string]: unknown }) {
    try {
      const call = executionCoordinatorRpc(env.FOUNDRY_EXECUTION_COORDINATOR_URL,
        env.FOUNDRY_EXECUTION_COORDINATOR_KEY, fetcher, 'website-revisions');
      return await call<T>(operation, body);
    } catch { throw websiteUnavailable(); }
  }
  return {
    async get(id) {
      const owner = ownerOf(id);
      const row = await rpc<{ revision: string; envelope: string } | null>('get', { owner });
      if (row === null) return;
      if (typeof row?.revision !== 'string' || typeof row.envelope !== 'string') throw websiteUnavailable();
      return { revision: row.revision, state: await envelope.decode(owner, row.envelope) };
    },
    async save(id, revision, state) {
      const owner = ownerOf(id);
      const saved = await rpc<{ saved: boolean }>('save', {
        owner, revision, envelope: await envelope.encode(owner, state),
      });
      if (typeof saved?.saved !== 'boolean') throw websiteUnavailable();
      return saved.saved;
    },
  };
}
