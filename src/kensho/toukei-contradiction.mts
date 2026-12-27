// Deterministic Official Statistics Contradiction & Definition-Shift Detector
// (codex:AWAI-4722 / parent AWAI-4721).
//
// Detects:
//   (a) cross-agency-divergence
//   (b) methodology-definition-shift
//   (c) arithmetic-identity-break (preserves null/missing claims as unmeasured)
//   (d) revision-drift (vintage v1 vs revised v2 systematic directional gap)
//
// Data != Authority: never asserts fraud or intent. Every disagreement and
// finding carries epistemicStatus ("disagreement" | "hypothesis"), competing
// benign explanations, and explicit falsificationCriteria.
import {
  KENSHO_SCHEMA_VERSION,
  canonicalJsonStringify,
  sha256Prefixed,
  validateKenshoBundle,
  validateKenshoSourceClaim,
  type KenshoAllocationPlan,
  type KenshoDisagreement,
  type KenshoFinding,
  type KenshoGeoRef,
  type KenshoSeverityBand,
  type KenshoSourceClaim,
  type KenshoSourceRef,
  type KenshoStorageBackend,
} from '../ontology/kensho-schema.mts';
import type { ToukeiIdentitySpec, ToukeiIndicatorRule } from './toukei-fixture.mts';

export const TOUKEI_DETECTOR_KINDS = Object.freeze([
  'cross-agency-divergence',
  'methodology-definition-shift',
  'arithmetic-identity-break',
  'revision-drift',
] as const);

export type ToukeiDetectorKind = (typeof TOUKEI_DETECTOR_KINDS)[number];

export interface ToukeiDetectorConfig {
  indicatorRules?: readonly ToukeiIndicatorRule[];
  defaultCrossAgencyToleranceAbs?: number;
  defaultCrossAgencyToleranceRelPct?: number;
  defaultMinShiftRelPct?: number;
  defaultMinShiftAbs?: number;
  defaultMinRevisionPeriods?: number;
  defaultMinRevisionSameSignRatio?: number;
  defaultMinMeanAbsRevisionDrift?: number;
  evaluatedAt?: string;
}

export interface UnmeasuredIdentityRecord {
  identityId: string;
  entityCode: string;
  indicatorCode: string;
  period: string;
  reason: 'missing-or-null-claim';
  missingClaimIds: readonly string[];
}

export interface ToukeiAuditInput {
  claims: readonly KenshoSourceClaim[];
  indicatorRules?: readonly ToukeiIndicatorRule[];
  identitySpecs?: readonly ToukeiIdentitySpec[];
  config?: ToukeiDetectorConfig;
  evaluatedAt?: string;
  scope?: string;
  track?: string;
  maxConcurrentSlots?: number;
  headroomReserveSlots?: number;
  priorityRank?: number;
}

export interface ToukeiAuditSummary {
  claimCount: number;
  disagreementCount: number;
  findingCount: number;
  allocationPlanCount: number;
  unmeasuredIdentityCount: number;
  byDetector: Readonly<Record<ToukeiDetectorKind, number>>;
}

export interface ToukeiAuditResult {
  evaluatedAt: string;
  inputDigest: string;
  claims: readonly KenshoSourceClaim[];
  disagreements: readonly KenshoDisagreement[];
  findings: readonly KenshoFinding[];
  allocationPlans: readonly KenshoAllocationPlan[];
  unmeasuredIdentities: readonly UnmeasuredIdentityRecord[];
  summary: ToukeiAuditSummary;
}

const DEFAULT_EVALUATED_AT = '2026-12-27T00:00:00.000Z';

function round4(n: number): number {
  const r = Math.round(n * 10_000) / 10_000;
  return Object.is(r, -0) ? 0 : r;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function slug(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function ruleMap(rules: readonly ToukeiIndicatorRule[] | undefined): Map<string, ToukeiIndicatorRule> {
  const map = new Map<string, ToukeiIndicatorRule>();
  for (const r of rules ?? []) {
    map.set(r.indicatorCode, r);
  }
  return map;
}

function dedupeSourceRefs(claims: readonly KenshoSourceClaim[]): KenshoSourceRef[] {
  const seen = new Set<string>();
  const out: KenshoSourceRef[] = [];
  for (const claim of claims) {
    for (const ref of claim.sourceRefs) {
      const key = `${ref.url}|${ref.sha256}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ ...ref });
      }
    }
  }
  return out;
}

function dedupeGeoRefs(items: readonly (readonly KenshoGeoRef[] | undefined)[]): KenshoGeoRef[] {
  const seen = new Set<string>();
  const out: KenshoGeoRef[] = [];
  for (const list of items) {
    for (const ref of list ?? []) {
      const key = `${ref.lat}|${ref.lon}|${ref.countryIso3 ?? ''}|${ref.label ?? ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ ...ref });
      }
    }
  }
  return out;
}

function combinedStorageBackend(claims: readonly KenshoSourceClaim[]): KenshoStorageBackend {
  return claims.every((c) => c.storageBackend === 'backblaze-b2') ? 'backblaze-b2' : 'local-fixture';
}

function latestVintagePerKey(
  claims: readonly KenshoSourceClaim[],
  keyFn: (c: KenshoSourceClaim) => string,
): Map<string, KenshoSourceClaim> {
  const chosen = new Map<string, KenshoSourceClaim>();
  for (const claim of claims) {
    if (claim.value === null || !Number.isFinite(claim.value)) continue;
    const key = keyFn(claim);
    const prev = chosen.get(key);
    if (!prev || compareStrings(claim.vintage, prev.vintage) > 0 || (claim.vintage === prev.vintage && compareStrings(claim.claimId, prev.claimId) > 0)) {
      chosen.set(key, claim);
    }
  }
  return chosen;
}

function severityFromRatio(deltaAbs: number | null, toleranceAbs: number | null): KenshoSeverityBand {
  if (deltaAbs === null || toleranceAbs === null || toleranceAbs <= 0) return 'moderate';
  const ratio = deltaAbs / toleranceAbs;
  if (ratio >= 5) return 'high';
  if (ratio >= 2.5) return 'elevated';
  if (ratio >= 1.25) return 'moderate';
  return 'low';
}

// ── (a) Cross-Agency Divergence Detector ─────────────────────────────────────

export function detectCrossAgencyDivergences(
  claims: readonly KenshoSourceClaim[],
  config: ToukeiDetectorConfig = {},
): KenshoDisagreement[] {
  const rules = ruleMap(config.indicatorRules);
  const evaluatedAt = config.evaluatedAt ?? DEFAULT_EVALUATED_AT;
  const defaultAbs = config.defaultCrossAgencyToleranceAbs ?? 2.0;
  const defaultRel = config.defaultCrossAgencyToleranceRelPct ?? 5.0;

  const latest = latestVintagePerKey(
    claims,
    (c) => `${c.entityCode}|${c.indicatorCode}|${c.period}|${c.agency}`,
  );
  const grouped = new Map<string, KenshoSourceClaim[]>();
  for (const claim of latest.values()) {
    const key = `${claim.entityCode}|${claim.indicatorCode}|${claim.period}`;
    const list = grouped.get(key) ?? [];
    list.push(claim);
    grouped.set(key, list);
  }

  const out: KenshoDisagreement[] = [];
  for (const groupKey of [...grouped.keys()].sort(compareStrings)) {
    const group = grouped.get(groupKey)!.sort((a, b) => compareStrings(a.agency, b.agency));
    if (group.length < 2) continue;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const left = group[i];
        const right = group[j];
        if (left.value === null || right.value === null) continue;
        const rule = rules.get(left.indicatorCode);
        const tolAbs = rule?.crossAgencyToleranceAbs ?? defaultAbs;
        const tolRel = rule?.crossAgencyToleranceRelPct ?? defaultRel;
        const deltaAbs = round4(Math.abs(left.value - right.value));
        const meanAbs = (Math.abs(left.value) + Math.abs(right.value)) / 2;
        const deltaRelPct = meanAbs > 0 ? round4((deltaAbs / meanAbs) * 100) : null;

        const exceedsAbs = deltaAbs > tolAbs;
        const exceedsRel = deltaRelPct !== null && deltaRelPct > tolRel;
        if (!exceedsAbs && !exceedsRel) continue;

        const benign: string[] = [];
        if ((left.accountingBasis ?? '') !== (right.accountingBasis ?? '')) {
          benign.push(
            `Accounting basis or perimeter differs (${left.accountingBasis ?? 'unspecified'} vs ${right.accountingBasis ?? 'unspecified'}).`,
          );
        }
        benign.push(
          'Fiscal-year vs calendar-year timing lag or preliminary release cutoff mismatch between agencies.',
          'Valuation convention (face value vs market value) or FX conversion date differences.',
        );

        const falsification: string[] = [
          `Re-extract ${left.entityCode} ${left.indicatorCode} (${left.period}) on a harmonized accounting basis and verify whether |delta| drops to <= ${tolAbs} ${left.unit}.`,
          `Confirm both agencies (${left.agency}, ${right.agency}) cover identical institutional sector boundaries.`,
        ];

        const id = `dis-xagency-${slug(left.entityCode)}-${slug(left.indicatorCode)}-${slug(left.period)}-${slug(left.agency)}-${slug(right.agency)}`;
        out.push({
          schemaVersion: KENSHO_SCHEMA_VERSION,
          proposalOnly: true,
          grantsAuthority: false,
          dataEqualsAuthority: false,
          epistemicStatus: 'disagreement',
          sourceRefs: dedupeSourceRefs([left, right]),
          falsificationCriteria: falsification,
          piiExcluded: true,
          r2Used: false,
          storageBackend: combinedStorageBackend([left, right]),
          payloadRetentionMode: 'metadata-only',
          fullTextBytesHeld: 0,
          commercialOk: false,
          licenseVerified: false,
          geoRefs: dedupeGeoRefs([left.geoRefs, right.geoRefs]),
          disagreementId: id,
          domain: left.domain,
          track: left.track,
          detectorKind: 'cross-agency-divergence',
          entityCode: left.entityCode,
          indicatorCode: left.indicatorCode,
          period: left.period,
          leftClaimId: left.claimId,
          rightClaimId: right.claimId,
          leftAgency: left.agency,
          rightAgency: right.agency,
          leftValue: left.value,
          rightValue: right.value,
          deltaAbs,
          deltaRelPct,
          toleranceAbs: tolAbs,
          toleranceRelPct: tolRel,
          summary: `${left.entityCode} ${left.indicatorCode} (${left.period}): ${left.agency}=${left.value} vs ${right.agency}=${right.value} (gap=${deltaAbs} ${left.unit}, rel=${deltaRelPct ?? 'unmeasured'}%).`,
          competingBenignExplanations: benign,
          detectedAt: evaluatedAt,
        });
      }
    }
  }
  return out.sort((a, b) => compareStrings(a.disagreementId, b.disagreementId));
}

// ── (b) Methodology / Definition Shift Detector ──────────────────────────────

export function detectMethodologyDefinitionShifts(
  claims: readonly KenshoSourceClaim[],
  config: ToukeiDetectorConfig = {},
): KenshoDisagreement[] {
  const rules = ruleMap(config.indicatorRules);
  const evaluatedAt = config.evaluatedAt ?? DEFAULT_EVALUATED_AT;
  const defaultMinRel = config.defaultMinShiftRelPct ?? 2.0;
  const defaultMinAbs = config.defaultMinShiftAbs ?? 0.5;

  const latest = latestVintagePerKey(
    claims,
    (c) => `${c.agency}|${c.entityCode}|${c.indicatorCode}|${c.period}`,
  );
  const series = new Map<string, KenshoSourceClaim[]>();
  for (const claim of latest.values()) {
    const key = `${claim.agency}|${claim.entityCode}|${claim.indicatorCode}`;
    const list = series.get(key) ?? [];
    list.push(claim);
    series.set(key, list);
  }

  const out: KenshoDisagreement[] = [];
  for (const seriesKey of [...series.keys()].sort(compareStrings)) {
    const rows = series.get(seriesKey)!.sort((a, b) => compareStrings(a.period, b.period));
    if (rows.length < 2) continue;
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1];
      const curr = rows[i];
      if (prev.value === null || curr.value === null) continue;

      const changedFields: string[] = [];
      if (prev.methodologyTag !== curr.methodologyTag) {
        changedFields.push(`methodologyTag (${prev.methodologyTag} -> ${curr.methodologyTag})`);
      }
      if ((prev.baseYear ?? null) !== (curr.baseYear ?? null)) {
        changedFields.push(`baseYear (${prev.baseYear ?? 'none'} -> ${curr.baseYear ?? 'none'})`);
      }
      if ((prev.seasonalAdjustment ?? null) !== (curr.seasonalAdjustment ?? null)) {
        changedFields.push(`seasonalAdjustment (${prev.seasonalAdjustment ?? 'none'} -> ${curr.seasonalAdjustment ?? 'none'})`);
      }
      if ((prev.basketVersion ?? null) !== (curr.basketVersion ?? null)) {
        changedFields.push(`basketVersion (${prev.basketVersion ?? 'none'} -> ${curr.basketVersion ?? 'none'})`);
      }
      if (changedFields.length === 0) continue;

      const rule = rules.get(curr.indicatorCode);
      const direction = rule?.improvementDirection ?? 'either';
      const signedDelta = round4(curr.value - prev.value);
      const appearsImproved =
        direction === 'higher-is-better'
          ? signedDelta > 0
          : direction === 'lower-is-better'
            ? signedDelta < 0
            : signedDelta !== 0;
      if (!appearsImproved) continue;

      const deltaAbs = round4(Math.abs(signedDelta));
      const deltaRelPct = Math.abs(prev.value) > 0 ? round4((deltaAbs / Math.abs(prev.value)) * 100) : null;
      const minAbs = rule?.minShiftAbs ?? defaultMinAbs;
      const minRel = rule?.minShiftRelPct ?? defaultMinRel;
      if (deltaAbs < minAbs && (deltaRelPct === null || deltaRelPct < minRel)) continue;

      const id = `dis-shift-${slug(curr.entityCode)}-${slug(curr.indicatorCode)}-${slug(curr.agency)}-${slug(prev.period)}-to-${slug(curr.period)}`;
      out.push({
        schemaVersion: KENSHO_SCHEMA_VERSION,
        proposalOnly: true,
        grantsAuthority: false,
        dataEqualsAuthority: false,
        epistemicStatus: 'hypothesis',
        sourceRefs: dedupeSourceRefs([prev, curr]),
        falsificationCriteria: [
          `Backcast ${curr.entityCode} ${curr.indicatorCode} for ${curr.period} under ${prev.methodologyTag} and verify whether the directional move (${signedDelta > 0 ? '+' : ''}${signedDelta} ${curr.unit}) remains >= ${minAbs} ${curr.unit}.`,
          `Inspect published overlap-period bridge series across ${changedFields.map((f) => f.split(' ')[0]).join(', ')}.`,
        ],
        piiExcluded: true,
        r2Used: false,
        storageBackend: combinedStorageBackend([prev, curr]),
        payloadRetentionMode: 'metadata-only',
        fullTextBytesHeld: 0,
        commercialOk: false,
        licenseVerified: false,
        geoRefs: dedupeGeoRefs([prev.geoRefs, curr.geoRefs]),
        disagreementId: id,
        domain: curr.domain,
        track: curr.track,
        detectorKind: 'methodology-definition-shift',
        entityCode: curr.entityCode,
        indicatorCode: curr.indicatorCode,
        period: `${prev.period}->${curr.period}`,
        leftClaimId: prev.claimId,
        rightClaimId: curr.claimId,
        leftAgency: prev.agency,
        rightAgency: curr.agency,
        leftValue: prev.value,
        rightValue: curr.value,
        deltaAbs,
        deltaRelPct,
        toleranceAbs: minAbs,
        toleranceRelPct: minRel,
        summary: `${curr.entityCode} ${curr.indicatorCode} (${curr.agency}, ${prev.period}->${curr.period}): apparent improvement (${prev.value} -> ${curr.value}, delta=${signedDelta > 0 ? '+' : ''}${signedDelta} ${curr.unit}) coincides with ${changedFields.join('; ')}.`,
        competingBenignExplanations: [
          'Scheduled periodic rebasing or basket update required by international statistical standards (SNA / ILO / COICOP).',
          'Genuine underlying macroeconomic improvement occurring in the same period as a routine methodological modernization.',
          'Administrative data linkage or sample expansion improving measurement coverage rather than distorting the level.',
        ],
        detectedAt: evaluatedAt,
      });
    }
  }
  return out.sort((a, b) => compareStrings(a.disagreementId, b.disagreementId));
}

// ── (c) Arithmetic / Identity Break Detector ─────────────────────────────────

export function detectArithmeticIdentityBreaks(
  claims: readonly KenshoSourceClaim[],
  identitySpecs: readonly ToukeiIdentitySpec[] = [],
  config: ToukeiDetectorConfig = {},
): { disagreements: KenshoDisagreement[]; unmeasured: UnmeasuredIdentityRecord[] } {
  const evaluatedAt = config.evaluatedAt ?? DEFAULT_EVALUATED_AT;
  const claimMap = new Map<string, KenshoSourceClaim>();
  for (const c of claims) {
    claimMap.set(c.claimId, c);
  }

  const disagreements: KenshoDisagreement[] = [];
  const unmeasured: UnmeasuredIdentityRecord[] = [];

  for (const spec of [...identitySpecs].sort((a, b) => compareStrings(a.identityId, b.identityId))) {
    const requiredIds: string[] = [spec.reportedClaimId];
    if (spec.kind === 'sum-of-components') {
      requiredIds.push(...(spec.componentClaimIds ?? []));
    } else if (spec.kind === 'difference') {
      if (spec.minuendClaimId) requiredIds.push(spec.minuendClaimId);
      if (spec.subtrahendClaimId) requiredIds.push(spec.subtrahendClaimId);
    } else if (spec.kind === 'stock-flow') {
      if (spec.openingClaimId) requiredIds.push(spec.openingClaimId);
      requiredIds.push(...(spec.inflowClaimIds ?? []));
      requiredIds.push(...(spec.outflowClaimIds ?? []));
    }

    // Never coerce null or missing claims to 0.
    const missingClaimIds = requiredIds.filter((id) => {
      const claim = claimMap.get(id);
      return !claim || claim.value === null || !Number.isFinite(claim.value);
    });
    if (missingClaimIds.length > 0) {
      unmeasured.push({
        identityId: spec.identityId,
        entityCode: spec.entityCode,
        indicatorCode: spec.indicatorCode,
        period: spec.period,
        reason: 'missing-or-null-claim',
        missingClaimIds,
      });
      continue;
    }

    const val = (id: string): number => claimMap.get(id)!.value as number;
    const reported = val(spec.reportedClaimId);
    let computed = 0;
    if (spec.kind === 'sum-of-components') {
      computed = (spec.componentClaimIds ?? []).reduce((acc, id) => acc + val(id), 0);
    } else if (spec.kind === 'difference') {
      computed = val(spec.minuendClaimId!) - val(spec.subtrahendClaimId!);
    } else {
      const inflows = (spec.inflowClaimIds ?? []).reduce((acc, id) => acc + val(id), 0);
      const outflows = (spec.outflowClaimIds ?? []).reduce((acc, id) => acc + val(id), 0);
      computed = val(spec.openingClaimId!) + inflows - outflows;
    }
    computed = round4(computed);
    const residual = round4(reported - computed);
    const deltaAbs = round4(Math.abs(residual));
    const denom = Math.max(Math.abs(reported), Math.abs(computed));
    const deltaRelPct = denom > 0 ? round4((deltaAbs / denom) * 100) : null;

    const exceedsAbs = deltaAbs > spec.toleranceAbs;
    const exceedsRel = spec.toleranceRelPct === undefined || deltaRelPct === null || deltaRelPct > spec.toleranceRelPct;
    if (!exceedsAbs || !exceedsRel) continue;

    const involvedClaims = requiredIds.map((id) => claimMap.get(id)!);
    const reportedClaim = claimMap.get(spec.reportedClaimId)!;
    const id = `dis-ident-${slug(spec.identityId)}`;
    disagreements.push({
      schemaVersion: KENSHO_SCHEMA_VERSION,
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      epistemicStatus: 'disagreement',
      sourceRefs: dedupeSourceRefs(involvedClaims),
      falsificationCriteria: [...spec.falsificationCriteria],
      piiExcluded: true,
      r2Used: false,
      storageBackend: combinedStorageBackend(involvedClaims),
      payloadRetentionMode: 'metadata-only',
      fullTextBytesHeld: 0,
      commercialOk: false,
      licenseVerified: false,
      geoRefs: dedupeGeoRefs([spec.geoRefs, ...involvedClaims.map((c) => c.geoRefs)]),
      disagreementId: id,
      domain: reportedClaim.domain,
      track: reportedClaim.track,
      detectorKind: 'arithmetic-identity-break',
      entityCode: spec.entityCode,
      indicatorCode: spec.indicatorCode,
      period: spec.period,
      leftClaimId: reportedClaim.claimId,
      rightClaimId: null,
      leftAgency: reportedClaim.agency,
      rightAgency: null,
      leftValue: reported,
      rightValue: computed,
      deltaAbs,
      deltaRelPct,
      toleranceAbs: spec.toleranceAbs,
      toleranceRelPct: spec.toleranceRelPct ?? null,
      summary: `${spec.label}: reported=${reported} vs computed=${computed} (residual=${residual > 0 ? '+' : ''}${residual} ${spec.unit}, rel=${deltaRelPct ?? 'unmeasured'}%).`,
      competingBenignExplanations: [...spec.benignExplanations],
      detectedAt: evaluatedAt,
    });
  }

  return {
    disagreements: disagreements.sort((a, b) => compareStrings(a.disagreementId, b.disagreementId)),
    unmeasured,
  };
}

// ── (d) Revision Drift Detector (vintage v1 vs revised v2) ───────────────────

export function detectRevisionDrifts(
  claims: readonly KenshoSourceClaim[],
  config: ToukeiDetectorConfig = {},
): KenshoDisagreement[] {
  const rules = ruleMap(config.indicatorRules);
  const evaluatedAt = config.evaluatedAt ?? DEFAULT_EVALUATED_AT;
  const defaultMinPeriods = config.defaultMinRevisionPeriods ?? 3;
  const defaultMinSignRatio = config.defaultMinRevisionSameSignRatio ?? 0.75;
  const defaultMinAbsDrift = config.defaultMinMeanAbsRevisionDrift ?? 0.3;

  const byPeriod = new Map<string, KenshoSourceClaim[]>();
  for (const claim of claims) {
    if (claim.value === null || !Number.isFinite(claim.value)) continue;
    const key = `${claim.agency}|${claim.entityCode}|${claim.indicatorCode}|${claim.period}`;
    const list = byPeriod.get(key) ?? [];
    list.push(claim);
    byPeriod.set(key, list);
  }

  interface VintagePair {
    period: string;
    v1: KenshoSourceClaim;
    v2: KenshoSourceClaim;
    delta: number;
  }
  const bySeries = new Map<string, VintagePair[]>();
  for (const rows of byPeriod.values()) {
    if (rows.length < 2) continue;
    const sorted = [...rows].sort((a, b) => compareStrings(a.vintage, b.vintage));
    const v1 = sorted[0];
    const v2 = sorted[sorted.length - 1];
    if (v1.vintage === v2.vintage || v1.value === null || v2.value === null) continue;
    const sKey = `${v1.agency}|${v1.entityCode}|${v1.indicatorCode}`;
    const pairs = bySeries.get(sKey) ?? [];
    pairs.push({ period: v1.period, v1, v2, delta: round4(v2.value - v1.value) });
    bySeries.set(sKey, pairs);
  }

  const out: KenshoDisagreement[] = [];
  for (const sKey of [...bySeries.keys()].sort(compareStrings)) {
    const pairs = bySeries.get(sKey)!.sort((a, b) => compareStrings(a.period, b.period));
    const sample = pairs[0];
    const rule = rules.get(sample.v1.indicatorCode);
    const minPeriods = rule?.minRevisionPeriods ?? defaultMinPeriods;
    const minSignRatio = rule?.minRevisionSameSignRatio ?? defaultMinSignRatio;
    const minAbsDrift = rule?.minMeanAbsRevisionDrift ?? defaultMinAbsDrift;
    if (pairs.length < minPeriods) continue;

    const downward = pairs.filter((p) => p.delta < 0).length;
    const upward = pairs.filter((p) => p.delta > 0).length;
    const dominantCount = Math.max(downward, upward);
    const sameSignRatio = round4(dominantCount / pairs.length);
    const meanDrift = round4(pairs.reduce((acc, p) => acc + p.delta, 0) / pairs.length);
    const deltaAbs = round4(Math.abs(meanDrift));
    if (sameSignRatio < minSignRatio || deltaAbs < minAbsDrift) continue;

    const directionLabel = meanDrift < 0 ? 'downward' : 'upward';
    const meanV1 = round4(pairs.reduce((acc, p) => acc + (p.v1.value as number), 0) / pairs.length);
    const meanV2 = round4(pairs.reduce((acc, p) => acc + (p.v2.value as number), 0) / pairs.length);
    const denom = (Math.abs(meanV1) + Math.abs(meanV2)) / 2;
    const deltaRelPct = denom > 0 ? round4((deltaAbs / denom) * 100) : null;
    const periodSpan = `${pairs[0].period}..${pairs[pairs.length - 1].period}`;
    const involvedClaims = pairs.flatMap((p) => [p.v1, p.v2]);
    const id = `dis-revdrift-${slug(sample.v1.entityCode)}-${slug(sample.v1.indicatorCode)}-${slug(sample.v1.agency)}`;

    out.push({
      schemaVersion: KENSHO_SCHEMA_VERSION,
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      epistemicStatus: 'hypothesis',
      sourceRefs: dedupeSourceRefs(involvedClaims),
      falsificationCriteria: [
        `Expand vintage comparison to >= 12 periods and test whether the ${directionLabel} revision sign ratio stays >= ${minSignRatio} with mean |drift| >= ${minAbsDrift} ${sample.v1.unit}.`,
        'Check whether late-arriving survey components (e.g., inventory or corporate capex surveys) systematically offset preliminary proxy assumptions.',
      ],
      piiExcluded: true,
      r2Used: false,
      storageBackend: combinedStorageBackend(involvedClaims),
      payloadRetentionMode: 'metadata-only',
      fullTextBytesHeld: 0,
      commercialOk: false,
      licenseVerified: false,
      geoRefs: dedupeGeoRefs(involvedClaims.map((c) => c.geoRefs)),
      disagreementId: id,
      domain: sample.v1.domain,
      track: sample.v1.track,
      detectorKind: 'revision-drift',
      entityCode: sample.v1.entityCode,
      indicatorCode: sample.v1.indicatorCode,
      period: periodSpan,
      leftClaimId: sample.v1.claimId,
      rightClaimId: pairs[pairs.length - 1].v2.claimId,
      leftAgency: sample.v1.agency,
      rightAgency: sample.v2.agency,
      leftValue: meanV1,
      rightValue: meanV2,
      deltaAbs,
      deltaRelPct,
      toleranceAbs: minAbsDrift,
      toleranceRelPct: null,
      summary: `${sample.v1.entityCode} ${sample.v1.indicatorCode} (${sample.v1.agency}, ${periodSpan}): ${dominantCount}/${pairs.length} ${directionLabel} revisions (mean drift=${meanDrift > 0 ? '+' : ''}${meanDrift} ${sample.v1.unit}, mean v1=${meanV1} -> v2=${meanV2}).`,
      competingBenignExplanations: [
        'Preliminary release relies on partial early survey returns before corporate capex or inventory panels report.',
        'Routine seasonal-adjustment re-estimation or annual benchmark updates concentrating in a short cyclical window.',
        'Small sample size (4 quarters) may reflect a temporary macroeconomic turning point rather than persistent bias.',
      ],
      detectedAt: evaluatedAt,
    });
  }
  return out.sort((a, b) => compareStrings(a.disagreementId, b.disagreementId));
}

// ── Synthesis of Findings & Allocation Plan ──────────────────────────────────

function structuralHypothesesFor(d: KenshoDisagreement): string[] {
  switch (d.detectorKind) {
    case 'cross-agency-divergence':
      return [
        `Persistent institutional-perimeter or valuation gap between ${d.leftAgency} and ${d.rightAgency ?? 'peer agency'} may mask comparability of headline ratios.`,
      ];
    case 'methodology-definition-shift':
      return [
        'Concurrent series break and apparent indicator improvement prevents direct level comparison without a fixed-methodology backcast.',
      ];
    case 'arithmetic-identity-break':
      return [
        'Accounting table excerpt or stock-flow update leaves an unexplained statistical residual exceeding the configured tolerance.',
      ];
    case 'revision-drift':
      return [
        'Recurring same-sign preliminary-to-revised adjustment suggests provisional estimation models may lag structural turning points.',
      ];
    default:
      return [
        'Observed numerical pattern warrants source-document reconciliation before drawing analytical conclusions.',
      ];
  }
}

function verificationStepsFor(d: KenshoDisagreement): string[] {
  return [
    `Inspect source metadata digests (${d.sourceRefs.map((s) => s.sha256.slice(0, 18)).join(', ')}) and verify latest published errata.`,
    ...d.falsificationCriteria,
  ];
}

export function synthesizeFindingsAndAllocationPlan(
  disagreements: readonly KenshoDisagreement[],
  claims: readonly KenshoSourceClaim[],
  opts: {
    evaluatedAt?: string;
    scope?: string;
    track?: string;
    maxConcurrentSlots?: number;
    headroomReserveSlots?: number;
    priorityRank?: number;
  } = {},
): { findings: KenshoFinding[]; allocationPlans: KenshoAllocationPlan[] } {
  const evaluatedAt = opts.evaluatedAt ?? DEFAULT_EVALUATED_AT;
  const scope = opts.scope ?? 'codex:AWAI-4722';
  const track = opts.track ?? 'track-a-toukei';
  const maxConcurrentSlots = opts.maxConcurrentSlots ?? 2;
  const headroomReserveSlots = opts.headroomReserveSlots ?? 2;
  const priorityRank = opts.priorityRank ?? 2;
  const claimIdsSet = new Set(claims.map((c) => c.claimId));

  const findings: KenshoFinding[] = disagreements.map((d) => {
    const claimIds = [d.leftClaimId, ...(d.rightClaimId ? [d.rightClaimId] : [])].filter((id) => claimIdsSet.has(id));
    return {
      schemaVersion: KENSHO_SCHEMA_VERSION,
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      epistemicStatus: d.epistemicStatus,
      sourceRefs: d.sourceRefs.map((ref) => ({ ...ref })),
      falsificationCriteria: [...d.falsificationCriteria],
      piiExcluded: true,
      r2Used: false,
      storageBackend: d.storageBackend,
      payloadRetentionMode: 'metadata-only',
      fullTextBytesHeld: 0,
      commercialOk: false,
      licenseVerified: false,
      geoRefs: d.geoRefs ? d.geoRefs.map((g) => ({ ...g })) : undefined,
      findingId: `fnd-${d.disagreementId}`,
      domain: d.domain,
      track: d.track,
      disagreementId: d.disagreementId,
      detectorKind: d.detectorKind,
      entityCode: d.entityCode,
      indicatorCode: d.indicatorCode,
      period: d.period,
      title: `[${d.detectorKind}] ${d.entityCode} ${d.indicatorCode} (${d.period})`,
      description: d.summary,
      severityBand: severityFromRatio(d.deltaAbs, d.toleranceAbs),
      competingBenignExplanations: [...d.competingBenignExplanations],
      structuralHypotheses: structuralHypothesesFor(d),
      recommendedVerificationSteps: verificationStepsFor(d),
      claimIds,
      murakumoEnrichmentDigest: null,
      generatedAt: evaluatedAt,
    };
  });

  if (findings.length === 0) {
    return { findings: [], allocationPlans: [] };
  }

  const allSourceRefs = dedupeSourceRefs(claims.filter((c) => findings.some((f) => f.claimIds.includes(c.claimId))));
  const allGeoRefs = dedupeGeoRefs(findings.map((f) => f.geoRefs));
  const allocationPlan: KenshoAllocationPlan = {
    schemaVersion: KENSHO_SCHEMA_VERSION,
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    epistemicStatus: 'hypothesis',
    sourceRefs: allSourceRefs,
    falsificationCriteria: [
      'Abort pilot if Murakumo /ready reports free <= headroomReserveSlots (2/8 reserve preserved).',
      'Discard any model-proposed explanation failing deterministic JSON/non-accusatory validation.',
    ],
    piiExcluded: true,
    r2Used: false,
    storageBackend: combinedStorageBackend(claims),
    payloadRetentionMode: 'metadata-only',
    fullTextBytesHeld: 0,
    commercialOk: false,
    licenseVerified: false,
    geoRefs: allGeoRefs,
    planId: `plan-${slug(scope)}-${slug(track)}`,
    scope,
    track,
    findingIds: findings.map((f) => f.findingId),
    budgetType: 'murakumo-slots',
    maxConcurrentSlots,
    headroomReserveSlots,
    priorityRank,
    rationale: `Bounded verification pilot (<= ${maxConcurrentSlots} concurrent Murakumo slots, reserving ${headroomReserveSlots}/8 headroom) to propose competing benign vs structural explanations for ${findings.length} detected statistical disagreements.`,
    requiresOwner: false,
    createdAt: evaluatedAt,
  };

  return { findings, allocationPlans: [allocationPlan] };
}

// ── End-to-End Deterministic Audit Entrypoint ────────────────────────────────

export function runToukeiContradictionAudit(input: ToukeiAuditInput): ToukeiAuditResult {
  const evaluatedAt = input.evaluatedAt ?? input.config?.evaluatedAt ?? DEFAULT_EVALUATED_AT;
  const indicatorRules = input.indicatorRules ?? input.config?.indicatorRules ?? [];
  const identitySpecs = input.identitySpecs ?? [];

  for (let i = 0; i < input.claims.length; i++) {
    const check = validateKenshoSourceClaim(input.claims[i]);
    if (!check.ok) {
      const msg = check.issues.slice(0, 5).map((iss) => `${iss.path}: ${iss.code} (${iss.message})`).join('; ');
      throw new Error(`Invalid input claim[${i}]: ${msg}`);
    }
  }

  const detectorConfig: ToukeiDetectorConfig = {
    ...input.config,
    indicatorRules,
    evaluatedAt,
  };

  const crossAgency = detectCrossAgencyDivergences(input.claims, detectorConfig);
  const shifts = detectMethodologyDefinitionShifts(input.claims, detectorConfig);
  const identityResult = detectArithmeticIdentityBreaks(input.claims, identitySpecs, detectorConfig);
  const revDrifts = detectRevisionDrifts(input.claims, detectorConfig);

  const disagreements = [
    ...crossAgency,
    ...shifts,
    ...identityResult.disagreements,
    ...revDrifts,
  ].sort((a, b) => compareStrings(a.disagreementId, b.disagreementId));

  const { findings, allocationPlans } = synthesizeFindingsAndAllocationPlan(disagreements, input.claims, {
    evaluatedAt,
    scope: input.scope,
    track: input.track,
    maxConcurrentSlots: input.maxConcurrentSlots,
    headroomReserveSlots: input.headroomReserveSlots,
    priorityRank: input.priorityRank,
  });

  const validation = validateKenshoBundle({
    claims: input.claims,
    disagreements,
    findings,
    allocationPlans,
  });
  if (!validation.ok) {
    const msg = validation.issues.slice(0, 8).map((iss) => `${iss.path}: ${iss.code} (${iss.message})`).join('; ');
    throw new Error(`Audit output failed Kensho bundle validation: ${msg}`);
  }

  const inputDigest = sha256Prefixed(canonicalJsonStringify({
    evaluatedAt,
    claims: input.claims,
    indicatorRules,
    identitySpecs,
  }));

  return {
    evaluatedAt,
    inputDigest,
    claims: input.claims,
    disagreements,
    findings,
    allocationPlans,
    unmeasuredIdentities: identityResult.unmeasured,
    summary: {
      claimCount: input.claims.length,
      disagreementCount: disagreements.length,
      findingCount: findings.length,
      allocationPlanCount: allocationPlans.length,
      unmeasuredIdentityCount: identityResult.unmeasured.length,
      byDetector: {
        'cross-agency-divergence': crossAgency.length,
        'methodology-definition-shift': shifts.length,
        'arithmetic-identity-break': identityResult.disagreements.length,
        'revision-drift': revDrifts.length,
      },
    },
  };
}
