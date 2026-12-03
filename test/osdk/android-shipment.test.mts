import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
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
      assert.ok(server.snapshot.carBytes.length < 1024 * 1024);
    } finally {
      await server.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
