import { createHash } from 'node:crypto';
import { executionCoordinatorRpc } from '../../src/osdk/remote-function-executions.mts';
import { websiteStateLimit, websiteUnavailable, type WebsiteState, type WebsiteStore } from '../../src/osdk/website-versions.mts';
import { sealedEnvelope } from './foundry-sealed-envelope.mts';

// Each application owns its state, regardless of which authorized caller
// uploaded a version. Keep the encryption key separate from the RPC key.
export function remoteWebsites<S = WebsiteState>(env, fetcher: typeof fetch, widget = false): WebsiteStore<S> {
  const kind = widget ? 'widget' : 'website';
  const prefix = widget ? 'Widget' : 'Website';
  const envelope = sealedEnvelope<S>(widget ? env.FOUNDRY_WIDGET_RELEASE_KEY : env.FOUNDRY_WEBSITE_KEY, {
    type: 'yataverse-' + kind + '-v1', limit: websiteStateLimit, unavailable: prefix + 'StorageUnavailable',
    tooLarge: prefix + 'StorageLimitExceeded',
  });
  const ownerOf = (rid: string) => createHash('sha256').update(kind + '-v1\0' + rid).digest('hex');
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
