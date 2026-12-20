import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { assertOntologySqlAggregates } from './ontology-sql-aggregates.mts';
import { assertOntologySqlArrays } from './ontology-sql-arrays.mts';
import { assertOntologySqlCalendar } from './ontology-sql-calendar.mts';
import { assertOntologySqlConditionals } from './ontology-sql-conditionals.mts';
import { assertOntologySqlNumeric } from './ontology-sql-numeric.mts';
import { assertOntologySqlParameterTransport } from './ontology-sql-parameter-fixture.mts';
import { assertOntologySqlStrings } from './ontology-sql-strings.mts';
import { assertOntologySqlWindows } from './ontology-sql-windows.mts';

export {
  ASYNC_SQL_LAB_BRANCH,
  ASYNC_SQL_MEASUREMENT_ROWS,
  assertAsyncSqlClients,
  assertAsyncSqlLifecycleClients,
  type AsyncSqlGate,
} from './ontology-sql-async.mts';

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const suites = {
  parameters: assertOntologySqlParameterTransport,
  calendar: assertOntologySqlCalendar,
  strings: assertOntologySqlStrings,
  numeric: assertOntologySqlNumeric,
  arrays: assertOntologySqlArrays,
  conditionals: assertOntologySqlConditionals,
  aggregates: assertOntologySqlAggregates,
  windows: assertOntologySqlWindows,
};

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

export async function assertOntologySqlClients(t: TestContext, base: string, ontology: string, token: string,
  transport: typeof fetch) {
  const reference = new Map<string, string[]>();
  for (const [version, specifier] of implementations) {
    await t.test('Ontology SQL transport and Arrow results with OSDK ' + version, async sub => {
      const { createPlatformClient } = await import(specifier);
      for (const [suite, exercise] of Object.entries(suites)) {
        const observations: string[] = [];
        const counts: Record<string, number> = {};
        let calls = 0, dry = 0, clock = 0, arrow = 0;
        const observe: typeof fetch = async (input, init) => {
          // Inspect a copy. No request body, bearer token or response is logged.
          const req = new Request(input instanceof Request ? input.clone() : input, init);
          const url = new URL(req.url);
          assert.equal(url.origin, new URL(base).origin);
          assert.equal(req.method, 'POST');
          assert.equal(url.pathname, '/api/v2/sqlQueries/executeOntology');
          assert.deepEqual(url.searchParams.getAll('preview'), ['true']);
          assert.ok(req.headers.get('authorization') === 'Bearer ' + token);
          const body = await req.json();
          assert.equal(body.ontologyIdentifier, ontology);
          assert.equal(typeof body.query, 'string');
          if (body.dryRun) dry++;
          const response = await transport(input, init);
          const copy = response.clone();
          counts[copy.status] = (counts[copy.status] ?? 0) + 1;
          let result: string;
          if (copy.ok) {
            const bytes = new Uint8Array(await copy.arrayBuffer());
            // The calendar fixture checks the time and schema within each
            // response. Its actual instant must not be pinned across calls.
            if (/\bCURRENT_(?:TIMESTAMP|DATE)\b/i.test(body.query) && !body.dryRun) {
              result = 'clock';
              clock++;
            } else {
              result = digest(bytes);
              arrow++;
            }
          } else {
            const { errorName } = await copy.json();
            assert.equal(typeof errorName, 'string');
            result = errorName;
          }
          // Normalize only the environment-specific ontology and omit
          // credentials and per-error IDs. Preserve status, MIME and order.
          delete body.ontologyIdentifier;
          observations.push(digest(JSON.stringify([req.method, url.pathname, url.search, body,
            copy.status, copy.headers.get('content-type'), result])));
          return response;
        };
        const platform = createPlatformClient(base, async () => token, undefined, observe);
        await exercise((query, options) => {
          calls++;
          return SqlQueries.executeOntology(platform, { query, ontologyIdentifier: ontology, ...options }, { preview: true });
        });
        assert.ok(calls > 0 && arrow > 0 && dry > 0, suite);
        assert.equal(observations.length, calls, suite + ' request count');
        assert.equal(clock, suite === 'calendar' ? 1 : 0);
        const prior = reference.get(suite);
        if (prior) {
          assert.equal(observations.length, prior.length);
          observations.forEach((value, i) => assert.equal(value, prior[i], suite + ' request ' + i));
        } else {
          reference.set(suite, observations);
        }
        sub.diagnostic('OSDK_SQL_OBSERVED ' + JSON.stringify({
          version, suite, calls, dry, clock, arrow, counts, digest: digest(observations.join('\n')),
        }));
      }
    });
  }
}
