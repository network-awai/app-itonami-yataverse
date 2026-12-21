import { deflateRawSyncBrowser, inflateRawSyncBrowser } from './browser-compat.mjs';
export const deflateRawSync = (bytes, opts) => deflateRawSyncBrowser(bytes);
export const inflateRawSync = (bytes, opts) => inflateRawSyncBrowser(bytes, opts && opts.maxOutputLength);
export const constants = { Z_SYNC_FLUSH: 2 };
export function createZstdDecompress() { throw new Error('zstd not available in browser worker'); }
