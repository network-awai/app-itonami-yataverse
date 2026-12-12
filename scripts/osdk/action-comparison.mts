// Compare synthetic fixtures only. Never execute an action or print a reference payload.
import { createPlatformClient } from '@osdk/client';
import { Actions } from '@osdk/foundry.ontologies';
import { ActionTypesV2 } from '@osdk/foundry.ontologies';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { fromMakerIr } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { makerInput } from '../../test/osdk/maker-input.mts';

const suites: { fixture: string, action: string, inputs: [Record<string, string | number | string[]>, boolean][] }[] = [
  { fixture: 'datetime-action', action: 'add-period', inputs: [
    [{ start: '2025-12-31' }, false], [{ start: '2026-01-01' }, true],
    [{ cutoff: '2026-06-01T00:00:00.000002Z' }, false],
    [{ event: '2026-02-22T00:00:00.123456Z' }, true],
    [{ event: '2026-03-01T00:05:00.123456Z' }, false],
  ] },
  { fixture: 'constrained-action', action: 'record-decision', inputs: [
    [{ code: 'a', amount: 5 }, true], [{ code: 'abc', amount: 6 }, false],
    [{ zone: 'east', code: 'a', amount: 9 }, false], [{ zone: 'east', code: 'AB', amount: 10 }, true],
  ] },
  { fixture: 'list-action', action: 'record-list', inputs: [
    [{ tags: [] }, false], [{ tags: ['a'] }, false],
    [{ tags: ['a', 'b'], limit: 2 }, true], [{ tags: ['a', 'b'], limit: 3 }, false],
    [{ tags: ['a', 'b', 'c'], limit: 3 }, true], [{ tags: ['a', 'b', 'c', 'd'] }, false],
  ] },
];

function casesFor({ action, inputs }: typeof suites[number]) {
  return [
    { action, operation: 'getActionType' as const },
    ...inputs.map(([p]) => ({
      action, operation: 'applyWithOverrides' as const,
      request: { parameters: { id: 'sample', ...p }, options: { mode: 'VALIDATE_ONLY' as const } },
      overrides: { uniqueIdentifierLinkIdValues: {}, actionExecutionTime: '2026-03-01T00:00:00.123456Z' },
    })),
  ];
}
type Sample = ReturnType<typeof casesFor>[number];
type Target = { origin: string, token: string, ontology: string };
type Result = Sample & { status?: number, parameters?: unknown, validation?: unknown, edits?: unknown };

async function runCase(target: Target, sample: Sample, send: typeof fetch): Promise<Result> {
  const { origin, token, ontology } = target;
  const prefix = origin + '/api/v2/ontologies/' + ontology;
  const metadata = sample.operation === 'getActionType';
  const url = prefix + (metadata ? '/actionTypes/' + sample.action
    : '/actions/' + sample.action + '/applyWithOverrides?preview=true');
  let status: number | undefined;
  let sent = false;
  const client = createPlatformClient(origin, async () => token, undefined, async (input, init) => {
    const req = new Request(input, init);
    if (sent || req.url !== url || req.method !== (metadata ? 'GET' : 'POST')
        || (!metadata && !equal(JSON.parse(await req.clone().text()), {
          request: sample.request, overrides: sample.overrides,
        }))) throw Error('Unexpected SDK request');
    sent = true;
    const response = await send(new Request(req, { redirect: 'error', signal: AbortSignal.timeout(15000) }));
    status = response.status;
    return response;
  });
  try {
    if (metadata) {
      const { parameters } = await ActionTypesV2.get(client, ontology, sample.action);
      return { ...sample, status, parameters };
    }
    const response = await Actions.applyWithOverrides(client, ontology, sample.action,
      { request: sample.request, overrides: sample.overrides }, { preview: true });
    return { ...sample, status, validation: response.validation,
      ...('edits' in response ? { edits: response.edits } : {}) };
  } catch {
    return { ...sample, status };
  }
}

export async function localCases() {
  const models = suites.map(({ fixture }, i) => fromMakerIr(makerInput(fixture),
    { id: 'synthetic' + i, displayName: 'Test', description: '' }));
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models, token, seed: false });
  const data: Result[] = [];
  try {
    for (const [i, model] of models.entries()) {
      const target = { origin: new URL(server.url).origin, token, ontology: model.rid };
      for (const [j, sample] of casesFor(suites[i]).entries()) {
        const row = await runCase(target, sample, fetch);
        const expected = j && (suites[i].inputs[j - 1][1] ? 'VALID' : 'INVALID');
        if (row.status !== 200 || 'edits' in row || (j ? !record(row.validation) || row.validation.result !== expected
          || !record(row.validation.parameters) || !Array.isArray(row.validation.submissionCriteria)
          : !record(row.parameters) || !Object.hasOwn(row.parameters, 'id'))) {
          throw Error('Unexpected local response for ' + sample.action + ' #' + j);
        }
        data.push(row);
      }
      for (const type of Object.keys(model.objectTypes)) {
        if (server.stores.get(model.id)!.all(type).length) throw Error('VALIDATE_ONLY wrote objects');
      }
    }
    return data;
  } finally { await server.close(); }
}

function record(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

export async function referenceCases(env: NodeJS.ProcessEnv, send: typeof fetch = fetch) {
  const { FOUNDRY_BASE_URL: base, FOUNDRY_TOKEN: token, FOUNDRY_ONTOLOGY_RID: ontology } = env;
  if (!base || !token?.trim() || !ontology || !/^ri\.ontology\.[\w-]+\.ontology\.[\w-]+$/.test(ontology)) {
    throw Error('Missing or invalid Foundry configuration');
  }
  const { origin, hostname } = new URL(base);
  if (!origin.startsWith('https://') || (base !== origin && base !== origin + '/')
      || /(^|\.)gftd(\.|$)/i.test(hostname)) throw Error('Invalid Foundry origin');
  const data = [];
  for (const sample of suites.flatMap(casesFor)) {
    const row = await runCase({ origin, token, ontology }, sample, send);
    data.push(row);
    if (row.status !== 200 || 'edits' in row ||
        !record(sample.operation === 'getActionType' ? row.parameters : row.validation)) break;
  }
  return data;
}

// Report only paths already present in the public synthetic fixture.
function difference(local: unknown, other: unknown, path: string): string | undefined {
  if (equal(local, other)) return;
  if (Array.isArray(local) && Array.isArray(other) && local.length === other.length) {
    for (const [index, value] of local.entries()) {
      const diff = difference(value, other[index], path + '[' + index + ']');
      if (diff) return diff;
    }
  }
  if (record(local) && record(other)) {
    for (const key of Object.keys(local)) {
      if (!Object.hasOwn(other, key)) return path + '.' + key;
      const diff = difference(local[key], other[key], path + '.' + key);
      if (diff) return diff;
    }
  }
  return path;
}

export function compare(local: Result[], reference: unknown) {
  if (!Array.isArray(reference) || reference.length !== local.length) throw Error('Incomplete case set');
  const pending: unknown[] = reference.slice();
  return local.map((row, i) => {
    const matches = pending.filter(x => record(x) && x.action === row.action && x.operation === row.operation
      && (row.operation === 'getActionType' ? !('request' in x || 'overrides' in x)
        : equal(x.request, row.request) && equal(x.overrides, row.overrides)));
    const other = matches[0];
    if (matches.length !== 1 || !record(other)) throw Error('Duplicate or mismatched case');
    pending.splice(pending.indexOf(other), 1);
    const field = row.operation === 'getActionType' ? 'parameters' : 'validation';
    const status = other.status;
    const id = row.action + '-' + (i + 1);
    if ((status !== undefined && status !== 200) || !record(other[field])) {
      return { id, result: 'unavailable', status: Number.isInteger(status) ? status : null };
    }
    const path = 'edits' in other ? 'edits' : difference(row[field], other[field], field);
    return { id, result: path ? 'different' : 'match', path, status: status ?? null };
  });
}
