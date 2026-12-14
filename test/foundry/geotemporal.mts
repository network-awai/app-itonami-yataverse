import assert from 'node:assert/strict';
import type { createPlatformClient } from '@osdk/client';
import { loadGeotemporalSeriesEntries } from 'osdk-ontologies-293/v2/GeotemporalSeriesProperty';

const instant = (n: number) => '2026-09-15T01:02:03.00000000' + n + 'Z';
const location = (n: number) => ({ type: 'Point', coordinates: [120 + n, 20 + n, n] });
export const observations = [3, 1, 2, 4].map(n => ({
  time: instant(n), value: location(n), properties: { speed: n * 1.5, ...(n !== 2 && { bearing: n * 10 }) },
}));

export async function checkGeotemporal(client: ReturnType<typeof createPlatformClient>, ontology: string) {
  const request = {
    range: { startTime: instant(1), endTime: instant(4) }, pageSize: 2,
    additionalProperties: ['bearing', 'unavailable', 'time', 'position'],
  };
  const load = (body: Parameters<typeof loadGeotemporalSeriesEntries>[5], field = 'history', preview = true) =>
    loadGeotemporalSeriesEntries(client, ontology, 'Instrument', 'station/42', field, body, preview ? { preview } : {});
  const first = await load(request);
  assert.deepEqual(first.data, [
    { time: instant(1), position: location(1), bearing: 10 },
    { time: instant(2), position: location(2) },
  ]);
  assert.ok(first.nextPageToken);
  const next = { ...request, pageToken: first.nextPageToken };
  assert.deepEqual(await load(next), { data: [{ time: instant(3), position: location(3), bearing: 30 }] });
  const range = { startTime: instant(2), endTime: instant(3) };
  assert.deepEqual(await load({ range, additionalProperties: ['speed'] }),
    { data: [{ time: instant(2), position: location(2), speed: 3 }] });
  await assert.rejects(load({ ...next, range }), { statusCode: 400, errorName: 'InvalidPageToken' });
  await assert.rejects(load({ ...next, additionalProperties: [] }), { statusCode: 400, errorName: 'InvalidPageToken' });
  await assert.rejects(load({ ...request, range: { endTime: instant(2) } }), { statusCode: 400, errorName: 'InvalidRangeQuery' });
  await assert.rejects(load({ ...request, pageSize: 0 }), { statusCode: 400, errorName: 'InvalidPageSize' });
  await assert.rejects(load(request, 'temperature'), { statusCode: 404, errorName: 'PropertyNotFound' });
  await assert.rejects(load(request, 'history', false), { statusCode: 400, errorName: 'PreviewModeRequired' });
  return next;
}
