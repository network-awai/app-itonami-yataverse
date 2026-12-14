// A fixed corpus only. No user SQL, table names, private data or generated IDs in reports.
import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createPlatformClient } from '@osdk/client';
import { SqlQueries, type ExecuteOntologySqlQueryRequest } from '@osdk/foundry.sqlqueries';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from '../../test/osdk/load.mts';
import { referenceTarget, type ComparisonTarget } from './reference-target.mts';

type Fixture = Omit<ExecuteOntologySqlQueryRequest, 'ontologyIdentifier' | 'dryRun'> & {
  id: string;
  error?: 'parse' | 'execution';
  rows?: number;
};
const fixtures: Fixture[] = [
  { id: 'scalar', query: 'SELECT 1 AS n' },
  { id: 'case', query: 'SELECT CASE WHEN TRUE THEN 1 ELSE 0 END AS n' },
  { id: 'if', query: 'SELECT IF(TRUE, 1, 0) AS n' },
  { id: 'int-width', query: 'SELECT 2 + 3 AS n, 16777217 + 0F AS mixed' },
  { id: 'decimal', query: "SELECT CAST('1.234567891234567890' AS DECIMAL(38,18)) * 2 AS product" },
  { id: 'decimal-cast', query: "SELECT CAST('1.234567891234567890' AS DECIMAL(38,18)) * CAST(2 AS INT) AS product" },
  { id: 'decimal-null', query: 'SELECT CAST(1.25 AS DECIMAL(4,2)) / NULL AS divisor, NULL / CAST(1.25 AS DECIMAL(4,2)) AS dividend' },
  { id: 'empty', rows: 0, query: 'SELECT CAST(NULL AS SHORT) AS n WHERE FALSE' },
  { id: 'limit', query: 'SELECT x FROM (VALUES (2), (1)) AS inputs(x) ORDER BY x', rowLimit: 1 },
  { id: 'long', query: 'SELECT ? AS n',
    parameters: { type: 'unnamedParameterValues', values: [{ type: 'long', value: '9007199254740993' }] } },
  { id: 'named', query: 'SELECT :amount AS n',
    parameters: { type: 'namedParameterMapping', mapping: { amount: { type: 'decimal', value: '1.250' } } } },
  { id: 'parse', query: 'SELECT 1 +', error: 'parse' },
  { id: 'overflow', query: 'SELECT (2147483647 + 1) - 1 AS n', error: 'execution' },
  { id: 'zero', query: 'SELECT 1 / 0 AS n', error: 'execution' },
];

// Opt in separately so a normal live comparison keeps its original request
// count. Specify row order whenever distinct results can span multiple rows.
const wide = "CAST('9999999999999999999999999999' AS DECIMAL(38,10))";
const small = "CAST('-0.12345678905000000000' AS DECIMAL(38,20))";
const conversions: Fixture[] = [
  ...['TINYINT', 'SMALLINT', 'INT', 'BIGINT'].map(type => ({
    id: 'integer-text-' + type.toLowerCase(), query: "SELECT CAST('1.5' AS " + type + ") AS n",
    error: 'execution' as const,
  })),
  { id: 'integer-decimal', query: 'SELECT CAST(-1.9 AS INT) AS n, CAST(2.5D AS SHORT) AS f' },
  { id: 'integer-limit', query: "SELECT CAST(' +09223372036854775807 ' AS BIGINT) AS n" },
  { id: 'integer-parameter', query: 'SELECT CAST(? AS BIGINT) AS n', error: 'execution',
    parameters: { type: 'unnamedParameterValues', values: [{ type: 'string', value: '-1.0' }] } },
  { id: 'integer-list', query: "SELECT CAST(ARRAY('1.5') AS ARRAY<INT>) AS n", error: 'execution' },
  { id: 'integer-if', query: "SELECT IF(TRUE, '1.5', 1) AS n", error: 'execution' },
  { id: 'integer-case', query: "SELECT CASE WHEN FALSE THEN 1 ELSE '1.5' END AS n", error: 'execution' },
  { id: 'integer-coalesce', query: "SELECT COALESCE(NULL, '1.5', 1) AS n", error: 'execution' },
  { id: 'integer-skipped', query: "SELECT IF(FALSE, '1.5', 1) AS n, COALESCE(2, '1.5') AS m" },
  { id: 'wider-coalesce', query: "SELECT COALESCE(NULL, '1.5', 1, 1.5D) AS n" },
  { id: 'set-integer-first', query: "SELECT 1 AS n UNION ALL SELECT '1.5' UNION ALL SELECT 1.5D ORDER BY 1",
    error: 'execution' },
  { id: 'set-double-first', query: "SELECT 1 AS n UNION ALL SELECT 1.5D UNION ALL SELECT '1.5' ORDER BY 1", rows: 3 },
  { id: 'set-grouped', query: "SELECT 1 AS n UNION ALL (SELECT '1.5' UNION ALL SELECT 1.5D) ORDER BY 1", rows: 3 },
  { id: 'set-distinct', query: "SELECT 1 AS n UNION SELECT '01'" },
  { id: 'set-intersect', query: "SELECT 1 AS n INTERSECT ALL SELECT '01'" },
  { id: 'set-except', query: "SELECT 1 AS n EXCEPT ALL SELECT '01'", rows: 0 },
  { id: 'set-order', query: "SELECT 1 AS n UNION ALL SELECT '2' ORDER BY 1 DESC", rows: 2 },
  { id: 'set-types', query: 'SELECT 1 AS n UNION ALL SELECT TRUE', error: 'parse' },
  { id: 'wide-set', query: `SELECT ${wide} AS n UNION ALL SELECT ${small} ORDER BY n`, rows: 2 },
  { id: 'wide-case', query: `SELECT CASE WHEN FALSE THEN ${wide} ELSE ${small} END AS n` },
  { id: 'wide-empty', query: `SELECT ${wide} AS n WHERE FALSE UNION ALL SELECT ${small} WHERE FALSE`, rows: 0 },
];

type Suite = 'default' | 'conversions';
function samplesFor(suite: Suite) {
  const cases = suite === 'conversions' ? conversions : fixtures;
  return cases.flatMap(({ id, error, rows = 1, ...input }) => [true, false].map(dryRun => ({
    id: id + (dryRun ? '-dry' : '-run'),
    body: { ...input, dryRun },
    expected: error === 'parse' ? 400 : error === 'execution' && !dryRun ? 500 : 200,
    expectedRows: dryRun ? 0 : rows,
  })));
}
type Sample = ReturnType<typeof samplesFor>[number];
type Observation = {
  id: string; request: string; status: number; media: string;
  schema?: string; values?: string; rows?: number;
  error?: 'QueryParseError' | 'OntologyQueryFailed'; parameters?: string;
};

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// These small queries have at most three rows. Bound both the SDK's JSON error
// reader and the Arrow reader, even when there is no Content-Length header.
async function bounded(response: Response) {
  const reader = response.body?.getReader();
  if (!reader || response.redirected) throw Error('Missing or redirected response');
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 256 * 1024) {
      await reader.cancel();
      throw Error('Response too large');
    }
    chunks.push(value);
  }
  return new Response(Buffer.concat(chunks), { status: response.status, headers: response.headers });
}

async function observe(target: ComparisonTarget, sample: Sample, send: typeof fetch): Promise<Observation> {
  const body = { ...sample.body, ontologyIdentifier: target.ontology };
  const url = target.origin + '/api/v2/sqlQueries/executeOntology?preview=true';
  let sent = false;
  let status = 0;
  let media = '';
  const client = createPlatformClient(target.origin, async () => target.token, undefined, async (input, init) => {
    const req = new Request(input, init);
    if (sent || req.method !== 'POST' || req.url !== url || !isDeepStrictEqual(await req.clone().json(), body)) {
      throw Error('Unexpected SDK request');
    }
    sent = true;
    const response = await bounded(await send(new Request(req, { redirect: 'error', signal: AbortSignal.timeout(15000) })));
    status = response.status;
    media = digest(response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? null);
    return response;
  });
  const identity = { id: sample.id, request: digest(sample.body) };
  try {
    const response = await SqlQueries.executeOntology(client, body, { preview: true });
    if (status !== 200) throw Error('Unexpected status');
    const { schema, rows, batches } = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()),
      { strictTypes: true, parseJsonComplex: false, maxRows: 8 });
    if (!schema.length && !batches) throw Error('Missing Arrow stream');
    return { ...identity, status, media, schema: digest(schema), rows: rows.length, values: digest(rows) };
  } catch (e) {
    // A documented SQL rejection is evidence. Stop on authorization, throttling,
    // transport or service failures. Ignore free text and generated error IDs.
    if (e && typeof e === 'object' && 'errorName' in e && 'errorCode' in e && 'parameters' in e
        && e.parameters && typeof e.parameters === 'object' && 'errorMessage' in e.parameters
        && typeof e.parameters.errorMessage === 'string'
        && ((status === 400 && e.errorName === 'QueryParseError' && e.errorCode === 'INVALID_ARGUMENT')
          || (status === 500 && e.errorName === 'OntologyQueryFailed' && e.errorCode === 'INTERNAL'))) {
      return { ...identity, status, media, error: e.errorName,
        parameters: digest(Object.keys(e.parameters).sort()) };
    }
    throw new IncompleteSqlComparison(sample.id, status || null);
  }
}

export class IncompleteSqlComparison extends Error {
  readonly id: string;
  readonly status: number | null;
  constructor(id: string, status: number | null) {
    super('No comparable SQL response');
    this.id = id;
    this.status = status;
  }
}

export async function localSqlCases(suite: Suite = 'default') {
  const samples = samplesFor(suite);
  const model = deleteProbe();
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  try {
    const target = { origin: new URL(server.url).origin, token, ontology: model.rid };
    const data = [];
    for (const sample of samples) {
      const row = await observe(target, sample, fetch);
      if (row.status !== sample.expected || (row.status === 200
          && row.rows !== sample.expectedRows)) {
        throw Error('Unexpected local fixture ' + sample.id);
      }
      data.push(row);
    }
    return data;
  } finally { await server.close(); }
}

export async function referenceSqlCases(env: NodeJS.ProcessEnv, send: typeof fetch = fetch,
  suite: Suite = 'default') {
  const samples = samplesFor(suite);
  const target = referenceTarget(env);
  const data = [];
  for (const sample of samples) data.push(await observe(target, sample, send));
  return data;
}

export function compareSql(local: Observation[], reference: unknown, suite: Suite = 'default') {
  const samples = samplesFor(suite);
  if (!Array.isArray(reference) || reference.length !== samples.length || local.length !== samples.length) {
    throw Error('Incomplete SQL comparison');
  }
  const requests = new Map(samples.map(sample => [sample.id, digest(sample.body)]));
  return local.map(row => {
    if (requests.get(row.id) !== row.request || !requests.delete(row.id)) throw Error('Unexpected local SQL sample');
    const matches = reference.filter(x => x?.id === row.id);
    if (matches.length !== 1 || matches[0].request !== row.request) throw Error('Missing or changed request');
    const other = matches[0];
    // Output field names come from the local format only, never from the reference.
    const different = (['status', 'media', 'schema', 'rows', 'values', 'error', 'parameters'] as const)
      .filter(key => row[key] !== other[key]);
    if (!different.length && !isDeepStrictEqual(row, other)) throw Error('Unexpected reference fields');
    return { id: row.id, different };
  });
}
