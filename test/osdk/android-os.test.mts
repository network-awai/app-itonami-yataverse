import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createClient } from '@osdk/client';
import { catalog } from '../../examples/android-os/catalog.mts';
import { model, startAndroidCatalog, verifiedCatalog, writeAndroidCatalog } from '../../examples/android-os/build.mts';
import { verifyOntologySnapshot } from '../../src/ontology.mjs';
import { executeSql } from '../../src/ontology-sql.mjs';

const example = new URL('../../examples/android-os/', import.meta.url);
const scratch = join(import.meta.dirname, '..', '..', '.agent-output');

test('Android catalog compiles into a verified SQL snapshot with traceable relationships', async () => {
  const source = await readFile(new URL('ontology.mts', example));
  assert.equal(createHash('sha256').update(source).digest('hex'), model.source?.sha256);
  const snapshot = verifiedCatalog();
  const opts = { basisCid: snapshot.basisCid };
  assert.equal(verifiedCatalog().basisCid, opts.basisCid);
  assert.equal(snapshot.stats.facts, Object.values(catalog).flat().length);
  assert.equal(snapshot.stats.joins, model.links.filter(link => link.cardinality === 'ONE').length);
  const [coverage, verification, dependencies, editionCoverage, roles, revisions, stars, milestones] = (await readFile(new URL('queries.sql', example), 'utf8'))
    .replace(/^--.*$/gm, '').split(';').map(sql => sql.trim()).filter(Boolean);
  const domains = executeSql(snapshot, coverage, opts).rows;
  assert.equal(domains.length, catalog.AndroidDomain.length);
  assert.ok(domains.every(row => row.concepts > 0));
  const physical = executeSql(snapshot, verification, opts).rows;
  assert.equal(physical.length, catalog.AndroidVerification.filter(row => row.environment === 'physical').length);
  assert.ok(physical.some(row => row.verification_id === 'boot-7735hs' && row.url.endsWith('aosp-platform-decision-20261117.md')));
  assert.ok(executeSql(snapshot, dependencies, opts).rows.some(row =>
    row.label === 'Incremental OTA' && row.predicate === 'built_from' && row.dependency === 'target-files archive'));
  const cdd = executeSql(snapshot, editionCoverage, opts).rows;
  assert.ok(cdd.some(row => row.revision === 'Android 16' && row.requirement_id === 'cdd16-9.7-c-1-2'));
  assert.ok(cdd.some(row => row.revision === 'Android 17' && row.requirement_id === 'cdd17-9.7-c-1-2'));
  assert.equal(cdd.length, catalog.AndroidRequirement.filter(row => row.authority === 'android-cdd').length);
  const credited = executeSql(snapshot, roles, opts).rows;
  assert.ok(credited.some(row => row.engineer === 'Sophie Wilson' && row.organization === 'Acorn Computers'));
  assert.equal(credited.length, catalog.AndroidContribution.length);
  const revisionRows = executeSql(snapshot, revisions, opts).rows;
  assert.equal(revisionRows.length, catalog.AndroidRevision.length);
  assert.ok(revisionRows.every(row => /^[0-9a-f]{40}$/.test(row.sha)));
  const lineageManifest = revisionRows.filter(row => row.repository === 'LineageOS/android');
  assert.equal(lineageManifest.length, 2);
  assert.notEqual(lineageManifest.find(row => row.kind === 'branch-head').sha,
    lineageManifest.find(row => row.kind === 'awai-manifest-pin').sha);
  const pin = revisionRows.find(row => row.kind === 'awai-manifest-pin');
  assert.match(pin.source_url, /awai-os\/blob\/[0-9a-f]{40}\//);
  const starRows = executeSql(snapshot, stars, opts).rows;
  assert.equal(starRows.find(row => row.repository === 'platform/manifest').star_count, null);
  assert.equal(starRows.find(row => row.repository === 'LineageOS/android_device_virt_virtio_arm64').star_count, 0);
  assert.equal(executeSql(snapshot, milestones, opts).rows[0].occurred, '1978-06-08');
  assert.deepEqual(executeSql(snapshot, 'SELECT evidence_id FROM android_evidence', opts).rows, []);
  const liveConstraints = executeSql(snapshot,
    "SELECT capability, outcome FROM android_runtime_observation WHERE boot_mode = 'optical-ram-live' ORDER BY capability", opts).rows;
  assert.deepEqual(liveConstraints.map(row => [row.capability, row.outcome]), [
    ['ab-ota', 'unavailable'], ['boot-trust', 'limited'], ['feed-https', 'available'],
    ['nvme-access', 'unavailable'], ['volatile-data', 'limited'], ['wired-adb', 'unavailable'],
    ['wireless-adb', 'available'],
  ]);
  assert.throws(() => executeSql(snapshot, coverage, { basisCid: 'wrong-basis' }), /basis-cid-mismatch/);
  assert.throws(() => verifiedCatalog({
    ...catalog, AndroidRelationship: [{ ...catalog.AndroidRelationship[0], objectId: 'missing' }],
  }), /Dangling link/);
});

test('generated Android OSDK reads the same catalog over Yataverse Foundry v2', async (t) => {
  await mkdir(scratch, { recursive: true });
  const output = await writeAndroidCatalog(scratch);
  t.after(() => rm(output.output, { recursive: true, force: true }));
  const snapshot = verifyOntologySnapshot(await readFile(output.carPath), { expectedBasisCid: output.basisCid });
  assert.deepEqual(JSON.parse(await readFile(output.rowsPath, 'utf8')), catalog);
  const bundle = join(output.output, 'sdk.mjs');
  await build({ entryPoints: [join(output.sdkDirectory, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
  const { AndroidDomain, AndroidConcept, AndroidEvidence, AndroidVerification, AndroidRepository, AndroidRuntimeObservation,
    AndroidShipmentCheckpoint } =
    await import(pathToFileURL(bundle).href);
  const server = await startAndroidCatalog(join(output.output, 'readback-store'));
  t.after(() => server.close());
  const client = createClient(server.url, model.rid, async () => server.token);
  const domains = await client(AndroidDomain).fetchPage({ $pageSize: 100 });
  assert.equal(domains.data.length, snapshot.tables.get('android_domain').rows.length);
  const updates = await client(AndroidDomain).fetchOne('updates');
  const concepts = await updates.$link.concepts.fetchPage({ $pageSize: 100 });
  assert.equal(concepts.data.length, catalog.AndroidConcept.filter(row => row.domainId === 'updates').length);
  const incremental = await client(AndroidConcept).fetchOne('incremental-ota');
  const links = await incremental.$link.outgoingRelationships.fetchPage({ $pageSize: 10 });
  const related = await links.data[0].$link.relatedConcept.fetchOne();
  assert.equal(related.conceptId, 'target-files');
  const verification = await client(AndroidVerification).fetchOne('boot-7735hs');
  const requirement = await verification.$link.requirement.fetchOne();
  assert.equal(requirement.requirementId, 'boot-physical');
  assert.deepEqual((await client(AndroidEvidence).fetchPage({ $pageSize: 10 })).data, []);
  const nvme = await client(AndroidRuntimeObservation).fetchOne('7735-261203:nvme-access');
  assert.equal(nvme.outcome, 'unavailable');
  assert.equal((await nvme.$link.target.fetchOne()).targetId, 'awai-desktop-7735hs');
  assert.equal((await nvme.$link.source.fetchOne()).sourceId, 'awai-live-io');
  assert.equal((await nvme.$link.verification.fetchOne()).verificationId, 'live-7735-io');
  const nvmeAcceptance = await client(AndroidVerification).fetchOne('ab-7735-boot');
  assert.deepEqual((await nvmeAcceptance.$link.runtimeObservations.fetchPage()).data, []);
  const checkpoints = await client(AndroidShipmentCheckpoint).fetchPage({ $pageSize: 20 });
  assert.equal(checkpoints.data.length, 9);
  assert.deepEqual(checkpoints.data.filter(row => row.group === 'app').map(row => row.subject).sort(), [
    'network.awai.drive', 'network.awai.gaka', 'network.awai.murakumo',
    'network.awai.store', 'network.itonami.app', 'network.itonami.dougaka',
  ]);
  const ota = await client(AndroidShipmentCheckpoint).fetchOne('ota');
  assert.equal((await ota.$link.target.fetchOne()).targetId, 'awai-desktop-7735hs');
  assert.equal((await ota.$link.source.fetchOne()).sourceId, 'awai-shipment-ota');
  assert.match(ota.device, /未確認/);
  const repo = await client(AndroidRepository).fetchOne('lineage-virtio-arm64');
  const observations = await repo.$link.starObservations.fetchPage({ $pageSize: 100 });
  assert.equal(observations.data[0].starCount, 0);
  const owner = await repo.$link.organization.fetchOne();
  assert.equal(owner.organizationId, 'lineage-team');
  const pinned = (await repo.$link.revisions.fetchPage({ $pageSize: 100 })).data[0];
  assert.equal(pinned.sha, catalog.AndroidRevision.find(row => row.repositoryId === 'lineage-virtio-arm64')!.sha);
  const objectUrl = new URL(`/api/v2/ontologies/${model.id}/objects/AndroidConcept/incremental-ota`, server.url);
  assert.equal((await fetch(objectUrl)).status, 401);
  const response = await fetch(objectUrl, { headers: { authorization: `Bearer ${server.token}` } });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).conceptId, 'incremental-ota');
});
