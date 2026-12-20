// node scripts/osdk/check-interface-keys.mts < fullMetadata.json
import { readFileSync } from 'node:fs';
import { interfaceKeyConflicts } from '../../src/osdk/generate-sdk.mts';

try {
  const metadata = JSON.parse(readFileSync(0, 'utf8'));
  const types = metadata?.interfaceTypes;
  if (!types || typeof types !== 'object' || Array.isArray(types)) throw new Error();
  const conflicts = interfaceKeyConflicts(metadata);
  console.log(JSON.stringify({ interfaces: Object.keys(types).length, conflicts }));
  if (conflicts.length) process.exitCode = 1;
} catch {
  console.error('Expected Ontology fullMetadata JSON with interfaceTypes on stdin.');
  process.exitCode = 2;
}
