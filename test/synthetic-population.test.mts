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

test('values export matches the Wave 2 receipt expectations', () => {
  assert.equal(exp.schema, 'awai.synthetic-population.values-export/v1');
  assert.equal(exp.source.epochCid, SOURCE_EPOCH_CID);
  assert.equal(exp.values.length, 726);
  assert.equal(exp.indicators.length, 100);
  assert.equal(expected.suppressed, 20);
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
  assert.equal(aggregates.length, 726);
  assert.equal(indicators.length, 100);
  const suppressed = aggregates.filter((f) => f.suppressedSmallCell === true);
  assert.equal(suppressed.length, 20);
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
  assert.equal(a.stats.facts, 826);
  const count = executeSql(a, 'SELECT COUNT(*) AS n FROM SyntheticAggregate', {}) as any;
  assert.equal(count.rows[0].n, 726);
  const rids = executeSql(a, 'SELECT COUNT(DISTINCT aggregateRid) AS n FROM SyntheticAggregate', {}) as any;
  assert.equal(rids.rows[0].n, 726);
  const sum = executeSql(a, 'SELECT SUM(value) AS s FROM SyntheticAggregate', {}) as any;
  assert.ok(Math.abs(Number(sum.rows[0].s) - expected.liveSum) <= Math.max(1, Math.abs(expected.liveSum) * 1e-9));
  const series = executeSql(a,
    "SELECT timeBucket, value FROM SyntheticAggregate WHERE indicatorId = 'demo.population-total' AND geoKey = 'JP' AND cohortKey = 'all' ORDER BY timeBucket", {}) as any;
  assert.equal(series.rows.length, 5);
  assert.equal(series.rows[4].timeBucket, '2024');
  assert.equal(Number(series.rows[4].value), 123975371);
});

test('recorded live readback receipt reconciles against this snapshot (Senzai bridge evidence)', () => {
  const receiptPath = path.join(here, '../ontology/synthetic-population/readback-receipt-wave4.json');
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as any;
  assert.equal(receipt.decision, 'reconciled');
  assert.equal(receipt.mode, 'live-endpoint');
  assert.equal(receipt.endpoint, 'https://yataverse.com/ontology/sql');
  assert.equal(receipt.sourceEpochCid, SOURCE_EPOCH_CID);
  assert.equal(receipt.basisCid, buildSyntheticSnapshot(exp).basisCid);
  assert.equal(receipt.readback.aggregates, 726);
  assert.equal(receipt.readback.distinctRids, 726);
  assert.equal(receipt.readback.suppressed, 20);
  assert.ok(receipt.sum.absDiff <= Math.max(1, expected.liveSum * 1e-9));
  assert.equal(receipt.jpPopulationSeries.matchesSource, true);
  assert.equal(receipt.jpPopulationSeries.rows.length, 5);
});
