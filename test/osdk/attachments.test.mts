import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createAttachmentUpload, createClient, createScenario } from '@osdk/client';
import { attachmentCardinality } from '../../src/osdk/attachment-values.mts';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';

const item = { type: 'object', apiName: 'ProbeItem' } as const;
const create = { type: 'action', apiName: 'create-probe-item' } as const;
const remove = { type: 'action', apiName: 'delete-probe-item' } as const;
const api = '/api/v2/ontologies/';
const oneHour = 60 * 60 * 1000;

function attachmentModel() {
  const typed = fromMakerIr({
    objectTypes: { Test: { objectType: {
      primaryKeys: ['id'],
      propertyTypes: { id: { type: { type: 'string' } }, file: { type: { type: 'attachment' } },
        files: { type: { type: 'attachmentList' } } },
    } } },
  }, { id: 'attachments', displayName: 'Attachments', description: 'Synthetic attachment types' });
  const model = deleteProbe();
  const single = typed.objectTypes.Test.properties.file;
  const multiple = typed.objectTypes.Test.properties.files;
  const type = model.objectTypes[item.apiName];
  type.properties.document = single;
  type.properties.documents = multiple;
  const action = model.actionTypes[create.apiName];
  for (const [name, property] of [['document', single], ['documents', multiple]] as const) {
    action.parameters[name] = { dataType: property.dataType, required: false };
    action.parameterOrdering.push(name);
    const rule = action.rules[0];
    if (rule.type !== 'addObject') throw new Error('fixture must create an object');
    rule.propertyValues[name] = { type: 'parameterId', parameterId: name };
  }
  model.actionTypes['change-document'] = {
    apiName: 'change-document', displayName: 'Change document', criteria: [], parameterOrdering: ['item', 'document'],
    parameters: {
      item: { dataType: { type: 'object', objectTypeApiName: item.apiName }, required: true },
      document: { dataType: single.dataType, required: true },
    },
    rules: [{ type: 'modifyObject', objectType: item.apiName, objectParameter: 'item',
      propertyValues: { document: { type: 'parameterId', parameterId: 'document' } } }],
  };
  return model;
}

test('official SDK uploads into Actions with local persistence and attachment access following the object', async t => {
  const parent = fileURLToPath(new URL('../../.agent-output/', import.meta.url));
  mkdirSync(parent, { recursive: true });
  const dataDir = mkdtempSync(path.join(parent, 'local-attachments-'));
  const model = attachmentModel();
  assert.equal(attachmentCardinality(model.objectTypes.ProbeItem.properties.documents.dataType), 'multiple');
  let token = randomBytes(32).toString('base64url');
  let server = await startOsdkServer({ models: [model], token, dataDir, seed: false });
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const history: string[] = [];
  const uploads: string[] = [];
  const tracedFetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const response = await fetch(input, init);
    if (url.pathname.endsWith('/attachments/upload')) {
      const { rid } = await response.clone().json();
      uploads.push(rid);
      history.push('upload');
    }
    if (url.pathname.endsWith('/actions/' + create.apiName + '/apply')) history.push('apply');
    return response;
  };
  const client = () => createClient(server.url, model.rid, async () => token, undefined, tracedFetch);
  const raw = (pathname: string, init: RequestInit = {}) => fetch(new URL(pathname, server.url), {
    ...init, headers: { authorization: 'Bearer ' + token, ...init.headers },
  });
  const attachment = (rid: string) => api + 'attachments/' + rid;
  const upload = () => createAttachmentUpload(new Blob([Uint8Array.of(0, 128, 255)], { type: 'application/pdf' }), '報告.pdf');
  const empty = () => createAttachmentUpload(new Blob([]), 'empty.bin');

  await client()(create).applyAction({ itemId: 'validation', label: 'validate', weight: 1, document: upload() }, { $validateOnly: true });
  assert.equal((await raw(api + model.rid + '/objects/ProbeItem/validation')).status, 404);
  const pending = uploads[0];
  assert.equal((await raw(attachment(pending) + '/content')).status, 200);
  await client()(create).applyAction({ itemId: 'published/report', label: 'report', weight: 2, document: upload(), documents: [empty(), upload()] });
  assert.deepEqual(history, ['upload', 'apply', 'upload', 'upload', 'upload', 'apply']);
  const found = await client()(item).fetchOne('published/report');
  const rid = found.document.rid;
  assert.deepEqual(await found.document.fetchMetadata(), { rid, filename: '報告.pdf', mediaType: 'application/pdf', sizeBytes: 3 });
  const blob = await found.document.fetchContents();
  assert.equal(blob.headers.get('content-disposition'), 'attachment');
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [0, 128, 255]);
  assert.deepEqual(found.documents.map(file => file.rid), uploads.slice(2, 4));
  assert.equal((await found.documents[0].fetchMetadata()).sizeBytes, 0);
  const property = api + model.rid + '/objects/ProbeItem/published%2Freport/attachments/';
  assert.equal((await raw(property + 'documents').then(response => response.json())).data.length, 2);
  assert.equal((await raw(property + 'document/' + found.documents[0].rid + '/content')).status, 404);
  assert.equal((await fetch(new URL(attachment(rid), server.url))).status, 401);

  const actionPath = api + model.rid + '/actions/' + create.apiName;
  const json = (value: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
  const failedBatch = await raw(actionPath + '/applyBatch', json({ requests: [
    { parameters: { itemId: 'first-of-batch', label: 'valid', weight: 1, document: pending } },
    { parameters: { itemId: 'published/report', label: 'duplicate', weight: 2 } },
  ] }));
  assert.equal(failedBatch.status, 409);
  assert.equal((await raw(api + model.rid + '/objects/ProbeItem/first-of-batch')).status, 404);
  const replaceTwice = await raw(api + model.rid + '/actions/change-document/applyBatch', json({ requests: [
    { parameters: { item: 'published/report', document: pending } },
    { parameters: { item: 'published/report', document: rid } },
  ] }));
  assert.equal(replaceTwice.status, 200);
  assert.equal((await raw(attachment(pending))).status, 200, 'only the final association of an atomic batch is committed');
  const missing = await raw(actionPath + '/apply', json({ parameters: {
    itemId: 'unknown', label: 'unknown RID', weight: 1, document: 'ri.attachments.main.attachment.missing',
  } }));
  assert.equal((await missing.json()).validation.result, 'INVALID');
  const malformed = await raw(actionPath + '/apply', json({ parameters: {
    itemId: 'malformed', label: 'null attachment array member', weight: 1, documents: [pending, null],
  } }));
  assert.equal((await malformed.json()).validation.result, 'INVALID');

  const record = path.join(dataDir, '.osdk-attachments', rid);
  assert.equal(statSync(path.join(record, 'content')).mode & 0o777, 0o600);
  assert.ok(!readFileSync(path.join(record, 'attachment.json'), 'utf8').includes(token));
  const scenario = await createScenario(client());
  await scenario(create).applyAction({ itemId: 'scenario-only', label: 'scenario', weight: 1, document: upload() });
  const scoped = await scenario(item).fetchOne('scenario-only');
  assert.equal((await scoped.document.fetchMetadata()).sizeBytes, 3);
  assert.equal((await raw(api + model.rid + '/objects/ProbeItem/scenario-only')).status, 404);
  await client()(remove).applyAction({ objectToDeleteParameter: found });
  assert.equal((await raw(attachment(rid))).status, 200, 'the open Scenario still references its base attachment');
  await scenario(remove).applyAction({ objectToDeleteParameter: await scenario(item).fetchOne('published/report') });
  assert.equal((await raw(attachment(rid))).status, 404, 'an unlinked attachment is inaccessible even before its original upload expires');
  await client()(create).applyAction({ itemId: 'retained', label: 'main', weight: 1, document: upload() });
  const mainRid = (await client()(item).fetchOne('retained')).document.rid;

  await server.close();
  const oldToken = token;
  token = randomBytes(32).toString('base64url');
  server = await startOsdkServer({ models: [model], token, dataDir, seed: false });
  assert.equal((await raw(attachment(pending))).status, 404, 'rotated bearer cannot read the previous uploader’s staged file');
  assert.equal((await raw(attachment(scoped.document.rid) + '/content')).status, 200, 'the committed Scenario and bytes survive restart');
  assert.equal((await raw(attachment(mainRid) + '/content')).status, 200, 'committed main attachment survives token rotation');
  assert.equal((await raw(attachment(rid))).status, 404);
  await server.close();
  const resident = { ...model, resident: { objectTypes: ['ProbeParent'], actions: {} } };
  server = await startOsdkServer({ models: [resident], token, dataDir, seed: false, profile: 'resident' });
  assert.equal((await raw(attachment(mainRid))).status, 404, 'global RID lookup respects hidden object types');
  assert.equal((await raw(attachment(scoped.document.rid))).status, 404, 'full-profile Scenario is hidden in the resident view');
  assert.equal(existsSync(path.join(dataDir, '.osdk-attachments', scoped.document.rid, 'content')), true);
  await server.close();
  token = oldToken;
  server = await startOsdkServer({ models: [model], token, dataDir, seed: false });
  assert.equal((await raw(attachment(pending))).status, 200);
  const realNow = Date.now;
  t.mock.method(Date, 'now', () => realNow() + oneHour + 1000);
  assert.equal((await raw(attachment(pending))).status, 404);
  const cleanupTrigger = await raw(api + 'attachments/upload?filename=cleanup.bin', { method: 'POST', body: new Blob([]) });
  assert.equal(cleanupTrigger.status, 200);
  assert.equal(existsSync(path.join(dataDir, '.osdk-attachments', pending)), false);
});
