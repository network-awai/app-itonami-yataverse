import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  blockedArtifacts, buildArtifacts, canSignUnattended, custodyViolations, feedOfferArtifacts, keyStores, ownerApprovalsFor,
  signingKeys, signingPath, signingRecords, signingUses,
} from '../../examples/android-os/signing-custody.mts';

const model = JSON.parse(readFileSync(new URL('../../examples/android-os/signing.model.json', import.meta.url), 'utf8'));

test('the model has the custody objects, links and the three actions', () => {
  assert.deepEqual(Object.keys(model.objectTypes).sort(),
    ['AwaiKeyStore', 'AwaiSigningKey', 'AwaiSigningRecord', 'AwaiSigningUse']);
  assert.equal(model.links.length, 8);
  assert.deepEqual(Object.values(model.actionTypes as Record<string, { apiName: string }>).map(action => action.apiName).sort(),
    ['issue-signing-key', 'record-signature', 'retire-signing-key']);
});

test('the data matches the object types and every reference resolves', () => {
  const properties = (apiName: string) => Object.keys(model.objectTypes[apiName].properties).sort();
  for (const [apiName, rows] of [['AwaiKeyStore', keyStores], ['AwaiSigningKey', signingKeys], ['AwaiSigningUse', signingUses], ['AwaiSigningRecord', signingRecords]] as const) {
    for (const row of rows) assert.deepEqual(Object.keys(row).sort(), properties(apiName), apiName);
  }
  const storeIds = new Set(keyStores.map(store => store.storeId)), keyIds = new Set(signingKeys.map(key => key.keyId)), useIds = new Set(signingUses.map(use => use.useId));
  assert.equal(keyIds.size, signingKeys.length);
  for (const key of signingKeys) assert.ok(storeIds.has(key.storeId), key.keyId);
  for (const use of signingUses) assert.ok(keyIds.has(use.keyId), use.useId);
  for (const record of signingRecords) assert.ok(keyIds.has(record.keyId) && useIds.has(record.useId), record.recordId);
});

test('no key that is planned or in use sits in the Keychain, and 1Password is the only allowed kind of store', () => {
  assert.deepEqual(custodyViolations(), []);
  for (const store of keyStores) assert.equal(store.policy === 'signing-keys-allowed', store.kind === '1password-vault', store.storeId);
  const lost = signingKeys.find(key => key.keyId === 'release-manifest-2026-11')!;
  assert.equal(lost.storeId, 'macos-keychain');
  assert.equal(lost.status, 'lost');
});

test('an active key names its public fingerprint, and nothing looks like private material', () => {
  for (const key of signingKeys.filter(candidate => candidate.status === 'active' && candidate.approval === 'delegated')) assert.notEqual(key.publicFingerprint, '', key.keyId);
  const text = JSON.stringify({ keyStores, signingKeys, signingUses, signingRecords });
  assert.doesNotMatch(text, /op:\/\/|BEGIN [A-Z ]*PRIVATE|ops_[A-Za-z0-9]/);
});

test('a build can be signed unattended; a feed offer also needs the owner and a release manifest key', () => {
  assert.equal(canSignUnattended(buildArtifacts), true);
  assert.equal(canSignUnattended(feedOfferArtifacts), false);
  assert.deepEqual(ownerApprovalsFor(feedOfferArtifacts), [signingPath('release-manifest')!.keyId]);
  const manifestKey = signingKeys.find(key => key.keyId === signingPath('release-manifest')!.keyId)!;
  assert.equal(manifestKey.storeId, 'op-owner-vault');
  const blocked = blockedArtifacts(feedOfferArtifacts);
  if (manifestKey.status === 'active') {
    assert.deepEqual(blocked, []);
    assert.match(manifestKey.publicFingerprint, /^ed25519:[A-Za-z0-9+/]{43}=$/);
  } else {
    assert.deepEqual(blocked, [{ artifactKind: 'release-manifest', reason: `key-${manifestKey.status}` }]);
  }
  assert.deepEqual(blockedArtifacts(['unknown-kind']), [{ artifactKind: 'unknown-kind', reason: 'no-key' }]);
});

test('the signatures for the pilot offer are for one build and issue; only the manifest needed the owner', () => {
  assert.deepEqual(signingRecords.map(record => record.ledgerEntry), ['7', '8', '9', '10', '']);
  for (const record of signingRecords) {
    assert.equal(record.build, '1796450122');
    assert.equal(record.issue, 'AWAI-4304');
    assert.equal(record.approval, record.useId === 'feed-manifest' ? 'owner-prompt' : 'delegated-ledger');
  }
});
