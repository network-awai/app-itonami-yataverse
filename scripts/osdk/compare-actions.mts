// pnpm osdk:compare-actions                      local smoke, no remote call
// pnpm osdk:compare-actions --reference file.json  offline {data: [...]} from the same inputs
// pnpm osdk:compare-actions --foundry           explicitly authorized synthetic ontology only
// Configure FOUNDRY_BASE_URL, FOUNDRY_ONTOLOGY_RID and FOUNDRY_TOKEN for --foundry only.
// Compare ActionType.parameters and response.validation, excluding generated operation IDs.
import { readFileSync } from 'node:fs';
import { compare, localCases, referenceCases } from './action-comparison.mts';

async function main(args: string[]) {
  const live = args.length === 1 && args[0] === '--foundry';
  const offline = args.length === 2 && args[0] === '--reference' && args[1];
  if (args.length && !live && !offline) throw Error('Invalid options');
  const local = await localCases();
  if (!args.length) {
    console.log(JSON.stringify({ source: 'local', cases: local.length, foundryComparison: 'unverified' }));
    return;
  }
  const reference = live ? await referenceCases(process.env) : JSON.parse(readFileSync(args[1], 'utf8')).data;
  // Fail closed after a service error. Do not send further requests or count unrun cases as matches.
  if (live && reference.length < local.length) {
    const last = reference.at(-1);
    console.log(JSON.stringify({ source: 'configured', attempted: reference.length,
      status: last.status ?? null, edits: 'edits' in last, foundryComparison: 'incomplete' }));
    process.exitCode = 1;
    return;
  }
  const results = compare(local, reference);
  const match = results.filter(r => r.result === 'match').length;
  console.log(JSON.stringify({ source: live ? 'configured' : 'offline', match, cases: local.length,
    foundryComparison: live ? (match === local.length ? 'matched-samples' : 'failed') : 'unverified',
    results }, null, 2));
  if (match !== local.length) process.exitCode = 1;
}

main(process.argv.slice(2)).catch(() => {
  console.error('Cannot compare actions. Check options, local fixtures, reference inputs and configuration.');
  process.exitCode = 1;
});
