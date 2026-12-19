import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import type { Check, CheckReport } from '@osdk/foundry.datahealth/v2';
import { Branches, Datasets, Transactions } from '@osdk/foundry.datasets';
import type { DatasetOpsMetadata } from '../../src/foundry-dataset-ops.mts';

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

const MISSING_DATASET_RID = 'ri.foundry.main.dataset.00000000-0000-0000-0000-000000000000';
const MISSING_TRANSACTION_RID = 'ri.foundry.main.transaction.00000000-0000-0000-0000-000000000000';

function createOpsHealthObserver(base: string, transport: typeof fetch, folderTags: Map<string, string>) {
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
      if ((key === 'rid' || key === 'datasetRid') && value.startsWith('ri.foundry.') && value.includes('.dataset.')) {
        return tagDataset(value);
      }
      if ((key === 'rid' || key === 'transactionRid') && value.startsWith('ri.foundry.') && value.includes('.transaction.')) {
        return tagTransaction(value);
      }
      return normalizeRidString(value);
    }
    if (Array.isArray(value)) return value.map(item => normalizeValue(item));
    if (value && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>).map(([k, v]) => [normalizeRidString(k), v] as const);
      entries.sort(([a], [b]) => a.localeCompare(b));
      const out: Record<string, unknown> = {};
      for (const [k, v] of entries) {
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
    assert.equal(url.origin, origin, 'unexpected outbound host: ' + url.origin);
    const reqBytes = new Uint8Array(await req.clone().arrayBuffer());
    const reqType = req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    let reqSummary: unknown = null;
    if (reqBytes.byteLength > 0) {
      if (reqType === 'application/json') {
        try {
          reqSummary = normalizeValue(JSON.parse(new TextDecoder().decode(reqBytes)));
        } catch {
          reqSummary = { rawText: new TextDecoder().decode(reqBytes) };
        }
      } else {
        reqSummary = { bytes: reqBytes.byteLength, sha256: digest(reqBytes) };
      }
    }

    const res = await transport(input, init);
    const resBytes = new Uint8Array(await res.clone().arrayBuffer());
    const resType = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    let resSummary: unknown = null;
    if (res.status !== 204 && resBytes.byteLength > 0) {
      if (resType === 'application/json') {
        resSummary = normalizeValue(JSON.parse(new TextDecoder().decode(resBytes)));
      } else {
        resSummary = { bytes: resBytes.byteLength, sha256: digest(resBytes) };
      }
    }

    const normPath = normalizePath(url.pathname);
    const signature = `${req.method} ${normPath}`;
    calls++;
    counts[signature] = (counts[signature] ?? 0) + 1;
    observations.push(JSON.stringify({
      method: req.method,
      path: normPath,
      search: normalizeSearch(url),
      reqType: reqBytes.byteLength > 0 ? reqType : '',
      req: reqSummary,
      status: res.status,
      resType,
      res: resSummary,
    }));
    return res;
  };

  return {
    observe,
    summary: () => ({ calls, counts, observations, digest: digest(observations.join('\n')) }),
  };
}

export type SeedDatasetOps = (datasetRid: string, ops: DatasetOpsMetadata) => void | Promise<void>;

/**
 * Verifies the final 6 Datasets v2 operations across all 3 official @osdk/client versions
 * (2.95.0 / 2.96.0 / 2.105.0) + @osdk/foundry.datasets 2.90.0:
 *   Orchestration/Builds/Jobs (4): Datasets.getSchedules, Datasets.jobs, Transactions.build, Transactions.job
 *   Data Health (2):               Datasets.getHealthChecks, Datasets.getHealthCheckReports
 */
export async function assertDatasetsOpsHealthClients(
  t: TestContext,
  base: string,
  token: string,
  transport: typeof fetch,
  seedOps: SeedDatasetOps,
) {
  const reference: string[] = [];
  for (let index = 0; index < implementations.length; index++) {
    const [version, specifier] = implementations[index];
    await t.test('Datasets v2 Ops/Health (6 ops) contract with OSDK ' + version, async sub => {
      const suffix = String(index + 1).padStart(12, '0');
      const folder = `ri.compass.main.folder.77777777-8888-9999-aaaa-${suffix}`;
      const folderTags = new Map([[folder, '<folder>']]);

      const { createPlatformClient } = await import(specifier);
      const { observe, summary } = createOpsHealthObserver(base, transport, folderTags);
      const platform = createPlatformClient(base, async () => token, undefined, observe);
      const raw = (path: string, init: RequestInit = {}) =>
        observe(new URL(path, base).toString(), init);
      const authed = (path: string, init: RequestInit = {}) =>
        raw(path, { ...init, headers: { authorization: 'Bearer ' + token, ...init.headers } });

      // 1. Create dataset, branches and transactions (committed + open + aborted)
      const ds = await Datasets.create(platform, { name: 'ops-health-ds', parentFolderRid: folder });
      await Branches.create(platform, ds.rid, { name: 'dev' });

      const tx1Open = await Transactions.create(platform, ds.rid, { transactionType: 'SNAPSHOT' });
      const tx1 = await Transactions.commit(platform, ds.rid, tx1Open.rid);
      const tx2Open = await Transactions.create(platform, ds.rid, { transactionType: 'APPEND' });
      const tx2 = await Transactions.commit(platform, ds.rid, tx2Open.rid);
      const tx3Open = await Transactions.create(platform, ds.rid, { transactionType: 'UPDATE' });
      const tx3 = await Transactions.commit(platform, ds.rid, tx3Open.rid);
      const txOpen = await Transactions.create(platform, ds.rid, { transactionType: 'APPEND' });

      const txDevOpen = await Transactions.create(platform, ds.rid, { transactionType: 'SNAPSHOT' }, { branchName: 'dev' });
      const txDev = await Transactions.commit(platform, ds.rid, txDevOpen.rid);
      const txAbortedOpen = await Transactions.create(platform, ds.rid, { transactionType: 'APPEND' }, { branchName: 'dev' });
      const txAborted = await Transactions.abort(platform, ds.rid, txAbortedOpen.rid);

      // 2. Empty / manual-upload baseline across all 6 operations
      assert.deepEqual(await Datasets.getSchedules(platform, ds.rid), { data: [] });
      assert.deepEqual(await Datasets.jobs(platform, ds.rid, { orderBy: [] }, { preview: true }), { data: [] });
      assert.equal(await Transactions.build(platform, ds.rid, tx1.rid, { preview: true }), undefined);
      assert.equal(await Transactions.job(platform, ds.rid, tx1.rid, { preview: true }), undefined);
      assert.equal(await Transactions.build(platform, ds.rid, txOpen.rid, { preview: true }), undefined);
      assert.equal(await Transactions.job(platform, ds.rid, txAborted.rid, { preview: true }), undefined);
      assert.deepEqual(await Datasets.getHealthChecks(platform, ds.rid, { preview: true }), { data: [] });
      assert.deepEqual(await Datasets.getHealthCheckReports(platform, ds.rid, { preview: true }), { data: {} });

      // 3. Populate schedules, builds, jobs, and data health checks/reports
      const schedA = 'ri.scheduler.main.schedule.00000000-0000-0000-0000-00000000000a';
      const schedB = 'ri.scheduler.main.schedule.00000000-0000-0000-0000-00000000000b';
      const schedC = 'ri.scheduler.main.schedule.00000000-0000-0000-0000-00000000000c';
      const schedDev = 'ri.scheduler.main.schedule.00000000-0000-0000-0000-00000000000d';

      const build1 = 'ri.foundry.main.build.00000000-0000-0000-0000-000000000001';
      const build2 = 'ri.foundry.main.build.00000000-0000-0000-0000-000000000002';
      const build3 = 'ri.foundry.main.build.00000000-0000-0000-0000-000000000003';
      const buildDev = 'ri.foundry.main.build.00000000-0000-0000-0000-000000000004';

      const job1 = 'ri.foundry.main.job.00000000-0000-0000-0000-000000000001';
      const job2 = 'ri.foundry.main.job.00000000-0000-0000-0000-000000000002';
      const job3 = 'ri.foundry.main.job.00000000-0000-0000-0000-000000000003';
      const jobDev = 'ri.foundry.main.job.00000000-0000-0000-0000-000000000004';

      const checkA: Check = {
        rid: 'ri.data-health.main.check.00000000-0000-0000-0000-00000000000a',
        groups: ['ri.data-health.main.check-group.00000000-0000-0000-0000-000000000001'],
        config: {
          type: 'buildStatus',
          subject: { datasetRid: ds.rid, branchId: 'master' },
          statusCheckConfig: { severity: 'CRITICAL' },
        },
        intent: 'Verify latest master build succeeds',
      };
      const reportA: CheckReport = {
        rid: 'ri.data-health.main.check-report.00000000-0000-0000-0000-00000000000a',
        check: checkA,
        result: { status: 'PASSED', message: 'Latest build succeeded' },
        createdTime: '2026-12-03T12:00:00Z',
      };

      const checkB: Check = {
        rid: 'ri.data-health.main.check.00000000-0000-0000-0000-00000000000b',
        groups: [],
        config: {
          type: 'jobDuration',
          subject: { datasetRid: ds.rid, branchId: 'master' },
          timeCheckConfig: {
            timeBounds: { timeBounds: { upperBoundInSeconds: '600' }, severity: 'MODERATE' },
          },
        },
      };
      const reportB: CheckReport = {
        rid: 'ri.data-health.main.check-report.00000000-0000-0000-0000-00000000000b',
        check: checkB,
        result: { status: 'WARNING', message: 'Duration close to threshold' },
        createdTime: '2026-12-03T12:05:00Z',
      };

      const checkC: Check = {
        rid: 'ri.data-health.main.check.00000000-0000-0000-0000-00000000000c',
        groups: [],
        config: {
          type: 'timeSinceLastUpdated',
          subject: { datasetRid: ds.rid, branchId: 'master' },
          timeCheckConfig: {
            timeBounds: { timeBounds: { upperBoundInSeconds: '86400' }, severity: 'MODERATE' },
            ignoreEmptyTransactions: true,
          },
        },
      };

      const checkDev: Check = {
        rid: 'ri.data-health.main.check.00000000-0000-0000-0000-00000000000d',
        groups: [],
        config: {
          type: 'totalColumnCount',
          subject: { datasetRid: ds.rid, branchId: 'dev' },
          columnCountConfig: { expectedValue: '4', severity: 'CRITICAL' },
        },
      };
      const reportDev: CheckReport = {
        rid: 'ri.data-health.main.check-report.00000000-0000-0000-0000-00000000000d',
        check: checkDev,
        result: { status: 'FAILED', message: 'Expected 4 columns, found 2' },
        createdTime: '2026-12-04T11:00:00Z',
      };

      await seedOps(ds.rid, {
        schedules: [
          { scheduleRid: schedC, branchName: 'master' },
          { scheduleRid: schedA, branchName: 'master' },
          { scheduleRid: schedB, branchName: 'master' },
          { scheduleRid: schedDev, branchName: 'dev' },
        ],
        jobs: [
          {
            jobRid: job1,
            buildRid: build1,
            branchName: 'master',
            transactionRid: tx1.rid,
            submittedTime: '2026-12-01T10:00:00Z',
            startedTime: '2026-12-01T10:01:00Z',
            finishedTime: '2026-12-01T10:05:00Z',
          },
          {
            jobRid: job2,
            buildRid: build2,
            branchName: 'master',
            transactionRid: tx2.rid,
            submittedTime: '2026-12-02T10:00:00Z',
            startedTime: '2026-12-02T10:01:00Z',
            finishedTime: '2026-12-02T10:03:00Z',
          },
          {
            jobRid: job3,
            buildRid: build3,
            branchName: 'master',
            submittedTime: '2026-12-03T10:00:00Z',
            startedTime: '2026-12-03T10:02:00Z',
          },
          {
            jobRid: jobDev,
            buildRid: buildDev,
            branchName: 'dev',
            transactionRid: txDev.rid,
            submittedTime: '2026-12-04T10:00:00Z',
            startedTime: '2026-12-04T10:00:30Z',
            finishedTime: '2026-12-04T10:04:00Z',
          },
        ],
        healthChecks: [
          { check: checkC, branchName: 'master' },
          { check: checkA, branchName: 'master', latestReport: reportA },
          { check: checkB, branchName: 'master', latestReport: reportB },
          { check: checkDev, branchName: 'dev', latestReport: reportDev },
        ],
      });

      // 4. Transactions.build & Transactions.job (200 RID, 204 undefined, preview check, 404s)
      assert.equal(await Transactions.build(platform, ds.rid, tx1.rid, { preview: true }), build1);
      assert.equal(await Transactions.job(platform, ds.rid, tx1.rid, { preview: true }), job1);
      assert.equal(await Transactions.build(platform, ds.rid, tx2.rid, { preview: true }), build2);
      assert.equal(await Transactions.job(platform, ds.rid, tx2.rid, { preview: true }), job2);
      assert.equal(await Transactions.build(platform, ds.rid, txDev.rid, { preview: true }), buildDev);
      assert.equal(await Transactions.job(platform, ds.rid, txDev.rid, { preview: true }), jobDev);
      assert.equal(await Transactions.build(platform, ds.rid, tx3.rid, { preview: true }), undefined);
      assert.equal(await Transactions.job(platform, ds.rid, tx3.rid, { preview: true }), undefined);

      await assert.rejects(
        Transactions.build(platform, ds.rid, tx1.rid),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        Transactions.job(platform, ds.rid, tx1.rid, { preview: false }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const buildBadQuery = await authed(`/api/v2/datasets/${ds.rid}/transactions/${tx1.rid}/build?preview=true&extra=1`);
      assert.equal(buildBadQuery.status, 400);
      assert.equal((await buildBadQuery.json()).errorName, 'UnsupportedQueryParameters');
      await assert.rejects(
        Transactions.build(platform, ds.rid, MISSING_TRANSACTION_RID, { preview: true }),
        { statusCode: 404, errorName: 'TransactionNotFound', parameters: { datasetRid: ds.rid, transactionRid: MISSING_TRANSACTION_RID } },
      );
      await assert.rejects(
        Transactions.job(platform, ds.rid, MISSING_TRANSACTION_RID, { preview: true }),
        { statusCode: 404, errorName: 'TransactionNotFound', parameters: { datasetRid: ds.rid, transactionRid: MISSING_TRANSACTION_RID } },
      );
      await assert.rejects(
        Transactions.build(platform, MISSING_DATASET_RID, tx1.rid, { preview: true }),
        { statusCode: 404, errorName: 'DatasetNotFound', parameters: { datasetRid: MISSING_DATASET_RID } },
      );
      await assert.rejects(
        Transactions.job(platform, MISSING_DATASET_RID, tx1.rid, { preview: true }),
        { statusCode: 404, errorName: 'DatasetNotFound', parameters: { datasetRid: MISSING_DATASET_RID } },
      );

      // 5. Datasets.getSchedules (@public, deterministic sort, pagination, branch scoping, errors)
      const schedPage1 = await Datasets.getSchedules(platform, ds.rid, { pageSize: 2 });
      assert.deepEqual(schedPage1.data, [schedA, schedB]);
      assert.ok(schedPage1.nextPageToken);
      const schedPage2 = await Datasets.getSchedules(platform, ds.rid, { pageSize: 2, pageToken: schedPage1.nextPageToken });
      assert.deepEqual(schedPage2, { data: [schedC] });
      assert.deepEqual(await Datasets.getSchedules(platform, ds.rid, { branchName: 'dev' }), { data: [schedDev] });

      await assert.rejects(
        Datasets.getSchedules(platform, ds.rid, { pageSize: 0 }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      await assert.rejects(
        Datasets.getSchedules(platform, ds.rid, { branchName: 'dev', pageToken: schedPage1.nextPageToken }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );
      await assert.rejects(
        Datasets.getSchedules(platform, ds.rid, { branchName: '11111111-2222-3333-4444-555555555555' }),
        { statusCode: 400, errorName: 'InvalidBranchName' },
      );
      const schedBadQuery = await authed(`/api/v2/datasets/${ds.rid}/getSchedules?unknown=1`);
      assert.equal(schedBadQuery.status, 400);
      assert.equal((await schedBadQuery.json()).errorName, 'UnsupportedQueryParameters');
      await assert.rejects(
        Datasets.getSchedules(platform, ds.rid, { branchName: 'missing' }),
        { statusCode: 404, errorName: 'BranchNotFound', parameters: { datasetRid: ds.rid, branchName: 'missing' } },
      );
      await assert.rejects(
        Datasets.getSchedules(platform, MISSING_DATASET_RID),
        { statusCode: 404, errorName: 'DatasetNotFound', parameters: { datasetRid: MISSING_DATASET_RID } },
      );

      // 6. Datasets.jobs (POST, @beta preview required, filtering, sorting, pagination, errors)
      assert.deepEqual(
        await Datasets.jobs(platform, ds.rid, { orderBy: [] }, { preview: true }),
        { data: [{ jobRid: job3 }, { jobRid: job2 }, { jobRid: job1 }] },
      );

      const jobsAscP1 = await Datasets.jobs(
        platform,
        ds.rid,
        { orderBy: [{ sortType: 'BY_STARTED_TIME', sortDirection: 'ASCENDING' }] },
        { preview: true, pageSize: 2 },
      );
      assert.deepEqual(jobsAscP1.data, [{ jobRid: job1 }, { jobRid: job2 }]);
      assert.ok(jobsAscP1.nextPageToken);
      const jobsAscP2 = await Datasets.jobs(
        platform,
        ds.rid,
        { orderBy: [{ sortType: 'BY_STARTED_TIME', sortDirection: 'ASCENDING' }] },
        { preview: true, pageSize: 2, pageToken: jobsAscP1.nextPageToken },
      );
      assert.deepEqual(jobsAscP2, { data: [{ jobRid: job3 }] });

      // Sort BY_FINISHED_TIME DESCENDING (finished jobs first: job2 finished 12-02 > job1 finished 12-01, unfinished job3 last)
      assert.deepEqual(
        await Datasets.jobs(
          platform,
          ds.rid,
          { orderBy: [{ sortType: 'BY_FINISHED_TIME', sortDirection: 'DESCENDING' }] },
          { preview: true },
        ),
        { data: [{ jobRid: job2 }, { jobRid: job1 }, { jobRid: job3 }] },
      );

      // Filter with AND timeFilter on SUBMITTED_TIME
      assert.deepEqual(
        await Datasets.jobs(
          platform,
          ds.rid,
          {
            where: {
              type: 'and',
              items: [
                { type: 'timeFilter', field: 'SUBMITTED_TIME', comparisonType: 'GTE', value: '2026-12-02T00:00:00Z' },
                { type: 'timeFilter', field: 'SUBMITTED_TIME', comparisonType: 'LT', value: '2026-12-03T00:00:00Z' },
              ],
            },
            orderBy: [],
          },
          { preview: true },
        ),
        { data: [{ jobRid: job2 }] },
      );

      // Filter with OR combining FINISHED_TIME LT and SUBMITTED_TIME GTE
      assert.deepEqual(
        await Datasets.jobs(
          platform,
          ds.rid,
          {
            where: {
              type: 'or',
              items: [
                { type: 'timeFilter', field: 'FINISHED_TIME', comparisonType: 'LT', value: '2026-12-02T00:00:00Z' },
                { type: 'timeFilter', field: 'SUBMITTED_TIME', comparisonType: 'GTE', value: '2026-12-03T00:00:00Z' },
              ],
            },
            orderBy: [],
          },
          { preview: true },
        ),
        { data: [{ jobRid: job3 }, { jobRid: job1 }] },
      );

      // Branch-scoped jobs
      assert.deepEqual(
        await Datasets.jobs(platform, ds.rid, { orderBy: [] }, { branchName: 'dev', preview: true }),
        { data: [{ jobRid: jobDev }] },
      );

      // Jobs validation & error cases
      await assert.rejects(
        Datasets.jobs(platform, ds.rid, { orderBy: [] }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        Datasets.jobs(platform, ds.rid, { orderBy: [] }, { preview: false }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      // Cross-query pageToken rejected
      await assert.rejects(
        Datasets.jobs(platform, ds.rid, { orderBy: [] }, { preview: true, pageToken: jobsAscP1.nextPageToken }),
        { statusCode: 400, errorName: 'InvalidPageToken' },
      );
      await assert.rejects(
        Datasets.jobs(platform, ds.rid, { orderBy: [] }, { preview: true, pageSize: 0 }),
        { statusCode: 400, errorName: 'InvalidPageSize' },
      );
      const jobsBadJson = await authed(`/api/v2/datasets/${ds.rid}/jobs?preview=true`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad',
      });
      assert.equal(jobsBadJson.status, 400);
      assert.equal((await jobsBadJson.json()).errorName, 'InvalidJsonBody');
      const jobsBadBody = await authed(`/api/v2/datasets/${ds.rid}/jobs?preview=true`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderBy: [{ sortType: 'INVALID', sortDirection: 'ASCENDING' }] }),
      });
      assert.equal(jobsBadBody.status, 400);
      assert.equal((await jobsBadBody.json()).errorName, 'InvalidParameterCombination');
      const jobsBadTime = await authed(`/api/v2/datasets/${ds.rid}/jobs?preview=true`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          where: { type: 'timeFilter', field: 'SUBMITTED_TIME', comparisonType: 'GTE', value: 'not-a-timestamp' },
          orderBy: [],
        }),
      });
      assert.equal(jobsBadTime.status, 400);
      assert.equal((await jobsBadTime.json()).errorName, 'InvalidParameterCombination');
      await assert.rejects(
        Datasets.jobs(platform, ds.rid, { orderBy: [] }, { branchName: 'missing', preview: true }),
        { statusCode: 404, errorName: 'BranchNotFound', parameters: { datasetRid: ds.rid, branchName: 'missing' } },
      );
      await assert.rejects(
        Datasets.jobs(platform, MISSING_DATASET_RID, { orderBy: [] }, { preview: true }),
        { statusCode: 404, errorName: 'DatasetNotFound', parameters: { datasetRid: MISSING_DATASET_RID } },
      );

      // 7. Datasets.getHealthChecks & Datasets.getHealthCheckReports (@beta preview required)
      assert.deepEqual(
        await Datasets.getHealthChecks(platform, ds.rid, { preview: true }),
        { data: [checkA.rid, checkB.rid, checkC.rid] },
      );
      assert.deepEqual(
        await Datasets.getHealthChecks(platform, ds.rid, { branchName: 'dev', preview: true }),
        { data: [checkDev.rid] },
      );
      assert.deepEqual(
        await Datasets.getHealthCheckReports(platform, ds.rid, { preview: true }),
        { data: { [checkA.rid]: reportA, [checkB.rid]: reportB } },
      );
      assert.deepEqual(
        await Datasets.getHealthCheckReports(platform, ds.rid, { branchName: 'dev', preview: true }),
        { data: { [checkDev.rid]: reportDev } },
      );

      // Data Health error cases
      await assert.rejects(
        Datasets.getHealthChecks(platform, ds.rid),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      await assert.rejects(
        Datasets.getHealthCheckReports(platform, ds.rid, { preview: false }),
        { statusCode: 400, errorName: 'PreviewModeRequired' },
      );
      const healthBadQuery = await authed(`/api/v2/datasets/${ds.rid}/getHealthChecks?preview=true&pageSize=1`);
      assert.equal(healthBadQuery.status, 400);
      assert.equal((await healthBadQuery.json()).errorName, 'UnsupportedQueryParameters');
      const reportsBadBranch = await authed(`/api/v2/datasets/${ds.rid}/getHealthCheckReports?preview=true&branchName=11111111-2222-3333-4444-555555555555`);
      assert.equal(reportsBadBranch.status, 400);
      assert.equal((await reportsBadBranch.json()).errorName, 'InvalidBranchName');
      await assert.rejects(
        Datasets.getHealthChecks(platform, ds.rid, { branchName: 'missing', preview: true }),
        { statusCode: 404, errorName: 'BranchNotFound', parameters: { datasetRid: ds.rid, branchName: 'missing' } },
      );
      await assert.rejects(
        Datasets.getHealthCheckReports(platform, ds.rid, { branchName: 'missing', preview: true }),
        { statusCode: 404, errorName: 'BranchNotFound', parameters: { datasetRid: ds.rid, branchName: 'missing' } },
      );
      await assert.rejects(
        Datasets.getHealthChecks(platform, MISSING_DATASET_RID, { preview: true }),
        { statusCode: 404, errorName: 'DatasetNotFound', parameters: { datasetRid: MISSING_DATASET_RID } },
      );
      await assert.rejects(
        Datasets.getHealthCheckReports(platform, MISSING_DATASET_RID, { preview: true }),
        { statusCode: 404, errorName: 'DatasetNotFound', parameters: { datasetRid: MISSING_DATASET_RID } },
      );

      // 8. Method validation (405) & Auth boundaries (401)
      for (const [method, path] of [
        ['POST', `/api/v2/datasets/${ds.rid}/getSchedules`],
        ['GET', `/api/v2/datasets/${ds.rid}/jobs`],
        ['POST', `/api/v2/datasets/${ds.rid}/transactions/${tx1.rid}/build`],
        ['POST', `/api/v2/datasets/${ds.rid}/transactions/${tx1.rid}/job`],
        ['POST', `/api/v2/datasets/${ds.rid}/getHealthChecks`],
        ['POST', `/api/v2/datasets/${ds.rid}/getHealthCheckReports`],
      ] as const) {
        const res = await authed(path, { method });
        assert.equal(res.status, 405, `${method} ${path}`);
        assert.equal((await res.json()).errorName, 'MethodNotAllowed');
      }

      const missingAuth = await raw(`/api/v2/datasets/${ds.rid}/getSchedules`, { method: 'GET' });
      assert.equal(missingAuth.status, 401);
      assert.equal((await missingAuth.json()).errorName, 'MissingCredentials');

      const badAuth = await raw(`/api/v2/datasets/${ds.rid}/jobs?preview=true`, {
        method: 'POST',
        headers: { authorization: 'Bearer invalid-token', 'content-type': 'application/json' },
        body: JSON.stringify({ orderBy: [] }),
      });
      assert.equal(badAuth.status, 401);
      assert.equal((await badAuth.json()).errorName, 'Default:Unauthorized');

      const result = summary();
      assert.ok(result.calls >= 60, `expected >= 60 calls, got ${result.calls}`);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((entry, i) => assert.equal(entry, reference[i], `request ${i}`));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_DATASETS_OBSERVED ' + JSON.stringify({
        version,
        suite: 'datasets_ops_health',
        calls: result.calls,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
