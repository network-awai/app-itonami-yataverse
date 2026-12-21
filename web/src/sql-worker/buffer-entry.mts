// AWAI-4640: ensure the `buffer` polyfill is bundled (not a bare specifier)
// and installed on globalThis before any engine module reads Buffer.
// Imported first by both the viewer main entry and the SQL worker entry;
// esbuild emits it inline, so no `import ... from 'buffer'` survives.
import { Buffer } from 'buffer';
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
export { Buffer };
