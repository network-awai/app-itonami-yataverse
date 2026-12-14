import { createRequire } from 'node:module';
import { createClient } from 'osdk-client-2105';
import { createMediaFromReference } from 'osdk-client-2105/internal';

const require = createRequire(import.meta.url);
const fromClient = createRequire(require.resolve('osdk-client-2105'));
const { transformAndWait } = fromClient('@osdk/api/unstable') as typeof import('@osdk/api/unstable');

export const MediaSets = fromClient('@osdk/foundry.mediasets').MediaSets as {
  get(client: unknown, set: string, options?: { preview?: boolean }): Promise<unknown>;
  tile(client: unknown, set: string, item: string, z: number, x: number, y: number,
    options?: { preview?: boolean }, headers?: { ReadToken?: string }): Promise<Response>;
  tileJson(client: unknown, set: string, item: string, options?: { preview?: boolean }, headers?: { ReadToken?: string }): Promise<Response>;
  calculate(client: unknown, set: string, item: string, options?: { preview?: boolean }, headers?: { ReadToken?: string }):
    Promise<{ type: 'successful' | 'pending' | 'failed' }>;
  retrieve(client: unknown, set: string, item: string, options?: { preview?: boolean }, headers?: { ReadToken?: string }): Promise<Response>;
  register(client: unknown, set: string, body: { physicalItemName: string; mediaItemPath?: string },
    options?: { branchName?: string; viewRid?: string; transactionId?: string; preview?: boolean }):
    Promise<{ mediaItemRid: string; mediaType: string }>;
  metadata(client: unknown, set: string, item: string, headers?: { ReadToken?: string }): Promise<{
    type: string; format?: string; dimensions?: { width: number; height: number }; sizeBytesLong: string;
  }>;
  clear(client: unknown, set: string, options: {
    mediaItemPath: string; branchName?: string; branchRid?: string; viewRid?: string; transactionId?: string; preview?: boolean;
  }): Promise<void>;
  create(client: unknown, set: string, options?: { branchName?: string; preview?: boolean }): Promise<string>;
  upload(client: unknown, set: string, data: Blob, options?: {
    branchName?: string; branchRid?: string; viewRid?: string; transactionId?: string; mediaItemPath?: string;
    mediaItemRid?: string; preview?: boolean;
  }): Promise<{ mediaItemRid: string; mediaSetViewRid: string }>;
  commit(client: unknown, set: string, transaction: string, options?: { preview?: boolean }): Promise<void>;
  abort(client: unknown, set: string, transaction: string, options?: { preview?: boolean }): Promise<void>;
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
