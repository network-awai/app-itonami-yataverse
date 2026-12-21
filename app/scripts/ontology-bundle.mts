import {build} from 'esbuild';
import {resolve} from 'node:path';

export function ontologyOptions(app:string) {
  const adapter = resolve(app,'src/ontology-platform.mts');
  return {
    alias:{'node:crypto':adapter,'node:zlib':adapter},
    inject:[adapter],bundle:true,format:'esm',platform:'browser',target:'es2022',
  } as const;
}

export async function bundleOntology(app:string, out:string) {
  await build({...ontologyOptions(app),entryPoints:[resolve(app,'src/organization.mts')],
    external:['./sync.js'],outfile:resolve(out,'organization.js')});
}
