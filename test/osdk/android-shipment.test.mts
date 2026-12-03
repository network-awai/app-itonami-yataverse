import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createClient } from '@osdk/client';
import { generateClientSdkVersionTwoPointZero } from '@osdk/generator';
import { build } from 'esbuild';
import { join } from 'node:path';
import test from 'node:test';
import { shipmentModel, startShipmentCatalog } from '../../examples/android-os/shipment.mts';

test('7735HS shipment checkpoints link OTA and signed app progress to sources', async () => {
  const scratch = join(import.meta.dirname, '..', '..', '.agent-output');
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(join(scratch, 'shipment-test-'));
  try {
    const server = await startShipmentCatalog(join(directory, 'store'));
    try {
      const api = new URL(`/api/v2/ontologies/${shipmentModel.rid}/`, server.url);
      const headers = { authorization: `Bearer ${server.token}` };
      const read = async (route: string) => {
        const response = await fetch(new URL(route, api), { headers });
        assert.equal(response.status, 200);
        return response.json();
      };
      const { data } = await read('objects/AndroidShipmentCheckpoint');
      assert.equal(data.length, 9);
      assert.deepEqual(data.filter(row => row.group === 'app').map(row => row.subject).sort(), [
        'network.awai.drive', 'network.awai.gaka', 'network.awai.murakumo',
        'network.awai.store', 'network.itonami.app', 'network.itonami.dougaka',
      ]);
      assert.ok(data.every(row => row.targetId === 'awai-desktop-7735hs' && row.sourceId));
      const ota = await read('objects/AndroidShipmentCheckpoint/ota');
      const source = await read('objects/AndroidSource/' + ota.sourceId);
      assert.match(source.url, /AWAI-3064$/);
      assert.match(ota.device, /未確認/);
      const metadata = await read('fullMetadata');
      const sdk = join(directory, 'sdk');
      await generateClientSdkVersionTwoPointZero({ ...metadata, actionTypesFullMetadata: {} },
        shipmentModel.id, fs, sdk, 'module');
      const bundle = join(directory, 'sdk.mjs');
      await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
      const { AndroidBuildFamily, AndroidBuildTarget, AndroidSigningBaseline, AndroidAppPublisherSigning } = await import(pathToFileURL(bundle).href);
      const client = createClient(server.url, shipmentModel.rid, async () => server.token);
      const family = await client(AndroidBuildFamily).fetchOne('awai-meiji-lineage-24');
      const targets = await family.$link.buildTargets.fetchPage({ $pageSize: 10 });
      assert.deepEqual(targets.data.map(row => row.productName).sort(), [
        'lineage_Generic_x86_64', 'lineage_Generic_x86_64_awai_ab', 'lineage_lamu',
      ]);
      const moto = await client(AndroidBuildTarget).fetchOne('moto-g05-lamu');
      assert.equal(moto.priority, 'reference-only');
      assert.equal((await moto.$link.hardware.fetchOne()).architecture, 'arm64');
      const otaCandidate = await client(AndroidBuildTarget).fetchOne('7735hs-generic-awai-ab');
      assert.equal(otaCandidate.priority, 'primary-shipment');
      assert.equal((await otaCandidate.$link.hardware.fetchOne()).architecture, 'x86_64');
      const { data: baselines } = await otaCandidate.$link.signingBaselines.fetchPage();
      assert.deepEqual(baselines.map(row => row.baselineId), ['7735hs-nvme-first-product']);
      const baseline = await client(AndroidSigningBaseline).fetchOne('7735hs-nvme-first-product');
      assert.equal(baseline.approvalStatus, 'owner-approved');
      assert.equal(baseline.approvedOn, '2026-12-03');
      assert.deepEqual([baseline.signedArtifactStatus, baseline.deviceAcceptanceStatus, baseline.publicationStatus],
        ['not-yet-verified', 'not-yet-verified', 'not-yet-verified']);
      assert.match(baseline.apkApexSigning, /発行元署名は維持/);
      assert.match(baseline.otaSigning, /専用 OTA 証明書/);
      assert.match(baseline.avbSigning, /専用の製品 AVB 鍵/);
      assert.equal((await baseline.$link.buildTarget.fetchOne()).buildTargetId, otaCandidate.buildTargetId);
      const decision = await baseline.$link.decisionSource.fetchOne();
      assert.match(decision.url, /AWAI-3064#comment-/);
      assert.equal((await decision.$link.signingBaselines.fetchPage()).data[0].baselineId, baseline.baselineId);
      assert.equal((await moto.$link.signingBaselines.fetchPage()).data.length, 0);
      const publisherRows = await client(AndroidAppPublisherSigning).fetchPage({ $pageSize: 10 });
      assert.equal(publisherRows.data.length, 6);
      for (const app of publisherRows.data) {
        const checkpoint = await app.$link.shipmentCheckpoint.fetchOne();
        assert.equal(checkpoint.subject, app.packageName);
        const decisionSource = await app.$link.decisionSource.fetchOne();
        assert.match(decisionSource.url, /AWAI-4094#comment-/);
        if (app.packageName === 'network.awai.store') {
          assert.equal(app.status, 'existing-certificate-verified');
          assert.match(app.certificateEvidence, /^[a-f0-9]{64}$/);
        } else {
          assert.equal(app.status, 'creation-approved');
          assert.equal(app.role, app.packageName === 'network.awai.drive'
            ? 'Awai Android Publisher — network.awai.drive'
            : 'Awai Android Publisher — Murakumo IPC');
          assert.match(app.certificateEvidence, /作成と照合の後/);
        }
      }
      const layers = await family.$link.layers.fetchPage({ $pageSize: 10 });
      assert.equal(layers.data.find(row => row.layerId === 'release-binary').scope, 'per-target');
      assert.ok(server.snapshot.carBytes.length < 1024 * 1024);
    } finally {
      await server.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
