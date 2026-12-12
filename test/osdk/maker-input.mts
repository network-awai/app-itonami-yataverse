import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Generate real IR with the repository's pinned Maker in an isolated process.
export function makerInput(fixture = 'conditional-action') {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const parent = join(root, '.agent-output');
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, 'conditional-action-'));
  try {
    const entry = join(dir, 'ontology.mts');
    const output = join(dir, 'ontology.ir.json');
    copyFileSync(new URL('./fixtures/' + fixture + '/ontology.mts', import.meta.url), entry);
    const env = { ...process.env };
    delete env.FOUNDRY_TOKEN;
    execFileSync(process.execPath, [join(root, 'scripts/osdk/compile-ontologies.mts'), '--child', entry, output],
      { cwd: dir, env });
    return JSON.parse(readFileSync(output, 'utf8'));
  } finally { rmSync(dir, { recursive: true }); }
}
