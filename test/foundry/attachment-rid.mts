import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { createPlatformClient } from '@osdk/client';
import { get, read, uploadWithRid } from 'osdk-ontologies-293/v2/Attachment';

type Platform = ReturnType<typeof createPlatformClient>;
const conflict = { statusCode: 404, errorCode: 'NOT_FOUND', errorName: 'AttachmentRidAlreadyExists' };
const contentType = { 'Content-Type': 'application/octet-stream' };
export function assignFile(client: Platform, rid: string, data: Uint8Array<ArrayBuffer>, filename: string) {
  return uploadWithRid(client, rid, new Blob([data]), { filename, preview: true }, contentType);
}

export async function checkAssignedFile(client: Platform, rid: string, bytes: Uint8Array<ArrayBuffer>, filename: string) {
  assert.deepEqual(await get(client, rid), { rid, filename, sizeBytes: String(bytes.length), mediaType: 'application/octet-stream' });
  assert.deepEqual(new Uint8Array(await (await read(client, rid)).arrayBuffer()), bytes);
}

export async function checkAssignedUploads(client: Platform) {
  const rid = 'ri.attachments.main.attachment.' + randomUUID();
  const values = [Uint8Array.of(1, 128, 0), Uint8Array.of(2, 255, 1, 0)];
  const names = ['添付A.bin', '添付B.bin'];
  const pair = await Promise.allSettled(values.map((data, i) => assignFile(client, rid, data, names[i])));
  const winners = pair.flatMap((item, index) => item.status === 'fulfilled' ? [index] : []);
  assert.equal(winners.length, 1, JSON.stringify(pair));
  const winner = winners[0];
  const success = pair[winner], failure = pair[1 - winner];
  assert.equal(success.status, 'fulfilled');
  assert.equal(success.value.rid, rid);
  assert.equal(failure.status, 'rejected');
  assert.equal(failure.reason.statusCode, conflict.statusCode);
  assert.equal(failure.reason.errorName, conflict.errorName);
  assert.equal(failure.reason.errorCode, conflict.errorCode);
  assert.equal(failure.reason.parameters.attachmentRid, rid);
  await assert.rejects(assignFile(client, rid, new Uint8Array(), 'retry.bin'), conflict);
  await assert.rejects(assignFile(client, 'invalid', values[0], 'invalid.bin'),
    { statusCode: 400, errorName: 'InvalidAttachmentRid' });
  await checkAssignedFile(client, rid, values[winner], names[winner]);
  const empty = 'ri.attachments.main.attachment.' + randomUUID();
  await uploadWithRid(client, empty, new Blob([]), { filename: 'empty.bin' }, contentType);
  await checkAssignedFile(client, empty, new Uint8Array(), 'empty.bin');
  return { rid, bytes: values[winner], filename: names[winner], empty };
}
