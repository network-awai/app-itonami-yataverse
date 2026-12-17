import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executeSql } from '../src/ontology-sql.mts';
import { verifyOntologySnapshot } from '../src/ontology.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';
import { buildDomainSnapshot, parseModule, tupleChecksum } from '../src/kotoba-domain-sql.mts';
import { check } from '../scripts/kotoba-domains.mts';

const MOD = `(ontology test-domain
  (meta (:version "1") (:meaning "test"))
  (class :td/Kikan (:required [:kikan-id :meisho]) (:optional [:jotai]))
  (class :td/Madoguchi (:required [:madoguchi-id :kikan-ref]))
  (property :td/kikan-id (:domain :td/Kikan) (:range :xsd/string) (:cardinality :one) (:identity-role :primary-key))
  (property :td/meisho (:domain :td/Kikan) (:range :xsd/string) (:cardinality :one))
  (property :td/jotai (:domain :td/Kikan) (:range :xsd/string) (:allowed-values ["kakunin" "mikakunin"]))
  (property :td/madoguchi-id (:domain :td/Madoguchi) (:range :xsd/string) (:identity-role :primary-key))
  (property :td/kikan-ref (:domain :td/Madoguchi) (:range :xsd/string) (:cardinality :one))
  (relation :td/madoguchi-kikan (:domain :td/Madoguchi) (:range :td/Kikan) (:foreign-key :kikan-ref))
  (instance :td/Kikan :k.a (:kikan-id "k:a") (:meisho "A") (:jotai "kakunin"))
  (instance :td/Kikan :k.b (:kikan-id "k:b") (:meisho "B"))
  (instance :td/Madoguchi :m.1 (:madoguchi-id "m:1") (:kikan-ref "k:a")))`;
const PROV = { repo: 'network-awai/network-awai-apex', commit: 'abc', path: 'ontology/domains/test-domain.kotoba', sha256: 'x' };

test('a domain module becomes schema metadata plus one table per class; absent optionals stay NULL', () => {
  const mod = parseModule(MOD);
  assert.equal(mod.classes.length, 2);
  assert.equal(mod.instances.length, 3);
  const snap = buildDomainSnapshot(mod, PROV);
  const s = verifyOntologySnapshot(snap.carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: snap.basisCid });
  const lim = { maxScanRows: 20_000, maxResultRows: 10_000, maxOutputBytes: 1 << 22 };
  const kurasu = executeSql(s, 'SELECT apiName, instances FROM KotobaKurasu ORDER BY apiName', { limits: lim }).rows as any[];
  assert.equal(kurasu.length, 2);
  const j = executeSql(s, 'SELECT m.madoguchiId, k.meisho FROM Madoguchi m JOIN Kikan k ON k.kikanId = m.kikanRef', { limits: lim }).rows as any[];
  assert.equal(j.length, 1);
  const unknown = executeSql(s, 'SELECT kikanId FROM Kikan WHERE jotai IS NULL', { limits: lim }).rows as any[];
  assert.equal(unknown.length, 1, 'a missing value is NULL, never invented');
});

test('the tuple checksum is order independent and sensitive to values', () => {
  const a = tupleChecksum([['x', 1], ['y', null]]);
  assert.deepEqual(a, tupleChecksum([['y', null], ['x', 1]]));
  assert.notEqual(a.sha256, tupleChecksum([['x', 1], ['y', 'z']]).sha256);
});

test('every apex domain module is persisted or pending with a reason', () => {
  // the committed registry must cover keiji-tetsuzuki; an unknown new module is reported, not ignored
  assert.deepEqual(check(), []);
  assert.match(check(['keiji-tetsuzuki', 'brand-new-domain']).join('\n'), /brand-new-domain is neither in Yataverse Ontology SQL nor listed as pending/);
});
