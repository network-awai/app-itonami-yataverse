// Conformance of the loopback OSDK server with the real @osdk/react@2.96.0 and
// @osdk/react-components@0.74.0 (Yataverse item 538).
//
// The components render headlessly in happy-dom at a loopback page origin
// (http://localhost:5173). They call the server at 127.0.0.1:<port> through
// happy-dom's fetch, which enforces the browser same-origin policy: every
// request goes through a real CORS preflight and the response is only
// readable when the server echoes the origin. Nothing is mocked between the
// packages and the server; each test checks both what the component rendered
// and the wire requests it made.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { installDom, PAGE_ORIGIN } from './react/dom.mts';

const uninstallDom = installDom();
test.after(() => uninstallDom());

const React = (await import('react')).default;
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { createClient } = await import('@osdk/client');
const { OsdkProvider } = await import('@osdk/react');
const { ObjectTable } = await import('@osdk/react-components/object-table');
const { FilterList } = await import('@osdk/react-components/filter-list');
const { ActionForm } = await import('@osdk/react-components/action-form');
const { startOsdkServer } = await import('../../src/osdk/server.mts');
const { loadModels } = await import('../../src/osdk/models.mts');

type Json = any;
const h = React.createElement;
const object = (apiName: string) => ({ type: 'object', apiName }) as Json;
const action = (apiName: string) => ({ type: 'action', apiName }) as Json;

interface Wire { method: string; path: string; body?: Json }

async function harness() {
  const token = randomBytes(32).toString('base64url');
  const serverLog: Json[] = [];
  const server = await startOsdkServer({ models: loadModels(['itonami-ui', 'kanji-itonami-p0-dapps']), token, seed: false, log: (entry) => serverLog.push(entry) });
  const wire: Wire[] = [];
  const pageFetch = globalThis.fetch; // happy-dom: same-origin policy and CORS enforced
  const recordingFetch = (async (input: Json, init?: Json) => {
    const request = new Request(input, init);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    wire.push({ method: request.method, path: new URL(request.url).pathname, ...(body ? { body } : {}) });
    return pageFetch(input, init);
  }) as typeof fetch;
  const clientFor = (id: string) => createClient(server.url, `ri.ontology.yataverse.ontology.${id}`, async () => token, undefined, recordingFetch);
  const roots: Array<{ unmount(): void }> = [];
  const render = async (id: string, element: Json) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => { root.render(h(OsdkProvider as Json, { client: clientFor(id) }, element)); });
    return container;
  };
  /** Let React, the client and the server settle until `done()` holds; scrolling asks the table for further pages. */
  const until = async (done: () => boolean, what: string, container?: Element) => {
    for (let i = 0; i < 100; i += 1) {
      await act(async () => {
        container?.querySelector('.osdkTableContainer')?.dispatchEvent(new Event('scroll'));
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      if (done()) return;
    }
    assert.fail(`timed out waiting for ${what}`);
  };
  const close = async () => {
    for (const root of roots) await act(async () => root.unmount());
    document.body.innerHTML = '';
    await server.close();
    assert.ok(!JSON.stringify(serverLog).includes(token), 'token appeared in the request log');
  };
  return { server, token, serverLog, wire, clientFor, render, until, close };
}

const review = (i: number, verdict: string) => ({
  reviewId: `r${i}`, screenId: 'soudan/intake', appId: i % 2 ? 'soudan' : 'yotei', actorKind: i % 3 ? 'human' : 'ai-agent',
  criterion: 'crest-wcag-aa', verdict, summary: `summary ${i}`, recordedAt: `2026-12-0${i + 1}T00:00:00.000Z`,
});
const REVIEWS = [review(0, 'fail'), review(1, 'pass'), review(2, 'fail'), review(3, 'pass'), review(4, 'fail')];

/** Rendered primary keys of an ObjectTable, top to bottom. */
const tableKeys = (container: Element) => [...container.querySelectorAll('tr')]
  .map((row) => [...row.querySelectorAll('td')].map((cell) => (cell.textContent ?? '').trim()).find((text) => /^r\d+$/.test(text)))
  .filter(Boolean);

function assertPreflighted(serverLog: Json[], path: string) {
  assert.ok(serverLog.some((entry) => entry.method === 'OPTIONS' && entry.path === path && entry.status === 204), `no CORS preflight for ${path}`);
}

test('ObjectTable lists through CORS with pageSize, pageToken and orderBy', async () => {
  const t = await harness();
  try {
    t.server.stores.get('itonami-ui')!.replaceAll({ ItonamiReviewItem: REVIEWS });
    const table = await t.render('itonami-ui', h(ObjectTable as Json, {
      objectType: object('ItonamiReviewItem'), pageSize: 2, defaultOrderBy: [{ property: 'recordedAt', direction: 'desc' }],
    }));
    await t.until(() => tableKeys(table).length === 5, 'all five rows', table);
    assert.deepEqual(tableKeys(table), ['r4', 'r3', 'r2', 'r1', 'r0']);

    const loads = t.wire.filter((entry) => entry.path.endsWith('/objectSets/loadObjects'));
    assert.equal(loads.length, 3, 'three pages of two');
    assert.ok(loads.every((entry) => entry.body.pageSize === 2));
    assert.ok(loads.every((entry) => JSON.stringify(entry.body.orderBy) === JSON.stringify({ fields: [{ field: 'recordedAt', direction: 'desc' }] })));
    assert.equal(loads[0].body.pageToken, undefined);
    assert.ok(loads[1].body.pageToken && loads[2].body.pageToken && loads[1].body.pageToken !== loads[2].body.pageToken);
    assert.ok(t.wire.some((entry) => entry.method === 'GET' && entry.path.endsWith('/objectTypes/ItonamiReviewItem/fullMetadata')));
    assertPreflighted(t.serverLog, '/api/v2/ontologies/ri.ontology.yataverse.ontology.itonami-ui/objectSets/loadObjects');
    assertPreflighted(t.serverLog, '/api/v2/ontologies/ri.ontology.yataverse.ontology.itonami-ui/objectTypes/ItonamiReviewItem/fullMetadata');
    assert.ok(t.serverLog.every((entry) => entry.status < 400), JSON.stringify(t.serverLog.filter((entry) => entry.status >= 400)));
  } finally {
    await t.close();
  }
});

test('FilterList aggregates values and narrows the ObjectTable with a where clause', async () => {
  const t = await harness();
  try {
    t.server.stores.get('itonami-ui')!.replaceAll({ ItonamiReviewItem: REVIEWS });
    let clause: Json;
    const definitions = [{ type: 'PROPERTY', id: 'verdict', key: 'verdict', label: 'Verdict', filterComponent: 'LISTOGRAM' }];
    const filters = await t.render('itonami-ui', h(FilterList as Json, {
      objectType: object('ItonamiReviewItem'), filterDefinitions: definitions,
      initialFilterStates: new Map([['verdict', { type: 'EXACT_MATCH', values: ['pass'] }]]),
      onFilterClauseChanged: (next: Json) => { clause = next; },
    }));
    // The listogram counts every value of the property (an aggregate groupBy).
    await t.until(() => /pass/.test(filters.textContent ?? '') && /fail/.test(filters.textContent ?? '') && clause !== undefined, 'listogram values and a clause');
    const aggregates = t.wire.filter((entry) => entry.path.endsWith('/objectSets/aggregate'));
    assert.ok(aggregates.length >= 1, 'FilterList aggregated');
    assert.ok(aggregates.some((entry) => JSON.stringify(entry.body.groupBy).includes('"verdict"')), JSON.stringify(aggregates.map((entry) => entry.body)));
    assertPreflighted(t.serverLog, '/api/v2/ontologies/ri.ontology.yataverse.ontology.itonami-ui/objectSets/aggregate');
    const text = filters.textContent ?? '';
    assert.match(text, /pass\s*2/);
    assert.match(text, /fail\s*3/);

    // The clause the FilterList emits drives the ObjectTable's where.
    assert.ok(JSON.stringify(clause).includes('pass'), JSON.stringify(clause));
    const table = await t.render('itonami-ui', h(ObjectTable as Json, { objectType: object('ItonamiReviewItem'), filter: clause, pageSize: 10 }));
    await t.until(() => tableKeys(table).length === 2, 'two passing rows', table);
    assert.deepEqual(tableKeys(table).sort(), ['r1', 'r3']);
    const filtered = t.wire.filter((entry) => entry.path.endsWith('/objectSets/loadObjects')).at(-1)!;
    assert.equal(filtered.body.objectSet.type, 'filter');
    assert.ok(JSON.stringify(filtered.body.objectSet.where).includes('"verdict"'));
  } finally {
    await t.close();
  }
});

test('ActionForm validates with VALIDATE_ONLY, then applies with VALIDATE_AND_EXECUTE (itonami-ui and kanji-itonami-p0-dapps)', async () => {
  const t = await harness();
  try {
    const submit = async (container: Element) => {
      const button = [...container.querySelectorAll('button')].find((item) => /submit/i.test(item.textContent ?? ''));
      assert.ok(button, 'submit button');
      await act(async () => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    };
    const applies = () => t.wire.filter((entry) => entry.path.endsWith('/apply'));

    // itonami-ui: a complete form is validated, then executed.
    const outcomes: Json[] = [];
    const formState = {
      reviewId: 'rev-form-1', screenId: 'soudan/intake', appId: 'soudan', actorKind: 'ai-agent', criterion: 'crest-wcag-aa',
      verdict: 'pass', summary: 'focus ring visible', recordedAt: new Date('2026-12-03T00:00:00.000Z'),
    };
    const form = await t.render('itonami-ui', h(ActionForm as Json, {
      actionDefinition: action('create-review-item'), formState, onFormStateChange: () => {},
      onValidationResponse: (validation: Json) => outcomes.push(['validation', validation.result]),
      onSuccess: (result: Json) => outcomes.push(['success', result]),
      onError: (error: Json) => outcomes.push(['error', String(error?.error)]),
    }));
    await t.until(() => [...form.querySelectorAll('button')].some((item) => /submit/i.test(item.textContent ?? '')), 'the form');
    assert.ok(t.wire.some((entry) => entry.method === 'GET' && entry.path.endsWith('/actionTypes/create-review-item')), 'ActionForm loaded the action type');
    await submit(form);
    await t.until(() => outcomes.some(([kind]) => kind === 'success' || kind === 'error'), 'the submission');
    assert.deepEqual(outcomes.map(([kind]) => kind), ['validation', 'success'], JSON.stringify(outcomes));
    assert.equal(outcomes[0][1], 'VALID');
    const [validate, execute] = applies();
    assert.equal(validate.body.options.mode, 'VALIDATE_ONLY');
    assert.equal(execute.body.options?.mode ?? 'VALIDATE_AND_EXECUTE', 'VALIDATE_AND_EXECUTE');
    assert.equal(execute.body.parameters.recordedAt, '2026-12-03T00:00:00.000Z');
    assertPreflighted(t.serverLog, '/api/v2/ontologies/ri.ontology.yataverse.ontology.itonami-ui/actions/create-review-item/apply');
    const created = t.server.stores.get('itonami-ui')!.get('ItonamiReviewItem', 'rev-form-1');
    assert.equal(created?.summary, 'focus ring visible');
    assert.equal(created?.actorKind, 'ai-agent');

    // kanji-itonami-p0-dapps: an INVALID dry run (no primary key) stops before execute and is shown.
    const before = applies().length;
    const p0Outcomes: Json[] = [];
    const invalid = await t.render('kanji-itonami-p0-dapps', h(ActionForm as Json, {
      actionDefinition: action('record-p0-evidence'), formState: { appId: 'soudan', track: 'qa', outcome: 'pass' }, onFormStateChange: () => {},
      onValidationResponse: (validation: Json) => p0Outcomes.push(validation.result),
      onSuccess: () => p0Outcomes.push('success'),
    }));
    await t.until(() => [...invalid.querySelectorAll('button')].some((item) => /submit/i.test(item.textContent ?? '')), 'the P0 form');
    await submit(invalid);
    await t.until(() => p0Outcomes.length > 0, 'the P0 validation');
    // The form shows the server's INVALID result and blocks submission.
    await t.until(() => /1 issue/.test(invalid.querySelector('.osdkFormErrorIndicator')?.textContent ?? ''), 'the validation error');
    assert.ok([...invalid.querySelectorAll('button')].find((item) => /submit/i.test(item.textContent ?? ''))?.hasAttribute('disabled'));
    assert.deepEqual(p0Outcomes, ['INVALID']);
    assert.deepEqual(applies().slice(before).map((entry) => entry.body.options?.mode), ['VALIDATE_ONLY']);
    assert.equal(t.server.stores.get('kanji-itonami-p0-dapps')!.count(), 0, 'nothing was written');

    // ...and a complete one creates the evidence, which an ObjectTable then lists.
    const done: Json[] = [];
    const valid = await t.render('kanji-itonami-p0-dapps', h(ActionForm as Json, {
      actionDefinition: action('record-p0-evidence'), onFormStateChange: () => {},
      formState: { evidenceId: 'ev-1', appId: 'soudan', gateId: 'soudan-qa-unit', track: 'qa', observedAt: new Date('2026-12-03T01:02:03.000Z'), sourceRef: 'pnpm test', outcome: 'pass', summary: 'unit tests green' },
      onSuccess: () => done.push('success'), onError: (error: Json) => done.push(String(error?.error)),
    }));
    await t.until(() => [...valid.querySelectorAll('button')].some((item) => /submit/i.test(item.textContent ?? '')), 'the second P0 form');
    await submit(valid);
    await t.until(() => done.length > 0, 'the P0 submission');
    assert.deepEqual(done, ['success']);
    assert.deepEqual(applies().slice(before + 1).map((entry) => entry.body.options?.mode ?? 'VALIDATE_AND_EXECUTE'), ['VALIDATE_ONLY', 'VALIDATE_AND_EXECUTE']);
    const table = await t.render('kanji-itonami-p0-dapps', h(ObjectTable as Json, { objectType: object('P0DappEvidence'), pageSize: 5 }));
    await t.until(() => /unit tests green/.test(table.textContent ?? ''), 'the created evidence', table);
  } finally {
    await t.close();
  }
});

test('ObjectTable streamUpdates subscribes over ontologySubscriptions and shows changes', async () => {
  const t = await harness();
  try {
    t.server.stores.get('itonami-ui')!.replaceAll({ ItonamiReviewItem: REVIEWS.slice(0, 2) });
    const table = await t.render('itonami-ui', h(ObjectTable as Json, { objectType: object('ItonamiReviewItem'), pageSize: 10, streamUpdates: true }));
    await t.until(() => tableKeys(table).length === 2, 'the initial rows', table);
    const ws = '/api/v2/ontologySubscriptions/ontologies/ri.ontology.yataverse.ontology.itonami-ui/streamSubscriptions';
    await t.until(() => t.serverLog.some((entry) => entry.method === 'WS' && entry.path === ws && entry.status === 101), 'the subscription');

    // Another writer (here a Node client, as an agent would) applies an action.
    const writer = createClient(t.server.url, 'ri.ontology.yataverse.ontology.itonami-ui', async () => t.token);
    await writer(action('create-review-item')).applyAction(review(7, 'pass'));
    await t.until(() => tableKeys(table).includes('r7'), 'the streamed row', table);
    // A modify streams too.
    await writer(action('modify-review-item')).applyAction({ objectToModifyParameter: 'r0', verdict: 'pass', summary: 'fixed after review' } as Json);
    await t.until(() => /fixed after review/.test(table.textContent ?? ''), 'the streamed modification', table);
    const loads = t.wire.filter((entry) => entry.path.endsWith('/objectSets/loadObjects')).length;
    assert.ok(loads <= 2, `rows arrived over the subscription, not by refetching (${loads} loads)`);
  } finally {
    await t.close();
  }
});

test('the page origin is cross-origin to the server, so these tests exercise CORS', async () => {
  const t = await harness();
  try {
    assert.notEqual(new URL(t.server.url).origin, PAGE_ORIGIN);
    assert.equal(window.location.origin, PAGE_ORIGIN);
  } finally {
    await t.close();
  }
});
