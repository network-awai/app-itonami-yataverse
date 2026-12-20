// Opt in before loading @osdk/client. Only the two verified Node distribution
// files in these releases share the ontology catalog across MetadataClients.
// The SDK already memoizes the version (including in-flight requests) per
// client. Keep that cache and make the list local to the version lookup.
import { isolateBulkCatalog } from './bulk-links-source.mts';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const esm = '/build/esm/__unstable/ConjureSupport.js';
const cjs = '/build/cjs/createBulkLinksAsyncIterFactory-UPIRI4OE.cjs';

registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    if (!url.startsWith('file:') || loaded.source == null) return loaded;
    const isEsm = url.endsWith(esm) && loaded.format === 'module';
    if (!isEsm && !(url.endsWith(cjs) && loaded.format === 'commonjs')) return loaded;
    let version: string;
    try {
      const manifest = new URL(isEsm ? '../../../package.json' : '../../package.json', url);
      const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
      if (pkg.name !== '@osdk/client') return loaded;
      version = pkg.version;
    } catch {
      return loaded;
    }
    const source = typeof loaded.source === 'string' ? loaded.source : new TextDecoder('utf-8', { ignoreBOM: true }).decode(loaded.source);
    const patched = isolateBulkCatalog(source, version, isEsm ? 'esm' : 'cjs');
    return patched ? { ...loaded, source: patched } : loaded;
  },
});
