// Conformance cases driven only through the official @osdk/client.
//
// Every expectation is computed from data the client itself listed, so the
// same cases run against synthetic CI seeds and against a resident server
// that holds imported history. Writes use unique primary keys.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ActionValidationError, createClient } from '@osdk/client';
import type { ActionTypeModel, LinkModel, ObjectTypeModel, OntologyModel, WireDataType } from '../../src/osdk/model.mts';

type Json = Record<string, any>;
export type Status = 'pass' | 'fail' | 'skip';
export interface CaseResult { ontology: string; operation: string; status: Status; detail: string; ms: number }
export type Overlay = Record<string, Record<string, unknown[]>>;

export const OPERATIONS = [
  'list', 'pagination', 'get', 'where', 'aggregate', 'link',
  'action-create', 'action-modify', 'action-delete',
  'reject-params', 'reject-missing-pk', 'reject-duplicate', 'reject-criteria',
  'subscribe',
] as const;

const SENTINEL = '__yataverse_conformance_reject__';
const ORDER = (a: unknown, b: unknown) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
const pkSet = (objects: Json[]) => objects.map((object) => object.$primaryKey).sort(ORDER);

class Skip extends Error {}

function sampleValue(dataType: WireDataType, name: string, existing: (type: string) => unknown): unknown {
  switch (dataType.type) {
    case 'string': return `conformance-${name}`;
    case 'integer': case 'long': case 'short': case 'byte': return 7;
    case 'double': case 'float': case 'decimal': return 1.25;
    case 'boolean': return true;
    case 'timestamp': return '2026-12-02T00:00:00.000Z';
    case 'date': return '2026-12-02';
    case 'object': return existing(String(dataType.objectTypeApiName));
    case 'array': return [sampleValue(dataType.subType as WireDataType, name, existing)];
    default: return undefined;
  }
}

function wrongValue(dataType: WireDataType): unknown {
  switch (dataType.type) {
    case 'string': return 12345;
    case 'boolean': return 'not-a-boolean';
    default: return 'not-a-number';
  }
}

function localMatch(where: Json, row: Json): boolean {
  const [[key, value]] = Object.entries(where);
  if (key === '$and') return (value as Json[]).every((item) => localMatch(item, row));
  if (key === '$or') return (value as Json[]).some((item) => localMatch(item, row));
  if (key === '$not') return !localMatch(value, row);
  const actual = row[key];
  if (value === null || typeof value !== 'object') return actual !== undefined && actual === value;
  const [[op, arg]] = Object.entries(value as Json);
  const cmp = (x: unknown, y: unknown) => {
    if (typeof x === 'string' && typeof y === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(x)) return Date.parse(x) - Date.parse(y);
    return (x as number) < (y as number) ? -1 : (x as number) > (y as number) ? 1 : 0;
  };
  switch (op) {
    case '$eq': return actual === arg;
    case '$in': return actual !== undefined && (arg as unknown[]).includes(actual);
    case '$isNull': return arg ? actual === undefined : actual !== undefined;
    case '$startsWith': return typeof actual === 'string' && actual.toLowerCase().startsWith(String(arg).toLowerCase());
    case '$gt': return actual !== undefined && cmp(actual, arg) > 0;
    case '$lt': return actual !== undefined && cmp(actual, arg) < 0;
    default: throw new Error(`no local evaluator for ${op}`);
  }
}

export interface ConformanceOptions {
  baseUrl: string;
  token: string;
  models: OntologyModel[];
  overlay: Overlay;
  /** Optional cap on rows listed per object type (resident data can be large). */
  maxRowsPerType?: number;
  subscribeTimeoutMs?: number;
}

export async function runConformance(options: ConformanceOptions): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const model of options.models) results.push(...await runOntology(model, options));
  return results;
}

async function runOntology(model: OntologyModel, options: ConformanceOptions): Promise<CaseResult[]> {
  const client = createClient(options.baseUrl, model.rid, async () => options.token);
  const results: CaseResult[] = [];
  const objectDef = (apiName: string) => ({ type: 'object', apiName }) as any;
  const actionDef = (apiName: string) => ({ type: 'action', apiName }) as any;
  const run = async (operation: string, body: () => Promise<string>) => {
    const started = Date.now();
    try {
      const detail = await body();
      results.push({ ontology: model.id, operation, status: 'pass', detail, ms: Date.now() - started });
    } catch (error) {
      const skipped = error instanceof Skip;
      results.push({ ontology: model.id, operation, status: skipped ? 'skip' : 'fail', detail: String((error as Error)?.message ?? error).split('\n')[0].slice(0, 300), ms: Date.now() - started });
    }
  };
  const unique = randomBytes(4).toString('hex');
  const max = options.maxRowsPerType ?? 5000;

  // ---- list every object type
  const rows = new Map<string, Json[]>();
  const listAll = async (apiName: string, pageSize = 1000) => {
    const out: Json[] = [];
    let token: string | undefined;
    do {
      const page: Json = await client(objectDef(apiName)).fetchPage({ $pageSize: pageSize, ...(token ? { $nextPageToken: token } : {}) });
      out.push(...page.data);
      token = page.nextPageToken;
    } while (token && out.length < max);
    return out;
  };
  await run('list', async () => {
    let total = 0;
    for (const type of Object.values(model.objectTypes)) {
      const objects = await listAll(type.apiName);
      const keys = pkSet(objects);
      assert.equal(new Set(keys.map((key) => JSON.stringify(key))).size, keys.length, `${type.apiName}: duplicate primary keys`);
      for (const object of objects) assert.equal(object.$apiName, type.apiName);
      rows.set(type.apiName, objects);
      total += objects.length;
    }
    return `${Object.keys(model.objectTypes).length} types, ${total} objects`;
  });

  // Subject type: has rows, a MANY link with matches, and a string property with 2+ values.
  const stringProps = (type: ObjectTypeModel) => Object.entries(type.properties)
    .filter(([name, prop]) => prop.dataType.type === 'string' && name !== type.primaryKey)
    .map(([name]) => name)
    .filter((name) => new Set((rows.get(type.apiName) ?? []).map((row) => row[name]).filter((v) => v !== undefined)).size >= 2);
  const manyLinks = (typeName: string) => model.links.filter((link) => link.sourceType === typeName && link.cardinality === 'MANY');
  const linkedPair = (link: LinkModel) => {
    for (const source of rows.get(link.sourceType) ?? []) {
      const key = source[link.sourceKey];
      if (key === undefined) continue;
      const targets = (rows.get(link.targetType) ?? []).filter((row) => row[link.targetKey] === key);
      if (targets.length) return { source, targets };
    }
    return undefined;
  };
  const subject = Object.values(model.objectTypes)
    .filter((type) => (rows.get(type.apiName)?.length ?? 0) >= 2 && stringProps(type).length && manyLinks(type.apiName).some((link) => linkedPair(link)))
    .sort((a, b) => (rows.get(b.apiName)!.length - rows.get(a.apiName)!.length) || ORDER(a.apiName, b.apiName))[0]
    ?? Object.values(model.objectTypes).find((type) => (rows.get(type.apiName)?.length ?? 0) >= 2);
  const subjectRows = subject ? rows.get(subject.apiName) ?? [] : [];

  await run('pagination', async () => {
    if (!subject) throw new Skip('no object type with 2+ rows');
    const size = Math.max(1, Math.ceil(Math.min(subjectRows.length, 50) / 4));
    const paged = await listAll(subject.apiName, size);
    const whole = await listAll(subject.apiName, 10000);
    assert.deepEqual(pkSet(paged), pkSet(whole));
    const first: Json = await client(objectDef(subject.apiName)).fetchPage({ $pageSize: size });
    assert.ok(first.nextPageToken || whole.length <= size, 'expected a nextPageToken');
    let rejected = false;
    try { await client(objectDef(subject.apiName)).fetchPage({ $pageSize: size, $nextPageToken: 'y1.1.forged-token-forged-token-forg' }); } catch { rejected = true; }
    assert.ok(rejected, 'forged page token accepted');
    return `${subject.apiName}: ${paged.length} rows in pages of ${size}; forged token rejected`;
  });

  await run('get', async () => {
    if (!subject) throw new Skip('no rows');
    const listed = subjectRows[0];
    const fetched: Json = await client(objectDef(subject.apiName)).fetchOne(listed.$primaryKey);
    for (const name of Object.keys(subject.properties)) assert.deepEqual(fetched[name], listed[name], `property ${name}`);
    let missing = false;
    try { await client(objectDef(subject.apiName)).fetchOne(`missing-${unique}`); } catch { missing = true; }
    assert.ok(missing, 'fetchOne of a missing key resolved');
    return `${subject.apiName}/${listed.$primaryKey}; missing key rejected`;
  });

  await run('where', async () => {
    if (!subject) throw new Skip('no rows');
    const s = stringProps(subject)[0];
    if (!s) throw new Skip(`${subject.apiName} has no string property with 2+ values`);
    const values = [...new Set(subjectRows.map((row) => row[s]).filter((v) => v !== undefined))].sort(ORDER) as string[];
    const ordered = Object.entries(subject.properties).find(([name, prop]) => name !== subject.primaryKey
      && ['integer', 'long', 'double', 'timestamp'].includes(prop.dataType.type)
      && subjectRows.some((row) => row[name] !== undefined))?.[0];
    const nullable = Object.keys(subject.properties).find((name) => subjectRows.some((row) => row[name] === undefined) && subjectRows.some((row) => row[name] !== undefined));
    const clauses: Json[] = [
      { [s]: values[0] },
      { [s]: { $in: values.slice(0, 2) } },
      { [s]: { $startsWith: values[0].slice(0, Math.max(1, Math.min(4, values[0].length - 1))) } },
      { $or: [{ [s]: values[0] }, { [s]: values[1] }] },
      { $not: { [s]: values[0] } },
    ];
    if (nullable) clauses.push({ [nullable]: { $isNull: true } }, { $and: [{ [s]: values[0] }, { $not: { [nullable]: { $isNull: true } } }] });
    if (ordered) {
      const sorted = subjectRows.map((row) => row[ordered]).filter((v) => v !== undefined).sort((a, b) => (typeof a === 'string' ? Date.parse(a) - Date.parse(b) : a - b));
      const mid = sorted[Math.floor(sorted.length / 2)];
      clauses.push({ [ordered]: { $gt: mid } }, { [ordered]: { $lt: mid } });
    }
    for (const where of clauses) {
      const got: Json = await client(objectDef(subject.apiName)).where(where).fetchPage({ $pageSize: 10000 });
      const want = subjectRows.filter((row) => localMatch(where, row));
      assert.deepEqual(pkSet(got.data), pkSet(want), `where ${JSON.stringify(where)}`);
    }
    return `${subject.apiName}: ${clauses.length} clauses (eq, in, startsWith, $or, $not${nullable ? ', isNull, $and' : ''}${ordered ? ', gt, lt' : ''})`;
  });

  await run('aggregate', async () => {
    if (!subject) throw new Skip('no rows');
    const s = stringProps(subject)[0];
    const numeric = Object.entries(subject.properties).find(([name, prop]) => name !== subject.primaryKey
      && ['integer', 'long', 'double'].includes(prop.dataType.type) && subjectRows.some((row) => typeof row[name] === 'number'))?.[0];
    const select: Json = { $count: 'unordered' };
    if (numeric) for (const m of ['min', 'max', 'sum', 'avg']) select[`${numeric}:${m}`] = 'unordered';
    const total: Json = await client(objectDef(subject.apiName)).aggregate({ $select: select } as any);
    assert.equal(total.$count, subjectRows.length);
    if (numeric) {
      const nums = subjectRows.map((row) => row[numeric]).filter((v) => typeof v === 'number') as number[];
      const sum = nums.reduce((a, b) => a + b, 0);
      assert.equal(total[numeric].min, Math.min(...nums));
      assert.equal(total[numeric].max, Math.max(...nums));
      assert.ok(Math.abs(total[numeric].sum - sum) < 1e-6, 'sum');
      assert.ok(Math.abs(total[numeric].avg - sum / nums.length) < 1e-6, 'avg');
    }
    if (s) {
      const grouped: Json[] = await client(objectDef(subject.apiName)).aggregate({ $select: { $count: 'unordered' }, $groupBy: { [s]: 'exact' } } as any);
      const want = new Map<string, number>();
      for (const row of subjectRows) if (row[s] !== undefined) want.set(row[s], (want.get(row[s]) ?? 0) + 1);
      assert.deepEqual(new Map(grouped.map((entry) => [entry.$group[s], entry.$count])), want);
    }
    return `${subject.apiName}: count${numeric ? `, ${numeric} min/max/sum/avg` : ''}${s ? `, groupBy ${s}` : ''}`;
  });

  await run('link', async () => {
    if (!subject) throw new Skip('no rows');
    const link = manyLinks(subject.apiName).find((item) => linkedPair(item));
    if (!link) throw new Skip(`${subject.apiName} has no populated MANY link`);
    const pair = linkedPair(link)!;
    const source: Json = await client(objectDef(subject.apiName)).fetchOne(pair.source.$primaryKey);
    const many: Json = await source.$link[link.apiName].fetchPage({ $pageSize: 10000 });
    assert.deepEqual(pkSet(many.data), pkSet(pair.targets));
    const reverse = model.links.find((item) => item.linkTypeId === link.linkTypeId && item.cardinality === 'ONE')!;
    const target: Json = await client(objectDef(link.targetType)).fetchOne(pair.targets[0].$primaryKey);
    const back: Json = await target.$link[reverse.apiName].fetchOne();
    assert.equal(back.$primaryKey, pair.source.$primaryKey);
    const pivot: Json = await client(objectDef(subject.apiName)).where({ [subject.primaryKey]: pair.source.$primaryKey }).pivotTo(link.apiName as never).fetchPage({ $pageSize: 10000 });
    assert.deepEqual(pkSet(pivot.data), pkSet(pair.targets));
    return `${subject.apiName}.${link.apiName} -> ${pair.targets.length} ${link.targetType}; reverse ${reverse.apiName}; pivotTo`;
  });

  // ---- actions
  const overlay = options.overlay[model.id] ?? {};
  const creates = Object.values(model.actionTypes).filter((action) => action.rules.length === 1 && action.rules[0].type === 'addObject');
  const modifies = Object.values(model.actionTypes).filter((action) => action.rules.length === 1 && action.rules[0].type === 'modifyObject');
  // A synthetic modify sends one arbitrary value, which an action with
  // ontology-defined submission criteria may rightly reject, so an action
  // without them goes first. A guarded one is still used when it is the only one.
  const guarded = (action: ActionTypeModel) => ((action.criteria ?? []) as Json[]).some(({ origin }) => origin === 'ontology');
  modifies.sort((a, b) => Number(guarded(a)) - Number(guarded(b)));
  const deletes = Object.values(model.actionTypes).filter((action) => action.rules.length === 1 && action.rules[0].type === 'deleteObject');
  const create = creates.find((action) => overlay[action.apiName])
    ?? creates.find((action) => deletes.some((d) => d.rules[0].objectType === action.rules[0].objectType))
    ?? creates.find((action) => modifies.some((modify) => !guarded(modify) && modify.rules[0].objectType === action.rules[0].objectType))
    ?? creates.find((action) => modifies.some((modify) => modify.rules[0].objectType === action.rules[0].objectType))
    ?? creates.find((action) => Object.keys(action.parameters).length > 1) // prefer one with a parameter besides its key
    ?? creates[0];
  const existing = (typeName: string) => rows.get(typeName)?.[0]?.$primaryKey;
  const pkParam = (action: ActionTypeModel) => {
    const rule = action.rules[0];
    const source = rule.propertyValues[model.objectTypes[rule.objectType].primaryKey];
    return source?.type === 'parameterId' ? source.parameterId : undefined;
  };
  // A parameter that an ontology criterion pins to a static value (EQUALS /
  // INTERSECTS) or regex (MATCHES / text constraint) gets a deterministic
  // sample value that satisfies it, so the synthetic create passes
  // ontology-defined submission criteria without weakening any ontology.
  const criterionValue = (action: ActionTypeModel, name: string): unknown => {
    for (const { condition, origin } of (action.criteria ?? []) as Json[]) {
      if (origin !== 'ontology' || condition?.type !== 'comparison') continue;
      const { operator, left, right } = condition.comparison;
      if (left?.type !== 'parameterId' || left.parameterId !== name || right?.type !== 'staticValue') continue;
      const sv = right.staticValue;
      if (operator === 'EQUALS') {
        if (sv.type === 'string') return sv.string;
        if (sv.type === 'integer') return sv.integer;
        if (sv.type === 'double') return sv.double;
        if (sv.type === 'boolean') return sv.boolean;
      }
      if (operator === 'INTERSECTS' && sv.type === 'stringList') return sv.stringList.strings[0];
    }
    return undefined;
  };
  const matchRegexes = (action: ActionTypeModel, param: ActionTypeModel['parameters'][string], name: string): { patterns: string[]; minLength?: number; maxLength?: number } => {
    const patterns: string[] = [];
    let minLength: number | undefined;
    let maxLength: number | undefined;
    if (param.constraint?.type === 'text') {
      if (param.constraint.regex !== undefined) patterns.push(param.constraint.regex);
      minLength = param.constraint.minLength;
      maxLength = param.constraint.maxLength;
    }
    for (const { condition, origin } of (action.criteria ?? []) as Json[]) {
      if (origin !== 'ontology' || condition?.type !== 'comparison') continue;
      const { operator, left, right } = condition.comparison;
      if (operator === 'MATCHES' && left?.type === 'parameterId' && left.parameterId === name
          && right?.type === 'staticValue' && right.staticValue?.type === 'string') {
        patterns.push(right.staticValue.string);
      }
    }
    return { patterns, minLength, maxLength };
  };
  const constrainedString = (action: ActionTypeModel, param: ActionTypeModel['parameters'][string], name: string): string | undefined => {
    const { patterns, minLength, maxLength } = matchRegexes(action, param, name);
    if (!patterns.length && minLength === undefined && maxLength === undefined) return undefined;
    const candidates = [
      `conformance-${name}`,
      '["conformance"]',
      'a'.repeat(64),
      `sha256:${'a'.repeat(64)}`,
      `bafkrei${'a'.repeat(53)}`,
      'person:conformance',
      'https://example.invalid/conformance',
    ];
    const regexes = patterns.map((pattern) => new RegExp(`^(?:${pattern})$`, 'u'));
    return candidates.find((candidate) =>
      (minLength === undefined || candidate.length >= minLength)
      && (maxLength === undefined || candidate.length <= maxLength)
      && regexes.every((regex) => regex.test(candidate)));
  };
  const clampRange = (param: ActionTypeModel['parameters'][string], value: unknown): unknown => {
    if (typeof value !== 'number' || param.constraint?.type !== 'range') return value;
    const { minimum, maximum } = param.constraint;
    const lo = minimum && 'value' in minimum ? minimum.value : undefined;
    const hi = maximum && 'value' in maximum ? maximum.value : undefined;
    let next = value;
    if (lo !== undefined && (minimum!.inclusive ? next < lo : next <= lo)) {
      next = minimum!.inclusive ? lo : (param.dataType.type === 'integer' ? lo + 1 : lo + 0.5);
    }
    if (hi !== undefined && (maximum!.inclusive ? next > hi : next >= hi)) {
      next = maximum!.inclusive ? hi : (param.dataType.type === 'integer' ? hi - 1 : hi - 0.5);
    }
    return next;
  };
  const paramsFor = (action: ActionTypeModel, pk: string) => {
    const params: Json = {};
    for (const [name, param] of Object.entries(action.parameters)) {
      let value = param.allowedValues?.length ? param.allowedValues[0] : criterionValue(action, name);
      if (value === undefined && param.dataType.type === 'string') value = constrainedString(action, param, name);
      if (value === undefined) value = clampRange(param, sampleValue(param.dataType, name, existing));
      if (value !== undefined) params[name] = value;
    }
    const key = pkParam(action);
    if (key) params[key] = pk;
    return params;
  };
  const NUMERIC = new Set(['integer', 'long', 'short', 'byte', 'double', 'float', 'decimal']);
  const modifiable = (action: ActionTypeModel, kind: 'string' | 'number'): [string, string, string | number] | undefined => {
    const target = model.objectTypes[action.rules[0].objectType];
    for (const [prop, source] of Object.entries(action.rules[0].propertyValues ?? {}) as Array<[string, Json]>) {
      if (source.type !== 'parameterId' || prop === target.primaryKey) continue;
      const type = target.properties[prop]?.dataType.type;
      if (kind === 'string' && type === 'string') return [prop, source.parameterId, 'modified-by-conformance'];
      if (kind === 'number' && NUMERIC.has(type)) return [prop, source.parameterId, 4242];
    }
    return undefined;
  };
  // The first modify action with a parameter-backed string (or, failing
  // that, numeric) property; a model's only modify action may set numbers.
  const modify = modifies.find((action) => modifiable(action, 'string')) ?? modifies.find((action) => modifiable(action, 'number'));
  // Use the fixture prefix required by the Torihiki draft ID constraint.
  const createdPk = `fixture-${model.id}-${unique}`;
  const createdType = create?.rules[0].objectType;

  // Subscribe before the first write so the create shows up as a change.
  const events: Json[] = [];
  let subscription: { unsubscribe(): void } | undefined;
  let subscribed: Promise<void> | undefined;
  if (create && createdType) {
    subscribed = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('subscription not acknowledged')), options.subscribeTimeoutMs ?? 5000);
      subscription = client(objectDef(createdType)).where({ [model.objectTypes[createdType].primaryKey]: { $startsWith: createdPk } }).subscribe({
        onSuccessfulSubscription: () => { clearTimeout(timer); resolve(); },
        onChange: (update: Json) => events.push({ state: update.state, pk: update.object.$primaryKey, object: update.object }),
        onError: (error: Json) => { clearTimeout(timer); reject(new Error(`subscription error ${JSON.stringify(error.error ?? error).slice(0, 200)}`)); },
      } as any);
    });
    subscribed.catch(() => {});
  }
  const waitFor = async (predicate: () => boolean, ms = options.subscribeTimeoutMs ?? 5000) => {
    const deadline = Date.now() + ms;
    while (!predicate()) {
      if (Date.now() > deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return true;
  };
  let subscribeReady = false;
  try { await subscribed; subscribeReady = !!subscribed; } catch { subscribeReady = false; }

  await run('action-create', async () => {
    if (!create) throw new Skip('no create action');
    const params = paramsFor(create, createdPk);
    const response: Json = await client(actionDef(create.apiName)).applyAction(params, { $returnEdits: true });
    assert.deepEqual(response.addedObjects, [{ objectType: createdType, primaryKey: createdPk }]);
    const object: Json = await client(objectDef(createdType!)).fetchOne(createdPk);
    for (const [prop, source] of Object.entries(create.rules[0].propertyValues)) {
      if (source.type !== 'parameterId' || params[source.parameterId] === undefined) continue;
      const expected = params[source.parameterId];
      const actual = object[prop];
      if (typeof expected === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(expected)) assert.equal(Date.parse(actual), Date.parse(expected), prop);
      else assert.deepEqual(actual, expected, prop);
    }
    return `${create.apiName} -> ${createdType}/${createdPk}`;
  });

  await run('action-modify', async () => {
    if (!modify) throw new Skip(modifies.length ? 'no modify action sets a string or numeric property' : 'ontology defines no modify action');
    const target = modify.rules[0].objectType;
    const maker = creates.find((action) => action.rules[0].objectType === target);
    if (!maker) throw new Skip(`no create action for ${target}`);
    const pk = `${createdPk}-m`;
    await client(actionDef(maker.apiName)).applyAction(paramsFor(maker, pk));
    const [prop, source, fallback] = (modifiable(modify, 'string') ?? modifiable(modify, 'number'))!;
    const parameter = modify.parameters[source];
    const value = parameter?.allowedValues?.length ? parameter.allowedValues[0] : fallback;
    const targetObject: Json = await client(objectDef(target)).fetchOne(pk);
    const response: Json = await client(actionDef(modify.apiName)).applyAction({
      [modify.rules[0].objectParameter!]: targetObject, [source]: value,
    }, { $returnEdits: true });
    assert.deepEqual(response.modifiedObjects, [{ objectType: target, primaryKey: pk }]);
    const object: Json = await client(objectDef(target)).fetchOne(pk);
    assert.equal(object[prop], value);
    let missing = false;
    try { await client(actionDef(modify.apiName)).applyAction({ [modify.rules[0].objectParameter!]: `missing-${unique}` }); } catch (error) { missing = error instanceof ActionValidationError; }
    assert.ok(missing, 'modify of a missing object was not rejected by validation');
    return `${modify.apiName}: ${target}.${prop} updated; missing target rejected`;
  });

  await run('action-delete', async () => {
    const remove = deletes[0];
    if (!remove) throw new Skip('ontology defines no delete action');
    const target = remove.rules[0].objectType;
    const maker = creates.find((action) => action.rules[0].objectType === target);
    if (!maker) throw new Skip(`no create action for ${target}`);
    const pk = `${createdPk}-d`;
    await client(actionDef(maker.apiName)).applyAction(paramsFor(maker, pk));
    const response: Json = await client(actionDef(remove.apiName)).applyAction({ [remove.rules[0].objectParameter!]: pk }, { $returnEdits: true });
    assert.deepEqual(response.deletedObjects, [{ objectType: target, primaryKey: pk }]);
    let gone = false;
    try { await client(objectDef(target)).fetchOne(pk); } catch { gone = true; }
    assert.ok(gone, 'deleted object still readable');
    return `${remove.apiName}: ${target}/${pk} deleted`;
  });

  const expectInvalid = async (params: Json, check: (validation: Json) => void) => {
    try {
      await client(actionDef(create!.apiName)).applyAction(params);
    } catch (error) {
      if (!(error instanceof ActionValidationError)) throw new Error(`expected ActionValidationError, got ${(error as Error)?.name}: ${(error as Error)?.message?.slice(0, 120)}`);
      check((error as Json).validation);
      return;
    }
    throw new Error('invalid submission was applied');
  };

  await run('reject-params', async () => {
    if (!create) throw new Skip('no create action');
    const found = Object.entries(create.parameters).find(([name]) => name !== pkParam(create));
    if (!found) throw new Skip(`${create.apiName} has no parameter besides its primary key`);
    const [name, param] = found;
    await expectInvalid({ ...paramsFor(create, `${createdPk}-p`), [name]: wrongValue(param.dataType) }, (validation) => {
      assert.equal(validation.result, 'INVALID');
      assert.equal(validation.parameters[name].result, 'INVALID');
    });
    return `${create.apiName}.${name} (${param.dataType.type}) given ${typeof wrongValue(param.dataType)}`;
  });

  await run('reject-missing-pk', async () => {
    if (!create) throw new Skip('no create action');
    const key = pkParam(create)!;
    const params = paramsFor(create, 'unused');
    delete params[key];
    await expectInvalid(params, (validation) => assert.equal(validation.parameters[key].result, 'INVALID'));
    return `${create.apiName} without ${key}`;
  });

  await run('reject-duplicate', async () => {
    if (!create) throw new Skip('no create action');
    try {
      await client(actionDef(create.apiName)).applyAction(paramsFor(create, createdPk));
    } catch (error) {
      // @osdk/client wraps the PalantirApiError from the HTTP layer in `cause`.
      const api = ((error as Json).cause ?? error) as Json;
      assert.equal(api.statusCode, 409, api.message);
      assert.equal(api.errorName, 'ObjectAlreadyExists');
      return `${create.apiName} with existing ${createdPk}: 409 ObjectAlreadyExists`;
    }
    throw new Error('duplicate primary key was applied');
  });

  await run('reject-criteria', async () => {
    if (!create || !overlay[create.apiName]) throw new Skip('no submission criteria (ontology or overlay) for the create action');
    await expectInvalid(paramsFor(create, SENTINEL), (validation) => {
      assert.equal(validation.result, 'INVALID');
      assert.ok(validation.submissionCriteria.some((item: Json) => item.result === 'INVALID'));
    });
    return `${create.apiName}: overlay criterion rejected the submission`;
  });

  await run('subscribe', async () => {
    if (!create) throw new Skip('no create action');
    if (!subscribeReady) throw new Error('subscription was not acknowledged');
    const added = await waitFor(() => events.some((event) => event.pk === createdPk && event.state === 'ADDED_OR_UPDATED'));
    assert.ok(added, `no ADDED_OR_UPDATED event for ${createdPk} (events: ${JSON.stringify(events.map((e) => [e.state, e.pk]))})`);
    let detail = `ADDED_OR_UPDATED for ${createdPk}`;
    const deleted = events.some((event) => event.pk === `${createdPk}-d` && event.state === 'REMOVED');
    if (deletes.length) {
      assert.ok(await waitFor(() => events.some((event) => event.pk === `${createdPk}-d` && event.state === 'REMOVED')) || deleted, 'no REMOVED event after delete');
      detail += '; REMOVED after delete';
    }
    // The subscription watches the created type; a modify of another type
    // emits no event on it.
    if (modify && modify.rules[0].objectType === createdType) {
      assert.ok(await waitFor(() => events.filter((event) => event.pk === `${createdPk}-m`).length >= 2), 'no update event after modify');
      detail += '; update after modify';
    }
    return detail;
  });
  subscription?.unsubscribe();
  return results;
}
