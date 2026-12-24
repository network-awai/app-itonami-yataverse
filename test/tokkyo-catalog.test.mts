import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDomainEntry } from '../ontology/catalog/domain-catalog.mts';
import { TOKKYO_SOURCE } from '../ontology/tokkyo/latest-manifest.generated.mts';
import { readTokkyoManifest } from '../scripts/tokkyo-catalog.mts';

const manifest = {
  schema: 'yataverse.ontology.snapshot/v2', ontologyApiName: 'itonami-hirameki',
  manifestCid: TOKKYO_SOURCE.manifestCid, fullTextBytesHeld: 0, reviewStatus: 'unreviewed', autoPublishAllowed: false,
  stats: { entityCount: 110 }, packing: { archiveBytes: 89878 },
};
const commit = 'a'.repeat(40);
const at = '2026-12-15T00:00:00Z';

test('AWAI-4482: the patent entry lists counts and says that no rows are published', () => {
  const entry = getDomainEntry('tokkyo')!;
  assert.equal(entry.queryability, 'metadata-only');
  assert.equal(entry.entityCount, TOKKYO_SOURCE.entityCount);
  assert.equal(entry.basisCid, TOKKYO_SOURCE.manifestCid);
  assert.match(entry.queryabilityReason, /autoPublishAllowed=false/);
  assert.ok(entry.sourceRef.endsWith(TOKKYO_SOURCE.commit));
});

test('AWAI-4482: a manifest is refused when it holds full text or is not the expected snapshot', () => {
  assert.equal(readTokkyoManifest(manifest, commit, at).entityCount, 110);
  assert.throws(() => readTokkyoManifest({ ...manifest, fullTextBytesHeld: 1 }, commit, at), /full text/);
  assert.throws(() => readTokkyoManifest({ ...manifest, ontologyApiName: 'other' }, commit, at), /ontology/);
  assert.throws(() => readTokkyoManifest({ ...manifest, stats: {} }, commit, at), /entityCount/);
  assert.throws(() => readTokkyoManifest(manifest, 'main', at), /commit/);
});
