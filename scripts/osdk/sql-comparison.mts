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
};
const fixtures: Fixture[] = [
  { id: 'scalar', query: 'SELECT 1 AS n' },
  { id: 'case', query: 'SELECT CASE WHEN TRUE THEN 1 ELSE 0 END AS n' },
  { id: 'if', query: 'SELECT IF(TRUE, 1, 0) AS n' },
  { id: 'int-width', query: 'SELECT 2 + 3 AS n, 16777217 + 0F AS mixed' },
  { id: 'decimal', query: "SELECT CAST('1.234567891234567890' AS DECIMAL(38,18)) * 2 AS product" },
  { id: 'decimal-cast', query: "SELECT CAST('1.234567891234567890' AS DECIMAL(38,18)) * CAST(2 AS INT) AS product" },
  { id: 'decimal-null', query: 'SELECT CAST(1.25 AS DECIMAL(4,2)) / NULL AS divisor, NULL / CAST(1.25 AS DECIMAL(4,2)) AS dividend' },
  { id: 'empty', query: 'SELECT CAST(NULL AS SHORT) AS n WHERE FALSE' },
  { id: 'limit', query: 'SELECT x FROM (VALUES (2), (1)) AS inputs(x) ORDER BY x', rowLimit: 1 },
  { id: 'long', query: 'SELECT ? AS n',
    parameters: { type: 'unnamedParameterValues', values: [{ type: 'long', value: '9007199254740993' }] } },
  { id: 'named', query: 'SELECT :amount AS n',
    parameters: { type: 'namedParameterMapping', mapping: { amount: { type: 'decimal', value: '1.250' } } } },
  { id: 'parse', query: 'SELECT 1 +', error: 'parse' },
  { id: 'overflow', query: 'SELECT (2147483647 + 1) - 1 AS n', error: 'execution' },
  { id: 'zero', query: 'SELECT 1 / 0 AS n', error: 'execution' },
];

const samples = fixtures.flatMap(({ id, error, ...input }) => [true, false].map(dryRun => ({
  id: id + (dryRun ? '-dry' : '-run'),
  body: { ...input, dryRun },
  expected: error === 'parse' ? 400 : error === 'execution' && !dryRun ? 500 : 200,
})));
type Sample = typeof samples[number];
type Observation = {
  id: string; request: string; status: number; media: string;
  schema?: string; values?: string; rows?: number;
  error?: 'QueryParseError' | 'OntologyQueryFailed'; parameters?: string;
};

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// These small queries have at most two rows. Bound both the SDK's JSON error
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

export async function localSqlCases() {
  const model = deleteProbe();
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [model], token, seed: false });
  try {
    const target = { origin: new URL(server.url).origin, token, ontology: model.rid };
    const data = [];
    for (const sample of samples) {
      const row = await observe(target, sample, fetch);
      if (row.status !== sample.expected || (row.status === 200
          && row.rows !== (sample.body.dryRun || sample.id === 'empty-run' ? 0 : 1))) {
        throw Error('Unexpected local fixture ' + sample.id);
      }
      data.push(row);
    }
    return data;
  } finally { await server.close(); }
}

export async function referenceSqlCases(env: NodeJS.ProcessEnv, send: typeof fetch = fetch) {
  const target = referenceTarget(env);
  const data = [];
  for (const sample of samples) data.push(await observe(target, sample, send));
  return data;
}

export function compareSql(local: Observation[], reference: unknown) {
  if (!Array.isArray(reference) || reference.length !== samples.length || local.length !== samples.length) {
    throw Error('Incomplete SQL comparison');
  }
  return local.map(row => {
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
