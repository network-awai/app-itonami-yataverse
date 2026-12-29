// AWAI-4751: Pure client-side temporal datasets for L0 Earth TimelineBar & Web Worker SQL
// (0 server SQL calls, 0 external hosts, zero node:* imports).
// Grounds 3 real Yataverse temporal layers:
//   1. intellectual-lineage (from real Kotoba snapshot basisCid bafyreicxszjj...)
//   2. world-twin-forecast (AWAI-4699 / AWAI-4719 observed outcomes vs forecast hypotheses)
//   3. geotimeSeriesReference (analytical great-circle corridors, never live ADS-B)

export const TEMPORAL_DATASET_TABLES = Object.freeze([
  'temporal_lineage_thinkers',
  'temporal_lineage_links',
  'temporal_world_twin_forecasts',
  'temporal_geotime_tracks',
] as const);

export type TemporalLayerId = 'aviation' | 'lineage' | 'forecast' | 'geotime' | 'realtime' | 'domains';

export const INTELLECTUAL_LINEAGE_BASIS_CID =
  'bafyreicxszjjc4vym3ngm2fwejjg3cu7vvr37fwamnmar6hjb3gtauuhaa' as const;
export const INTELLECTUAL_LINEAGE_RECEIPT_CID =
  'bafyreig7aqupsm67y6i4htqbfvthqfqepkzvxa4u5oqidyldxi3zmbzvoe' as const;

export const WORLD_TWIN_ARBITRAGE_BASIS_CID =
  'bafyreiaymfh3j76tnxdzdkx55f6ux7hypmhhp6bw5hlmfxdbqg7hdgp6tm' as const;

export const LINEAGE_SPAN_MIN_MS = Date.UTC(-1000, 0, 1);
export const LINEAGE_SPAN_MAX_MS = Date.UTC(2026, 11, 31);
export const FORECAST_SPAN_MIN_MS = Date.UTC(2026, 10, 20);
export const FORECAST_SPAN_MAX_MS = Date.UTC(2029, 11, 31);

export interface TemporalLineageThinkerRow {
  readonly id: string;
  readonly shisouka_id: string;
  readonly name_en: string;
  readonly name_ja: string;
  readonly primary_keifu_id: string;
  readonly birth_year: number;
  readonly death_year: number | null;
  readonly is_core_five: boolean;
  readonly region_label: string;
  readonly lat: number;
  readonly lon: number;
  readonly coord_basis: 'historical-region-centroid';
  readonly valid_from_ms: number;
  readonly valid_to_ms: number | null;
  readonly provenance_kind: 'catalog-snapshot';
  readonly basis_cid: string;
  readonly core_contribution: string;
}

export interface TemporalLineageLinkRow {
  readonly id: string;
  readonly skankei_id: string;
  readonly from_shisouka_id: string;
  readonly to_shisouka_id: string;
  readonly relation_kind: string;
  readonly year_gap: number | null;
  readonly from_lat: number;
  readonly from_lon: number;
  readonly to_lat: number;
  readonly to_lon: number;
  readonly active_from_year: number;
  readonly basis_cid: string;
}

export interface TemporalForecastRow {
  readonly id: string;
  readonly forecast_id: string;
  readonly snapshot_id: string;
  readonly domain: string;
  readonly model_kind: string;
  readonly question: string;
  readonly region_label: string;
  readonly lat: number;
  readonly lon: number;
  readonly coord_basis: 'domain-region-centroid';
  readonly valid_from_ms: number;
  readonly horizon_ms: number;
  readonly predicted_probability: number | null;
  readonly predicted_value: number | null;
  readonly realized_value: number | null;
  readonly outcome_observed_at_ms: number | null;
  readonly outcome_result: 'hit' | 'miss' | 'cannot-tell' | null;
  readonly brier_contribution: number | null;
  readonly scored_by: string | null;
  readonly origin_kind: 'observed-evidence' | 'world-dynamics-fixture' | 'horizon-hypothesis';
  readonly basis_cid: string;
  readonly proposal_only: true;
  readonly grants_authority: false;
  readonly jun1876_status: string;
}

export interface EvaluatedForecastRow extends TemporalForecastRow {
  readonly epistemic_state: 'observed-outcome' | 'forecast-hypothesis';
  readonly numeric_delta: number | null;
}

export interface TemporalGeotimeTrackRow {
  readonly id: string;
  readonly track_id: string;
  readonly label: string;
  readonly corridor_kind: 'aviation' | 'maritime';
  readonly origin_label: string;
  readonly dest_label: string;
  readonly origin_lat: number;
  readonly origin_lon: number;
  readonly dest_lat: number;
  readonly dest_lon: number;
  readonly distance_km: number;
  readonly cycle_hours: number;
  readonly phase_offset: number;
  readonly provenance_kind: 'analytical-track';
}

export interface InterpolatedGeotimeTrack extends TemporalGeotimeTrackRow {
  readonly current_lat: number;
  readonly current_lon: number;
  readonly phase: number;
  readonly trail: ReadonlyArray<[number, number]>;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function yearToEpochMs(year: number): number {
  const d = new Date(0);
  d.setUTCFullYear(year, 0, 1);
  d.setUTCHours(0, 0, 0, 0);
  return d.getTime();
}

export function epochMsToDecimalYear(epochMs: number): number {
  const d = new Date(epochMs);
  const year = d.getUTCFullYear();
  const start = yearToEpochMs(year);
  const end = yearToEpochMs(year + 1);
  const span = Math.max(1, end - start);
  return year + (epochMs - start) / span;
}

function normalizeLayerToken(raw: string | null | undefined): TemporalLayerId | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (tok === 'aviation' || tok === 'air' || tok === 'default') return 'aviation';
  if (tok === 'lineage' || tok === 'history' || tok === 'intellectual-lineage') return 'lineage';
  if (tok === 'forecast' || tok === 'world-twin' || tok === 'world-twin-forecast') return 'forecast';
  if (tok === 'geotime' || tok === 'tracks' || tok === 'corridors') return 'geotime';
  if (tok === 'realtime' || tok === 'live' || tok === 'telemetry' || tok === 'realtime-telemetry') return 'realtime';
  if (tok === 'domains' || tok === 'domain' || tok === 'shards' || tok === 'domain-shards' || tok === 'l0-domains') return 'domains';
  return null;
}

function extractQueryString(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const qIdx = trimmed.indexOf('?');
  if (qIdx >= 0) {
    const afterQ = trimmed.slice(qIdx + 1);
    const hIdx = afterQ.indexOf('#');
    return hIdx >= 0 ? afterQ.slice(0, hIdx) : afterQ;
  }
  return trimmed.includes('=') ? trimmed.split('#')[0]! : '';
}

export function parseTemporalLayerParam(input?: string | null, hash = ''): TemporalLayerId {
  if (typeof input === 'string' && input.trim().length > 0) {
    const direct = normalizeLayerToken(input);
    if (direct) return direct;
    const qs = extractQueryString(input);
    if (qs) {
      const fromQuery = normalizeLayerToken(new URLSearchParams(qs).get('layer'));
      if (fromQuery) return fromQuery;
    }
  }
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = normalizeLayerToken(new URLSearchParams(hash.slice(qIdx + 1)).get('layer'));
      if (fromHash) return fromHash;
    }
  }
  return 'aviation';
}

// Curated 44 real Shisouka records from live intellectual-lineage snapshot
// (basisCid bafyreicxszjjc4vym3ngm2fwejjg3cu7vvr37fwamnmar6hjb3gtauuhaa) with honest
// historical region centroids (never fabricating street coordinates).
type RawThinker = readonly [
  id: string,
  nameEn: string,
  nameJa: string,
  keifu: string,
  birthYear: number,
  deathYear: number | null,
  isCoreFive: boolean,
  regionLabel: string,
  lat: number,
  lon: number,
  contribution: string,
];

const RAW_LINEAGE_THINKERS: readonly RawThinker[] = [
  ['shijing-anthology', 'Classic of Poetry (Shijing)', '詩経', 'eastern-buddhist-daoist-thought', -1000, -600, false, 'Yellow River Basin, China', 34.3, 108.9, 'Earliest anthology of East Asian relational verse'],
  ['laozi', 'Laozi', '老子', 'eastern-buddhist-daoist-thought', -600, -500, false, 'Luoyang / Chu, China', 34.6, 112.4, 'Dao De Jing: spontaneous order & non-forcing (wu-wei)'],
  ['zhuangzi', 'Zhuangzi', '荘子', 'eastern-buddhist-daoist-thought', -369, -286, false, 'Meng / Henan, China', 34.4, 115.6, 'Perspectivism, transformation of things, and boundary fluidity'],
  ['nagarjuna', 'Nāgārjuna', '龍樹', 'eastern-buddhist-daoist-thought', 150, 250, false, 'Andhra / South India', 16.5, 80.6, 'Madhyamaka: dependent origination (pratītyasamutpāda) & emptiness'],
  ['saicho', 'Saichō', '最澄', 'eastern-buddhist-daoist-thought', 767, 822, false, 'Mt. Hiei, Kyoto, Japan', 35.07, 135.84, 'Tendai synthesis of interconnectedness in Japan'],
  ['dogen', 'Dōgen', '道元', 'eastern-buddhist-daoist-thought', 1200, 1253, false, 'Eihei-ji, Fukui, Japan', 36.05, 136.35, 'Shōbōgenzō: Uji (being-time) & unity of practice'],
  ['thomas-hobbes', 'Thomas Hobbes', 'トマス・ホッブズ', 'western-philosophy-metaphysics', 1588, 1679, false, 'London, England', 51.51, -0.13, 'Leviathan & institutional contract theory'],
  ['rene-descartes', 'René Descartes', 'ルネ・デカルト', 'western-philosophy-metaphysics', 1596, 1650, false, 'Leiden / Paris', 52.16, 4.49, 'Analytic geometry, methodic doubt & substance dualism'],
  ['baruch-spinoza', 'Baruch Spinoza', 'バールーフ・スピノザ', 'process-relational-philosophy', 1632, 1677, false, 'Amsterdam / The Hague', 52.08, 4.30, 'Ethics: monist substance, conatus & relational causality'],
  ['john-locke', 'John Locke', 'ジョン・ロック', 'western-philosophy-metaphysics', 1632, 1704, false, 'Oxford / London, England', 51.75, -1.26, 'Empiricism, identity & epistemic limits of human understanding'],
  ['isaac-newton', 'Isaac Newton', 'アイザック・ニュートン', 'information-physics-thermodynamics', 1643, 1727, false, 'Cambridge, England', 52.20, 0.12, 'Principia (1687): universal gravitation & laws of motion'],
  ['gottfried-wilhelm-leibniz', 'Gottfried Wilhelm Leibniz', 'ゴットフリート・ライプニッツ', 'western-philosophy-metaphysics', 1646, 1716, true, 'Hanover, Germany', 52.37, 9.73, 'Monadology, binary logic, calculus & universal characteristic'],
  ['immanuel-kant', 'Immanuel Kant', 'イマヌエル・カント', 'western-philosophy-metaphysics', 1724, 1804, false, 'Königsberg', 54.71, 20.45, 'Critique of Pure Reason & synthetic a priori structure'],
  ['georg-wilhelm-friedrich-hegel', 'G. W. F. Hegel', 'ヘーゲル', 'western-philosophy-metaphysics', 1770, 1831, false, 'Berlin, Germany', 52.52, 13.40, 'Dialectical becoming & historical spirit'],
  ['george-boole', 'George Boole', 'ジョージ・ブール', 'mathematical-logic-foundations', 1815, 1864, false, 'Cork, Ireland', 51.90, -8.47, 'Boolean algebra of propositional logic'],
  ['james-clerk-maxwell', 'James Clerk Maxwell', 'マクスウェル', 'information-physics-thermodynamics', 1831, 1879, false, 'Edinburgh / Cambridge', 55.95, -3.19, 'Electromagnetism & Maxwell demon thought experiment'],
  ['richard-dedekind', 'Richard Dedekind', 'デデキント', 'mathematical-logic-foundations', 1831, 1916, false, 'Braunschweig, Germany', 52.27, 10.53, 'Real number cuts & structuralist foundations'],
  ['charles-sanders-peirce', 'Charles Sanders Peirce', 'パース', 'mathematical-logic-foundations', 1839, 1914, false, 'Cambridge, MA, USA', 42.37, -71.11, 'Triadic semiotics, relations & pragmaticism'],
  ['josiah-willard-gibbs', 'Josiah Willard Gibbs', 'ギブズ', 'information-physics-thermodynamics', 1839, 1903, false, 'New Haven, CT, USA', 41.31, -72.92, 'Statistical mechanics & ensemble entropy'],
  ['ludwig-boltzmann', 'Ludwig Boltzmann', 'ボルツマン', 'information-physics-thermodynamics', 1844, 1906, false, 'Vienna, Austria', 48.21, 16.37, 'S = k log W statistical entropy foundation'],
  ['georg-cantor', 'Georg Cantor', 'カントール', 'mathematical-logic-foundations', 1845, 1918, false, 'Halle, Germany', 51.48, 11.97, 'Transfinite set theory & diagonalization'],
  ['gottlob-frege', 'Gottlob Frege', 'フレーゲ', 'mathematical-logic-foundations', 1848, 1925, false, 'Jena, Germany', 50.93, 11.59, 'Begriffsschrift & modern predicate logic'],
  ['henri-bergson', 'Henri Bergson', 'ベルクソン', 'process-relational-philosophy', 1859, 1941, false, 'Paris, France', 48.86, 2.35, 'Creative evolution & lived duration (durée)'],
  ['alfred-north-whitehead', 'Alfred North Whitehead', 'ホワイトヘッド', 'process-relational-philosophy', 1861, 1947, true, 'Cambridge UK / Harvard', 42.6, -71.4, 'Philosophy of organism, prehension & concrescence'],
  ['kitaro-nishida', 'Kitarō Nishida', '西田幾多郎', 'japanese-modern-philosophy-linguistics', 1870, 1945, false, 'Kyoto, Japan', 35.01, 135.77, 'Logic of place (basho) & pure experience'],
  ['bertrand-russell', 'Bertrand Russell', 'バートランド・ラッセル', 'mathematical-logic-foundations', 1872, 1970, true, 'Cambridge / London', 52.1, -0.05, 'Principia Mathematica & type theory'],
  ['albert-einstein', 'Albert Einstein', 'アインシュタイン', 'information-physics-thermodynamics', 1879, 1955, false, 'Bern / Princeton', 46.95, 7.45, 'General relativity & Einstein summation notation'],
  ['norbert-wiener', 'Norbert Wiener', 'ノーバート・ウィーナー', 'cybernetics-systems-theory', 1894, 1964, true, 'MIT, Cambridge, MA', 42.36, -71.09, 'Cybernetics: control, feedback & communication'],
  ['leo-szilard', 'Leo Szilard', 'レオ・シラード', 'information-physics-thermodynamics', 1898, 1964, false, 'Berlin / Chicago', 41.79, -87.60, 'Information-energy equivalence (kT ln 2)'],
  ['john-von-neumann', 'John von Neumann', 'フォン・ノイマン', 'computer-science-lisp-architecture', 1903, 1957, true, 'Princeton, NJ, USA', 40.35, -74.66, 'Stored-program architecture, game theory & automata'],
  ['w-ross-ashby', 'W. Ross Ashby', 'ロス・アシュビー', 'cybernetics-systems-theory', 1903, 1972, false, 'Bristol / Urbana', 51.45, -2.59, 'Law of Requisite Variety & ultrastability'],
  ['kurt-godel', 'Kurt Gödel', 'ゲーデル', 'mathematical-logic-foundations', 1906, 1978, false, 'Vienna / Princeton', 48.25, 16.30, 'Incompleteness theorems of formal systems'],
  ['alan-turing', 'Alan Turing', 'アラン・チューリング', 'mathematical-logic-foundations', 1912, 1954, false, 'Manchester / Cambridge', 53.48, -2.24, 'Turing machines, halting & computability thesis'],
  ['claude-shannon', 'Claude E. Shannon', 'クロード・シャノン', 'information-physics-thermodynamics', 1916, 2001, false, 'Bell Labs, NJ, USA', 40.68, -74.40, 'Mathematical Theory of Communication (1948)'],
  ['stafford-beer', 'Stafford Beer', 'スタッフォード・ビア', 'cybernetics-systems-theory', 1926, 2002, false, 'London / Toronto', 51.49, -0.18, 'Viable System Model (VSM) organizational cybernetics'],
  ['rolf-landauer', 'Rolf Landauer', 'ロルフ・ランダウアー', 'information-physics-thermodynamics', 1927, 1999, false, 'Yorktown Heights, NY', 41.27, -73.78, 'Landauer principle: erasure dissipates kT ln 2'],
  ['elinor-ostrom', 'Elinor Ostrom', 'エリノア・オストロム', 'social-institutional-network-theory', 1933, 2012, false, 'Bloomington, IN, USA', 39.17, -86.52, 'Governing the Commons & polycentric governance'],
  ['alan-kay', 'Alan Kay', 'アラン・ケイ', 'computer-science-lisp-architecture', 1940, null, false, 'Palo Alto, CA, USA', 37.44, -122.14, 'Message-passing objects & Dynabook vision'],
  ['stephen-hawking', 'Stephen W. Hawking', 'ホーキング', 'information-geometry-quantum-info', 1942, 2018, false, 'Cambridge, England', 52.19, 0.14, 'Black hole radiation & information paradox'],
  ['francisco-varela', 'Francisco J. Varela', 'ヴァレラ', 'cybernetics-systems-theory', 1946, 2001, false, 'Santiago / Paris', -33.45, -70.67, 'Autopoiesis & enactive cognitive science'],
  ['eliyahu-m-goldratt', 'Eliyahu M. Goldratt', 'ゴールドラット', 'social-institutional-network-theory', 1947, 2011, false, 'Tel Aviv, Israel', 32.09, 34.78, 'Theory of Constraints (TOC) & Drum-Buffer-Rope'],
  ['jacob-bekenstein', 'Jacob D. Bekenstein', 'ベケンシュタイン', 'information-geometry-quantum-info', 1947, 2015, false, 'Jerusalem', 31.78, 35.22, 'Black-hole entropy area bound'],
  ['tim-berners-lee', 'Tim Berners-Lee', 'バーナーズ＝リー', 'formal-ontology-knowledge-db', 1955, null, false, 'CERN, Geneva', 46.23, 6.06, 'World Wide Web & Linked Data ontologies'],
  ['takahiro-sagawa', 'Takahiro Sagawa', '沙川貴大', 'information-physics-thermodynamics', 1982, null, false, 'Tokyo, Japan', 35.71, 139.76, 'Information thermodynamics & feedback Maxwell demon'],
  ['juan-benet', 'Juan Benet', 'ファン・ベネ', 'computer-science-lisp-architecture', 1988, null, false, 'San Francisco, CA', 37.77, -122.42, 'IPFS content-addressed Merkle DAGs'],
];

const RAW_LINEAGE_LINKS: ReadonlyArray<readonly [string, string, string, string, number | null]> = [
  ['sk-laozi-zhuangzi', 'laozi', 'zhuangzi', 'builds-on', 231],
  ['sk-nagarjuna-saicho', 'nagarjuna', 'saicho', 'builds-on', 617],
  ['sk-nagarjuna-dogen', 'nagarjuna', 'dogen', 'builds-on', 1050],
  ['sk-dogen-nishida', 'dogen', 'kitaro-nishida', 'theoretical-precursor', 670],
  ['sk-hobbes-locke', 'thomas-hobbes', 'john-locke', 'builds-on', 44],
  ['sk-descartes-spinoza', 'rene-descartes', 'baruch-spinoza', 'critiques', 36],
  ['sk-descartes-locke', 'rene-descartes', 'john-locke', 'critiques', 36],
  ['sk-descartes-leibniz', 'rene-descartes', 'gottfried-wilhelm-leibniz', 'critiques', 50],
  ['sk-leibniz-kant', 'gottfried-wilhelm-leibniz', 'immanuel-kant', 'critiques', 78],
  ['sk-leibniz-boole', 'gottfried-wilhelm-leibniz', 'george-boole', 'theoretical-precursor', 169],
  ['sk-newton-maxwell', 'isaac-newton', 'james-clerk-maxwell', 'builds-on', 188],
  ['sk-kant-hegel', 'immanuel-kant', 'georg-wilhelm-friedrich-hegel', 'builds-on', 46],
  ['sk-boole-frege', 'george-boole', 'gottlob-frege', 'builds-on', 33],
  ['sk-maxwell-boltzmann', 'james-clerk-maxwell', 'ludwig-boltzmann', 'builds-on', 13],
  ['sk-maxwell-szilard', 'james-clerk-maxwell', 'leo-szilard', 'formalizes', 67],
  ['sk-cantor-russell', 'georg-cantor', 'bertrand-russell', 'critiques', 27],
  ['sk-bergson-whitehead', 'henri-bergson', 'alfred-north-whitehead', 'builds-on', 2],
  ['sk-leibniz-whitehead', 'gottfried-wilhelm-leibniz', 'alfred-north-whitehead', 'builds-on', 215],
  ['sk-leibniz-wiener', 'gottfried-wilhelm-leibniz', 'norbert-wiener', 'theoretical-precursor', 248],
  ['sk-gibbs-wiener', 'josiah-willard-gibbs', 'norbert-wiener', 'builds-on', 55],
  ['sk-godel-turing', 'kurt-godel', 'alan-turing', 'builds-on', 6],
  ['sk-turing-vn', 'alan-turing', 'john-von-neumann', 'builds-on', -9],
  ['sk-szilard-shannon', 'leo-szilard', 'claude-shannon', 'theoretical-precursor', 18],
  ['sk-shannon-landauer', 'claude-shannon', 'rolf-landauer', 'builds-on', 11],
  ['sk-wiener-ashby', 'norbert-wiener', 'w-ross-ashby', 'builds-on', 9],
  ['sk-ashby-beer', 'w-ross-ashby', 'stafford-beer', 'builds-on', 23],
  ['sk-landauer-bekenstein', 'rolf-landauer', 'jacob-bekenstein', 'theoretical-precursor', 20],
  ['sk-bekenstein-hawking', 'jacob-bekenstein', 'stephen-hawking', 'builds-on', -5],
  ['sk-landauer-sagawa', 'rolf-landauer', 'takahiro-sagawa', 'builds-on', 55],
];

// Grounded World-Twin Forecasts derived from src/world-twin-forecast-ontology.mts
// (WORLD_TWIN_FIXTURE_DATA) & docs/evidence/20261227-awai-4719-arbitrage-feedback-twin.json.
const RAW_FORECAST_ROWS: readonly TemporalForecastRow[] = [
  {
    id: 'fc-01',
    forecast_id: 'fc-01',
    snapshot_id: 'snap-chikyu-fixture-01',
    domain: 'geo',
    model_kind: 'abm',
    question: 'Port congestion index exceeds 0.85 over 7d?',
    region_label: 'Yokohama / Tokyo Bay',
    lat: 35.44,
    lon: 139.65,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-20T01:00:00.000Z'),
    horizon_ms: Date.parse('2026-12-27T01:00:00.000Z'),
    predicted_probability: 10.0,
    predicted_value: null,
    realized_value: null,
    outcome_observed_at_ms: Date.parse('2026-12-27T01:00:00.000Z'),
    outcome_result: 'miss',
    brier_contribution: 0.01,
    scored_by: 'observer:port-feed',
    origin_kind: 'world-dynamics-fixture',
    basis_cid: 'bafkreichikyufixture00000000000000000000000000000000001',
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'observed-calibrated',
  },
  {
    id: 'fc-03',
    forecast_id: 'fc-03',
    snapshot_id: 'snap-wdyn-fixture-01',
    domain: 'world-dynamics',
    model_kind: 'sd',
    question: 'Australia net migration falls below 0.25M annualized?',
    region_label: 'Canberra / Australia',
    lat: -35.28,
    lon: 149.13,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-22T01:00:00.000Z'),
    horizon_ms: Date.parse('2027-12-22T01:00:00.000Z'),
    predicted_probability: 30.0,
    predicted_value: null,
    realized_value: null,
    outcome_observed_at_ms: Date.parse('2026-12-27T02:00:00.000Z'),
    outcome_result: 'miss',
    brier_contribution: 0.09,
    scored_by: 'person:alice',
    origin_kind: 'world-dynamics-fixture',
    basis_cid: 'bafkreiwdynfixture0000000000000000000000000000000000003',
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'premise-audit-proposed',
  },
  {
    id: 'fc-05',
    forecast_id: 'fc-05',
    snapshot_id: 'snap-chikyu-fixture-01',
    domain: 'geo',
    model_kind: 'timeseries',
    question: 'Yokohama-Tokyo coastal berth utilization >= 70%?',
    region_label: 'Tokyo Maritime Hub',
    lat: 35.62,
    lon: 139.80,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-20T02:00:00.000Z'),
    horizon_ms: Date.parse('2027-01-03T02:00:00.000Z'),
    predicted_probability: 70.0,
    predicted_value: null,
    realized_value: null,
    outcome_observed_at_ms: Date.parse('2026-12-27T04:00:00.000Z'),
    outcome_result: 'hit',
    brier_contribution: 0.09,
    scored_by: 'observer:ais-feed',
    origin_kind: 'world-dynamics-fixture',
    basis_cid: 'bafkreichikyufixture00000000000000000000000000000000001',
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'baseline-maintained',
  },
  {
    id: 'fc-06',
    forecast_id: 'fc-06',
    snapshot_id: 'snap-wdyn-fixture-01',
    domain: 'world-dynamics',
    model_kind: 'sd',
    question: 'EU27 65+ share crosses 22.5% in checkpoint year?',
    region_label: 'Brussels / EU27',
    lat: 50.85,
    lon: 4.35,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-22T02:00:00.000Z'),
    horizon_ms: Date.parse('2027-12-22T02:00:00.000Z'),
    predicted_probability: 70.0,
    predicted_value: null,
    realized_value: null,
    outcome_observed_at_ms: Date.parse('2026-12-27T05:00:00.000Z'),
    outcome_result: 'miss',
    brier_contribution: 0.49,
    scored_by: 'observer:stat-office-feed',
    origin_kind: 'world-dynamics-fixture',
    basis_cid: 'bafkreiwdynfixture0000000000000000000000000000000000003',
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'recalibration-proposed',
  },
  {
    id: 'fc-08',
    forecast_id: 'fc-08',
    snapshot_id: 'snap-wdyn-fixture-01',
    domain: 'world-dynamics',
    model_kind: 'sd',
    question: 'Canada net migration remains above 0.65M?',
    region_label: 'Ottawa / Canada',
    lat: 45.42,
    lon: -75.70,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-22T03:00:00.000Z'),
    horizon_ms: Date.parse('2027-12-22T03:00:00.000Z'),
    predicted_probability: 90.0,
    predicted_value: null,
    realized_value: null,
    outcome_observed_at_ms: Date.parse('2026-12-27T06:00:00.000Z'),
    outcome_result: 'miss',
    brier_contribution: 0.81,
    scored_by: 'person:alice',
    origin_kind: 'world-dynamics-fixture',
    basis_cid: 'bafkreiwdynfixture0000000000000000000000000000000000003',
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'overconfidence-flagged',
  },
  {
    id: 'fc-09',
    forecast_id: 'fc-09',
    snapshot_id: 'snap-wdyn-fixture-01',
    domain: 'world-dynamics',
    model_kind: 'sd',
    question: 'China total population stays within [1402M, 1410M]?',
    region_label: 'Beijing / China',
    lat: 39.90,
    lon: 116.40,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-22T04:00:00.000Z'),
    horizon_ms: Date.parse('2027-12-22T04:00:00.000Z'),
    predicted_probability: 60.0,
    predicted_value: 1406.0,
    realized_value: null,
    outcome_observed_at_ms: Date.parse('2026-12-27T07:00:00.000Z'),
    outcome_result: 'cannot-tell',
    brier_contribution: null,
    scored_by: 'person:carol',
    origin_kind: 'world-dynamics-fixture',
    basis_cid: 'bafkreiwdynfixture0000000000000000000000000000000000003',
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'unmeasured-cannot-tell',
  },
  {
    id: 'fc-10',
    forecast_id: 'fc-10',
    snapshot_id: 'snap-chikyu-fixture-01',
    domain: 'geo',
    model_kind: 'abm',
    question: 'Median airport turnaround buffer remains near 12.5 min?',
    region_label: 'Singapore Changi Hub',
    lat: 1.35,
    lon: 103.99,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-20T04:00:00.000Z'),
    horizon_ms: Date.parse('2027-01-19T04:00:00.000Z'),
    predicted_probability: 40.0,
    predicted_value: 12.5,
    realized_value: null,
    outcome_observed_at_ms: null,
    outcome_result: null,
    brier_contribution: null,
    scored_by: null,
    origin_kind: 'world-dynamics-fixture',
    basis_cid: 'bafkreichikyufixture00000000000000000000000000000000001',
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'open-awaiting-outcome',
  },
  {
    id: 'fc-arb-ro-04',
    forecast_id: 'fc-arb-ro-04',
    snapshot_id: 'snap-arb-real-4584',
    domain: 'market',
    model_kind: 'paper',
    question: 'AWAI-4719: Next >= 10 bps episode is ETH-USD kraken->coinbase?',
    region_label: 'San Francisco / Venue Pair',
    lat: 37.78,
    lon: -122.42,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-05T00:18:47.329Z'),
    horizon_ms: Date.parse('2026-12-21T08:30:16.052Z'),
    predicted_probability: 26.03,
    predicted_value: 0.2603,
    realized_value: 1.0,
    outcome_observed_at_ms: Date.parse('2026-12-21T08:30:16.052Z'),
    outcome_result: 'hit',
    brier_contribution: 0.547156,
    scored_by: 'observer:arbitrage-real-ingest',
    origin_kind: 'observed-evidence',
    basis_cid: WORLD_TWIN_ARBITRAGE_BASIS_CID,
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'observed-real-evidence',
  },
  {
    id: 'fc-arb-ro-05',
    forecast_id: 'fc-arb-ro-05',
    snapshot_id: 'snap-arb-real-4584',
    domain: 'market',
    model_kind: 'paper',
    question: 'AWAI-4719: Next >= 10 bps episode is ETH-USD (either direction)?',
    region_label: 'New York / US Venue Corridor',
    lat: 40.71,
    lon: -74.01,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-05T00:18:47.329Z'),
    horizon_ms: Date.parse('2026-12-21T08:30:16.052Z'),
    predicted_probability: 53.53,
    predicted_value: 0.5353,
    realized_value: 1.0,
    outcome_observed_at_ms: Date.parse('2026-12-21T08:30:16.052Z'),
    outcome_result: 'hit',
    brier_contribution: 0.215946,
    scored_by: 'observer:arbitrage-real-ingest',
    origin_kind: 'observed-evidence',
    basis_cid: WORLD_TWIN_ARBITRAGE_BASIS_CID,
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'observed-real-evidence',
  },
  {
    id: 'fc-arb-ro-06',
    forecast_id: 'fc-arb-ro-06',
    snapshot_id: 'snap-arb-real-4584',
    domain: 'market',
    model_kind: 'paper',
    question: 'AWAI-4719: Next >= 10 bps episode coinbase->kraken?',
    region_label: 'Chicago / Liquidity Hub',
    lat: 41.88,
    lon: -87.63,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-05T00:18:47.329Z'),
    horizon_ms: Date.parse('2026-12-21T08:30:16.052Z'),
    predicted_probability: 55.1,
    predicted_value: 0.551,
    realized_value: 0.0,
    outcome_observed_at_ms: Date.parse('2026-12-21T08:30:16.052Z'),
    outcome_result: 'miss',
    brier_contribution: 0.303601,
    scored_by: 'observer:arbitrage-real-ingest',
    origin_kind: 'observed-evidence',
    basis_cid: WORLD_TWIN_ARBITRAGE_BASIS_CID,
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'observed-real-evidence',
  },
  {
    id: 'fc-horizon-2028-jp',
    forecast_id: 'fc-horizon-2028-jp',
    snapshot_id: 'snap-wdyn-horizon-2028',
    domain: 'world-dynamics',
    model_kind: 'sd',
    question: 'Horizon 2028: Japan 65+ dependency ratio exceeds 52% (unscored hypothesis)?',
    region_label: 'Tokyo / Japan',
    lat: 36.20,
    lon: 138.25,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-29T00:00:00.000Z'),
    horizon_ms: Date.parse('2028-12-31T00:00:00.000Z'),
    predicted_probability: 64.0,
    predicted_value: 52.4,
    realized_value: null,
    outcome_observed_at_ms: null,
    outcome_result: null,
    brier_contribution: null,
    scored_by: null,
    origin_kind: 'horizon-hypothesis',
    basis_cid: 'bafkreiwdynfixture0000000000000000000000000000000000003',
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'open-horizon-unmeasured',
  },
  {
    id: 'fc-horizon-2029-eu',
    forecast_id: 'fc-horizon-2029-eu',
    snapshot_id: 'snap-wdyn-horizon-2028',
    domain: 'geo',
    model_kind: 'timeseries',
    question: 'Horizon 2029: North Atlantic corridor routing efficiency delta > 3%?',
    region_label: 'London / North Atlantic',
    lat: 51.47,
    lon: -0.46,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-29T00:00:00.000Z'),
    horizon_ms: Date.parse('2029-06-30T00:00:00.000Z'),
    predicted_probability: 48.0,
    predicted_value: 3.0,
    realized_value: null,
    outcome_observed_at_ms: null,
    outcome_result: null,
    brier_contribution: null,
    scored_by: null,
    origin_kind: 'horizon-hypothesis',
    basis_cid: 'bafkreichikyufixture00000000000000000000000000000000001',
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'open-horizon-unmeasured',
  },
  {
    id: 'fc-horizon-2028-in',
    forecast_id: 'fc-horizon-2028-in',
    snapshot_id: 'snap-wdyn-horizon-2028',
    domain: 'world-dynamics',
    model_kind: 'sd',
    question: 'Horizon 2028: South Asia coastal freight volume rises >= 12% vs 2026?',
    region_label: 'Mumbai / Indian Ocean',
    lat: 19.08,
    lon: 72.88,
    coord_basis: 'domain-region-centroid',
    valid_from_ms: Date.parse('2026-12-29T00:00:00.000Z'),
    horizon_ms: Date.parse('2028-09-01T00:00:00.000Z'),
    predicted_probability: 58.0,
    predicted_value: 12.0,
    realized_value: null,
    outcome_observed_at_ms: null,
    outcome_result: null,
    brier_contribution: null,
    scored_by: null,
    origin_kind: 'horizon-hypothesis',
    basis_cid: 'bafkreiwdynfixture0000000000000000000000000000000000003',
    proposal_only: true,
    grants_authority: false,
    jun1876_status: 'open-horizon-unmeasured',
  },
];

// Real koku-sekai aviation & maritime corridor pairs for analytical great-circle GeoTime playback.
const RAW_GEOTIME_TRACKS: readonly TemporalGeotimeTrackRow[] = [
  { id: 'gt-hnd-lhr', track_id: 'gt-hnd-lhr', label: 'HND ↔ LHR Polar Corridor', corridor_kind: 'aviation', origin_label: 'Tokyo Haneda (RJTT)', dest_label: 'London Heathrow (EGLL)', origin_lat: 35.5497, origin_lon: 139.787, dest_lat: 51.4707, dest_lon: -0.4599, distance_km: 9589, cycle_hours: 13.5, phase_offset: 0.12, provenance_kind: 'analytical-track' },
  { id: 'gt-nrt-sfo', track_id: 'gt-nrt-sfo', label: 'NRT ↔ SFO Pacific Corridor', corridor_kind: 'aviation', origin_label: 'Tokyo Narita (RJAA)', dest_label: 'San Francisco (KSFO)', origin_lat: 35.7686, origin_lon: 140.3887, dest_lat: 37.6198, dest_lon: -122.3748, distance_km: 8228, cycle_hours: 10.2, phase_offset: 0.34, provenance_kind: 'analytical-track' },
  { id: 'gt-hnd-sin', track_id: 'gt-hnd-sin', label: 'HND ↔ SIN Asia Corridor', corridor_kind: 'aviation', origin_label: 'Tokyo Haneda (RJTT)', dest_label: 'Singapore Changi (WSSS)', origin_lat: 35.5497, origin_lon: 139.787, dest_lat: 1.3502, dest_lon: 103.994, distance_km: 5297, cycle_hours: 7.1, phase_offset: 0.57, provenance_kind: 'analytical-track' },
  { id: 'gt-hnd-jfk', track_id: 'gt-hnd-jfk', label: 'HND ↔ JFK Great Circle', corridor_kind: 'aviation', origin_label: 'Tokyo Haneda (RJTT)', dest_label: 'New York JFK (KJFK)', origin_lat: 35.5497, origin_lon: 139.787, dest_lat: 40.6398, dest_lon: -73.7789, distance_km: 10870, cycle_hours: 13.0, phase_offset: 0.72, provenance_kind: 'analytical-track' },
  { id: 'gt-kix-fra', track_id: 'gt-kix-fra', label: 'KIX ↔ FRA Eurasia Corridor', corridor_kind: 'aviation', origin_label: 'Kansai (RJBB)', dest_label: 'Frankfurt (EDDF)', origin_lat: 34.4347, origin_lon: 135.244, dest_lat: 50.0333, dest_lon: 8.5706, distance_km: 9268, cycle_hours: 13.2, phase_offset: 0.48, provenance_kind: 'analytical-track' },
  { id: 'gt-sin-dxb', track_id: 'gt-sin-dxb', label: 'SIN ↔ DXB Indian Ocean', corridor_kind: 'aviation', origin_label: 'Singapore Changi (WSSS)', dest_label: 'Dubai (OMDB)', origin_lat: 1.3502, origin_lon: 103.994, dest_lat: 25.2528, dest_lon: 55.3644, distance_km: 5843, cycle_hours: 7.5, phase_offset: 0.21, provenance_kind: 'analytical-track' },
  { id: 'gt-hnd-syd', track_id: 'gt-hnd-syd', label: 'HND ↔ SYD Trans-Equatorial', corridor_kind: 'aviation', origin_label: 'Tokyo Haneda (RJTT)', dest_label: 'Sydney (YSSY)', origin_lat: 35.5497, origin_lon: 139.787, dest_lat: -33.9461, dest_lon: 151.1772, distance_km: 7815, cycle_hours: 9.8, phase_offset: 0.85, provenance_kind: 'analytical-track' },
  { id: 'gt-sea-tok-la', track_id: 'gt-sea-tok-la', label: 'Yokohama ↔ Los Angeles Maritime', corridor_kind: 'maritime', origin_label: 'Port of Yokohama', dest_label: 'Port of Los Angeles', origin_lat: 35.4437, origin_lon: 139.638, dest_lat: 33.7405, dest_lon: -118.26, distance_km: 8830, cycle_hours: 288, phase_offset: 0.61, provenance_kind: 'analytical-track' },
  { id: 'gt-sea-sin-rtm', track_id: 'gt-sea-sin-rtm', label: 'Singapore ↔ Rotterdam Maritime', corridor_kind: 'maritime', origin_label: 'Port of Singapore', dest_label: 'Port of Rotterdam', origin_lat: 1.2644, origin_lon: 103.822, dest_lat: 51.9244, dest_lon: 4.4777, distance_km: 10510, cycle_hours: 504, phase_offset: 0.29, provenance_kind: 'analytical-track' },
];

export interface TemporalDatasetRows {
  readonly temporal_lineage_thinkers: TemporalLineageThinkerRow[];
  readonly temporal_lineage_links: TemporalLineageLinkRow[];
  readonly temporal_world_twin_forecasts: TemporalForecastRow[];
  readonly temporal_geotime_tracks: TemporalGeotimeTrackRow[];
}

let cachedTemporal: TemporalDatasetRows | null = null;

export function materializeTemporalDatasets(): TemporalDatasetRows {
  if (cachedTemporal) return cachedTemporal;
  const thinkers: TemporalLineageThinkerRow[] = RAW_LINEAGE_THINKERS.map(([
    shisouka_id, name_en, name_ja, primary_keifu_id, birth_year, death_year, is_core_five, region_label, lat, lon, core_contribution,
  ]) => ({
    id: shisouka_id,
    shisouka_id,
    name_en,
    name_ja,
    primary_keifu_id,
    birth_year,
    death_year,
    is_core_five,
    region_label,
    lat,
    lon,
    coord_basis: 'historical-region-centroid',
    valid_from_ms: yearToEpochMs(birth_year),
    valid_to_ms: death_year !== null ? yearToEpochMs(death_year) : null,
    provenance_kind: 'catalog-snapshot',
    basis_cid: INTELLECTUAL_LINEAGE_BASIS_CID,
    core_contribution,
  }));
  const byId = new Map(thinkers.map((t) => [t.shisouka_id, t] as const));
  const links: TemporalLineageLinkRow[] = [];
  for (const [skankei_id, from_id, to_id, relation_kind, year_gap] of RAW_LINEAGE_LINKS) {
    const a = byId.get(from_id);
    const b = byId.get(to_id);
    if (!a || !b) continue;
    links.push({
      id: skankei_id,
      skankei_id,
      from_shisouka_id: from_id,
      to_shisouka_id: to_id,
      relation_kind,
      year_gap,
      from_lat: a.lat,
      from_lon: a.lon,
      to_lat: b.lat,
      to_lon: b.lon,
      active_from_year: Math.max(a.birth_year, b.birth_year),
      basis_cid: INTELLECTUAL_LINEAGE_BASIS_CID,
    });
  }
  cachedTemporal = Object.freeze({
    temporal_lineage_thinkers: thinkers,
    temporal_lineage_links: links,
    temporal_world_twin_forecasts: [...RAW_FORECAST_ROWS],
    temporal_geotime_tracks: [...RAW_GEOTIME_TRACKS],
  });
  return cachedTemporal;
}

export interface FilteredLineageState {
  readonly year: number;
  readonly activeThinkers: ReadonlyArray<TemporalLineageThinkerRow & { readonly isContemporaneous: boolean }>;
  readonly livingCount: number;
  readonly totalThinkers: number;
  readonly activeLinks: ReadonlyArray<TemporalLineageLinkRow>;
}

export function filterLineageAtEpoch(
  thinkers: readonly TemporalLineageThinkerRow[],
  links: readonly TemporalLineageLinkRow[],
  epochMs: number,
): FilteredLineageState {
  const year = epochMsToDecimalYear(epochMs);
  const activeIds = new Set<string>();
  const activeThinkers: Array<TemporalLineageThinkerRow & { readonly isContemporaneous: boolean }> = [];
  let livingCount = 0;
  for (const t of thinkers) {
    if (t.birth_year <= year) {
      const endYear = t.death_year ?? 2030;
      const isContemporaneous = year <= endYear;
      if (isContemporaneous) livingCount += 1;
      activeIds.add(t.shisouka_id);
      activeThinkers.push({ ...t, isContemporaneous });
    }
  }
  const activeLinks = links.filter(
    (l) => activeIds.has(l.from_shisouka_id) && activeIds.has(l.to_shisouka_id),
  );
  return {
    year,
    activeThinkers,
    livingCount,
    totalThinkers: thinkers.length,
    activeLinks,
  };
}

export interface EvaluatedForecastState {
  readonly items: readonly EvaluatedForecastRow[];
  readonly observedCount: number;
  readonly hypothesisCount: number;
  readonly brierMean: number | null;
}

export function evaluateForecastsAtEpoch(
  rows: readonly TemporalForecastRow[],
  epochMs: number,
): EvaluatedForecastState {
  let observedCount = 0;
  let hypothesisCount = 0;
  let brierSum = 0;
  let brierCount = 0;
  const items: EvaluatedForecastRow[] = rows.map((row) => {
    const isObserved = row.outcome_observed_at_ms !== null && epochMs >= row.outcome_observed_at_ms;
    if (isObserved) {
      observedCount += 1;
      if (row.brier_contribution !== null && Number.isFinite(row.brier_contribution)) {
        brierSum += row.brier_contribution;
        brierCount += 1;
      }
    } else {
      hypothesisCount += 1;
    }
    const numeric_delta =
      isObserved && row.realized_value !== null && row.predicted_value !== null
        ? Math.round((row.realized_value - row.predicted_value) * 10000) / 10000
        : null;
    return {
      ...row,
      epistemic_state: isObserved ? 'observed-outcome' : 'forecast-hypothesis',
      numeric_delta,
    };
  });
  return {
    items,
    observedCount,
    hypothesisCount,
    brierMean: brierCount > 0 ? Math.round((brierSum / brierCount) * 10000) / 10000 : null,
  };
}

function latLonToUnitVec(latDeg: number, lonDeg: number): [number, number, number] {
  const lat = latDeg * DEG_TO_RAD;
  const lon = lonDeg * DEG_TO_RAD;
  const cosLat = Math.cos(lat);
  return [cosLat * Math.cos(lon), cosLat * Math.sin(lon), Math.sin(lat)];
}

function slerpLatLon(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  t: number,
): [number, number] {
  const a = latLonToUnitVec(lat1, lon1);
  const b = latLonToUnitVec(lat2, lon2);
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const omega = Math.acos(dot);
  let x: number;
  let y: number;
  let z: number;
  if (omega < 1e-6) {
    x = a[0] + (b[0] - a[0]) * t;
    y = a[1] + (b[1] - a[1]) * t;
    z = a[2] + (b[2] - a[2]) * t;
  } else {
    const sinO = Math.sin(omega);
    const s1 = Math.sin((1 - t) * omega) / sinO;
    const s2 = Math.sin(t * omega) / sinO;
    x = a[0] * s1 + b[0] * s2;
    y = a[1] * s1 + b[1] * s2;
    z = a[2] * s1 + b[2] * s2;
  }
  const lat = Math.atan2(z, Math.hypot(x, y)) * RAD_TO_DEG;
  const lon = Math.atan2(y, x) * RAD_TO_DEG;
  return [lon, lat];
}

export function interpolateGeotimeTracksAtEpoch(
  tracks: readonly TemporalGeotimeTrackRow[],
  epochMs: number,
): InterpolatedGeotimeTrack[] {
  return tracks.map((track) => {
    const cycleMs = Math.max(1, track.cycle_hours) * 3_600_000;
    const rawPhase = ((epochMs / cycleMs + track.phase_offset) % 2 + 2) % 2;
    // Ping-pong along corridor so motion stays continuous across epochs.
    const u = rawPhase <= 1 ? rawPhase : 2 - rawPhase;
    const [current_lon, current_lat] = slerpLatLon(
      track.origin_lat,
      track.origin_lon,
      track.dest_lat,
      track.dest_lon,
      u,
    );
    const trail: Array<[number, number]> = [];
    const trailSpan = 0.14;
    const startU = rawPhase <= 1 ? Math.max(0, u - trailSpan) : Math.min(1, u + trailSpan);
    for (let i = 0; i <= 8; i += 1) {
      const f = startU + (u - startU) * (i / 8);
      trail.push(slerpLatLon(track.origin_lat, track.origin_lon, track.dest_lat, track.dest_lon, f));
    }
    return {
      ...track,
      current_lat,
      current_lon,
      phase: Math.round(u * 1000) / 1000,
      trail,
    };
  });
}
