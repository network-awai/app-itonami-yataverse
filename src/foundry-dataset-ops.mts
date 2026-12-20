import type { Check, CheckReport } from '@osdk/foundry.datahealth/v2';
import type {
  GetDatasetJobsQuery,
  GetDatasetJobsRequest,
  GetDatasetJobsSort,
  JobDetails,
} from '@osdk/foundry.datasets';
import { isDatasetBranch, isDatasetTransactionRid, looksLikeDatasetResourceId } from './foundry-dataset-reference.mts';
import { transactionTimestampNanos } from './foundry-dataset-schema.mts';
import { compareCodeUnits } from './ontology.mts';
import { StoreError } from './osdk/store.mts';

export const ORCHESTRATION_READ_SCOPE = 'api:orchestration-read';
export const DATA_HEALTH_READ_SCOPE = 'api:data-health-read';
export const DATASET_OPS_BODY_LIMIT = 64 * 1024;

const MAX_JOBS_QUERY_DEPTH = 16;
const MAX_JOBS_QUERY_NODES = 128;
const MAX_JOBS_SORT_ITEMS = 16;

const datasetGetSchedulesRoute = /^\/api\/v2\/datasets\/([^/]+)\/getSchedules$/;
const datasetJobsRoute = /^\/api\/v2\/datasets\/([^/]+)\/jobs$/;
const datasetHealthChecksRoute = /^\/api\/v2\/datasets\/([^/]+)\/getHealthChecks$/;
const datasetHealthCheckReportsRoute = /^\/api\/v2\/datasets\/([^/]+)\/getHealthCheckReports$/;
const transactionOpsRoute = /^\/api\/v2\/datasets\/([^/]+)\/transactions\/([^/]+)\/(build|job)$/;

const scheduleRidPattern = /^ri\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]*\.schedule\.[a-zA-Z0-9_-]+$/;
const buildRidPattern = /^ri\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]*\.build\.[a-zA-Z0-9_-]+$/;
const jobRidPattern = /^ri\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]*\.job\.[a-zA-Z0-9_-]+$/;
const checkRidPattern = /^ri\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]*\.check\.[a-zA-Z0-9_-]+$/;
const checkReportRidPattern = /^ri\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]*\.check-report\.[a-zA-Z0-9_-]+$/;

const VALID_TIME_FILTER_FIELDS = new Set(['SUBMITTED_TIME', 'FINISHED_TIME']);
const VALID_COMPARISON_TYPES = new Set(['GTE', 'LT']);
const VALID_SORT_TYPES = new Set(['BY_STARTED_TIME', 'BY_FINISHED_TIME']);
const VALID_SORT_DIRECTIONS = new Set(['ASCENDING', 'DESCENDING']);

export type DatasetOpsRoute =
  | { kind: 'dataset.getSchedules'; dataset: string }
  | { kind: 'dataset.jobs'; dataset: string }
  | { kind: 'transaction.build'; dataset: string; transaction: string }
  | { kind: 'transaction.job'; dataset: string; transaction: string }
  | { kind: 'dataset.getHealthChecks'; dataset: string }
  | { kind: 'dataset.getHealthCheckReports'; dataset: string };

export interface DatasetScheduleMetadata {
  scheduleRid: string;
  branchName?: string;
}

export interface DatasetJobMetadata {
  jobRid: string;
  buildRid?: string;
  branchName?: string;
  transactionRid?: string;
  submittedTime: string;
  startedTime?: string;
  finishedTime?: string;
}

export interface DatasetHealthCheckMetadata {
  check: Check;
  branchName?: string;
  latestReport?: CheckReport;
}

export interface DatasetOpsMetadata {
  schedules?: DatasetScheduleMetadata[];
  jobs?: DatasetJobMetadata[];
  healthChecks?: DatasetHealthCheckMetadata[];
  transactionBuilds?: Record<string, string>;
  transactionJobs?: Record<string, string>;
}

export interface ParsedDatasetJobsRequest {
  where?: GetDatasetJobsQuery;
  orderBy: GetDatasetJobsSort[];
  normalized: GetDatasetJobsRequest;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidBranchName(value: unknown): value is string {
  return isDatasetBranch(value) && !looksLikeDatasetResourceId.test(value);
}

export function isScheduleRid(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && scheduleRidPattern.test(value);
}

export function isBuildRid(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && buildRidPattern.test(value);
}

export function isJobRid(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && jobRidPattern.test(value);
}

export function isCheckRid(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && checkRidPattern.test(value);
}

export function isCheckReportRid(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && checkReportRidPattern.test(value);
}

export function matchDatasetOpsRoute(pathname: string): DatasetOpsRoute | undefined {
  const schedules = datasetGetSchedulesRoute.exec(pathname);
  if (schedules) return { kind: 'dataset.getSchedules', dataset: schedules[1] };
  const jobs = datasetJobsRoute.exec(pathname);
  if (jobs) return { kind: 'dataset.jobs', dataset: jobs[1] };
  const checks = datasetHealthChecksRoute.exec(pathname);
  if (checks) return { kind: 'dataset.getHealthChecks', dataset: checks[1] };
  const reports = datasetHealthCheckReportsRoute.exec(pathname);
  if (reports) return { kind: 'dataset.getHealthCheckReports', dataset: reports[1] };
  const txnOp = transactionOpsRoute.exec(pathname);
  if (txnOp) {
    return txnOp[3] === 'build'
      ? { kind: 'transaction.build', dataset: txnOp[1], transaction: txnOp[2] }
      : { kind: 'transaction.job', dataset: txnOp[1], transaction: txnOp[2] };
  }
  return undefined;
}

export function allowedDatasetOpsMethods(route: DatasetOpsRoute): readonly string[] {
  return route.kind === 'dataset.jobs' ? ['POST'] : ['GET'];
}

export function datasetOpsRequiredScopes(route: DatasetOpsRoute): readonly string[] {
  switch (route.kind) {
    case 'dataset.getSchedules':
      return [ORCHESTRATION_READ_SCOPE, 'api:datasets-read'];
    case 'transaction.build':
      return ['api:datasets-read', ORCHESTRATION_READ_SCOPE];
    case 'dataset.jobs':
    case 'transaction.job':
      return ['api:datasets-read'];
    case 'dataset.getHealthChecks':
    case 'dataset.getHealthCheckReports':
      return [DATA_HEALTH_READ_SCOPE, 'api:datasets-read'];
  }
}

export function datasetOpsPermissionErrorName(route: DatasetOpsRoute): string {
  switch (route.kind) {
    case 'dataset.getSchedules': return 'GetDatasetSchedulesPermissionDenied';
    case 'dataset.jobs': return 'GetDatasetJobsPermissionDenied';
    case 'transaction.build': return 'BuildTransactionPermissionDenied';
    case 'transaction.job': return 'JobTransactionPermissionDenied';
    case 'dataset.getHealthChecks': return 'GetDatasetHealthChecksPermissionDenied';
    case 'dataset.getHealthCheckReports': return 'GetDatasetHealthCheckReportsPermissionDenied';
  }
}

export function datasetOpsPermissionParameters(route: DatasetOpsRoute): Record<string, string> | undefined {
  try {
    const datasetRid = decodeURIComponent(route.dataset);
    if (route.kind === 'transaction.build' || route.kind === 'transaction.job') {
      return { datasetRid, transactionRid: decodeURIComponent(route.transaction) };
    }
    return { datasetRid };
  } catch {
    return undefined;
  }
}

export function requireDatasetPreviewMode(url: URL): void {
  if (url.searchParams.get('preview') !== 'true' || url.searchParams.getAll('preview').length !== 1) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
  }
}

export function parseDatasetPageSize(url: URL): string | null {
  const rawSize = url.searchParams.get('pageSize');
  if (rawSize !== null && !/^\d+$/.test(rawSize)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPageSize', { pageSize: rawSize });
  }
  return rawSize;
}

function invalidJobsRequest(body: Record<string, unknown>) {
  return new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
    validCombinations: ['orderBy, where?'],
    providedParameters: Object.keys(body),
  });
}

function parseJobsQuery(
  input: unknown,
  root: Record<string, unknown>,
  depth: number,
  state: { nodes: number },
): GetDatasetJobsQuery {
  if (depth > MAX_JOBS_QUERY_DEPTH || ++state.nodes > MAX_JOBS_QUERY_NODES) {
    throw invalidJobsRequest(root);
  }
  if (!isPlainObject(input) || typeof input.type !== 'string') {
    throw invalidJobsRequest(root);
  }
  if (input.type === 'and' || input.type === 'or') {
    const { type, items, ...unknown } = input;
    if (Object.keys(unknown).length || !Array.isArray(items)) {
      throw invalidJobsRequest(root);
    }
    return {
      type,
      items: items.map(item => parseJobsQuery(item, root, depth + 1, state)),
    };
  }
  if (input.type === 'timeFilter') {
    const { type, field, comparisonType, value, ...unknown } = input;
    if (Object.keys(unknown).length
        || typeof field !== 'string' || !VALID_TIME_FILTER_FIELDS.has(field)
        || typeof comparisonType !== 'string' || !VALID_COMPARISON_TYPES.has(comparisonType)
        || typeof value !== 'string' || transactionTimestampNanos(value) === undefined) {
      throw invalidJobsRequest(root);
    }
    return {
      type,
      field: field as 'SUBMITTED_TIME' | 'FINISHED_TIME',
      comparisonType: comparisonType as 'GTE' | 'LT',
      value,
    };
  }
  throw invalidJobsRequest(root);
}

export function parseGetDatasetJobsRequest(body: unknown): ParsedDatasetJobsRequest {
  if (!isPlainObject(body)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
  const { where, orderBy, ...unknown } = body;
  if (Object.keys(unknown).length || !Array.isArray(orderBy) || orderBy.length > MAX_JOBS_SORT_ITEMS) {
    throw invalidJobsRequest(body);
  }
  const parsedOrderBy: GetDatasetJobsSort[] = [];
  for (const item of orderBy) {
    if (!isPlainObject(item)) throw invalidJobsRequest(body);
    const { sortType, sortDirection, ...extra } = item;
    if (Object.keys(extra).length
        || typeof sortType !== 'string' || !VALID_SORT_TYPES.has(sortType)
        || typeof sortDirection !== 'string' || !VALID_SORT_DIRECTIONS.has(sortDirection)) {
      throw invalidJobsRequest(body);
    }
    parsedOrderBy.push({
      sortType: sortType as GetDatasetJobsSort['sortType'],
      sortDirection: sortDirection as GetDatasetJobsSort['sortDirection'],
    });
  }
  const parsedWhere = where === undefined ? undefined : parseJobsQuery(where, body, 0, { nodes: 0 });
  const normalized: GetDatasetJobsRequest = parsedWhere === undefined
    ? { orderBy: parsedOrderBy }
    : { where: parsedWhere, orderBy: parsedOrderBy };
  return { where: parsedWhere, orderBy: parsedOrderBy, normalized };
}

function matchesDatasetJobQuery(
  query: GetDatasetJobsQuery,
  submittedNanos: bigint,
  finishedNanos: bigint | undefined,
): boolean {
  if (query.type === 'and') {
    return query.items.every(item => matchesDatasetJobQuery(item, submittedNanos, finishedNanos));
  }
  if (query.type === 'or') {
    return query.items.some(item => matchesDatasetJobQuery(item, submittedNanos, finishedNanos));
  }
  const targetNanos = transactionTimestampNanos(query.value);
  if (targetNanos === undefined) return false;
  const fieldNanos = query.field === 'SUBMITTED_TIME' ? submittedNanos : finishedNanos;
  if (fieldNanos === undefined) return false;
  return query.comparisonType === 'GTE' ? fieldNanos >= targetNanos : fieldNanos < targetNanos;
}

export function evaluateDatasetJobs(
  ops: DatasetOpsMetadata | undefined,
  branchName: string,
  defaultBranch: string,
  parsed: ParsedDatasetJobsRequest,
): JobDetails[] {
  const rawJobs = ops?.jobs ?? [];
  const entries: Array<{
    jobRid: string;
    submittedNanos: bigint;
    startedNanos: bigint;
    finishedNanos: bigint | undefined;
  }> = [];

  for (const job of rawJobs) {
    if ((job.branchName ?? defaultBranch) !== branchName) continue;
    const submittedNanos = transactionTimestampNanos(job.submittedTime);
    if (submittedNanos === undefined) continue;
    const startedNanos = job.startedTime !== undefined
      ? (transactionTimestampNanos(job.startedTime) ?? submittedNanos)
      : submittedNanos;
    const finishedNanos = job.finishedTime !== undefined
      ? transactionTimestampNanos(job.finishedTime)
      : undefined;
    if (parsed.where && !matchesDatasetJobQuery(parsed.where, submittedNanos, finishedNanos)) {
      continue;
    }
    entries.push({ jobRid: job.jobRid, submittedNanos, startedNanos, finishedNanos });
  }

  const effectiveOrder: readonly GetDatasetJobsSort[] = parsed.orderBy.length > 0
    ? parsed.orderBy
    : [{ sortType: 'BY_STARTED_TIME', sortDirection: 'DESCENDING' }];

  entries.sort((left, right) => {
    for (const sort of effectiveOrder) {
      const dir = sort.sortDirection === 'ASCENDING' ? 1 : -1;
      if (sort.sortType === 'BY_STARTED_TIME') {
        if (left.startedNanos !== right.startedNanos) {
          return left.startedNanos < right.startedNanos ? -dir : dir;
        }
      } else {
        // Jobs with a finishedTime sort ahead of unfinished jobs regardless of direction.
        if (left.finishedNanos === undefined && right.finishedNanos === undefined) continue;
        if (left.finishedNanos === undefined) return 1;
        if (right.finishedNanos === undefined) return -1;
        if (left.finishedNanos !== right.finishedNanos) {
          return left.finishedNanos < right.finishedNanos ? -dir : dir;
        }
      }
    }
    return compareCodeUnits(left.jobRid, right.jobRid);
  });

  return entries.map(({ jobRid }) => ({ jobRid }));
}

export function selectDatasetSchedules(
  ops: DatasetOpsMetadata | undefined,
  branchName: string,
  defaultBranch: string,
): string[] {
  const unique = new Set<string>();
  for (const entry of ops?.schedules ?? []) {
    if ((entry.branchName ?? defaultBranch) === branchName) {
      unique.add(entry.scheduleRid);
    }
  }
  return [...unique].sort(compareCodeUnits);
}

export function selectTransactionBuild(
  ops: DatasetOpsMetadata | undefined,
  transactionRid: string,
): string | undefined {
  const direct = ops?.transactionBuilds?.[transactionRid];
  if (direct !== undefined) return direct;
  for (const job of ops?.jobs ?? []) {
    if (job.transactionRid === transactionRid && job.buildRid !== undefined) {
      return job.buildRid;
    }
  }
  return undefined;
}

export function selectTransactionJob(
  ops: DatasetOpsMetadata | undefined,
  transactionRid: string,
): string | undefined {
  const direct = ops?.transactionJobs?.[transactionRid];
  if (direct !== undefined) return direct;
  for (const job of ops?.jobs ?? []) {
    if (job.transactionRid === transactionRid) {
      return job.jobRid;
    }
  }
  return undefined;
}

function resolveHealthCheckBranch(entry: DatasetHealthCheckMetadata, defaultBranch: string): string {
  if (entry.branchName !== undefined) return entry.branchName;
  const subject = (entry.check.config as { subject?: { branchId?: unknown } } | undefined)?.subject;
  if (subject && typeof subject.branchId === 'string' && subject.branchId.length > 0) {
    return subject.branchId;
  }
  return defaultBranch;
}

export function selectDatasetHealthChecks(
  ops: DatasetOpsMetadata | undefined,
  branchName: string,
  defaultBranch: string,
): string[] {
  const unique = new Set<string>();
  for (const entry of ops?.healthChecks ?? []) {
    if (resolveHealthCheckBranch(entry, defaultBranch) === branchName) {
      unique.add(entry.check.rid);
    }
  }
  return [...unique].sort(compareCodeUnits);
}

export function selectDatasetHealthCheckReports(
  ops: DatasetOpsMetadata | undefined,
  branchName: string,
  defaultBranch: string,
): Record<string, CheckReport> {
  const byRid = new Map<string, CheckReport>();
  for (const entry of ops?.healthChecks ?? []) {
    if (resolveHealthCheckBranch(entry, defaultBranch) !== branchName) continue;
    if (entry.latestReport !== undefined) {
      byRid.set(entry.check.rid, entry.latestReport);
    }
  }
  const data: Record<string, CheckReport> = {};
  for (const rid of [...byRid.keys()].sort(compareCodeUnits)) {
    data[rid] = byRid.get(rid)!;
  }
  return data;
}

export function validateDatasetOpsMetadata(input: unknown, defaultBranch: string): DatasetOpsMetadata {
  if (!isPlainObject(input)) {
    throw new Error('Invalid DatasetOpsMetadata');
  }
  const { schedules, jobs, healthChecks, transactionBuilds, transactionJobs, ...unknown } = input;
  if (Object.keys(unknown).length) {
    throw new Error('Unknown DatasetOpsMetadata field');
  }
  const result: DatasetOpsMetadata = {};

  if (schedules !== undefined) {
    if (!Array.isArray(schedules) || schedules.length > 512) throw new Error('Invalid schedules');
    result.schedules = schedules.map(entry => {
      if (!isPlainObject(entry)) throw new Error('Invalid schedule entry');
      const { scheduleRid, branchName, ...extra } = entry;
      if (Object.keys(extra).length || !isScheduleRid(scheduleRid)) throw new Error('Invalid scheduleRid');
      if (branchName !== undefined && !isValidBranchName(branchName)) throw new Error('Invalid schedule branchName');
      return branchName === undefined ? { scheduleRid } : { scheduleRid, branchName };
    });
  }

  if (jobs !== undefined) {
    if (!Array.isArray(jobs) || jobs.length > 1024) throw new Error('Invalid jobs');
    result.jobs = jobs.map(entry => {
      if (!isPlainObject(entry)) throw new Error('Invalid job entry');
      const { jobRid, buildRid, branchName, transactionRid, submittedTime, startedTime, finishedTime, ...extra } = entry;
      if (Object.keys(extra).length || !isJobRid(jobRid)) throw new Error('Invalid jobRid');
      if (buildRid !== undefined && !isBuildRid(buildRid)) throw new Error('Invalid buildRid');
      if (branchName !== undefined && !isValidBranchName(branchName)) throw new Error('Invalid job branchName');
      if (transactionRid !== undefined && !isDatasetTransactionRid(transactionRid)) throw new Error('Invalid job transactionRid');
      if (typeof submittedTime !== 'string' || transactionTimestampNanos(submittedTime) === undefined) {
        throw new Error('Invalid job submittedTime');
      }
      if (startedTime !== undefined && (typeof startedTime !== 'string' || transactionTimestampNanos(startedTime) === undefined)) {
        throw new Error('Invalid job startedTime');
      }
      if (finishedTime !== undefined && (typeof finishedTime !== 'string' || transactionTimestampNanos(finishedTime) === undefined)) {
        throw new Error('Invalid job finishedTime');
      }
      return {
        jobRid,
        ...(buildRid !== undefined ? { buildRid } : {}),
        ...(branchName !== undefined ? { branchName } : {}),
        ...(transactionRid !== undefined ? { transactionRid } : {}),
        submittedTime,
        ...(startedTime !== undefined ? { startedTime } : {}),
        ...(finishedTime !== undefined ? { finishedTime } : {}),
      };
    });
  }

  if (healthChecks !== undefined) {
    if (!Array.isArray(healthChecks) || healthChecks.length > 512) throw new Error('Invalid healthChecks');
    result.healthChecks = healthChecks.map(entry => {
      if (!isPlainObject(entry)) throw new Error('Invalid healthCheck entry');
      const { check, branchName, latestReport, ...extra } = entry;
      if (Object.keys(extra).length || !isPlainObject(check)) throw new Error('Invalid check');
      if (!isCheckRid(check.rid) || !Array.isArray(check.groups) || !isPlainObject(check.config)) {
        throw new Error('Invalid check fields');
      }
      if (branchName !== undefined && !isValidBranchName(branchName)) throw new Error('Invalid healthCheck branchName');
      if (latestReport !== undefined) {
        if (!isPlainObject(latestReport) || !isCheckReportRid(latestReport.rid)
            || !isPlainObject(latestReport.check) || latestReport.check.rid !== check.rid
            || !isPlainObject(latestReport.result) || typeof latestReport.result.status !== 'string'
            || typeof latestReport.createdTime !== 'string' || transactionTimestampNanos(latestReport.createdTime) === undefined) {
          throw new Error('Invalid latestReport');
        }
      }
      return {
        check: check as unknown as Check,
        branchName: branchName ?? resolveHealthCheckBranch({ check: check as unknown as Check }, defaultBranch),
        ...(latestReport !== undefined ? { latestReport: latestReport as unknown as CheckReport } : {}),
      };
    });
  }

  if (transactionBuilds !== undefined) {
    if (!isPlainObject(transactionBuilds)) throw new Error('Invalid transactionBuilds');
    const builds: Record<string, string> = {};
    for (const [txRid, buildRid] of Object.entries(transactionBuilds)) {
      if (!isDatasetTransactionRid(txRid) || !isBuildRid(buildRid)) throw new Error('Invalid transactionBuilds entry');
      builds[txRid] = buildRid;
    }
    result.transactionBuilds = builds;
  }

  if (transactionJobs !== undefined) {
    if (!isPlainObject(transactionJobs)) throw new Error('Invalid transactionJobs');
    const txJobs: Record<string, string> = {};
    for (const [txRid, jobRid] of Object.entries(transactionJobs)) {
      if (!isDatasetTransactionRid(txRid) || !isJobRid(jobRid)) throw new Error('Invalid transactionJobs entry');
      txJobs[txRid] = jobRid;
    }
    result.transactionJobs = txJobs;
  }

  return result;
}

export function mergeDatasetOpsMetadata(
  base: DatasetOpsMetadata | undefined,
  overlay: DatasetOpsMetadata | undefined,
): DatasetOpsMetadata | undefined {
  if (!base && !overlay) return undefined;
  if (!base) return overlay;
  if (!overlay) return base;

  const scheduleMap = new Map<string, DatasetScheduleMetadata>();
  for (const entry of [...(base.schedules ?? []), ...(overlay.schedules ?? [])]) {
    scheduleMap.set(JSON.stringify([entry.branchName ?? '', entry.scheduleRid]), entry);
  }

  const jobMap = new Map<string, DatasetJobMetadata>();
  for (const entry of [...(base.jobs ?? []), ...(overlay.jobs ?? [])]) {
    jobMap.set(entry.jobRid, entry);
  }

  const checkMap = new Map<string, DatasetHealthCheckMetadata>();
  for (const entry of [...(base.healthChecks ?? []), ...(overlay.healthChecks ?? [])]) {
    checkMap.set(JSON.stringify([entry.branchName ?? '', entry.check.rid]), entry);
  }

  const transactionBuilds = { ...(base.transactionBuilds ?? {}), ...(overlay.transactionBuilds ?? {}) };
  const transactionJobs = { ...(base.transactionJobs ?? {}), ...(overlay.transactionJobs ?? {}) };

  return {
    ...(scheduleMap.size ? { schedules: [...scheduleMap.values()] } : {}),
    ...(jobMap.size ? { jobs: [...jobMap.values()] } : {}),
    ...(checkMap.size ? { healthChecks: [...checkMap.values()] } : {}),
    ...(Object.keys(transactionBuilds).length ? { transactionBuilds } : {}),
    ...(Object.keys(transactionJobs).length ? { transactionJobs } : {}),
  };
}
