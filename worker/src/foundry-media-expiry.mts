import { workerMediaUploads, type MediaExpiryIndex } from './foundry-media-uploads.mts';

type ExpiryBucket = NonNullable<Parameters<typeof workerMediaUploads>[0]> & {
  put(key: string, data: string): Promise<unknown>;
  list(options: { prefix: string; limit: number }): Promise<{ objects: { key: string }[] }>;
  delete(key: string): Promise<void>;
};

// These keys are hints only. Cleanup always re-opens the authenticated record
// and competes with link protection on the same ETag before dropping any bytes.
export function mediaExpiryIndex(bucket: ExpiryBucket | undefined, ontology: string): MediaExpiryIndex | undefined {
  if (!bucket) return;
  const prefix = 'media/deadlines/' + ontology.split('.').at(-1) + '/';
  const marker = (id: string, until: number) => prefix + String(until).padStart(16, '0') + '/' + id;
  return {
    async track(id, until) {
      await bucket.put(marker(id, until), '');
    },
    async due(now) {
      const { objects } = await bucket.list({ prefix, limit: 32 });
      const entries: { id: string; until: number }[] = [];
      for (const { key } of objects) {
        const date = key.slice(prefix.length, prefix.length + 16);
        const until = Number(date);
        if (!/^\d{16}$/.test(date) || until > now) continue;
        const id = key.slice(prefix.length + 17);
        if (marker(id, until) === key) entries.push({ id, until });
      }
      return entries;
    },
    async forget(id, until) { await bucket.delete(marker(id, until)); },
  };
}

export async function sweepMediaUploads(env: {
  FOUNDRY_ONTOLOGY_RID?: string;
  FOUNDRY_MEDIA_UPLOADS?: ExpiryBucket;
  FOUNDRY_MEDIA_UPLOAD_KEY?: string;
}, now = () => new Date()) {
  const { FOUNDRY_ONTOLOGY_RID: ontologyRid, FOUNDRY_MEDIA_UPLOADS: bucket, FOUNDRY_MEDIA_UPLOAD_KEY: key } = env;
  if (!ontologyRid || !bucket || !key) return;
  await workerMediaUploads(bucket, key, { ontologyRid, subject: '' }, now, mediaExpiryIndex(bucket, ontologyRid)).sweep();
}
