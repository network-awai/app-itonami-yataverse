// AWAI-4749: Unified Sumi & Washi temporal control bar for L0 Earth → L4 Cosmos.
// Single crisp horizontal row showing Play/Pause, speed selector, time scrubber,
// Now button, t_phys / t_ledger readouts, and explicit scale-gated LOD receipt pill.
import type { ReactElement } from 'react';
import {
  COSMIC_REFERENCE_FRAMES,
  type ComputeBudgetReceipt,
} from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import {
  SUB_EARTH_SCALE_FRAMES,
  isSubEarthViewScale,
  type UnifiedScaleId,
} from './continuous-scale-zoom.mts';
import {
  SEAMLESS_BAND_SPEC_MAP,
  isPersistentMapBand,
  type SeamlessScaleBandId,
} from './seamless-scale-controller.mts';
import type { LivingHorizonSlotState } from './living-map-contracts.mts';

export interface TimelineSpeedOption {
  readonly label: string;
  readonly rateSecPerSec: number;
}

export const TIMELINE_SPEED_OPTIONS: readonly TimelineSpeedOption[] = Object.freeze([
  { label: '1×', rateSecPerSec: 1 },
  { label: '1h/s', rateSecPerSec: 3_600 },
  { label: '1d/s', rateSecPerSec: 86_400 },
  { label: '30d/s', rateSecPerSec: 2_592_000 },
  { label: '1y/s', rateSecPerSec: 31_557_600 },
  { label: '1Myr/s', rateSecPerSec: 3.15576e13 },
  { label: '100Myr/s', rateSecPerSec: 3.15576e15 },
]);

export interface TimelineBarProps {
  readonly activeScale: UnifiedScaleId;
  readonly activeScaleBand?: SeamlessScaleBandId;
  readonly epochMs: number;
  readonly anchorEpochMs: number;
  readonly formattedTime: string;
  readonly ledgerObservedAt: string;
  readonly playing: boolean;
  readonly playbackRateSecPerSec: number;
  readonly computeBudgetReceipt: ComputeBudgetReceipt;
  readonly sliderMinMs?: number;
  readonly sliderMaxMs?: number;
  readonly nowLocked?: boolean;
  readonly replayMode?: boolean;
  readonly replayCommitLabel?: string | null;
  readonly horizonSlot?: LivingHorizonSlotState | null;
  readonly livingPulseEnabled?: boolean;
  readonly reducedMotion?: boolean;
  readonly onToggleLivingPulse?: () => void;
  readonly onTogglePlay: () => void;
  readonly onChangeRate: (rateSecPerSec: number) => void;
  readonly onScrubEpochMs: (epochMs: number) => void;
  readonly onResetNow: () => void;
}

export function TimelineBar(props: TimelineBarProps): ReactElement {
  const isSubEarth = isSubEarthViewScale(props.activeScale);
  const frame = isSubEarth
    ? COSMIC_REFERENCE_FRAMES.earth
    : COSMIC_REFERENCE_FRAMES[props.activeScale];
  const subEarthMeta = isSubEarth ? SUB_EARTH_SCALE_FRAMES[props.activeScale] : null;
  const hasExplicitBounds =
    typeof props.sliderMinMs === 'number'
    && typeof props.sliderMaxMs === 'number'
    && props.sliderMaxMs > props.sliderMinMs;
  const minMs = hasExplicitBounds ? props.sliderMinMs! : props.anchorEpochMs - frame.sliderHalfSpanMs;
  const maxMs = hasExplicitBounds ? props.sliderMaxMs! : props.anchorEpochMs + frame.sliderHalfSpanMs;
  const spanMs = Math.max(1, maxMs - minMs);
  const rawSlider = hasExplicitBounds
    ? Math.round(((props.epochMs - minMs) / spanMs) * 2000 - 1000)
    : frame.sliderHalfSpanMs > 0
      ? Math.round(((props.epochMs - props.anchorEpochMs) / frame.sliderHalfSpanMs) * 1000)
      : 0;
  const sliderValue = Math.max(-1000, Math.min(1000, Number.isFinite(rawSlider) ? rawSlider : 0));
  const ledgerDate = props.ledgerObservedAt.slice(0, 10);

  const lodTitle = props.activeScaleBand && isPersistentMapBand(props.activeScaleBand)
    ? 'Active: ' + SEAMLESS_BAND_SPEC_MAP[props.activeScaleBand].label + ' (persistent MapView · 0 teardown)'
    : subEarthMeta
      ? 'Active: ' + subEarthMeta.label + ' (' + subEarthMeta.frameId + ') · 7 scales skipped'
      : 'Computed: '
        + props.computeBudgetReceipt.computedModules.join(', ')
        + ' | Skipped: '
        + props.computeBudgetReceipt.skippedModules.join(', ');

  return (
    <section
      className="yv-cosmic-timeline"
      data-testid="cosmic-timeline-bar"
      aria-label="Cosmic timeline controls"
    >
      <button
        type="button"
        className={props.playing ? 'yv-tl-btn yv-tl-btn-active' : 'yv-tl-btn'}
        data-testid="timeline-play-toggle"
        aria-label={props.playing ? 'Pause timeline' : 'Play timeline'}
        aria-pressed={props.playing}
        onClick={props.onTogglePlay}
      >
        {props.playing ? '⏸' : '▶'}
      </button>

      <select
        className="yv-tl-speed"
        data-testid="timeline-speed-select"
        aria-label="Playback speed"
        value={String(props.playbackRateSecPerSec)}
        onChange={(e) => {
          const parsed = Number(e.target.value);
          if (Number.isFinite(parsed) && parsed > 0) props.onChangeRate(parsed);
        }}
      >
        {TIMELINE_SPEED_OPTIONS.map((opt) => (
          <option key={opt.label} value={String(opt.rateSecPerSec)}>
            {opt.label}
          </option>
        ))}
      </select>

      <div className={props.replayMode ? 'yv-tl-scrubber-wrap yv-tl-scrubber-wrap-replay' : 'yv-tl-scrubber-wrap'}>
        <input
          type="range"
          className="yv-tl-scrubber"
          data-testid="timeline-scrubber"
          aria-label="Scrub physical time"
          min={-1000}
          max={1000}
          step={1}
          value={sliderValue}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v)) {
              if (hasExplicitBounds) {
                props.onScrubEpochMs(minMs + ((v + 1000) / 2000) * spanMs);
              } else {
                props.onScrubEpochMs(props.anchorEpochMs + (v / 1000) * frame.sliderHalfSpanMs);
              }
            }
          }}
        />
        {props.replayMode ? (
          <div className="yv-tl-replay-ticks" data-testid="timeline-replay-ticks" aria-hidden="true">
            <span>-6h Replay</span>
            <span>-1h</span>
            <span className="yv-tl-tick-now">NOW</span>
            {props.horizonSlot?.phase3Ready ? (
              <span
                className="yv-tl-tick-future"
                title="Phase 3 typed horizon slot (proposalOnly, disabled until Wave 5 merge)"
              >
                {props.horizonSlot.supportedLabels.join(' · ') + ' (P3)'}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <button
        type="button"
        className={props.nowLocked ? 'yv-tl-btn yv-tl-btn-now-locked' : 'yv-tl-btn'}
        data-testid="timeline-now-btn"
        aria-pressed={props.nowLocked !== undefined ? Boolean(props.nowLocked) : undefined}
        onClick={props.onResetNow}
      >
        {props.nowLocked ? '● NOW ロック' : 'Now'}
      </button>

      {props.replayMode && !props.nowLocked && props.replayCommitLabel ? (
        <span className="yv-tl-replay-badge" data-testid="timeline-replay-badge">
          {'REPLAY · ' + props.replayCommitLabel}
        </span>
      ) : null}

      {props.onToggleLivingPulse ? (
        <button
          type="button"
          className={
            props.reducedMotion
              ? 'yv-tl-btn yv-tl-btn-reduced'
              : props.livingPulseEnabled
                ? 'yv-tl-btn yv-tl-btn-active'
                : 'yv-tl-btn'
          }
          data-testid="timeline-living-toggle"
          aria-pressed={props.reducedMotion ? false : Boolean(props.livingPulseEnabled)}
          disabled={Boolean(props.reducedMotion)}
          title={props.reducedMotion ? 'Paused automatically (prefers-reduced-motion)' : 'Toggle calm live ink-ripple and flow motion'}
          onClick={props.onToggleLivingPulse}
        >
          {props.reducedMotion ? 'Reduced' : props.livingPulseEnabled ? '⏸ Living' : '▶ Living'}
        </button>
      ) : null}

      <span className="yv-tl-sep" aria-hidden="true" />

      <span className="yv-tl-time" data-testid="timeline-phys-readout" title={'Physical time t_phys (' + frame.frameId + ')'}>
        {props.formattedTime}
      </span>

      <span className="yv-tl-ledger" data-testid="timeline-ledger-readout" title={'Ledger snapshot: ' + props.ledgerObservedAt}>
        {'t_ledger ' + ledgerDate}
      </span>

      <span className="yv-tl-lod-pill" data-testid="lod-budget-pill" title={lodTitle}>
        {props.activeScaleBand && isPersistentMapBand(props.activeScaleBand)
          ? 'LOD: ' + props.activeScaleBand + ' · persistent MapView'
          : props.activeScaleBand === 'L0.5'
            ? 'LOD: L0.5 · orbital shell only'
            : subEarthMeta
              ? 'LOD: ' + subEarthMeta.token + ' only · 7 scales skipped'
              : 'LOD: L' + frame.level + ' only · ' + props.computeBudgetReceipt.skippedScalesCount + ' scales skipped'}
      </span>
    </section>
  );
}
