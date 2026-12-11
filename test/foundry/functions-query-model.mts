import type { QueryFunction } from '../../src/osdk/async-query.mts';

export const globalName = 'globalPrice';
export const globalRid = 'ri.function-registry.main.function.global-price';
export const deferredName = 'deferredPrice';
export const deferredRid = 'ri.function-registry.main.function.deferred-price';
export const scopedName = 'scopedPrice';
export const scopedRid = 'ri.function-registry.main.function.scoped-price';
export const rangedHostedName = 'rangedHostedPrice';
export const sqlName = 'publishedPriceQuery';
export const sqlRid = 'ri.function-registry.main.function.published-price-query';
export const branchRid = 'ri.branch..branch.function-prices';
export const foreignBranchRid = 'ri.branch..branch.foreign-only';
export const sqlPriceFunction = { apiName: sqlName, rid: sqlRid, sql: 'SELECT 5 AS price' };
export const preview = { preview: true } as const;

export function priceFunctions(ontology: string, canceled = () => {}): QueryFunction[] {
  const metadata = {
    apiName: globalName,
    rid: globalRid,
    parameters: { price: { dataType: { type: 'integer' }, required: true } },
    output: { type: 'integer' },
  };
  const ranged = { ...metadata, apiName: rangedHostedName, rid: 'ri.function-registry.main.function.ranged-hosted-price', ontology };
  return [
    { ...ranged, version: '1.2.0', publishedAt: '2026-01-01T00:00:00Z', execute: () => 12 },
    { ...ranged, version: '1.10.0', publishedAt: '2026-02-01T00:00:00Z', execute: () => 110 },
    { ...ranged, version: '2.0.0', publishedAt: '2026-03-01T00:00:00Z', execute: () => 200 },
    { ...ranged, version: '2.0.0-beta.1', publishedAt: '2026-04-01T00:00:00Z', execute: () => 199 },
    { ...ranged, version: '1.20.0', branch: branchRid, execute: () => 120 },
    { ...ranged, version: 'legacy-release', publishedAt: '2026-01-01T00:00:00Z', execute: () => 1 },
    { ...ranged, apiName: 'foreignScopedPrice', rid: 'ri.function-registry.main.function.foreign-price',
      version: '1.0.0', ontology: 'ri.ontology.main.ontology.ffffffff-ffff-ffff-ffff-ffffffffffff', execute: () => 999 },
    { ...ranged, apiName: 'foreignScopedPrice', rid: 'ri.function-registry.main.function.foreign-price',
      version: '1.0.0', branch: foreignBranchRid, ontology: 'ri.ontology.main.ontology.ffffffff-ffff-ffff-ffff-ffffffffffff', execute: () => 999 },
    { ...metadata, version: '1.2.0', publishedAt: '2026-01-01T00:00:00Z', execute: ({ price }) => Number(price) + 2 },
    { ...metadata, version: '1.10.0', publishedAt: '2026-02-01T00:00:00Z', execute: ({ price }) => Number(price) + 10 },
    { ...metadata, version: '2.0.0-beta', publishedAt: '2026-03-01T00:00:00Z', execute: ({ price }) => Number(price) + 20 },
    { ...metadata, version: '3.0.0', branch: branchRid, execute: ({ price }) => Number(price) + 30 },
    {
      ...metadata, version: '1.0.0', apiName: deferredName, rid: deferredRid,
      async execute({ price }, signal) {
        if (price === -1) throw new Error('private function error');
        await new Promise<void>(resolve => {
          const onAbort = () => {
            clearTimeout(timer);
            canceled();
            resolve();
          };
          const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          }, price === -2 ? 5_000 : 500);
          signal.addEventListener('abort', onAbort, { once: true });
        });
        return Number(price) * 2;
      },
    },
    { ...metadata, version: '1.0.0', apiName: scopedName, rid: scopedRid, ontology, execute: ({ price }) => price },
  ];
}
