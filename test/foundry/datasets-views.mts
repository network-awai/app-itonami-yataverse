import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import { Branches, Datasets, Files, Views } from '@osdk/foundry.datasets';

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

const MISSING_DATASET_RID = 'ri.foundry.main.dataset.00000000-0000-0000-0000-000000000000';
const MISSING_VIEW_RID = 'ri.foundry.main.dataset.00000000-0000-0000-0000-000000000001';

function createViewsObserver(base: string, transport: typeof fetch, folderTags: Map<string, string>) {
  const origin = new URL(base).origin;
  const datasetIds = new Map<string, string>();
  const transactionIds = new Map<string, string>();
  const versionIds = new Map<string, string>();
  const observations: string[] = [];
  const counts: Record<string, number> = {};
  let calls = 0;

  const tagDataset = (rid: string) => {
    if (rid === MISSING_DATASET_RID) return '<missing-ds>';
    if (rid === MISSING_VIEW_RID) return '<missing-view>';
    let tag = datasetIds.get(rid);
    if (!tag) {
      tag = `ds${datasetIds.size + 1}`;
      datasetIds.set(rid, tag);
    }
    return tag;
  };

  const tagTransaction = (rid: string) => {
    let tag = transactionIds.get(rid);
    if (!tag) {
      tag = `tx${transactionIds.size + 1}`;
      transactionIds.set(rid, tag);
    }
    return tag;
  };

  const tagVersion = (id: string) => {
    let tag = versionIds.get(id);
    if (!tag) {
      tag = `v${versionIds.size + 1}`;
      versionIds.set(id, tag);
    }
    return tag;
  };

  const normalizeRidString = (value: string): string => {
    if (folderTags.has(value)) return folderTags.get(value)!;
    if (datasetIds.has(value)) return datasetIds.get(value)!;
    if (transactionIds.has(value)) return transactionIds.get(value)!;
    if (versionIds.has(value)) return versionIds.get(value)!;
    if (value === MISSING_DATASET_RID) return '<missing-ds>';
    if (value === MISSING_VIEW_RID) return '<missing-view>';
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
    const entries = [...url.searchParams.entries()].map(([key, value]) => [key, normalizeRidString(value)]);
    entries.sort(([ka, va], [kb, vb]) => ka.localeCompare(kb) || va.localeCompare(vb));
    return entries;
  };

  const normalizeValue = (value: unknown, key?: string): unknown => {
    if (typeof value === 'string') {
      if (key === 'createdTime' || key === 'closedTime' || key === 'updatedTime') {
        assert.ok(Number.isFinite(Date.parse(value)), `invalid ISO timestamp for ${key}: ${value}`);
        return '<iso-time>';
      }
      if (key === 'versionId') return tagVersion(value);
      if ((key === 'rid' || key === 'datasetRid' || key === 'viewDatasetRid')
          && value.startsWith('ri.foundry.') && value.includes('.dataset.')) {
        return tagDataset(value);
      }
      if ((key === 'rid' || key === 'transactionRid' || key === 'endTransactionRid')
          && value.startsWith('ri.foundry.') && value.includes('.transaction.')) {
        return tagTransaction(value);
      }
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
 * Verifies the 6 Datasets Views operations across all 3 official @osdk/client versions
 * (2.95.0 / 2.96.0 / 2.105.0) + @osdk/foundry.datasets 2.90.0:
 *   View: create, get, addBackingDatasets, replaceBackingDatasets (PUT), removeBackingDatasets, addPrimaryKey
 */
export async function assertDatasetsViewsClients(
  t: TestContext,
  base: string,
  token: string,
  transport: typeof fetch,
) {
  const reference: string[] = [];
  for (let index = 0; index < implementations.length; index++) {
    const [version, specifier] = implementations[index];
    await t.test('Datasets v2 Views (6 ops) contract with OSDK ' + version, async sub => {
      const suffix = String(index + 101).padStart(12, '0');
      const folderA = `ri.compass.main.folder.33333333-3333-3333-3333-${suffix}`;
      const folderB = `ri.compass.main.folder.44444444-4444-4444-4444-${suffix}`;
      const folderTags = new Map([[folderA, '<folderA>'], [folderB, '<folderB>']]);

      const { createPlatformClient } = await import(specifier);
      const { observe, summary } = createViewsObserver(base, transport, folderTags);
      const platform = createPlatformClient(base, async () => token, undefined, observe);
      const raw = (path: string, init: RequestInit = {}) =>
        observe(new URL(path, base).toString(), init);
      const authed = (path: string, init: RequestInit = {}) =>
        raw(path, { ...init, headers: { authorization: 'Bearer ' + token, ...init.headers } });
      const blob = (value: string) => new Blob([value], { type: 'application/octet-stream' });

      // Setup backing datasets with branches and schemas for primary key validation
      const ds1 = await Datasets.create(platform, { name: 'backing-one', parentFolderRid: folderA });
      const ds2 = await Datasets.create(platform, { name: 'backing-two', parentFolderRid: folderA });
      await Branches.create(platform, ds2.rid, { name: 'dev' });

      await Files.upload(platform, ds1.rid, 'rows.csv', blob('1,alice,1.5,false,2026-01-01T00:00:00Z\n'));
      await Datasets.putSchema(platform, ds1.rid, {
        dataframeReader: 'CSV',
        schema: {
          fieldSchemaList: [
            { name: 'id', type: 'LONG', nullable: false },
            { name: 'name', type: 'STRING', nullable: false },
            { name: 'score', type: 'DOUBLE', nullable: true },
            { name: 'is_deleted', type: 'BOOLEAN', nullable: false },
            { name: 'updated_at', type: 'TIMESTAMP', nullable: false },
          ],
        },
      });
      await Files.upload(platform, ds2.rid, 'rows.csv', blob('2,bob,2.5,false,2026-01-02T00:00:00Z\n'));
      await Datasets.putSchema(platform, ds2.rid, {
        dataframeReader: 'CSV',
        schema: {
          fieldSchemaList: [
            { name: 'id', type: 'LONG', nullable: false },
            { name: 'name', type: 'STRING', nullable: false },
            { name: 'score', type: 'DOUBLE', nullable: true },
            { name: 'is_deleted', type: 'BOOLEAN', nullable: false },
            { name: 'updated_at', type: 'TIMESTAMP', nullable: false },
          ],
        },
      });

      // 1. View.create (empty backing datasets) & View.get
      const emptyView = await Views.create(platform, {
        parentFolderRid: folderA,
        viewName: 'empty-view',
        backingDatasets: [],
      });
      assert.equal(emptyView.viewName, 'empty-view');
      assert.equal(emptyView.parentFolderRid, folderA);
      assert.equal(emptyView.branch, 'master');
      assert.deepEqual(emptyView.backingDatasets, []);
      assert.equal(emptyView.primaryKey, undefined);
      assert.match(emptyView.datasetRid, /^ri\.foundry\.[a-zA-Z0-9_-]*\.dataset\.[a-zA-Z0-9_-]+$/);

      assert.deepEqual(await Views.get(platform, emptyView.datasetRid), emptyView);
      assert.deepEqual(await Views.get(platform, emptyView.datasetRid, { branch: 'master' }), emptyView);

      // Interop: Datasets.get sees the view as a dataset; Datasets.readTable rejects views with DatasetReadNotSupported
      assert.deepEqual(await Datasets.get(platform, emptyView.datasetRid), {
        rid: emptyView.datasetRid,
        name: 'empty-view',
        parentFolderRid: folderA,
      });
      await assert.rejects(
        Datasets.readTable(platform, emptyView.datasetRid, { format: 'ARROW', columns: [] }),
        { statusCode: 400, errorName: 'DatasetReadNotSupported', parameters: { datasetRid: emptyView.datasetRid } },
      );

      // View.get error cases: missing branch, regular dataset RID, missing view RID, invalid branch
      await assert.rejects(
        Views.get(platform, emptyView.datasetRid, { branch: 'nonexistent' }),
        { statusCode: 404, errorName: 'ViewNotFound', parameters: { viewDatasetRid: emptyView.datasetRid, branch: 'nonexistent' } },
      );
      await assert.rejects(
        Views.get(platform, ds1.rid),
        { statusCode: 404, errorName: 'ViewNotFound', parameters: { viewDatasetRid: ds1.rid, branch: 'master' } },
      );
      await assert.rejects(
        Views.get(platform, MISSING_VIEW_RID),
        { statusCode: 404, errorName: 'ViewNotFound', parameters: { viewDatasetRid: MISSING_VIEW_RID, branch: 'master' } },
      );
      await assert.rejects(
        Views.get(platform, emptyView.datasetRid, { branch: '11111111-2222-3333-4444-555555555555' }),
        { statusCode: 400, errorName: 'InvalidBranchName' },
      );

      // Name conflict with existing view and existing dataset -> 409 ResourceNameAlreadyExists
      await assert.rejects(
        Views.create(platform, { parentFolderRid: folderA, viewName: 'empty-view', backingDatasets: [] }),
        { statusCode: 409, errorName: 'ResourceNameAlreadyExists', parameters: { parentFolderRid: folderA, displayName: 'empty-view' } },
      );
      await assert.rejects(
        Views.create(platform, { parentFolderRid: folderA, viewName: 'backing-one', backingDatasets: [] }),
        { statusCode: 409, errorName: 'ResourceNameAlreadyExists', parameters: { parentFolderRid: folderA, displayName: 'backing-one' } },
      );

      // View.create validation errors
      await assert.rejects(
        Views.create(platform, { parentFolderRid: 'bad-folder', viewName: 'v', backingDatasets: [] }),
        { statusCode: 400, errorName: 'InvalidFolderRid' },
      );
      await assert.rejects(
        Views.create(platform, { parentFolderRid: folderA, viewName: 'bad/view', backingDatasets: [] }),
        { statusCode: 400, errorName: 'InvalidDatasetName' },
      );
      await assert.rejects(
        Views.create(platform, {
          parentFolderRid: folderA,
          viewName: 'bad-backing',
          backingDatasets: [{ datasetRid: MISSING_DATASET_RID, stopPropagatingMarkingIds: [] }],
        }),
        { statusCode: 400, errorName: 'InvalidViewBackingDataset' },
      );
      await assert.rejects(
        Views.create(platform, {
          parentFolderRid: folderA,
          viewName: 'bad-backing-branch',
          backingDatasets: [{ datasetRid: ds1.rid, branch: 'missing', stopPropagatingMarkingIds: [] }],
        }),
        { statusCode: 400, errorName: 'InvalidViewBackingDataset' },
      );
      await assert.rejects(
        Views.create(platform, {
          parentFolderRid: folderA,
          viewName: 'pk-no-backing',
          backingDatasets: [],
          primaryKey: { columns: ['id'], resolution: { type: 'unique' } },
        }),
        { statusCode: 400, errorName: 'ViewPrimaryKeyRequiresBackingDatasets' },
      );

      // 2. View.addPrimaryKey on empty view -> 400 ViewPrimaryKeyRequiresBackingDatasets
      await assert.rejects(
        Views.addPrimaryKey(platform, emptyView.datasetRid, {
          primaryKey: { columns: ['id'], resolution: { type: 'unique' } },
        }),
        { statusCode: 400, errorName: 'ViewPrimaryKeyRequiresBackingDatasets' },
      );

      // 3. View.addBackingDatasets (with deduplication & cross-branch backing)
      const afterAdd1 = await Views.addBackingDatasets(platform, emptyView.datasetRid, {
        backingDatasets: [
          { datasetRid: ds1.rid, stopPropagatingMarkingIds: ['marking-a'] },
          { datasetRid: ds1.rid, branch: 'master', stopPropagatingMarkingIds: ['marking-ignored'] },
          { datasetRid: ds2.rid, branch: 'dev', stopPropagatingMarkingIds: [] },
        ],
      });
      assert.deepEqual(afterAdd1.backingDatasets, [
        { datasetRid: ds1.rid, branch: 'master', stopPropagatingMarkingIds: ['marking-a'] },
        { datasetRid: ds2.rid, branch: 'dev', stopPropagatingMarkingIds: [] },
      ]);

      // Adding already-present (ds1, master) ignored; adding (ds2, master) appends
      const afterAdd2 = await Views.addBackingDatasets(platform, emptyView.datasetRid, {
        backingDatasets: [
          { datasetRid: ds1.rid, branch: 'master', stopPropagatingMarkingIds: [] },
          { datasetRid: ds2.rid, stopPropagatingMarkingIds: ['marking-b'] },
        ],
      });
      assert.deepEqual(afterAdd2.backingDatasets, [
        { datasetRid: ds1.rid, branch: 'master', stopPropagatingMarkingIds: ['marking-a'] },
        { datasetRid: ds2.rid, branch: 'dev', stopPropagatingMarkingIds: [] },
        { datasetRid: ds2.rid, branch: 'master', stopPropagatingMarkingIds: ['marking-b'] },
      ]);

      // Self-reference and missing backing dataset rejected
      await assert.rejects(
        Views.addBackingDatasets(platform, emptyView.datasetRid, {
          backingDatasets: [{ datasetRid: emptyView.datasetRid, stopPropagatingMarkingIds: [] }],
        }),
        { statusCode: 400, errorName: 'InvalidViewBackingDataset' },
      );
      await assert.rejects(
        Views.addBackingDatasets(platform, emptyView.datasetRid, {
          backingDatasets: [{ datasetRid: MISSING_DATASET_RID, stopPropagatingMarkingIds: [] }],
        }),
        { statusCode: 400, errorName: 'InvalidViewBackingDataset' },
      );

      // 4. View.removeBackingDatasets (removes matching; non-existent dataset is a no-op with 200)
      const afterRemove = await Views.removeBackingDatasets(platform, emptyView.datasetRid, {
        backingDatasets: [
          { datasetRid: ds2.rid, branch: 'dev', stopPropagatingMarkingIds: [] },
          { datasetRid: MISSING_DATASET_RID, stopPropagatingMarkingIds: [] },
        ],
      });
      assert.deepEqual(afterRemove.backingDatasets, [
        { datasetRid: ds1.rid, branch: 'master', stopPropagatingMarkingIds: ['marking-a'] },
        { datasetRid: ds2.rid, branch: 'master', stopPropagatingMarkingIds: ['marking-b'] },
      ]);

      // 5. View.addPrimaryKey validation against backing dataset schemas + success + conflict on second add
      await assert.rejects(
        Views.addPrimaryKey(platform, emptyView.datasetRid, {
          primaryKey: { columns: [], resolution: { type: 'unique' } },
        }),
        { statusCode: 400, errorName: 'ViewPrimaryKeyMustContainAtLeastOneColumn' },
      );
      await assert.rejects(
        Views.addPrimaryKey(platform, emptyView.datasetRid, {
          primaryKey: { columns: ['id', 'ghost_col'], resolution: { type: 'unique' } },
        }),
        { statusCode: 400, errorName: 'NotAllColumnsInPrimaryKeyArePresent', parameters: { primaryKeyColumns: ['id', 'ghost_col'], missingColumns: ['ghost_col'] } },
      );
      await assert.rejects(
        Views.addPrimaryKey(platform, emptyView.datasetRid, {
          primaryKey: { columns: ['score'], resolution: { type: 'unique' } },
        }),
        { statusCode: 400, errorName: 'InvalidViewPrimaryKeyColumnType', parameters: { primaryKeyColumns: ['score'], invalidColumns: ['score'] } },
      );
      await assert.rejects(
        Views.addPrimaryKey(platform, emptyView.datasetRid, {
          primaryKey: {
            columns: ['id'],
            resolution: {
              type: 'duplicate',
              deletionColumn: 'no_such_flag',
              resolutionStrategy: { type: 'latestWins', columns: ['updated_at'] },
            },
          },
        }),
        { statusCode: 400, errorName: 'ViewPrimaryKeyDeletionColumnNotInDatasetSchema', parameters: { deletionColumn: 'no_such_flag' } },
      );
      await assert.rejects(
        Views.addPrimaryKey(platform, emptyView.datasetRid, {
          primaryKey: {
            columns: ['id'],
            resolution: {
              type: 'duplicate',
              deletionColumn: 'name',
              resolutionStrategy: { type: 'latestWins', columns: ['updated_at'] },
            },
          },
        }),
        { statusCode: 400, errorName: 'InvalidViewPrimaryKeyDeletionColumn', parameters: { deletionColumn: 'name', deletionColumnType: 'STRING' } },
      );

      const withPk = await Views.addPrimaryKey(platform, emptyView.datasetRid, {
        primaryKey: { columns: ['id'], resolution: { type: 'unique' } },
      });
      assert.deepEqual(withPk.primaryKey, { columns: ['id'], resolution: { type: 'unique' } });
      assert.deepEqual(await Views.get(platform, emptyView.datasetRid), withPk);

      // Adding primary key a second time -> 409 ViewPrimaryKeyCannotBeModified
      await assert.rejects(
        Views.addPrimaryKey(platform, emptyView.datasetRid, {
          primaryKey: { columns: ['name'], resolution: { type: 'unique' } },
        }),
        { statusCode: 409, errorName: 'ViewPrimaryKeyCannotBeModified' },
      );

      // 6. View.replaceBackingDatasets (PUT)
      await assert.rejects(
        Views.replaceBackingDatasets(platform, emptyView.datasetRid, { backingDatasets: [] }),
        { statusCode: 400, errorName: 'ViewPrimaryKeyRequiresBackingDatasets' },
      );
      const afterReplace = await Views.replaceBackingDatasets(platform, emptyView.datasetRid, {
        backingDatasets: [
          { datasetRid: ds2.rid, branch: 'master', stopPropagatingMarkingIds: ['marking-c'] },
          { datasetRid: ds2.rid, stopPropagatingMarkingIds: ['marking-dup'] },
        ],
      });
      assert.deepEqual(afterReplace.backingDatasets, [
        { datasetRid: ds2.rid, branch: 'master', stopPropagatingMarkingIds: ['marking-c'] },
      ]);
      assert.deepEqual(afterReplace.primaryKey, { columns: ['id'], resolution: { type: 'unique' } });

      // 7. View.create with custom branch + inline duplicate/latestWins primaryKey + same name in folderB
      const customView = await Views.create(platform, {
        parentFolderRid: folderB,
        viewName: 'empty-view',
        branch: 'staging',
        backingDatasets: [
          { datasetRid: ds1.rid, stopPropagatingMarkingIds: [] },
        ],
        primaryKey: {
          columns: ['id', 'name'],
          resolution: {
            type: 'duplicate',
            deletionColumn: 'is_deleted',
            resolutionStrategy: { type: 'latestWins', columns: ['updated_at'] },
          },
        },
      });
      assert.equal(customView.branch, 'staging');
      assert.deepEqual(await Views.get(platform, customView.datasetRid, { branch: 'staging' }), customView);
      await assert.rejects(
        Views.get(platform, customView.datasetRid),
        { statusCode: 404, errorName: 'ViewNotFound', parameters: { viewDatasetRid: customView.datasetRid, branch: 'master' } },
      );

      // 8. Missing view on mutation endpoints + raw JSON / query / 405 / 401 checks
      await assert.rejects(
        Views.addBackingDatasets(platform, MISSING_VIEW_RID, { backingDatasets: [{ datasetRid: ds1.rid, stopPropagatingMarkingIds: [] }] }),
        { statusCode: 404, errorName: 'ViewNotFound', parameters: { viewDatasetRid: MISSING_VIEW_RID, branch: 'master' } },
      );
      await assert.rejects(
        Views.replaceBackingDatasets(platform, MISSING_VIEW_RID, { backingDatasets: [{ datasetRid: ds1.rid, stopPropagatingMarkingIds: [] }] }),
        { statusCode: 404, errorName: 'ViewNotFound', parameters: { viewDatasetRid: MISSING_VIEW_RID, branch: 'master' } },
      );
      await assert.rejects(
        Views.removeBackingDatasets(platform, MISSING_VIEW_RID, { backingDatasets: [] }),
        { statusCode: 404, errorName: 'ViewNotFound', parameters: { viewDatasetRid: MISSING_VIEW_RID, branch: 'master' } },
      );
      await assert.rejects(
        Views.addPrimaryKey(platform, MISSING_VIEW_RID, { primaryKey: { columns: ['id'], resolution: { type: 'unique' } } }),
        { statusCode: 404, errorName: 'ViewNotFound', parameters: { viewDatasetRid: MISSING_VIEW_RID, branch: 'master' } },
      );

      const badJson = await authed('/api/v2/datasets/views', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{broken',
      });
      assert.equal(badJson.status, 400);
      assert.equal((await badJson.json()).errorName, 'InvalidJsonBody');

      const extraField = await authed('/api/v2/datasets/views', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ parentFolderRid: folderA, viewName: 'extra', backingDatasets: [], unknown: 1 }),
      });
      assert.equal(extraField.status, 400);
      assert.equal((await extraField.json()).errorName, 'InvalidParameterCombination');

      const badQuery = await authed(`/api/v2/datasets/views/${emptyView.datasetRid}?extra=1`, { method: 'GET' });
      assert.equal(badQuery.status, 400);
      assert.equal((await badQuery.json()).errorName, 'UnsupportedQueryParameters');

      for (const [method, path] of [
        ['GET', '/api/v2/datasets/views'],
        ['POST', `/api/v2/datasets/views/${emptyView.datasetRid}`],
        ['GET', `/api/v2/datasets/views/${emptyView.datasetRid}/addBackingDatasets`],
        ['POST', `/api/v2/datasets/views/${emptyView.datasetRid}/replaceBackingDatasets`],
        ['PUT', `/api/v2/datasets/views/${emptyView.datasetRid}/removeBackingDatasets`],
        ['PUT', `/api/v2/datasets/views/${emptyView.datasetRid}/addPrimaryKey`],
      ] as const) {
        const res = await authed(path, { method });
        assert.equal(res.status, 405, `${method} ${path}`);
        assert.equal((await res.json()).errorName, 'MethodNotAllowed');
      }

      const missingAuth = await raw(`/api/v2/datasets/views/${emptyView.datasetRid}`, { method: 'GET' });
      assert.equal(missingAuth.status, 401);
      assert.equal((await missingAuth.json()).errorName, 'MissingCredentials');

      const badAuth = await raw('/api/v2/datasets/views', {
        method: 'POST',
        headers: { authorization: 'Bearer invalid-token', 'content-type': 'application/json' },
        body: JSON.stringify({ parentFolderRid: folderA, viewName: 'unauth', backingDatasets: [] }),
      });
      assert.equal(badAuth.status, 401);
      assert.equal((await badAuth.json()).errorName, 'Default:Unauthorized');

      const result = summary();
      assert.ok(result.calls >= 45, `expected >= 45 calls, got ${result.calls}`);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((entry, i) => assert.equal(entry, reference[i], `request ${i}`));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_DATASETS_OBSERVED ' + JSON.stringify({
        version,
        suite: 'datasets_views',
        calls: result.calls,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
