// Arm D export (AWAI-4320, item 839). Confirmation tooling, not an Arm D input.
//
//   pnpm run armd:client-runtime:export            # write osdk-ir.json and eval-ir.v1.json
//   pnpm run armd:client-runtime:export -- --check # exit 1 when either export is stale
//
// osdk-ir.json is @osdk/maker's IR for ontology.mts (objects and action predicates); eval-ir.v1.json
// is the evaluation IR in eval-ir.v1.mts. Both are machine-readable Arm D inputs.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defineOntology } from '@osdk/maker';
import { evalIr } from './eval-ir.v1.mts';

const here = path.dirname(fileURLToPath(import.meta.url));
const check = process.argv.includes('--check');

export async function compileOntology() {
  const ir = await defineOntology(evalIr.ontology.namespace, async () => {
    await import(pathToFileURL(path.join(here, evalIr.ontology.file)).href);
  }, undefined, undefined, false, undefined, undefined, 'armd-client-runtime-v1');
  return { objectTypes: ir.ontology.objectTypes, actionTypes: ir.ontology.actionTypes };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outputs = {
    'osdk-ir.json': `${JSON.stringify(await compileOntology(), null, 2)}\n`,
    'eval-ir.v1.json': `${JSON.stringify(evalIr, null, 2)}\n`,
  };
  let stale = false;
  for (const [name, text] of Object.entries(outputs)) {
    const file = path.join(here, name);
    if (check) {
      let current = '';
      try { current = readFileSync(file, 'utf8'); } catch { /* missing */ }
      if (current !== text) { console.error(`${name} is stale; run pnpm run armd:client-runtime:export`); stale = true; }
    } else {
      writeFileSync(file, text);
      console.log(`wrote ${name}`);
    }
  }
  if (check && !stale) console.log('osdk-ir.json and eval-ir.v1.json match their sources');
  process.exit(stale ? 1 : 0);
}
