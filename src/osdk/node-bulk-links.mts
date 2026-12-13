// Opt in before loading @osdk/client. Only the two verified Node distribution
// files in these releases share the ontology catalog across MetadataClients.
// The SDK already memoizes the version (including in-flight requests) per
// client. Keep that cache and make the list local to the version lookup.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const esm = '/build/esm/__unstable/ConjureSupport.js';
const cjs = '/build/cjs/createBulkLinksAsyncIterFactory-UPIRI4OE.cjs';
const releases = new Set(['2.95.0', '2.96.0', '2.105.0']);

registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    if (!url.startsWith('file:') || loaded.source == null) return loaded;
    const isEsm = url.endsWith(esm) && loaded.format === 'module';
    if (!isEsm && !(url.endsWith(cjs) && loaded.format === 'commonjs')) return loaded;
    try {
      const manifest = new URL(isEsm ? '../../../package.json' : '../../package.json', url);
      const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
      if (pkg.name !== '@osdk/client' || !releases.has(pkg.version)) return loaded;
    } catch {
      return loaded;
    }
    const expected = isEsm
      ? 'c9f85ce8642fcb472a4d574ddaa1e946cd00ed022cbdea87e7bcdb92b6ee4734'
      : 'ecb4081744ab78cda6da55eae50e650893db7e4e79ce3d2261b403ba6f59db10';
    const source = typeof loaded.source === 'string' ? loaded.source : new TextDecoder('utf-8', { ignoreBOM: true }).decode(loaded.source);
    if (createHash('sha256').update(source).digest('hex') !== expected) return loaded;
    return {
      ...loaded,
      source: source.replace('cachedAllOntologies ??=', 'const cachedAllOntologies ='),
    };
  },
});
