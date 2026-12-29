// Senzai Wave 2C: Browser-safe deck.gl / EarthMapView L0 Latent Entity Overlay Adapter
// (codex:AWAI-4821 / parent AWAI-4756 / item:1718).
//
// Strictly browser-safe: ZERO `node:*` imports (direct or transitive), ZERO external host fetches,
// ZERO DOM globals required. Compatible with `web/tsconfig.json` and Node 22/24/26 strip-types.
//
// Cosmic-Scale Lazy LOD (2026-12-29 Owner Directive):
//   `buildSenzaiGlobeOverlay({ activeScale, bundle?, getBundle?, whatIfPerturbation? })`
//   returns `{ active: false, layers: [], computedNodes: 0, computedArcs: 0 }` IMMEDIATELY
//   when `activeScale !== "L0-earth-surface"` — before touching `bundle` or invoking `getBundle`.
//
// Palette: Sumi & Washi monochrome + vermilion accent per AWAI-4700.
// Data != Authority: proposalOnly=true, grantsAuthority=false, dataEqualsAuthority=false,
// epistemicStatus="hypothesis", observedPromotion="forbidden", verdictProhibited=true.
import type { CosmicScaleId } from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import { JEWEL_PALETTE_NIGHT, JEWEL_PALETTE_PAPER, type YataverseTheme } from '../atg/theme.mts';
import { DEFAULT_EARTH_MAP_PROJECTION, type EarthMapProjectionMode } from './projection-mode.mts';

export const SENZAI_OVERLAY_SCHEMA_VERSION = 'awai.senzai.l0-globe-overlay.v1' as const;
export const SENZAI_OVERLAY_ACTIVE_SCALE = 'L0-earth-surface' as const;
export const SENZAI_ONTOLOGY_RID_PREFIX = 'ri.ontology.yataverse.latent-entity.hypothesis.' as const;
export const SENZAI_AUTHORITY_NOTICE = 'Data != Authority (proposalOnly=true, grantsAuthority=false, verdictProhibited=true)' as const;

export const SENZAI_OVERLAY_GUARDRAILS = Object.freeze({
  schemaVersion: 'awai.senzai.latent-entity.v1' as const,
  scaleLevel: SENZAI_OVERLAY_ACTIVE_SCALE,
  proposalOnly: true as const,
  grantsAuthority: false as const,
  dataEqualsAuthority: false as const,
  executionEnabled: false as const,
  epistemicStatus: 'hypothesis' as const,
  observedPromotion: 'forbidden' as const,
  verdictProhibited: true as const,
  singlePrimaryKeyForced: false as const,
  piiExcluded: true as const,
  fullTextBytesHeld: 0 as const,
  b2Compatible: true as const,
  r2Used: false as const,
  durableObjectsUsed: false as const,
  externalApisUsed: false as const,
  externalHosts: Object.freeze([] as const),
});

export type SenzaiRgba = readonly [number, number, number, number];

export interface SenzaiThemePalette {
  readonly inkHex: string;
  readonly inkRgba: SenzaiRgba;
  readonly washiHex: string;
  readonly washiRgba: SenzaiRgba;
  readonly mutedHex: string;
  readonly mutedRgba: SenzaiRgba;
  readonly vermilionHex: string;
  readonly vermilionRgba: SenzaiRgba;
  readonly vermilionFillRgba: SenzaiRgba;
  readonly arcBranchRgba: SenzaiRgba;
  readonly arcPersistRgba: SenzaiRgba;
}

export const SENZAI_INK_WASHI_PALETTE: Readonly<Record<YataverseTheme, SenzaiThemePalette>> = Object.freeze({
  paper: Object.freeze({
    inkHex: '#161614',
    inkRgba: Object.freeze([22, 22, 20, 245] as const),
    washiHex: '#f7f5f0',
    washiRgba: Object.freeze([247, 245, 240, 245] as const),
    mutedHex: '#57534e',
    mutedRgba: Object.freeze([87, 83, 78, 190] as const),
    vermilionHex: JEWEL_PALETTE_PAPER.vermilion.hex,
    vermilionRgba: Object.freeze([
      JEWEL_PALETTE_PAPER.vermilion.rgb[0],
      JEWEL_PALETTE_PAPER.vermilion.rgb[1],
      JEWEL_PALETTE_PAPER.vermilion.rgb[2],
      JEWEL_PALETTE_PAPER.vermilion.rgb[3],
    ] as const),
    vermilionFillRgba: Object.freeze([185, 56, 21, 32] as const),
    arcBranchRgba: Object.freeze([185, 56, 21, 220] as const),
    arcPersistRgba: Object.freeze([22, 22, 20, 150] as const),
  }),
  night: Object.freeze({
    inkHex: '#e2e8f0',
    inkRgba: Object.freeze([226, 232, 240, 245] as const),
    washiHex: '#0b0e16',
    washiRgba: Object.freeze([11, 14, 22, 245] as const),
    mutedHex: '#94a3b8',
    mutedRgba: Object.freeze([148, 163, 184, 190] as const),
    vermilionHex: JEWEL_PALETTE_NIGHT.vermilion.hex,
    vermilionRgba: Object.freeze([
      JEWEL_PALETTE_NIGHT.vermilion.rgb[0],
      JEWEL_PALETTE_NIGHT.vermilion.rgb[1],
      JEWEL_PALETTE_NIGHT.vermilion.rgb[2],
      JEWEL_PALETTE_NIGHT.vermilion.rgb[3],
    ] as const),
    vermilionFillRgba: Object.freeze([249, 115, 22, 42] as const),
    arcBranchRgba: Object.freeze([249, 115, 22, 230] as const),
    arcPersistRgba: Object.freeze([226, 232, 240, 155] as const),
  }),
});

// ── Structurally Compatible Input Types (zero node:* transitive imports) ────

export interface SenzaiOverlayGeoRefInput {
  readonly lat: number;
  readonly lon: number;
  readonly areaCode: string;
  readonly label: string;
}

export interface SenzaiOverlayProxySeriesInput {
  readonly seriesId: string;
  readonly areaCode: string;
  readonly countryIso3: string;
  readonly indicatorKind: string;
  readonly unit: string;
  readonly value: number | null;
  readonly validFrom: string;
  readonly validTo: string;
  readonly dataOrigin: string;
}

export interface SenzaiOverlayHypothesisInput {
  readonly latentId: string;
  readonly label: string;
  readonly domainSummary: string;
  readonly scaleLevel: string;
  readonly validFrom: string;
  readonly validTo: string;
  readonly recordedAt: string;
  readonly geoRefs: readonly SenzaiOverlayGeoRefInput[];
  readonly extractionMethod: string;
  readonly relationKind: string;
  readonly confidence: number | null;
  readonly falsifiersJson: string;
  readonly epistemicStatus: string;
  readonly observedPromotion: string;
  readonly verdictProhibited: boolean;
  readonly proposalOnly: boolean;
  readonly grantsAuthority: boolean;
  readonly dataEqualsAuthority: boolean;
  readonly executionEnabled?: boolean;
  readonly piiExcluded: boolean;
  readonly fullTextBytesHeld: number;
  readonly inputsDigest: string;
}

export interface SenzaiOverlayLoadingInput {
  readonly loadingId: string;
  readonly latentId: string;
  readonly seriesId: string;
  readonly indicatorKind: string;
  readonly lagPeriods: number;
  readonly weight: number;
  readonly explainedVarianceShare: number | null;
  readonly validFrom: string;
  readonly validTo: string;
}

export interface SenzaiOverlayEntityLinkInput {
  readonly linkId: string;
  readonly latentId: string;
  readonly targetDomain: string;
  readonly targetEntityId: string;
  readonly relationKind: string;
  readonly epistemicStatus: string;
  readonly observedPromotion: string;
  readonly promptSha256: string | null;
  readonly evidenceDigest: string;
}

export interface SenzaiOverlayLineageInput {
  readonly lineageId: string;
  readonly fromLatentId: string;
  readonly toLatentId: string;
  readonly transitionKind: string;
  readonly windowFrom: string;
  readonly windowTo: string;
  readonly coassignmentScore: number | null;
  readonly singlePrimaryKeyForced: boolean;
}

export interface SenzaiOverlayBundleInput {
  readonly proxySeries: readonly SenzaiOverlayProxySeriesInput[];
  readonly hypotheses: readonly SenzaiOverlayHypothesisInput[];
  readonly loadings: readonly SenzaiOverlayLoadingInput[];
  readonly entityLinks: readonly SenzaiOverlayEntityLinkInput[];
  readonly lineageAssertions: readonly SenzaiOverlayLineageInput[];
}

// ── Projected Overlay Node / Arc / Layer Descriptors ─────────────────────────

export interface SenzaiOverlayLoadingItem {
  readonly loadingId: string;
  readonly seriesId: string;
  readonly indicatorKind: string;
  readonly areaCode: string | null;
  readonly unit: string | null;
  readonly proxyValue: number | null;
  readonly lagPeriods: number;
  readonly weight: number;
  readonly explainedVarianceShare: number | null;
  readonly dataOrigin: string | null;
}

export interface SenzaiOverlayEntityLinkItem {
  readonly linkId: string;
  readonly targetDomain: string;
  readonly targetEntityId: string;
  readonly relationKind: string;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly promptSha256: string | null;
  readonly evidenceDigest: string;
}

export interface SenzaiOverlayNode {
  readonly id: string;
  readonly latentId: string;
  readonly rid: string;
  readonly label: string;
  readonly domainSummary: string;
  readonly scaleLevel: typeof SENZAI_OVERLAY_ACTIVE_SCALE;
  readonly lat: number;
  readonly lon: number;
  readonly areaCode: string;
  readonly geoLabel: string;
  readonly position: readonly [number, number];
  readonly extractionMethod: string;
  readonly relationKind: string;
  readonly confidence: number | null;
  readonly validFrom: string;
  readonly validTo: string;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly verdictProhibited: true;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly piiExcluded: true;
  readonly fullTextBytesHeld: 0;
  readonly falsifiers: readonly string[];
  readonly dataOrigin: string;
  readonly loadings: readonly SenzaiOverlayLoadingItem[];
  readonly entityLinks: readonly SenzaiOverlayEntityLinkItem[];
  readonly outgoingBranchCount: number;
  readonly incomingBranchCount: number;
  readonly inputsDigest: string;
}

export interface SenzaiOverlayArc {
  readonly id: string;
  readonly lineageId: string;
  readonly fromLatentId: string;
  readonly toLatentId: string;
  readonly transitionKind: string;
  readonly sourcePosition: readonly [number, number];
  readonly targetPosition: readonly [number, number];
  readonly fromAreaCode: string;
  readonly toAreaCode: string;
  readonly windowFrom: string;
  readonly windowTo: string;
  readonly coassignmentScore: number | null;
  readonly fromBranchCount: number;
  readonly toBranchCount: number;
  readonly singlePrimaryKeyForced: false;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly piiExcluded: true;
  readonly fullTextBytesHeld: 0;
  readonly falsifiers: readonly string[];
}

export interface SenzaiDeckLayerDescriptor {
  readonly id: string;
  readonly layerType: 'ScatterplotLayer' | 'ArcLayer';
  readonly deckView: '_GlobeView' | 'MapView';
  readonly theme: YataverseTheme;
  readonly pickable: true;
  readonly data: readonly SenzaiOverlayNode[] | readonly SenzaiOverlayArc[];
  readonly props: Readonly<Record<string, unknown>>;
}

// ── Vertex What-if Perturbation & Object View Descriptors ───────────────────

export interface SenzaiVertexWhatIfPerturbation {
  readonly scenarioLabel?: string;
  readonly targetLatentId?: string | null;
  readonly indicatorWeightMultipliers?: Readonly<Record<string, number>>;
  readonly confidenceDelta?: number;
  readonly excludeIndicatorKinds?: readonly string[];
}

export interface SenzaiPerturbedLoadingItem {
  readonly loadingId: string;
  readonly indicatorKind: string;
  readonly baselineWeight: number;
  readonly perturbedWeight: number;
  readonly multiplier: number;
  readonly excluded: boolean;
}

export interface SenzaiVertexDiffEntry {
  readonly objectType: 'LatentEntityHypothesis';
  readonly primaryKey: string;
  readonly before: Readonly<{
    readonly confidence: number | null;
    readonly activeLoadingCount: number;
    readonly meanAbsWeight: number | null;
  }>;
  readonly after: Readonly<{
    readonly confidence: number | null;
    readonly activeLoadingCount: number;
    readonly meanAbsWeight: number | null;
  }>;
}

export interface SenzaiVertexWhatIfResult {
  readonly scenarioLabel: string;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly verdictProhibited: true;
  readonly mutatesSourceSnapshot: false;
  readonly targetLatentId: string | null;
  readonly indicatorWeightMultipliers: Readonly<Record<string, number>>;
  readonly confidenceDelta: number;
  readonly excludeIndicatorKinds: readonly string[];
  readonly perturbedLoadingsByLatentId: Readonly<Record<string, readonly SenzaiPerturbedLoadingItem[]>>;
  readonly perturbedConfidenceByLatentId: Readonly<Record<string, number | null>>;
  readonly diffEntries: readonly SenzaiVertexDiffEntry[];
  readonly explanationRules: readonly string[];
}

export interface SenzaiObjectViewCardDescriptor {
  readonly objectType: 'LatentEntityHypothesis';
  readonly rid: string;
  readonly latentId: string;
  readonly title: string;
  readonly domainSummary: string;
  readonly epistemicBanner: Readonly<{
    readonly status: 'hypothesis';
    readonly observedPromotion: 'forbidden';
    readonly dataEqualsAuthority: false;
    readonly authorityNotice: typeof SENZAI_AUTHORITY_NOTICE;
    readonly accentHex: string;
  }>;
  readonly geoAnchor: Readonly<{
    readonly lat: number;
    readonly lon: number;
    readonly areaCode: string;
    readonly label: string;
    readonly scaleLevel: typeof SENZAI_OVERLAY_ACTIVE_SCALE;
  }>;
  readonly extractionMeta: Readonly<{
    readonly extractionMethod: string;
    readonly relationKind: string;
    readonly dataOrigin: string;
    readonly confidence: number | null;
    readonly confidenceLabel: string;
    readonly perturbedConfidence: number | null;
    readonly validFrom: string;
    readonly validTo: string;
  }>;
  readonly indicatorLoadings: readonly Readonly<{
    readonly loadingId: string;
    readonly seriesId: string;
    readonly indicatorKind: string;
    readonly areaCode: string | null;
    readonly unit: string | null;
    readonly proxyValue: number | null;
    readonly lagPeriods: number;
    readonly weight: number;
    readonly perturbedWeight: number | null;
    readonly excludedByWhatIf: boolean;
    readonly explainedVarianceShare: number | null;
  }>[];
  readonly entityLinks: readonly SenzaiOverlayEntityLinkItem[];
  readonly lineageTransitions: Readonly<{
    readonly singlePrimaryKeyForced: false;
    readonly hasSplit: boolean;
    readonly hasMerge: boolean;
    readonly incoming: readonly SenzaiOverlayArc[];
    readonly outgoing: readonly SenzaiOverlayArc[];
  }>;
  readonly falsifiers: readonly string[];
  readonly guardrails: typeof SENZAI_OVERLAY_GUARDRAILS;
}

export interface BuildSenzaiGlobeOverlayInput {
  readonly activeScale: string;
  readonly bundle?: SenzaiOverlayBundleInput;
  readonly getBundle?: () => SenzaiOverlayBundleInput;
  readonly projectionMode?: EarthMapProjectionMode;
  readonly theme?: YataverseTheme;
  readonly selectedLatentId?: string | null;
  readonly whatIfPerturbation?: SenzaiVertexWhatIfPerturbation | null;
}

export interface SenzaiGlobeOverlayInactiveResult {
  readonly schemaVersion: typeof SENZAI_OVERLAY_SCHEMA_VERSION;
  readonly active: false;
  readonly activeScale: string;
  readonly requiredScale: typeof SENZAI_OVERLAY_ACTIVE_SCALE;
  readonly projectionMode: EarthMapProjectionMode;
  readonly deckView: '_GlobeView' | 'MapView';
  readonly theme: YataverseTheme;
  readonly layers: readonly [];
  readonly computedNodes: 0;
  readonly computedArcs: 0;
  readonly nodes: readonly [];
  readonly arcs: readonly [];
  readonly objectViewCard: null;
  readonly whatIfResult: null;
  readonly guardrails: typeof SENZAI_OVERLAY_GUARDRAILS;
}

export interface SenzaiGlobeOverlayActiveResult {
  readonly schemaVersion: typeof SENZAI_OVERLAY_SCHEMA_VERSION;
  readonly active: true;
  readonly activeScale: typeof SENZAI_OVERLAY_ACTIVE_SCALE;
  readonly requiredScale: typeof SENZAI_OVERLAY_ACTIVE_SCALE;
  readonly projectionMode: EarthMapProjectionMode;
  readonly deckView: '_GlobeView' | 'MapView';
  readonly theme: YataverseTheme;
  readonly layers: readonly SenzaiDeckLayerDescriptor[];
  readonly computedNodes: number;
  readonly computedArcs: number;
  readonly nodes: readonly SenzaiOverlayNode[];
  readonly arcs: readonly SenzaiOverlayArc[];
  readonly objectViewCard: SenzaiObjectViewCardDescriptor | null;
  readonly whatIfResult: SenzaiVertexWhatIfResult | null;
  readonly guardrails: typeof SENZAI_OVERLAY_GUARDRAILS;
}

export type SenzaiGlobeOverlayResult =
  | SenzaiGlobeOverlayInactiveResult
  | SenzaiGlobeOverlayActiveResult;

// ── Browser-Safe Fail-Closed Validators ──────────────────────────────────────

const FORBIDDEN_VERDICT_KEYS = new Set([
  'verdict',
  'guilt',
  'guiltscore',
  'accusationscore',
  'fraudscore',
  'fraudconfirmed',
  'culpability',
  'criminalintent',
  'malfeasancescore',
  'intentverdict',
  'liabilityscore',
  'sanctiondecision',
  'prosecutionscore',
]);
const FORBIDDEN_VERDICT_RE = /verdict|guilt|accusation|fraud|culpab|malfeasance|indict|prosecut/i;

const FORBIDDEN_PII_KEYS = new Set([
  'email',
  'emailaddress',
  'phone',
  'phonenumber',
  'mobilenumber',
  'ssn',
  'socialsecuritynumber',
  'mynumber',
  'mynumbercard',
  'nationalid',
  'passportnumber',
  'streetaddress',
  'homeaddress',
  'fullname',
  'patientname',
  'personname',
  'birthdate',
  'dateofbirth',
  'ipaddress',
  'creditcard',
  'bankaccount',
  'pii',
  'personaldata',
  'piipayload',
]);
const FORBIDDEN_PII_RE = /(?:^|[_-])(?:email|phone|mobile|ssn|mynumber|passport|patient|birthdate|dob|bankaccount|creditcard|personaldata|piipayload)(?:$|[_-])/i;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function round4(value: number): number {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertNoForbiddenKeys(value: unknown, pathPrefix = '$'): void {
  const visit = (node: unknown, currentPath: string, depth: number): void => {
    if (depth > 16 || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        visit(node[i], `${currentPath}[${i}]`, depth + 1);
      }
      return;
    }
    const obj = node as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      const lower = key.toLowerCase();
      if (key !== 'verdictProhibited' && (FORBIDDEN_VERDICT_KEYS.has(lower) || FORBIDDEN_VERDICT_RE.test(key))) {
        throw new Error(`senzai-overlay-forbidden-verdict-field: ${currentPath}.${key}`);
      }
      if (key !== 'piiExcluded' && (FORBIDDEN_PII_KEYS.has(lower) || FORBIDDEN_PII_RE.test(key))) {
        throw new Error(`senzai-overlay-forbidden-pii-field: ${currentPath}.${key}`);
      }
      visit(obj[key], `${currentPath}.${key}`, depth + 1);
    }
  };
  visit(value, pathPrefix, 0);
}

function parseNonEmptyFalsifiers(raw: unknown, path: string): readonly string[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error(`senzai-overlay-empty-falsifiers: ${path}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`senzai-overlay-invalid-falsifiers-json: ${path}`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`senzai-overlay-empty-falsifiers: ${path}`);
  }
  const items: string[] = [];
  for (let i = 0; i < parsed.length; i += 1) {
    const entry = parsed[i];
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      throw new Error(`senzai-overlay-invalid-falsifier-entry: ${path}[${i}]`);
    }
    items.push(entry.trim());
  }
  return Object.freeze(items);
}

function dedupeStrings(lists: readonly (readonly string[])[]): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (!seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
  }
  return Object.freeze(out);
}

function assertCommonRecordGuards(record: Record<string, unknown>, path: string): void {
  if (record.proposalOnly !== undefined && record.proposalOnly !== true) {
    throw new Error(`senzai-overlay-invalid-guardrail: ${path}.proposalOnly must be true`);
  }
  if (record.grantsAuthority !== undefined && record.grantsAuthority !== false) {
    throw new Error(`senzai-overlay-invalid-guardrail: ${path}.grantsAuthority must be false`);
  }
  if (record.dataEqualsAuthority !== undefined && record.dataEqualsAuthority !== false) {
    throw new Error(`senzai-overlay-invalid-guardrail: ${path}.dataEqualsAuthority must be false`);
  }
  if (record.executionEnabled !== undefined && record.executionEnabled !== false) {
    throw new Error(`senzai-overlay-invalid-guardrail: ${path}.executionEnabled must be false`);
  }
  if (record.verdictProhibited !== undefined && record.verdictProhibited !== true) {
    throw new Error(`senzai-overlay-invalid-guardrail: ${path}.verdictProhibited must be true`);
  }
  if (record.piiExcluded !== undefined && record.piiExcluded !== true) {
    throw new Error(`senzai-overlay-invalid-guardrail: ${path}.piiExcluded must be true`);
  }
  if (record.fullTextBytesHeld !== undefined && record.fullTextBytesHeld !== 0) {
    throw new Error(`senzai-overlay-invalid-guardrail: ${path}.fullTextBytesHeld must be 0`);
  }
  if (record.scaleLevel !== undefined && record.scaleLevel !== SENZAI_OVERLAY_ACTIVE_SCALE) {
    throw new Error(`senzai-l0-scale-rejected: ${path}.scaleLevel must be ${SENZAI_OVERLAY_ACTIVE_SCALE}`);
  }
}

function validateAndProjectOverlayBundle(raw: unknown): {
  readonly nodes: readonly SenzaiOverlayNode[];
  readonly arcs: readonly SenzaiOverlayArc[];
} {
  if (!isPlainRecord(raw)) {
    throw new Error('senzai-overlay-invalid-bundle: expected plain object');
  }
  assertNoForbiddenKeys(raw);

  const proxySeries = Array.isArray(raw.proxySeries) ? raw.proxySeries : null;
  const hypotheses = Array.isArray(raw.hypotheses) ? raw.hypotheses : null;
  const loadings = Array.isArray(raw.loadings) ? raw.loadings : null;
  const entityLinks = Array.isArray(raw.entityLinks) ? raw.entityLinks : null;
  const lineageAssertions = Array.isArray(raw.lineageAssertions) ? raw.lineageAssertions : null;
  if (!proxySeries || !hypotheses || !loadings || !entityLinks || !lineageAssertions) {
    throw new Error('senzai-overlay-invalid-bundle: all 5 collections are required arrays');
  }

  const seriesById = new Map<string, SenzaiOverlayProxySeriesInput>();
  for (let i = 0; i < proxySeries.length; i += 1) {
    const s = proxySeries[i];
    if (!isPlainRecord(s)) throw new Error(`senzai-overlay-invalid-bundle: proxySeries[${i}] must be an object`);
    assertCommonRecordGuards(s, `proxySeries[${i}]`);
    if (typeof s.seriesId !== 'string' || !s.seriesId.trim()) {
      throw new Error(`senzai-overlay-invalid-bundle: proxySeries[${i}].seriesId required`);
    }
    if (s.value !== null && (typeof s.value !== 'number' || !Number.isFinite(s.value))) {
      throw new Error(`senzai-overlay-invalid-bundle: proxySeries[${i}].value must be finite number or null`);
    }
    seriesById.set(s.seriesId, s as unknown as SenzaiOverlayProxySeriesInput);
  }

  const hypIds = new Set<string>();
  const validatedHyps: SenzaiOverlayHypothesisInput[] = [];
  const falsifiersByLatent = new Map<string, readonly string[]>();

  for (let i = 0; i < hypotheses.length; i += 1) {
    const h = hypotheses[i];
    const p = `hypotheses[${i}]`;
    if (!isPlainRecord(h)) throw new Error(`senzai-overlay-invalid-bundle: ${p} must be an object`);
    if (h.scaleLevel !== SENZAI_OVERLAY_ACTIVE_SCALE) {
      throw new Error(`senzai-l0-scale-rejected: ${p}.scaleLevel must be ${SENZAI_OVERLAY_ACTIVE_SCALE}`);
    }
    assertCommonRecordGuards(h, p);
    if (typeof h.latentId !== 'string' || !h.latentId.trim()) {
      throw new Error(`senzai-overlay-invalid-bundle: ${p}.latentId required`);
    }
    if (hypIds.has(h.latentId)) {
      throw new Error(`senzai-overlay-invalid-bundle: duplicate latentId ${h.latentId}`);
    }
    if (h.epistemicStatus !== 'hypothesis' || h.observedPromotion !== 'forbidden') {
      throw new Error(`senzai-overlay-observed-promotion-forbidden: ${p}`);
    }
    if (h.verdictProhibited !== true || h.proposalOnly !== true || h.grantsAuthority !== false || h.dataEqualsAuthority !== false || h.piiExcluded !== true || h.fullTextBytesHeld !== 0) {
      throw new Error(`senzai-overlay-invalid-guardrail: ${p} missing mandatory safety flags`);
    }
    if (h.confidence !== null && (typeof h.confidence !== 'number' || !Number.isFinite(h.confidence) || h.confidence < 0 || h.confidence > 1)) {
      throw new Error(`senzai-overlay-invalid-bundle: ${p}.confidence must be in [0, 1] or null`);
    }
    if (!Array.isArray(h.geoRefs) || h.geoRefs.length === 0) {
      throw new Error(`senzai-overlay-invalid-bundle: ${p}.geoRefs must be non-empty`);
    }
    const geo0 = h.geoRefs[0];
    if (!isPlainRecord(geo0) || typeof geo0.lat !== 'number' || !Number.isFinite(geo0.lat) || geo0.lat < -90 || geo0.lat > 90 || typeof geo0.lon !== 'number' || !Number.isFinite(geo0.lon) || geo0.lon < -180 || geo0.lon > 180 || typeof geo0.areaCode !== 'string' || !geo0.areaCode.trim() || typeof geo0.label !== 'string' || !geo0.label.trim()) {
      throw new Error(`senzai-overlay-invalid-bundle: ${p}.geoRefs[0] invalid`);
    }
    const falsifiers = parseNonEmptyFalsifiers(h.falsifiersJson, `${p}.falsifiersJson`);
    hypIds.add(h.latentId);
    falsifiersByLatent.set(h.latentId, falsifiers);
    validatedHyps.push(h as unknown as SenzaiOverlayHypothesisInput);
  }

  const outgoingCounts = new Map<string, number>();
  const incomingCounts = new Map<string, number>();
  for (let i = 0; i < lineageAssertions.length; i += 1) {
    const a = lineageAssertions[i];
    const p = `lineageAssertions[${i}]`;
    if (!isPlainRecord(a)) throw new Error(`senzai-overlay-invalid-bundle: ${p} must be an object`);
    assertCommonRecordGuards(a, p);
    if (a.singlePrimaryKeyForced !== false) {
      throw new Error(`senzai-overlay-single-pk-forbidden: ${p}.singlePrimaryKeyForced must be false`);
    }
    if (typeof a.fromLatentId !== 'string' || !hypIds.has(a.fromLatentId) || typeof a.toLatentId !== 'string' || !hypIds.has(a.toLatentId)) {
      throw new Error(`senzai-overlay-invalid-bundle: ${p} references unknown latentId`);
    }
    if (a.coassignmentScore !== null && (typeof a.coassignmentScore !== 'number' || !Number.isFinite(a.coassignmentScore) || a.coassignmentScore < 0 || a.coassignmentScore > 1)) {
      throw new Error(`senzai-overlay-invalid-bundle: ${p}.coassignmentScore must be in [0, 1] or null`);
    }
    outgoingCounts.set(a.fromLatentId, (outgoingCounts.get(a.fromLatentId) ?? 0) + 1);
    incomingCounts.set(a.toLatentId, (incomingCounts.get(a.toLatentId) ?? 0) + 1);
  }

  const loadingsByLatent = new Map<string, SenzaiOverlayLoadingItem[]>();
  const originsByLatent = new Map<string, Set<string>>();
  for (let i = 0; i < loadings.length; i += 1) {
    const l = loadings[i];
    const p = `loadings[${i}]`;
    if (!isPlainRecord(l)) throw new Error(`senzai-overlay-invalid-bundle: ${p} must be an object`);
    assertCommonRecordGuards(l, p);
    if (typeof l.latentId !== 'string' || !hypIds.has(l.latentId)) {
      throw new Error(`senzai-overlay-invalid-bundle: ${p}.latentId unknown`);
    }
    if (typeof l.seriesId !== 'string' || !seriesById.has(l.seriesId)) {
      throw new Error(`senzai-overlay-invalid-bundle: ${p}.seriesId unknown`);
    }
    if (typeof l.weight !== 'number' || !Number.isFinite(l.weight)) {
      throw new Error(`senzai-overlay-invalid-bundle: ${p}.weight must be finite`);
    }
    const series = seriesById.get(l.seriesId)!;
    const list = loadingsByLatent.get(l.latentId) ?? [];
    list.push(Object.freeze({
      loadingId: String(l.loadingId),
      seriesId: series.seriesId,
      indicatorKind: String(l.indicatorKind),
      areaCode: series.areaCode,
      unit: series.unit,
      proxyValue: series.value ?? null,
      lagPeriods: Number(l.lagPeriods),
      weight: l.weight,
      explainedVarianceShare: (l.explainedVarianceShare as number | null) ?? null,
      dataOrigin: series.dataOrigin,
    }));
    loadingsByLatent.set(l.latentId, list);
    const originSet = originsByLatent.get(l.latentId) ?? new Set<string>();
    originSet.add(series.dataOrigin);
    originsByLatent.set(l.latentId, originSet);
  }

  const linksByLatent = new Map<string, SenzaiOverlayEntityLinkItem[]>();
  for (let i = 0; i < entityLinks.length; i += 1) {
    const k = entityLinks[i];
    const p = `entityLinks[${i}]`;
    if (!isPlainRecord(k)) throw new Error(`senzai-overlay-invalid-bundle: ${p} must be an object`);
    assertCommonRecordGuards(k, p);
    if (typeof k.latentId !== 'string' || !hypIds.has(k.latentId)) {
      throw new Error(`senzai-overlay-invalid-bundle: ${p}.latentId unknown`);
    }
    if (k.epistemicStatus !== 'hypothesis' || k.observedPromotion !== 'forbidden') {
      throw new Error(`senzai-overlay-observed-promotion-forbidden: ${p}`);
    }
    const list = linksByLatent.get(k.latentId) ?? [];
    list.push(Object.freeze({
      linkId: String(k.linkId),
      targetDomain: String(k.targetDomain),
      targetEntityId: String(k.targetEntityId),
      relationKind: String(k.relationKind),
      epistemicStatus: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      promptSha256: (k.promptSha256 as string | null) ?? null,
      evidenceDigest: String(k.evidenceDigest),
    }));
    linksByLatent.set(k.latentId, list);
  }

  const sortedHyps = [...validatedHyps].sort((a, b) => compareStrings(a.latentId, b.latentId));
  const nodes: SenzaiOverlayNode[] = [];
  const nodeByLatent = new Map<string, SenzaiOverlayNode>();

  for (const h of sortedHyps) {
    const geo0 = h.geoRefs[0]!;
    const origins = [...(originsByLatent.get(h.latentId) ?? new Set<string>())].sort(compareStrings);
    const dataOrigin = origins.length === 0 ? 'unmeasured' : origins.length === 1 ? origins[0]! : 'mixed';
    const sortedLoadings = (loadingsByLatent.get(h.latentId) ?? []).sort((a, b) => compareStrings(a.loadingId, b.loadingId));
    const sortedLinks = (linksByLatent.get(h.latentId) ?? []).sort((a, b) => compareStrings(a.linkId, b.linkId));
    const node: SenzaiOverlayNode = Object.freeze({
      id: `senzai-node:${h.latentId}`,
      latentId: h.latentId,
      rid: `${SENZAI_ONTOLOGY_RID_PREFIX}${h.latentId}`,
      label: h.label,
      domainSummary: h.domainSummary,
      scaleLevel: SENZAI_OVERLAY_ACTIVE_SCALE,
      lat: geo0.lat,
      lon: geo0.lon,
      areaCode: geo0.areaCode,
      geoLabel: geo0.label,
      position: Object.freeze([geo0.lon, geo0.lat] as const),
      extractionMethod: h.extractionMethod,
      relationKind: h.relationKind,
      confidence: h.confidence ?? null,
      validFrom: h.validFrom,
      validTo: h.validTo,
      epistemicStatus: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      verdictProhibited: true as const,
      proposalOnly: true as const,
      grantsAuthority: false as const,
      dataEqualsAuthority: false as const,
      piiExcluded: true as const,
      fullTextBytesHeld: 0 as const,
      falsifiers: falsifiersByLatent.get(h.latentId)!,
      dataOrigin,
      loadings: Object.freeze(sortedLoadings),
      entityLinks: Object.freeze(sortedLinks),
      outgoingBranchCount: outgoingCounts.get(h.latentId) ?? 0,
      incomingBranchCount: incomingCounts.get(h.latentId) ?? 0,
      inputsDigest: h.inputsDigest,
    });
    nodes.push(node);
    nodeByLatent.set(h.latentId, node);
  }

  const sortedLineage = [...(lineageAssertions as SenzaiOverlayLineageInput[])].sort((a, b) =>
    compareStrings(a.lineageId, b.lineageId),
  );
  const arcs: SenzaiOverlayArc[] = sortedLineage.map((a) => {
    const fromNode = nodeByLatent.get(a.fromLatentId)!;
    const toNode = nodeByLatent.get(a.toLatentId)!;
    return Object.freeze({
      id: `senzai-arc:${a.lineageId}`,
      lineageId: a.lineageId,
      fromLatentId: a.fromLatentId,
      toLatentId: a.toLatentId,
      transitionKind: a.transitionKind,
      sourcePosition: fromNode.position,
      targetPosition: toNode.position,
      fromAreaCode: fromNode.areaCode,
      toAreaCode: toNode.areaCode,
      windowFrom: a.windowFrom,
      windowTo: a.windowTo,
      coassignmentScore: a.coassignmentScore ?? null,
      fromBranchCount: outgoingCounts.get(a.fromLatentId) ?? 0,
      toBranchCount: incomingCounts.get(a.toLatentId) ?? 0,
      singlePrimaryKeyForced: false as const,
      epistemicStatus: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      proposalOnly: true as const,
      grantsAuthority: false as const,
      dataEqualsAuthority: false as const,
      piiExcluded: true as const,
      fullTextBytesHeld: 0 as const,
      falsifiers: dedupeStrings([fromNode.falsifiers, toNode.falsifiers]),
    });
  });

  return {
    nodes: Object.freeze(nodes),
    arcs: Object.freeze(arcs),
  };
}

// ── Public Scale Bridge, What-if Hook, Object View Card & Overlay Builder ───

/** Maps CosmicScaleId (`earth`..`cosmos`) to Senzai scaleLevel token (`L0-earth-surface`..`L4-cosmos`). */
export function cosmicScaleToSenzaiScaleLevel(
  scale: CosmicScaleId,
): 'L0-earth-surface' | 'L1-earth-moon' | 'L2-solar-system' | 'L3-milky-way' | 'L4-cosmos' {
  if (scale === 'earth') return 'L0-earth-surface';
  if (scale === 'earth-moon') return 'L1-earth-moon';
  if (scale === 'solar-system') return 'L2-solar-system';
  if (scale === 'milky-way') return 'L3-milky-way';
  return 'L4-cosmos';
}

/** Pure, immutable Vertex What-if perturbation hook (`proposalOnly: true`, never mutates inputs). */
export function evaluateSenzaiVertexWhatIf(input: {
  readonly nodes: readonly SenzaiOverlayNode[];
  readonly arcs: readonly SenzaiOverlayArc[];
  readonly perturbation: SenzaiVertexWhatIfPerturbation;
}): SenzaiVertexWhatIfResult {
  const p = input.perturbation;
  const multipliersRaw = p.indicatorWeightMultipliers ?? {};
  const cleanMultipliers: Record<string, number> = {};
  for (const key of Object.keys(multipliersRaw).sort(compareStrings)) {
    const val = multipliersRaw[key];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
      throw new Error(`senzai-whatif-invalid-perturbation: multiplier for "${key}" must be a non-negative finite number`);
    }
    cleanMultipliers[key] = round4(val);
  }
  const confidenceDelta = p.confidenceDelta ?? 0;
  if (typeof confidenceDelta !== 'number' || !Number.isFinite(confidenceDelta)) {
    throw new Error('senzai-whatif-invalid-perturbation: confidenceDelta must be finite');
  }
  const excludedList = [...new Set(p.excludeIndicatorKinds ?? [])].sort(compareStrings);
  const excludedSet = new Set(excludedList);
  const targetLatentId = p.targetLatentId ?? null;

  const perturbedLoadingsByLatentId: Record<string, readonly SenzaiPerturbedLoadingItem[]> = {};
  const perturbedConfidenceByLatentId: Record<string, number | null> = {};
  const diffEntries: SenzaiVertexDiffEntry[] = [];

  for (const node of input.nodes) {
    const targeted = targetLatentId === null || node.latentId === targetLatentId;
    const loadingItems: SenzaiPerturbedLoadingItem[] = [];
    let baseAbsSum = 0;
    let pertAbsSum = 0;
    let activePertCount = 0;

    for (const l of node.loadings) {
      baseAbsSum += Math.abs(l.weight);
      const excluded = targeted && excludedSet.has(l.indicatorKind);
      const multiplier = targeted && Object.prototype.hasOwnProperty.call(cleanMultipliers, l.indicatorKind)
        ? cleanMultipliers[l.indicatorKind]!
        : 1;
      const perturbedWeight = excluded ? 0 : round4(l.weight * multiplier);
      if (!excluded) {
        pertAbsSum += Math.abs(perturbedWeight);
        activePertCount += 1;
      }
      loadingItems.push(Object.freeze({
        loadingId: l.loadingId,
        indicatorKind: l.indicatorKind,
        baselineWeight: l.weight,
        perturbedWeight,
        multiplier,
        excluded,
      }));
    }

    // Preserve unmeasured null confidence (never coerce null to 0).
    const afterConfidence = node.confidence === null
      ? null
      : targeted
        ? round4(clamp01(node.confidence + confidenceDelta))
        : node.confidence;

    const beforeMeanAbs = node.loadings.length > 0 ? round4(baseAbsSum / node.loadings.length) : null;
    const afterMeanAbs = activePertCount > 0 ? round4(pertAbsSum / activePertCount) : null;

    perturbedLoadingsByLatentId[node.latentId] = Object.freeze(loadingItems);
    perturbedConfidenceByLatentId[node.latentId] = afterConfidence;

    const changed = afterConfidence !== node.confidence
      || activePertCount !== node.loadings.length
      || afterMeanAbs !== beforeMeanAbs;
    if (changed) {
      diffEntries.push(Object.freeze({
        objectType: 'LatentEntityHypothesis' as const,
        primaryKey: node.latentId,
        before: Object.freeze({
          confidence: node.confidence,
          activeLoadingCount: node.loadings.length,
          meanAbsWeight: beforeMeanAbs,
        }),
        after: Object.freeze({
          confidence: afterConfidence,
          activeLoadingCount: activePertCount,
          meanAbsWeight: afterMeanAbs,
        }),
      }));
    }
  }

  const scenarioLabel = p.scenarioLabel?.trim() || 'senzai-whatif-perturbation';
  const explanationRules: string[] = [
    `Scope: ${targetLatentId ? `hypothesis ${targetLatentId}` : `all ${input.nodes.length} L0 hypotheses`}.`,
    `Active lineage arcs preserved: ${input.arcs.length} (singlePrimaryKeyForced=false).`,
    `Perturbed hypotheses: ${diffEntries.length}; unmeasured null confidences remain null.`,
    SENZAI_AUTHORITY_NOTICE,
  ];

  return Object.freeze({
    scenarioLabel,
    proposalOnly: true as const,
    grantsAuthority: false as const,
    dataEqualsAuthority: false as const,
    epistemicStatus: 'hypothesis' as const,
    observedPromotion: 'forbidden' as const,
    verdictProhibited: true as const,
    mutatesSourceSnapshot: false as const,
    targetLatentId,
    indicatorWeightMultipliers: Object.freeze(cleanMultipliers),
    confidenceDelta: round4(confidenceDelta),
    excludeIndicatorKinds: Object.freeze(excludedList),
    perturbedLoadingsByLatentId: Object.freeze(perturbedLoadingsByLatentId),
    perturbedConfidenceByLatentId: Object.freeze(perturbedConfidenceByLatentId),
    diffEntries: Object.freeze(diffEntries),
    explanationRules: Object.freeze(explanationRules),
  });
}

/** Builds a Palantir-compatible Object View card descriptor for a latent entity hypothesis. */
export function buildSenzaiObjectViewCard(
  node: SenzaiOverlayNode,
  arcs: readonly SenzaiOverlayArc[],
  whatIfResult?: SenzaiVertexWhatIfResult | null,
  theme: YataverseTheme = 'paper',
): SenzaiObjectViewCardDescriptor {
  const palette = SENZAI_INK_WASHI_PALETTE[theme];
  const incoming = arcs.filter((a) => a.toLatentId === node.latentId);
  const outgoing = arcs.filter((a) => a.fromLatentId === node.latentId);
  const pertLoadings = whatIfResult?.perturbedLoadingsByLatentId[node.latentId] ?? [];
  const pertById = new Map(pertLoadings.map((item) => [item.loadingId, item] as const));
  const pertConf = whatIfResult ? (whatIfResult.perturbedConfidenceByLatentId[node.latentId] ?? null) : null;

  return Object.freeze({
    objectType: 'LatentEntityHypothesis' as const,
    rid: node.rid,
    latentId: node.latentId,
    title: node.label,
    domainSummary: node.domainSummary,
    epistemicBanner: Object.freeze({
      status: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      dataEqualsAuthority: false as const,
      authorityNotice: SENZAI_AUTHORITY_NOTICE,
      accentHex: palette.vermilionHex,
    }),
    geoAnchor: Object.freeze({
      lat: node.lat,
      lon: node.lon,
      areaCode: node.areaCode,
      label: node.geoLabel,
      scaleLevel: SENZAI_OVERLAY_ACTIVE_SCALE,
    }),
    extractionMeta: Object.freeze({
      extractionMethod: node.extractionMethod,
      relationKind: node.relationKind,
      dataOrigin: node.dataOrigin,
      confidence: node.confidence,
      confidenceLabel: node.confidence === null ? 'unmeasured' : `${Math.round(node.confidence * 100)}%`,
      perturbedConfidence: pertConf,
      validFrom: node.validFrom,
      validTo: node.validTo,
    }),
    indicatorLoadings: Object.freeze(node.loadings.map((l) => {
      const pert = pertById.get(l.loadingId);
      return Object.freeze({
        loadingId: l.loadingId,
        seriesId: l.seriesId,
        indicatorKind: l.indicatorKind,
        areaCode: l.areaCode,
        unit: l.unit,
        proxyValue: l.proxyValue,
        lagPeriods: l.lagPeriods,
        weight: l.weight,
        perturbedWeight: pert ? pert.perturbedWeight : null,
        excludedByWhatIf: pert ? pert.excluded : false,
        explainedVarianceShare: l.explainedVarianceShare,
      });
    })),
    entityLinks: node.entityLinks,
    lineageTransitions: Object.freeze({
      singlePrimaryKeyForced: false as const,
      hasSplit: outgoing.some((a) => a.transitionKind === 'split') || outgoing.length > 1,
      hasMerge: incoming.some((a) => a.transitionKind === 'merge') || incoming.length > 1,
      incoming: Object.freeze(incoming),
      outgoing: Object.freeze(outgoing),
    }),
    falsifiers: node.falsifiers,
    guardrails: SENZAI_OVERLAY_GUARDRAILS,
  });
}

/**
 * Scale-gated browser-safe deck.gl overlay builder for Senzai Latent Entities.
 *
 * Returns `{ active: false, layers: [], computedNodes: 0, computedArcs: 0 }` immediately
 * whenever `activeScale !== "L0-earth-surface"` (zero L1-L4 reads or compute).
 */
export function buildSenzaiGlobeOverlay(
  input: BuildSenzaiGlobeOverlayInput,
): SenzaiGlobeOverlayResult {
  const projectionMode: EarthMapProjectionMode = input.projectionMode ?? DEFAULT_EARTH_MAP_PROJECTION;
  const deckView: '_GlobeView' | 'MapView' = projectionMode === 'globe' ? '_GlobeView' : 'MapView';
  const theme: YataverseTheme = input.theme ?? 'paper';

  // Strict Cosmic-Scale Lazy LOD short-circuit: ZERO bundle reads & ZERO compute on L1-L4.
  if (input.activeScale !== SENZAI_OVERLAY_ACTIVE_SCALE) {
    return Object.freeze({
      schemaVersion: SENZAI_OVERLAY_SCHEMA_VERSION,
      active: false as const,
      activeScale: input.activeScale,
      requiredScale: SENZAI_OVERLAY_ACTIVE_SCALE,
      projectionMode,
      deckView,
      theme,
      layers: Object.freeze([] as const),
      computedNodes: 0 as const,
      computedArcs: 0 as const,
      nodes: Object.freeze([] as const),
      arcs: Object.freeze([] as const),
      objectViewCard: null,
      whatIfResult: null,
      guardrails: SENZAI_OVERLAY_GUARDRAILS,
    });
  }

  const rawBundle = input.bundle ?? input.getBundle?.();
  if (!rawBundle) {
    throw new Error('senzai-overlay-missing-bundle: L0 overlay requires bundle or getBundle');
  }

  const { nodes, arcs } = validateAndProjectOverlayBundle(rawBundle);
  const palette = SENZAI_INK_WASHI_PALETTE[theme];
  const whatIfResult = input.whatIfPerturbation
    ? evaluateSenzaiVertexWhatIf({
        nodes,
        arcs,
        perturbation: input.whatIfPerturbation,
      })
    : null;

  const layers: SenzaiDeckLayerDescriptor[] = [
    Object.freeze({
      id: 'senzai-l0-hypothesis-outer-rings',
      layerType: 'ScatterplotLayer' as const,
      deckView,
      theme,
      pickable: true as const,
      data: nodes,
      props: Object.freeze({
        radiusUnits: 'pixels',
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 2,
        getFillColor: palette.vermilionFillRgba,
        getLineColor: palette.vermilionRgba,
        getPosition: (d: SenzaiOverlayNode) => d.position,
        getRadius: (d: SenzaiOverlayNode) => (d.confidence === null ? 11 : 10 + Math.round(d.confidence * 6)),
      }),
    }),
    Object.freeze({
      id: 'senzai-l0-hypothesis-cores',
      layerType: 'ScatterplotLayer' as const,
      deckView,
      theme,
      pickable: true as const,
      data: nodes,
      props: Object.freeze({
        radiusUnits: 'pixels',
        filled: true,
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: 1.5,
        getFillColor: palette.inkRgba,
        getLineColor: palette.washiRgba,
        getPosition: (d: SenzaiOverlayNode) => d.position,
        getRadius: (d: SenzaiOverlayNode) => (input.selectedLatentId === d.latentId ? 6 : 4.5),
      }),
    }),
    Object.freeze({
      id: 'senzai-l0-lineage-arcs',
      layerType: 'ArcLayer' as const,
      deckView,
      theme,
      pickable: true as const,
      data: arcs,
      props: Object.freeze({
        greatCircle: projectionMode === 'globe',
        widthUnits: 'pixels',
        getSourcePosition: (a: SenzaiOverlayArc) => a.sourcePosition,
        getTargetPosition: (a: SenzaiOverlayArc) => a.targetPosition,
        getWidth: (a: SenzaiOverlayArc) => (a.transitionKind === 'split' || a.transitionKind === 'merge' ? 2.4 : 1.5),
        getSourceColor: (a: SenzaiOverlayArc) => (a.transitionKind === 'split' || a.transitionKind === 'merge' ? palette.arcBranchRgba : palette.arcPersistRgba),
        getTargetColor: (a: SenzaiOverlayArc) => (a.transitionKind === 'split' || a.transitionKind === 'merge' ? palette.vermilionRgba : palette.mutedRgba),
      }),
    }),
  ];

  let targetNode: SenzaiOverlayNode | null = null;
  if (input.selectedLatentId === null) {
    targetNode = null;
  } else if (typeof input.selectedLatentId === 'string') {
    targetNode = nodes.find((n) => n.latentId === input.selectedLatentId) ?? null;
  } else {
    targetNode = nodes[0] ?? null;
  }
  const objectViewCard = targetNode
    ? buildSenzaiObjectViewCard(targetNode, arcs, whatIfResult, theme)
    : null;

  return Object.freeze({
    schemaVersion: SENZAI_OVERLAY_SCHEMA_VERSION,
    active: true as const,
    activeScale: SENZAI_OVERLAY_ACTIVE_SCALE,
    requiredScale: SENZAI_OVERLAY_ACTIVE_SCALE,
    projectionMode,
    deckView,
    theme,
    layers: Object.freeze(layers),
    computedNodes: nodes.length,
    computedArcs: arcs.length,
    nodes,
    arcs,
    objectViewCard,
    whatIfResult,
    guardrails: SENZAI_OVERLAY_GUARDRAILS,
  });
}
