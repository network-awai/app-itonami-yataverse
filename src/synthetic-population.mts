// Synthetic population aggregates in Yataverse Ontology SQL (AWAI-5056 Wave 3).
//
// Registers the apex `synthetic-population` L0 aggregate schema (merged AWAI-5056
// Waves 1-2 in network-awai/network-awai-apex) as ObjectTypes here, and builds facts
// from the exported values (`synthetic-population-values.json`, 140 populated values
// for 39 indicators, source epoch bafyreih23xvrxpyo6gnv6bcwu4lb4fdefk35ligtxgtonqqpzxsaszrxoq).
//
// Invariants carried over from the apex SSOT: deterministic rid per
// geo x cohort x time-bucket x indicator key; NO individual rows ever; PII zero;
// small-cell suppression preserved (stock values in (0, 100) are stored as null with
// suppressedSmallCell=true, exactly as the apex builder does).
//
// This module is pure data/rules plus snapshot construction; network load/SQL lives
// in scripts/synthetic-population.mts.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOntologySnapshot } from './ontology.mts';
import { FOUNDRY_SNAPSHOT_LIMITS } from './osdk/snapshot-limits.mts';

export const CONNECTOR = 'synthetic.population';
export const SNAPSHOT_SCHEMA = 'yataverse.synthetic-population.snapshot/v1';
export const SNAPSHOT_ID = 'synthetic-population-awai-5056';
export const MIN_AGGREGATE_CELL = 100;
export const SOURCE_EPOCH_CID = 'bafyreih23xvrxpyo6gnv6bcwu4lb4fdefk35ligtxgtonqqpzxsaszrxoq';

const s = 'string', d = 'double', b = 'boolean';

export const OBJECT_TYPES = [
  { id: 'PublicIndicator', name: 'Public Indicator', key: ['id'], titleProperty: 'indicatorId',
    attributes: { indicatorId: s, domainId: s, nameJa: s, nameEn: s, unit: s, measureKind: s,
      geoGranularity: s, cohortGranularity: s, timeGranularity: s, updateCadence: s,
      primarySourceKind: s, primarySourceName: s, licenseClass: s, piiRisk: s,
      evidenceStatus: s, evidenceLimit: s } },
  { id: 'SyntheticAggregate', name: 'Synthetic Aggregate', key: ['id'], titleProperty: 'aggregateRid',
    attributes: { aggregateRid: s, indicatorId: s, domainId: s, geoKey: s, geoGranularity: s,
      cohortKey: s, cohortGranularity: s, timeBucket: s, timeGranularity: s, horizon: s,
      value: d, unit: s, measureKind: s, suppressedSmallCell: b, distributionJson: s,
      weightTotal: d, recordedAt: s, evidenceStatus: s, nonInference: s,
      primarySourceUrl: s, primarySourceName: s, licenseClass: s, retrievedAt: s, evidenceLimit: s } },
] as const;

/** aggregate.indicatorId -> PublicIndicator.indicatorId */
export const LINK_TYPES = [
  { apiName: 'aggregateIndicator', source: 'SyntheticAggregate', property: 'indicatorId', target: 'PublicIndicator' },
] as const;

export interface IndicatorDef {
  readonly indicatorId: string;
  readonly domainId: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly unit: string;
  readonly measureKind: string;
  readonly geoGranularity: string;
  readonly cohortGranularity: string;
  readonly timeGranularity: string;
  readonly updateCadence: string;
  readonly primarySourceKind: string;
  readonly primarySourceName: string;
  readonly licenseClass: string;
  readonly piiRisk: string;
  readonly evidenceStatus: string;
  readonly evidenceLimit: string;
}

export interface PopulationValue {
  readonly indicatorId: string;
  readonly value: number;
  readonly unit: string;
  readonly geoKey: string;
  readonly geoGranularity: string;
  readonly cohortKey: string;
  readonly cohortGranularity: string;
  readonly timeBucket: string;
  readonly timeGranularity: string;
  readonly primarySourceUrl: string;
  readonly primarySourceName: string;
  readonly licenseClass: string;
  readonly retrievedAt: string;
  readonly evidenceStatus: string;
  readonly evidenceLimit: string;
  readonly aggregateRid: string;
}

export interface ValuesExport {
  readonly schema: string;
  readonly source: { readonly epochCid: string; readonly epochUrl: string; readonly repo: string };
  readonly indicators: readonly IndicatorDef[];
  readonly values: readonly PopulationValue[];
}

const here = path.dirname(fileURLToPath(import.meta.url));
export function loadValuesExport(file = path.join(here, 'synthetic-population-values.json')): ValuesExport {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as ValuesExport;
  if (parsed.schema !== 'awai.synthetic-population.values-export/v1') {
    throw Error(`synthetic-population: unexpected export schema ${String(parsed.schema)}`);
  }
  return parsed;
}

export function horizonOf(bucket: string): string {
  const year = Number.parseInt(bucket.slice(0, 4), 10);
  if (!Number.isInteger(year)) throw Error(`synthetic-population: bad timeBucket ${bucket}`);
  return year < 2027 ? 'past' : year === 2027 ? 'present' : 'future';
}

export type Fact = { id: string; connectorId: string; [k: string]: unknown };

export function indicatorFact(ind: IndicatorDef): Fact {
  return {
    id: `PublicIndicator:${ind.indicatorId}`,
    connectorId: `${CONNECTOR}.PublicIndicator`,
    indicatorId: ind.indicatorId, domainId: ind.domainId, nameJa: ind.nameJa, nameEn: ind.nameEn,
    unit: ind.unit, measureKind: ind.measureKind, geoGranularity: ind.geoGranularity,
    cohortGranularity: ind.cohortGranularity, timeGranularity: ind.timeGranularity,
    updateCadence: ind.updateCadence, primarySourceKind: ind.primarySourceKind,
    primarySourceName: ind.primarySourceName, licenseClass: ind.licenseClass, piiRisk: ind.piiRisk,
    evidenceStatus: ind.evidenceStatus, evidenceLimit: ind.evidenceLimit,
  };
}

/** One aggregate fact; small-cell suppression replicates the apex builder exactly. */
export function aggregateFact(v: PopulationValue, ind: IndicatorDef): Fact {
  const suppressed = ind.measureKind === 'stock' && v.value > 0 && v.value < MIN_AGGREGATE_CELL;
  return {
    id: `SyntheticAggregate:${v.aggregateRid}`,
    connectorId: `${CONNECTOR}.SyntheticAggregate`,
    aggregateRid: v.aggregateRid, indicatorId: v.indicatorId, domainId: ind.domainId,
    geoKey: v.geoKey, geoGranularity: v.geoGranularity, cohortKey: v.cohortKey,
    cohortGranularity: v.cohortGranularity, timeBucket: v.timeBucket,
    timeGranularity: v.timeGranularity, horizon: horizonOf(v.timeBucket),
    value: suppressed ? null : v.value, unit: v.unit, measureKind: ind.measureKind,
    suppressedSmallCell: suppressed, distributionJson: '{}', weightTotal: 0,
    recordedAt: '2027-01-01T00:00:00Z', evidenceStatus: v.evidenceStatus,
    nonInference: 'Aggregate public-indicator record only; never an individual person, never linked to a real person.',
    primarySourceUrl: v.primarySourceUrl, primarySourceName: v.primarySourceName,
    licenseClass: v.licenseClass, retrievedAt: v.retrievedAt, evidenceLimit: v.evidenceLimit,
  };
}

export function buildFacts(exp: ValuesExport): Fact[] {
  const byId = new Map(exp.indicators.map((i) => [i.indicatorId, i]));
  const facts: Fact[] = exp.indicators.map(indicatorFact);
  for (const v of exp.values) {
    const ind = byId.get(v.indicatorId);
    if (!ind) throw Error(`synthetic-population: value for unknown indicator ${v.indicatorId}`);
    if (v.unit !== ind.unit) throw Error(`synthetic-population: unit mismatch for ${v.indicatorId}`);
    facts.push(aggregateFact(v, ind));
  }
  return facts;
}

const objectTypesSpec = () => OBJECT_TYPES.map((o) => ({ id: o.id, name: o.name, key: [...o.key], titleProperty: o.titleProperty, attributes: { ...o.attributes } }));
const connectorsSpec = () => OBJECT_TYPES.map((o) => ({ id: `${CONNECTOR}.${o.id}`, name: `Synthetic Population ${o.name}`, objectType: o.id, status: 'implemented' }));

/** Pin all facts as one ontology snapshot (same construction as fleet-fs shards). */
export function buildSyntheticSnapshot(exp: ValuesExport, id = SNAPSHOT_ID) {
  const facts = buildFacts(exp);
  return buildOntologySnapshot(
    { id, includeDefaults: false, objectTypes: objectTypesSpec(), connectors: connectorsSpec(), facts },
    { limits: FOUNDRY_SNAPSHOT_LIMITS },
  );
}

export function expectedReconciliation(exp: ValuesExport): {
  readonly values: number;
  readonly indicators: number;
  readonly suppressed: number;
  readonly sourceSum: number;
  readonly liveSum: number;
} {
  const byId = new Map(exp.indicators.map((i) => [i.indicatorId, i]));
  let suppressed = 0;
  let liveSum = 0;
  for (const v of exp.values) {
    const ind = byId.get(v.indicatorId)!;
    if (ind.measureKind === 'stock' && v.value > 0 && v.value < MIN_AGGREGATE_CELL) suppressed++;
    else liveSum += v.value;
  }
  return {
    values: exp.values.length,
    indicators: exp.indicators.length,
    suppressed,
    sourceSum: exp.values.reduce((a, v) => a + v.value, 0),
    liveSum,
  };
}
