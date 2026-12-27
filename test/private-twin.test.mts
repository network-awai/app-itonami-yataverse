// codex:JUN-1882 (parent JUN-1843, Bot item 1629) — Verification suite for shiteki-jinmyaku-e2ee
// B2 SQL readback parity, fail-closed OSP row drop (zero denied ID/title leakage), PSP strict null
// masking, scoped/revoked/expired dango delegation, Marking propagation, zero publicNodes leak,
// encrypted pack storage planner, SQL notebook cells, /ontology/private-twin routes, and hygiene.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  PRIVATE_TWIN_DATA,
  PRIVATE_TWIN_PROVENANCE,
} from '../ontology/shiteki-jinmyaku-e2ee/dataset.generated.mts';
import { tupleChecksum } from '../src/kotoba-domain-sql.mts';
import { buildOntologySnapshot } from '../src/ontology.mts';
import { executeSql } from '../src/ontology-sql.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';
import {
  CANONICAL_DANGO_DELEGATIONS,
  CANONICAL_LINKS,
  CANONICAL_MARKINGS,
  DEFAULT_SIMULATION_NOW_ISO,
  EXPIRED_DELEGATE_DID,
  OWNER_DID,
  POST_EXPIRY_SIMULATION_NOW_ISO,
  PRIVATE_TWIN_NOTEBOOK_CELLS,
  PUBLIC_ANON_DID,
  REVOKED_DELEGATE_DID,
  REVOCATION_CAVEAT,
  SHITEKI_JINMYAKU_E2EE_POLICY_VERSION,
  SYNTHETIC_PRIVATE_CARDS,
  SYNTHETIC_PRIVATE_CONTACTS,
  SYNTHETIC_PRIVATE_NOTES,
  SYNTHETIC_PUBLIC_TWIN_ANCHORS,
  TEAM_DELEGATE_DID,
  assertReadOnlySelectSql,
  buildPrivatePackStoragePlan,
  evaluateAccessPolicy,
  localJoinPrivateWithPublicTwin,
  propagateJoinMarkings,
  runPrincipalPresetSimulation,
  sha256Hex,
} from '../web/src/private-twin/private-twin-logic.mts';

const ROOT = path.join(import.meta.dirname, '..');
const READBACK_PATH = path.join(ROOT, 'ontology/kotoba-domains/shiteki-jinmyaku-e2ee.readback.json');
const SQL_LIMITS = Object.freeze({ maxScanRows: 20_000, maxResultRows: 10_000, maxOutputBytes: 4 * 1024 * 1024 });

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const v of Object.values(obj as Record<string, unknown>)) deepFreeze(v);
  }
  return obj;
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const x of value) collectStrings(x, out);
  else if (value && typeof value === 'object') for (const x of Object.values(value)) collectStrings(x, out);
}

function buildFallbackSnapshot() {
  const s = 'string';
  const specs = [
    { id: 'MarkingDef', pk: 'markingId', rows: PRIVATE_TWIN_DATA.markingDef },
    { id: 'OspRule', pk: 'ospId', rows: PRIVATE_TWIN_DATA.ospRule },
    { id: 'PspRule', pk: 'pspId', rows: PRIVATE_TWIN_DATA.pspRule },
    { id: 'DangoDelegationContract', pk: 'delegationId', rows: PRIVATE_TWIN_DATA.dangoDelegationContract },
    { id: 'KeyCustodyProfile', pk: 'custodyId', rows: PRIVATE_TWIN_DATA.keyCustodyProfile },
    { id: 'StorageProfile', pk: 'storageId', rows: PRIVATE_TWIN_DATA.storageProfile },
    { id: 'PrivateContact', pk: 'contactId', rows: PRIVATE_TWIN_DATA.privateContact },
    { id: 'BusinessCardRecord', pk: 'cardId', rows: PRIVATE_TWIN_DATA.businessCardRecord },
    { id: 'PrivateMeetingNote', pk: 'noteId', rows: PRIVATE_TWIN_DATA.privateMeetingNote },
    { id: 'PrivateAffiliationLink', pk: 'linkId', rows: PRIVATE_TWIN_DATA.privateAffiliationLink },
    { id: 'Mikakunin', pk: 'mikakuninId', rows: PRIVATE_TWIN_DATA.mikakunin },
  ] as const;
  const objectTypes = specs.map((sp) => {
    const cols = PRIVATE_TWIN_PROVENANCE.tableChecksums[sp.id].columns;
    return {
      id: sp.id,
      name: sp.id,
      key: ['id'],
      titleProperty: sp.pk,
      attributes: Object.fromEntries(cols.map((c) => [c, s])),
    };
  });
  const facts = specs.flatMap((sp) =>
    (sp.rows as readonly Record<string, unknown>[]).map((row) => ({
      id: `${sp.id}:${String(row[sp.pk])}`,
      iri: `urn:kd:${sp.id}:${String(row[sp.pk])}`,
      connectorId: `kotoba-domain.${sp.id}`,
      ...row,
    })),
  );
  return buildOntologySnapshot(
    {
      id: 'kotoba-domain.shiteki-jinmyaku-e2ee.test',
      includeDefaults: false,
      baseIri: 'urn:kd:',
      objectTypes,
      connectors: objectTypes.map((o) => ({
        id: `kotoba-domain.${o.id}`,
        name: o.id,
        objectType: o.id,
        status: 'implemented',
      })),
      facts,
    },
    { limits: WORKER_SNAPSHOT_LIMITS },
  );
}

test('JUN-1882 fallback dataset matches live B2 readback counts and SHA-256 checksums for all 11 tables', () => {
  const rb = JSON.parse(fs.readFileSync(READBACK_PATH, 'utf8'));
  assert.equal(rb.live, true);
  assert.equal(rb.allMatch, true);
  assert.equal(rb.guards.r2Used, false);
  assert.equal(rb.guards.storageBackend, 'backblaze-b2');
  assert.equal(rb.guards.piiExcluded, true);
  assert.equal(PRIVATE_TWIN_PROVENANCE.basisCid, rb.basisCid);
  assert.equal(PRIVATE_TWIN_PROVENANCE.receiptCid, rb.receiptCid);
  assert.equal(PRIVATE_TWIN_PROVENANCE.r2Used, false);
  assert.equal(PRIVATE_TWIN_PROVENANCE.caseDataHeld, false);
  assert.equal(PRIVATE_TWIN_PROVENANCE.syntheticFixturesOnly, true);
  assert.equal(PRIVATE_TWIN_PROVENANCE.zeroKeyExport, true);
  assert.equal(PRIVATE_TWIN_PROVENANCE.fullTextBytesHeld, 0);
  assert.equal(PRIVATE_TWIN_PROVENANCE.secretBytesHeld, 0);
  assert.equal(PRIVATE_TWIN_PROVENANCE.revocationCaveat, REVOCATION_CAVEAT);

  const tablePairs = [
    ['MarkingDef', PRIVATE_TWIN_DATA.markingDef, 5],
    ['OspRule', PRIVATE_TWIN_DATA.ospRule, 4],
    ['PspRule', PRIVATE_TWIN_DATA.pspRule, 6],
    ['DangoDelegationContract', PRIVATE_TWIN_DATA.dangoDelegationContract, 3],
    ['KeyCustodyProfile', PRIVATE_TWIN_DATA.keyCustodyProfile, 3],
    ['StorageProfile', PRIVATE_TWIN_DATA.storageProfile, 2],
    ['PrivateContact', PRIVATE_TWIN_DATA.privateContact, 3],
    ['BusinessCardRecord', PRIVATE_TWIN_DATA.businessCardRecord, 2],
    ['PrivateMeetingNote', PRIVATE_TWIN_DATA.privateMeetingNote, 2],
    ['PrivateAffiliationLink', PRIVATE_TWIN_DATA.privateAffiliationLink, 4],
    ['Mikakunin', PRIVATE_TWIN_DATA.mikakunin, 4],
  ] as const;

  let total = 0;
  for (const [objectType, rows, expectedCount] of tablePairs) {
    const rbRow = (
      rb.classes as { objectType: string; sqlCount: number; sqlSha256: string; match: boolean }[]
    ).find((c) => c.objectType === objectType)!;
    assert.ok(rbRow && rbRow.match, objectType);
    assert.equal(rows.length, expectedCount, objectType);
    const cols = PRIVATE_TWIN_PROVENANCE.tableChecksums[objectType].columns;
    const sum = tupleChecksum(
      (rows as readonly Record<string, unknown>[]).map((r) => cols.map((c) => r[c] ?? null)),
    );
    assert.equal(sum.count, rbRow.sqlCount, `${objectType} count`);
    assert.equal(sum.sha256, rbRow.sqlSha256, `${objectType} sha256`);
    total += rows.length;
  }
  assert.equal(total, 38);
  assert.ok(PRIVATE_TWIN_DATA.mikakunin.every((m) => m.jotai !== 'observed'));
});

test('JUN-1882 pure JS sha256Hex matches node:crypto SHA-256 across empty, ASCII, and UTF-8 inputs', () => {
  for (const sample of ['', 'abc', 'shiteki-jinmyaku-e2ee.v1', '赤坂警察署・警視庁 刑事部', 'x'.repeat(200)]) {
    assert.equal(
      sha256Hex(sample),
      crypto.createHash('sha256').update(sample, 'utf8').digest('hex'),
      sample.slice(0, 20),
    );
  }
});

test('JUN-1882 Owner key (all 5 Markings): 4 authorized joins, 0 drops, 0 masks, 0 leaked bytes', () => {
  const { joinResult } = runPrincipalPresetSimulation('owner-full');
  assert.equal(joinResult.valid, true);
  assert.equal(joinResult.policyVersion, SHITEKI_JINMYAKU_E2EE_POLICY_VERSION);
  assert.equal(joinResult.authorizedJoinedRows.length, 4);
  assert.equal(joinResult.droppedRowCount, 0);
  assert.equal(joinResult.maskedFieldCount, 0);
  assert.equal(joinResult.unmatchedLinkCount, 0);
  assert.equal(joinResult.publicSideLeakedBytes, 0);
  assert.deepEqual(
    joinResult.authorizedJoinedRows.map((r) => r.publicNode.nodeId).sort(),
    ['akasaka', 'jp-npa', 'moj', 'mpd-keijibu'],
  );
  const akasakaRow = joinResult.authorizedJoinedRows.find((r) => r.publicNode.nodeId === 'akasaka')!;
  assert.equal(akasakaRow.accessBasis, 'owner');
  assert.equal(akasakaRow.contact.mobilePhone, 'SYNTH-000-0000-0001');
  assert.deepEqual(akasakaRow.effectiveMarkings, [
    'mk:business-card-pii',
    'mk:case-confidential',
    'mk:legal-privileged',
    'mk:private-owner',
  ]);
});

test('JUN-1882 dango valid scoped delegate: OSP drops denied rows with zero ID/title leakage; PSP masks strictly to null', () => {
  const { joinResult } = runPrincipalPresetSimulation('dango-valid');
  assert.equal(joinResult.valid, true);
  assert.equal(joinResult.publicSideLeakedBytes, 0);
  assert.equal(joinResult.authorizedJoinedRows.length, 2);
  assert.deepEqual(
    joinResult.authorizedJoinedRows.map((r) => r.publicNode.nodeId).sort(),
    ['akasaka', 'jp-npa'],
  );
  assert.equal(joinResult.droppedRowCount, 6);
  // contact-synth-001 masks: introducerRef, mobilePhone, privateMemo (3)
  // card-synth-001 masks: mobilePhone (1)
  // contact-synth-003 masks: none (0)
  // link-synth-001, link-synth-004 masks: none (0)
  assert.equal(joinResult.maskedFieldCount, 4);

  const serialized = JSON.stringify(joinResult);
  for (const leaked of [
    'contact-synth-002',
    'card-synth-002',
    'note-synth-001',
    'note-synth-002',
    'link-synth-002',
    'link-synth-003',
    'Synthetic Denied Counsel Slot B',
    'SYNTH-SECRET-COUNSEL-MEMO-BETA',
    'SYNTH-PRIVILEGED-MEMO-ALPHA',
    'SYNTH-INTRODUCER-REF-001',
    'SYNTH-000-0000-0001',
    'SYNTH-000-0000-1001',
  ]) {
    assert.ok(!serialized.includes(leaked), `must not leak denied/masked value: ${leaked}`);
  }

  const akasakaRow = joinResult.authorizedJoinedRows.find((r) => r.publicNode.nodeId === 'akasaka')!;
  assert.equal(akasakaRow.accessBasis, 'dango-delegation');
  assert.equal(akasakaRow.matchedDelegationId, 'dango-synth-team-read-001');
  assert.strictEqual(akasakaRow.contact.mobilePhone, null);
  assert.strictEqual(akasakaRow.contact.privateMemo, null);
  assert.strictEqual(akasakaRow.contact.introducerRef, null);
  assert.equal(akasakaRow.cards.length, 1);
  assert.strictEqual(akasakaRow.cards[0]!.mobilePhone, null);
  assert.equal(akasakaRow.cards[0]!.directEmail, 'synth-placeholder-card-001.invalid');
  assert.equal(akasakaRow.notes.length, 0);

  // Post-expiry timestamp fails closed on the same valid preset.
  const expiredNow = runPrincipalPresetSimulation('dango-valid', { nowIso: POST_EXPIRY_SIMULATION_NOW_ISO });
  assert.equal(expiredNow.joinResult.authorizedJoinedRows.length, 0);
  assert.equal(expiredNow.joinResult.droppedRowCount, 11);
  assert.equal(expiredNow.joinResult.publicSideLeakedBytes, 0);
});

test('JUN-1882 revoked, expired, boundary, unknown marking, invalid nowIso, and public/no-key fail closed', () => {
  for (const presetId of ['dango-revoked', 'dango-expired', 'public-no-key'] as const) {
    const { joinResult } = runPrincipalPresetSimulation(presetId);
    assert.equal(joinResult.authorizedJoinedRows.length, 0, presetId);
    assert.equal(joinResult.droppedRowCount, 11, presetId);
    assert.equal(joinResult.publicSideLeakedBytes, 0, presetId);
    const serialized = JSON.stringify(joinResult);
    for (const secretId of ['contact-synth-001', 'contact-synth-002', 'contact-synth-003', 'SYNTH-']) {
      assert.ok(!serialized.includes(secretId), `${presetId} must not leak ${secretId}`);
    }
  }

  // Exact expiry boundary (nowIso === expiresAt) must fail closed.
  const boundary = evaluateAccessPolicy({
    principal: {
      principalDid: TEAM_DELEGATE_DID,
      heldMarkings: ['mk:private-owner', 'mk:business-card-pii'],
    },
    record: {
      objectType: 'PrivateContact',
      recordId: 'contact-synth-001',
      ownerDid: OWNER_DID,
      requiredMarkings: ['mk:private-owner', 'mk:business-card-pii'],
      fields: { contactId: 'contact-synth-001' },
    },
    dangoDelegations: CANONICAL_DANGO_DELEGATIONS,
    nowIso: '2027-01-31T00:00:00Z',
  });
  assert.equal(boundary.visible, false);
  assert.ok(boundary.denyReasons.includes('dango-delegation-expired'));

  const revoked = evaluateAccessPolicy({
    principal: {
      principalDid: REVOKED_DELEGATE_DID,
      heldMarkings: ['mk:private-owner', 'mk:business-card-pii'],
    },
    record: {
      objectType: 'PrivateContact',
      recordId: 'contact-synth-001',
      ownerDid: OWNER_DID,
      requiredMarkings: ['mk:private-owner'],
      fields: { contactId: 'contact-synth-001' },
    },
    dangoDelegations: CANONICAL_DANGO_DELEGATIONS,
    nowIso: DEFAULT_SIMULATION_NOW_ISO,
  });
  assert.equal(revoked.visible, false);
  assert.ok(revoked.denyReasons.includes('dango-delegation-revoked'));

  const expired = evaluateAccessPolicy({
    principal: {
      principalDid: EXPIRED_DELEGATE_DID,
      heldMarkings: ['mk:private-owner', 'mk:business-card-pii'],
    },
    record: {
      objectType: 'PrivateContact',
      recordId: 'contact-synth-001',
      ownerDid: OWNER_DID,
      requiredMarkings: ['mk:private-owner'],
      fields: { contactId: 'contact-synth-001' },
    },
    dangoDelegations: CANONICAL_DANGO_DELEGATIONS,
    nowIso: DEFAULT_SIMULATION_NOW_ISO,
  });
  assert.equal(expired.visible, false);
  assert.ok(expired.denyReasons.includes('dango-delegation-expired'));

  const unknownMarking = localJoinPrivateWithPublicTwin({
    principal: { principalDid: OWNER_DID, heldMarkings: ['mk:unknown-bogus'] },
    publicNodes: SYNTHETIC_PUBLIC_TWIN_ANCHORS,
    privateContacts: SYNTHETIC_PRIVATE_CONTACTS,
    privateLinks: CANONICAL_LINKS,
    privateCards: SYNTHETIC_PRIVATE_CARDS,
    privateNotes: SYNTHETIC_PRIVATE_NOTES,
    nowIso: DEFAULT_SIMULATION_NOW_ISO,
  });
  assert.equal(unknownMarking.valid, false);
  assert.equal(unknownMarking.authorizedJoinedRows.length, 0);
  assert.ok(unknownMarking.reasons.includes('unknown-marking:mk:unknown-bogus'));

  const badTime = localJoinPrivateWithPublicTwin({
    principal: { principalDid: PUBLIC_ANON_DID, heldMarkings: [] },
    publicNodes: SYNTHETIC_PUBLIC_TWIN_ANCHORS,
    privateContacts: SYNTHETIC_PRIVATE_CONTACTS,
    privateLinks: CANONICAL_LINKS,
    nowIso: 'not-an-iso-time',
  });
  assert.equal(badTime.valid, false);
  assert.ok(badTime.reasons.includes('invalid-or-missing-now-iso'));
});

test('JUN-1882 propagateJoinMarkings is sorted unique union and publicNodes remain deeply unmutated', () => {
  assert.deepEqual(
    propagateJoinMarkings(['mk:private-owner', 'mk:case-confidential'], ['mk:business-card-pii', 'mk:private-owner']),
    ['mk:business-card-pii', 'mk:case-confidential', 'mk:private-owner'],
  );
  const frozenPublic = deepFreeze(
    SYNTHETIC_PUBLIC_TWIN_ANCHORS.map((n) => ({
      ...n,
      markings: [...(n.markings ?? [])],
      metadata: { ...(n.metadata ?? {}) },
    })),
  );
  const before = JSON.stringify(frozenPublic);
  const res = localJoinPrivateWithPublicTwin({
    principal: { principalDid: OWNER_DID, heldMarkings: CANONICAL_MARKINGS.map((m) => m.markingId) },
    publicNodes: frozenPublic,
    privateContacts: SYNTHETIC_PRIVATE_CONTACTS,
    privateLinks: CANONICAL_LINKS,
    privateCards: SYNTHETIC_PRIVATE_CARDS,
    privateNotes: SYNTHETIC_PRIVATE_NOTES,
    nowIso: DEFAULT_SIMULATION_NOW_ISO,
  });
  assert.equal(res.publicSideLeakedBytes, 0);
  assert.equal(JSON.stringify(frozenPublic), before);
});

test('JUN-1882 buildPrivatePackStoragePlan selects planes deterministically with kagitaba custody and rekey caveat', () => {
  const rangePlan = buildPrivatePackStoragePlan({
    requiredMarkings: ['mk:private-owner', 'mk:business-card-pii'],
    workloadKind: 'range-indexed-contacts',
    platform: 'android',
    epoch: '2026-12-epoch-01',
    hasDangoDelegates: true,
  });
  assert.equal(rangePlan.valid, true);
  assert.equal(rangePlan.selectedFormat, 'snapshot-v2-private-packs');
  assert.equal(rangePlan.custodyDeviceKeyAccount, 'device-key-v1');
  assert.equal(rangePlan.doubleWrapRef, 'snapshot-keys.mts#double-wrap-v1');
  assert.equal(rangePlan.zeroKeyExport, true);
  assert.equal(rangePlan.b2BackedOnly, true);
  assert.equal(rangePlan.r2Used, false);
  assert.equal(rangePlan.revocationCaveat, 'rekey-fresh-root-required');
  assert.equal(rangePlan.dangoDistributedRevocationLive, false);
  assert.match(rangePlan.revocationCaveatDetail, /NOT itself a distributed revocation protocol/);

  const wnfsPlan = buildPrivatePackStoragePlan({
    requiredMarkings: ['mk:private-owner', 'mk:legal-privileged'],
    workloadKind: 'mixed-cards-and-notes',
    platform: 'hybrid-pq',
    epoch: '2026-12-epoch-02',
  });
  assert.equal(wnfsPlan.valid, true);
  assert.equal(wnfsPlan.selectedFormat, 'wnfs-0.3.0-carv1');
  assert.equal(wnfsPlan.custodyProfileId, 'kagitaba-hybrid-pq-vault-v1');

  const invalid = buildPrivatePackStoragePlan({
    requiredMarkings: [],
    workloadKind: 'range-indexed-contacts',
    epoch: 'bad epoch!',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.reasons.includes('empty-required-markings'));
  assert.ok(invalid.reasons.includes('invalid-epoch'));
});

test('JUN-1882 SQL notebook cells execute cleanly on fallback snapshot and reject DML/multi-statements', () => {
  const snap = buildFallbackSnapshot();
  const r1 = executeSql(snap, assertReadOnlySelectSql(PRIVATE_TWIN_NOTEBOOK_CELLS[0]!.sql), { limits: SQL_LIMITS });
  assert.equal(r1.rows.length, 5);
  const r2 = executeSql(snap, assertReadOnlySelectSql(PRIVATE_TWIN_NOTEBOOK_CELLS[1]!.sql), { limits: SQL_LIMITS });
  assert.equal(r2.rows.length, 6);
  const r3 = executeSql(snap, assertReadOnlySelectSql(PRIVATE_TWIN_NOTEBOOK_CELLS[2]!.sql), { limits: SQL_LIMITS });
  assert.equal(r3.rows.length, 4);
  const r4 = executeSql(snap, assertReadOnlySelectSql(PRIVATE_TWIN_NOTEBOOK_CELLS[3]!.sql), { limits: SQL_LIMITS });
  assert.equal(r4.rows.length, 4);
  assert.ok((r4.rows as { jotai: string }[]).every((r) => r.jotai !== 'observed'));

  for (const bad of [
    '',
    'DELETE FROM PrivateContact',
    'INSERT INTO MarkingDef VALUES (1)',
    'UPDATE OspRule SET failClosed = false',
    'DROP TABLE PspRule',
    'SELECT 1; SELECT 2',
  ]) {
    assert.throws(() => assertReadOnlySelectSql(bad), undefined, bad);
  }
});

test('JUN-1882 Worker routes: /ontology/private-twin HTML/JS/CSS/JSON/static fallback, strict CSP, fail-closed deny', async () => {
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const { createDefaultOntologySnapshot } = await import('../src/ontology-viz.mts');
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };

  const page = await handle(
    new Request('https://yataverse.com/ontology/private-twin', { headers: { accept: 'text/html' } }),
    env,
    deps,
  );
  assert.equal(page.status, 200);
  const csp = page.headers.get('content-security-policy') ?? '';
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /worker-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-eval/);
  assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
  assert.match(await page.text(), /yataverse-private-twin-root/);

  const js = await handle(new Request('https://yataverse.com/ontology/private-twin/app.js'), env, deps);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type') ?? '', /javascript/);
  const jsBody = await js.text();
  assert.ok(jsBody.length > 10_000);
  assert.doesNotMatch(jsBody, /maps\.googleapis|api\.mapbox|tile\.openstreetmap|cdn\.jsdelivr|unpkg\.com|fonts\.googleapis/);

  const css = await handle(new Request('https://yataverse.com/ontology/private-twin/app.css'), env, deps);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type') ?? '', /text\/css/);
  const cssBody = await css.text();
  assert.ok(cssBody.length > 1_000);
  assert.doesNotMatch(cssBody, /fonts\.googleapis|cdn\.jsdelivr|unpkg\.com/);

  const staticHtml = await handle(new Request('https://yataverse.com/ontology/private-twin?format=html'), env, deps);
  assert.equal(staticHtml.status, 200);
  assert.match(staticHtml.headers.get('content-security-policy') ?? '', /script-src 'none'/);
  const htmlBody = await staticHtml.text();
  assert.match(htmlBody, /#f7f5f0/);
  assert.match(htmlBody, /rekey-fresh-root-required/);
  assert.match(htmlBody, /r2Used=false/);

  const jsonRes = await handle(new Request('https://yataverse.com/ontology/private-twin?format=json'), env, deps);
  assert.equal(jsonRes.status, 200);
  const jsonBody = await jsonRes.json();
  assert.equal(jsonBody.ok, true);
  assert.equal(jsonBody.guards.r2Used, false);
  assert.equal(jsonBody.guards.piiExcluded, true);
  assert.equal(jsonBody.guards.syntheticFixturesOnly, true);
  assert.equal(jsonBody.guards.zeroKeyExport, true);
  assert.equal(jsonBody.guards.publicSideLeakedBytes, 0);
  assert.equal(jsonBody.guards.revocationCaveat, 'rekey-fresh-root-required');
  assert.equal(jsonBody.presetSummaries.length, 5);
  assert.ok(!JSON.stringify(jsonBody).includes('contact-synth-002'), 'summary JSON must not leak denied IDs');

  const post = await handle(new Request('https://yataverse.com/ontology/private-twin', { method: 'POST' }), env, deps);
  assert.equal(post.status, 405);

  const denied = await handle(
    new Request('https://yataverse.com/ontology/private-twin'),
    { ...env, READ_DENY_CIDS: 'bad-cid' },
    deps,
  );
  assert.equal(denied.status, 503);

  const homeJson = await handle(new Request('https://yataverse.com/?format=json'), env, deps);
  const homeBody = await homeJson.json();
  assert.equal(homeBody.routes.privateTwin, '/ontology/private-twin');
});

test('JUN-1882 static hygiene & synthetic-only zero-PII guard', () => {
  const browserFiles = [
    'web/src/private-twin/private-twin-logic.mts',
    'web/src/private-twin/PrivateTwinApp.tsx',
    'web/src/private-twin/main.tsx',
    'ontology/shiteki-jinmyaku-e2ee/dataset.generated.mts',
  ];
  for (const rel of [...browserFiles, 'worker/src/private-twin.mts', 'web/src/private-twin/styles.css']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!src.includes('dangerouslySetInnerHTML'), rel);
    assert.ok(!/\\u[0-9a-fA-F]{4}/.test(src), rel + ' literal unicode escape');
    assert.ok(!/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F\uFFFD]/.test(src), rel + ' Hangul or U+FFFD');
    assert.doesNotMatch(
      src,
      /maps\.googleapis|api\.mapbox|tile\.openstreetmap|cdn\.jsdelivr|unpkg\.com|fonts\.googleapis|cdnjs\.cloudflare/i,
      rel + ' external CDN or map API',
    );
    if (browserFiles.includes(rel)) {
      assert.ok(!/from\s+['"]node:/.test(src), rel + ' node:* import');
    }
    assert.ok(!/"(latitude|longitude|latLng|lat_lng)"\s*:/.test(src), rel + ' fabricated coordinate key');
  }

  const strings: string[] = [];
  collectStrings(
    {
      data: PRIVATE_TWIN_DATA,
      contacts: SYNTHETIC_PRIVATE_CONTACTS,
      cards: SYNTHETIC_PRIVATE_CARDS,
      notes: SYNTHETIC_PRIVATE_NOTES,
    },
    strings,
  );
  for (const s of strings) {
    if (s.includes('@')) assert.fail(`unexpected real-looking email containing @: ${s}`);
    if (s.startsWith('did:')) assert.ok(s.startsWith('did:key:zSynth'), `non-synthetic DID: ${s}`);
  }
  for (const c of SYNTHETIC_PRIVATE_CARDS) {
    assert.ok(String(c.fields.directEmail).endsWith('.invalid'));
    assert.ok(String(c.fields.mobilePhone).startsWith('SYNTH-'));
  }
  for (const c of SYNTHETIC_PRIVATE_CONTACTS) {
    if (c.fields.mobilePhone !== undefined) assert.ok(String(c.fields.mobilePhone).startsWith('SYNTH-'));
  }
});
