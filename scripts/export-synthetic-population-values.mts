#!/usr/bin/env node
// AWAI-5056 Wave 5: regenerate src/synthetic-population-values.json (the committed
// values export consumed by src/synthetic-population.mts) from the apex SSOT
// (network-awai/network-awai-apex ontology/otehon/synthetic-population/).
//
// Usage: node scripts/export-synthetic-population-values.mts --apex <apex-worktree-path>
// The apex receipt (ontology/evidence/synthetic-population-persist-receipt.json)
// supplies the epoch CID recorded in the export source block; run the apex
// persist-execute first so the epoch exists.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '../src/synthetic-population-values.json');

export async function generateExport(apexRoot: string, epochOverride = ''): Promise<string> {
  const valuesUrl = pathToFileURL(path.join(apexRoot, 'ontology/otehon/synthetic-population/values.mts')).href;
  const ssotUrl = pathToFileURL(path.join(apexRoot, 'ontology/otehon/synthetic-population.mts')).href;
  const receiptPath = path.join(apexRoot, 'ontology/evidence/synthetic-population-persist-receipt.json');
  const valuesMod = await import(valuesUrl) as {
    POPULATED_VALUES: readonly Record<string, unknown>[];
  };
  const ssotMod = await import(ssotUrl) as {
    PUBLIC_INDICATORS: readonly Record<string, unknown>[];
    coverageLedger: () => { totalIndicators: number; populatedIndicators: number; pendingIndicators: number; byDomain: Record<string, { total: number; populated: number; pending: number }> };
  };
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as { epochCid?: string; epoch?: { cid?: string }; urls?: { epoch?: string } };
  const epochCid = epochOverride || receipt.epochCid || receipt.epoch?.cid || ((receipt.urls?.epoch ?? '').split('/').pop() ?? '');
  if (!epochCid) throw Error(`export: no epoch CID in apex receipt ${receiptPath}; run apex persist --mode validate-and-execute first`);
  const populatedIds = new Set(valuesMod.POPULATED_VALUES.map((v) => String(v.indicatorId)));
  const indicators = ssotMod.PUBLIC_INDICATORS.filter((i) => populatedIds.has(String(i.indicatorId)));
  const ledger = ssotMod.coverageLedger();
  const out = {
    schema: 'awai.synthetic-population.values-export/v1',
    source: {
      repo: 'network-awai/network-apex',
      receipt: 'ontology/evidence/synthetic-population-persist-receipt.json',
      epochCid,
      epochUrl: `https://yataverse.com/ipfs/${epochCid}`,
      coverage: {
        totalIndicators: ledger.totalIndicators,
        populatedIndicators: ledger.populatedIndicators,
        pendingIndicators: ledger.pendingIndicators,
        populatedValues: valuesMod.POPULATED_VALUES.length,
        byDomain: ledger.byDomain,
      },
    },
    indicators,
    values: valuesMod.POPULATED_VALUES,
  };
  return `${JSON.stringify(out, null, 2)}\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const apexIdx = process.argv.indexOf('--apex');
  const apexRoot = apexIdx >= 0 ? (process.argv[apexIdx + 1] ?? '') : '';
  if (!apexRoot) { console.error('usage: export-synthetic-population-values.mts --apex <apex-worktree-path>'); process.exit(2); }
  const epochIdx = process.argv.indexOf('--epoch-cid');
  const rendered = await generateExport(apexRoot, epochIdx >= 0 ? (process.argv[epochIdx + 1] ?? '') : '');
  fs.writeFileSync(OUT, rendered);
  console.log(`wrote ${OUT}`);
}
