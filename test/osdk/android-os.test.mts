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
  const [coverage, verification, dependencies, editionCoverage] = (await readFile(new URL('queries.sql', example), 'utf8'))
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
  assert.deepEqual(executeSql(snapshot, 'SELECT evidence_id FROM android_evidence', opts).rows, []);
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
  const { AndroidDomain, AndroidConcept, AndroidEvidence, AndroidVerification } = await import(pathToFileURL(bundle).href);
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
  const objectUrl = new URL(`/api/v2/ontologies/${model.id}/objects/AndroidConcept/incremental-ota`, server.url);
  assert.equal((await fetch(objectUrl)).status, 401);
  const response = await fetch(objectUrl, { headers: { authorization: `Bearer ${server.token}` } });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).conceptId, 'incremental-ota');
});
