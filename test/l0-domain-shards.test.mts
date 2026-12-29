// AWAI-4754: Tests for L0 multi-domain spatial projection shards manifest,
// deterministic CID/two-pin verification, <30 KiB bounds, sanctioned exclusion,
// and Worker route GET /ontology/v1/geo/domain-shards-manifest.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  L0_DOMAIN_SHARDS_MANIFEST,
  L0_DOMAIN_SHARDS_MANIFEST_SCHEMA,
  resolveSameOriginShardUrl,
  selectL0DomainShardsByDomain,
  validateL0DomainShardsManifest,
  verifyL0DomainShardTwoPin,
} from '../ontology/geo-domains/l0-domain-shards-manifest.mts';
import { computeDeterministicL0DomainShards } from '../scripts/l0-domain-shards-ingest.mts';
import { createDefaultOntologySnapshot } from '../src/ontology-viz.mts';

test('L0 domain shards manifest: valid, fail-closed tamper checks, and alias selection', () => {
  const m = validateL0DomainShardsManifest(L0_DOMAIN_SHARDS_MANIFEST);
  assert.equal(m.schemaVersion, L0_DOMAIN_SHARDS_MANIFEST_SCHEMA);
  assert.deepEqual(m.externalHostsAllowed, []);
  assert.equal(m.runtimeExternalRequestsAllowed, false);
  assert.equal(m.r2Used, false);
  assert.equal(m.b2BackedOnly, true);
  assert.equal(m.piiExcluded, true);
  assert.equal(m.shards.length, 5);

  const geo = m.shards[0]!;
  assert.equal(resolveSameOriginShardUrl(geo.url, ''), geo.url);
  assert.equal(resolveSameOriginShardUrl(geo.url, 'https://yataverse.com'), 'https://yataverse.com' + geo.url);

  assert.throws(() => validateL0DomainShardsManifest({ ...m, externalHostsAllowed: ['example.com'] }));
  assert.throws(() => validateL0DomainShardsManifest({ ...m, r2Used: true }));
  assert.throws(() => validateL0DomainShardsManifest({
    ...m,
    shards: [{ ...geo, url: 'https://example.com/shard.json.gz' }],
  }));
  assert.throws(() => validateL0DomainShardsManifest({
    ...m,
    shards: [{ ...geo, compressedBytes: 30 * 1024 }],
  }));
  assert.throws(() => validateL0DomainShardsManifest({
    ...m,
    shards: [{ ...geo, commercialOk: false }],
  }));
  assert.throws(() => resolveSameOriginShardUrl('https://evil.example.com/x'));
  assert.throws(() => resolveSameOriginShardUrl(geo.url, 'http://yataverse.com'));
  assert.throws(() => resolveSameOriginShardUrl(geo.url, 'https://127.0.0.1'));

  assert.equal(selectL0DomainShardsByDomain(m, 'geospatial')?.[0]?.id, 'l0-chikyu-kukan-geo');
  assert.equal(selectL0DomainShardsByDomain(m, 'chikyu-kukan')?.[0]?.id, 'l0-chikyu-kukan-geo');
  assert.equal(selectL0DomainShardsByDomain(m, 'kinyu-kessai')?.[0]?.id, 'l0-kinyu-kessai-corridors');
  assert.equal(selectL0DomainShardsByDomain(m, 'financial-corridors')?.[0]?.id, 'l0-kinyu-kessai-corridors');
  assert.equal(selectL0DomainShardsByDomain(m, 'corporate')?.[0]?.id, 'l0-hojin-chishiki-entities');
  assert.equal(selectL0DomainShardsByDomain(m, 'hojin-chishiki')?.[0]?.id, 'l0-hojin-chishiki-entities');
  assert.equal(selectL0DomainShardsByDomain(m, 'kokusai-cyber-sousa')?.[0]?.id, 'l0-kokusai-cyber-sousa-jurisdictions');
  assert.equal(selectL0DomainShardsByDomain(m, 'cyber-mla')?.[0]?.id, 'l0-kokusai-cyber-sousa-jurisdictions');
  assert.equal(selectL0DomainShardsByDomain(m, 'keishicho-sosa-twin')?.[0]?.id, 'l0-keishicho-sosa-twin-anchors');
  assert.equal(selectL0DomainShardsByDomain(m, 'keishicho')?.[0]?.id, 'l0-keishicho-sosa-twin-anchors');
  assert.equal(selectL0DomainShardsByDomain(m, 'unknown-domain'), null);
});

test('deterministic L0 domain shard builder matches pinned manifest CIDs, <30 KiB gz, 2-pin SHA-256, and excludes Mir', () => {
  const built = computeDeterministicL0DomainShards();
  assert.equal(built.length, 5);
  for (const shard of built) {
    const pinned = L0_DOMAIN_SHARDS_MANIFEST.shards.find((s) => s.id === shard.id);
    assert.ok(pinned, 'Missing manifest entry for ' + shard.id);
    assert.equal(shard.cid, pinned.cid, 'CID drift for ' + shard.id);
    assert.equal(shard.url, pinned.url);
    assert.equal(shard.compressedBytes, pinned.compressedBytes);
    assert.equal(shard.compressedSha256, pinned.compressedSha256);
    assert.equal(shard.rawBytes, pinned.rawBytes);
    assert.equal(shard.rawSha256, pinned.rawSha256);
    assert.equal(shard.entityCount, pinned.entityCount);
    assert.equal(shard.linkCount, pinned.linkCount);
    assert.ok(shard.compressedBytes < 30 * 1024, `${shard.id} must be < 30 KiB gz`);
    assert.equal(shard.gzipBytes[4], 0, 'RFC 1952 MTIME must be 0');
    assert.equal(shard.gzipBytes[9], 3, 'RFC 1952 OS must be 3');

    const json = JSON.stringify(shard.payload);
    assert.ok(!/"sanctionedBlocked"\s*:\s*true/.test(json), shard.id + ' must exclude sanctioned entries');
    assert.ok(!/\bmir\b/i.test(json), shard.id + ' must exclude Mir');
    assert.ok(!/subscription-required/i.test(json), shard.id + ' must exclude blocked-license entries');
    if (shard.id === 'l0-kokusai-cyber-sousa-jurisdictions') {
      const ents = shard.payload.entities as Array<{ coordinatePrecision: string }>;
      assert.equal(ents.length, 30);
      assert.ok(ents.every((e) => e.coordinatePrecision === 'approximate-centroid'));
    }
    if (shard.id === 'l0-keishicho-sosa-twin-anchors') {
      const ents = shard.payload.entities as Array<{ entityType: string; coordinatePrecision: string; stationCount: number | null }>;
      assert.equal(ents.length, 13);
      assert.equal(ents.filter((e) => e.coordinatePrecision === 'verified-public-hq').length, 1);
      assert.equal(ents.filter((e) => e.coordinatePrecision === 'approximate-centroid').length, 12);
      assert.equal(ents.filter((e) => e.entityType === 'homen-summary').reduce((s, e) => s + (e.stationCount ?? 0), 0), 102);
    }

    assert.throws(
      () => verifyL0DomainShardTwoPin(
        shard.gzipBytes,
        new Uint8Array(shard.rawBytes),
        pinned,
        shard.compressedSha256,
        '0'.repeat(64),
      ),
      /l0-shard-raw-sha256-mismatch/,
    );
  }
});

test('Worker route: GET /ontology/v1/geo/domain-shards-manifest filters by ?domain=, enforces READ_DENY_CIDS & 400/405', async () => {
  const { handle } = await import('../worker/src/index.mts');
  const { fakeStore, ENV, NOW } = await import('./worker-fixtures.mts');
  const s = fakeStore();
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  const allRes = await handle(new Request('https://yataverse.com/ontology/v1/geo/domain-shards-manifest'), env, deps);
  assert.equal(allRes.status, 200);
  assert.equal(allRes.headers.get('cache-control'), 'public, max-age=300');
  const all = await allRes.json() as {
    ok: boolean;
    externalHostsAllowed: string[];
    shards: unknown[];
    selectedShards: unknown[];
  };
  assert.equal(all.ok, true);
  assert.deepEqual(all.externalHostsAllowed, []);
  assert.equal(all.shards.length, 5);
  assert.equal(all.selectedShards.length, 5);

  const kkRes = await handle(
    new Request('https://yataverse.com/ontology/v1/geo/domain-shards-manifest?domain=kinyu-kessai'),
    env,
    deps,
  );
  assert.equal(kkRes.status, 200);
  const kk = await kkRes.json() as { activeDomain: string; selectedShards: Array<{ id: string }> };
  assert.equal(kk.activeDomain, 'kinyu-kessai');
  assert.equal(kk.selectedShards.length, 1);
  assert.equal(kk.selectedShards[0]!.id, 'l0-kinyu-kessai-corridors');

  const badRes = await handle(
    new Request('https://yataverse.com/ontology/v1/geo/domain-shards-manifest?domain=nonexistent'),
    env,
    deps,
  );
  assert.equal(badRes.status, 400);

  const postRes = await handle(
    new Request('https://yataverse.com/ontology/v1/geo/domain-shards-manifest', { method: 'POST' }),
    env,
    deps,
  );
  assert.equal(postRes.status, 405);

  const deniedCid = L0_DOMAIN_SHARDS_MANIFEST.shards[0]!.cid;
  const denyRes = await handle(
    new Request('https://yataverse.com/ontology/v1/geo/domain-shards-manifest'),
    { ...env, READ_DENY_CIDS: deniedCid },
    deps,
  );
  assert.equal(denyRes.status, 451);
});
