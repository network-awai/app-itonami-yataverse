import { createRequire } from 'node:module';
import { createClient } from 'osdk-client-2105';
import { createMediaFromReference } from 'osdk-client-2105/internal';

const require = createRequire(import.meta.url);
const fromClient = createRequire(require.resolve('osdk-client-2105'));
const { transformAndWait } = fromClient('@osdk/api/unstable') as typeof import('@osdk/api/unstable');

export const MediaSets = fromClient('@osdk/foundry.mediasets').MediaSets as {
  get(client: unknown, set: string, options?: { preview?: boolean }): Promise<unknown>;
  reference(client: unknown, set: string, item: string, options?: { preview?: boolean }, headers?: { ReadToken: string }): Promise<unknown>;
  getRidByPath(client: unknown, set: string, options: {
    preview?: boolean; mediaItemPath: string; branchName?: string; branchRid?: string; viewRid?: string;
  }): Promise<{ mediaItemRid?: string }>;
  readOriginal(client: unknown, set: string, item: string, headers?: { ReadToken: string }): Promise<Response>;
};

export const { readOriginal } = MediaSets;

export const directClients = [
  { name: 'OSDK 2.105.0 ESM', createClient, createMediaFromReference, transformAndWait },
  {
    name: 'OSDK 2.105.0 CommonJS',
    createClient: (require('osdk-client-2105') as typeof import('osdk-client-2105')).createClient,
    createMediaFromReference: (require('osdk-client-2105/internal') as typeof import('osdk-client-2105/internal')).createMediaFromReference,
    transformAndWait,
  },
] as const;
