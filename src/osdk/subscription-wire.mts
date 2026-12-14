import { wirePrimaryKey } from './wire-values.mts';
import type { LinksMessage, ObjectSetSubscribeResponse, StreamMessage } from '@osdk/foundry.ontologies';
import type { InterfaceScope } from './interface-sets.mts';
import type { OntologyModel } from './model.mts';
import { record } from './object-set-validation.mts';
import { wireObject } from './object-wire.mts';
import { interfaceFieldName } from './interface-field.mts';
import { objectRid, type ObjectSetResult } from './query.mts';
import { pkKey, type PrimaryKey, StoreError } from './store.mts';
import { geotimeReference, seriesForProperty, type PublishedSeries } from './time-series.mts';

type Json = Record<string, any>;

// Only echo names from the submitted set. In particular, do not expose
// types from a resolved reference, a link target or any filter values.
function namesBaseType(set: unknown, name: string, depth = 0): boolean {
  if (depth > 32 || !record(set)) return false;
  switch (set.type) {
    case 'base': return set.objectType === name;
    case 'filter': case 'asType': case 'asBaseObjectTypes': case 'nearestNeighbors':
      return namesBaseType(set.objectSet, name, depth + 1);
    case 'union': case 'intersect': case 'subtract':
      return Array.isArray(set.objectSets) && set.objectSets.some((s: unknown) => namesBaseType(s, name, depth + 1));
    default: return false;
  }
}

// The SDK passes this array directly to the listener, unlike an HTTP error.
// https://www.palantir.com/docs/foundry/ontology-sdk/websocket-subscriptions
export function subscriptionError(failure: string | StoreError, request?: unknown) {
  const error = typeof failure === 'string' ? failure : failure.errorName;
  if (failure instanceof StoreError && error === 'ObjectTypeNotFound' && record(request)) {
    const name = failure.parameters.objectType;
    if (typeof name === 'string' && namesBaseType(request.objectSet, name)) {
      return { type: 'error', errors: [
        { error: 'INVALID_OBJECT_TYPE', args: [{ name: 'objectType', value: name }] },
      ] } satisfies ObjectSetSubscribeResponse;
    }
  }
  return { type: 'error', errors: [{ error, args: [] }] } satisfies ObjectSetSubscribeResponse;
}

// Only a delta that cannot fit on its own can become a refresh. Check the
// entire replacement before sending anything, including already queued bytes.
export function subscriptionFrames(message: Json, maxBytes: number, bufferedBytes: number): string[] | undefined {
  const full = JSON.stringify(message);
  const size = encoder.encode(full).byteLength;
  if (size <= maxBytes) return size + bufferedBytes <= maxBytes ? [full] : undefined;

  if (message.type === 'updates') {
    const linkTypes = [...new Set<string>(message.updates.map((update: Json) => update.linkType))];
    const refresh = JSON.stringify({ type: 'refresh', id: message.id, linkTypes } satisfies LinksMessage);
    return encoder.encode(refresh).byteLength + bufferedBytes <= maxBytes ? [refresh] : undefined;
  }
  if (message.type !== 'objectSetChanged' || !Array.isArray(message.updates) || !message.updates.length) return;

  // An interface subscription can span several concrete object types.
  // RefreshObjectSet carries one type, so invalidate each affected type once.
  const types = new Set<string>();
  for (const update of message.updates) {
    const name = update?.type === 'object' ? update.object?.__apiName
      : update?.type === 'reference' ? update.objectType : undefined;
    if (typeof name !== 'string' || !name) return;
    types.add(name);
  }
  const frames: string[] = [];
  let total = bufferedBytes;
  for (const objectType of types) {
    const refresh = JSON.stringify({ type: 'refreshObjectSet', id: message.id, objectType } satisfies StreamMessage);
    total += encoder.encode(refresh).byteLength;
    if (total > maxBytes) return;
    frames.push(refresh);
  }
  return frames;
}

// Group by the wire definition or the snapshot shared by a set of listeners.
// Preserve registration order within each group for positional SDK replies.
export function groupSubscriptions<T, K>(listeners: Iterable<T>, keyOf: (listener: T) => K) {
  const groups = new Map<K, T[]>();
  for (const listener of listeners) {
    const key = keyOf(listener);
    const group = groups.get(key);
    if (group) group.push(listener);
    else groups.set(key, [listener]);
  }
  return groups;
}

export function subscriptionKey(value: unknown): string {
  return JSON.stringify(value, (_key, entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
    return Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]]));
  });
}

export function subscriptionSelection(model: OntologyModel, type: string, properties: string[], scope?: InterfaceScope) {
  if (!scope) return properties;
  const mapping = scope.mappings.get(type) ?? {};
  const requested = properties.length ? properties : Object.keys(scope.type.properties);
  const selected = requested.flatMap(name => Object.hasOwn(mapping, name) ? [mapping[name]] : []);
  // wireObject uses an empty list to select every property.
  return selected.length ? selected : [model.objectTypes[type].primaryKey];
}

const invalid = (name: string) => new StoreError(400, 'INVALID_ARGUMENT', name);
const encoder = new TextEncoder();

export function subscriptionFields(request: Json) {
  const properties = request.propertySet === undefined ? [] : request.propertySet;
  const references = request.referenceSet === undefined ? [] : request.referenceSet;
  const names = (values: unknown): values is string[] =>
    Array.isArray(values) && values.every(name => typeof name === 'string' && !!name);
  if (!names(properties)) throw invalid('InvalidPropertySet');
  const unique = new Set(properties);
  if (!names(references) || references.some(name => unique.has(name))) throw invalid('UnsupportedReferenceSet');
  return {
    properties: [...unique].sort(), references: [...new Set(references)].sort(),
    // Omission selects the defaults. The SDK expands its own default list
    // before filtering, so no keys may survive a nonempty caller selection.
    emptyPropertySet: request.propertySet?.length === 0,
    // subscribeToNoTypeObjectSet sends an explicit empty pair for a RID.
    identityOnly: request.objectSet?.type === 'reference' && request.propertySet?.length === 0
      && request.referenceSet?.length === 0,
    includeRids: request.objectLoadingResponseOptions?.shouldLoadObjectRids === true,
  };
}

interface Member {
  object: Json;
  locator: Json;
  signature: string;
  references: Map<string, { signature: string; update?: Json }>;
}

export interface MembershipLimits {
  maxMembers: number;
  maxBytes: number;
  onBytes?: (bytes: number) => void;
}

export function captureObjectMembership(
  model: OntologyModel, result: ObjectSetResult, fields: ReturnType<typeof subscriptionFields>,
  catalog?: ReadonlyMap<string, PublishedSeries>, limits?: MembershipLimits,
) {
  const { includeRids } = fields;
  let { properties, references } = fields;
  const iface = result.scope?.type;
  if (iface?.apiName.includes('.')) {
    // Resolve both lists once, including subscriptions whose current set is
    // empty. Never resolve a qualified field against another namespace.
    const resolve = (names: string[]) => [...new Set(names.map(name => interfaceFieldName(name, iface)))];
    properties = resolve(properties);
    references = resolve(references);
    if (properties.some(name => !Object.hasOwn(iface.properties, name))) throw invalid('PropertiesNotFound');
    const selected = new Set(properties);
    if (references.some(name => !Object.hasOwn(iface.properties, name) || selected.has(name))) {
      throw invalid('UnsupportedReferenceSet');
    }
  }
  if (limits && result.hits.length > limits.maxMembers) throw invalid('SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED');
  const mappings = new Map<string, string[]>();
  for (const type of result.types) {
    const def = model.objectTypes[type];
    const mapping = result.scope?.mappings.get(type);
    const selected = references.map(name => {
      const key = result.scope ? mapping?.[name] : name;
      if (!key || !Object.hasOwn(def.properties, key) || def.properties[key].dataType.type !== 'geotimeSeriesReference') {
        throw invalid('UnsupportedReferenceSet');
      }
      return key;
    });
    mappings.set(type, selected);
  }

  const members = new Map<string, Member>();
  let bytes = 0;
  for (const { type, row } of result.hits) {
    const pk = model.objectTypes[type].primaryKey;
    const wireKey = wirePrimaryKey(model, type, row[pk] as PrimaryKey);
    const key = `${type}\0${pkKey(row[pk])}`;
    // Bypass wireObject for explicit empty selections. It expands [] and
    // also supplies a title even when the title property was not selected.
    const projected = fields.emptyPropertySet ? undefined
      : wireObject(model, type, row, subscriptionSelection(model, type, properties, result.scope), !includeRids);
    const locator: Json = { __apiName: type,
      ...(fields.identityOnly ? {} : { __primaryKey: wireKey, [pk]: wireKey }),
      ...(includeRids ? { __rid: projected?.__rid ?? objectRid(model, type, row[pk] as PrimaryKey) } : {}) };
    const object = projected ?? locator;
    const refs: Member['references'] = new Map();
    for (const property of mappings.get(type) ?? []) {
      delete object[property];
      const ref = geotimeReference(row[property]);
      if (!ref) continue;
      const point = seriesForProperty('geotimeSeriesReference', ref, catalog)?.points.at(-1);
      const update = point && typeof point.value === 'object' ? {
        type: 'reference', objectType: type, primaryKey: { [pk]: wireKey }, property,
        value: { type: 'geotimeSeriesValue', timestamp: point.time, position: point.value.coordinates },
      } : undefined;
      const signature = subscriptionKey([ref, update]);
      if (limits) bytes += encoder.encode(signature).byteLength;
      refs.set(property, { signature, update });
    }
    // A reference-only change must not resend ordinary properties.
    const signature = subscriptionKey(references.length ? object : [row, object]);
    if (limits) {
      bytes += encoder.encode(signature).byteLength;
      if (bytes > limits.maxBytes) throw invalid('SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED');
    }
    members.set(key, { object, locator, signature, references: refs });
  }
  limits?.onBytes?.(bytes);
  return members;
}

export function diffObjectMembership(before: Map<string, Member>, after: Map<string, Member>) {
  const changes: Json[] = [];
  for (const [key, member] of before) {
    if (!after.has(key)) changes.push({ type: 'object', state: 'REMOVED', object: member.locator });
  }
  for (const [key, member] of after) {
    const prior = before.get(key);
    // ReferenceValue has no null variant. Invalidate the set if a point cannot
    // be represented incrementally, including a cleared or now-empty series.
    const refresh = { type: 'refreshObjectSet', objectType: member.locator.__apiName };
    for (const [name, ref] of member.references) {
      if (prior?.references.get(name)?.signature === ref.signature) continue;
      if (ref.update) changes.push(ref.update);
      else if (prior) return refresh;
    }
    if (prior) {
      for (const name of prior.references.keys()) if (!member.references.has(name)) return refresh;
    }
    if (!prior || prior.signature !== member.signature) {
      changes.push({ type: 'object', state: 'ADDED_OR_UPDATED', object: member.object });
    }
  }
  return changes.length ? { type: 'objectSetChanged', updates: changes } : undefined;
}
