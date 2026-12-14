import assert from 'node:assert/strict';
import { decode } from 'fast-png';
import { MediaSets } from './direct-client-versions.mts';

// Two by two grayscale cells covering the north-west XYZ quadrant.
export function mapImage(geographic = false, crs = geographic ? 4326 : 3857) {
  const edge = geographic ? 180 : Math.PI * 6378137;
  const top = geographic ? 90 : edge;
  const keys = [1, 1, 0, 3, 1024, 0, 1, geographic ? 2 : 1, 1025, 0, 1, 1, geographic ? 2048 : 3072, 0, 1, crs];
  const fields = 16, start = 8 + 2 + 12 * fields + 4;
  const scale = start + 16, tie = scale + 24, directory = tie + 48, pixels = directory + keys.length * 2;
  const entries = [
    [256, 4, 1, 2], [257, 4, 1, 2], [258, 3, 1, 8], [259, 3, 1, 1], [262, 3, 1, 1],
    [273, 4, 1, pixels], [277, 3, 1, 1], [278, 4, 1, 2], [279, 4, 1, 4],
    [282, 5, 1, start], [283, 5, 1, start + 8], [284, 3, 1, 1], [296, 3, 1, 1],
    [33550, 12, 3, scale], [33922, 12, 6, tie], [34735, 3, keys.length, directory],
  ];
  assert.equal(entries.length, fields);
  const bytes = new Uint8Array(pixels + 4);
  const data = new DataView(bytes.buffer);
  data.setUint32(0, 0x002a4949, true);
  data.setUint32(4, 8, true);
  data.setUint16(8, fields, true);
  for (const [i, [tag, type, count, value]] of entries.entries()) {
    const offset = 10 + i * 12;
    data.setUint16(offset, tag, true);
    data.setUint16(offset + 2, type, true);
    data.setUint32(offset + 4, count, true);
    data.setUint32(offset + 8, value, true);
  }
  for (let i = start; i < scale; i += 4) data.setUint32(i, 1, true);
  [edge / 2, top / 2, 0, 0, 0, 0, -edge, top, 0].forEach((v, i) => data.setFloat64(scale + i * 8, v, true));
  keys.forEach((v, i) => data.setUint16(directory + i * 2, v, true));
  bytes.set([19, 78, 129, 231], pixels);
  return bytes;
}

export async function checkMapImage(client: unknown, set: string, id: string, geographic = false) {
  const preview = { preview: true };
  const tile = (z: number, x: number, y: number) => MediaSets.tile(client, set, id, z, x, y, preview);
  await assert.rejects(MediaSets.tileJson(client, set, id, { preview: false }), { statusCode: 400 });
  const manifest = await (await MediaSets.tileJson(client, set, id, preview)).json();
  assert.equal(manifest.tilejson, '3.0.0');
  assert.equal(manifest.scheme, 'xyz');
  assert.deepEqual(manifest.bounds.map(Math.round), [-180, 0, 0, 85]);
  assert.equal(manifest.tiles.length, 1);
  assert.ok(manifest.tiles[0].endsWith('/items/' + id + '/tiles/{z}/{x}/{y}?preview=true'));
  const result = await tile(1, 0, 0);
  assert.equal(result.headers.get('content-type'), 'image/png');
  const image = decode(new Uint8Array(await result.arrayBuffer()));
  assert.deepEqual([image.width, image.height, image.channels], [256, 256, 4]);
  const pixel = (x: number, y: number) => image.data[(y * 256 + x) * 4];
  assert.deepEqual([pixel(0, 0), pixel(255, 0), pixel(0, 255), pixel(255, 255)], [19, 78, 129, 231]);
  assert.equal(pixel(0, 140), geographic ? 19 : 129);
  // shared.net.platformapi consumes 204 before the raw Response path.
  assert.equal(await tile(1, 1, 0), undefined);
  await assert.rejects(tile(1, 2, 0), { statusCode: 400, errorName: 'InvalidTilePath' });
  await assert.rejects(tile(-1, 0, 0), { statusCode: 400 });
}
