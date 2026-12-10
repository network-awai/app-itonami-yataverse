import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { qualityEvidenceFiles } from './experience-quality.mts';

const directory = process.argv[2];
if (!directory) {
  console.error('Usage: node check-quality-evidence.mts <VM evidence directory>');
  process.exit(2);
}

for (const [name, expected] of Object.entries(qualityEvidenceFiles)) {
  try {
    const actual = createHash('sha256').update(await readFile(join(directory, name))).digest('hex');
    if (actual !== expected) throw new Error('SHA-256 mismatch');
    console.log(`OK ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
