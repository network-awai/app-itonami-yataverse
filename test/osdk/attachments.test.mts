import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { assignFile, checkAssignedFile, checkAssignedUploads } from '../foundry/attachment-rid.mts';
import { createAttachmentUpload, createClient, createPlatformClient, createScenario } from '@osdk/client';
import { attachmentCardinality } from '../../src/osdk/attachment-values.mts';
import { ATTACHMENT_BACKUP_FORMAT, BACKUP_FORMAT, backupStores, restoreStores, verifyBackup } from '../../src/osdk/backup.mts';
import { localAttachmentDirectory } from '../../src/osdk/local-attachments.mts';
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

test('official uploadWithRid creates one immutable file across competing writes and restarts', async t => {
  const parent = fileURLToPath(new URL('../../.agent-output/', import.meta.url));
  mkdirSync(parent, { recursive: true });
  const dataDir = mkdtempSync(path.join(parent, 'assigned-attachments-'));
  const model = attachmentModel();
  const open = () => startOsdkServer({ models: [model], token, dataDir, seed: false });
  let token = randomBytes(32).toString('base64url');
  let server = await open();
  t.after(async () => { await server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const platform = () => createPlatformClient(server.url, async () => token);
  const { rid, bytes, filename, empty } = await checkAssignedUploads(platform());
  const response = await fetch(new URL(api + model.rid + '/actions/' + create.apiName + '/apply', server.url), {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ parameters: { itemId: 'assigned', label: 'assigned', weight: 1, document: rid } }),
  });
  assert.equal(response.status, 200);
  await server.close();
  token = randomBytes(32).toString('base64url');
  server = await open();
  await assert.rejects(assignFile(platform(), rid, new Uint8Array(), 'other.bin'), { errorName: 'AttachmentRidAlreadyExists' });
  await checkAssignedFile(platform(), rid, bytes, filename);
  const staged = await fetch(new URL(api + 'attachments/' + empty, server.url), { headers: { authorization: 'Bearer ' + token } });
  assert.equal(staged.status, 404);
});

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

test('online backup preserves just committed attachment bytes and restores their official SDK reads', async t => {
  const parent = fileURLToPath(new URL('../../.agent-output/', import.meta.url));
  mkdirSync(parent, { recursive: true });
  const scratch = mkdtempSync(path.join(parent, 'attachment-backup-'));
  const dataDir = path.join(scratch, 'live');
  const archive = path.join(scratch, 'backup');
  const target = path.join(scratch, 'restored');
  const model = attachmentModel();
  const token = randomBytes(32).toString('base64url');
  const live = await startOsdkServer({ models: [model], token, dataDir, seed: false });
  t.after(async () => { await live.close(); rmSync(scratch, { recursive: true, force: true }); });
  const sdk = createClient(live.url, model.rid, async () => token);
  const bytes = Buffer.from([0, 128, 255]);
  const filename = '復元.bin';
  const document = createAttachmentUpload(new Blob([bytes], { type: 'application/octet-stream' }), filename);
  await sdk(create).applyAction({ itemId: 'first', label: 'first', weight: 1, document });
  const { rid } = (await sdk(item).fetchOne('first')).document;
  await sdk(create).applyAction({ itemId: 'second', label: 'second', weight: 2, documents: [rid] });
  const pending = await fetch(new URL(api + 'attachments/upload?filename=private-draft.bin', live.url), {
    method: 'POST', headers: { authorization: 'Bearer ' + token }, body: new Blob(['draft']),
  }).then(response => response.json());
  const scenario = await createScenario(sdk);
  await scenario(create).applyAction({ itemId: 'draft-scenario', label: 'draft', weight: 3,
    document: createAttachmentUpload(new Blob(['scenario-only']), 'scenario.bin') });
  const scenarioRid = (await scenario(item).fetchOne('draft-scenario')).document.rid;

  const manifest = backupStores([model], dataDir, archive);
  assert.equal(manifest.format, ATTACHMENT_BACKUP_FORMAT);
  assert.deepEqual(Object.keys(manifest.attachments ?? {}), [rid]);
  assert.equal(manifest.attachments?.[rid].content.bytes, bytes.length);
  const archiveDir = localAttachmentDirectory(archive);
  assert.deepEqual(readdirSync(archiveDir), [rid], 'only the main backup’s distinct attachment refs are included');
  assert.ok(!existsSync(path.join(archiveDir, pending.rid)));
  assert.ok(!existsSync(path.join(archiveDir, scenarioRid)));
  const archiveFiles = path.join(archiveDir, rid);
  const metadata = JSON.parse(readFileSync(path.join(archiveFiles, 'attachment.json'), 'utf8'));
  assert.deepEqual(metadata, { rid, filename, mediaType: 'application/octet-stream', size: bytes.length, linked: true, expiresAt: 0 });
  assert.equal(statSync(path.join(archiveFiles, 'content')).mode & 0o777, 0o600);
  assert.deepEqual(verifyBackup([model], archive), manifest);
  assert.throws(() => restoreStores([model], archive, dataDir, { replace: true }), /already in use by a running server/);

  const archivedContent = path.join(archiveFiles, 'content');
  const changedBytes = Buffer.from([0, 128, 254]);
  writeFileSync(archivedContent, changedBytes);
  assert.throws(() => verifyBackup([model], archive), /attachment .* sha256/);
  assert.throws(() => restoreStores([model], archive, target), /attachment .* sha256/);
  assert.ok(!existsSync(target));
  writeFileSync(archivedContent, bytes);
  const manifestFile = path.join(archive, 'manifest.json');
  const originalManifest = readFileSync(manifestFile, 'utf8');
  writeFileSync(manifestFile, JSON.stringify({ ...manifest, format: BACKUP_FORMAT, attachments: undefined }));
  assert.throws(() => verifyBackup([model], archive), /Legacy OSDK backup cannot verify referenced attachment/);
  writeFileSync(manifestFile, originalManifest);

  restoreStores([model], archive, target);
  const targetFile = path.join(localAttachmentDirectory(target), rid, 'content');
  const targetObjects = path.join(target, model.id, 'objects.json');
  const before = readFileSync(targetObjects);
  writeFileSync(targetFile, changedBytes);
  assert.throws(() => restoreStores([model], archive, target, { replace: true }), /attachment RID conflict/);
  assert.deepEqual(readFileSync(targetFile), changedBytes);
  assert.deepEqual(readFileSync(targetObjects), before);
  assert.equal(readdirSync(target).filter(name => name.includes('pre-restore')).length, 0);
  writeFileSync(targetFile, bytes);
  const inode = statSync(targetFile).ino;
  const [replaced] = restoreStores([model], archive, target, { replace: true });
  assert.ok(replaced.movedAside && existsSync(replaced.movedAside));
  assert.equal(statSync(targetFile).ino, inode, 'a byte-identical RID is reused on replace');

  const newToken = randomBytes(32).toString('base64url');
  const restored = await startOsdkServer({ models: [model], token: newToken, dataDir: target, seed: false });
  try {
    const client = createClient(restored.url, model.rid, async () => newToken);
    for (const attachment of [(await client(item).fetchOne('first')).document, (await client(item).fetchOne('second')).documents[0]]) {
      assert.deepEqual(await attachment.fetchMetadata(), { rid, filename, mediaType: 'application/octet-stream', sizeBytes: 3 });
      assert.deepEqual(Buffer.from(await (await attachment.fetchContents()).arrayBuffer()), bytes);
    }
  } finally {
    await restored.close();
  }
  await live.close();
  rmSync(path.join(localAttachmentDirectory(dataDir), rid, 'content'));
  const incomplete = path.join(scratch, 'incomplete');
  assert.throws(() => backupStores([model], dataDir, incomplete), /ENOENT/);
  assert.ok(!existsSync(incomplete), 'a backup missing referenced bytes is not published');
});
