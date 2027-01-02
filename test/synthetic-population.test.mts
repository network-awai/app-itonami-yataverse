// AWAI-5056 Wave 3: synthetic-population schema registration, fact building with
// small-cell suppression, deterministic snapshot, local Ontology SQL reconciliation,
// and the recorded live readback receipt (Senzai bridge consumption evidence).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeSql } from '../src/ontology-sql.mts';
import {
  buildFacts, buildSyntheticSnapshot, expectedReconciliation, loadValuesExport,
  SOURCE_EPOCH_CID, horizonOf,
} from '../src/synthetic-population.mts';

const here = path.dirname(fileURLToPath(import.meta.url));
const exp = loadValuesExport();
const expected = expectedReconciliation(exp);

test('values export matches the Wave 5 epoch expectations', () => {
  assert.equal(exp.schema, 'awai.synthetic-population.values-export/v1');
  assert.equal(exp.source.epochCid, SOURCE_EPOCH_CID);
  assert.equal(exp.values.length, 3536);
  assert.equal(exp.indicators.length, 100);
  assert.equal(expected.suppressed, 67);
  for (const v of exp.values) {
    assert.ok(v.primarySourceUrl.startsWith('https://'), `${v.indicatorId} source must be HTTPS`);
    assert.ok(v.licenseClass.length > 0 && v.retrievedAt.length > 0);
    assert.ok(/^sp-agg-[0-9a-f]{32}$/.test(v.aggregateRid), `rid shape: ${v.aggregateRid}`);
  }
});

test('facts carry aggregates only: no individual-level fields, suppression preserved', () => {
  const facts = buildFacts(exp);
  const aggregates = facts.filter((f) => f.id.startsWith('SyntheticAggregate:'));
  const indicators = facts.filter((f) => f.id.startsWith('PublicIndicator:'));
  assert.equal(aggregates.length, exp.values.length);
  assert.equal(indicators.length, 100);
  const suppressed = aggregates.filter((f) => f.suppressedSmallCell === true);
  assert.equal(suppressed.length, expected.suppressed);
  for (const f of suppressed) assert.equal(f.value, null, `${f.id} suppressed value must be null`);
  const forbiddenKeys = Object.keys(aggregates[0]!).filter((k) => /person|individual|userId|email|name$/i.test(k) && k !== 'primarySourceName');
  assert.deepEqual(forbiddenKeys.filter((k) => k !== 'nameJa' && k !== 'nameEn'), []);
  for (const f of aggregates) {
    assert.equal(f.horizon, horizonOf(String(f.timeBucket)));
    assert.ok(String(f.primarySourceUrl).startsWith('https://'));
  }
});

test('snapshot is deterministic and SQL reconciles locally', () => {
  const a = buildSyntheticSnapshot(exp);
  const b = buildSyntheticSnapshot(exp);
  assert.equal(a.basisCid, b.basisCid, 'same export must pin the same basis CID');
  assert.equal(a.stats.facts, exp.values.length + exp.indicators.length);
  const count = executeSql(a, 'SELECT COUNT(*) AS n FROM SyntheticAggregate', {}) as any;
  assert.equal(count.rows[0].n, exp.values.length);
  const rids = executeSql(a, 'SELECT COUNT(DISTINCT aggregateRid) AS n FROM SyntheticAggregate', {}) as any;
  assert.equal(rids.rows[0].n, exp.values.length);
  const sum = executeSql(a, 'SELECT SUM(value) AS s FROM SyntheticAggregate', {}) as any;
  assert.ok(Math.abs(Number(sum.rows[0].s) - expected.liveSum) <= Math.max(1, Math.abs(expected.liveSum) * 1e-9));
  const series = executeSql(a,
    "SELECT timeBucket, value FROM SyntheticAggregate WHERE indicatorId = 'demo.population-total' AND geoKey = 'JP' AND cohortKey = 'all' ORDER BY timeBucket", {}) as any;
  assert.equal(series.rows.length, 5);
  assert.equal(series.rows[4].timeBucket, '2024');
  assert.equal(Number(series.rows[4].value), 123975371);
});

test('recorded Wave 5 live readback receipt reconciles per shard and per level (Senzai bridge evidence)', () => {
  const receiptPath = path.join(here, '../ontology/synthetic-population/readback-receipt-wave5.json');
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as any;
  assert.equal(receipt.decision, 'reconciled');
  assert.equal(receipt.sourceEpochCid, SOURCE_EPOCH_CID);
  assert.equal(receipt.shards.length, 6);
  for (const shard of receipt.shards) assert.equal(shard.decision, 'reconciled', `shard ${shard.shard}`);
  assert.equal(receipt.totals.values, exp.values.length);
  assert.equal(receipt.totals.distinctRids, exp.values.length);
  assert.equal(receipt.totals.suppressed, expected.suppressed);
  assert.equal(receipt.totals.indicators, exp.indicators.length);
  const levels = receipt.perLevelLiveUnions_demoPopulationTotal;
  assert.equal(levels.municipality.rows, 1718);
  assert.equal(levels['prefecture-state'].rows, 94);
  // Municipality live union equals the 2020 prefecture census sum computed from the export.
  const pref2020Sum = exp.values
    .filter((v) => v.indicatorId === 'demo.population-total' && v.geoGranularity === 'prefecture-state' && v.timeBucket === '2020')
    .reduce((acc, v) => acc + v.value, 0);
  assert.equal(levels.municipality.sum, pref2020Sum);
  assert.equal(levels['building-grid'].rows, 420);
});
