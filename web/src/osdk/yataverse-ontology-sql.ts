import { createClient, createPlatformClient, type Client } from '@osdk/client';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import type { ParameterValue } from '@osdk/foundry.sqlqueries/v2';
import { $ontologyRid } from '../../../osdk/generated/yataverse-plane/index.js';
import { decodeArrowIpcStreamBrowser } from './arrow-ipc-browser.js';

declare const __VITE_YATAVERSE_BASE_URL__: string | undefined;

export const DEFAULT_YATAVERSE_BASE_URL = 'https://yataverse.com';
export const YATAVERSE_PLANE_ONTOLOGY_RID = $ontologyRid;

export type YataverseRuntimeMode = 'remote-yataverse' | 'loopback-explicit';
export type YataverseSqlEndpoint = 'ontologySql' | 'executeOntology' | 'snapshotV2Sql';

export class YataverseSqlError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly errorName?: string;

  constructor(code: string, message: string, details: { status?: number; errorName?: string } = {}) {
    super(message);
    this.name = 'YataverseSqlError';
    this.code = code;
    this.status = details.status;
    this.errorName = details.errorName;
  }
}

export const YATAVERSE_ALLOWLISTED_TABLES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  tender: Object.freeze(['id', 'connectorId', 'status', 'title', 'agency_id', 'jurisdiction', 'amount']),
  agency: Object.freeze(['id', 'connectorId', 'name', 'jurisdiction']),
  KirokuDanmen: Object.freeze([
    'danmenId',
    'basisCid',
    'hyodai',
    'sobaKind',
    'jijitsuSu',
    'quadSu',
    'kakoShoyusha',
    'hokankoStatus',
    'shomeiKensho',
    'torokuJikoku',
  ]),
  KirokuShomei: Object.freeze([
    'shomeiId',
    'danmenId',
    'receiptCid',
    'kagiEpoch',
    'shomeiSha',
    'kenshoKekka',
    'hakkoJikoku',
  ]),
  KensakuBun: Object.freeze([
    'bunId',
    'danmenId',
    'hyodai',
    'sqlBun',
    'keiroKind',
    'saigoGyoSu',
    'jikkoJikoku',
  ]),
  HozenKisei: Object.freeze(['kiseiId', 'danmenId', 'kiseiKind', 'kanryoJikoku', 'kagiMode', 'kokaStatus']),
  entities: Object.freeze([
    'eid',
    'class',
    'name',
    'domain',
    'rel_path',
    'byte_size',
    'line_count',
    'is_pure_form',
    'has_exports',
    'source_cid',
    'tx_epoch',
  ]),
});

const SQL_IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const SAFE_CID = /^[A-Za-z0-9]{16,128}$/;
const ALLOWED_FILTER_OPS = new Set(['=', '!=', '>', '>=', '<', '<=']);
const FORBIDDEN_SQL_PATTERN =
  /;|--|\/\*|\*\/|\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|PRAGMA|EXEC|CALL|MERGE|GRANT|REVOKE|COPY|UNION|INTO\s+OUTFILE)\b/i;

export type AllowlistedFilterValue = string | number | boolean;

export interface AllowlistedSelectSpec {
  readonly table: string;
  readonly columns?: readonly string[];
  readonly filterColumn?: string;
  readonly filterOperator?: '=' | '!=' | '>' | '>=' | '<' | '<=';
  readonly filterValue?: AllowlistedFilterValue;
  readonly limit?: number;
  readonly allowedSchema?: Readonly<Record<string, readonly string[]>>;
}

export interface BuiltAllowlistedQuery {
  readonly table: string;
  readonly columns: readonly string[];
  readonly parameterizedSql: string;
  readonly parameterizedV2Sql: string;
  readonly literalSql: string;
  readonly foundryParameters: Readonly<Record<string, ParameterValue>>;
  readonly v2Params: Readonly<Record<string, AllowlistedFilterValue>>;
  readonly limit: number;
}

function configuredBuildTimeBaseUrl(): string | undefined {
  if (typeof __VITE_YATAVERSE_BASE_URL__ === 'string' && __VITE_YATAVERSE_BASE_URL__.trim()) {
    return __VITE_YATAVERSE_BASE_URL__.trim();
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const fromEnv = proc?.env?.VITE_YATAVERSE_BASE_URL;
  return typeof fromEnv === 'string' && fromEnv.trim() ? fromEnv.trim() : undefined;
}

export function isLoopbackOriginUrl(parsed: URL): boolean {
  return (
    parsed.protocol === 'http:'
    && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    && parsed.username === ''
    && parsed.password === ''
  );
}

/**
 * Resolve the Yataverse API base URL strictly.
 * Remote mode requires HTTPS and never falls back to loopback or mock data.
 * Loopback HTTP is accepted ONLY when `runtimeMode === 'loopback-explicit'`.
 */
export function resolveYataverseBaseUrl(
  override?: string,
  runtimeMode: YataverseRuntimeMode = 'remote-yataverse',
): string {
  const candidate = (override ?? configuredBuildTimeBaseUrl() ?? DEFAULT_YATAVERSE_BASE_URL).trim();
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new YataverseSqlError('invalid-base-url', `Invalid Yataverse base URL: ${candidate}`);
  }
  if (parsed.username || parsed.password) {
    throw new YataverseSqlError('invalid-base-url', 'Credentials are forbidden in base URL');
  }
  if (runtimeMode === 'remote-yataverse') {
    if (parsed.protocol !== 'https:') {
      throw new YataverseSqlError(
        'insecure-remote-base-url',
        `Remote Yataverse mode requires https:// URL (got ${parsed.origin})`,
      );
    }
    return parsed.origin;
  }
  if (parsed.protocol === 'https:' || isLoopbackOriginUrl(parsed)) {
    return parsed.origin;
  }
  throw new YataverseSqlError(
    'untrusted-loopback-base-url',
    `Explicit loopback mode only permits http://127.0.0.1:* or http://localhost:* or https:// (got ${parsed.origin})`,
  );
}

/**
 * Reject mutating, stacked, commented, or UNION SQL statements before sending
 * over the wire. Read-only SELECT / WITH queries only.
 */
export function assertReadOnlySql(sql: string): string {
  if (typeof sql !== 'string') {
    throw new YataverseSqlError('invalid-sql', 'SQL query must be a string');
  }
  const trimmed = sql.trim();
  if (!trimmed) {
    throw new YataverseSqlError('empty-sql', 'SQL query must not be empty');
  }
  if (trimmed.length > 32 * 1024) {
    throw new YataverseSqlError('sql-too-large', 'SQL query exceeds 32 KiB limit');
  }
  if (FORBIDDEN_SQL_PATTERN.test(trimmed)) {
    throw new YataverseSqlError('forbidden-sql-construct', 'Disallowed SQL token, comment, semicolon, or write keyword');
  }
  if (!/^(?:SELECT|WITH)\b/i.test(trimmed)) {
    throw new YataverseSqlError('read-only-sql-required', 'Only SELECT or WITH read-only queries are allowed');
  }
  return trimmed;
}

function toFoundryParameterValue(value: AllowlistedFilterValue): ParameterValue {
  if (typeof value === 'boolean') return { type: 'boolean', value };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new YataverseSqlError('invalid-sql-param', 'Numeric parameter must be finite');
    return Number.isInteger(value) && value >= -2147483648 && value <= 2147483647
      ? { type: 'integer', value }
      : { type: 'double', value };
  }
  if (typeof value === 'string') {
    if (/[\u0000-\u001f\u007f]/.test(value)) {
      throw new YataverseSqlError('invalid-sql-param', 'Control characters are not permitted in filter value');
    }
    return { type: 'string', value };
  }
  throw new YataverseSqlError('invalid-sql-param', 'Unsupported SQL filter parameter type');
}

function formatValidatedSqlLiteral(value: AllowlistedFilterValue): string {
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new YataverseSqlError('invalid-sql-param', 'Numeric literal must be finite');
    return String(value);
  }
  if (typeof value === 'string') {
    if (/[\u0000-\u001f\u007f\\;]/.test(value) || value.length > 256) {
      throw new YataverseSqlError('invalid-sql-literal', 'Unsafe characters or excessive length in filter value');
    }
    return `'${value.replaceAll("'", "''")}'`;
  }
  throw new YataverseSqlError('invalid-sql-literal', 'Unsupported literal type');
}

/**
 * Construct a strict allowlisted & parameterized SQL SELECT statement with
 * zero string-interpolated identifiers or unvalidated operators.
 */
export function buildAllowlistedSelectQuery(spec: AllowlistedSelectSpec): BuiltAllowlistedQuery {
  const schema = spec.allowedSchema ?? YATAVERSE_ALLOWLISTED_TABLES;
  if (!SQL_IDENT.test(spec.table) || !Object.hasOwn(schema, spec.table)) {
    throw new YataverseSqlError('unknown-table', `Table "${spec.table}" is not in the allowlisted schema`);
  }
  const allowedCols = schema[spec.table];
  const requestedCols = spec.columns && spec.columns.length > 0 ? spec.columns : allowedCols;
  const columns: string[] = [];
  for (const col of requestedCols) {
    if (!SQL_IDENT.test(col) || !allowedCols.includes(col)) {
      throw new YataverseSqlError('unknown-column', `Column "${col}" is not allowlisted on ${spec.table}`);
    }
    if (!columns.includes(col)) columns.push(col);
  }

  const limit = spec.limit ?? 25;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    throw new YataverseSqlError('invalid-limit', 'Row limit must be an integer between 1 and 1000');
  }

  const selectClause = columns.join(', ');
  let whereParamClause = '';
  let whereV2ParamClause = '';
  let whereLiteralClause = '';
  let foundryParameters: Record<string, ParameterValue> = {};
  let v2Params: Record<string, AllowlistedFilterValue> = {};

  if (spec.filterColumn && spec.filterValue !== undefined && spec.filterValue !== '') {
    if (!SQL_IDENT.test(spec.filterColumn) || !allowedCols.includes(spec.filterColumn)) {
      throw new YataverseSqlError('unknown-filter-column', `Filter column "${spec.filterColumn}" is not allowlisted on ${spec.table}`);
    }
    const op = spec.filterOperator ?? '=';
    if (!ALLOWED_FILTER_OPS.has(op)) {
      throw new YataverseSqlError('invalid-filter-operator', `Unsupported filter operator "${op}"`);
    }
    const foundryVal = toFoundryParameterValue(spec.filterValue);
    foundryParameters = { filter_val: foundryVal };
    v2Params = { filter_val: spec.filterValue };
    whereParamClause = ` WHERE ${spec.filterColumn} ${op} :filter_val`;
    whereV2ParamClause = ` WHERE ${spec.filterColumn} ${op} @filter_val`;
    whereLiteralClause = ` WHERE ${spec.filterColumn} ${op} ${formatValidatedSqlLiteral(spec.filterValue)}`;
  }

  return {
    table: spec.table,
    columns,
    parameterizedSql: `SELECT ${selectClause} FROM ${spec.table}${whereParamClause} LIMIT ${limit}`,
    parameterizedV2Sql: `SELECT ${selectClause} FROM ${spec.table}${whereV2ParamClause} LIMIT ${limit}`,
    literalSql: `SELECT ${selectClause} FROM ${spec.table}${whereLiteralClause} LIMIT ${limit}`,
    foundryParameters,
    v2Params,
    limit,
  };
}

export interface YataverseSqlQueryRequest {
  readonly endpoint: YataverseSqlEndpoint;
  readonly query: string;
  readonly basisCid?: string;
  readonly packCid?: string;
  readonly packCids?: readonly string[];
  readonly parameters?: Readonly<Record<string, ParameterValue>>;
  readonly v2Params?: Readonly<Record<string, unknown>>;
  readonly rowLimit?: number;
  readonly dryRun?: boolean;
  readonly signal?: AbortSignal;
}

export interface YataverseSqlQueryResult {
  readonly endpoint: YataverseSqlEndpoint;
  readonly basisCid: string | null;
  readonly columns: readonly string[];
  readonly rows: readonly Record<string, unknown>[];
  readonly rowCount: number;
  readonly dryRun: boolean;
  readonly wirePath: string;
}

export interface YataverseAdapterConfig {
  readonly baseUrl?: string;
  readonly runtimeMode?: YataverseRuntimeMode;
  readonly ontologyRid?: string;
  readonly bearerTokenProvider?: () => Promise<string>;
  readonly fetchImpl?: typeof fetch;
}

export class YataverseOntologySqlAdapter {
  readonly baseUrl: string;
  readonly runtimeMode: YataverseRuntimeMode;
  readonly ontologyRid: string;
  readonly fetchImpl: typeof fetch;
  readonly hasTokenProvider: boolean;
  readonly osdkClient: Client;
  private readonly platformClient: ReturnType<typeof createPlatformClient>;
  private readonly tokenProvider?: () => Promise<string>;

  constructor(config: YataverseAdapterConfig = {}) {
    this.runtimeMode = config.runtimeMode ?? 'remote-yataverse';
    this.baseUrl = resolveYataverseBaseUrl(config.baseUrl, this.runtimeMode);
    this.ontologyRid = config.ontologyRid ?? YATAVERSE_PLANE_ONTOLOGY_RID;
    this.fetchImpl = config.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.tokenProvider = config.bearerTokenProvider;
    this.hasTokenProvider = typeof config.bearerTokenProvider === 'function';

    const failClosedTokenProvider = async (): Promise<string> => {
      if (this.tokenProvider) {
        const token = (await this.tokenProvider()).trim();
        if (!token) {
          throw new YataverseSqlError('empty-bearer-token', 'Bearer token provider returned an empty token.');
        }
        return token;
      }
      if (this.runtimeMode === 'loopback-explicit' && isLoopbackOriginUrl(new URL(this.baseUrl))) {
        const res = await this.fetchImpl(`${this.baseUrl}/__loopback_token`, { method: 'GET' });
        if (!res.ok) {
          throw new YataverseSqlError(
            'missing-bearer-token',
            `Loopback token endpoint returned HTTP ${res.status} (fail-closed).`,
            { status: res.status },
          );
        }
        const payload = (await res.json().catch(() => null)) as { token?: unknown } | null;
        if (typeof payload?.token === 'string' && payload.token.trim()) {
          return payload.token.trim();
        }
      }
      throw new YataverseSqlError(
        'missing-bearer-token',
        'Foundry v2 / OSDK routes require an in-memory bearer token (no silent fallback).',
      );
    };

    const guardedFetch: typeof fetch = (input, init) => this.fetchImpl(input, init);
    this.platformClient = createPlatformClient(this.baseUrl, failClosedTokenProvider, undefined, guardedFetch);
    this.osdkClient = createClient(this.baseUrl, this.ontologyRid, failClosedTokenProvider, undefined, guardedFetch);
  }

  async executeOntologySql(request: {
    query: string;
    parameters?: Readonly<Record<string, ParameterValue>>;
    rowLimit?: number;
    dryRun?: boolean;
    signal?: AbortSignal;
  }): Promise<YataverseSqlQueryResult> {
    const query = assertReadOnlySql(request.query);
    if (!this.tokenProvider && this.runtimeMode !== 'loopback-explicit') {
      throw new YataverseSqlError(
        'missing-bearer-token',
        'Foundry v2 / OSDK routes require an in-memory bearer token (no silent fallback).',
      );
    }
    try {
      const response = await SqlQueries.executeOntology(
        this.platformClient,
        {
          query,
          ontologyIdentifier: this.ontologyRid,
          ...(request.parameters && Object.keys(request.parameters).length > 0
            ? { parameters: { type: 'namedParameterMapping' as const, mapping: { ...request.parameters } } }
            : {}),
          ...(request.rowLimit !== undefined ? { rowLimit: request.rowLimit } : {}),
          ...(request.dryRun !== undefined ? { dryRun: request.dryRun } : {}),
        },
        { preview: true },
      );
      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as { errorName?: string; errorCode?: string } | null;
        throw new YataverseSqlError(
          'execute-ontology-failed',
          errBody?.errorName ?? `HTTP ${response.status} from /api/v2/sqlQueries/executeOntology`,
          { status: response.status, errorName: errBody?.errorName },
        );
      }
      const buf = new Uint8Array(await response.arrayBuffer());
      const decoded = decodeArrowIpcStreamBrowser(buf, request.rowLimit ?? 10_000);
      return {
        endpoint: 'executeOntology',
        basisCid: response.headers.get('yataverse-basis-cid'),
        columns: decoded.columns,
        rows: decoded.rows,
        rowCount: decoded.rowCount,
        dryRun: Boolean(request.dryRun),
        wirePath: '/api/v2/sqlQueries/executeOntology?preview=true',
      };
    } catch (err) {
      if (err instanceof YataverseSqlError) throw err;
      const errObj = err as { statusCode?: number; errorName?: string; message?: string };
      throw new YataverseSqlError(
        'execute-ontology-failed',
        errObj?.errorName ?? errObj?.message ?? 'Ontology SQL execution failed',
        { status: errObj?.statusCode, errorName: errObj?.errorName },
      );
    }
  }

  async queryOntologySqlV1(request: {
    query: string;
    basisCid?: string;
    signal?: AbortSignal;
  }): Promise<YataverseSqlQueryResult> {
    const query = assertReadOnlySql(request.query);
    if (request.basisCid !== undefined && !SAFE_CID.test(request.basisCid)) {
      throw new YataverseSqlError('invalid-basis-cid', 'Invalid basisCid format');
    }
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const response = await this.fetchImpl(`${this.baseUrl}/ontology/sql`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        query,
        ...(request.basisCid ? { basisCid: request.basisCid } : {}),
      }),
      signal: request.signal,
    });
    const payload = (await response.json().catch(() => null)) as
      | {
          ok?: boolean;
          error?: string;
          detail?: string;
          basisCid?: string;
          result?: { columns?: string[]; rows?: Record<string, unknown>[]; rowCount?: number };
        }
      | null;
    if (!response.ok || !payload?.ok) {
      throw new YataverseSqlError(
        payload?.error ?? 'ontology-sql-failed',
        payload?.detail ?? payload?.error ?? `HTTP ${response.status} from /ontology/sql`,
        { status: response.status, errorName: payload?.error },
      );
    }
    const rows = Array.isArray(payload.result?.rows) ? payload.result.rows : [];
    const columns = Array.isArray(payload.result?.columns)
      ? payload.result.columns
      : rows[0]
        ? Object.keys(rows[0])
        : [];
    return {
      endpoint: 'ontologySql',
      basisCid: payload.basisCid ?? null,
      columns,
      rows,
      rowCount: payload.result?.rowCount ?? rows.length,
      dryRun: false,
      wirePath: '/ontology/sql',
    };
  }

  async querySnapshotV2Sql(request: {
    sql: string;
    packCid?: string;
    packCids?: readonly string[];
    params?: Readonly<Record<string, unknown>>;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<YataverseSqlQueryResult> {
    const sql = assertReadOnlySql(request.sql);
    let wirePath = '/ontology/v2/sql';
    const body: Record<string, unknown> = { sql };
    if (request.packCids && request.packCids.length > 0) {
      for (const cid of request.packCids) {
        if (!SAFE_CID.test(cid)) throw new YataverseSqlError('invalid-pack-cid', `Invalid packCid: ${cid}`);
      }
      body.packCids = [...request.packCids];
    } else if (request.packCid) {
      if (!SAFE_CID.test(request.packCid)) {
        throw new YataverseSqlError('invalid-pack-cid', `Invalid packCid: ${request.packCid}`);
      }
      wirePath = `/ontology/v2/sql/${request.packCid}`;
    } else {
      throw new YataverseSqlError(
        'missing-pack-cid',
        'Snapshot v2 SQL requires an explicit packCid or packCids list.',
      );
    }
    if (request.params) body.params = request.params;
    if (request.limit !== undefined) body.limit = request.limit;

    const response = await this.fetchImpl(`${this.baseUrl}${wirePath}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: request.signal,
    });
    const payload = (await response.json().catch(() => null)) as
      | {
          ok?: boolean;
          error?: string;
          detail?: string;
          manifestCid?: string;
          manifestCids?: string[];
          columns?: Array<string | { name: string }>;
          rows?: Record<string, unknown>[];
          rowCount?: number;
        }
      | null;
    if (!response.ok || !payload?.ok) {
      throw new YataverseSqlError(
        payload?.error ?? 'snapshot-v2-sql-failed',
        payload?.detail ?? payload?.error ?? `HTTP ${response.status} from ${wirePath}`,
        { status: response.status, errorName: payload?.error },
      );
    }
    const rows = Array.isArray(payload.rows) ? payload.rows : [];
    const columns = Array.isArray(payload.columns)
      ? payload.columns.map((c) => (typeof c === 'string' ? c : c.name))
      : rows[0]
        ? Object.keys(rows[0])
        : [];
    return {
      endpoint: 'snapshotV2Sql',
      basisCid: payload.manifestCid ?? payload.manifestCids?.[0] ?? null,
      columns,
      rows,
      rowCount: payload.rowCount ?? rows.length,
      dryRun: false,
      wirePath,
    };
  }

  async execute(request: YataverseSqlQueryRequest): Promise<YataverseSqlQueryResult> {
    switch (request.endpoint) {
      case 'executeOntology':
        return this.executeOntologySql({
          query: request.query,
          parameters: request.parameters,
          rowLimit: request.rowLimit,
          dryRun: request.dryRun,
          signal: request.signal,
        });
      case 'ontologySql':
        return this.queryOntologySqlV1({
          query: request.query,
          basisCid: request.basisCid,
          signal: request.signal,
        });
      case 'snapshotV2Sql':
        return this.querySnapshotV2Sql({
          sql: request.query,
          packCid: request.packCid,
          packCids: request.packCids,
          params: request.v2Params,
          limit: request.rowLimit,
          signal: request.signal,
        });
    }
  }
}

export function createYataverseOsdkConnection(config: YataverseAdapterConfig = {}) {
  const sqlAdapter = new YataverseOntologySqlAdapter(config);
  return {
    baseUrl: sqlAdapter.baseUrl,
    runtimeMode: sqlAdapter.runtimeMode,
    ontologyRid: sqlAdapter.ontologyRid,
    osdkClient: sqlAdapter.osdkClient,
    sqlAdapter,
  };
}
