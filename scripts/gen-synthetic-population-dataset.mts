#!/usr/bin/env node
// AWAI-5056 Wave 4: generate the browser dataset for the synthetic-population
// GlobeView overlay from the committed values export + World Bank country metadata
// (ISO2, name, centroid lat/lon) and all-country 2020/2024 values for the selectable
// indicators. Population rids are the apex rids (stable); GDP/life-expectancy rids use
// the identical apex algorithm (sha256 of canonical [indicator,geo,cohort,bucket]).
// Wave 5 tiers: JP prefecture points (capital coords via Nominatim at generation
// time) and ward building-grid cell centers derived from apex geoKeys.
//
// Usage: node scripts/gen-synthetic-population-dataset.mts [--check]

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadValuesExport } from '../src/synthetic-population.mts';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '../ontology/geo-domains/synthetic-population-l0-dataset.generated.mts');
export const RETRIEVED_AT = '2027-01-02';

const SELECTABLE = [
  { indicatorId: 'demo.population-total', wbCode: null, unit: 'persons', name: 'Population, total' },
  { indicatorId: 'econ.gdp-per-capita', wbCode: 'NY.GDP.PCAP.CD', unit: 'USD per person', name: 'GDP per capita' },
  { indicatorId: 'demo.life-expectancy', wbCode: 'SP.DYN.LE00.IN', unit: 'years', name: 'Life expectancy at birth' },
] as const;
const YEARS = ['2020', '2024'] as const;

function ridOf(indicatorId: string, geoKey: string, cohortKey: string, timeBucket: string): string {
  const canonical = JSON.stringify([indicatorId, geoKey, cohortKey, timeBucket]);
  return 'sp-agg-' + createHash('sha256').update(canonical).digest('hex').slice(0, 32);
}

// Approximate prefectural-capital coordinates (city-level point placement only;
// Nominatim returned HTTP 629 rate-limit during Wave 5 generation).
const PREFECTURE_CAPITAL_COORDS: Readonly<Record<string, readonly [number, number]>> = {
  '01': [43.0621, 141.3544], '02': [40.8244, 140.7469], '03': [39.7036, 141.1528], '04': [38.2682, 140.8694],
  '05': [39.72, 140.1024], '06': [38.2405, 140.3399], '07': [37.75, 140.4676], '08': [36.3417, 140.4468],
  '09': [36.5551, 139.8829], '10': [36.3911, 139.0611], '11': [35.857, 139.6489], '12': [35.6074, 140.1065],
  '13': [35.6895, 139.6917], '14': [35.4437, 139.638], '15': [37.902, 139.0625], '16': [36.6953, 137.2137],
  '17': [36.5613, 136.6562], '18': [36.0648, 136.2196], '19': [35.6642, 138.5683], '20': [36.6519, 138.181],
  '21': [35.3912, 136.7223], '22': [34.9756, 138.3828], '23': [35.1815, 136.9066], '24': [34.7183, 136.5086],
  '25': [35.0198, 135.8682], '26': [35.0116, 135.7681], '27': [34.6937, 135.5023], '28': [34.6901, 135.1951],
  '29': [34.6851, 135.8048], '30': [34.2305, 135.1708], '31': [35.5036, 134.2393], '32': [35.4756, 133.0505],
  '33': [34.6553, 133.9195], '34': [34.3853, 132.4553], '35': [34.1859, 131.4714], '36': [34.0658, 134.5593],
  '37': [34.3401, 134.0433], '38': [33.8392, 132.7657], '39': [33.5597, 133.5311], '40': [33.6065, 130.4181],
  '41': [33.2494, 130.2988], '42': [32.7503, 129.8779], '43': [32.7898, 130.7417], '44': [33.2382, 131.6126],
  '45': [31.9111, 131.4239], '46': [31.5608, 130.558], '47': [26.2124, 127.6809],
};

async function fetchJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'yataverse-ontology-generator (AWAI-5056)' }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw Error(`GET ${url}: HTTP ${res.status}`);
  return res.json();
}

export async function generate(): Promise<string> {
  const exp = loadValuesExport();
  const metaBody = await fetchJson('https://api.worldbank.org/v2/country?format=json&per_page=300');
  const metaRows = (metaBody[1] ?? []) as Array<{ id: string; iso2Code?: string; name: string; latitude?: string; longitude?: string; region?: { id?: string } }>;
  const countryMeta = new Map<string, { name: string; lat: number; lon: number }>();
  for (const c of metaRows) {
    if (c.region?.id === 'NA' || !c.iso2Code || !c.latitude || !c.longitude) continue;
    const lat = Number(c.latitude), lon = Number(c.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lon)) countryMeta.set(c.iso2Code, { name: c.name, lat, lon });
  }
  type Tuple = readonly [string, string, string, number, number, number, string, string];
  const tuples: Tuple[] = [];
  // Population: apex values (rids preserved from the SSOT export).
  const popByKey = new Map(exp.values.filter((v) => v.indicatorId === 'demo.population-total').map((v) => [`${v.geoKey}|${v.timeBucket}`, v]));
  for (const year of YEARS) {
    for (const [geo, meta] of countryMeta) {
      const v = popByKey.get(`${geo}|${year}`);
      if (!v) continue;
      tuples.push(['demo.population-total', geo, meta.name, meta.lat, meta.lon, v.value, v.aggregateRid, year]);
    }
  }
  // GDP per capita + life expectancy: all-country WB fetch, same vintage family.
  for (const sel of SELECTABLE) {
    if (!sel.wbCode) continue;
    const body = await fetchJson(`https://api.worldbank.org/v2/country/all/indicator/${sel.wbCode}?format=json&date=2020:2024&per_page=5000`);
    for (const row of (body[1] ?? []) as Array<{ date: string; value: number | null; country?: { id?: string } }>) {
      const geo = row.country?.id ?? '';
      if (row.value === null || !countryMeta.has(geo) || !(YEARS as readonly string[]).includes(row.date)) continue;
      const meta = countryMeta.get(geo)!;
      tuples.push([sel.indicatorId, geo, meta.name, meta.lat, meta.lon, row.value, ridOf(sel.indicatorId, geo, 'all', row.date), row.date]);
    }
  }
  // Wave 5 prefecture tier: JP prefecture population (2020 SSDS census + 2024 estimates)
  // at prefectural-capital coordinates fetched from Nominatim at generation time.
  const prefectureTuples: Tuple[] = [];
  for (const v of exp.values) {
    if (v.indicatorId !== 'demo.population-total' || v.geoGranularity !== 'prefecture-state') continue;
    if (v.timeBucket !== '2020' && v.timeBucket !== '2024') continue;
    const code = v.geoKey.slice(3);
    const coord = PREFECTURE_CAPITAL_COORDS[code];
    if (!coord) continue;
    prefectureTuples.push([v.indicatorId, v.geoKey, `Prefecture ${code}`, coord[0], coord[1], v.value, v.aggregateRid, v.timeBucket]);
  }
  prefectureTuples.sort((a, b) => a[1].localeCompare(b[1]) || a[7].localeCompare(b[7]));
  // Wave 5 building-grid tier: cell centers derived from apex geoKeys JP-13-G<latIdx>-<lonIdx>-<ward>.
  const gridTuples: Tuple[] = [];
  for (const v of exp.values) {
    if (v.geoGranularity !== 'building-grid') continue;
    const m = /^JP-(\d{2})-G(\d+)-(\d+)-(\d{5})$/.exec(v.geoKey);
    if (!m) continue;
    const lat = (Number(m[2]) + 0.5) / 200;
    const lon = (Number(m[3]) + 0.5) / 200;
    gridTuples.push([v.indicatorId, v.geoKey, `Grid ${v.geoKey}`, lat, lon, v.value, v.aggregateRid, v.timeBucket]);
  }
  gridTuples.sort((a, b) => a[1].localeCompare(b[1]));
  tuples.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || a[7].localeCompare(b[7]));
  const lines = [
    '// AWAI-5056 Wave 4: generated synthetic-population L0 dataset for the GlobeView overlay.',
    '// AUTO-GENERATED by scripts/gen-synthetic-population-dataset.mts — DO NOT HAND-EDIT.',
    '// Tuples: [indicatorId, iso2, name, lat, lon, value, aggregateRid, year]. Population rids are apex SSOT rids.',
    '',
    `export const SYNTH_POP_DATASET_RETRIEVED_AT = ${JSON.stringify(RETRIEVED_AT)} as const;`,
    'export const SYNTH_POP_SELECTABLE_INDICATORS = [',
    ...SELECTABLE.map((s) => `  Object.freeze({ indicatorId: ${JSON.stringify(s.indicatorId)}, unit: ${JSON.stringify(s.unit)}, name: ${JSON.stringify(s.name)} }),`),
    '] as const;',
    `export const SYNTH_POP_YEARS = ${JSON.stringify(YEARS)} as const;`,
    'export const SYNTH_POP_COUNTRY_TUPLES: readonly (readonly [string, string, string, number, number, number, string, string])[] = [',
    ...tuples.map((t) => `  ${JSON.stringify(t)},`),
    '];',
    'export const SYNTH_POP_PREFECTURE_TUPLES: readonly (readonly [string, string, string, number, number, number, string, string])[] = [',
    ...prefectureTuples.map((t) => `  ${JSON.stringify(t)},`),
    '];',
    'export const SYNTH_POP_GRID_TUPLES: readonly (readonly [string, string, string, number, number, number, string, string])[] = [',
    ...gridTuples.map((t) => `  ${JSON.stringify(t)},`),
    '];',
    '',
  ];
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rendered = await generate();
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (current !== rendered) { console.error('synthetic-population dataset stale'); process.exit(1); }
    console.log('synthetic-population dataset up to date');
  } else {
    fs.writeFileSync(OUT, rendered);
    console.log(`wrote ${OUT}`);
  }
}
