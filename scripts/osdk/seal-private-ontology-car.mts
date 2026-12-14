import { readFile, writeFile } from 'node:fs/promises';
import { sealPrivateOntologyCar } from '../../src/osdk/private-ontology-car.mts';
import { FOUNDRY_SNAPSHOT_LIMITS } from '../../src/osdk/snapshot-limits.mts';

const [ontologyRid, input, output] = process.argv.slice(2);
if (!ontologyRid || !input || !output || process.argv.length !== 5) {
  process.stderr.write('Usage: node scripts/osdk/seal-private-ontology-car.mts ONTOLOGY_RID INPUT.car OUTPUT.jwe\n');
  process.exitCode = 2;
} else {
  try {
    const { basisCid, envelope } = await sealPrivateOntologyCar(
      await readFile(input), ontologyRid, process.env.FOUNDRY_PRIVATE_SNAPSHOT_KEY, FOUNDRY_SNAPSHOT_LIMITS,
    );
    await writeFile(output, envelope, { flag: 'wx', mode: 0o600 });
    process.stdout.write(JSON.stringify({ basisCid, storeKey: `foundry-private-ontology-cars/${basisCid}` }) + '\n');
  } catch {
    process.stderr.write('Could not verify and seal the private Ontology CAR. Check the input, key, and output path.\n');
    process.exitCode = 1;
  }
}
