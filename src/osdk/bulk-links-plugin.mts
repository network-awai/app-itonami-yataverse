import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Plugin } from 'esbuild';
import { isolateBulkCatalog } from './bulk-links-source.mts';

const filter = /[\\/]build[\\/]((browser|esm)[\\/]__unstable[\\/]ConjureSupport\.js|cjs[\\/]createBulkLinksAsyncIterFactory-[^\\/]+\.cjs)$/;

/** Opt in on builds that bundle @osdk/client from disk. Runs in the build process only. */
export function bulkLinksPlugin(): Plugin {
  return {
    name: 'yataverse-bulk-links',
    setup(build) {
      let matched = false;
      build.onStart(() => { matched = false; });
      build.onLoad({ filter, namespace: 'file' }, async ({ path }) => {
        const cjs = path.endsWith('.cjs');
        const manifest = resolve(path, cjs ? '../../../package.json' : '../../../../package.json');
        const pkg = JSON.parse(await readFile(manifest, 'utf8'));
        if (pkg.name !== '@osdk/client') return;
        const contents = isolateBulkCatalog(await readFile(path, 'utf8'), pkg.version, cjs ? 'cjs' : 'esm');
        if (!contents) throw new Error('Unverified @osdk/client bulk link module: ' + path);
        matched = true;
        return { contents, loader: 'js', watchFiles: [manifest, path] };
      });
      build.onEnd(result => {
        if (!matched && !result.errors.length) {
          return { errors: [{ text: 'No verified @osdk/client bulk link module was bundled' }] };
        }
      });
    },
  };
}
