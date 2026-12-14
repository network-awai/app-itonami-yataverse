import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import { Branches, Datasets, Files, Transactions } from '@osdk/foundry.datasets';

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

const MISSING_DATASET_RID = 'ri.foundry.main.dataset.00000000-0000-0000-0000-000000000000';
const MISSING_TRANSACTION_RID = 'ri.foundry.main.transaction.00000000-0000-0000-0000-000000000000';

function createDatasetsObserver(base: string, transport: typeof fetch, folderTags: Map<string, string>) {
  const origin = new URL(base).origin;
  const datasetIds = new Map<string, string>();
  const transactionIds = new Map<string, string>();
  const pageTokens = new Map<string, string>();
  const observations: string[] = [];
  const counts: Record<string, number> = {};
  let calls = 0;

  const tagDataset = (rid: string) => {
    if (rid === MISSING_DATASET_RID) return '<missing-ds>';
    let tag = datasetIds.get(rid);
    if (!tag) {
      tag = `ds${datasetIds.size + 1}`;
      datasetIds.set(rid, tag);
    }
    return tag;
  };

  const tagTransaction = (rid: string) => {
    if (rid === MISSING_TRANSACTION_RID) return '<missing-tx>';
    let tag = transactionIds.get(rid);
    if (!tag) {
      tag = `tx${transactionIds.size + 1}`;
      transactionIds.set(rid, tag);
    }
    return tag;
  };

  const tagPageToken = (token: string) => {
    let tag = pageTokens.get(token);
    if (!tag) {
      tag = `pt${pageTokens.size + 1}`;
      pageTokens.set(token, tag);
    }
    return tag;
  };

  const normalizeRidString = (value: string): string => {
    if (folderTags.has(value)) return folderTags.get(value)!;
    if (datasetIds.has(value)) return datasetIds.get(value)!;
    if (transactionIds.has(value)) return transactionIds.get(value)!;
    if (value === MISSING_DATASET_RID) return '<missing-ds>';
    if (value === MISSING_TRANSACTION_RID) return '<missing-tx>';
    return value;
  };

  const normalizePath = (pathname: string) =>
    pathname.split('/').map(segment => {
      try {
        const decoded = decodeURIComponent(segment);
        const normalized = normalizeRidString(decoded);
        return normalized === decoded ? segment : normalized;
      } catch {
        return segment;
      }
    }).join('/');

  const normalizeSearch = (url: URL) => {
    const entries = [...url.searchParams.entries()].map(([key, value]) => {
      if (key === 'pageToken') return [key, pageTokens.get(value) ?? value];
      return [key, normalizeRidString(value)];
    });
    entries.sort(([ka, va], [kb, vb]) => ka.localeCompare(kb) || va.localeCompare(vb));
    return entries;
  };

  const normalizeValue = (value: unknown, key?: string): unknown => {
    if (typeof value === 'string') {
      if (key === 'createdTime' || key === 'closedTime' || key === 'updatedTime') {
        assert.ok(Number.isFinite(Date.parse(value)), `invalid ISO timestamp for ${key}: ${value}`);
        return '<iso-time>';
      }
      if (key === 'nextPageToken') return tagPageToken(value);
      if (key === 'rid' && value.startsWith('ri.foundry.') && value.includes('.dataset.')) return tagDataset(value);
      if ((key === 'rid' || key === 'transactionRid' || key === 'startTransactionRid' || key === 'endTransactionRid')
          && value.startsWith('ri.foundry.') && value.includes('.transaction.')) {
        return tagTransaction(value);
      }
      if (key === 'datasetRid' && value.startsWith('ri.foundry.') && value.includes('.dataset.')) return tagDataset(value);
      return normalizeRidString(value);
    }
    if (Array.isArray(value)) return value.map(item => normalizeValue(item));
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) {
        if (k === 'errorInstanceId') {
          assert.equal(typeof v, 'string');
          assert.ok((v as string).length > 0);
          continue;
        }
        if (k === 'errorDescription') continue;
        out[k] = normalizeValue(v, k);
      }
      return out;
    }
    return value;
  };

  const observe: typeof fetch = async (input, init) => {
    const req = new Request(input instanceof Request ? input.clone() : input, init);
    const url = new URL(req.url);
    assert.equal(url.origin, origin);
    const reqContentType = req.headers.get('content-type');
    let normalizedReqBody: unknown = null;
    if (req.method === 'POST' || req.method === 'PUT') {
      if (reqContentType?.toLowerCase().startsWith('application/octet-stream')) {
        normalizedReqBody = { binarySha256: digest(new Uint8Array(await req.arrayBuffer())) };
      } else {
        const text = await req.text();
        if (text) {
          try {
            normalizedReqBody = normalizeValue(JSON.parse(text));
          } catch {
            normalizedReqBody = { rawText: text };
          }
        }
      }
    }
    const authHeader = req.headers.get('authorization');
    const authKind = authHeader === null ? 'missing' : authHeader.startsWith('Bearer ') ? 'bearer' : 'other';

    const response = await transport(input, init);
    const copy = response.clone();
    calls++;
    counts[copy.status] = (counts[copy.status] ?? 0) + 1;
    const resContentType = copy.headers.get('content-type');
    let result: unknown;
    if (copy.status === 204) {
      assert.equal(await copy.text(), '');
      result = null;
    } else if (resContentType?.startsWith('application/json')) {
      const json = await copy.json();
      if (copy.ok) {
        result = normalizeValue(json);
      } else {
        assert.equal(typeof json.errorName, 'string', 'error response must carry errorName');
        assert.equal(typeof json.errorCode, 'string', 'error response must carry errorCode');
        if (typeof json.errorInstanceId === 'string') assert.ok(json.errorInstanceId.length > 0);
        result = {
          errorCode: json.errorCode,
          errorName: json.errorName,
          parameters: normalizeValue(json.parameters ?? {}),
        };
      }
    } else {
      const bytes = new Uint8Array(await copy.arrayBuffer());
      result = { binarySha256: digest(bytes), byteLength: bytes.byteLength };
    }

    observations.push(digest(JSON.stringify([
      req.method,
      normalizePath(url.pathname),
      normalizeSearch(url),
      authKind,
      normalizedReqBody,
      copy.status,
      resContentType,
      copy.headers.get('cache-control'),
      result,
    ])));
    return response;
  };

  return {
    observe,
    summary: () => ({ calls, counts, observations, digest: digest(observations.join('\n')) }),
  };
}

/**
 * Verifies the 15 Datasets Core operations across all 3 official @osdk/client versions
 * (2.95.0 / 2.96.0 / 2.105.0) + @osdk/foundry.datasets 2.90.0:
 *   Dataset:     create, get
 *   Branch:      create, get, list, deleteBranch
 *   Transaction: create, get, commit, abort
 *   File:        upload, list, get, content, deleteFile
 */
export async function assertDatasetsCoreClients(
  t: TestContext,
  base: string,
  token: string,
  transport: typeof fetch,
) {
  const reference: string[] = [];
  for (let index = 0; index < implementations.length; index++) {
    const [version, specifier] = implementations[index];
    await t.test('Datasets v2 core (15 ops) contract with OSDK ' + version, async sub => {
      const suffix = String(index + 1).padStart(12, '0');
      const folderA = `ri.compass.main.folder.11111111-1111-1111-1111-${suffix}`;
      const folderB = `ri.compass.main.folder.22222222-2222-2222-2222-${suffix}`;
      const folderTags = new Map([[folderA, '<folderA>'], [folderB, '<folderB>']]);

      const { createPlatformClient } = await import(specifier);
      const { observe, summary } = createDatasetsObserver(base, transport, folderTags);
      const platform = createPlatformClient(base, async () => token, undefined, observe);
      const raw = (path: string, init: RequestInit = {}) =>
        observe(new URL(path, base).toString(), init);
      const authed = (path: string, init: RequestInit = {}) =>
        raw(path, { ...init, headers: { authorization: 'Bearer ' + token, ...init.headers } });
      const blob = (value: string) => new Blob([value], { type: 'application/octet-stream' });

      // 1. Dataset.create & Dataset.get + validation + conflict
      const created = await Datasets.create(platform, { name: 'orders', parentFolderRid: folderA });
      assert.equal(created.name, 'orders');
      assert.equal(created.parentFolderRid, folderA);
      assert.match(created.rid, /^ri\.foundry\.[a-zA-Z0-9_-]*\.dataset\.[a-zA-Z0-9_-]+$/);
      assert.deepEqual(await Datasets.get(platform, created.rid), created);

      // Duplicate name in same folder -> 409 ResourceNameAlreadyExists
      await assert.rejects(
        Datasets.create(platform, { name: 'orders', parentFolderRid: folderA }),
        { statusCode: 409, errorName: 'ResourceNameAlreadyExists', parameters: { parentFolderRid: folderA, displayName: 'orders' } },
      );

      // Same name in different folder succeeds
      const second = await Datasets.create(platform, { name: 'orders', parentFolderRid: folderB });
      assert.notEqual(second.rid, created.rid);
      assert.deepEqual(await Datasets.get(platform, second.rid), second);

      // Validation errors on Dataset.create & Dataset.get
      await assert.rejects(
        Datasets.create(platform, { name: 'bad/name', parentFolderRid: folderA }),
        { statusCode: 400, errorName: 'InvalidDatasetName' },
      );
      await assert.rejects(
        Datasets.create(platform, { name: 'valid', parentFolderRid: 'not-a-folder' }),
        { statusCode: 400, errorName: 'InvalidFolderRid' },
      );
      const badJson = await authed('/api/v2/datasets', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad',
      });
      assert.equal(badJson.status, 400);
      assert.equal((await badJson.json()).errorName, 'InvalidJsonBody');
      const extraField = await authed('/api/v2/datasets', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'x', parentFolderRid: folderA, unknown: true }),
      });
      assert.equal(extraField.status, 400);
      assert.equal((await extraField.json()).errorName, 'InvalidParameterCombination');
      const badQuery = await authed('/api/v2/datasets?extra=1', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'x', parentFolderRid: folderA }),
      });
      assert.equal(badQuery.status, 400);
      assert.equal((await badQuery.json()).errorName, 'UnsupportedQueryParameters');
      await assert.rejects(
        Datasets.get(platform, MISSING_DATASET_RID),
        { statusCode: 404, errorName: 'DatasetNotFound', parameters: { datasetRid: MISSING_DATASET_RID } },
      );

      // 2. Branch.get, Branch.list (default master + create + deterministic sort + pagination + deleteBranch)
      const masterInitial = await Branches.get(platform, created.rid, 'master');
      assert.deepEqual(masterInitial, { name: 'master' });
      assert.deepEqual(await Branches.list(platform, created.rid), { data: [{ name: 'master' }] });

      // Create branches out of alphabetical order
      const zeta = await Branches.create(platform, created.rid, { name: 'zeta' });
      const alpha = await Branches.create(platform, created.rid, { name: 'alpha' });
      const beta = await Branches.create(platform, created.rid, { name: 'beta' });
      assert.deepEqual([alpha, beta, zeta], [{ name: 'alpha' }, { name: 'beta' }, { name: 'zeta' }]);

      // Duplicate branch -> 409 BranchAlreadyExists
      await assert.rejects(
        Branches.create(platform, created.rid, { name: 'alpha' }),
        { statusCode: 409, errorName: 'BranchAlreadyExists', parameters: { datasetRid: created.rid, branchName: 'alpha' } },
      );

      // Invalid branch names (UUID & RID & empty)
      for (const bad of ['', 'ri.foundry.main.branch.1', '11111111-2222-3333-4444-555555555555']) {
        await assert.rejects(
          Branches.create(platform, created.rid, { name: bad }),
          { statusCode: 400, errorName: 'InvalidBranchName' },
        );
      }
      await assert.rejects(
        Branches.get(platform, created.rid, '11111111-2222-3333-4444-555555555555'),
        { statusCode: 400, errorName: 'InvalidBranchName' },
      );
      await assert.rejects(
        Branches.get(platform, created.rid, 'nonexistent'),
        { statusCode: 404, errorName: 'BranchNotFound', parameters: { datasetRid: created.rid, branchName: 'nonexistent' } },
      );

      // Deterministic pagination on Branch.list
      const page1 = await Branches.list(platform, created.rid, { pageSize: 2 });
      assert.deepEqual(page1.data, [{ name: 'alpha' }, { name: 'beta' }]);
      assert.ok(page1.nextPageToken);
      const page2 = await Branches.list(platform, created.rid, { pageSize: 2, pageToken: page1.nextPageToken });
      assert.deepEqual(page2, { data: [{ name: 'master' }, { name: 'zeta' }] });

      await assert.rejects(
        Branches.list(platform, created.rid, { pageSize: 0 }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        Branches.list(platform, created.rid, { pageSize: 2, pageToken: 'tampered-token' }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );

      // Default branch deletion refused; missing branch 404; custom branch deleted (204)
      await assert.rejects(
        Branches.deleteBranch(platform, created.rid, 'master'),
        { statusCode: 403, errorName: 'DeleteBranchPermissionDenied', parameters: { datasetRid: created.rid, branchName: 'master' } },
      );
      await assert.rejects(
        Branches.deleteBranch(platform, created.rid, 'nonexistent'),
        { statusCode: 404, errorName: 'BranchNotFound', parameters: { datasetRid: created.rid, branchName: 'nonexistent' } },
      );
      assert.equal(await Branches.deleteBranch(platform, created.rid, 'zeta'), undefined);
      await assert.rejects(
        Branches.get(platform, created.rid, 'zeta'),
        { statusCode: 404, errorName: 'BranchNotFound' },
      );

      // 3. Empty branch file reads + Transaction open/stage/commit + File list/get/content
      assert.deepEqual(await Files.list(platform, created.rid), { data: [] });
      await assert.rejects(
        Files.get(platform, created.rid, 'data/a.txt'),
        { statusCode: 404, errorName: 'FileNotFoundOnBranch', parameters: { datasetRid: created.rid, branchName: 'master', path: 'data/a.txt' } },
      );
      await assert.rejects(
        Files.content(platform, created.rid, 'data/a.txt'),
        { statusCode: 404, errorName: 'FileNotFoundOnBranch' },
      );
      await assert.rejects(
        Files.deleteFile(platform, created.rid, 'data/a.txt'),
        { statusCode: 404, errorName: 'FileNotFoundOnBranch' },
      );

      // Open APPEND transaction tx1 on master
      const tx1 = await Transactions.create(platform, created.rid, { transactionType: 'APPEND' });
      assert.equal(tx1.status, 'OPEN');
      assert.equal(tx1.transactionType, 'APPEND');
      assert.equal(tx1.closedTime, undefined);
      assert.deepEqual(await Transactions.get(platform, created.rid, tx1.rid), tx1);

      // Second open transaction on same branch -> 409 OpenTransactionAlreadyExists
      await assert.rejects(
        Transactions.create(platform, created.rid, { transactionType: 'UPDATE' }),
        { statusCode: 409, errorName: 'OpenTransactionAlreadyExists', parameters: { datasetRid: created.rid, branchName: 'master' } },
      );

      // Creating branch from OPEN transaction -> 400 TransactionNotCommitted
      await assert.rejects(
        Branches.create(platform, created.rid, { name: 'from-open', transactionRid: tx1.rid }),
        { statusCode: 400, errorName: 'TransactionNotCommitted', parameters: { datasetRid: created.rid, transactionRid: tx1.rid, transactionStatus: 'OPEN' } },
      );

      // Stage multiple files (including nested Unicode path & 0-byte file)
      const trickyPath = 'nested/日本語 + %.bin';
      const up1 = await Files.upload(platform, created.rid, 'data/a.txt', blob('alpha-v1'), { transactionRid: tx1.rid });
      const up2 = await Files.upload(platform, created.rid, trickyPath, blob('unicode-bytes'), { transactionRid: tx1.rid });
      const up3 = await Files.upload(platform, created.rid, 'empty.bin', blob(''), { transactionRid: tx1.rid });
      assert.equal(up1.sizeBytes, '8');
      assert.equal(up2.path, trickyPath);
      assert.equal(up3.sizeBytes, '0');

      // Duplicate file in same transaction -> 404 FileAlreadyExists
      await assert.rejects(
        Files.upload(platform, created.rid, 'data/a.txt', blob('dup'), { transactionRid: tx1.rid }),
        { statusCode: 404, errorName: 'FileAlreadyExists' },
      );
      // Wrong Content-Type -> 415 UnsupportedMediaType
      const badMedia = await authed(`/api/v2/datasets/${created.rid}/files/bad.txt/upload?transactionRid=${tx1.rid}`, {
        method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'plain',
      });
      assert.equal(badMedia.status, 415);
      assert.equal((await badMedia.json()).errorName, 'UnsupportedMediaType');
      // Invalid file path -> 400 InvalidFilePath
      await assert.rejects(
        Files.upload(platform, created.rid, '/leading-slash.txt', blob('x'), { transactionRid: tx1.rid }),
        { statusCode: 400, errorName: 'InvalidFilePath' },
      );

      // Uncommitted files not yet visible
      assert.deepEqual(await Files.list(platform, created.rid), { data: [] });
      await assert.rejects(
        Files.list(platform, created.rid, { endTransactionRid: tx1.rid }),
        { statusCode: 404, errorName: 'TransactionNotFound' },
      );

      // Commit tx1
      const tx1Committed = await Transactions.commit(platform, created.rid, tx1.rid);
      assert.equal(tx1Committed.status, 'COMMITTED');
      assert.equal(tx1Committed.createdTime, tx1.createdTime);
      assert.ok(Date.parse(tx1Committed.closedTime!) >= Date.parse(tx1.createdTime));
      assert.deepEqual(await Transactions.get(platform, created.rid, tx1.rid), tx1Committed);
      assert.deepEqual(await Branches.get(platform, created.rid, 'master'), { name: 'master', transactionRid: tx1.rid });

      // Commit / abort already committed transaction -> 400 TransactionNotOpen
      await assert.rejects(
        Transactions.commit(platform, created.rid, tx1.rid),
        { statusCode: 400, errorName: 'TransactionNotOpen', parameters: { datasetRid: created.rid, transactionRid: tx1.rid, transactionStatus: 'COMMITTED' } },
      );
      await assert.rejects(
        Transactions.abort(platform, created.rid, tx1.rid),
        { statusCode: 400, errorName: 'TransactionNotOpen', parameters: { datasetRid: created.rid, transactionRid: tx1.rid, transactionStatus: 'COMMITTED' } },
      );

      // File.list pagination + pathPrefix + File.get + File.content
      const filePage1 = await Files.list(platform, created.rid, { pageSize: 2 });
      assert.deepEqual(filePage1.data.map(f => f.path), ['data/a.txt', 'empty.bin']);
      assert.ok(filePage1.nextPageToken);
      const filePage2 = await Files.list(platform, created.rid, { pageSize: 2, pageToken: filePage1.nextPageToken });
      assert.deepEqual(filePage2.data.map(f => f.path), [trickyPath]);
      assert.equal(filePage2.nextPageToken, undefined);

      assert.deepEqual((await Files.list(platform, created.rid, { pathPrefix: 'data/' })).data.map(f => f.path), ['data/a.txt']);
      assert.deepEqual((await Files.list(platform, created.rid, { pathPrefix: 'empty.bin' })).data.map(f => f.path), ['empty.bin']);

      const fileMeta = await Files.get(platform, created.rid, trickyPath);
      assert.equal(fileMeta.path, trickyPath);
      assert.equal(fileMeta.transactionRid, tx1.rid);
      assert.equal(fileMeta.sizeBytes, '13');
      assert.equal(await (await Files.content(platform, created.rid, trickyPath)).text(), 'unicode-bytes');
      assert.equal((await (await Files.content(platform, created.rid, 'empty.bin')).arrayBuffer()).byteLength, 0);

      // 4. Branch.create from committed transaction + open-txn delete guard + abort lifecycle
      const release = await Branches.create(platform, created.rid, { name: 'release', transactionRid: tx1.rid });
      assert.deepEqual(release, { name: 'release', transactionRid: tx1.rid });
      assert.deepEqual((await Files.list(platform, created.rid, { branchName: 'release' })).data.map(f => f.path),
        ['data/a.txt', 'empty.bin', trickyPath]);

      const tx2 = await Transactions.create(platform, created.rid, { transactionType: 'UPDATE' }, { branchName: 'release' });
      // Deleting branch while transaction is OPEN -> 409 OpenTransactionAlreadyExists
      await assert.rejects(
        Branches.deleteBranch(platform, created.rid, 'release'),
        { statusCode: 409, errorName: 'OpenTransactionAlreadyExists', parameters: { datasetRid: created.rid, branchName: 'release' } },
      );
      await Files.upload(platform, created.rid, 'data/a.txt', blob('aborted-v2'), { transactionRid: tx2.rid });
      const tx2Aborted = await Transactions.abort(platform, created.rid, tx2.rid);
      assert.equal(tx2Aborted.status, 'ABORTED');
      assert.ok(Date.parse(tx2Aborted.closedTime!) >= Date.parse(tx2.createdTime));
      assert.deepEqual(await Transactions.get(platform, created.rid, tx2.rid), tx2Aborted);
      await assert.rejects(
        Transactions.commit(platform, created.rid, tx2.rid),
        { statusCode: 400, errorName: 'TransactionNotOpen', parameters: { datasetRid: created.rid, transactionRid: tx2.rid, transactionStatus: 'ABORTED' } },
      );
      await assert.rejects(
        Branches.create(platform, created.rid, { name: 'from-aborted', transactionRid: tx2.rid }),
        { statusCode: 400, errorName: 'TransactionNotCommitted', parameters: { datasetRid: created.rid, transactionRid: tx2.rid, transactionStatus: 'ABORTED' } },
      );
      // Release branch unchanged after abort
      assert.deepEqual(await Branches.get(platform, created.rid, 'release'), { name: 'release', transactionRid: tx1.rid });
      assert.equal(await (await Files.content(platform, created.rid, 'data/a.txt', { branchName: 'release' })).text(), 'alpha-v1');

      // 5. Implicit upload/delete + explicit DELETE + SNAPSHOT + historical & range reads
      const tx3File = await Files.upload(platform, created.rid, 'data/a.txt', blob('alpha-v2'));
      assert.equal((await Transactions.get(platform, created.rid, tx3File.transactionRid)).transactionType, 'UPDATE');
      assert.equal(await (await Files.content(platform, created.rid, 'data/a.txt')).text(), 'alpha-v2');
      assert.equal(await (await Files.content(platform, created.rid, 'data/a.txt', { endTransactionRid: tx1.rid })).text(), 'alpha-v1');
      assert.deepEqual(
        (await Files.list(platform, created.rid, { startTransactionRid: tx3File.transactionRid, endTransactionRid: tx3File.transactionRid })).data.map(f => f.path),
        ['data/a.txt'],
      );
      // Implicit APPEND conflict on existing file -> 404 FileAlreadyExists
      await assert.rejects(
        Files.upload(platform, created.rid, 'data/a.txt', blob('dup'), { transactionType: 'APPEND' }),
        { statusCode: 404, errorName: 'FileAlreadyExists' },
      );

      // Explicit DELETE transaction
      const tx4 = await Transactions.create(platform, created.rid, { transactionType: 'DELETE' });
      await assert.rejects(
        Files.upload(platform, created.rid, 'nope.txt', blob('x'), { transactionRid: tx4.rid }),
        { statusCode: 400, errorName: 'InvalidTransactionType' },
      );
      await assert.rejects(
        Files.deleteFile(platform, created.rid, 'missing.txt', { transactionRid: tx4.rid }),
        { statusCode: 404, errorName: 'FileNotFoundOnBranch' },
      );
      assert.equal(await Files.deleteFile(platform, created.rid, 'empty.bin', { transactionRid: tx4.rid }), undefined);
      await Transactions.commit(platform, created.rid, tx4.rid);
      assert.deepEqual((await Files.list(platform, created.rid)).data.map(f => f.path), ['data/a.txt', trickyPath]);
      assert.equal((await Files.get(platform, created.rid, 'empty.bin', { endTransactionRid: tx1.rid })).sizeBytes, '0');

      // Implicit File.deleteFile on master; release branch remains isolated
      assert.equal(await Files.deleteFile(platform, created.rid, trickyPath), undefined);
      assert.deepEqual((await Files.list(platform, created.rid)).data.map(f => f.path), ['data/a.txt']);
      assert.deepEqual((await Files.list(platform, created.rid, { branchName: 'release' })).data.map(f => f.path),
        ['data/a.txt', 'empty.bin', trickyPath]);

      // SNAPSHOT transaction resets view
      const tx5 = await Transactions.create(platform, created.rid, { transactionType: 'SNAPSHOT' });
      await Files.upload(platform, created.rid, 'snap.txt', blob('snapshot-only'), { transactionRid: tx5.rid });
      await Transactions.commit(platform, created.rid, tx5.rid);
      assert.deepEqual((await Files.list(platform, created.rid)).data.map(f => f.path), ['snap.txt']);
      assert.equal(await (await Files.content(platform, created.rid, 'snap.txt')).text(), 'snapshot-only');

      // Delete release, alpha, beta now that no transactions are open
      assert.equal(await Branches.deleteBranch(platform, created.rid, 'release'), undefined);
      assert.equal(await Branches.deleteBranch(platform, created.rid, 'alpha'), undefined);
      assert.equal(await Branches.deleteBranch(platform, created.rid, 'beta'), undefined);
      assert.deepEqual(await Branches.list(platform, created.rid), {
        data: [{ name: 'master', transactionRid: tx5.rid }],
      });

      // 6. Missing resource errors + Method validation (405) + Auth boundaries (401)
      await assert.rejects(
        Branches.create(platform, MISSING_DATASET_RID, { name: 'dev' }),
        { statusCode: 404, errorName: 'DatasetNotFound' },
      );
      await assert.rejects(
        Branches.create(platform, created.rid, { name: 'bad-tx', transactionRid: MISSING_TRANSACTION_RID }),
        { statusCode: 404, errorName: 'TransactionNotFound', parameters: { datasetRid: created.rid, transactionRid: MISSING_TRANSACTION_RID } },
      );
      await assert.rejects(
        Transactions.get(platform, created.rid, MISSING_TRANSACTION_RID),
        { statusCode: 404, errorName: 'TransactionNotFound' },
      );
      await assert.rejects(
        Transactions.commit(platform, created.rid, MISSING_TRANSACTION_RID),
        { statusCode: 404, errorName: 'TransactionNotFound' },
      );
      await assert.rejects(
        Transactions.abort(platform, created.rid, MISSING_TRANSACTION_RID),
        { statusCode: 404, errorName: 'TransactionNotFound' },
      );

      for (const [method, path] of [
        ['GET', '/api/v2/datasets'],
        ['PUT', `/api/v2/datasets/${created.rid}`],
        ['DELETE', `/api/v2/datasets/${created.rid}/branches`],
        ['POST', `/api/v2/datasets/${created.rid}/branches/master`],
        ['GET', `/api/v2/datasets/${created.rid}/transactions/${tx1.rid}/commit`],
        ['GET', `/api/v2/datasets/${created.rid}/transactions/${tx1.rid}/abort`],
        ['GET', `/api/v2/datasets/${created.rid}/files/snap.txt/upload`],
        ['POST', `/api/v2/datasets/${created.rid}/files/snap.txt/content`],
      ] as const) {
        const res = await authed(path, { method });
        assert.equal(res.status, 405, `${method} ${path}`);
        assert.equal((await res.json()).errorName, 'MethodNotAllowed');
      }

      const missingAuth = await raw(`/api/v2/datasets/${created.rid}`, { method: 'GET' });
      assert.equal(missingAuth.status, 401);
      assert.equal((await missingAuth.json()).errorName, 'MissingCredentials');

      const badAuth = await raw('/api/v2/datasets', {
        method: 'POST',
        headers: { authorization: 'Bearer invalid-token', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'unauth', parentFolderRid: folderA }),
      });
      assert.equal(badAuth.status, 401);
      assert.equal((await badAuth.json()).errorName, 'Default:Unauthorized');

      const result = summary();
      assert.ok(result.calls > 60, `expected > 60 calls, got ${result.calls}`);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((entry, i) => assert.equal(entry, reference[i], `request ${i}`));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_DATASETS_OBSERVED ' + JSON.stringify({
        version,
        suite: 'datasets_core',
        calls: result.calls,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
