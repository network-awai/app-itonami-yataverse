// AWAI-5239: Extensible typed layer contracts for Yataverse Living Map Phases 2 and 3.
// Phase 1 ships live per-feed freshness, snapshot diffs with calm ink ripples, Tokyo flow motion,
// and point-click SQL delta cells. These minimal hooks let Phase 2 (bot ingest/commit DAG arcs)
// and Phase 3 (aggregate Latent Entity / Senzai forecast contours with proposalOnly boundary)
// plug in without refactoring EarthMapView or violating Data != Authority.
// Pure browser-safe TypeScript: zero node:* imports, zero DOM globals, zero external hosts.
import type { YataverseTheme } from '../atg/theme.mts';
import type { EarthMapProjectionMode } from './projection-mode.mts';
import type { SeamlessScaleBandId } from './seamless-scale-controller.mts';

export const LIVING_MAP_CONTRACTS_SCHEMA = 'yataverse.living-map-contracts/v1' as const;
export const LIVING_MAP_MIN_K_ANONYMITY = 15 as const;

export type LivingMapPhaseId =
  | 'phase-1-observed-delta'
  | 'phase-2-bot-dag-stream'
  | 'phase-3-latent-forecast';

export type LivingMapProvenanceKind =
  | 'observed'
  | 'pinned-fallback'
  | 'bot-commit'
  | 'hypothesis-proposal';

export interface LivingMapLayerContext {
  readonly activeScaleBand: SeamlessScaleBandId;
  readonly projection: EarthMapProjectionMode;
  readonly theme: YataverseTheme;
  readonly epochMs: number;
  readonly nowLocked: boolean;
  readonly livingMotionEnabled: boolean;
  readonly reducedMotion: boolean;
  readonly phaseSec: number;
}

// ── Phase 2 Contracts: Bot Ingest / Commit DAG Arcs & Event Stream ──

export type LivingBotRole = 'ingest' | 'commit' | 'verify' | 'forecast';

export interface LivingBotIngestArc {
  readonly id: string;
  readonly botId: string;
  readonly role: LivingBotRole;
  readonly fromLon: number;
  readonly fromLat: number;
  readonly toLon: number;
  readonly toLat: number;
  readonly targetRid: string;
  readonly commitCid: string;
  readonly commitSeq: number;
  readonly emittedAt: string;
  readonly durationMs: number;
  readonly provenance: 'observed' | 'bot-commit';
}

export interface LivingCommitLedgerEntry {
  readonly seq: number;
  readonly cid: string;
  readonly parentCid: string | null;
  readonly actorBotId: string;
  readonly summary: string;
  readonly domainId: string;
  readonly addedCount: number;
  readonly updatedCount: number;
  readonly observedAt: string;
  readonly epistemicStatus: 'observed' | 'hypothesis';
}

export interface LivingBotStreamHook {
  readonly phase: 'phase-2-bot-dag-stream';
  readonly enabled: boolean;
  readonly maxConcurrentArcs: number;
  readonly getArcs: (ctx: LivingMapLayerContext) => readonly LivingBotIngestArc[];
  readonly getRecentCommits: () => readonly LivingCommitLedgerEntry[];
}

// ── Phase 3 Contracts: Aggregate Latent Entity & Senzai Forecast Contours ──

export interface LivingLatentForecastContour {
  readonly rid: string;
  readonly latentId: string;
  readonly label: string;
  readonly lat: number;
  readonly lon: number;
  readonly horizonLabel: string;
  readonly baseIndex: number;
  readonly p10: number;
  readonly p50: number;
  readonly p90: number;
  readonly uncertaintyRadiusKm: number;
  readonly vectorDLon: number;
  readonly vectorDLat: number;
  readonly modelVersion: string;
  readonly kAnonymityMin: number;
  readonly individualRowsStored: false;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
}

export interface LivingForecastRibbonState {
  readonly active: boolean;
  readonly horizonLabel: string;
  readonly commitBasisSeq: number | null;
  readonly epistemicStatus: 'hypothesis';
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly notice: string;
}

export interface LivingHorizonSlotState {
  readonly futureEnabled: boolean;
  readonly phase3Ready: true;
  readonly supportedLabels: readonly string[];
  readonly selectedLabel: string | null;
  readonly epistemicStatus: 'hypothesis';
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
}

export function createDisabledHorizonSlotState(): LivingHorizonSlotState {
  return Object.freeze({
    futureEnabled: false,
    phase3Ready: true,
    supportedLabels: Object.freeze(['+24h', '+1y', '+10y'] as const),
    selectedLabel: null,
    epistemicStatus: 'hypothesis',
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
  });
}

export interface LivingLatentLayerHook {
  readonly phase: 'phase-3-latent-forecast';
  readonly enabled: boolean;
  readonly scaleGate: 'L0-earth-surface' | 'sub-earth-aggregate';
  readonly getRibbonState: (ctx: LivingMapLayerContext) => LivingForecastRibbonState;
  readonly getContours: (ctx: LivingMapLayerContext) => readonly LivingLatentForecastContour[];
}

export interface LivingMapExtensionRegistry {
  readonly botStream: LivingBotStreamHook | null;
  readonly latentForecast: LivingLatentLayerHook | null;
}

export function createEmptyLivingMapExtensionRegistry(): LivingMapExtensionRegistry {
  return Object.freeze({
    botStream: null,
    latentForecast: null,
  });
}

/**
 * Fail-closed guardrail check for any Phase 3 latent forecast contour before rendering.
 * Enforces Data != Authority (proposalOnly, non-promoted hypothesis) and aggregate privacy (k >= 15).
 */
export function assertLatentContourGuardrails(contour: LivingLatentForecastContour): { readonly ok: true } {
  if (!contour || typeof contour !== 'object') {
    throw new Error('living-map-latent-invalid: expected contour object');
  }
  if (!contour.rid || !contour.latentId) {
    throw new Error('living-map-latent-invalid: rid and latentId are required');
  }
  if (
    !Number.isFinite(contour.lat)
    || contour.lat < -90
    || contour.lat > 90
    || !Number.isFinite(contour.lon)
    || contour.lon < -180
    || contour.lon > 180
  ) {
    throw new Error('living-map-latent-invalid: coordinates out of WGS-84 bounds');
  }
  if (contour.proposalOnly !== true) {
    throw new Error('living-map-latent-guardrail: proposalOnly must be true');
  }
  if (contour.grantsAuthority !== false) {
    throw new Error('living-map-latent-guardrail: grantsAuthority must be false');
  }
  if (contour.dataEqualsAuthority !== false) {
    throw new Error('living-map-latent-guardrail: dataEqualsAuthority must be false');
  }
  if (contour.epistemicStatus !== 'hypothesis') {
    throw new Error('living-map-latent-guardrail: epistemicStatus must be hypothesis');
  }
  if (contour.observedPromotion !== 'forbidden') {
    throw new Error('living-map-latent-guardrail: observedPromotion must be forbidden');
  }
  if (contour.individualRowsStored !== false) {
    throw new Error('living-map-latent-guardrail: individualRowsStored must be false');
  }
  if (typeof contour.kAnonymityMin !== 'number' || !Number.isFinite(contour.kAnonymityMin) || contour.kAnonymityMin < LIVING_MAP_MIN_K_ANONYMITY) {
    throw new Error('living-map-latent-privacy: kAnonymityMin must be >= 15');
  }
  return { ok: true };
}
