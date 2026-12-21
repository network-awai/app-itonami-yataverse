import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOntologySnapshot } from '../src/ontology.mts';
import { executeSql, SqlError } from '../src/ontology-sql.mts';
import { encodeArrowIpcStream, decodeArrowIpcStream } from '../src/ontology-flight-sql.mts';
import { declaredColumnTypes } from '../src/ontology-sql-types.mts';
import { normalizeDatasetTables, datasetSqlTable } from '../src/foundry-dataset-tables.mts';
import { putB2Payload, readB2PayloadBytes, readB2PayloadRange, b2PayloadResponse, B2PayloadError, detectB2PayloadContentKind, resolveB2PayloadRetention } from '../worker/src/b2-payload.mts';

const BODY_OK = { payloadRetentionMode: 'commercial-ok-body' as const, commercialOk: true, licenseVerified: true };

const ATTACHMENT_RID = 'ri.attachments.main.attachment.abc';
const MEDIA_REF = {
  mimeType: 'image/jpeg',
  reference: { type: 'mediaSetViewItem', mediaSetViewItem: {
    mediaSetRid: 'ri.mio.main.media-set.reports',
    mediaSetViewRid: 'ri.mio.main.view.public',
    mediaItemRid: 'ri.mio.main.media-item.main',
  } },
};

function payloadSnapshot() {
  return buildOntologySnapshot({
    id: 'payload-probe',
    objectTypes: [{ id: 'doc', name: 'Doc', attributes: {
      title: 'string', bodyText: 'string', payloadCid: 'string', contentType: 'string',
      byteLength: 'integer', binaryPayload: 'binary', attachment: 'attachment', mediaReference: 'mediaReference',
    }, key: ['title'] }],
    connectors: [{ id: 'c1', name: 'C', objectType: 'doc', status: 'implemented' }],
    facts: [{ id: 'd1', connectorId: 'c1', title: 'hello', bodyText: 'full body text', payloadCid: 'bafkreitest',
      contentType: 'application/pdf', byteLength: 123, binaryPayload: new Uint8Array([37, 80, 68, 70, 45]),
      attachment: { rid: ATTACHMENT_RID }, mediaReference: MEDIA_REF }],
    attachments: [{ rid: ATTACHMENT_RID, filename: 'report.pdf', mediaType: 'application/pdf', bytes: new Uint8Array([37, 80, 68, 70, 45]) }],
    mediaItems: [{ mediaSetRid: 'ri.mio.main.media-set.reports', mediaSetViewRids: ['ri.mio.main.view.public'],
      mediaItemRid: 'ri.mio.main.media-item.main', path: 'main.jpg', mediaType: 'image/jpeg', bytes: new Uint8Array([255, 216, 255, 233, 0, 16]) }],
  });
}

test('declaredColumnTypes keeps attachment and mediaReference as Struct descriptors', () => {
  const types = declaredColumnTypes({
    attachment: { type: 'attachment' }, mediaReference: { type: 'mediaReference' },
    files: { type: 'array', subType: { type: 'attachment' } }, binaryPayload: { type: 'binary' }, bodyText: { type: 'string' },
  });
  assert.deepEqual([...types.keys()].sort(), ['attachment', 'binaryPayload', 'bodyText', 'files', 'mediaReference']);
  assert.equal(types.get('bodyText'), 'Utf8');
  assert.equal(types.get('binaryPayload'), 'Binary');
  assert.deepEqual(types.get('attachment'), { kind: 'Struct', fields: [{ name: 'rid', type: 'Utf8' }] });
  const media = types.get('mediaReference');
  assert.ok(media && typeof media === 'object' && media.kind === 'Struct');
  assert.deepEqual(types.get('files'), { kind: 'List', element: { kind: 'Struct', fields: [{ name: 'rid', type: 'Utf8' }] } });
});

test('Ontology SQL SELECT projects bodyText payloadCid contentType byteLength Binary attachment mediaReference', () => {
  const snap = payloadSnapshot();
  const res = executeSql(snap, 'SELECT title, bodyText, payloadCid, contentType, byteLength, binaryPayload, attachment, mediaReference FROM doc', { describeResult: true });
  assert.equal(res.rowCount, 1);
  const row = res.rows[0] as Record<string, any>;
  assert.equal(row.bodyText, 'full body text');
  assert.equal(row.payloadCid, 'bafkreitest');
  assert.equal(row.contentType, 'application/pdf');
  assert.equal(row.byteLength, 123);
  assert.ok(row.binaryPayload instanceof Uint8Array);
  assert.deepEqual([...row.binaryPayload], [37, 80, 68, 70, 45]);
  assert.deepEqual(row.attachment, { rid: ATTACHMENT_RID });
  assert.deepEqual(row.mediaReference, MEDIA_REF);
  assert.equal((res.columnTypes?.get('attachment') as any)?.kind, 'Struct');
  const arrow = decodeArrowIpcStream(encodeArrowIpcStream(res));
  const arow = arrow.rows[0] as Record<string, any>;
  assert.deepEqual(arow.attachment, { rid: ATTACHMENT_RID });
  assert.deepEqual(arow.mediaReference, MEDIA_REF);
  assert.deepEqual([...arow.binaryPayload], [37, 80, 68, 70, 45]);
  const schema = new Map(arrow.schema.map((f: any) => [f.name, f]));
  assert.equal(schema.get('binaryPayload')?.type, 'Binary');
  assert.equal(schema.get('attachment')?.type, 'Struct');
  assert.equal(schema.get('mediaReference')?.type, 'Struct');
});

test('Ontology SQL still refuses writes on payload tables', () => {
  const snap = payloadSnapshot();
  for (const q of [
    "INSERT INTO doc VALUES ('x', 'y')",
    "UPDATE doc SET bodyText = 'x'",
    'DELETE FROM doc',
    'DROP TABLE doc',
  ]) {
    assert.throws(() => executeSql(snap, q), (e: any) => e instanceof SqlError && e.code === 'sql-write-refused', q);
  }
});

test('dataset tables carry payload and reference columns and reject malformed reference cells', () => {
  const fail = (code: string, msg: string): never => { throw new Error(code + ': ' + msg); };
  const good = normalizeDatasetTables({ docs: {
    columns: [
      { name: 'bodyText', type: 'string' }, { name: 'payloadCid', type: 'string' },
      { name: 'contentType', type: 'string' }, { name: 'byteLength', type: 'integer' },
      { name: 'binaryPayload', type: 'binary' }, { name: 'attachment', type: 'attachment' },
      { name: 'mediaReference', type: 'mediaReference' },
    ],
    rows: [{ bodyText: 't', payloadCid: 'bafkrei', contentType: 'application/pdf', byteLength: 5,
      binaryPayload: new Uint8Array([37, 80, 68, 70, 45]), attachment: { rid: ATTACHMENT_RID }, mediaReference: MEDIA_REF }],
  } }, 100, fail);
  const table = datasetSqlTable('docs', good.docs);
  assert.equal(table.columnTypes?.get('attachment')?.kind, 'Struct');
  assert.equal(table.columnTypes?.get('binaryPayload'), 'Binary');
  assert.throws(() => normalizeDatasetTables({ docs: {
    columns: [{ name: 'attachment', type: 'attachment' }], rows: [{ attachment: { rid: 'not-a-rid' } }],
  } }, 100, fail), /invalid-dataset-cell/);
  assert.throws(() => normalizeDatasetTables({ docs: {
    columns: [{ name: 'mediaReference', type: 'mediaReference' }], rows: [{ mediaReference: { mimeType: 'image/jpeg' } }],
  } }, 100, fail), /invalid-dataset-cell/);
});

class MemoryB2Store {
  blocks = new Map<string, Uint8Array>();
  puts = 0;
  async get(cid: string) {
    const b = this.blocks.get(cid);
    return b ? new Response(b.slice()) : new Response(null, { status: 404 });
  }
  async put(cid: string, bytes: Uint8Array) {
    this.puts += 1;
    this.blocks.set(cid, bytes.slice());
    return new Response(null, { status: 200 });
  }
  rangeAdapter(cid: string) {
    const all = this.blocks.get(cid);
    return {
      head: async () => all ? new Response(null, { headers: { 'content-length': String(all.length) } }) : new Response(null, { status: 404 }),
      getRange: async (start: number, endInclusive: number) => {
        if (!all) return new Response(null, { status: 404 });
        const part = all.subarray(start, endInclusive + 1);
        return new Response(part, { status: 206, headers: { 'content-range': 'bytes ' + start + '-' + endInclusive + '/' + all.length } });
      },
    };
  }
}

test('B2-only PDF and JPEG payloads store, manifest and read back byte-for-byte with r2Used false', async () => {
  const store = new MemoryB2Store();
  const pdf = new TextEncoder().encode('%PDF-1.7\ncollector payload');
  const prec = await putB2Payload(store, pdf, BODY_OK);
  assert.equal(prec.r2Used, false);
  assert.equal(prec.b2BackedOnly, true);
  assert.equal(prec.payloadRetentionMode, 'commercial-ok-body');
  assert.equal(prec.bodyRetained, true);
  assert.equal(prec.fullTextBytesHeld, 1);
  assert.equal(prec.piiExcluded, true);
  assert.equal(prec.contentKind, 'pdf');
  assert.equal(prec.contentType, 'application/pdf');
  assert.equal(prec.path, '/ipfs/' + prec.payloadCid);
  assert.deepEqual(await readB2PayloadBytes(store, prec), pdf);
  const jpg = new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 2, 3]);
  const jrec = await putB2Payload(store, jpg, BODY_OK);
  assert.equal(jrec.contentKind, 'jpeg');
  assert.equal(jrec.contentType, 'image/jpeg');
  assert.equal(jrec.r2Used, false);
  assert.deepEqual(await readB2PayloadBytes(store, jrec), jpg);
  const big = new Uint8Array(3000);
  big.set(pdf.subarray(0, 5));
  for (let i = 5; i < big.length; i++) big[i] = i % 251;
  const brec = await putB2Payload(store, big, { ...BODY_OK, chunkBytes: 1024 });
  assert.equal(brec.chunks.length, 3);
  assert.ok(brec.manifestCid);
  assert.deepEqual(await readB2PayloadBytes(store, brec), big);
  const ranged = await readB2PayloadRange(store.rangeAdapter(prec.payloadCid), prec);
  assert.deepEqual(ranged, pdf);
  const resp = b2PayloadResponse(pdf, prec, 'bytes=0-4');
  assert.equal(resp.status, 206);
  assert.equal(resp.headers.get('content-range'), 'bytes 0-4/' + pdf.length);
  assert.equal(resp.headers.get('x-yataverse-r2-used'), 'false');
  assert.equal(resp.headers.get('x-yataverse-b2-backed-only'), 'true');
  assert.equal(await resp.text(), '%PDF-');
  const full = b2PayloadResponse(pdf, prec, null);
  assert.equal(full.status, 200);
  assert.deepEqual(new Uint8Array(await full.arrayBuffer()), pdf);
});

test('B2 payload rejects digest mismatch, malformed sha256 and non-B2 tamper fail-closed', async () => {
  const store = new MemoryB2Store();
  const pdf = new TextEncoder().encode('%PDF-1.7\nreal');
  const rec = await putB2Payload(store, pdf, BODY_OK);
  // Tampered stored bytes no longer hash to the CID.
  store.blocks.set(rec.payloadCid, new TextEncoder().encode('%PDF-1.7\nFAKE'));
  await assert.rejects(readB2PayloadBytes(store, rec), (e: any) => e instanceof B2PayloadError && e.code === 'b2-payload-digest-mismatch');
  await assert.rejects(readB2PayloadBytes(store, { ...rec, sha256: 'xyz' }), (e: any) => e instanceof B2PayloadError && e.code === 'b2-payload-bad-sha256');
  await assert.rejects(readB2PayloadBytes(store, { ...rec, sha256: '0'.repeat(64) }), (e: any) => e instanceof B2PayloadError && (e.code === 'b2-payload-sha256-mismatch' || e.code === 'b2-payload-digest-mismatch'));
  await assert.rejects(readB2PayloadBytes(store, { payloadCid: 'not-a-cid' }), (e: any) => e instanceof B2PayloadError && e.code === 'b2-payload-bad-cid');
  // Body retention defaults to metadata-only and refuses without verified commercial rights.
  assert.equal(resolveB2PayloadRetention().fullTextBytesHeld, 0);
  assert.equal(resolveB2PayloadRetention({ payloadRetentionMode: 'commercial-ok-body' }).bodyRetained, false);
  await assert.rejects(putB2Payload(store, pdf), (e: any) => e instanceof B2PayloadError && e.code === 'b2-payload-body-retention-refused');
  await assert.rejects(putB2Payload(store, pdf, { payloadRetentionMode: 'commercial-ok-body', commercialOk: true }), (e: any) => e instanceof B2PayloadError && e.code === 'b2-payload-body-retention-refused');
});

test('B2 payload content sniffing covers JSON HTML text and binary', async () => {
  assert.equal(detectB2PayloadContentKind(new TextEncoder().encode('{"a":1}')), 'json');
  assert.equal(detectB2PayloadContentKind(new TextEncoder().encode('<html><body>x</body></html>')), 'html');
  assert.equal(detectB2PayloadContentKind(new TextEncoder().encode('plain utf8')), 'text');
  assert.equal(detectB2PayloadContentKind(new Uint8Array([0, 1, 2, 254])), 'binary');
  const store = new MemoryB2Store();
  const rec = await putB2Payload(store, new TextEncoder().encode('{"ok":true}'), BODY_OK);
  assert.equal(rec.contentType, 'application/json');
  assert.equal(rec.r2Used, false);
});


