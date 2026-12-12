import { StoreError } from '../../src/osdk/store.mts';
import { sealedEnvelope } from './foundry-sealed-envelope.mts';

type Bucket = {
  get(key: string): Promise<{ etag: string; size: number; body: ReadableStream<Uint8Array> } | null>;
  put(key: string, value: string, options: { onlyIf: { etagMatches: string } | { etagDoesNotMatch: string } }): Promise<unknown>;
};

export function sealedR2<T>(
  bucket: Bucket | undefined, encodedKey: unknown,
  options: { prefix: string; type: string; limit: number; unavailable: string; tooLarge: string },
) {
  const unavailable = () => new StoreError(503, 'UNAVAILABLE', options.unavailable);
  if (!bucket) throw unavailable();
  const envelope = sealedEnvelope<T>(encodedKey, options);

  return {
    async get(id: string) {
      try {
        const data = await bucket.get(options.prefix + id);
        if (!data) return undefined;
        if (data.size > options.limit * 2) {
          await data.body.cancel();
          throw unavailable();
        }
        const value = await envelope.decode(id, await new Response(data.body).text());
        return { value, etag: data.etag };
      } catch {
        throw unavailable();
      }
    },
    async save(id: string, value: T, previousEtag?: string) {
      const encoded = await envelope.encode(id, value);
      try {
        return Boolean(await bucket.put(options.prefix + id, encoded, {
          onlyIf: previousEtag === undefined ? { etagDoesNotMatch: '*' } : { etagMatches: previousEtag },
        }));
      } catch {
        throw unavailable();
      }
    },
  };
}
