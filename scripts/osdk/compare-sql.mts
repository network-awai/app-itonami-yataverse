// pnpm --silent osdk:compare-sql                         local snapshot (JSON)
// pnpm --silent osdk:compare-sql --reference report.json offline replay
// pnpm --silent osdk:compare-sql --foundry               explicitly authorized synthetic tenant only
// --foundry uses FOUNDRY_BASE_URL, FOUNDRY_ONTOLOGY_RID and FOUNDRY_TOKEN.
// Only fixed, data-independent SELECTs. No credentials are needed for replay.
import { readFileSync } from 'node:fs';
import { compareSql, IncompleteSqlComparison, localSqlCases, referenceSqlCases } from './sql-comparison.mts';

async function main(args: string[]) {
  const live = args.length === 1 && args[0] === '--foundry';
  const offline = args.length === 2 && args[0] === '--reference' && args[1];
  if (args.length && !live && !offline) throw Error('Invalid options');
  const local = await localSqlCases();
  if (!args.length) {
    console.log(JSON.stringify({ source: 'local', foundryComparison: 'unverified', data: local }));
    return;
  }
  const data = live ? await referenceSqlCases(process.env) : JSON.parse(readFileSync(args[1], 'utf8')).data;
  const results = compareSql(local, data);
  const differences = results.filter(r => r.different.length);
  console.log(JSON.stringify({
    source: live ? 'configured' : 'offline',
    foundryComparison: live ? (differences.length ? 'different' : 'matched-samples') : 'unverified',
    cases: local.length, match: local.length - differences.length, differences,
    // Only emit snapshots produced here, never echo a supplied reference.
    ...(live ? { data } : {}),
  }));
  if (differences.length) process.exitCode = 1;
}

main(process.argv.slice(2)).catch(error => {
  console.error(JSON.stringify({ foundryComparison: 'incomplete',
    ...(error instanceof IncompleteSqlComparison ? { id: error.id, status: error.status } : {}) }));
  process.exitCode = 1;
});
