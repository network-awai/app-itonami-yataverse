import { pageRange, continuationToken } from './query.mts';
import { StoreError, type Change, type PrimaryKey, type Row } from './store.mts';
import type { ObjectTypeModel } from './model.mts';
import { timestampNanos } from './time-series.mts';
import { wireProperty } from './wire-values.mts';

export type ActionIdentity = { actionTypeRid: string; userId: string };
export type HistoryBlock = ActionIdentity & { operationId: string; timestamp: string; changes: Change[] };
export type HistorySource = (start: number, oldest: boolean) => Iterable<HistoryBlock> | AsyncIterable<HistoryBlock>;
export const HISTORY_ROUTE = /^\/api\/v2\/ontologies\/([A-Za-z0-9_.-]+)\/objectTypes\/([^/]+)\/editsHistory$/;
const bad = (name = 'InvalidEditsHistoryRequest') => new StoreError(400, 'INVALID_ARGUMENT', name);
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'EditHistoryUnavailable');
const record = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (r: Row, names: string[]) => Object.keys(r).every(k => names.includes(k));

export function localHistory(blocks: readonly HistoryBlock[]): HistorySource {
  const length = blocks.length;
  return function* (start, oldest) {
    for (let i = start; i < length; i++) yield blocks[oldest ? i : length - i - 1];
  };
}

function typedKey(type: ObjectTypeModel, value: PrimaryKey) {
  const key = type.properties[type.primaryKey].dataType;
  const name = key.type === 'byte' || key.type === 'short' ? 'integer' : key.type === 'float' ? 'double' : key.type;
  if (!['string', 'integer', 'double', 'long', 'boolean', 'date', 'timestamp'].includes(name)) throw unavailable();
  return { type: name + 'Value', value: wireProperty(key, value) };
}

function requestedKey(type: ObjectTypeModel, input: unknown) {
  if (input === undefined) return;
  if (!record(input) || !Object.hasOwn(input, type.primaryKey) || Object.keys(input).length !== 1) throw bad('InvalidPrimaryKey');
  const key = input[type.primaryKey];
  if (!record(key) || !exact(key, ['type', 'value'])) throw bad('InvalidPrimaryKey');
  const v = key.value;
  if (typeof v !== 'string' && typeof v !== 'boolean' && typeof v !== 'number') throw bad('InvalidPrimaryKey');
  if (key.type === 'integerValue' ? !Number.isInteger(v)
    : key.type === 'doubleValue' ? !Number.isFinite(v)
    : key.type === 'booleanValue' ? typeof v !== 'boolean'
    : typeof v !== 'string') throw bad('InvalidPrimaryKey');
  try {
    const normalized = typedKey(type, v);
    if (normalized.type !== key.type || normalized.value !== v) throw bad('InvalidPrimaryKey');
    return v;
  } catch { throw bad('InvalidPrimaryKey'); }
}

function predicate(input: unknown) {
  if (input === undefined) return (_block: HistoryBlock) => true;
  if (!record(input)) throw bad();
  if (input.type === 'operationIdsFilter' && exact(input, ['type', 'operationIds'])) {
    if (!Array.isArray(input.operationIds) || !input.operationIds.every(id => typeof id === 'string' && id.length > 0)) throw bad();
    const ids = new Set(input.operationIds);
    return (block: HistoryBlock) => ids.has(block.operationId);
  }
  if (input.type !== 'timestampFilter' || !exact(input, ['type', 'startTime', 'endTime'])) throw bad();
  const start = timestampNanos(input.startTime), end = timestampNanos(input.endTime);
  if ((input.startTime !== undefined && start === undefined) || (input.endTime !== undefined && end === undefined)
      || (start !== undefined && end !== undefined && end < start)) throw bad();
  return (block: HistoryBlock) => {
    const t = timestampNanos(block.timestamp);
    if (t === undefined) throw unavailable();
    return (start === undefined || t >= start) && (end === undefined || t < end);
  };
}

function describe(type: ObjectTypeModel, change: Change, all: boolean) {
  // Only the currently visible schema can authorize return of old values.
  const properties = (row: Row, keys = Object.keys(row)) => Object.fromEntries(keys
    .filter(k => Object.hasOwn(type.properties, k))
    .map(k => [k, Object.hasOwn(row, k) ? wireProperty(type.properties[k].dataType, row[k]) : null]));
  const { before, after } = change;
  if (!before && after) return { type: 'createEdit', properties: properties(after) };
  if (before && !after) return { type: 'deleteEdit', previousProperties: properties(before) };
  if (!before || !after) throw unavailable();
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k =>
    JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  return { type: 'modifyEdit', properties: properties(after, keys), includesAllPreviousValues: all,
    previousProperties: properties(before, all ? undefined : keys) };
}

export async function readEditHistory(type: ObjectTypeModel, request: unknown, source: HistorySource, scope: unknown, userId: string) {
  if (!record(request) || !exact(request, ['objectPrimaryKey', 'filters', 'sortOrder', 'includeAllPreviousProperties', 'pageSize', 'pageToken'])) throw bad();
  const { pageSize = 100, pageToken, sortOrder = 'newest_first', includeAllPreviousProperties = false } = request;
  if (sortOrder !== 'oldest_first' && sortOrder !== 'newest_first') throw bad();
  if (!Number.isSafeInteger(pageSize)) throw bad('InvalidPageSize');
  if (typeof includeAllPreviousProperties !== 'boolean') throw bad();
  const key = requestedKey(type, request.objectPrimaryKey);
  const accept = predicate(request.filters);
  const context = ['edits-v1', scope, userId, type.apiName, key, request.filters, sortOrder, pageSize, includeAllPreviousProperties];
  const oldest = sortOrder === 'oldest_first';
  // Resume within a batch without replaying the entire log on every page.
  const token = pageToken === undefined ? undefined : typeof pageToken === 'string' && /^(\d{1,9})\.(y1\..+)$/.exec(pageToken);
  if (pageToken !== undefined && !token) throw bad('InvalidPageToken');
  let batch = token ? Number(token[1]) : 0;
  const page = pageRange(1_000_000_000, pageSize, token ? token[2] : undefined, [context, batch]);
  let within = token ? page.offset - 1 : 0;
  const data = [];
  const next = () => ({ data, totalCount: data.length,
    nextPageToken: batch + '.' + continuationToken(1_000_000_000, within + 1, [context, batch]) });
  let count = 0;
  for await (const block of source(batch, oldest)) {
    if (++count > 1024) return next();
    if (!Array.isArray(block.changes) || !block.timestamp || !block.operationId || !block.userId || !block.actionTypeRid) throw unavailable();
    if (block.userId === userId && accept(block)) {
      for (; within < block.changes.length; within++) {
        const change = block.changes[oldest ? within : block.changes.length - 1 - within];
        if (change.objectType !== type.apiName) continue;
        const pk = typedKey(type, change.primaryKey);
        if (key !== undefined && key !== pk.value) continue;
        if (data.length >= (pageSize as number)) return next();
        data.push({ objectPrimaryKey: { [type.primaryKey]: pk }, operationId: block.operationId,
          actionTypeRid: block.actionTypeRid, userId: block.userId, timestamp: block.timestamp,
          edit: describe(type, change, includeAllPreviousProperties) });
      }
    }
    within = 0;
    batch++;
  }
  return { data, totalCount: data.length };
}
