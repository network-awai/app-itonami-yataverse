import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as data from '../../examples/android-os/secure-boot.mts';

const model = JSON.parse(readFileSync(new URL('../../examples/android-os/secure-boot.model.json', import.meta.url), 'utf8'));

const tables: [string, Record<string, unknown>[]][] = [
  ['AwaiSbSource', data.sources], ['AwaiSbKey', data.keys], ['AwaiSbVariable', data.variables], ['AwaiSbArtifact', data.artifacts],
  ['AwaiSbUnitState', data.unitStates], ['AwaiSbPremise', data.premises], ['AwaiSbThreat', data.threats], ['AwaiSbControl', data.controls],
  ['AwaiSbControlPremise', data.controlPremises], ['AwaiSbMitigation', data.mitigations], ['AwaiSbCheck', data.checks],
  ['AwaiSbSigning', data.signings], ['AwaiSbDecision', data.decisions], ['AwaiSbAlgorithm', data.algorithms],
  ['AwaiSbCryptoUse', data.cryptoUses],
];

test('every resource is an object type with rows that match it, and every primary key is unique', () => {
  assert.deepEqual(Object.keys(model.objectTypes).sort(), tables.map(([apiName]) => apiName).sort());
  for (const [apiName, rows] of tables) {
    const type = model.objectTypes[apiName];
    const properties = Object.keys(type.properties).sort();
    for (const row of rows) assert.deepEqual(Object.keys(row).sort(), properties, apiName);
    assert.equal(new Set(rows.map(row => row[type.primaryKey])).size, rows.length, apiName);
  }
});

test('every link joins on a foreign key, and every non-empty foreign key resolves', () => {
  const byType = new Map(tables);
  for (const link of model.links as { sourceType: string; targetType: string; foreignKeyProperty: string; cardinality: string }[]) {
    if (link.cardinality !== 'ONE') continue;
    const target = model.objectTypes[link.targetType];
    const keys = new Set(byType.get(link.targetType)!.map(row => row[target.primaryKey]));
    for (const row of byType.get(link.sourceType)!) {
      const value = row[link.foreignKeyProperty];
      if (value !== '') assert.ok(keys.has(value), `${link.sourceType}.${link.foreignKeyProperty}=${value} -> ${link.targetType}`);
    }
  }
});

test('the actions are the only writes, with kebab-case names', () => {
  const names = Object.values(model.actionTypes as Record<string, { apiName: string }>).map(action => action.apiName).sort();
  assert.deepEqual(names, [
    'record-artifact-revoked', 'record-control-check', 'record-crypto-use-change', 'record-sb-owner-decision', 'record-signing', 'record-unit-trust-state',
    'register-boot-artifact', 'set-control-state', 'set-premise-status',
  ]);
});

test('functions are declared as query definitions and each has an implementation', () => {
  assert.equal(new Set(data.secureBootFunctions.map(f => f.rid)).size, data.secureBootFunctions.length);
  assert.deepEqual(Object.keys(data.secureBootFunctionImplementations).sort(), data.secureBootFunctions.map(f => f.apiName).sort());
});

test('every record names a source, and no record carries key material or a vault reference', () => {
  assert.deepEqual(data.sbUnsourcedRecords(), []);
  const text = readFileSync(new URL('../../examples/android-os/secure-boot.mts', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /op:\/\/|PRIVATE KEY/);
});

test('a premise is verified or refuted only on an observed or code basis', () => {
  for (const p of data.premises) {
    if (p.status === 'verified' || p.status === 'refuted') assert.notEqual(p.basis, 'unknown', p.premiseId);
    if (p.basis === 'owner-statement') assert.equal(p.status, 'assumed', p.premiseId);
  }
});

test('7735HS #2 is enforcing, and every db-signed artifact not in dbx is bootable on it', () => {
  const unit = data.sbBootableOnUnit('7735hs-609d34');
  assert.equal(unit.mode, 'enforcing');
  assert.equal(unit.bootable.length, data.artifacts.length);
  assert.equal(data.sbBootableOnUnit('no-such-unit').mode, 'unknown');
});

test('lab-only and superseded signed artifacts are revocation gaps', () => {
  const gaps = data.sbRevocationGaps().map(g => g.artifactId);
  assert.ok(gaps.includes('recovery-v8-netconsole'));
  assert.ok(!gaps.includes('factory-v4-gbl'));
});

test('the GBL controls are verified on the device; shipping is not ready while controls, premises or decisions are open', () => {
  const coverage = new Map(data.sbThreatCoverage().map(t => [t.threatId, t]));
  assert.equal(coverage.get('unsigned-boot')!.covered, true);       // gbl-refuses-not-enforcing, device checks
  assert.equal(coverage.get('signed-tool-misuse')!.covered, false); // dbx is empty
  const ready = data.sbShipReadiness();
  assert.equal(ready.ready, false);
  for (const id of ['dbx-revokes-non-shipping', 'bios-locked', 'signing-ledger', 'ship-image-boots-enforced'])
    assert.ok(ready.missingControls.includes(id), id);
  for (const id of ['gbl-refuses-not-enforcing', 'firmware-db-only']) assert.ok(!ready.missingControls.includes(id), id);
  assert.ok(ready.openPremises.includes('factory-v4-boots-android-enforcing'));
  assert.deepEqual(ready.pendingDecisions.sort(), ['bios-admin-password', 'factory-enforce-order', 'non-shipping-signed-efis']);
});

test('no signature in the boot or update chain is post-quantum today, and each names what blocks its move', () => {
  const exposure = data.sbPqcExposure();
  assert.equal(exposure.length, data.cryptoUses.length);
  for (const e of exposure) assert.equal(e.quantumResistant, 'no', e.useId);
  // Vendor- and upstream-verified signatures wait on a premise; the verifiers we own do not.
  for (const e of exposure) assert.equal(e.verifierOwner === 'ours', e.blockedBy === '', e.useId);
  assert.ok(data.algorithms.some(a => a.quantumResistant === 'yes'));
});
