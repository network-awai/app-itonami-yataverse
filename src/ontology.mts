import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { cipherChannel, validCipherChannel } from './osdk/cipher-text.mts';
// Pure IPLD / DAG-CBOR ontology snapshot store, vocabulary/provenance registry,
// fail-closed JSON-LD/RDF quad ingestion, and relational projection.
//
// Aligns with:
// - kotoba.ontology & kotoba.ontology.connector provenance contracts
//   (:tender, :jurisdiction, :ontology/type, :ontology/source, fail-closed on unregistered connectors)
// - datalog.query required visibility-predicate contract on low-level quad scans
// - AwaiFS IPLD domain-view contract: pinned CIDv1 basis, bounded & read-only,
//   zero implicit network fetch of remote JSON-LD @context.

import { isDatasetFilePath } from './foundry-dataset-reference.mts';
import { normalizeDatasetTables } from './foundry-dataset-tables.mts';
import { withModifiers } from './osdk/property-modifiers.mts';
import { declaredColumnTypes, parseOntologyType } from './ontology-sql-types.mts';
import { parseInt64 } from './ontology-sql-int64.mts';
import { cidFor, cidForDigest, cidToBytes, cidFromBytes, parseCid, verifyBlock, CODEC_DAG_CBOR, SHA2_256 } from './cid.mts';
import { encodeDagCbor, encodeDagCborChunks, decodeDagCbor, decodeDagCborWithLinks, decodeDagCborChunks, DagCborError, type ArrayVisitor } from './dag-cbor.mts';
import { verifyWritableBlock } from './block.mts';
import { encodeCarV1, parseCar, CarError } from './car.mts';
import { linksOf, linksFromDagCborRaw } from './dag.mts';
import { carCatalog, validateSharedBindings } from './osdk/car-shared-properties.mts';
import { inheritedMembers, registryInterfaces } from './osdk/interface-inheritance.mts';
import { validateCarActionTypes } from './osdk/car-action-types.mts';
import { attachmentCardinality, attachmentReferences, isAttachmentRid } from './osdk/attachment-values.mts';
import { isMediaRid, isMediaType, mediaItemKey, referencedMediaItem } from './osdk/media-references.mts';
import {
  isRecord, isSeriesId, isSeriesValue, isTimeSeriesProperty, seriesForProperty, timestampNanos,
} from './osdk/time-series.mts';

export const ONTOLOGY_SNAPSHOT_SCHEMA = 'yataverse.ontology.snapshot/v1';
export const ONTOLOGY_REGISTRY_SCHEMA = 'yataverse.ontology.registry/v1';
export const ONTOLOGY_FACTS_SCHEMA = 'yataverse.ontology.facts/v1';
export const ONTOLOGY_QUADS_SCHEMA = 'yataverse.ontology.quads/v1';
export const ONTOLOGY_JOINS_SCHEMA = 'yataverse.ontology.joins/v1';
export const ONTOLOGY_BRANCHES_SCHEMA = 'yataverse.ontology.branches/v1';
const ONTOLOGY_ATTACHMENTS_SCHEMA = 'yataverse.ontology.attachments/v1';
const ONTOLOGY_MEDIA_SCHEMA = 'yataverse.ontology.media-items/v1';
const ONTOLOGY_TIME_SERIES_SCHEMA = 'yataverse.ontology.time-series/v1';
const ONTOLOGY_SQL_FUNCTIONS_SCHEMA = 'yataverse.ontology.sql-functions/v1';

export const DEFAULT_BASE_IRI = 'https://awai.network/ns/ontology#';
export const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
export const XSD_NS = 'http://www.w3.org/2001/XMLSchema#';

export const ROW_PROVENANCE = Symbol('yataverse.ontology.rowProvenance');

export const FORBIDDEN_OBJECT_KEYS = Object.freeze(new Set(['__proto__', 'constructor', 'prototype']));

export const DEFAULT_LIMITS = Object.freeze({
  maxObjectTypes: 256,
  maxConnectors: 256,
  maxFacts: 20_000,
  maxQuads: 100_000,
  maxJoins: 256,
  maxJoinedRows: 50_000,
  maxBranches: 64,
  maxBranchEdits: 2_000,
  maxBlocks: 256,
  maxBytes: 16 * 1024 * 1024,
  maxJsonLdDepth: 32,
});

const ONTOLOGY_DATASET_TABLES_SCHEMA = 'yataverse.ontology-dataset-tables';
const ONTOLOGY_DATASET_FILES_SCHEMA = 'yataverse.ontology-dataset-file-changes';
const MAX_DAG_CBOR_DEPTH = 64;
const MAX_IRI_EXPANSION_DEPTH = 16;

export class OntologyError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'OntologyError';
    this.code = code;
    this.detail = detail ?? null;
  }
}

const bad = (code, detail) => { throw new OntologyError(code, detail); };

/**
 * Locale-independent UTF-16 code-unit order (a < b ? -1 : a > b ? 1 : 0).
 * Used for canonical array sorting; distinct from DAG-CBOR map key order (length-first UTF-8 bytes).
 */
export function compareCodeUnits(a, b) {
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/** Reject prototype-polluting object keys (__proto__, constructor, prototype). */
export function assertSafeKey(key, context = 'object') {
  if (typeof key !== 'string' || FORBIDDEN_OBJECT_KEYS.has(key)) {
    bad('forbidden-key', `${context}: key "${String(key)}" is forbidden`);
  }
  return key;
}

/** Validate a caller-provided positive integer limit against a hard maximum (fail-closed). */
export function clampLimit(value, defaultVal, hardMax, name, ErrorCtor = OntologyError) {
  if (value === undefined) return Math.min(defaultVal, hardMax);
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > hardMax) {
    throw new ErrorCtor('invalid-limit', `${name} must be an integer between 1 and ${hardMax}`);
  }
  return value;
}

/**
 * Resolve requested limit overrides against baseline hard limits.
 * Rejects unknown limit keys and rejects any value < 1, non-integer, or > hardCaps[key].
 */
export function resolveBoundedLimits(requested, hardCaps, allowedKeys, ErrorCtor = OntologyError) {
  const out = { ...hardCaps };
  if (requested === undefined || requested === null) return out;
  if (typeof requested !== 'object' || Array.isArray(requested)) {
    throw new ErrorCtor('invalid-limit', 'limits must be an object');
  }
  const keySet = new Set(allowedKeys);
  for (const [k, v] of Object.entries(requested)) {
    if (v === undefined) continue;
    if (!keySet.has(k)) {
      throw new ErrorCtor('invalid-limit-key', `limit "${k}" cannot be overridden`);
    }
    out[k] = clampLimit(v, hardCaps[k], hardCaps[k], k, ErrorCtor);
  }
  return out;
}

/** Normalize EDN-style `:tender` or `:ontology/type` keywords to canonical string keys. */
export function normalizeKeyword(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.startsWith(':') ? trimmed.slice(1) : trimmed;
}

/** Seeded ontology vocabulary registry (kotoba.ontology v1). */
export const DEFAULT_ONTOLOGY_REGISTRY = Object.freeze({
  id: 'kotoba/ontology',
  version: 1,
  objectTypes: Object.freeze([
    Object.freeze({
      id: 'tender',
      name: 'Procurement Tender / Opportunity',
      attributes: Object.freeze({ status: 'keyword' }),
      key: Object.freeze(['status']),
    }),
  ]),
});

/** Seeded external-data connector registry (kotoba.ontology.connector v1). */
export const DEFAULT_CONNECTOR_REGISTRY = Object.freeze({
  id: 'kotoba/ontology-connectors',
  version: 1,
  connectors: Object.freeze([
    Object.freeze({
      id: 'jp.kkj',
      name: 'kkj.go.jp 官公需情報ポータル 検索API',
      objectType: 'tender',
      repo: 'https://github.com/kotoba-lang/goyoukiki',
      status: 'implemented',
    }),
    Object.freeze({
      id: 'jp.geps',
      name: 'GEPS 落札実績オープンデータ',
      objectType: 'tender',
      repo: 'https://github.com/kotoba-lang/goyoukiki',
      status: 'implemented',
    }),
  ]),
});

const PROVENANCE_KEYS = new Set([
  'ontology/type',
  'ontology/source',
  'ontology/fetched-at',
  'ontology/confidence',
]);

export const SYNTHETIC_PROVENANCE_COLUMNS = Object.freeze(new Set([
  'ontology_type',
  'ontology_source',
  'ontology_fetched_at',
  'ontology_confidence',
]));

export const ROW_AUTO_ID = Symbol('yataverse.ontology.rowAutoId');

let registeredDerivedEvaluator = null;

/** Register a pure expression evaluator used to compute derivedProperties during table projection. */
export function registerDerivedPropertyEvaluator(fn) {
  registeredDerivedEvaluator = typeof fn === 'function' ? fn : null;
}

const IDENTIFIER_128_RE = /^[a-zA-Z][a-zA-Z0-9._/-]{0,127}$/;

function normalizeObjectType(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad('invalid-object-type', 'must be an object');
  const id = normalizeKeyword(raw.id);
  if (!id || !IDENTIFIER_128_RE.test(id)) bad('invalid-object-type-id', String(raw.id));
  assertSafeKey(id, 'objectType.id');
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
  const attrs = {};
  if (raw.attributes !== undefined) {
    if (!raw.attributes || typeof raw.attributes !== 'object' || Array.isArray(raw.attributes)) {
      bad('invalid-object-type-attributes', id);
    }
    for (const [k, v] of Object.entries(raw.attributes)) {
      const nk = normalizeKeyword(k);
      const nv = normalizeKeyword(String(v));
      if (!nk || !nv) bad('invalid-object-type-attribute', `${id}.${k}`);
      assertSafeKey(nk, `objectType.${id}.attributes`);
      attrs[nk] = nv;
    }
  }
  if (raw.key !== undefined && !Array.isArray(raw.key)) {
    bad('invalid-object-type-key', `${id}: key must be an array`);
  }
  const key = Array.isArray(raw.key)
    ? raw.key.map((k) => {
      const nk = normalizeKeyword(k);
      if (!nk) bad('invalid-object-type-key', id);
      assertSafeKey(nk, `objectType.${id}.key`);
      return nk;
    })
    : [];
  const out = { id, name, attributes: attrs, key };
  if (raw.titleProperty !== undefined) {
    const titleProperty = normalizeKeyword(raw.titleProperty);
    if (!titleProperty || (!Object.hasOwn(attrs, titleProperty) && !key.includes(titleProperty))) {
      bad('invalid-title-property', id);
    }
    Object.assign(out, { titleProperty });
  }
  if (raw.defaultCipherChannelRids !== undefined) {
    const channels = raw.defaultCipherChannelRids;
    if (!channels || typeof channels !== 'object' || Array.isArray(channels)) bad('invalid-cipher-channels', id);
    for (const [name, channel] of Object.entries(channels)) {
      if (!Object.hasOwn(attrs, name) || key.includes(name) || parseOntologyType(attrs[name]).type !== 'cipherText'
          || !validCipherChannel(channel)) bad('invalid-cipher-channel', id + '.' + name);
    }
    Object.assign(out, { defaultCipherChannelRids: channels });
  }
  if (raw.propertyModifiers !== undefined) {
    const configs = raw.propertyModifiers;
    if (!configs || typeof configs !== 'object' || Array.isArray(configs)) bad('invalid-property-modifiers', id);
    for (const [name, config] of Object.entries(configs)) {
      if (!Object.hasOwn(attrs, name) || key.includes(name)) bad('invalid-property-modifiers', id + '.' + name);
      try { withModifiers(parseOntologyType(attrs[name]), config); }
      catch { bad('invalid-property-modifiers', id + '.' + name); }
    }
    Object.assign(out, { propertyModifiers: configs });
  }
  if (raw.rid !== undefined && raw.rid !== null) {
    if (typeof raw.rid !== 'string' || !IDENTIFIER_128_RE.test(raw.rid.trim())) {
      bad('invalid-object-type-rid', String(raw.rid));
    }
    out.rid = raw.rid.trim();
  }
  if (raw.implements !== undefined) {
    if (!Array.isArray(raw.implements)) bad('invalid-object-type-implements', id);
    const impls = raw.implements.map((item) => {
      if (typeof item !== 'string' || !IDENTIFIER_128_RE.test(item.trim())) {
        bad('invalid-object-type-implements', `${id}: ${String(item)}`);
      }
      return item.trim();
    });
    if (impls.length > 0) out.implements = impls;
  }
  if (raw.sharedPropertyTypeMapping !== undefined) {
    Object.assign(out, { sharedPropertyTypeMapping: raw.sharedPropertyTypeMapping });
  }
  if (raw.propertyMapping !== undefined && raw.propertyMapping !== null) {
    if (typeof raw.propertyMapping !== 'object' || Array.isArray(raw.propertyMapping)) {
      bad('invalid-property-mapping', id);
    }
    const pm = {};
    for (const [ifaceKey, mapping] of Object.entries(raw.propertyMapping)) {
      assertSafeKey(ifaceKey, `objectType.${id}.propertyMapping`);
      if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) {
        bad('invalid-property-mapping', `${id}.${ifaceKey}`);
      }
      const sub = {};
      for (const [ip, op] of Object.entries(mapping)) {
        assertSafeKey(ip, `objectType.${id}.propertyMapping.${ifaceKey}`);
        assertSafeKey(String(op), `objectType.${id}.propertyMapping.${ifaceKey}`);
        sub[ip] = String(op);
      }
      pm[ifaceKey] = sub;
    }
    if (Object.keys(pm).length > 0) out.propertyMapping = pm;
  }
  if (raw.linkMapping !== undefined) {
    if (!raw.linkMapping || typeof raw.linkMapping !== 'object' || Array.isArray(raw.linkMapping)) bad('invalid-interface-link-mapping', id);
    const mappings = {};
    for (const [ifaceKey, mapping] of Object.entries(raw.linkMapping)) {
      assertSafeKey(ifaceKey, `objectType.${id}.linkMapping`);
      if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) bad('invalid-interface-link-mapping', `${id}.${ifaceKey}`);
      const links = {};
      for (const [interfaceLink, names] of Object.entries(mapping)) {
        assertSafeKey(interfaceLink, `objectType.${id}.linkMapping.${ifaceKey}`);
        if (!Array.isArray(names) || names.some(name => typeof name !== 'string' || !IDENTIFIER_128_RE.test(name))) {
          bad('invalid-interface-link-mapping', `${id}.${ifaceKey}.${interfaceLink}`);
        }
        for (const name of names) assertSafeKey(name, `objectType.${id}.linkMapping.${ifaceKey}.${interfaceLink}`);
        links[interfaceLink] = [...new Set(names)].sort(compareCodeUnits);
      }
      mappings[ifaceKey] = links;
    }
    if (Object.keys(mappings).length) out.linkMapping = mappings;
  }
  if (raw.derivedProperties !== undefined && raw.derivedProperties !== null) {
    if (typeof raw.derivedProperties !== 'object' || Array.isArray(raw.derivedProperties)) {
      bad('invalid-derived-properties', id);
    }
    const dp = {};
    for (const [k, v] of Object.entries(raw.derivedProperties)) {
      const nk = normalizeKeyword(k);
      if (!nk) bad('invalid-derived-property', `${id}.${k}`);
      assertSafeKey(nk, `objectType.${id}.derivedProperties`);
      if (typeof v === 'string' && v.trim()) {
        dp[nk] = v.trim();
      } else if (v && typeof v === 'object' && typeof v.expression === 'string' && v.expression.trim()) {
        dp[nk] = v.type ? { expression: v.expression.trim(), type: String(v.type) } : v.expression.trim();
      } else {
        bad('invalid-derived-property', `${id}.${k}: expression string required`);
      }
    }
    if (Object.keys(dp).length > 0) out.derivedProperties = dp;
  }
  return out;
}

function normalizeRelation(raw, typeIds) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad('invalid-relation', 'must be an object');
  const sourceObjectType = normalizeKeyword(raw.sourceObjectType ?? raw.source_object_type);
  const targetObjectType = normalizeKeyword(raw.targetObjectType ?? raw.target_object_type);
  const sourceRelationApiName = normalizeKeyword(raw.sourceRelationApiName ?? raw.source_relation_api_name);
  const targetRelationApiName = normalizeKeyword(raw.targetRelationApiName ?? raw.target_relation_api_name);
  if (!sourceObjectType || !targetObjectType || !sourceRelationApiName || !targetRelationApiName) {
    bad('invalid-relation', 'sourceObjectType, targetObjectType, sourceRelationApiName, and targetRelationApiName are required');
  }
  assertSafeKey(sourceObjectType, 'relation.sourceObjectType');
  assertSafeKey(targetObjectType, 'relation.targetObjectType');
  assertSafeKey(sourceRelationApiName, 'relation.sourceRelationApiName');
  assertSafeKey(targetRelationApiName, 'relation.targetRelationApiName');
  if (typeIds && (!typeIds.has(sourceObjectType) || !typeIds.has(targetObjectType))) {
    bad('relation-references-unknown-type', `${sourceObjectType} <-> ${targetObjectType}`);
  }
  const apiName = raw.apiName !== undefined && raw.apiName !== null ? normalizeKeyword(raw.apiName) : null;
  if (apiName) assertSafeKey(apiName, 'relation.apiName');
  const rid = typeof raw.rid === 'string' && raw.rid.trim()
    ? raw.rid.trim()
    : `ri.ontology.main.relation.${apiName ?? `${sourceObjectType}_${sourceRelationApiName}`}`;
  if (!IDENTIFIER_128_RE.test(rid)) bad('invalid-relation-rid', rid);
  assertSafeKey(rid, 'relation.rid');

  const out = {
    rid,
    sourceObjectType,
    sourceRelationApiName,
    targetObjectType,
    targetRelationApiName,
  };
  if (apiName) out.apiName = apiName;
  if (raw.backingObjectType) {
    const backing = normalizeKeyword(raw.backingObjectType);
    if (!backing || (typeIds && !typeIds.has(backing))) {
      bad('relation-references-unknown-type', `backingObjectType ${String(raw.backingObjectType)}`);
    }
    out.backingObjectType = backing;
  }
  if (raw.sourceKeyColumn) out.sourceKeyColumn = assertSafeKey(String(raw.sourceKeyColumn), 'relation.sourceKeyColumn');
  if (raw.targetKeyColumn) out.targetKeyColumn = assertSafeKey(String(raw.targetKeyColumn), 'relation.targetKeyColumn');
  if (raw.links !== undefined) {
    if (!Array.isArray(raw.links)) bad('invalid-relation-links', rid);
    out.links = raw.links.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) bad('invalid-relation-link', rid);
      const clean = {};
      for (const [k, v] of Object.entries(item)) {
        assertSafeKey(k, 'relation.link');
        if (v !== undefined) clean[k] = v;
      }
      return clean;
    });
  }
  return out;
}

function normalizeInterface(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad('invalid-interface', 'must be an object');
  const id = normalizeKeyword(raw.id ?? raw.apiName);
  if (!id || !IDENTIFIER_128_RE.test(id)) bad('invalid-interface-id', String(raw.id ?? raw.apiName));
  assertSafeKey(id, 'interface.id');
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
  const props = {};
  if (Array.isArray(raw.properties)) {
    for (const p of raw.properties) {
      const np = normalizeKeyword(String(p));
      if (!np) bad('invalid-interface-property', `${id}.${String(p)}`);
      assertSafeKey(np, `interface.${id}.properties`);
      props[np] = 'string';
    }
  } else if (raw.properties && typeof raw.properties === 'object') {
    for (const [k, v] of Object.entries(raw.properties)) {
      const nk = normalizeKeyword(k);
      const nv = normalizeKeyword(String(v));
      if (!nk || !nv) bad('invalid-interface-property', `${id}.${k}`);
      assertSafeKey(nk, `interface.${id}.properties`);
      props[nk] = nv;
    }
  }
  const out = { id, name, properties: props };
  if (raw.sharedProperties !== undefined) Object.assign(out, { sharedProperties: raw.sharedProperties });
  if (raw.extendsInterfaces !== undefined) {
    if (!Array.isArray(raw.extendsInterfaces) || raw.extendsInterfaces.some((parent: unknown) =>
      typeof parent !== 'string' || !IDENTIFIER_128_RE.test(parent))) bad('invalid-interface-inheritance', id);
    if (raw.extendsInterfaces.length) Object.assign(out, { extendsInterfaces: [...raw.extendsInterfaces] });
  }
  if (raw.rid !== undefined && raw.rid !== null) {
    if (typeof raw.rid !== 'string' || !IDENTIFIER_128_RE.test(raw.rid.trim())) {
      bad('invalid-interface-rid', String(raw.rid));
    }
    out.rid = raw.rid.trim();
  }
  if (raw.links !== undefined) {
    if (!raw.links || typeof raw.links !== 'object' || Array.isArray(raw.links)) bad('invalid-interface-links', id);
    const links = {};
    for (const [apiName, link] of Object.entries(raw.links)) {
      assertSafeKey(apiName, `interface.${id}.links`);
      const target = link?.linkedEntityApiName;
      if (!IDENTIFIER_128_RE.test(apiName) || !link || typeof link !== 'object' || Array.isArray(link)
          || !['objectTypeApiName', 'interfaceTypeApiName'].includes(target?.type)
          || typeof target?.apiName !== 'string' || !IDENTIFIER_128_RE.test(target.apiName)
          || !['ONE', 'MANY'].includes(link.cardinality)
          || (link.required !== undefined && typeof link.required !== 'boolean')
          || (link.rid !== undefined && (typeof link.rid !== 'string' || !IDENTIFIER_128_RE.test(link.rid)))) {
        bad('invalid-interface-link', `${id}.${apiName}`);
      }
      assertSafeKey(target.apiName, `interface.${id}.links.${apiName}`);
      links[apiName] = {
        linkedEntityApiName: { type: target.type, apiName: target.apiName },
        cardinality: link.cardinality,
        ...(link.required === undefined ? {} : { required: link.required }),
        ...(link.rid === undefined ? {} : { rid: link.rid }),
        ...(typeof link.displayName === 'string' ? { displayName: link.displayName } : {}),
        ...(typeof link.description === 'string' ? { description: link.description } : {}),
      };
    }
    if (Object.keys(links).length) out.links = links;
  }
  return out;
}

function validateInterfaceLinks(typeMap, interfaceMap, relationMap) {
  if (![...interfaceMap.values()].some(iface => iface.links) && ![...typeMap.values()].some(type => type.linkMapping)) return;
  const interfaces = new Map(interfaceMap);
  for (const iface of interfaceMap.values()) if (iface.rid) interfaces.set(iface.rid, iface);
  for (const iface of interfaceMap.values()) {
    for (const [apiName, link] of Object.entries(iface.links ?? {})) {
      const target = link.linkedEntityApiName;
      const catalog = target.type === 'interfaceTypeApiName' ? interfaceMap : typeMap;
      if (!catalog.has(target.apiName)) bad('invalid-interface-link-target', `${iface.id}.${apiName} -> ${target.apiName}`);
    }
  }

  const outgoing = new Map();
  function add(source, name, target) {
    if (!outgoing.has(source)) outgoing.set(source, new Map());
    const links = outgoing.get(source);
    if (!links.has(name)) links.set(name, new Set());
    links.get(name).add(target);
  }
  for (const relation of relationMap.values()) {
    add(relation.sourceObjectType, relation.sourceRelationApiName, relation.targetObjectType);
    add(relation.targetObjectType, relation.targetRelationApiName, relation.sourceObjectType);
  }

  for (const type of typeMap.values()) {
    const implemented = new Set((type.implements ?? []).map(id => interfaces.get(id)));
    const mappings = new Map();
    for (const [key, mapping] of Object.entries(type.linkMapping ?? {})) {
      const iface = interfaces.get(key);
      if (!iface || !implemented.has(iface) || mappings.has(iface)) bad('invalid-interface-link-mapping', `${type.id}.${key}`);
      mappings.set(iface, mapping);
      for (const [apiName, names] of Object.entries(mapping)) {
        const target = iface.links && Object.hasOwn(iface.links, apiName) ? iface.links[apiName].linkedEntityApiName : undefined;
        if (!target) bad('invalid-interface-link-mapping', `${type.id}.${key}.${apiName}`);
        for (const name of names) {
          const targets = outgoing.get(type.id)?.get(name);
          if (targets?.size !== 1) bad('invalid-interface-link-mapping', `${type.id}.${key}.${apiName} -> ${name}`);
          const [linkedType] = targets;
          const matches = target.type === 'objectTypeApiName' ? linkedType === target.apiName
            : interfaceMap.get(target.apiName)?.implementingTypes?.includes(linkedType)
              || typeMap.get(linkedType).implements?.some(id => interfaces.get(id) === interfaceMap.get(target.apiName));
          if (!matches) bad('invalid-interface-link-mapping', `${type.id}.${key}.${apiName} -> ${name}`);
        }
      }
    }
    for (const iface of implemented) {
      if (!iface) continue;
      const mapping = mappings.get(iface);
      for (const [apiName, link] of Object.entries(iface.links ?? {})) {
        if (link.required && !(mapping && Object.hasOwn(mapping, apiName) && mapping[apiName].length)) {
          bad('missing-required-interface-link-mapping', `${type.id}.${iface.id}.${apiName}`);
        }
      }
    }
  }
}

function normalizeConnector(raw, typeIds) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad('invalid-connector', 'must be an object');
  const id = normalizeKeyword(raw.id);
  if (!id || !IDENTIFIER_128_RE.test(id)) bad('invalid-connector-id', String(raw.id));
  assertSafeKey(id, 'connector.id');
  const objectType = normalizeKeyword(raw.objectType ?? raw['object-type']);
  if (!objectType) bad('invalid-connector-object-type', id);
  if (typeIds && !typeIds.has(objectType)) bad('unknown-object-type', `${id} -> ${objectType}`);
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
  const status = normalizeKeyword(raw.status ?? 'implemented') ?? 'implemented';
  const out = { id, name, objectType, status };
  if (typeof raw.repo === 'string' && raw.repo.trim()) out.repo = raw.repo.trim();
  return out;
}

/** Build a combined ontology + connector registry, seeded with kotoba.ontology defaults unless opted out. */
export function createRegistry({
  objectTypes = [],
  connectors = [],
  relations = [],
  interfaces = [],
  sharedPropertyTypes = undefined,
  actionTypes = undefined,
  includeDefaults = true,
} = {}) {
  if (!Array.isArray(objectTypes)) bad('invalid-object-types', 'objectTypes must be an array');
  if (!Array.isArray(connectors)) bad('invalid-connectors', 'connectors must be an array');
  if (!Array.isArray(relations)) bad('invalid-relations', 'relations must be an array');
  if (!Array.isArray(interfaces)) bad('invalid-interfaces', 'interfaces must be an array');
  const typeMap = new Map();
  if (includeDefaults) {
    for (const t of DEFAULT_ONTOLOGY_REGISTRY.objectTypes) {
      typeMap.set(t.id, normalizeObjectType(t));
    }
  }
  for (const t of objectTypes) {
    const nt = normalizeObjectType(t);
    typeMap.set(nt.id, nt);
  }
  const typeIds = new Set(typeMap.keys());
  const connectorMap = new Map();
  if (includeDefaults) {
    for (const c of DEFAULT_CONNECTOR_REGISTRY.connectors) {
      if (typeIds.has(c.objectType)) connectorMap.set(c.id, normalizeConnector(c, typeIds));
    }
  }
  for (const c of connectors) {
    const nc = normalizeConnector(c, typeIds);
    connectorMap.set(nc.id, nc);
  }
  const relationMap = new Map();
  for (const r of relations) {
    const nr = normalizeRelation(r, typeIds);
    relationMap.set(nr.rid, nr);
  }
  const interfaceMap = new Map();
  for (const iface of interfaces) {
    const ni = normalizeInterface(iface);
    interfaceMap.set(ni.id, ni);
  }
  // Keep direct declarations in the CAR. Validation and projection must see
  // the same resolved fields and implementations as the OSDK server.
  let effective = interfaceMap;
  if ([...interfaceMap.values()].some(item => item.extendsInterfaces || item.sharedProperties)) {
    try {
      const declarations = registryInterfaces({ objectTypes: [...typeMap.values()], interfaces: [...interfaceMap.values()] });
      effective = new Map(inheritedMembers(declarations).map(item => [item.id, item]));
    } catch (failure) {
      bad('invalid-interface-inheritance', failure instanceof Error ? failure.message : String(failure));
    }
  }
  let shared;
  try {
    shared = carCatalog(sharedPropertyTypes);
    validateSharedBindings(shared, typeMap.values(), effective.values());
  } catch (failure) {
    bad('invalid-shared-properties', failure instanceof Error ? failure.message : String(failure));
  }
  validateInterfaceLinks(typeMap, effective, relationMap);
  let actions;
  try {
    actions = validateCarActionTypes(actionTypes, typeMap, relationMap, effective);
  } catch (failure) {
    bad('invalid-action-types', failure.message);
  }
  return {
    schema: ONTOLOGY_REGISTRY_SCHEMA,
    version: 1,
    objectTypes: [...typeMap.values()].sort((a, b) => compareCodeUnits(a.id, b.id)),
    connectors: [...connectorMap.values()].sort((a, b) => compareCodeUnits(a.id, b.id)),
    relations: [...relationMap.values()].sort((a, b) => compareCodeUnits(a.rid, b.rid)),
    ...(shared && Object.keys(shared).length ? { sharedPropertyTypes: shared } : {}),
    interfaces: [...interfaceMap.values()].sort((a, b) => compareCodeUnits(a.id, b.id)),
    ...(Object.keys(actions).length ? { actionTypes: actions } : {}),
    objectTypesById: typeMap,
    connectorsById: connectorMap,
    relationsByRid: relationMap,
    interfacesById: interfaceMap,
  };
}

function normalizeFactKeys(fact) {
  if (!fact || typeof fact !== 'object' || Array.isArray(fact)) bad('invalid-fact', 'fact must be an object');
  const out = {};
  for (const [k, v] of Object.entries(fact)) {
    if (v === undefined) continue;
    assertSafeKey(k, 'fact');
    const nk = normalizeKeyword(k) ?? k;
    assertSafeKey(nk, 'fact');
    out[nk] = v;
  }
  return out;
}

/** Structural conformance check (kotoba.ontology/conforms?): fact has every attribute declared for typeId. */
export function conforms(registry, typeId, fact) {
  const reg = registry?.objectTypesById ? registry : createRegistry(registry ?? {});
  const id = normalizeKeyword(typeId);
  const type = reg.objectTypesById.get(id);
  if (!type) return false;
  const nf = normalizeFactKeys(fact);
  for (const attrKey of Object.keys(type.attributes)) {
    if (!Object.hasOwn(nf, attrKey)) return false;
  }
  return true;
}

/**
 * Stamp ontology provenance onto a normalized fact (kotoba.ontology.connector/tag).
 * Fails closed on an unregistered connectorId.
 */
export function tagFact(connectorId, fact, { registry = createRegistry(), fetchedAt, confidence } = {}) {
  const reg = registry?.connectorsById ? registry : createRegistry(registry ?? {});
  const cid = normalizeKeyword(connectorId);
  const connector = cid ? reg.connectorsById.get(cid) : null;
  if (!connector) {
    bad('unregistered-connector', `${String(connectorId)} (known: ${[...reg.connectorsById.keys()].join(', ')})`);
  }
  const nf = normalizeFactKeys(fact);
  const tagged = {
    ...nf,
    'ontology/type': connector.objectType,
    'ontology/source': connector.id,
  };
  if (fetchedAt !== undefined && fetchedAt !== null) tagged['ontology/fetched-at'] = String(fetchedAt);
  if (confidence !== undefined && confidence !== null) {
    if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      bad('invalid-confidence', String(confidence));
    }
    tagged['ontology/confidence'] = confidence;
  }
  return tagged;
}

/**
 * True when `fact` carries valid :ontology/* provenance from registered `connectorId`
 * and structurally conforms to the connector's objectType.
 */
export function taggedConforms(registry, connectorId, fact) {
  const reg = registry?.connectorsById ? registry : createRegistry(registry ?? {});
  const cid = normalizeKeyword(connectorId);
  const connector = cid ? reg.connectorsById.get(cid) : null;
  if (!connector) return false;
  const nf = normalizeFactKeys(fact);
  if (normalizeKeyword(nf['ontology/type']) !== connector.objectType) return false;
  if (normalizeKeyword(nf['ontology/source']) !== connector.id) return false;
  const stripped = {};
  for (const [k, v] of Object.entries(nf)) {
    if (!PROVENANCE_KEYS.has(k)) stripped[k] = v;
  }
  return conforms(reg, connector.objectType, stripped);
}

// --- Canonical DAG-CBOR value encoding / decoding helpers ---

export const DENSE_VECTOR_MIN_LENGTH = 16;

/**
 * True when `value` is a typed float vector (Float32Array/Float64Array) or a dense
 * numeric array (length >= DENSE_VECTOR_MIN_LENGTH where every element is a number).
 */
export function isDenseNumericVector(value) {
  if (value instanceof Float32Array || value instanceof Float64Array) return true;
  if (!Array.isArray(value) || value.length < DENSE_VECTOR_MIN_LENGTH) return false;
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== 'number') return false;
  }
  return true;
}

function encodeVectorWrapper(value) {
  const isF32 = value instanceof Float32Array;
  const stride = isF32 ? 4 : 8;
  const len = value.length;
  const bytes = new Uint8Array(len * stride);
  const view = new DataView(bytes.buffer);
  if (isF32) {
    for (let i = 0; i < len; i++) {
      const v = value[i];
      if (!Number.isFinite(v)) bad('non-finite-number', String(v));
      view.setFloat32(i * 4, v === 0 ? 0 : v, true);
    }
    return { $awaiType: 'vector-f32', bytes };
  }
  for (let i = 0; i < len; i++) {
    const v = value[i];
    if (!Number.isFinite(v)) bad('non-finite-number', String(v));
    view.setFloat64(i * 8, v === 0 ? 0 : v, true);
  }
  return { $awaiType: 'vector-f64', bytes };
}

function decodeVectorWrapper(bytes, stride) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength % stride !== 0) {
    bad('invalid-vector-wrapper', `expected Uint8Array divisible by ${stride}`);
  }
  const len = bytes.byteLength / stride;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Array(len);
  if (stride === 8) {
    for (let i = 0; i < len; i++) {
      const v = view.getFloat64(i * 8, true);
      if (!Number.isFinite(v)) bad('invalid-vector-wrapper', 'non-finite float64');
      out[i] = v;
    }
  } else {
    for (let i = 0; i < len; i++) {
      const v = view.getFloat32(i * 4, true);
      if (!Number.isFinite(v)) bad('invalid-vector-wrapper', 'non-finite float32');
      out[i] = v;
    }
  }
  return out;
}

export function toDagCborSafe(value, depth = 0) {
  if (depth > MAX_DAG_CBOR_DEPTH) bad('dag-cbor-too-deep', `exceeded depth ${MAX_DAG_CBOR_DEPTH}`);
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) bad('non-finite-number', String(value));
    if (Number.isSafeInteger(value)) return value;
    return { $awaiType: 'decimal', value: String(value) };
  }
  if (value instanceof Uint8Array) return value;
  if (isDenseNumericVector(value)) return encodeVectorWrapper(value);
  if (Array.isArray(value)) return value.map((item) => toDagCborSafe(item, depth + 1));
  if (value && typeof value === 'object') {
    if (Object.keys(value).length === 1 && value.cid instanceof Uint8Array) return value;
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      assertSafeKey(k, 'dag-cbor');
      out[k] = toDagCborSafe(v, depth + 1);
    }
    return out;
  }
  bad('value-not-dag-cbor-safe', typeof value);
}

export function fromDagCborSafe(value, depth = 0) {
  if (depth > MAX_DAG_CBOR_DEPTH) bad('dag-cbor-too-deep', `exceeded depth ${MAX_DAG_CBOR_DEPTH}`);
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'bigint') {
    if (value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)) {
      return Number(value);
    }
    return value.toString();
  }
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return value.map((item) => fromDagCborSafe(item, depth + 1));
  if (value instanceof Map) {
    if (value.size === 2) {
      const awaiType = value.get('$awaiType');
      if (awaiType === 'decimal' && typeof value.get('value') === 'string') {
        const n = Number(value.get('value'));
        if (!Number.isFinite(n)) bad('invalid-decimal-wrapper', value.get('value'));
        return n;
      }
      if (awaiType === 'vector-f64' && value.get('bytes') instanceof Uint8Array) {
        return decodeVectorWrapper(value.get('bytes'), 8);
      }
      if (awaiType === 'vector-f32' && value.get('bytes') instanceof Uint8Array) {
        return decodeVectorWrapper(value.get('bytes'), 4);
      }
    }
    const out = {};
    for (const [k, v] of value.entries()) {
      assertSafeKey(k, 'dag-cbor');
      out[k] = fromDagCborSafe(v, depth + 1);
    }
    return out;
  }
  if (value && typeof value === 'object') {
    if (Object.keys(value).length === 1 && value.cid instanceof Uint8Array) return value;
    if (value.$awaiType === 'decimal' && typeof value.value === 'string') {
      const n = Number(value.value);
      if (!Number.isFinite(n)) bad('invalid-decimal-wrapper', value.value);
      return n;
    }
    if (value.$awaiType === 'vector-f64' && value.bytes instanceof Uint8Array) {
      return decodeVectorWrapper(value.bytes, 8);
    }
    if (value.$awaiType === 'vector-f32' && value.bytes instanceof Uint8Array) {
      return decodeVectorWrapper(value.bytes, 4);
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      assertSafeKey(k, 'dag-cbor');
      out[k] = fromDagCborSafe(v, depth + 1);
    }
    return out;
  }
  return value;
}

// --- RDF Terms & Quads ---

export function iriTerm(value) {
  if (typeof value !== 'string' || !value.trim()) bad('invalid-iri-term', String(value));
  return { rdfType: 'iri', value: value.trim() };
}

export function bnodeTerm(value) {
  if (typeof value !== 'string' || !value.trim()) bad('invalid-bnode-term', String(value));
  const v = value.trim().startsWith('_:') ? value.trim() : `_:${value.trim()}`;
  return { rdfType: 'bnode', value: v };
}

export function literalTerm(value, { datatype, language } = {}) {
  if (value === null || value === undefined) bad('invalid-literal-term', 'null/undefined');
  const out = { rdfType: 'literal', value };
  if (language) {
    out.language = String(language);
    out.datatype = `${RDF_TYPE.slice(0, -4)}langString`;
  } else if (datatype) {
    out.datatype = String(datatype);
  } else if (typeof value === 'boolean') {
    out.datatype = `${XSD_NS}boolean`;
  } else if (typeof value === 'number') {
    out.datatype = Number.isInteger(value) ? `${XSD_NS}integer` : `${XSD_NS}decimal`;
  } else {
    out.datatype = `${XSD_NS}string`;
  }
  return out;
}

export function normalizeRdfTerm(term, { role = 'object' } = {}) {
  if (term && typeof term === 'object' && !Array.isArray(term)) {
    const t = term.rdfType ?? normalizeKeyword(term['rdf/type']);
    if (t === 'iri') return iriTerm(term.value);
    if (t === 'bnode') return bnodeTerm(term.value);
    if (t === 'literal') return literalTerm(term.value, { datatype: term.datatype, language: term.language });
    if (typeof term['@id'] === 'string') return term['@id'].startsWith('_:') ? bnodeTerm(term['@id']) : iriTerm(term['@id']);
    if (Object.hasOwn(term, '@value')) {
      return literalTerm(term['@value'], { datatype: term['@type'], language: term['@language'] });
    }
    bad('invalid-rdf-term', JSON.stringify(term).slice(0, 120));
  }
  if (typeof term === 'string') {
    if (term.startsWith('_:')) return bnodeTerm(term);
    if (role === 'subject' || role === 'predicate' || role === 'graph') {
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(term)) return iriTerm(term);
      return iriTerm(`${DEFAULT_BASE_IRI}${encodeURIComponent(term)}`);
    }
    if (/^(https?|urn|did|ipfs|ipld):/.test(term)) return iriTerm(term);
    return literalTerm(term);
  }
  if (typeof term === 'number' || typeof term === 'boolean') {
    if (role !== 'object') bad('invalid-rdf-term', `${role} cannot be ${typeof term}`);
    return literalTerm(term);
  }
  bad('invalid-rdf-term', String(term));
}

export function normalizeQuad(q) {
  if (!q || typeof q !== 'object' || Array.isArray(q)) bad('invalid-quad', 'must be an object');
  const subject = normalizeRdfTerm(q.subject ?? q.s, { role: 'subject' });
  const predicate = normalizeRdfTerm(q.predicate ?? q.p, { role: 'predicate' });
  const object = normalizeRdfTerm(q.object ?? q.o, { role: 'object' });
  if (subject.rdfType === 'literal') bad('invalid-quad', 'subject cannot be a literal');
  if (predicate.rdfType !== 'iri') bad('invalid-quad', 'predicate must be an IRI');
  const out = { subject, predicate, object };
  if (q.graph !== undefined && q.graph !== null) {
    const graph = normalizeRdfTerm(q.graph, { role: 'graph' });
    if (graph.rdfType === 'literal') bad('invalid-quad', 'graph cannot be a literal');
    out.graph = graph;
  }
  return out;
}

export function rdfTermKey(term) {
  if (!term) return '';
  if (term.rdfType === 'iri') return `I:${term.value}`;
  if (term.rdfType === 'bnode') return `B:${term.value}`;
  return `L:${JSON.stringify(term.value)}:${term.datatype ?? ''}:${term.language ?? ''}`;
}

export function rdfTermsEqual(a, b) {
  if (!a || !b) return false;
  if (a.rdfType !== b.rdfType) return false;
  if (a.rdfType === 'iri' || a.rdfType === 'bnode') return a.value === b.value;
  return a.value === b.value && (a.language ?? null) === (b.language ?? null) && (a.datatype ?? null) === (b.datatype ?? null);
}

// --- Fail-closed JSON-LD Ingestion (NO remote @context fetching) ---

const REMOTE_IRI_RE = /^(?:https?|ftp|file|ipfs|ipns):\/\//i;

function resolvePinnedContext(ref, pinnedContexts) {
  if (typeof ref !== 'string') bad('invalid-jsonld-context', 'context reference must be a string or object');
  const map = pinnedContexts instanceof Map ? pinnedContexts : new Map(Object.entries(pinnedContexts ?? {}));
  if (!map.has(ref)) {
    bad('remote-context-refused', `unpinned JSON-LD @context "${ref}" (network fetch is disabled; pass pinnedContexts)`);
  }
  const entry = map.get(ref);
  if (!entry || typeof entry !== 'object') bad('invalid-pinned-context', ref);
  if (entry.cid !== undefined) {
    const ctxObj = entry.context ?? entry;
    const bytes = encodeDagCbor(toDagCborSafe(ctxObj));
    const actualCid = cidFor(bytes, CODEC_DAG_CBOR);
    if (actualCid !== entry.cid) {
      bad('pinned-context-cid-mismatch', `${ref}: expected ${entry.cid}, got ${actualCid}`);
    }
    return ctxObj;
  }
  return entry.context && typeof entry.context === 'object' ? entry.context : entry;
}

function emptyJsonLdCtx() {
  return { vocab: null, base: null, prefixes: Object.create(null), terms: Object.create(null) };
}

function mergeContext(baseCtx, rawCtx, pinnedContexts, depth = 0) {
  if (depth > 8) bad('jsonld-context-too-deep', String(depth));
  if (rawCtx === null) return emptyJsonLdCtx();
  if (Array.isArray(rawCtx)) {
    let cur = baseCtx;
    for (const item of rawCtx) cur = mergeContext(cur, item, pinnedContexts, depth + 1);
    return cur;
  }
  if (typeof rawCtx === 'string') {
    const resolved = resolvePinnedContext(rawCtx, pinnedContexts);
    return mergeContext(baseCtx, resolved, pinnedContexts, depth + 1);
  }
  if (typeof rawCtx !== 'object') bad('invalid-jsonld-context', typeof rawCtx);

  const prefixes = Object.assign(Object.create(null), baseCtx.prefixes);
  const terms = Object.assign(Object.create(null), baseCtx.terms);
  const next = { vocab: baseCtx.vocab, base: baseCtx.base, prefixes, terms };

  if (Object.hasOwn(rawCtx, '@import')) {
    const imp = resolvePinnedContext(rawCtx['@import'], pinnedContexts);
    const mergedImp = mergeContext(next, imp, pinnedContexts, depth + 1);
    next.vocab = mergedImp.vocab;
    next.base = mergedImp.base;
    next.prefixes = mergedImp.prefixes;
    next.terms = mergedImp.terms;
  }
  if (Object.hasOwn(rawCtx, '@vocab')) {
    next.vocab = rawCtx['@vocab'] === null ? null : String(rawCtx['@vocab']);
  }
  if (Object.hasOwn(rawCtx, '@base')) {
    next.base = rawCtx['@base'] === null ? null : String(rawCtx['@base']);
  }
  for (const [k, v] of Object.entries(rawCtx)) {
    if (k.startsWith('@')) continue;
    assertSafeKey(k, 'jsonld.@context');
    if (typeof v === 'string') {
      if (v.endsWith('#') || v.endsWith('/') || v.endsWith(':')) next.prefixes[k] = v;
      next.terms[k] = { id: v, type: null };
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      next.terms[k] = {
        id: typeof v['@id'] === 'string' ? v['@id'] : null,
        type: typeof v['@type'] === 'string' ? v['@type'] : null,
        language: typeof v['@language'] === 'string' ? v['@language'] : null,
      };
    } else if (v === null) {
      delete next.prefixes[k];
      delete next.terms[k];
    } else {
      bad('invalid-jsonld-context-entry', k);
    }
  }
  return next;
}

function expandIri(value, ctx, { vocab = false, depth = 0, seen = null } = {}) {
  if (depth > MAX_IRI_EXPANSION_DEPTH) bad('jsonld-iri-expansion-too-deep', String(depth));
  if (typeof value !== 'string' || !value.trim()) bad('invalid-jsonld-iri', String(value));
  const v = value.trim();
  if (v.startsWith('_:')) return v;
  const visited = seen ?? new Set();
  if (visited.has(v)) bad('jsonld-context-cycle', v);
  visited.add(v);

  if (Object.hasOwn(ctx.terms, v) && ctx.terms[v]?.id) {
    return expandIri(ctx.terms[v].id, ctx, { vocab: true, depth: depth + 1, seen: visited });
  }
  const colon = v.indexOf(':');
  if (colon > 0) {
    const prefix = v.slice(0, colon);
    const suffix = v.slice(colon + 1);
    if (prefix === '_') return v;
    if (Object.hasOwn(ctx.prefixes, prefix)) return `${ctx.prefixes[prefix]}${suffix}`;
    if (Object.hasOwn(ctx.terms, prefix) && ctx.terms[prefix]?.id && !suffix.startsWith('//')) {
      return `${ctx.terms[prefix].id}${suffix}`;
    }
    return v;
  }
  if (vocab && ctx.vocab) return `${ctx.vocab}${v}`;
  if (!vocab && ctx.base) {
    try { return new URL(v, ctx.base).toString(); } catch { /* fall through */ }
  }
  return `${DEFAULT_BASE_IRI}${encodeURIComponent(v)}`;
}

/**
 * Ingest a JSON-LD document into canonical RDF quads.
 * Remote `@context` URLs are refused unless explicitly supplied in `pinnedContexts`.
 */
export function ingestJsonLd(input, { pinnedContexts = {}, defaultGraph = null, maxQuads = Number(DEFAULT_LIMITS.maxQuads) } = {}) {
  let doc = input;
  if (typeof input === 'string') {
    try { doc = JSON.parse(input); }
    catch (e) { bad('invalid-jsonld', e.message); }
  }
  if (!doc || typeof doc !== 'object') bad('invalid-jsonld', 'document must be an object or array');

  const quads = [];
  let bnodeCounter = 0;
  const nextBnode = () => bnodeTerm(`_:b${++bnodeCounter}`);
  const rootCtx = emptyJsonLdCtx();
  rootCtx.prefixes.rdf = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
  rootCtx.prefixes.xsd = XSD_NS;

  const pushQuad = (subject, predicate, object, graph) => {
    if (quads.length >= maxQuads) bad('limit-exceeded', `maxQuads (${maxQuads})`);
    quads.push(normalizeQuad({ subject, predicate, object, ...(graph ? { graph } : {}) }));
  };

  function visitNode(node, parentCtx, graphTerm, depth) {
    if (depth > DEFAULT_LIMITS.maxJsonLdDepth) bad('jsonld-too-deep', String(depth));
    if (Array.isArray(node)) {
      for (const item of node) visitNode(item, parentCtx, graphTerm, depth + 1);
      return null;
    }
    if (!node || typeof node !== 'object') bad('invalid-jsonld-node', typeof node);
    const ctx = Object.hasOwn(node, '@context')
      ? mergeContext(parentCtx, node['@context'], pinnedContexts)
      : parentCtx;

    if (Object.hasOwn(node, '@graph')) {
      const gTerm = node['@id']
        ? (String(node['@id']).startsWith('_:') ? bnodeTerm(node['@id']) : iriTerm(expandIri(node['@id'], ctx)))
        : graphTerm;
      visitNode(node['@graph'], ctx, gTerm, depth + 1);
      return gTerm;
    }

    const subj = node['@id']
      ? (String(node['@id']).startsWith('_:') ? bnodeTerm(node['@id']) : iriTerm(expandIri(node['@id'], ctx)))
      : nextBnode();

    if (node['@type'] !== undefined) {
      const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
      for (const t of types) {
        pushQuad(subj, iriTerm(RDF_TYPE), iriTerm(expandIri(t, ctx, { vocab: true })), graphTerm);
      }
    }

    for (const [k, rawVal] of Object.entries(node)) {
      if (k.startsWith('@')) continue;
      assertSafeKey(k, 'jsonld.node');
      const predIri = expandIri(k, ctx, { vocab: true });
      const termDef = Object.hasOwn(ctx.terms, k) ? ctx.terms[k] : null;
      const pred = iriTerm(predIri);
      const values = Array.isArray(rawVal) ? rawVal : [rawVal];
      for (const val of values) {
        if (val === null || val === undefined) continue;
        if (typeof val === 'object' && !Array.isArray(val)) {
          if (Object.hasOwn(val, '@value')) {
            const dt = val['@type'] ? expandIri(val['@type'], ctx, { vocab: true }) : undefined;
            const obj = literalTerm(val['@value'], { datatype: dt, language: val['@language'] });
            pushQuad(subj, pred, obj, graphTerm);
          } else {
            const child = visitNode(val, ctx, graphTerm, depth + 1);
            if (child) pushQuad(subj, pred, child, graphTerm);
          }
        } else if (typeof val === 'string' && termDef?.type === '@id') {
          const target = val.startsWith('_:') ? bnodeTerm(val) : iriTerm(expandIri(val, ctx));
          pushQuad(subj, pred, target, graphTerm);
        } else if (typeof val === 'string' && REMOTE_IRI_RE.test(val) && !termDef?.type) {
          pushQuad(subj, pred, literalTerm(val, { language: termDef?.language }), graphTerm);
        } else {
          const dt = termDef?.type && termDef.type !== '@id' ? expandIri(termDef.type, ctx, { vocab: true }) : undefined;
          pushQuad(subj, pred, literalTerm(val, { datatype: dt, language: termDef?.language }), graphTerm);
        }
      }
    }
    return subj;
  }

  const graphTerm = defaultGraph ? normalizeRdfTerm(defaultGraph, { role: 'graph' }) : null;
  visitNode(doc, rootCtx, graphTerm, 0);
  return quads;
}

/** Deterministic subject IRI for a provenance-tagged fact. */
export function factSubjectIri(fact, baseIri = DEFAULT_BASE_IRI) {
  if (fact?.iri) return String(fact.iri);
  const typeId = normalizeKeyword(fact?.['ontology/type']) ?? 'unknown';
  const entityId = String(fact?.id ?? '');
  return `${baseIri}entity/${encodeURIComponent(typeId)}/${encodeURIComponent(entityId)}`;
}

/** Project one normalized, provenance-tagged fact into canonical RDF quads. */
export function factToQuads(fact, { baseIri = DEFAULT_BASE_IRI, defaultGraph = null } = {}) {
  const nf = normalizeFactKeys(fact);
  const typeId = normalizeKeyword(nf['ontology/type']);
  if (!typeId) bad('fact-missing-ontology-type', JSON.stringify(nf).slice(0, 120));
  const entityId = nf.id !== undefined ? String(nf.id) : null;
  if (!entityId) bad('fact-missing-id', typeId);
  const subj = iriTerm(factSubjectIri(nf, baseIri));
  const graph = defaultGraph ? normalizeRdfTerm(defaultGraph, { role: 'graph' }) : null;
  const quads = [
    normalizeQuad({ subject: subj, predicate: iriTerm(RDF_TYPE), object: iriTerm(`${baseIri}${encodeURIComponent(typeId)}`), ...(graph ? { graph } : {}) }),
  ];
  for (const [k, v] of Object.entries(nf)) {
    if (k === 'iri' || v === undefined || v === null) continue;
    const pred = iriTerm(`${baseIri}${k.replace(/\//g, '.')}`);
    if (isDenseNumericVector(v)) {
      const dtype = v instanceof Float32Array ? 'f32' : 'f64';
      for (let i = 0; i < v.length; i++) {
        if (!Number.isFinite(v[i])) bad('non-finite-number', String(v[i]));
      }
      quads.push(normalizeQuad({
        subject: subj,
        predicate: pred,
        object: literalTerm(`vector:${dtype}:${v.length}`, { datatype: `${DEFAULT_BASE_IRI}vector-${dtype}` }),
        ...(graph ? { graph } : {}),
      }));
      continue;
    }
    const values = Array.isArray(v) ? v : [v];
    for (const item of values) {
      if (item === null || item === undefined) continue;
      let obj;
      if (typeof item === 'object' && !Array.isArray(item) && (item.rdfType || item['@id'] || Object.hasOwn(item, '@value'))) {
        obj = normalizeRdfTerm(item, { role: 'object' });
      } else if (typeof item === 'string' && /^(https?|urn|did|ipfs|ipld):/.test(item)) {
        obj = iriTerm(item);
      } else if (typeof item === 'object') {
        obj = literalTerm(JSON.stringify(item));
      } else {
        obj = literalTerm(item);
      }
      quads.push(normalizeQuad({ subject: subj, predicate: pred, object: obj, ...(graph ? { graph } : {}) }));
    }
  }
  return quads;
}

function normalizeJoinMapping(raw, typeIds) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad('invalid-join-mapping', 'must be an object');
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || !/^[a-zA-Z_][a-zA-Z0-9._/-]{0,127}$/.test(name)) bad('invalid-join-name', String(raw.name));
  assertSafeKey(name, 'joinMapping.name');
  const leftType = normalizeKeyword(raw.leftType ?? raw.left_type);
  const rightType = normalizeKeyword(raw.rightType ?? raw.right_type);
  const leftKey = normalizeKeyword(raw.leftKey ?? raw.left_key);
  const rightKey = normalizeKeyword(raw.rightKey ?? raw.right_key);
  const kind = (raw.kind ?? 'inner').toLowerCase();
  if (!leftType || !rightType || !leftKey || !rightKey) bad('invalid-join-mapping', name);
  if (kind !== 'inner' && kind !== 'left') bad('invalid-join-kind', kind);
  if (typeIds && (!typeIds.has(leftType) || !typeIds.has(rightType))) {
    bad('join-references-unknown-type', `${name}: ${leftType} / ${rightType}`);
  }
  const out = { name, leftType, rightType, leftKey, rightKey, kind };
  if (raw.rid !== undefined && raw.rid !== null) {
    if (typeof raw.rid !== 'string' || !IDENTIFIER_128_RE.test(raw.rid.trim())) {
      bad('invalid-join-rid', String(raw.rid));
    }
    out.rid = raw.rid.trim();
  }
  return out;
}

function dedupeAndSortQuads(quads) {
  const seen = new Map();
  for (const q of quads) {
    const k = `${rdfTermKey(q.subject)}|${rdfTermKey(q.predicate)}|${rdfTermKey(q.object)}|${rdfTermKey(q.graph)}`;
    if (!seen.has(k)) seen.set(k, q);
  }
  return [...seen.entries()].sort((a, b) => compareCodeUnits(a[0], b[0])).map(([, q]) => q);
}

type Quad = ReturnType<typeof normalizeQuad>;
type QuadSequence = Iterable<Quad> & { readonly length: number };

// All rows projected from a fact share one subject. Keep one descriptor per
// input, then sort and deduplicate only the rows whose key ranges overlap.
// Count first for the canonical CBOR array header, then replay into the encoder.
function orderedQuadSource(facts: object[], explicit: Quad[], baseIri: string, maximum: number): QuadSequence {
  type Source = { prefix: string; ordinal: number } & ({ fact: object } | { quad: Quad });
  const sources: Source[] = [];
  for (const fact of facts) {
    const subject = iriTerm(factSubjectIri(normalizeFactKeys(fact), baseIri));
    sources.push({ prefix: rdfTermKey(subject) + '|', ordinal: sources.length, fact });
  }
  for (const quad of explicit) {
    sources.push({ prefix: rdfTermKey(quad.subject) + '|', ordinal: sources.length, quad });
  }
  sources.sort((a, b) => compareCodeUnits(a.prefix, b.prefix));

  function* rows(): Generator<Quad> {
    for (let start = 0; start < sources.length;) {
      const first = sources[start];
      let end = start + 1;
      // The existing key format permits '|' in an IRI. Include all nested
      // prefixes and restore input order so the first equal key still wins.
      while (end < sources.length && sources[end].prefix.startsWith(first.prefix)) end++;
      const group = end === start + 1 ? [first] : sources.slice(start, end).sort((a, b) => a.ordinal - b.ordinal);
      function* project() {
        for (const source of group) {
          if ('fact' in source) yield* factToQuads(source.fact, { baseIri });
          else yield source.quad;
        }
      }
      yield* dedupeAndSortQuads(project());
      start = end;
    }
  }

  let length = 0;
  for (const _ of rows()) {
    if (++length > maximum) bad('limit-exceeded', `maxQuads (${maximum})`);
  }
  return { length, [Symbol.iterator]: rows };
}

export function attachProvenance(row, sources, jurisdictions) {
  return bindRowProvenance(row, Object.freeze({ sources, jurisdictions }));
}

function bindRowProvenance<T>(row: T, provenance: object): T {
  Object.defineProperty(row, ROW_PROVENANCE, {
    value: provenance,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return row;
}

type Origin = string | null;

function singleOrigin(source: Origin, jurisdiction: Origin) {
  return Object.freeze({
    src: source, jur: jurisdiction,
    provenance: Object.freeze({
      sources: Object.freeze([source]),
      jurisdictions: Object.freeze([jurisdiction]),
    }),
  });
}

// Capture the identity and permission inputs during projection. Construct the
// lookup only if a caller asks for RDF. Re-reading a mutable fact or table on
// first use could associate a subject with a different connector or jurisdiction.
function deferredOrigins() {
  const subjects: string[] = [];
  const origins: ReturnType<typeof singleOrigin>[] = [];
  let last: ReturnType<typeof singleOrigin> | undefined;
  return {
    capture(subject: string, src: Origin, jur: Origin) {
      if (!last || last.src !== src || last.jur !== jur) {
        last = singleOrigin(src, jur);
      }
      // Last fact wins for a shared subject, exactly as in the eager Map.
      if (subjects.length && subjects[subjects.length - 1] === subject) {
        origins[origins.length - 1] = last;
      } else {
        subjects.push(subject);
        origins.push(last);
      }
      return last.provenance;
    },
    index() {
      const bySubject = new Map<string, ReturnType<typeof singleOrigin>>();
      for (let i = 0; i < subjects.length; i++) bySubject.set(subjects[i], origins[i]);
      return bySubject;
    },
  };
}

function buildColumnMap(rows, seedColumns = []) {
  const columnMap = new Map();
  const seen = new Set();
  for (const col of seedColumns) {
    if (seen.has(col)) continue;
    seen.add(col);
    const lower = col.toLowerCase();
    if (!columnMap.has(lower)) columnMap.set(lower, col);
  }
  for (let i = 0; i < rows.length; i++) {
    const keys = Object.keys(rows[i]);
    for (let j = 0; j < keys.length; j++) {
      const col = keys[j];
      if (seen.has(col)) continue;
      seen.add(col);
      const lower = col.toLowerCase();
      if (!columnMap.has(lower)) columnMap.set(lower, col);
    }
  }
  return columnMap;
}

/**
 * Project a verified ontology snapshot into read-only relational tables for SQL queries.
 * Bounds materialized join rows via `maxJoinedRows` and tags every data/quad/join row with
 * non-enumerable `ROW_PROVENANCE` so visibility policies stay fail-closed across every table.
 */
type ProjectionOptions = {
  maxJoinedRows?: number;
  derivedEvaluator?: typeof registeredDerivedEvaluator;
  requireVisibleLinkEndpoints?: boolean;
  deferQuadRows?: boolean;
};

export function projectTables(snapshot, options: ProjectionOptions = {}) {
  return projectVerifiedTables(snapshot, options);
}

function projectVerifiedTables(
  snapshot: any,
  { maxJoinedRows = Number(DEFAULT_LIMITS.maxJoinedRows), derivedEvaluator = registeredDerivedEvaluator, requireVisibleLinkEndpoints = false, deferQuadRows = false } = {},
  source?: Pick<ReturnType<typeof packedFactSource>, 'scan' | 'bind'>,
) {
  const tables = new Map();
  const addTable = (
    name,
    rows,
    {
      pkColumn = null,
      pkIndex = null,
      columnMap = null,
      seedColumns = [],
      tableKind = 'dataset',
      ontologyKind = null,
      rid = null,
      objectTypeDef = null,
      derivedProperties = null,
      derivedApplied = true,
      palantirDeclaredCols = null,
    } = {},
  ) => {
    const entry = {
      name,
      rows,
      pkColumn,
      pkIndex,
      columnMap: columnMap ?? buildColumnMap(rows, seedColumns),
      tableKind,
      ontologyKind,
      rid,
      objectTypeDef,
      derivedProperties,
      derivedApplied,
      palantirDeclaredCols,
    };
    tables.set(name.toLowerCase(), entry);
    return entry;
  };
  const baseIri = snapshot.baseIri ?? DEFAULT_BASE_IRI;

  const STANDARD_FACT_COLS = ['id', 'ontology_type', 'ontology_source', 'ontology_fetched_at', 'ontology_confidence'];
  const factsByType = new Map();
  const typeMeta = new Map();
  const typeDefsById = new Map();
  const deferred = deferQuadRows ? deferredOrigins() : null;
  const subjectProvenance = new Map<string, { src: Origin; jur: Origin }>();
  for (const t of snapshot.registry.objectTypes) {
    factsByType.set(t.id, []);
    typeDefsById.set(t.id, t);
    const colMap = new Map();
    const seenCols = new Set();
    const addCol = (col) => {
      if (seenCols.has(col)) return;
      seenCols.add(col);
      const lower = col.toLowerCase();
      if (!colMap.has(lower)) colMap.set(lower, col);
    };
    for (const c of STANDARD_FACT_COLS) addCol(c);
    for (const attr of Object.keys(t.attributes ?? {})) addCol(attr.replace(/[./-]/g, '_'));
    for (const k of (t.key ?? [])) addCol(k.replace(/[./-]/g, '_'));
    if (t.derivedProperties) {
      for (const dp of Object.keys(t.derivedProperties)) addCol(dp.replace(/[./-]/g, '_'));
    }
    const pkColumn = Array.isArray(t.key) && t.key.length === 1 ? t.key[0].replace(/[./-]/g, '_') : null;
    typeMeta.set(t.id, {
      pkColumn,
      pkIndex: pkColumn ? new Map() : null,
      pkUnique: Boolean(pkColumn),
      columnMap: colMap,
      seenCols,
    });
  }
  const allFactRows: Record<string, unknown>[] = [];
  const allFactCols = new Map();
  const allFactSeen = new Set();
  for (const c of STANDARD_FACT_COLS) { allFactSeen.add(c); allFactCols.set(c.toLowerCase(), c); }

  function appendFact(f: any) {
    const src = normalizeKeyword(f['ontology/source']) ?? null;
    const jur = f.jurisdiction !== undefined && f.jurisdiction !== null
      ? (normalizeKeyword(String(f.jurisdiction)) ?? String(f.jurisdiction))
      : null;
    const subject = factSubjectIri(f, baseIri);

    const row = {
      id: f.id,
      ontology_type: f['ontology/type'],
      ontology_source: f['ontology/source'],
      ontology_fetched_at: f['ontology/fetched-at'] ?? null,
      ontology_confidence: f['ontology/confidence'] ?? null,
    };
    if (f[ROW_AUTO_ID]) {
      Object.defineProperty(row, ROW_AUTO_ID, { value: true, enumerable: false, configurable: false, writable: false });
    }
    const typeId = f['ontology/type'];
    let meta = typeMeta.get(typeId);
    if (!meta) {
      const colMap = new Map();
      const seenCols = new Set();
      for (const c of STANDARD_FACT_COLS) { seenCols.add(c); colMap.set(c.toLowerCase(), c); }
      meta = { pkColumn: null, pkIndex: null, pkUnique: false, columnMap: colMap, seenCols };
      typeMeta.set(typeId, meta);
    }
    for (const [k, v] of Object.entries(f)) {
      if (k === 'id' || PROVENANCE_KEYS.has(k)) continue;
      const col = k.replace(/[./-]/g, '_');
      assertSafeKey(col, 'projected-column');
      // Stable primary keys and provenance remain directly available.
      // Read large text fields from the authenticated row on demand.
      if (source && typeof v === 'string' && v.length >= 128 && col !== meta.pkColumn && !Object.hasOwn(row, col)) {
        source.bind(row, col, k);
      } else {
        row[col] = v;
      }
      if (!meta.seenCols.has(col)) {
        meta.seenCols.add(col);
        const lower = col.toLowerCase();
        if (!meta.columnMap.has(lower)) meta.columnMap.set(lower, col);
      }
      if (!allFactSeen.has(col)) {
        allFactSeen.add(col);
        const lower = col.toLowerCase();
        if (!allFactCols.has(lower)) allFactCols.set(lower, col);
      }
    }
    if (deferred) {
      bindRowProvenance(row, deferred.capture(subject, src, jur));
    } else {
      subjectProvenance.set(subject, { src, jur });
      attachProvenance(row, [src], [jur]);
    }
    allFactRows.push(row);
    const list = factsByType.get(typeId) ?? [];
    list.push(row);
    factsByType.set(typeId, list);

    if (meta.pkUnique && meta.pkColumn) {
      const pkVal = row[meta.pkColumn];
      if (pkVal !== undefined && pkVal !== null) {
        const pkStr = String(pkVal);
        if (meta.pkIndex.has(pkStr)) {
          meta.pkUnique = false;
          meta.pkIndex = null;
        } else {
          meta.pkIndex.set(pkStr, row);
        }
      }
    }
  }

  if (source) source.scan(appendFact);
  else for (const fact of snapshot.facts) appendFact(fact);

  // Evaluate declared derivedProperties on each object type when evaluator is available
  for (const [typeId, rows] of factsByType.entries()) {
    const tDef = typeDefsById.get(typeId);
    const meta = typeMeta.get(typeId);
    const derivedDefs = tDef?.derivedProperties ?? null;
    let derivedApplied = !derivedDefs;
    if (derivedDefs && typeof derivedEvaluator === 'function') {
      const entries = Object.entries(derivedDefs);
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        for (let d = 0; d < entries.length; d++) {
          const [propName, spec] = entries[d];
          const col = propName.replace(/[./-]/g, '_');
          const exprText = typeof spec === 'string' ? spec : spec.expression;
          row[col] = derivedEvaluator(exprText, row);
          if (meta && !meta.seenCols.has(col)) {
            meta.seenCols.add(col);
            const lower = col.toLowerCase();
            if (!meta.columnMap.has(lower)) meta.columnMap.set(lower, col);
          }
        }
      }
      derivedApplied = true;
    }

    const entry = {
      name: typeId,
      rows,
      pkColumn: meta?.pkColumn ?? null,
      pkIndex: meta?.pkUnique ? meta.pkIndex : null,
      columnMap: meta?.columnMap ?? buildColumnMap(rows, STANDARD_FACT_COLS),
      tableKind: 'ontology',
      ontologyKind: 'objectType',
      rid: tDef?.rid ?? null,
      objectTypeDef: tDef ?? null,
      columnTypes: declaredColumnTypes(tDef?.attributes, true),
      derivedProperties: derivedDefs,
      derivedApplied,
      palantirDeclaredCols: tDef ? Object.freeze(new Set([
        ...Object.keys(tDef.attributes ?? {}).map((k) => k.replace(/[./-]/g, '_')),
        ...(tDef.key ?? []).map((k) => k.replace(/[./-]/g, '_')),
        ...Object.keys(tDef.derivedProperties ?? {}).map((k) => k.replace(/[./-]/g, '_')),
      ])) : null,
    };
    tables.set(typeId.toLowerCase(), entry);
    const normalized = typeId.replace(/[./-]/g, '_');
    if (normalized !== typeId) tables.set(normalized.toLowerCase(), entry);
    if (tDef?.rid) tables.set(tDef.rid.toLowerCase(), entry);
  }

  // Project Many-to-Many Relation Link Tables (Palantir FK naming: <source>_<sourceRel>, <target>_<targetRel>)
  const relations = Array.isArray(snapshot.registry.relations) ? snapshot.registry.relations : [];
  for (const rel of relations) {
    const colA = `${rel.sourceObjectType}_${rel.sourceRelationApiName}`;
    const colB = `${rel.targetObjectType}_${rel.targetRelationApiName}`;
    assertSafeKey(colA, 'relation.column');
    assertSafeKey(colB, 'relation.column');
    const sourceTable = tables.get(rel.sourceObjectType.toLowerCase());
    const targetTable = tables.get(rel.targetObjectType.toLowerCase());
    const lookupRow = (tbl, pkVal) => {
      if (!tbl || pkVal === null || pkVal === undefined) return null;
      if (tbl.pkIndex) return tbl.pkIndex.get(String(pkVal)) ?? null;
      const keyCol = tbl.pkColumn ?? 'id';
      for (let i = 0; i < tbl.rows.length; i++) {
        if (String(tbl.rows[i][keyCol]) === String(pkVal)) return tbl.rows[i];
      }
      return null;
    };

    const linkRows = [];
    if (rel.backingObjectType) {
      const backingRows = factsByType.get(rel.backingObjectType) ?? [];
      const srcCol = rel.sourceKeyColumn ?? colB;
      const tgtCol = rel.targetKeyColumn ?? colA;
      for (const bRow of backingRows) {
        const row = {
          [colA]: bRow[tgtCol] ?? null,
          [colB]: bRow[srcCol] ?? null,
        };
        if (requireVisibleLinkEndpoints && (!lookupRow(sourceTable, row[colB]) || !lookupRow(targetTable, row[colA]))) continue;
        const prov = bRow[ROW_PROVENANCE] ?? { sources: [null], jurisdictions: [null] };
        linkRows.push(attachProvenance(row, [...prov.sources], [...prov.jurisdictions]));
      }
    }
    if (Array.isArray(rel.links)) {
      for (const link of rel.links) {
        const targetPk = Object.hasOwn(link, colA) ? link[colA] : (link.target ?? link.targetPrimaryKey ?? null);
        const sourcePk = Object.hasOwn(link, colB) ? link[colB] : (link.source ?? link.sourcePrimaryKey ?? null);
        const row = {
          [colA]: targetPk,
          [colB]: sourcePk,
        };
        const sRow = lookupRow(sourceTable, sourcePk);
        const tRow = lookupRow(targetTable, targetPk);
        if ((requireVisibleLinkEndpoints || rel.requireVisibleLinkEndpoints) && (!sRow || !tRow)) continue;
        const sources = [];
        const jurisdictions = [];
        if (sRow?.[ROW_PROVENANCE]) {
          sources.push(...sRow[ROW_PROVENANCE].sources);
          jurisdictions.push(...sRow[ROW_PROVENANCE].jurisdictions);
        }
        if (tRow?.[ROW_PROVENANCE]) {
          sources.push(...tRow[ROW_PROVENANCE].sources);
          jurisdictions.push(...tRow[ROW_PROVENANCE].jurisdictions);
        }
        if (sources.length > 0 || jurisdictions.length > 0) {
          attachProvenance(row, sources, jurisdictions);
        }
        linkRows.push(row);
      }
    }
    const relEntry = {
      name: rel.rid,
      rows: linkRows,
      pkColumn: null,
      pkIndex: null,
      columnMap: buildColumnMap(linkRows, [colA, colB]),
      columnTypes: new Map([
        [colA, targetTable?.columnTypes?.get(targetTable.pkColumn)],
        [colB, sourceTable?.columnTypes?.get(sourceTable.pkColumn)],
      ]),
      tableKind: 'ontology',
      ontologyKind: 'relation',
      rid: rel.rid,
      objectTypeDef: null,
      derivedProperties: null,
      derivedApplied: true,
      palantirDeclaredCols: Object.freeze(new Set([colA, colB])),
    };
    tables.set(rel.rid.toLowerCase(), relEntry);
    if (rel.apiName) tables.set(rel.apiName.toLowerCase(), relEntry);
  }

  // Project Interfaces (union of all implementing object types projected onto shared interface properties)
  const interfaces = Array.isArray(snapshot.registry.interfaces) ? snapshot.registry.interfaces : [];
  const projected = inheritedMembers(registryInterfaces({ interfaces, objectTypes: snapshot.registry.objectTypes }));
  for (const iface of projected) {
    const propNames = Object.keys(iface.properties ?? {});
    const ifaceRows = [];
    for (const t of snapshot.registry.objectTypes) {
      if (!iface.implementingTypes?.includes(t.id)) continue;
      const mapping = iface.propertyMapping?.[t.id];
      const srcRows = factsByType.get(t.id) ?? [];
      for (let i = 0; i < srcRows.length; i++) {
        const sRow = srcRows[i];
        const outRow = {};
        for (let p = 0; p < propNames.length; p++) {
          const prop = propNames[p];
          const srcProp = (mapping?.[prop] ?? prop).replace(/[./-]/g, '_');
          outRow[prop] = Object.hasOwn(sRow, srcProp) ? sRow[srcProp] : null;
        }
        outRow.ontology_type = sRow.ontology_type ?? t.id;
        outRow.ontology_source = sRow.ontology_source ?? null;
        outRow.ontology_fetched_at = sRow.ontology_fetched_at ?? null;
        outRow.ontology_confidence = sRow.ontology_confidence ?? null;
        const prov = sRow[ROW_PROVENANCE];
        if (prov) attachProvenance(outRow, [...prov.sources], [...prov.jurisdictions]);
        ifaceRows.push(outRow);
      }
    }
    const ifaceEntry = {
      name: iface.id,
      rows: ifaceRows,
      pkColumn: null,
      pkIndex: null,
      columnTypes: declaredColumnTypes(iface.properties),
      columnMap: buildColumnMap(ifaceRows, [...propNames, 'ontology_type', 'ontology_source', 'ontology_fetched_at', 'ontology_confidence']),
      tableKind: 'ontology',
      ontologyKind: 'interface',
      rid: iface.rid ?? null,
      objectTypeDef: null,
      derivedProperties: null,
      derivedApplied: true,
      palantirDeclaredCols: Object.freeze(new Set(propNames)),
    };
    tables.set(iface.id.toLowerCase(), ifaceEntry);
    if (iface.rid) tables.set(iface.rid.toLowerCase(), ifaceEntry);
  }

  addTable('ontology_facts', allFactRows, { columnMap: allFactCols, tableKind: 'dataset' });
  const quadSeedCols = ['subject', 'subject_type', 'predicate', 'object', 'object_type', 'datatype', 'language', 'graph'];
  const quadRows = () => {
    const bySubject = deferred?.index() ?? subjectProvenance;
    // Private views replay only granted terms, without a second full array.
    type Term = { value: string; rdfType: string; datatype?: string; language?: string };
    const terms: Iterable<{
      subject: Term; predicate: Term; object: Omit<Term, 'value'> & { value: unknown }; graph?: Term;
    }> = snapshot.quads;
    return Array.from(terms, q => {
      const prov = bySubject.get(q.subject.value);
      const row = {
        subject: q.subject.value,
        subject_type: q.subject.rdfType,
        predicate: q.predicate.value,
        object: q.object.value,
        object_type: q.object.rdfType,
        datatype: q.object.datatype ?? null,
        language: q.object.language ?? null,
        graph: q.graph?.value ?? null,
      };
      return attachProvenance(row, [prov?.src ?? null], [prov?.jur ?? null]);
    });
  };
  const quadTable = addTable('ontology_quads', deferQuadRows ? [] : quadRows(), {
    columnMap: buildColumnMap([], quadSeedCols), tableKind: 'dataset',
  });
  if (deferQuadRows) defineLazyValue(quadTable, 'rows', quadRows);
  addTable('ontology_types', snapshot.registry.objectTypes.map((t) => ({
    id: t.id,
    name: t.name,
    rid: t.rid ?? null,
    required_attributes: Object.keys(t.attributes).sort().join(','),
    key_attributes: t.key.join(','),
  })), { seedColumns: ['id', 'name', 'rid', 'required_attributes', 'key_attributes'], tableKind: 'dataset' });
  addTable('ontology_connectors', snapshot.registry.connectors.map((c) => ({
    id: c.id,
    name: c.name,
    object_type: c.objectType,
    repo: c.repo ?? null,
    status: c.status,
  })), { seedColumns: ['id', 'name', 'object_type', 'repo', 'status'], tableKind: 'dataset' });
  addTable('ontology_joins', snapshot.joinMappings.map((j) => ({
    name: j.name,
    rid: j.rid ?? null,
    left_type: j.leftType,
    right_type: j.rightType,
    left_key: j.leftKey,
    right_key: j.rightKey,
    kind: j.kind,
  })), { seedColumns: ['name', 'rid', 'left_type', 'right_type', 'left_key', 'right_key', 'kind'], tableKind: 'dataset' });

  // Optional non-ontology datasets (for explicit dataset tables & mixed-source validation)
  if (snapshot.datasets && typeof snapshot.datasets === 'object') {
    for (const [dsName, dsRows] of Object.entries(snapshot.datasets)) {
      if (!Array.isArray(dsRows)) continue;
      assertSafeKey(dsName, 'dataset');
      addTable(dsName, dsRows, { tableKind: 'dataset' });
    }
  }

  // Materialize declared join mappings with strict total row bound & dual-side provenance
  let totalJoinedRows = 0;
  for (const j of snapshot.joinMappings) {
    const leftRows = tables.get(j.leftType.toLowerCase())?.rows ?? [];
    const rightRows = tables.get(j.rightType.toLowerCase())?.rows ?? [];
    const lk = j.leftKey.replace(/[./-]/g, '_');
    const rk = j.rightKey.replace(/[./-]/g, '_');
    const rightIndex = new Map();
    for (const r of rightRows) {
      const val = r[rk];
      if (val === undefined || val === null) continue;
      const key = String(val);
      const bucket = rightIndex.get(key) ?? [];
      bucket.push(r);
      rightIndex.set(key, bucket);
    }
    const joined = [];
    for (const l of leftRows) {
      const lProv = l[ROW_PROVENANCE] ?? { sources: [null], jurisdictions: [null] };
      const lval = l[lk];
      const matches = lval !== undefined && lval !== null ? (rightIndex.get(String(lval)) ?? []) : [];
      if (matches.length === 0) {
        if (j.kind === 'left') {
          totalJoinedRows += 1;
          if (totalJoinedRows > maxJoinedRows) bad('limit-exceeded', `maxJoinedRows (${maxJoinedRows})`);
          const row = {};
          for (const [k, v] of Object.entries(l)) row[`${j.leftType}_${k}`] = v;
          joined.push(attachProvenance(row, [...lProv.sources], [...lProv.jurisdictions]));
        }
      } else {
        for (const r of matches) {
          totalJoinedRows += 1;
          if (totalJoinedRows > maxJoinedRows) bad('limit-exceeded', `maxJoinedRows (${maxJoinedRows})`);
          const rProv = r[ROW_PROVENANCE] ?? { sources: [null], jurisdictions: [null] };
          const row = {};
          for (const [k, v] of Object.entries(l)) row[`${j.leftType}_${k}`] = v;
          for (const [k, v] of Object.entries(r)) row[`${j.rightType}_${k}`] = v;
          joined.push(attachProvenance(
            row,
            [...lProv.sources, ...rProv.sources],
            [...lProv.jurisdictions, ...rProv.jurisdictions],
          ));
        }
      }
    }
    const joinColMap = buildColumnMap(joined);
    if (!tables.has(j.name.toLowerCase())) addTable(j.name, joined, { columnMap: joinColMap, tableKind: 'dataset' });
    const normalizedJoin = j.name.replace(/[./-]/g, '_');
    if (normalizedJoin !== j.name && !tables.has(normalizedJoin.toLowerCase())) {
      addTable(normalizedJoin, joined, { columnMap: joinColMap, tableKind: 'dataset' });
    }
  }

  return tables;
}

/** Apply an overlay to facts and schema before projecting derived values or tables. */
export function applyOntologyOverlay(snapshot, overlay) {
  if (!overlay || typeof overlay !== 'object') return snapshot;
  const source = lazySource(snapshot);
  // Each edit acts independently on every matching row. Remember where
  // created rows enter the sequence so earlier deletes cannot touch them.
  const created: { fact: Record<string, unknown>; start: number }[] = [];
  const changes: {
    typeId: string; pkCol: string | null; targetPk: unknown; targetId: unknown;
    fields?: [string, unknown][];
  }[] = [];
  const targets = new Map<string, { pkCol: string | null; keys: Set<string> }>();
  const registry = snapshot.registry;

  const findTypeDef = (objectType) => {
    const low = String(objectType ?? '').toLowerCase();
    for (const t of registry.objectTypes) {
      if (t.id.toLowerCase() === low || (t.rid && t.rid.toLowerCase() === low)) return t;
    }
    return null;
  };

  const matchFact = (fact, typeId, pkCol, targetPk, targetId) => {
    if (fact['ontology/type'] !== typeId) return false;
    if (targetPk !== undefined && targetPk !== null) {
      return String(pkCol && fact[pkCol] != null ? fact[pkCol] : fact.id) === String(targetPk);
    }
    if (targetId !== undefined && targetId !== null && String(fact.id) === String(targetId)) return true;
    return false;
  };

  const defaultConnectorFor = (typeId) => {
    for (const c of registry.connectors) {
      if (c.objectType === typeId) return c.id;
    }
    return null;
  };

  const normalizedEdits = [];
  if (Array.isArray(overlay.edits)) {
    for (const e of overlay.edits) normalizedEdits.push(e);
  }
  if (Array.isArray(overlay.creates)) {
    for (const c of overlay.creates) normalizedEdits.push({ type: 'create', ...c });
  }
  if (Array.isArray(overlay.modifies)) {
    for (const m of overlay.modifies) normalizedEdits.push({ type: 'modify', ...m });
  }
  if (Array.isArray(overlay.deletes)) {
    for (const d of overlay.deletes) normalizedEdits.push({ type: 'delete', ...d });
  }

  let synthCounter = 0;
  for (const edit of normalizedEdits) {
    if (!edit || typeof edit !== 'object') continue;
    const rawKind = String(edit.type ?? '').toLowerCase();
    const tDef = findTypeDef(edit.objectType ?? edit['ontology/type']);
    const typeId = tDef ? tDef.id : normalizeKeyword(edit.objectType ?? edit['ontology/type']);
    if (!typeId) continue;
    const pkCol = Array.isArray(tDef?.key) && tDef.key.length === 1 ? tDef.key[0] : null;

    if (rawKind === 'create' || rawKind === 'addobject' || rawKind === 'add') {
      const props = edit.properties ?? edit.values ?? edit.row ?? edit;
      const clean = {};
      for (const [k, v] of Object.entries(props)) {
        if (props === edit && ['type', 'objectType', 'properties', 'values', 'row', 'primaryKey'].includes(k)) continue;
        assertSafeKey(k, 'overlay.create');
        if (v !== undefined) clean[k] = v;
      }
      if (edit.primaryKey !== undefined && pkCol && clean[pkCol] === undefined) {
        clean[pkCol] = edit.primaryKey;
      }
      const idVal = clean.id ?? edit.id ?? (pkCol && clean[pkCol] !== undefined ? String(clean[pkCol]) : `overlay-${++synthCounter}`);
      const connId = normalizeKeyword(clean.connectorId ?? clean['ontology/source']) ?? defaultConnectorFor(typeId) ?? 'overlay';
      delete clean.connectorId;
      created.push({ start: changes.length, fact: {
        ...clean,
        id: pkCol === 'id' ? idVal : String(idVal),
        'ontology/type': typeId,
        'ontology/source': connId,
      } });
      continue;
    }
    const modify = rawKind === 'modify' || rawKind === 'modifyobject' || rawKind === 'update';
    if (!modify && rawKind !== 'delete' && rawKind !== 'deleteobject' && rawKind !== 'remove') continue;
    const props = edit.properties ?? edit.values ?? {};
    const targetPk = modify ? edit.primaryKey ?? (pkCol ? props[pkCol] : undefined) : edit.primaryKey;
    const targetId = edit.id;
    if (targetPk == null && targetId == null) continue;
    const target = targets.get(typeId) ?? { pkCol, keys: new Set<string>() };
    target.keys.add(String(targetPk ?? targetId));
    targets.set(typeId, target);
    const fields = modify ? Object.entries(props) : undefined;
    if (fields) for (const [key] of fields) assertSafeKey(key, 'overlay.modify');
    changes.push({ typeId, pkCol, targetPk, targetId, fields });
  }

  function replay(entry: ReplayRow, start: number): ReplayRow | undefined {
    const { fact } = entry;
    const target = targets.get(fact['ontology/type']);
    // Fast rejection only. After the first match the identity can change,
    // so compare subsequent edits against the updated row in input order.
    if (!target || (!target.keys.has(String(fact.id))
      && !(target.pkCol && target.keys.has(String(fact[target.pkCol]))))) return entry;
    let row = fact;
    for (let i = start; i < changes.length; i++) {
      const { typeId, pkCol, targetPk, targetId, fields } = changes[i];
      if (!matchFact(row, typeId, pkCol, targetPk, targetId)) continue;
      if (!fields) return undefined;
      if (row === fact) row = { ...fact };
      for (const [key, value] of fields) if (value !== undefined) row[key] = value;
    }
    // A modified row no longer corresponds to the original stored columns.
    return row === fact ? entry : { fact: row };
  }

  function* rows(): Generator<ReplayRow> {
    if (source) {
      for (const entry of source.rows()) {
        const result = replay(entry, 0);
        if (result) yield result;
      }
    } else {
      for (const fact of snapshot.facts) {
        const result = replay({ fact: { ...fact } }, 0);
        if (result) yield result;
      }
    }
    for (const { fact, start } of created) {
      const result = replay({ fact: { ...fact } }, start);
      if (result) yield result;
    }
  }

  let overlaidRegistry = registry;
  if (Array.isArray(overlay.relations) && overlay.relations.length > 0) {
    overlaidRegistry = {
      ...registry,
      relations: [...(registry.relations ?? []), ...overlay.relations.map((r) => normalizeRelation(r))],
    };
  }

  const materialize = () => Array.from(rows(), entry => entry.fact);
  if (!source) return { ...snapshot, registry: overlaidRegistry, facts: materialize() };

  // Do not invoke the original facts and RDF getters just to copy metadata.
  const { facts: _facts, registry: _registry, quads, ...metadata } = Object.getOwnPropertyDescriptors(snapshot);
  const result = Object.defineProperties({ registry: overlaidRegistry }, metadata);
  if (quads.get) defineLazyValue(result, 'quads', quads.get);
  else Object.defineProperty(result, 'quads', quads);
  defineLazyFacts(result, materialize, rows, source.bind);
  return result;
}

/** Project a branch or scenario overlay without mutating the original snapshot. */
export function applyOverlayToTables(
  snapshot,
  overlay,
  { maxJoinedRows = DEFAULT_LIMITS.maxJoinedRows, derivedEvaluator = registeredDerivedEvaluator } = {},
) {
  const overlaid = applyOntologyOverlay(snapshot, overlay);
  if (overlaid === snapshot) return snapshot.tables;
  const source = lazySource(overlaid);
  if (!source) return projectTables(overlaid, { maxJoinedRows, derivedEvaluator });
  let current: ReplayRow;
  return projectVerifiedTables(overlaid, { maxJoinedRows, derivedEvaluator, deferQuadRows: true }, {
    scan(append) {
      for (current of source.rows()) append(current.fact);
    },
    bind(row, column, key) {
      // Deletes shift result indices. Use the position from the verified
      // source, never the position in the projected table.
      if (current.position !== undefined) source.bind(row, column, key, current.position);
      else Reflect.set(row, column, current.fact[key]);
    },
  });
}

const BRANCH_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/;
const BRANCH_RID = /^ri\.branch\.[a-zA-Z0-9_-]*\.branch\.[a-zA-Z0-9_-]+$/;
const BRANCH_FIELDS = new Set(['rid', 'edits', 'creates', 'modifies', 'deletes', 'relations']);

/** Resolve an exact branch name or a branch's declared Foundry RID. */
export function findOntologyBranch(branches, identifier) {
  if (!branches || !identifier) return undefined;
  if (Object.hasOwn(branches, identifier)) return branches[identifier];
  return Object.values(branches).find(branch => branch?.rid === identifier);
}

export function firstOntologyFallbackBranch(branches, fallbackBranchIds) {
  if (!Array.isArray(fallbackBranchIds)) return undefined;
  return fallbackBranchIds.find(branch => branch === 'main' || branch === 'master' || findOntologyBranch(branches, branch));
}

function branchObject(value, context) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad('invalid-branch-overlay', context);
  return value;
}

function branchEdits(value, context) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) bad('invalid-branch-overlay', context);
  return value;
}

function branchIdentity(value) {
  return typeof value === 'string' && value.length > 0
    || typeof value === 'number' && Number.isFinite(value)
    || typeof value === 'boolean';
}

function normalizeBranchEdit(raw, defaultKind, context, registry) {
  const edit = branchObject(raw, context);
  const rawKind = String(edit.type ?? defaultKind ?? '').toLowerCase();
  let type;
  if (['create', 'addobject', 'add'].includes(rawKind)) type = 'create';
  else if (['modify', 'modifyobject', 'update'].includes(rawKind)) type = 'modify';
  else if (['delete', 'deleteobject', 'remove'].includes(rawKind)) type = 'delete';
  if (!type || (defaultKind && type !== defaultKind)) bad('invalid-branch-edit', context);
  const selector = String(edit.objectType ?? edit['ontology/type'] ?? '').toLowerCase();
  const def = registry.objectTypes.find(t => t.id.toLowerCase() === selector || t.rid?.toLowerCase() === selector);
  if (!def) bad('invalid-branch-object-type', context);
  const pk = def.key.length === 1 ? def.key[0] : undefined;
  const target = { type, objectType: def.id };
  if (edit.id !== undefined) {
    if (!branchIdentity(edit.id)) bad('invalid-branch-edit-key', context);
    target.id = edit.id;
  }
  if (edit.primaryKey !== undefined) {
    if (!branchIdentity(edit.primaryKey)) bad('invalid-branch-edit-key', context);
    target.primaryKey = edit.primaryKey;
  }
  if (type === 'delete') {
    if (target.id === undefined && target.primaryKey === undefined) bad('invalid-branch-edit-key', context);
    return target;
  }

  const supplied = edit.properties ?? edit.values ?? (type === 'create' ? edit.row : undefined);
  const props = supplied === undefined && type === 'create'
    ? Object.fromEntries(Object.entries(edit).filter(([key]) => !['type', 'objectType', 'id', 'primaryKey'].includes(key)))
    : branchObject(supplied ?? {}, context);
  const properties = normalizeFactKeys(props);
  for (const key of Object.keys(properties)) {
    if (PROVENANCE_KEYS.has(key) || SYNTHETIC_PROVENANCE_COLUMNS.has(key) || (type === 'modify' && key === 'id')) {
      bad('invalid-branch-edit-property', `${context}.${key}`);
    }
  }
  if (pk && Object.hasOwn(properties, pk)) {
    if (!branchIdentity(properties[pk]) || (target.primaryKey !== undefined && properties[pk] !== target.primaryKey)) {
      bad('invalid-branch-edit-key', context);
    }
    target.primaryKey = properties[pk];
    if (type === 'modify') delete properties[pk];
  }
  if (type === 'create') {
    if (pk === 'id' && target.primaryKey === undefined) target.primaryKey = target.id;
    if (pk && target.primaryKey === undefined) bad('invalid-branch-edit-key', context);
    const connector = properties.connectorId === undefined
      ? registry.connectors.find(c => c.objectType === def.id)
      : registry.connectorsById.get(normalizeKeyword(properties.connectorId));
    if (connector?.objectType !== def.id) bad('invalid-branch-connector', context);
    properties.connectorId = connector.id;
  } else {
    if (Object.hasOwn(properties, 'connectorId') || Object.hasOwn(properties, 'jurisdiction')) {
      bad('invalid-branch-edit-property', context);
    }
    if (target.id === undefined && target.primaryKey === undefined) bad('invalid-branch-edit-key', context);
  }
  return { ...target, properties };
}

function normalizeSnapshotBranches(input, registry, limits) {
  if (input === undefined) return {};
  const entries = Object.entries(branchObject(input, 'branches'));
  if (entries.length > limits.maxBranches) bad('limit-exceeded', `maxBranches (${limits.maxBranches})`);
  let total = 0;
  const account = (count) => {
    total += count;
    if (total > limits.maxBranchEdits) bad('limit-exceeded', `maxBranchEdits (${limits.maxBranchEdits})`);
  };
  const typeIds = new Set(registry.objectTypes.map(t => t.id));
  const identifiers = new Set(entries.map(([name]) => name));
  return Object.fromEntries(entries.map(([name, raw]) => {
    if (!BRANCH_NAME.test(name) || name === 'main' || name === 'master') bad('invalid-branch-name', name);
    assertSafeKey(name, 'branches');
    const overlay = branchObject(raw, name);
    if (Object.keys(overlay).some(key => !BRANCH_FIELDS.has(key))) bad('invalid-branch-overlay', name);
    const { rid } = overlay;
    if (rid !== undefined) {
      if (typeof rid !== 'string' || !BRANCH_NAME.test(rid) || !BRANCH_RID.test(rid)) bad('invalid-branch-rid', name);
      if (rid !== name && identifiers.has(rid)) bad('duplicate-branch-identifier', rid);
      identifiers.add(rid);
    }
    const edits = [];
    for (const [field, kind] of [['edits', null], ['creates', 'create'], ['modifies', 'modify'], ['deletes', 'delete']]) {
      const list = branchEdits(overlay[field], `${name}.${field}`);
      account(list.length);
      list.forEach((edit, i) => edits.push(normalizeBranchEdit(edit, kind, `${name}.${field}[${i}]`, registry)));
    }
    const relations = branchEdits(overlay.relations, `${name}.relations`).map(rel => {
      account(1 + (Array.isArray(rel?.links) ? rel.links.length : 0));
      return normalizeRelation(rel, typeIds);
    });
    return [name, { ...(rid ? { rid } : {}), edits, relations }];
  }));
}

function snapshotBlobBytes(record, remaining, allowBase64, errorCode, label) {
  let bytes = record?.bytes;
  const base64 = record?.contentBase64;
  if (base64 !== undefined) {
    if (!allowBase64 || bytes !== undefined || typeof base64 !== 'string'
        || base64.length > 4 * Math.ceil(remaining / 3)) bad(errorCode, label);
    bytes = Buffer.from(base64, 'base64');
    if (bytes.toString('base64') !== base64) bad(errorCode, label);
  }
  return bytes;
}

function normalizeSnapshotAttachments(input, maxBytes, { allowBase64 = false } = {}) {
  if (!Array.isArray(input)) bad('invalid-attachments', 'attachments must be an array');
  const records = new Map();
  let totalBytes = 0;
  for (const record of input) {
    const { rid, filename, mediaType } = record ?? {};
    const label = typeof rid === 'string' ? rid : 'invalid RID';
    const bytes = snapshotBlobBytes(record, maxBytes - totalBytes, allowBase64, 'invalid-attachment-content', label);
    if (!isAttachmentRid(rid) || records.has(rid)
        || typeof filename !== 'string' || !filename.trim() || filename.length > 255
        || /[\u0000-\u001f\u007f/\\]/.test(filename)
        || !isMediaType(mediaType) || !(bytes instanceof Uint8Array)) {
      bad('invalid-attachment', label);
    }
    totalBytes += bytes.byteLength;
    if (totalBytes > maxBytes) bad('limit-exceeded', `maxBytes (${maxBytes})`);
    records.set(rid, { rid, filename, mediaType, bytes: Uint8Array.from(bytes) });
  }
  return new Map([...records].sort(([a], [b]) => compareCodeUnits(a, b)));
}

function normalizeSnapshotMediaItems(input, maxBytes, { allowBase64 = false } = {}) {
  if (!Array.isArray(input)) bad('invalid-media-items', 'mediaItems must be an array');
  const records = new Map();
  let totalBytes = 0;
  for (const record of input) {
    const {
      mediaSetRid, mediaItemRid, mediaSetViewRids, mediaType, path, metadata,
      viewRid, logicalTimestamp, originallyUploadedFileMimeType, attribution,
    } = record ?? {};
    if (!isMediaRid(mediaSetRid, 'set') || !isMediaRid(mediaItemRid, 'item')) bad('invalid-media-item', 'invalid media RID');
    const key = mediaItemKey(mediaSetRid, mediaItemRid);
    const bytes = snapshotBlobBytes(record, maxBytes - totalBytes, allowBase64, 'invalid-media-content', mediaItemRid);
    if (records.has(key) || !Array.isArray(mediaSetViewRids) || !mediaSetViewRids.length
        || !mediaSetViewRids.every(rid => isMediaRid(rid, 'view')) || new Set(mediaSetViewRids).size !== mediaSetViewRids.length
        || !isMediaType(mediaType) || !(bytes instanceof Uint8Array)) bad('invalid-media-item', mediaItemRid);
    if (path !== undefined && (typeof path !== 'string' || !path.trim() || path.length > 1024 || /[\u0000-\u001f\u007f]/.test(path))) {
      bad('invalid-media-path', mediaItemRid);
    }
    if (metadata !== undefined && (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
        || typeof metadata.type !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(metadata.type)
        || ['sizeBytes', 'sizeBytesLong'].some(key => Object.hasOwn(metadata, key)))) bad('invalid-media-metadata', mediaItemRid);
    const logicalTime = logicalTimestamp === undefined ? undefined : parseInt64(logicalTimestamp);
    if (viewRid !== undefined && !mediaSetViewRids.includes(viewRid)) bad('invalid-media-view', mediaItemRid);
    if (logicalTimestamp !== undefined && (logicalTime === undefined || logicalTime <= 0n)) {
      bad('invalid-media-logical-timestamp', mediaItemRid);
    }
    if (originallyUploadedFileMimeType !== undefined && !isMediaType(originallyUploadedFileMimeType)) {
      bad('invalid-media-original-type', mediaItemRid);
    }
    if (attribution !== undefined && (!isRecord(attribution) || Object.keys(attribution).length !== 2
        || typeof attribution.creatorId !== 'string' || !attribution.creatorId.trim() || attribution.creatorId.length > 256
        || typeof attribution.creationTimestamp !== 'string' || !attribution.creationTimestamp.trim() || attribution.creationTimestamp.length > 128)) {
      bad('invalid-media-attribution', mediaItemRid);
    }
    totalBytes += bytes.byteLength;
    if (totalBytes > maxBytes) bad('limit-exceeded', `maxBytes (${maxBytes})`);
    records.set(key, {
      mediaSetRid, mediaItemRid, mediaSetViewRids: [...mediaSetViewRids].sort(compareCodeUnits), mediaType,
      ...(viewRid === undefined ? {} : { viewRid }),
      ...(logicalTime === undefined ? {} : { logicalTimestamp: String(logicalTime) }),
      ...(originallyUploadedFileMimeType === undefined ? {} : { originallyUploadedFileMimeType }),
      ...(attribution === undefined ? {} : {
        attribution: { creatorId: attribution.creatorId, creationTimestamp: attribution.creationTimestamp },
      }),
      ...(path === undefined ? {} : { path }), ...(metadata === undefined ? {} : { metadata }), bytes: Uint8Array.from(bytes),
    });
  }
  return new Map([...records].sort(([a], [b]) => compareCodeUnits(a, b)));
}

export type DatasetFileChange = { path: string; updatedTime: string; bytes: Uint8Array } | { path: string; deleted: true };

function normalizeDatasetFileChanges(input: unknown, limits, allowBase64 = false): Record<string, DatasetFileChange[]> {
  if (!isRecord(input)) bad('invalid-dataset-file-changes', 'expected a map keyed by Dataset table name');
  let totalBytes = 0;
  let totalChanges = 0;
  return Object.fromEntries(Object.entries(input).map(([table, changes]) => {
    assertSafeKey(table, 'datasetFileChanges');
    if (!table || table.length > 128 || !Array.isArray(changes)) bad('invalid-dataset-file-changes', table);
    totalChanges += changes.length;
    if (totalChanges > limits.maxFacts) bad('limit-exceeded', 'dataset file changes');
    const paths = new Set<string>();
    const files: DatasetFileChange[] = changes.map(change => {
      if (!isRecord(change) || !isDatasetFilePath(change.path) || paths.has(change.path)) {
        bad('invalid-dataset-file-path', table);
      }
      const { path } = change;
      paths.add(path);
      if (change.deleted === true) {
        if (Object.keys(change).some(key => key !== 'path' && key !== 'deleted')) bad('invalid-dataset-file-deletion', path);
        return { path, deleted: true };
      }
      const { updatedTime } = change;
      if (typeof updatedTime !== 'string' || timestampNanos(updatedTime) === undefined
          || Object.keys(change).some(key => !['path', 'updatedTime', 'bytes', 'contentBase64'].includes(key))) {
        bad('invalid-dataset-file-metadata', path);
      }
      const bytes = snapshotBlobBytes(change, limits.maxBytes - totalBytes, allowBase64, 'invalid-dataset-file-bytes', path);
      if (!(bytes instanceof Uint8Array)) bad('invalid-dataset-file-bytes', path);
      totalBytes += bytes.byteLength;
      if (totalBytes > limits.maxBytes) bad('limit-exceeded', 'dataset file bytes');
      return { path, updatedTime, bytes: Uint8Array.from(bytes) };
    });
    return [table, files.sort((left, right) => compareCodeUnits(left.path, right.path))];
  }));
}

function normalizeSnapshotSqlFunctions(input) {
  const isList = Array.isArray(input);
  if (!isList && !isRecord(input)) bad('invalid-sql-functions', 'sqlFunctions must be an array or an object');
  const versions = new Set();
  const entries = Object.entries(input).map(([key, definition]) => {
    assertSafeKey(key, 'sqlFunctions');
    if (!isRecord(definition)) bad('invalid-sql-function', key);
    const { sql, version, rid, description, publishedAt, parameters, output, typeReferences } = definition;
    const apiName = typeof definition.apiName === 'string' ? definition.apiName.trim() : '';
    if (!/^[A-Za-z_][A-Za-z0-9_-]{0,127}$/.test(apiName) || typeof sql !== 'string' || !sql.trim()) {
      bad('invalid-sql-function', key);
    }
    assertSafeKey(apiName, 'sqlFunctions.apiName');
    if ((version !== undefined && (typeof version !== 'string' || !version.trim()))
        || (rid !== undefined && (typeof rid !== 'string' || !rid.trim()))
        || (description !== undefined && typeof description !== 'string')
        || (publishedAt !== undefined && typeof publishedAt !== 'string')
        || [parameters, output, typeReferences].some(value => value !== undefined && !isRecord(value))) {
      bad('invalid-sql-function', apiName);
    }
    const identity = JSON.stringify([apiName, version ?? '1.0.0']);
    if (versions.has(identity)) bad('duplicate-sql-function-version', identity);
    versions.add(identity);
    return [key, { ...definition, apiName }];
  });
  return isList ? entries.map(([, definition]) => definition) : Object.fromEntries(entries);
}

function normalizeSnapshotTimeSeries(input, maxPoints) {
  if (!Array.isArray(input) || input.length > maxPoints) bad('invalid-time-series', 'timeSeries must be a bounded array');
  const series = new Map();
  let count = 0;
  for (const item of input) {
    const { id, kind, integrationRid, points } = item ?? {};
    if (!isSeriesId(id) || series.has(id) || !Array.isArray(points) || !['numeric', 'string', 'sensor', 'geo'].includes(kind)
        || (kind === 'geo' ? !isSeriesId(integrationRid) : integrationRid !== undefined)) {
      bad('invalid-time-series', typeof id === 'string' ? id : 'invalid series ID');
    }
    count += points.length;
    if (count > maxPoints) bad('limit-exceeded', `maxQuads (${maxPoints})`);
    const ordered = Array.from(points, point => {
      const instant = isRecord(point) ? timestampNanos(point.time) : undefined;
      const extra = kind === 'geo' && isRecord(point) && Object.hasOwn(point, 'properties');
      if (instant === undefined || Object.keys(point).length !== (extra ? 3 : 2) || !isSeriesValue(kind, point.value)
          || (extra && (!isRecord(point.properties) || Object.keys(point.properties).some(key =>
            !isSeriesId(key) || key === 'time' || key === 'position')))) {
        bad('invalid-time-series-point', id);
      }
      return { instant, point: { time: point.time, value: point.value, ...(extra ? { properties: point.properties } : {}) } };
    }).sort((a, b) => a.instant < b.instant ? -1 : a.instant > b.instant ? 1 : 0);
    for (let i = 1; i < ordered.length; i++) {
      if (ordered[i - 1].instant === ordered[i].instant) bad('duplicate-time-series-point', id);
    }
    series.set(id, { id, kind, ...(kind === 'geo' ? { integrationRid } : {}), points: ordered.map(({ point }) => point) });
  }
  return new Map([...series].sort(([a], [b]) => compareCodeUnits(a, b)));
}

function verifySnapshotPropertyReferences(registry, facts, branches, attachments, mediaItems, timeSeries) {
  const checks = new Map<string, (row: any) => void>();
  for (const type of registry.objectTypes) {
    const fields = Object.entries(type.attributes).flatMap(([name, rawType]) => {
      const parsed = parseOntologyType(rawType);
      if (parsed.type === 'mediaReference') return [[name, 'mediaReference']];
      if (parsed.type === 'cipherText') return [[name, 'cipherText']];
      if (isTimeSeriesProperty(parsed.type)) return [[name, parsed.type]];
      const cardinality = attachmentCardinality(parsed);
      return cardinality ? [[name, cardinality]] : [];
    });
    if (!fields.length) continue;
    for (const [name, kind] of fields) {
      if (type.key.includes(name)) {
        const label = kind === 'mediaReference' ? 'media' : kind === 'cipherText' ? 'ciphertext' : isTimeSeriesProperty(kind) ? 'time-series' : 'attachment';
        bad(`invalid-${label}-key`, type.id);
      }
    }
    checks.set(type.id, row => {
      for (const [name, cardinality] of fields) {
        if (cardinality === 'mediaReference') {
          if (row[name] != null && !referencedMediaItem(row[name], mediaItems)) {
            bad('invalid-media-reference', `${type.id}.${name}`);
          }
          continue;
        }
        if (cardinality === 'cipherText') {
          if (row[name] != null && !cipherChannel(row[name])) bad('invalid-ciphertext', `${type.id}.${name}`);
          continue;
        }
        if (isTimeSeriesProperty(cardinality)) {
          if (row[name] != null && !seriesForProperty(cardinality, row[name], timeSeries)) {
            bad('invalid-time-series-reference', `${type.id}.${name}`);
          }
          continue;
        }
        const refs = attachmentReferences(cardinality, row[name]);
        if (!refs || refs.some(({ rid }) => !attachments?.has(rid))) {
          bad('invalid-attachment-reference', `${type.id}.${name}`);
        }
      }
    });
  }
  const check = (fact: any) => checks.get(fact['ontology/type'])?.(fact);
  if (checks.size) {
    for (const fact of facts) check(fact);
    for (const branch of Object.values(branches ?? {})) {
      for (const edit of branch.edits) {
        if (edit.properties) checks.get(edit.objectType)?.(edit.properties);
      }
    }
  }
  return check;
}

// Dataset rows and file changes continue to use maxFacts independently.
export function checkOntologyFacts(count: number, limits: { maxFacts: number; maxOntologyFacts?: number }, budget?: PayloadBudget) {
  const maximum = budget?.maxOntologyFacts ?? limits.maxOntologyFacts ?? limits.maxFacts;
  if (count > maximum) bad('limit-exceeded', `maxFacts (${maximum})`);
}

function encodeBlock(payload) {
  const bytes = encodeDagCbor(toDagCborSafe(payload));
  const cid = cidFor(bytes, CODEC_DAG_CBOR);
  return { cid, bytes };
}

// Keep the existing CID whenever the original source section fits. The
// writer threshold is independent of any tighter caller admission limits.
function encodeFactsBlock(facts: object[], budget: PayloadBudget, overhead: number) {
  const doc = { schema: ONTOLOGY_FACTS_SCHEMA, version: 1, facts };
  if (!budget.packed) return { block: encodeBlock(doc), packed: undefined };
  const policy = budget.factFrames;
  return encodeFrames(doc, facts, budget, 'facts',
    policy ? policy.thresholdBytes - overhead : Infinity, false, policy?.maxBytes ?? sectionLimit(budget));
}

function defineLazyValue(target: object, name: string, load: () => unknown) {
  Object.defineProperty(target, name, {
    enumerable: true, configurable: true,
    get() {
      const value = load();
      Object.defineProperty(target, name, { value, enumerable: true, configurable: true, writable: true });
      return value;
    },
  });
}

function defineLazyCarBytes<T extends object>(
  target: T, rootCid: string, blockList: { cid: string; bytes: Uint8Array }[],
): asserts target is T & { readonly carBytes: Uint8Array } {
  let cached: Uint8Array | null = null;
  Object.defineProperty(target, 'carBytes', {
    enumerable: true,
    configurable: false,
    get() {
      if (!cached) cached = encodeCarV1([rootCid], blockList);
      return cached;
    },
  });
}

/**
 * Build a canonical multi-block DAG-CBOR IPLD ontology snapshot with tag-42 CID links.
 */
export function buildOntologySnapshot(input = {}, opts = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    bad('invalid-snapshot-input', 'snapshot build input must be an object');
  }
  if (input.id !== undefined && typeof input.id !== 'string') bad('invalid-snapshot-input', 'id must be a string');
  if (input.baseIri !== undefined && typeof input.baseIri !== 'string') bad('invalid-snapshot-input', 'baseIri must be a string');
  if (input.objectTypes !== undefined && !Array.isArray(input.objectTypes)) bad('invalid-object-types', 'objectTypes must be an array');
  if (input.connectors !== undefined && !Array.isArray(input.connectors)) bad('invalid-connectors', 'connectors must be an array');
  if (input.facts !== undefined && !Array.isArray(input.facts)) bad('invalid-facts', 'facts must be an array');
  if (input.quads !== undefined && !Array.isArray(input.quads)) bad('invalid-quads', 'quads must be an array');
  if (input.joinMappings !== undefined && !Array.isArray(input.joinMappings)) bad('invalid-join-mappings', 'joinMappings must be an array');
  if (input.pinnedContexts !== undefined && (input.pinnedContexts === null || typeof input.pinnedContexts !== 'object' || Array.isArray(input.pinnedContexts))) {
    bad('invalid-pinned-contexts', 'pinnedContexts must be an object');
  }
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : 'default';
  const baseIri = typeof input.baseIri === 'string' && input.baseIri.trim() ? input.baseIri.trim() : DEFAULT_BASE_IRI;

  const registry = createRegistry({
    objectTypes: input.objectTypes ?? [],
    connectors: input.connectors ?? [],
    relations: input.relations ?? [],
    interfaces: input.interfaces ?? [],
    sharedPropertyTypes: Reflect.get(input, 'sharedPropertyTypes'),
    actionTypes: input.actionTypes,
    includeDefaults: input.includeDefaults !== false,
  });
  if (registry.objectTypes.length > limits.maxObjectTypes) bad('limit-exceeded', 'maxObjectTypes');
  if (registry.connectors.length > limits.maxConnectors) bad('limit-exceeded', 'maxConnectors');

  const rawFacts = Array.isArray(input.facts) ? input.facts : [];
  const budget = snapshotPayloadBudget(limits, input);
  checkOntologyFacts(rawFacts.length, limits, budget);

  const normalizedFacts = [];
  const factQuads = [];
  for (let i = 0; i < rawFacts.length; i++) {
    const raw = normalizeFactKeys(rawFacts[i]);
    const connectorId = normalizeKeyword(raw.connectorId ?? raw['ontology/source']);
    if (!connectorId) bad('missing-connector-provenance', `fact[${i}] requires connectorId or ontology/source`);
    const factCopy = { ...raw };
    delete factCopy.connectorId;
    const isAutoId = factCopy.id === undefined || factCopy.id === null || String(factCopy.id).trim() === '';
    if (isAutoId) {
      factCopy.id = `fact-${i + 1}`;
    } else {
      factCopy.id = String(factCopy.id);
    }
    const tagged = tagFact(connectorId, factCopy, {
      registry,
      fetchedAt: factCopy['ontology/fetched-at'],
      confidence: factCopy['ontology/confidence'],
    });
    if (isAutoId) {
      Object.defineProperty(tagged, ROW_AUTO_ID, { value: true, enumerable: false, configurable: false, writable: false });
    }
    if (raw['ontology/type'] !== undefined && normalizeKeyword(raw['ontology/type']) !== tagged['ontology/type']) {
      bad('ontology-type-mismatch', `fact[${i}] declared ${raw['ontology/type']} but connector ${connectorId} produces ${tagged['ontology/type']}`);
    }
    if (!taggedConforms(registry, connectorId, tagged)) {
      bad('fact-does-not-conform', `fact[${i}] (${tagged.id}) does not conform to objectType "${tagged['ontology/type']}"`);
    }
    normalizedFacts.push(tagged);
    if (!budget.packed) for (const quad of factToQuads(tagged, { baseIri })) factQuads.push(quad);
  }

  const explicitQuads = [];
  if (Array.isArray(input.quads)) {
    for (const q of input.quads) explicitQuads.push(normalizeQuad(q));
  }
  const jsonLdDocs = input.jsonLd === undefined ? [] : (Array.isArray(input.jsonLd) ? input.jsonLd : [input.jsonLd]);
  for (const doc of jsonLdDocs) {
    const ingested = ingestJsonLd(doc, { pinnedContexts: input.pinnedContexts ?? {}, maxQuads: budget.maxQuads });
    for (const quad of ingested) explicitQuads.push(quad);
  }

  const allQuads = budget.packed
    ? orderedQuadSource(normalizedFacts, explicitQuads, baseIri, budget.maxQuads)
    : dedupeAndSortQuads(explicitQuads.length ? [...factQuads, ...explicitQuads] : factQuads);
  normalizedFacts.sort((a, b) => {
    const t = compareCodeUnits(a['ontology/type'], b['ontology/type']);
    return t !== 0 ? t : compareCodeUnits(a.id, b.id);
  });
  if (allQuads.length > budget.maxQuads) bad('limit-exceeded', `maxQuads (${budget.maxQuads})`);

  const rawJoins = Array.isArray(input.joinMappings) ? input.joinMappings : [];
  if (rawJoins.length > limits.maxJoins) bad('limit-exceeded', `maxJoins (${limits.maxJoins})`);
  const typeIds = new Set(registry.objectTypes.map((t) => t.id));
  const joinMappings = rawJoins
    .map((j) => normalizeJoinMapping(j, typeIds))
    .sort((a, b) => compareCodeUnits(a.name, b.name));

  let parentBasisCid = null;
  if (input.basisCid !== undefined && input.basisCid !== null) {
    const p = parseCid(input.basisCid);
    if (!p || p.version !== 1 || p.codec !== CODEC_DAG_CBOR || p.hashCode !== SHA2_256) {
      bad('invalid-basis-cid', String(input.basisCid));
    }
    parentBasisCid = input.basisCid;
  }

  const registryPayload = {
    schema: ONTOLOGY_REGISTRY_SCHEMA,
    version: 1,
    objectTypes: registry.objectTypes,
    connectors: registry.connectors,
  };
  if (registry.relations.length > 0) registryPayload.relations = registry.relations;
  if (registry.interfaces.length > 0) registryPayload.interfaces = registry.interfaces;
  if (registry.sharedPropertyTypes) Object.assign(registryPayload, { sharedPropertyTypes: registry.sharedPropertyTypes });
  if (registry.actionTypes) registryPayload.actionTypes = registry.actionTypes;
  const registryBlock = encodeBlock(registryPayload);
  const joinsBlock = encodeBlock({
    schema: ONTOLOGY_JOINS_SCHEMA,
    version: 1,
    joinMappings,
  });
  const branches = normalizeSnapshotBranches(input.branches, registry, limits);
  const branchesBlock = Object.keys(branches).length
    ? encodeBlock({ schema: ONTOLOGY_BRANCHES_SCHEMA, version: 1, branches })
    : null;
  const attachments = normalizeSnapshotAttachments(input.attachments === undefined ? [] : input.attachments,
    limits.maxBytes, { allowBase64: true });
  const mediaItems = normalizeSnapshotMediaItems(input.mediaItems === undefined ? [] : input.mediaItems,
    limits.maxBytes, { allowBase64: true });
  const timeSeries = normalizeSnapshotTimeSeries(input.timeSeries === undefined ? [] : input.timeSeries, limits.maxQuads);
  verifySnapshotPropertyReferences(registry, normalizedFacts, branches, attachments, mediaItems, timeSeries);
  const attachmentsBlock = attachments.size
    ? encodeBlock({ schema: ONTOLOGY_ATTACHMENTS_SCHEMA, version: 1, attachments: [...attachments.values()] }) : null;
  const mediaBlock = mediaItems.size
    ? encodeBlock({ schema: ONTOLOGY_MEDIA_SCHEMA, version: 1, items: [...mediaItems.values()] }) : null;
  const timeSeriesBlock = timeSeries.size
    ? encodeBlock({ schema: ONTOLOGY_TIME_SERIES_SCHEMA, version: 1, series: [...timeSeries.values()] }) : null;
  const sqlFunctions = input.sqlFunctions === undefined ? undefined : normalizeSnapshotSqlFunctions(input.sqlFunctions);
  const sqlFunctionsBlock = sqlFunctions && Object.keys(sqlFunctions).length
    ? encodeBlock({ schema: ONTOLOGY_SQL_FUNCTIONS_SCHEMA, version: 1, functions: sqlFunctions }) : null;

  const datasetTables = input.datasetTables === undefined ? undefined : normalizeDatasetTables(input.datasetTables, limits.maxFacts, bad);
  const datasetTablesBlock = datasetTables && Object.keys(datasetTables).length
    ? encodeBlock({ schema: ONTOLOGY_DATASET_TABLES_SCHEMA, version: 1, tables: datasetTables }) : null;

  const datasetFileChanges = input.datasetFileChanges === undefined
    ? undefined : normalizeDatasetFileChanges(input.datasetFileChanges, limits, true);
  const datasetFilesBlock = datasetFileChanges && Object.keys(datasetFileChanges).length
    ? encodeBlock({ schema: ONTOLOGY_DATASET_FILES_SCHEMA, version: 1, changes: datasetFileChanges }) : null;

  const stats = {
    objectTypes: registry.objectTypes.length,
    connectors: registry.connectors.length,
    facts: normalizedFacts.length,
    quads: allQuads.length,
    joins: joinMappings.length,
  };

  const rootPayload = {
    schema: ONTOLOGY_SNAPSHOT_SCHEMA,
    version: 1,
    id,
    baseIri,
    registry: { cid: cidToBytes(registryBlock.cid) },
    // All DAG-CBOR child CIDs have the same width. Replace these after sizing.
    facts: { cid: cidToBytes(registryBlock.cid) },
    quads: { cid: cidToBytes(registryBlock.cid) },
    joins: { cid: cidToBytes(joinsBlock.cid) },
    stats,
  };
  if (input.createdAt !== undefined && input.createdAt !== null) {
    rootPayload.createdAt = String(input.createdAt);
  }
  if (parentBasisCid) {
    rootPayload.parentBasis = { cid: cidToBytes(parentBasisCid) };
  }

  if (branchesBlock) rootPayload.branches = { cid: cidToBytes(branchesBlock.cid) };
  if (attachmentsBlock) rootPayload.attachments = { cid: cidToBytes(attachmentsBlock.cid) };
  if (mediaBlock) rootPayload.mediaItems = { cid: cidToBytes(mediaBlock.cid) };
  if (timeSeriesBlock) rootPayload.timeSeries = { cid: cidToBytes(timeSeriesBlock.cid) };
  if (sqlFunctionsBlock) rootPayload.sqlFunctions = { cid: cidToBytes(sqlFunctionsBlock.cid) };
  if (datasetTablesBlock) rootPayload.datasetTables = { cid: cidToBytes(datasetTablesBlock.cid) };
  if (datasetFilesBlock) rootPayload.datasetFileChanges = { cid: cidToBytes(datasetFilesBlock.cid) };
  const blockListRaw = [joinsBlock];
  if (branchesBlock) blockListRaw.push(branchesBlock);
  if (attachmentsBlock) blockListRaw.push(attachmentsBlock);
  if (mediaBlock) blockListRaw.push(mediaBlock);
  if (timeSeriesBlock) blockListRaw.push(timeSeriesBlock);
  if (sqlFunctionsBlock) blockListRaw.push(sqlFunctionsBlock);
  if (datasetTablesBlock) blockListRaw.push(datasetTablesBlock);
  if (datasetFilesBlock) blockListRaw.push(datasetFilesBlock);
  const overhead = registryBlock.bytes.length + encodeBlock(rootPayload).bytes.length
    + blockListRaw.reduce((sum, block) => sum + block.bytes.length, 0);
  const { block: factsBlock, packed: packedFacts } = encodeFactsBlock(normalizedFacts, budget, overhead);
  rootPayload.facts = { cid: cidToBytes(factsBlock.cid) };
  const fixed = overhead + factsBlock.bytes.length;
  // Keep the old raw-to-packed threshold and therefore existing CIDs.
  // Final accounting below uses distinct CIDs, not the size estimate.
  const { block: quadsBlock, packedRdf } = encodeQuadBlock(allQuads, budget, sectionLimit(budget) - fixed);
  rootPayload.quads = { cid: cidToBytes(quadsBlock.cid) };
  const rootBlock = encodeBlock(rootPayload);
  blockListRaw.unshift(rootBlock, registryBlock, factsBlock, quadsBlock);
  const blocks = new Map();
  let totalBytes = 0;
  for (const b of blockListRaw) {
    if (!blocks.has(b.cid)) {
      blocks.set(b.cid, b.bytes);
      totalBytes += b.bytes.length;
    }
  }
  if (blocks.size > limits.maxBlocks) bad('limit-exceeded', `maxBlocks (${limits.maxBlocks})`);
  checkSnapshotStorage(budget, totalBytes, packedRdf ? quadsBlock.bytes.length : 0);
  checkSnapshotBudget(budget, totalBytes, allQuads.length, packedRdf, packedFacts);

  const blockList = [...blocks.entries()].map(([cid, bytes]) => ({ cid, bytes }));
  const snapshot = {
    schema: ONTOLOGY_SNAPSHOT_SCHEMA,
    version: 1,
    id,
    baseIri,
    createdAt: rootPayload.createdAt ?? null,
    parentBasisCid,
    basisCid: rootBlock.cid,
    rootCid: rootBlock.cid,
    blockCids: {
      root: rootBlock.cid,
      registry: registryBlock.cid,
      facts: factsBlock.cid,
      quads: quadsBlock.cid,
      joins: joinsBlock.cid,
      ...(branchesBlock ? { branches: branchesBlock.cid } : {}),
      ...(attachmentsBlock ? { attachments: attachmentsBlock.cid } : {}),
      ...(mediaBlock ? { mediaItems: mediaBlock.cid } : {}),
      ...(timeSeriesBlock ? { timeSeries: timeSeriesBlock.cid } : {}),
      ...(sqlFunctionsBlock ? { sqlFunctions: sqlFunctionsBlock.cid } : {}),
      ...(datasetTablesBlock ? { datasetTables: datasetTablesBlock.cid } : {}),
      ...(datasetFilesBlock ? { datasetFileChanges: datasetFilesBlock.cid } : {}),
    },
    blocks,
    blockList,
    registry,
    facts: normalizedFacts,
    quads: Array.isArray(allQuads) ? allQuads : [],
    joinMappings,
    ...(branchesBlock ? { branches } : {}),
    ...(attachmentsBlock ? { attachments } : {}),
    ...(mediaBlock ? { mediaItems } : {}),
    ...(timeSeriesBlock ? { timeSeries } : {}),
    ...(input.datasets && typeof input.datasets === 'object' ? { datasets: { ...input.datasets } } : {}),
    ...(sqlFunctionsBlock ? { sqlFunctions } : {}),
    ...(datasetTablesBlock ? { datasetTables } : {}),
    ...(datasetFilesBlock ? { datasetFileChanges } : {}),
    stats,
    ...(packedRdf ? { packedRdf } : {}),
    ...(packedFacts ? { packedFacts } : {}),
  };
  defineLazyCarBytes(snapshot, rootBlock.cid, blockList);
  const deferQuadRows = !Array.isArray(allQuads);
  if (deferQuadRows) deferQuadBlock(snapshot, quadsBlock.cid, quadsBlock.bytes, budget);
  return Object.assign(snapshot, { tables: projectTables(snapshot, { maxJoinedRows: limits.maxJoinedRows, deferQuadRows }) });
}

export function extractLinkCid(val, fieldName, { requireDagCbor = true } = {}) {
  if (!val || typeof val !== 'object' || !(val.cid instanceof Uint8Array)) {
    bad('missing-cid-link', fieldName);
  }
  const cid = cidFromBytes(val.cid);
  if (!cid) return bad('invalid-cid-link', fieldName);
  const parsed = parseCid(cid);
  if (!parsed || parsed.version !== 1 || parsed.hashCode !== SHA2_256) {
    bad('invalid-cid-link', fieldName);
  }
  if (requireDagCbor && parsed.codec !== CODEC_DAG_CBOR) {
    bad('invalid-cid-link-codec', `${fieldName} must link to a dag-cbor CIDv1`);
  }
  return cid;
}

export function ontologySnapshotRootLinks(root) {
  const requireDagCbor = { requireDagCbor: true };
  const children: Record<string, string> = {
    registry: extractLinkCid(root.registry, 'registry', requireDagCbor),
    facts: extractLinkCid(root.facts, 'facts', requireDagCbor),
    quads: extractLinkCid(root.quads, 'quads', requireDagCbor),
    joins: extractLinkCid(root.joins, 'joins', requireDagCbor),
  };
  if (Object.hasOwn(root, 'branches')) children.branches = extractLinkCid(root.branches, 'branches', requireDagCbor);
  if (Object.hasOwn(root, 'attachments')) children.attachments = extractLinkCid(root.attachments, 'attachments', requireDagCbor);
  if (Object.hasOwn(root, 'mediaItems')) children.mediaItems = extractLinkCid(root.mediaItems, 'mediaItems', requireDagCbor);
  if (Object.hasOwn(root, 'timeSeries')) children.timeSeries = extractLinkCid(root.timeSeries, 'timeSeries', requireDagCbor);
  if (Object.hasOwn(root, 'sqlFunctions')) children.sqlFunctions = extractLinkCid(root.sqlFunctions, 'sqlFunctions', requireDagCbor);
  if (Object.hasOwn(root, 'datasetTables')) children.datasetTables = extractLinkCid(root.datasetTables, 'datasetTables', requireDagCbor);
  if (Object.hasOwn(root, 'datasetFileChanges')) children.datasetFileChanges = extractLinkCid(root.datasetFileChanges, 'datasetFileChanges', requireDagCbor);
  const parentBasisCid = root.parentBasis ? extractLinkCid(root.parentBasis, 'parentBasis', requireDagCbor) : null;
  return { children, parentBasisCid };
}

type PayloadBudget = {
  maxBytes: number; maxQuads: number; maxOntologyFacts?: number; framingBytes?: number; maxSectionBytes?: number;
  maxStoredAndExpandedBytes?: number;
  factFrames?: { maxBytes: number; thresholdBytes: number };
  packed?: { maxBytes: number; maxLegacyQuads: number };
};
type ReadBudget = PayloadBudget & { objectPayload?: PayloadBudget & { framingBytes: number } };

/** The caller sets these limits. Never select the wider profile from snapshot metadata alone. */
export function snapshotPayloadBudget(limits: ReadBudget, children: object): PayloadBudget {
  const objects = limits.objectPayload;
  if (!objects || ['datasetTables', 'datasetFileChanges', 'mediaItems', 'attachments', 'timeSeries']
    .some(field => Object.hasOwn(children, field))) return limits;
  return objects;
}

function sectionLimit(budget: PayloadBudget) {
  return Math.min(budget.maxBytes, budget.maxSectionBytes ?? budget.maxBytes);
}

/** Only a dedicated, verified packed projection earns a separate section.
 * During fetch we can reserve its actual bytes provisionally. The verifier
 * must charge them to the source if the block turns out to be raw. */
export function checkSnapshotStorage(budget: PayloadBudget, total: number, projection = 0) {
  const section = sectionLimit(budget);
  const separate = budget.packed ? projection : 0;
  if (total > budget.maxBytes) bad('limit-exceeded', `maxBytes (${budget.maxBytes})`);
  if (separate > section || total - separate > section) {
    bad('limit-exceeded', `maxBytes per section (${section})`);
  }
}

/** Bound input before parsing. Recheck the actual block sum and root kind after decoding. */
export function snapshotCarLimit(limits: ReadBudget): number {
  const objects = limits.objectPayload;
  if (!objects) return limits.maxBytes;
  const sections = objects.packed ? 2 : 1;
  return Math.min(objects.maxBytes, sections * sectionLimit(objects)) + objects.framingBytes;
}

export function checkSnapshotBudget(budget: PayloadBudget, bytes: number, quads: number, packed?: PackedBlock, facts?: PackedBlock) {
  const combined = budget.maxStoredAndExpandedBytes;
  if (combined !== undefined && (!Number.isSafeInteger(combined)
      || bytes + (packed?.size ?? 0) + (facts?.size ?? 0) > combined)) {
    bad('limit-exceeded', 'stored and expanded bytes');
  }
  if (bytes > budget.maxBytes) bad('limit-exceeded', `maxBytes (${budget.maxBytes})`);
  if (packed && (!budget.packed || packed.size > budget.packed.maxBytes)) bad('limit-exceeded', 'expanded RDF bytes');
  const maximum = !packed && budget.packed ? Math.min(budget.maxQuads, budget.packed.maxLegacyQuads) : budget.maxQuads;
  if (quads > maximum) bad('limit-exceeded', `maxQuads (${maximum})`);
}

// Store the original canonical block, including explicit quads and JSON-LD.
// The inner CID is an integrity commitment, not an external DAG link.
const PACKED_FACTS_SCHEMA = 'yataverse.ontology.facts.deflate/v1';
const PACKED_QUADS_SCHEMA = 'yataverse.ontology.quads.deflate/v1';
const BLOCK_FRAME_BYTES = 1024 * 1024;
const MAX_QUAD_ROW_BYTES = 64 * BLOCK_FRAME_BYTES;
type PackedBlock = { contentCid: string; size: number };

function containsBlockLink(value: unknown): boolean {
  if (!value || typeof value !== 'object' || value instanceof Uint8Array) return false;
  return ('cid' in value && value.cid instanceof Uint8Array) || Object.values(value).some(containsBlockLink);
}

// All root child links use the same fixed-width CID format. Size the root
// once with a placeholder, then commit the actual RDF CID before publication.
function encodeQuadBlock(quads: QuadSequence, budget: PayloadBudget, available: number) {
  const doc = { schema: ONTOLOGY_QUADS_SCHEMA, version: 1, quads };
  const policy = budget.packed;
  if (!policy) return { block: encodeBlock(doc), packedRdf: undefined };
  const { block, packed } = encodeFrames(doc, quads, budget, 'quads', available,
    quads.length > policy.maxLegacyQuads, policy.maxBytes);
  return { block, packedRdf: packed };
}

function encodeFrames(doc: object, rows: Iterable<unknown> & { length: number }, budget: PayloadBudget,
  kind: 'facts' | 'quads', available: number, force: boolean, maximum: number) {
  const rdf = kind === 'quads';
  const hash = createHash('sha256');
  const frames: Uint8Array[] = [];
  const pending: Uint8Array[] = [];
  let frame = new Uint8Array(BLOCK_FRAME_BYTES);
  let used = 0;
  let size = 0;
  let compressed = 0;
  let pack = force;
  function compress(bytes: Uint8Array) {
    const part = deflateRawSync(bytes, { level: 6 });
    compressed += part.length;
    checkSnapshotStorage(budget, compressed, rdf ? compressed : 0);
    frames.push(part);
  }
  function flush() {
    const bytes = frame.subarray(0, used);
    if (pack) compress(bytes);
    else pending.push(bytes);
    used = 0;
  }

  let linked = false;
  encodeDagCborChunks(doc, {
    array: rows,
    maxRowBytes: rdf ? MAX_QUAD_ROW_BYTES : DEFAULT_LIMITS.maxBytes,
    prepare(row) {
      const prepared = toDagCborSafe(row, 2);
      linked ||= containsBlockLink(prepared);
      return prepared;
    },
    write(chunk) {
      size += chunk.length;
      if (!pack && size > available) {
        pack = true;
        for (const bytes of pending) compress(bytes);
        pending.length = 0;
      }
      if ((pack || !rdf) && size > maximum) bad('limit-exceeded', rdf ? 'expanded RDF bytes' : 'expanded facts bytes');
      hash.update(chunk);
      for (let start = 0; start < chunk.length;) {
        const n = Math.min(frame.length - used, chunk.length - start);
        frame.set(chunk.subarray(start, start + n), used);
        used += n;
        start += n;
        if (used === frame.length) {
          flush();
          if (!pack) frame = new Uint8Array(BLOCK_FRAME_BYTES);
        }
      }
    },
  });
  if (used) flush();
  const cid = cidForDigest(hash.digest(), CODEC_DAG_CBOR);
  if (!pack) {
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const part of pending) { bytes.set(part, at); at += part.length; }
    return { block: { cid, bytes }, packed: undefined };
  }
  if (linked) bad(rdf ? 'invalid-quads-block' : 'invalid-facts-block', 'cannot pack linked content');
  const packed = { size, contentCid: cid };
  const block = encodeBlock({ schema: rdf ? PACKED_QUADS_SCHEMA : PACKED_FACTS_SCHEMA, version: 1, ...packed, frames });
  return { block, packed };
}

export function checkPackedFacts(budget: PayloadBudget, packed?: PackedBlock) {
  if (packed && (!budget.packed || !budget.factFrames || packed.size > budget.factFrames.maxBytes)) {
    bad('limit-exceeded', 'expanded facts bytes');
  }
}

function unpackFrames(value: unknown, budget: PayloadBudget, kind: 'facts' | 'quads') {
  const rdf = kind === 'quads';
  const code = rdf ? 'invalid-quads-block' : 'invalid-facts-block';
  if (!budget.packed || !(value instanceof Map) || value.get('schema') !== (rdf ? PACKED_QUADS_SCHEMA : PACKED_FACTS_SCHEMA)
      || value.get('version') !== 1n || value.size !== 5) return bad(code, 'unexpected packed block');
  const size = Number(value.get('size'));
  const contentCid = value.get('contentCid');
  const frames = value.get('frames');
  if (typeof value.get('size') !== 'bigint' || typeof contentCid !== 'string'
      || !Number.isSafeInteger(size) || size < 1 || !Array.isArray(frames)
      || frames.length !== Math.ceil(size / BLOCK_FRAME_BYTES)) return bad(code, 'invalid framing');
  const packed: PackedBlock = Object.freeze({ size, contentCid });
  if (rdf) checkSnapshotBudget(budget, 0, 0, packed);
  else {
    checkPackedFacts(budget, packed);
    // The CAR belongs to the caller. Capture the authenticated compressed
    // bytes so later changes cannot affect column access or raw replay.
    for (let i = 0; i < frames.length; i++) {
      if (!(frames[i] instanceof Uint8Array)) bad(code, 'expected compressed bytes');
      frames[i] = new Uint8Array(frames[i]);
    }
  }
  function frameAt(index: number) {
    const expected = Math.min(BLOCK_FRAME_BYTES, size - index * BLOCK_FRAME_BYTES);
    const frame = frames[index];
    if (!(frame instanceof Uint8Array)) throw new OntologyError(code, 'expected compressed bytes');
    try {
      // workerd can reject a valid partial frame when the zlib ceiling
      // equals its exact length (e.g. 339,769 bytes). Bound inflation to
      // one frame, then require the exact declared size before hashing.
      const decoded = inflateRawSync(frame, { maxOutputLength: BLOCK_FRAME_BYTES });
      if (decoded.length !== expected) throw new Error('incorrect frame size');
      return decoded;
    } catch {
      throw new OntologyError(code, 'invalid compressed frame');
    }
  }
  const hash = createHash('sha256');
  let index = 0;
  const source = {
    size,
    // Keep the old whole-block ceiling for a single row or metadata.
    maxValueBytes: rdf ? MAX_QUAD_ROW_BYTES : DEFAULT_LIMITS.maxBytes,
    rejectLinks: true,
    next(): Uint8Array {
      const decoded = frameAt(index++);
      hash.update(decoded);
      return decoded;
    },
  };
  function finish() {
    if (index !== frames.length || cidForDigest(hash.digest(), CODEC_DAG_CBOR) !== contentCid) {
      bad(code, 'invalid packed content');
    }
  }
  return { source, packed, finish, frameAt };
}

function verifyFrameContent(raw: ReturnType<typeof unpackFrames>, visitor: ArrayVisitor, code: string) {
  // Exactly one layer. The canonical inner block must have the declared
  // digest and no hidden graph edges. Always validate even the final row.
  try {
    const decoded = decodeDagCborChunks(raw.source, visitor);
    raw.finish();
    if (decoded.links?.length) bad(code, 'unexpected inner links');
    return { error: null, codec: CODEC_DAG_CBOR, value: decoded.value, links: [] };
  } catch (e) {
    if (e instanceof DagCborError) bad(code, e.message);
    throw e;
  }
}

// Only the packed, dedicated facts block takes this path. Snapshot tables
// are constructed during verification. The original array is replayed only
// when a consumer actually requests it (e.g. an overlay or a raw export).
function packedFactSource(raw: ReturnType<typeof unpackFrames>, limits: { maxFacts: number }, budget: PayloadBudget) {
  let offsets: Uint32Array;
  let index = 0;
  function scan(append: (row: any) => void) {
    const inner = verifyFrameContent(raw, {
      field: 'facts',
      checkLength(length) {
        checkOntologyFacts(length, limits, budget);
        offsets = new Uint32Array(length + 1);
      },
      visit(value, start, end) {
        offsets[index] = start;
        offsets[index + 1] = end;
        append(fromDagCborSafe(value, 2));
        index++;
      },
    }, 'invalid-facts-block');
    const doc = fromDagCborSafe(inner.value);
    if (doc?.schema !== ONTOLOGY_FACTS_SCHEMA || doc.version !== 1 || !Array.isArray(doc.facts)
        || !offsets || index + 1 !== offsets.length) bad('invalid-facts-block', 'invalid facts array');
  }

  // The initial pass authenticates every byte, including the last row.
  // Keep at most one decoded frame and row for adjacent column lookups.
  let frameNumber = -1, rowNumber = -1;
  let frame: Uint8Array;
  let last: any;
  function rowAt(i: number) {
    if (i === rowNumber) return last;
    let start = offsets[i];
    const end = offsets[i + 1];
    const parts: Uint8Array[] = [];
    while (start < end) {
      const number = Math.floor(start / BLOCK_FRAME_BYTES);
      if (number !== frameNumber) {
        frame = raw.frameAt(number);
        frameNumber = number;
      }
      const offset = start % BLOCK_FRAME_BYTES;
      const part = frame.subarray(offset, offset + end - start);
      parts.push(part);
      start += part.byteLength;
    }
    const bytes = parts.length === 1 ? parts[0] : Buffer.concat(parts);
    last = fromDagCborSafe(decodeDagCbor(bytes).value, 2);
    rowNumber = i;
    return last;
  }
  const position = Symbol('packed fact position');
  const getters = new Map<string, PropertyDescriptor>();
  function bind(row: object, column: string, key: string, at = index) {
    if (!Object.hasOwn(row, position)) Object.defineProperty(row, position, { value: at });
    let descriptor = getters.get(key);
    if (!descriptor) {
      descriptor = {
        enumerable: true, configurable: true,
        get(this: { [position]: number }) { return rowAt(this[position])[key]; },
        set(value) { Object.defineProperty(this, column, { value, writable: true, enumerable: true, configurable: true }); },
      };
      getters.set(key, descriptor);
    }
    Object.defineProperty(row, column, descriptor);
  }
  function materialize() {
    const facts = Array.from({ length: index }, (_, i) => rowAt(i));
    // Explicit raw-array consumers can mutate their copy.
    rowNumber = frameNumber = -1;
    last = undefined;
    return facts;
  }
  function* rows() {
    for (let i = 0; i < index; i++) {
      const row = rowAt(i);
      // Do not share a mutable object with subsequent column lookups.
      rowNumber = -1;
      last = undefined;
      yield { fact: row, position: i };
    }
  }
  return { scan, bind, materialize, rows };
}

// Bind replay to the original verified object and its unmodified lazy
// property. Copies, restricted views and overlays must use their own facts.
type ReplayRow = { fact: any; position?: number };
type FactReplay = {
  getter: () => unknown;
  rows: () => Iterable<ReplayRow>;
  bind: ReturnType<typeof packedFactSource>['bind'];
};
const lazyFactRows = new WeakMap<object, FactReplay>();

function defineLazyFacts(snapshot: object, load: () => unknown, rows: FactReplay['rows'], bind: FactReplay['bind']) {
  defineLazyValue(snapshot, 'facts', load);
  lazyFactRows.set(snapshot, { getter: Object.getOwnPropertyDescriptor(snapshot, 'facts')!.get!, rows, bind });
}

function lazySource(snapshot: object) {
  const source = lazyFactRows.get(snapshot);
  if (source && Object.getOwnPropertyDescriptor(snapshot, 'facts')?.get === source.getter) return source;
}

export function* snapshotFactRows<T>(snapshot: { facts: T[] }): Generator<T> {
  const source = lazySource(snapshot);
  if (source) {
    for (const row of source.rows()) yield row.fact;
  } else {
    yield* snapshot.facts;
  }
}

// A large source should never need both a full array of DAG-CBOR Maps and
// its normalized facts. Check the declared length before visiting any rows.
function verifyFactsBlock(cid: string, bytes: Uint8Array, limits: { maxFacts: number }, budget: PayloadBudget) {
  const facts: ReturnType<typeof fromDagCborSafe>[] = [];
  let seenArray = false;
  const visitor: ArrayVisitor = {
    field: 'facts',
    checkLength(length) {
      checkOntologyFacts(length, limits, budget);
      seenArray = true;
    },
    visit(value) { facts.push(fromDagCborSafe(value, 2)); },
  };
  let entry = verifyWritableBlock(cid, bytes, visitor);
  if (entry.error) bad('invalid-block', cid + ': ' + entry.error);
  let packedFacts: PackedBlock | undefined;
  if (!seenArray && budget.factFrames) {
    if (entry.links?.length) return bad('invalid-facts-block', 'unexpected frame links');
    const raw = unpackFrames(entry.value, budget, 'facts');
    return { entry, facts, packedFacts: raw.packed, source: packedFactSource(raw, limits, budget) };
  }
  if (!seenArray) return bad('invalid-facts-block', cid);
  return { entry, facts, packedFacts };
}

// Validate each RDF term even when a private request only needs the count.
// Rows requested later are decoded from the current request's verified bytes.
function verifyQuadBlock(cid: string, bytes: Uint8Array, budget: PayloadBudget, retain: boolean | 'unpacked') {
  let packedRdf: PackedBlock | undefined;
  const rows: ReturnType<typeof normalizeQuad>[] = [];
  let count: number | undefined;
  const visitor: ArrayVisitor = {
    field: 'quads',
    checkLength(length) {
      checkSnapshotBudget(budget, 0, length, packedRdf);
      count = length;
    },
    visit(value) {
      const quad = normalizeQuad(fromDagCborSafe(value, 2));
      if (retain === true || (retain === 'unpacked' && !packedRdf)) rows.push(quad);
    },
  };
  let entry = verifyWritableBlock(cid, bytes, visitor);
  if (entry.error) bad('invalid-block', cid + ': ' + entry.error);
  if (count === undefined && budget.packed) {
    if (entry.links?.length) return bad('invalid-quads-block', 'unexpected frame links');
    const raw = unpackFrames(entry.value, budget, 'quads');
    packedRdf = raw.packed;
    entry = verifyFrameContent(raw, visitor, 'invalid-quads-block');
  }
  if (count === undefined) return bad('invalid-quads-block', cid);
  return { entry, rows, count, packedRdf };
}

function deferQuadBlock(snapshot: object, cid: string, bytes: Uint8Array, budget: PayloadBudget) {
  // Capture only this block, never the verifier's maps of other decoded blocks.
  defineLazyValue(snapshot, 'quads', () => verifyQuadBlock(cid, bytes, budget, true).rows);
}

// One validation result per isolate. A CID identifies immutable bytes, never an
// authorization decision. Retain no decrypted rows, block buffers or key material.
let lastVerifiedQuads: { cid: string; count: number; packedRdf?: PackedBlock } | undefined;

/**
 * Verify an IPLD DAG-CBOR ontology snapshot from a CARv1/CARv2 buffer, a Map<cid, bytes>, or [{cid, bytes}].
 * Checks CIDv1 sha2-256 digests, canonical DAG-CBOR, complete closure, bounds, schema, and provenance conformance.
 */
export function verifyOntologySnapshot(
  blocksOrCar,
  { expectedBasisCid = null, rootCid = null, limits: customLimits = {}, preverified = null, reuseVerifiedQuads = false }: {
    expectedBasisCid?: string | null;
    rootCid?: string | null;
    limits?: Partial<Record<keyof typeof DEFAULT_LIMITS, number>> & Pick<ReadBudget, 'objectPayload'> & { maxOntologyFacts?: number };
    reuseVerifiedQuads?: boolean;
    preverified?: ReadonlyMap<string, ReturnType<typeof verifyWritableBlock> & { bytes: Uint8Array; decodedSafe?: unknown }> | null;
  } = {},
) {
  const limits = { ...DEFAULT_LIMITS, ...customLimits };
  const blocks = new Map();
  let resolvedRoot = rootCid;
  let carLength = 0;

  if (blocksOrCar instanceof Uint8Array || Buffer.isBuffer(blocksOrCar)) {
    carLength = blocksOrCar.length;
    const maximum = snapshotCarLimit(limits);
    if (carLength > maximum) bad('limit-exceeded', `maxBytes (${maximum})`);
    let car;
    try { car = parseCar(blocksOrCar, { maxBlocks: limits.maxBlocks }); }
    catch (e) { if (e instanceof CarError) bad(`car-${e.code}`, e.message); throw e; }
    if (car.roots.length !== 1) bad('expected-single-root', String(car.roots.length));
    resolvedRoot ??= car.roots[0];
    if (resolvedRoot !== car.roots[0]) bad('root-cid-mismatch', `${resolvedRoot} !== ${car.roots[0]}`);
    for (const b of car.blocks) blocks.set(b.cid, b.bytes);
  } else if (blocksOrCar instanceof Map) {
    for (const [cid, bytes] of blocksOrCar.entries()) blocks.set(cid, bytes);
  } else if (Array.isArray(blocksOrCar)) {
    for (const b of blocksOrCar) blocks.set(b.cid, b.bytes);
  } else {
    bad('invalid-snapshot-input', 'expected CAR bytes, Map, or block list');
  }

  if (!resolvedRoot) return bad('missing-root-cid', 'rootCid is required when input is not a CAR');
  if (expectedBasisCid && resolvedRoot !== expectedBasisCid) {
    bad('basis-cid-mismatch', `expected ${expectedBasisCid}, got ${resolvedRoot}`);
  }

  const parsedRoot = parseCid(resolvedRoot);
  if (!parsedRoot || parsedRoot.version !== 1 || parsedRoot.codec !== CODEC_DAG_CBOR || parsedRoot.hashCode !== SHA2_256) {
    bad('invalid-root-cid', resolvedRoot);
  }
  if (blocks.size > limits.maxBlocks) bad('limit-exceeded', `maxBlocks (${limits.maxBlocks})`);

  // Single-pass verify + decode + link extraction per block (1x SHA-256, 1x DAG-CBOR decode).
  const verifiedBlocks = new Map();
  if (!blocks.has(resolvedRoot)) bad('root-block-missing', resolvedRoot);
  let decoded: ReturnType<typeof verifyQuadBlock> | undefined;
  const verifyEntry = (cid: string, bytes: Uint8Array, quadBudget?: PayloadBudget, retain: boolean | 'unpacked' = true) => {
    const cached = preverified instanceof Map ? preverified.get(cid) : null;
    if (!quadBudget && cached && cached.bytes === bytes && cached.error === null) {
      verifiedBlocks.set(cid, cached);
      return;
    }
    if (quadBudget) {
      decoded = verifyQuadBlock(cid, bytes, quadBudget, retain);
      verifiedBlocks.set(cid, decoded.entry);
      return;
    }
    const res = verifyWritableBlock(cid, bytes);
    if (res.error) bad('invalid-block', cid + ': ' + res.error);
    verifiedBlocks.set(cid, res);
  };
  // Verify the root first even if the CAR lists its children before it.
  const rootBytes = blocks.get(resolvedRoot);
  checkSnapshotBudget(limits, rootBytes.length, 0);
  verifyEntry(resolvedRoot, rootBytes);

  const rootEntry = verifiedBlocks.get(resolvedRoot);
  const rootDecoded = rootEntry.decodedSafe ?? fromDagCborSafe(rootEntry.value);
  if (!rootDecoded || typeof rootDecoded !== 'object' || rootDecoded.schema !== ONTOLOGY_SNAPSHOT_SCHEMA || rootDecoded.version !== 1) {
    bad('invalid-snapshot-schema', String(rootDecoded?.schema));
  }

  const links = ontologySnapshotRootLinks(rootDecoded);
  const { registry: registryCid, facts: factsCid, quads: quadsCid, joins: joinsCid, branches: branchesCid,
    attachments: attachmentsCid, mediaItems: mediaCid, timeSeries: timeSeriesCid, sqlFunctions: sqlFunctionsCid,
    datasetTables: datasetTablesCid, datasetFileChanges: datasetFilesCid } = links.children;
  const parentBasisCid = links.parentBasisCid;

  const budget = snapshotPayloadBudget(limits, links.children);
  let totalBytes = 0;
  for (const bytes of blocks.values()) totalBytes += bytes.length;
  const dedicatedBlock = (cid: string) => cid !== resolvedRoot
    && Object.values(links.children).filter(child => child === cid).length === 1;
  const projectionBytes = dedicatedBlock(quadsCid) ? blocks.get(quadsCid)?.length ?? 0 : 0;
  checkSnapshotStorage(budget, totalBytes, projectionBytes);
  if (carLength) {
    const maximum = budget === limits ? limits.maxBytes : totalBytes + (budget.framingBytes ?? 0);
    if (carLength > maximum) bad('limit-exceeded', `maxBytes (${maximum})`);
  }
  const streamFacts = budget !== limits && dedicatedBlock(factsCid) && !preverified?.has(factsCid);
  let streamedFacts: ReturnType<typeof fromDagCborSafe>[] | undefined;
  let packedSource: ReturnType<typeof packedFactSource> | undefined;
  let packedFacts: PackedBlock | undefined;
  // Only decrypted CAR readers opt in. Never accept a validation result from
  // caller-supplied preverified entries or apply it to another block role.
  const reusable = reuseVerifiedQuads && carLength > 0 && !preverified && budget !== limits
    && dedicatedBlock(quadsCid);
  // Keep eager rows for ordinary uncompressed CARs. Sealers can validate
  // packed inputs without retaining the whole expanded projection.
  const canDefer = budget !== limits && dedicatedBlock(quadsCid) && !preverified?.has(quadsCid);
  const retain = !canDefer ? true : carLength && !reusable ? 'unpacked' : false;
  const prior = reusable && lastVerifiedQuads?.cid === quadsCid ? lastVerifiedQuads : undefined;
  for (const [cid, bytes] of blocks) {
    if (cid === resolvedRoot) continue;
    if (prior && cid === prior.cid) {
      if (!verifyBlock(cid, bytes)) bad('invalid-block', cid + ': bytes-do-not-hash-to-cid');
      checkSnapshotBudget(budget, totalBytes, prior.count, prior.packedRdf);
      continue;
    }
    if (streamFacts && cid === factsCid) {
      const result = verifyFactsBlock(cid, bytes, limits, budget);
      verifiedBlocks.set(cid, result.entry);
      streamedFacts = result.facts;
      packedSource = result.source;
      packedFacts = result.packedFacts;
      continue;
    }
    verifyEntry(cid, bytes, cid === quadsCid ? budget : undefined, retain);
  }
  // A root link by itself never proves that the referenced bytes were
  // packed. This also covers repeated private reads using the verified CID.
  if (!(prior?.packedRdf ?? decoded?.packedRdf)) checkSnapshotStorage(budget, totalBytes);
  // Both headers are known regardless of CAR order. The packed facts have
  // not yet been inflated. Reused RDF still consumes its full allowance.
  checkSnapshotBudget(budget, totalBytes, 0, prior?.packedRdf ?? decoded?.packedRdf, packedFacts);
  const expectedChildCids = new Set([resolvedRoot, ...Object.values(links.children)]);
  for (const needed of expectedChildCids) {
    if (!blocks.has(needed)) bad('closure-incomplete', needed);
  }

  const reachable = new Set();
  const stack = [resolvedRoot];
  while (stack.length) {
    const cid = stack.pop();
    if (reachable.has(cid)) continue;
    reachable.add(cid);
    const bytes = blocks.get(cid);
    if (!bytes) {
      if (cid === parentBasisCid) continue;
      bad('closure-incomplete', cid);
    }
    if (cid === prior?.cid) continue; // Previously verified to contain no outgoing links.
    const entry = verifiedBlocks.get(cid);
    const links = entry?.codec === CODEC_DAG_CBOR
      ? linksFromDagCborRaw(cid, entry.links)
      : linksOf(cid, bytes);
    for (const link of links) {
      if (link === parentBasisCid && !blocks.has(link)) continue;
      stack.push(link);
    }
  }
  for (const cid of blocks.keys()) {
    if (!reachable.has(cid)) bad('block-not-reachable', cid);
  }

  const regDoc = fromDagCborSafe(verifiedBlocks.get(registryCid).value);
  if (regDoc?.schema !== ONTOLOGY_REGISTRY_SCHEMA || regDoc.version !== 1) bad('invalid-registry-block', registryCid);
  const rawTypes = Array.isArray(regDoc.objectTypes) ? regDoc.objectTypes : [];
  const rawConnectors = Array.isArray(regDoc.connectors) ? regDoc.connectors : [];
  if (rawTypes.length > limits.maxObjectTypes) bad('limit-exceeded', `maxObjectTypes (${limits.maxObjectTypes})`);
  if (rawConnectors.length > limits.maxConnectors) bad('limit-exceeded', `maxConnectors (${limits.maxConnectors})`);
  const registry = createRegistry({
    objectTypes: rawTypes,
    connectors: rawConnectors,
    relations: Array.isArray(regDoc.relations) ? regDoc.relations : [],
    interfaces: Array.isArray(regDoc.interfaces) ? regDoc.interfaces : [],
    sharedPropertyTypes: regDoc.sharedPropertyTypes,
    actionTypes: regDoc.actionTypes,
    includeDefaults: false,
  });

  // Packed facts validate their schema and declared count in source.scan.
  let facts = streamedFacts ?? [];
  if (!packedSource) {
    const doc = fromDagCborSafe(verifiedBlocks.get(factsCid).value);
    if (doc?.schema !== ONTOLOGY_FACTS_SCHEMA || doc.version !== 1 || !Array.isArray(doc.facts)) {
      bad('invalid-facts-block', factsCid);
    }
    facts = streamedFacts ?? doc.facts;
    checkOntologyFacts(facts.length, limits, budget);
  }
  function checkProvenance(f: any, i: number) {
    const source = normalizeKeyword(f?.['ontology/source']);
    if (!source || !taggedConforms(registry, source, f)) {
      bad('fact-provenance-invalid', `fact[${i}] fails connector provenance or conformance check`);
    }
  }

  facts.forEach(checkProvenance);

  let quads: ReturnType<typeof normalizeQuad>[] = [];
  if (!prior) {
    const quadsDoc = fromDagCborSafe(verifiedBlocks.get(quadsCid).value);
    if (quadsDoc?.schema !== ONTOLOGY_QUADS_SCHEMA || quadsDoc.version !== 1 || !Array.isArray(quadsDoc.quads)) {
      bad('invalid-quads-block', quadsCid);
    }
    checkSnapshotBudget(budget, totalBytes, quadsDoc.quads.length);
    quads = decoded?.rows ?? quadsDoc.quads.map(normalizeQuad);
  }
  const quadCount = prior?.count ?? decoded?.count ?? quads.length;
  const packedRdf = prior?.packedRdf ?? decoded?.packedRdf;

  const joinsDoc = fromDagCborSafe(verifiedBlocks.get(joinsCid).value);
  if (joinsDoc?.schema !== ONTOLOGY_JOINS_SCHEMA || joinsDoc.version !== 1 || !Array.isArray(joinsDoc.joinMappings)) {
    bad('invalid-joins-block', joinsCid);
  }
  if (joinsDoc.joinMappings.length > limits.maxJoins) bad('limit-exceeded', `maxJoins (${limits.maxJoins})`);
  const typeIds = new Set(registry.objectTypes.map((t) => t.id));
  const joinMappings = joinsDoc.joinMappings.map((j) => normalizeJoinMapping(j, typeIds));
  let branches;
  if (branchesCid) {
    const block = fromDagCborSafe(verifiedBlocks.get(branchesCid).value);
    if (block?.schema !== ONTOLOGY_BRANCHES_SCHEMA || block.version !== 1 || !Object.hasOwn(block, 'branches')) {
      bad('invalid-branches-block', branchesCid);
    }
    branches = normalizeSnapshotBranches(block.branches, registry, limits);
  }
  let attachments;
  if (attachmentsCid) {
    const block = fromDagCborSafe(verifiedBlocks.get(attachmentsCid).value);
    if (block?.schema !== ONTOLOGY_ATTACHMENTS_SCHEMA || block.version !== 1 || !Array.isArray(block.attachments)) {
      bad('invalid-attachments-block', attachmentsCid);
    }
    attachments = normalizeSnapshotAttachments(block.attachments, limits.maxBytes);
  }
  let mediaItems;
  if (mediaCid) {
    const block = fromDagCborSafe(verifiedBlocks.get(mediaCid).value);
    if (block?.schema !== ONTOLOGY_MEDIA_SCHEMA || block.version !== 1 || !Array.isArray(block.items)) {
      bad('invalid-media-block', mediaCid);
    }
    mediaItems = normalizeSnapshotMediaItems(block.items, limits.maxBytes);
  }
  let timeSeries;
  if (timeSeriesCid) {
    const block = fromDagCborSafe(verifiedBlocks.get(timeSeriesCid).value);
    if (block?.schema !== ONTOLOGY_TIME_SERIES_SCHEMA || block.version !== 1 || !Array.isArray(block.series)) {
      bad('invalid-time-series-block', timeSeriesCid);
    }
    timeSeries = normalizeSnapshotTimeSeries(block.series, limits.maxQuads);
  }
  let sqlFunctions;
  if (sqlFunctionsCid) {
    const block = fromDagCborSafe(verifiedBlocks.get(sqlFunctionsCid).value);
    if (block?.schema !== ONTOLOGY_SQL_FUNCTIONS_SCHEMA || block.version !== 1) {
      bad('invalid-sql-functions-block', sqlFunctionsCid);
    }
    sqlFunctions = normalizeSnapshotSqlFunctions(block.functions);
  }
  let datasetTables;
  if (datasetTablesCid) {
    const block = fromDagCborSafe(verifiedBlocks.get(datasetTablesCid).value);
    if (block?.schema !== ONTOLOGY_DATASET_TABLES_SCHEMA || block.version !== 1) {
      bad('invalid-dataset-tables-block', datasetTablesCid);
    }
    datasetTables = normalizeDatasetTables(block.tables, limits.maxFacts, bad);
  }
  let datasetFileChanges;
  if (datasetFilesCid) {
    const block = fromDagCborSafe(verifiedBlocks.get(datasetFilesCid).value);
    if (block?.schema !== ONTOLOGY_DATASET_FILES_SCHEMA || block.version !== 1) {
      bad('invalid-dataset-file-changes-block', datasetFilesCid);
    }
    datasetFileChanges = normalizeDatasetFileChanges(block.changes, limits);
  }
  const checkReferences = verifySnapshotPropertyReferences(registry, facts, branches, attachments, mediaItems, timeSeries);

  const blockList = [...blocks.entries()].map(([cid, bytes]) => ({ cid, bytes }));
  const snapshot = {
    schema: ONTOLOGY_SNAPSHOT_SCHEMA,
    version: 1,
    id: String(rootDecoded.id ?? 'default'),
    baseIri: String(rootDecoded.baseIri ?? DEFAULT_BASE_IRI),
    createdAt: rootDecoded.createdAt ?? null,
    parentBasisCid,
    basisCid: resolvedRoot,
    rootCid: resolvedRoot,
    blockCids: {
      root: resolvedRoot,
      registry: registryCid,
      facts: factsCid,
      quads: quadsCid,
      joins: joinsCid,
      ...(branchesCid ? { branches: branchesCid } : {}),
      ...(attachmentsCid ? { attachments: attachmentsCid } : {}),
      ...(mediaCid ? { mediaItems: mediaCid } : {}),
      ...(timeSeriesCid ? { timeSeries: timeSeriesCid } : {}),
      ...(sqlFunctionsCid ? { sqlFunctions: sqlFunctionsCid } : {}),
      ...(datasetTablesCid ? { datasetTables: datasetTablesCid } : {}),
      ...(datasetFilesCid ? { datasetFileChanges: datasetFilesCid } : {}),
    },
    blocks,
    blockList,
    registry,
    facts,
    quads,
    ...(packedRdf ? { packedRdf } : {}),
    ...(packedFacts ? { packedFacts } : {}),
    joinMappings,
    ...(branches ? { branches } : {}),
    ...(attachments ? { attachments } : {}),
    ...(mediaItems ? { mediaItems } : {}),
    ...(timeSeries ? { timeSeries } : {}),
    ...(sqlFunctions ? { sqlFunctions } : {}),
    ...(datasetTables ? { datasetTables } : {}),
    ...(datasetFileChanges ? { datasetFileChanges } : {}),
    stats: {
      objectTypes: registry.objectTypes.length,
      connectors: registry.connectors.length,
      facts: facts.length,
      quads: quadCount,
      joins: joinMappings.length,
    },
  };
  const deferQuads = retain === false || (retain === 'unpacked' && !!packedRdf);
  if (deferQuads) deferQuadBlock(snapshot, quadsCid, blocks.get(quadsCid), budget);
  defineLazyCarBytes(snapshot, resolvedRoot, blockList);
  const source = packedSource;
  const tables = projectVerifiedTables(snapshot, { maxJoinedRows: limits.maxJoinedRows, deferQuadRows: deferQuads },
    source && {
      bind: source.bind,
      scan(append) {
        source.scan(fact => {
          checkProvenance(fact, snapshot.stats.facts);
          checkReferences(fact);
          append(fact);
          snapshot.stats.facts++;
        });
      },
    });
  if (source) defineLazyFacts(snapshot, source.materialize, source.rows, source.bind);
  if (reusable && !prior && verifiedBlocks.get(quadsCid).links?.length === 0) {
    lastVerifiedQuads = { cid: quadsCid, count: quadCount, packedRdf };
  }
  return Object.assign(snapshot, { tables });
}

/**
 * Visibility-gated quad scan (mirrors datalog.query/query).
 * `visible` predicate is REQUIRED (fail-closed: no permissive silent default).
 */
export function scanQuads(snapshot, pattern, visible, { maxScanned = 100_000, basisCid = null } = {}) {
  if (!snapshot || !Array.isArray(snapshot.quads)) bad('invalid-snapshot', 'snapshot.quads missing');
  if (basisCid && snapshot.basisCid !== basisCid) bad('basis-cid-mismatch', `expected ${basisCid}, got ${snapshot.basisCid}`);
  if (typeof visible !== 'function') {
    bad('visibility-predicate-required', 'scanQuads requires an explicit visible(quad) predicate');
  }
  const boundScan = clampLimit(maxScanned, 100_000, 100_000, 'maxScanned', OntologyError);
  const [ps, pp, po, pg] = Array.isArray(pattern) ? pattern : [null, null, null, null];
  const matchesTerm = (pat, val) => {
    if (pat === null || pat === undefined) return true;
    if (!val) return false;
    if (typeof pat === 'string') return val.value === pat;
    return rdfTermsEqual(pat, val);
  };
  const results = [];
  let scanned = 0;
  for (const q of snapshot.quads) {
    scanned += 1;
    if (scanned > boundScan) bad('scan-limit-exceeded', `exceeded maxScanned=${boundScan}`);
    if (!matchesTerm(ps, q.subject)) continue;
    if (!matchesTerm(pp, q.predicate)) continue;
    if (!matchesTerm(po, q.object)) continue;
    if (!matchesTerm(pg, q.graph)) continue;
    if (visible(q)) results.push(q);
  }
  return results;
}

/**
 * Build a fail-closed visibility predicate from declarative policy options.
 * - If `allowedSources !== undefined`, every constituent source MUST be non-null and in `allowedSources`
 *   (passing `[]` denies all records).
 * - If `jurisdiction !== undefined`, every constituent jurisdiction MUST be non-null and in `jurisdiction`
 *   (passing `[]` denies all records).
 * - Checks non-enumerable `ROW_PROVENANCE` on projected fact/quad/join rows so join views and
 *   `ontology_quads` never bypass policy filters.
 */
export function buildVisibilityFilter({ visible, jurisdiction, allowedSources } = {}) {
  let sourceSet = null;
  if (allowedSources !== undefined) {
    if (!Array.isArray(allowedSources)) {
      bad('invalid-visibility-policy', 'allowedSources must be an array');
    }
    sourceSet = new Set(allowedSources.map((s) => normalizeKeyword(String(s)) ?? String(s)));
  }

  let jurSet = null;
  if (jurisdiction !== undefined) {
    const arr = Array.isArray(jurisdiction) ? jurisdiction : [jurisdiction];
    jurSet = new Set(
      arr
        .filter((j) => j !== null && j !== undefined && String(j).trim() !== '')
        .map((j) => normalizeKeyword(String(j)) ?? String(j)),
    );
  }

  return (record) => {
    const prov = record && typeof record === 'object' ? record[ROW_PROVENANCE] : null;
    if (sourceSet !== null) {
      if (prov) {
        if (!prov.sources.length || !prov.sources.every((s) => s !== null && sourceSet.has(s))) return false;
      } else {
        const src = normalizeKeyword(record?.ontology_source ?? record?.['ontology/source']);
        if (!src || !sourceSet.has(src)) return false;
      }
    }
    if (jurSet !== null) {
      if (prov) {
        if (!prov.jurisdictions.length || !prov.jurisdictions.every((j) => j !== null && jurSet.has(j))) return false;
      } else {
        const j = normalizeKeyword(record?.jurisdiction);
        if (!j || !jurSet.has(j)) return false;
      }
    }
    if (typeof visible === 'function' && !visible(record)) return false;
    return true;
  };
}

/** Extract all tag-42 link CID strings from an arbitrary canonical DAG-CBOR block. */
export function dagCborLinks(bytes) {
  return decodeDagCborWithLinks(bytes).links.map((b) => cidFromBytes(b)).filter(Boolean);
}
