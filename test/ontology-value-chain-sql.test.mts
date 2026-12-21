import test from 'node:test';
import assert from 'node:assert/strict';
import { executeSql, SqlError } from '../src/ontology-sql.mts';
import {
  buildValueChainSnapshot, VALUE_CHAIN_DATA, VALUE_CHAIN_QUERIES, VALUE_CHAIN_SCHEMA,
  VALUE_CHAIN_SOURCES, VALUE_CHAIN_TABLES, runValueChainQuery, valueChainAllowedSources,
  valueChainConnectorId,
} from '../ontology/value-chain/value-chain-sql.mts';

const snap = buildValueChainSnapshot();
const ALL_SOURCES = valueChainAllowedSources();

test('value-chain snapshot: deterministic normalised $100 dataset with provenance separation', () => {
  assert.equal(VALUE_CHAIN_SCHEMA, 'awai.value-chain-supply-chain.osdk.v1');
  assert.equal(VALUE_CHAIN_DATA.length, 6);
  for (const d of VALUE_CHAIN_DATA) {
    assert.equal(d.creatorUsd + d.cocreatorUsd + d.platformUsd + d.tollUsd + d.wasteUsd, 100.0);
  }
  const byChain = new Map(VALUE_CHAIN_DATA.map((d) => [d.chainId, d]));
  assert.equal(byChain.get('awai-app')!.creatorUsd + byChain.get('awai-app')!.cocreatorUsd, 95.0);
  assert.equal(byChain.get('awai-animeka')!.creatorUsd + byChain.get('awai-animeka')!.cocreatorUsd, 94.0);
  // Same bundle built twice is byte-stable at the basis level.
  assert.equal(buildValueChainSnapshot().basisCid, snap.basisCid);
  // Connector ids are table-scoped so allowedSources can admit one provenance class.
  assert.ok(valueChainConnectorId('observed', 'SupplyChainBenchmark').startsWith(VALUE_CHAIN_SOURCES.observed + '.'));
  assert.equal(valueChainAllowedSources(['observed']).length, VALUE_CHAIN_TABLES.length);
});

test('value-chain-capture-rollup: exact participant capture and leakage through executeSql', () => {
  const res = runValueChainQuery(snap, 'captureRollup', executeSql, { allowedSources: ALL_SOURCES });
  assert.equal(res.readOnly, true);
  assert.equal(res.rowCount, 6);
  const byChain = new Map(res.rows.map((r) => [r.chainId as string, r]));
  assert.equal(byChain.get('awai-app')!.participantCapturePct, 95.0);
  assert.equal(byChain.get('awai-animeka')!.participantCapturePct, 94.0);
  assert.equal(byChain.get('youtube-ads')!.participantCapturePct, 55.0);
  assert.equal(byChain.get('youtube-ios')!.participantCapturePct, 49.0);
  assert.equal(byChain.get('openweb-ana')!.participantCapturePct, 36.0);
  assert.equal(byChain.get('roblox-devex')!.participantCapturePct, 22.1);
  assert.equal(byChain.get('roblox-devex')!.leakageUsd, 77.9);
  assert.equal(byChain.get('openweb-ana')!.leakageUsd, 64.0);
  assert.equal(byChain.get('youtube-ios')!.leakageUsd, 51.0);
  assert.equal(byChain.get('youtube-ads')!.leakageUsd, 45.0);
  assert.equal(byChain.get('awai-app')!.monitoringCostViable, true);
  assert.equal(byChain.get('roblox-devex')!.monitoringCostViable, false);
  assert.equal(byChain.get('roblox-devex')!.guardrailStatus, 'external_baseline');
  assert.equal(byChain.get('awai-app')!.guardrailStatus, 'accepted');
  for (const row of res.rows) assert.equal(row.dataEqualsAuthority, false);
});

test('value-chain-capture-rollup: chain_filter variants (all / observed / assumed_design)', () => {
  const all = runValueChainQuery(snap, 'captureRollup', executeSql, { allowedSources: ALL_SOURCES, chainFilter: 'all' });
  assert.equal(all.rowCount, 6);
  const observed = runValueChainQuery(snap, 'captureRollup', executeSql, { allowedSources: ALL_SOURCES, chainFilter: 'observed' });
  assert.equal(observed.rowCount, 4);
  assert.ok(observed.rows.every((r) => r.provenanceKind === 'observed'));
  const assumed = runValueChainQuery(snap, 'captureRollup', executeSql, { allowedSources: ALL_SOURCES, chainFilter: 'assumed_design' });
  assert.equal(assumed.rowCount, 2);
  assert.ok(assumed.rows.every((r) => r.provenanceKind === 'assumed_design'));
  // Unknown filter fails closed to zero rows, never to all rows.
  const none = runValueChainQuery(snap, 'captureRollup', executeSql, { allowedSources: ALL_SOURCES, chainFilter: 'unknown-kind' });
  assert.equal(none.rowCount, 0);
});

test('value-chain-multi-hop-tolls: HAVING threshold extracts the four multi-hop chains', () => {
  const res = runValueChainQuery(snap, 'multiHopTolls', executeSql, { allowedSources: ALL_SOURCES });
  assert.equal(res.rowCount, 4);
  assert.deepEqual(res.rows.map((r) => r.chainId), ['roblox-devex', 'openweb-ana', 'youtube-ios', 'youtube-ads']);
  assert.deepEqual(res.rows.map((r) => r.totalLeakageUsd), [77.9, 64.0, 51.0, 45.0]);
  const roblox = res.rows[0]!;
  assert.equal(roblox.platformUsd, 52.9);
  assert.equal(roblox.tollUsd, 25.0);
  assert.equal(roblox.maxHopCount, 2);
  assert.equal(roblox.provenanceLeakageUsd, 237.9);
  for (const row of res.rows) assert.equal(row.dataEqualsAuthority, false);
  assert.ok(res.rows.every((r) => typeof r.chainLabel === 'string' && (r.chainLabel as string).length > 0));
});

test('value-chain-guardrail-join: JOIN returns guardrail fields with dataEqualsAuthority false', () => {
  const res = runValueChainQuery(snap, 'guardrailJoin', executeSql, { allowedSources: ALL_SOURCES });
  assert.equal(res.rowCount, 6);
  for (const row of res.rows) {
    assert.equal(row.dataEqualsAuthority, false);
    assert.equal(typeof row.strategyId, 'string');
    assert.ok(['accepted', 'external_baseline'].includes(row.guardrailStatus as string));
    assert.equal(typeof row.monitorCost, 'number');
    assert.equal(typeof row.homophilyDiscount, 'number');
    assert.equal(typeof row.outcomeAlignedShareFraction, 'number');
    assert.equal(typeof row.reliefPoolUsd, 'number');
  }
  const accepted = res.rows.filter((r) => r.guardrailStatus === 'accepted');
  assert.equal(accepted.length, 2);
  assert.ok(accepted.every((r) => r.homophilyDiscount === 0.5 && r.monitoringCostViable === true && r.lockIn === 'NONE' && r.reliefPoolUsd === 3.0));
  assert.equal(accepted.reduce((s, r) => s + (r.reliefPoolUsd as number), 0), 6.0);
  const filtered = runValueChainQuery(snap, 'guardrailJoin', executeSql, { allowedSources: ALL_SOURCES, chainFilter: 'accepted' });
  assert.equal(filtered.rowCount, 2);
});

test('value-chain SQL: fail-closed visibility with allowedSources [] returns zero rows everywhere', () => {
  for (const table of VALUE_CHAIN_TABLES) {
    const res = executeSql(snap, 'SELECT * FROM ' + table, { allowedSources: [] });
    assert.equal(res.rowCount, 0, table);
  }
  for (const queryId of ['captureRollup', 'multiHopTolls', 'guardrailJoin'] as const) {
    const res = runValueChainQuery(snap, queryId, executeSql, { allowedSources: [] });
    assert.equal(res.rowCount, 0, queryId);
  }
  // Provenance-scoped admission: observed connectors alone hide assumed-design rows.
  const observedOnly = executeSql(snap, 'SELECT chainId, provenanceKind FROM SupplyChainBenchmark ORDER BY chainId ASC', { allowedSources: valueChainAllowedSources(['observed']) });
  assert.equal(observedOnly.rowCount, 4);
  assert.ok(observedOnly.rows.every((r) => r.provenanceKind === 'observed'));
});

test('value-chain SQL: read-only enforcement (DDL/DML rejected) and dataEqualsAuthority false on stored records', () => {
  for (const table of VALUE_CHAIN_TABLES) {
    const res = executeSql(snap, 'SELECT dataEqualsAuthority, schemaVersion, source FROM ' + table + ' LIMIT 1', { allowedSources: ALL_SOURCES });
    assert.equal(res.rows[0]!.dataEqualsAuthority, false, table);
    assert.equal(res.rows[0]!.schemaVersion, VALUE_CHAIN_SCHEMA, table);
  }
  for (const q of VALUE_CHAIN_QUERIES ? [] : []) void q;
  const writes = [
    "INSERT INTO SupplyChainBenchmark VALUES ('x')",
    "UPDATE SupplyChainBenchmark SET creatorUsd = 0 WHERE chainId = 'awai-app'",
    "DELETE FROM SupplyChainBenchmark WHERE chainId = 'awai-app'",
    'DROP TABLE SupplyChainBenchmark',
    "ALTER TABLE SupplyChainBenchmark ADD COLUMN hacked INT",
    'CREATE TABLE hacked (id INT)',
    'TRUNCATE TABLE SupplyChainBenchmark',
    'SELECT * INTO hacked FROM SupplyChainBenchmark',
  ];
  for (const q of writes) {
    assert.throws(() => executeSql(snap, q, { allowedSources: ALL_SOURCES }), (e) => e instanceof SqlError && e.code === 'sql-write-refused', q);
  }
  // The estimated_blend provenance is confined to the Roblox toll edge.
  const edges = executeSql(snap, "SELECT edgeId, flowKind, provenanceKind, amountUsd FROM ValueFlowEdge WHERE chainId = 'roblox-devex' ORDER BY edgeId ASC", { allowedSources: ALL_SOURCES });
  const blend = edges.rows.filter((r) => r.provenanceKind === 'estimated_blend');
  assert.equal(blend.length, 1);
  assert.equal(blend[0]!.amountUsd, 25.0);
});

test('value-chain SQL: saved queries also run under the palantir dialect', () => {
  for (const queryId of ['captureRollup', 'multiHopTolls', 'guardrailJoin'] as const) {
    const res = runValueChainQuery(snap, queryId, executeSql, { allowedSources: ALL_SOURCES, dialect: 'palantir' });
    assert.ok(res.rowCount > 0, queryId);
    for (const row of res.rows) assert.equal(row.dataEqualsAuthority, false);
  }
});
