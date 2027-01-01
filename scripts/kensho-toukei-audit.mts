#!/usr/bin/env -S /opt/homebrew/opt/node@24/bin/node
// Kensho Track A Audit CLI & Bounded Murakumo Pilot (codex:AWAI-4722 / AWAI-4721).
//
// Runs deterministic official-statistics contradiction detection over curated
// structured fixtures, executes read-only Yataverse Ontology SQL queries on the
// verified DAG-CBOR snapshot, and optionally runs a bounded Murakumo pilot
// (<= 2 concurrent slots, preserving >= 2 headroom reserve, temperature=0,
// reasoning_effort="none", zero silent fallback, zero PII/secrets).
import { mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  KENSHO_DDL_SHA256,
  assertNoForbiddenVerdictFields,
  canonicalJsonStringify,
  sha256Prefixed,
  validatePublicHttpsUrl,
  type KenshoFinding,
} from '../src/ontology/kensho-schema.mts';
import { TOUKEI_CURATED_FIXTURE } from '../src/kensho/toukei-fixture.mts';
import { runToukeiContradictionAudit, type ToukeiAuditResult } from '../src/kensho/toukei-contradiction.mts';
import {
  buildToukeiAuditSnapshot,
  evaluateToukeiSqlQueries,
  type ToukeiSqlQuerySummary,
} from '../src/kensho/toukei-sql.mts';
import { fetchChecked } from '../src/fetch-checked.mts';

// Avoid Node's 250ms Happy Eyeballs timeout causing false failures on IPv6->IPv4 TLS fallback.
net.setDefaultAutoSelectFamilyAttemptTimeout(5_000);

export const MURAKUMO_DEFAULT_READY_URL = 'https://api.murakumo.cloud/ready?model=qwen4-35b-a3b';
export const MURAKUMO_DEFAULT_BASE_URL = 'https://api.murakumo.cloud/v1';
export const MURAKUMO_DEFAULT_MODEL = 'qwen4-35b-a3b';
export const MURAKUMO_HEADROOM_RESERVE = 2;
export const MURAKUMO_HARD_MAX_SLOTS = 2;
export const MURAKUMO_HARD_MAX_ITEMS = 3;

export const ACCUSATORY_TEXT_REGEX =
  /\bfraud(?:ulent)?\b|\bguilt(?:y)?\b|\bcriminal\b|\bembezzl\w*\b|\bcorrupt(?:ion)?\b|deliberate falsification|illegal cover-up|\bindict\w*\b|\bverdict\b/i;

export type FetchLike = typeof fetch;

export interface MurakumoReadinessResult {
  admitted: boolean;
  status: 'ready' | 'hold';
  readyUrl: string;
  checkedAt: string;
  observedFree: number | null;
  configuredCapacity: number | null;
  headroomReserve: number;
  reason: string;
}

export interface MurakumoExplanationProposal {
  epistemicStatus: 'hypothesis' | 'disagreement';
  benignExplanations: readonly string[];
  structuralExplanations: readonly string[];
  falsificationCriteria: readonly string[];
}

export interface MurakumoPilotItemResult {
  findingId: string;
  detectorKind: string;
  entityCode: string;
  indicatorCode: string;
  period: string;
  promptSha256: string;
  inputDigest: string;
  outputSha256: string | null;
  latencyMs: number | null;
  servedNode: string | null;
  httpStatus: number | null;
  validatorAccepted: boolean;
  validatorReason: string | null;
  proposal: MurakumoExplanationProposal | null;
  error: string | null;
}

export interface MurakumoPilotReport {
  status: 'executed' | 'hold';
  model: string;
  endpoint: string;
  readyUrl: string;
  temperature: 0;
  reasoningEffort: 'none';
  headroomReserve: number;
  maxConcurrentSlots: number;
  observedFree: number | null;
  configuredCapacity: number | null;
  holdReason: string | null;
  attemptedItems: number;
  acceptedItems: number;
  rejectedItems: number;
  acceptRate: number | null;
  meanLatencyMs: number | null;
  maxObservedConcurrency: number;
  items: readonly MurakumoPilotItemResult[];
}

export interface PublicMetadataProbeResult {
  ok: boolean;
  url: string;
  fetchedAt: string;
  httpStatus: number | null;
  sha256: string | null;
  indicatorId: string | null;
  indicatorName: string | null;
  sourceOrg: string | null;
  fullTextBytesHeld: 0;
  piiExcluded: true;
  r2Used: false;
  error: string | null;
}

export interface ToukeiEvidenceReport {
  scope: 'codex:AWAI-4722';
  parentIssue: 'AWAI-4721';
  generatedAt: string;
  fixtureLabel: string;
  liveTelemetry: boolean;
  schemaDdlSha256: string;
  basisCid: string;
  inputDigest: string;
  b2Compatible: true;
  durableObjectsUsed: false;
  r2Used: false;
  piiExcluded: true;
  fullTextBytesHeld: 0;
  auditSummary: ToukeiAuditResult['summary'];
  unmeasuredIdentities: ToukeiAuditResult['unmeasuredIdentities'];
  sqlQuerySummaries: Array<{
    queryId: string;
    rowCount: number;
    scannedRows: number;
    readOnly: boolean;
    columns: readonly string[];
    sampleRows: readonly Record<string, unknown>[];
  }>;
  pilot: MurakumoPilotReport | null;
  publicMetadataProbe: PublicMetadataProbeResult | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function checkMurakumoReadiness(
  readyUrl = MURAKUMO_DEFAULT_READY_URL,
  fetchImpl: FetchLike = fetch,
  headroomReserve = MURAKUMO_HEADROOM_RESERVE,
): Promise<MurakumoReadinessResult> {
  const checkedAt = new Date().toISOString();
  const urlIssue = validatePublicHttpsUrl(readyUrl);
  if (urlIssue) {
    return {
      admitted: false,
      status: 'hold',
      readyUrl,
      checkedAt,
      observedFree: null,
      configuredCapacity: null,
      headroomReserve,
      reason: `readyUrl rejected: ${urlIssue.message}`,
    };
  }
  try {
    const res = await fetchChecked(readyUrl, { signal: AbortSignal.timeout(15_000) }, undefined, fetchImpl);
    if (!res.ok) {
      return {
        admitted: false,
        status: 'hold',
        readyUrl,
        checkedAt,
        observedFree: null,
        configuredCapacity: null,
        headroomReserve,
        reason: `readiness HTTP ${res.status}`,
      };
    }
    const body = (await res.json()) as Record<string, unknown>;
    const models = (body.models && typeof body.models === 'object') ? (body.models as Record<string, unknown>) : {};
    const qwen = (models[MURAKUMO_DEFAULT_MODEL] && typeof models[MURAKUMO_DEFAULT_MODEL] === 'object')
      ? (models[MURAKUMO_DEFAULT_MODEL] as Record<string, unknown>)
      : {};
    const inference = (body.inference && typeof body.inference === 'object')
      ? (body.inference as Record<string, unknown>)
      : {};
    const capacity = (inference['request-capacity'] && typeof inference['request-capacity'] === 'object')
      ? (inference['request-capacity'] as Record<string, unknown>)
      : {};

    const rawFree = typeof qwen.free === 'number' ? qwen.free : capacity.available;
    const rawConfigured = typeof capacity.configured === 'number' ? capacity.configured : (typeof qwen.ready === 'number' ? qwen.ready : null);
    const observedFree = typeof rawFree === 'number' && Number.isFinite(rawFree) ? rawFree : null;
    const configuredCapacity = typeof rawConfigured === 'number' && Number.isFinite(rawConfigured) ? rawConfigured : null;

    if (body.ok !== true) {
      return {
        admitted: false,
        status: 'hold',
        readyUrl,
        checkedAt,
        observedFree,
        configuredCapacity,
        headroomReserve,
        reason: 'readiness payload reported ok !== true',
      };
    }
    if (observedFree === null) {
      return {
        admitted: false,
        status: 'hold',
        readyUrl,
        checkedAt,
        observedFree: null,
        configuredCapacity,
        headroomReserve,
        reason: 'readiness payload missing numeric free capacity',
      };
    }
    if (observedFree <= headroomReserve) {
      return {
        admitted: false,
        status: 'hold',
        readyUrl,
        checkedAt,
        observedFree,
        configuredCapacity,
        headroomReserve,
        reason: `observedFree=${observedFree} <= headroomReserve=${headroomReserve} (reserve preserved)`,
      };
    }
    return {
      admitted: true,
      status: 'ready',
      readyUrl,
      checkedAt,
      observedFree,
      configuredCapacity,
      headroomReserve,
      reason: `admitted: observedFree=${observedFree} > headroomReserve=${headroomReserve}`,
    };
  } catch (err) {
    return {
      admitted: false,
      status: 'hold',
      readyUrl,
      checkedAt,
      observedFree: null,
      configuredCapacity: null,
      headroomReserve,
      reason: `readiness unreachable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function buildMurakumoExplanationPrompt(finding: KenshoFinding): {
  system: string;
  prompt: string;
  promptSha256: string;
  inputDigest: string;
} {
  const system = [
    'You are a neutral statistical reconciliation assistant.',
    'Return ONE JSON object only (no markdown prose outside JSON) with keys:',
    '{"epistemicStatus":"hypothesis"|"disagreement","benignExplanations":[...],"structuralExplanations":[...],"falsificationCriteria":[...]}.',
    'Provide 1 to 3 concise neutral strings (12-220 chars each) per array.',
    'Never allege fraud, guilt, criminal intent, corruption, or verdicts. Do not include any extra keys or personal data.',
  ].join(' ');

  const structuredInput = {
    findingId: finding.findingId,
    detectorKind: finding.detectorKind,
    entityCode: finding.entityCode,
    indicatorCode: finding.indicatorCode,
    period: finding.period,
    description: finding.description,
    existingBenignExplanations: finding.competingBenignExplanations,
    existingFalsificationCriteria: finding.falsificationCriteria,
  };
  const inputJson = canonicalJsonStringify(structuredInput);
  const prompt = `Analyze this official-statistics reconciliation finding and propose neutral competing benign vs structural explanations plus falsification checks.\nINPUT:\n${inputJson}`;

  return {
    system,
    prompt,
    promptSha256: sha256Prefixed(`${system}\n---\n${prompt}`),
    inputDigest: sha256Prefixed(inputJson),
  };
}

function stripSingleJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

function validateExplanationStringArray(value: unknown, label: string): { ok: true; values: string[] } | { ok: false; reason: string } {
  if (!Array.isArray(value) || value.length < 1 || value.length > 5) {
    return { ok: false, reason: `${label} must be an array of 1..5 strings` };
  }
  const out: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== 'string') {
      return { ok: false, reason: `${label}[${i}] must be a string` };
    }
    const clean = item.trim();
    if (clean.length < 8 || clean.length > 320) {
      return { ok: false, reason: `${label}[${i}] length ${clean.length} outside [8, 320]` };
    }
    if (ACCUSATORY_TEXT_REGEX.test(clean)) {
      return { ok: false, reason: `${label}[${i}] contains forbidden accusatory/verdict wording` };
    }
    out.push(clean);
  }
  return { ok: true, values: out };
}

export function validateMurakumoExplanationOutput(
  rawContent: string,
): { ok: true; value: MurakumoExplanationProposal } | { ok: false; reason: string } {
  if (typeof rawContent !== 'string' || !rawContent.trim()) {
    return { ok: false, reason: 'empty model output' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripSingleJsonFence(rawContent));
  } catch {
    return { ok: false, reason: 'model output is not valid JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'model JSON output must be an object' };
  }
  const forbiddenIssues = assertNoForbiddenVerdictFields(parsed);
  if (forbiddenIssues.length > 0) {
    return { ok: false, reason: `forbidden field: ${forbiddenIssues[0].path}` };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.epistemicStatus !== 'hypothesis' && obj.epistemicStatus !== 'disagreement') {
    return { ok: false, reason: 'epistemicStatus must be hypothesis or disagreement' };
  }
  const benign = validateExplanationStringArray(obj.benignExplanations, 'benignExplanations');
  if (!benign.ok) return benign;
  const structural = validateExplanationStringArray(obj.structuralExplanations, 'structuralExplanations');
  if (!structural.ok) return structural;
  const falsification = validateExplanationStringArray(obj.falsificationCriteria, 'falsificationCriteria');
  if (!falsification.ok) return falsification;

  return {
    ok: true,
    value: {
      epistemicStatus: obj.epistemicStatus,
      benignExplanations: benign.values,
      structuralExplanations: structural.values,
      falsificationCriteria: falsification.values,
    },
  };
}

function selectPilotFindings(findings: readonly KenshoFinding[], maxItems: number): KenshoFinding[] {
  const picked: KenshoFinding[] = [];
  const seenKinds = new Set<string>();
  for (const f of findings) {
    if (picked.length >= maxItems) break;
    if (!seenKinds.has(f.detectorKind)) {
      seenKinds.add(f.detectorKind);
      picked.push(f);
    }
  }
  for (const f of findings) {
    if (picked.length >= maxItems) break;
    if (!picked.some((p) => p.findingId === f.findingId)) {
      picked.push(f);
    }
  }
  return picked;
}

export async function runBoundedMurakumoPilot(
  findings: readonly KenshoFinding[],
  opts: {
    readyUrl?: string;
    baseUrl?: string;
    model?: string;
    maxSlots?: number;
    maxItems?: number;
    headroomReserve?: number;
    fetchImpl?: FetchLike;
    timeoutMs?: number;
  } = {},
): Promise<MurakumoPilotReport> {
  const readyUrl = opts.readyUrl ?? MURAKUMO_DEFAULT_READY_URL;
  const baseUrl = (opts.baseUrl ?? MURAKUMO_DEFAULT_BASE_URL).replace(/\/+$/, '');
  const endpoint = `${baseUrl}/chat/completions`;
  const model = opts.model ?? MURAKUMO_DEFAULT_MODEL;
  const headroomReserve = opts.headroomReserve ?? MURAKUMO_HEADROOM_RESERVE;
  const requestedSlots = Math.min(MURAKUMO_HARD_MAX_SLOTS, Math.max(1, Math.floor(opts.maxSlots ?? MURAKUMO_HARD_MAX_SLOTS)));
  const maxItems = Math.min(MURAKUMO_HARD_MAX_ITEMS, Math.max(1, Math.floor(opts.maxItems ?? MURAKUMO_HARD_MAX_ITEMS)));
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 60_000;

  const baseUrlIssue = validatePublicHttpsUrl(endpoint);
  if (baseUrlIssue) {
    return {
      status: 'hold',
      model,
      endpoint,
      readyUrl,
      temperature: 0,
      reasoningEffort: 'none',
      headroomReserve,
      maxConcurrentSlots: 0,
      observedFree: null,
      configuredCapacity: null,
      holdReason: `endpoint rejected: ${baseUrlIssue.message}`,
      attemptedItems: 0,
      acceptedItems: 0,
      rejectedItems: 0,
      acceptRate: null,
      meanLatencyMs: null,
      maxObservedConcurrency: 0,
      items: [],
    };
  }

  const ready = await checkMurakumoReadiness(readyUrl, fetchImpl, headroomReserve);
  if (!ready.admitted || ready.observedFree === null) {
    return {
      status: 'hold',
      model,
      endpoint,
      readyUrl,
      temperature: 0,
      reasoningEffort: 'none',
      headroomReserve,
      maxConcurrentSlots: 0,
      observedFree: ready.observedFree,
      configuredCapacity: ready.configuredCapacity,
      holdReason: ready.reason,
      attemptedItems: 0,
      acceptedItems: 0,
      rejectedItems: 0,
      acceptRate: null,
      meanLatencyMs: null,
      maxObservedConcurrency: 0,
      items: [],
    };
  }

  const effectiveSlots = Math.min(requestedSlots, ready.observedFree - headroomReserve);
  const selected = selectPilotFindings(findings, maxItems);
  if (effectiveSlots < 1 || selected.length === 0) {
    return {
      status: 'hold',
      model,
      endpoint,
      readyUrl,
      temperature: 0,
      reasoningEffort: 'none',
      headroomReserve,
      maxConcurrentSlots: Math.max(0, effectiveSlots),
      observedFree: ready.observedFree,
      configuredCapacity: ready.configuredCapacity,
      holdReason: selected.length === 0 ? 'no findings selected for pilot' : 'effectiveSlots < 1 after headroom reserve',
      attemptedItems: 0,
      acceptedItems: 0,
      rejectedItems: 0,
      acceptRate: null,
      meanLatencyMs: null,
      maxObservedConcurrency: 0,
      items: [],
    };
  }

  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const apiKey = (process.env.MURAKUMO_API_KEY ?? '').trim();
  if (apiKey) {
    headers['authorization'] = `Bearer ${apiKey}`;
  }

  const results: MurakumoPilotItemResult[] = new Array(selected.length);
  let nextIdx = 0;
  let inFlight = 0;
  let maxObservedConcurrency = 0;

  const runWorker = async (): Promise<void> => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= selected.length) return;
      const finding = selected[idx];
      const built = buildMurakumoExplanationPrompt(finding);
      inFlight += 1;
      if (inFlight > maxObservedConcurrency) maxObservedConcurrency = inFlight;
      const t0 = performance.now();
      try {
        const res = await fetchChecked(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: built.system },
              { role: 'user', content: built.prompt },
            ],
            max_tokens: 512,
            temperature: 0,
            reasoning_effort: 'none',
            stream: false,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        }, undefined, fetchImpl);
        const latencyMs = Math.round(performance.now() - t0);
        const servedNode = res.headers.get('x-murakumo-served-head') ?? res.headers.get('x-murakumo-node') ?? null;
        if (!res.ok) {
          const errText = (await res.text().catch(() => '')).slice(0, 200);
          results[idx] = {
            findingId: finding.findingId,
            detectorKind: finding.detectorKind,
            entityCode: finding.entityCode,
            indicatorCode: finding.indicatorCode,
            period: finding.period,
            promptSha256: built.promptSha256,
            inputDigest: built.inputDigest,
            outputSha256: null,
            latencyMs,
            servedNode,
            httpStatus: res.status,
            validatorAccepted: false,
            validatorReason: null,
            proposal: null,
            error: `HTTP ${res.status}: ${errText}`,
          };
          continue;
        }
        const payload = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
        const rawContent = typeof payload.choices?.[0]?.message?.content === 'string'
          ? payload.choices[0].message.content
          : '';
        const outputSha256 = rawContent ? sha256Prefixed(rawContent) : null;
        const validated = validateMurakumoExplanationOutput(rawContent);
        results[idx] = {
          findingId: finding.findingId,
          detectorKind: finding.detectorKind,
          entityCode: finding.entityCode,
          indicatorCode: finding.indicatorCode,
          period: finding.period,
          promptSha256: built.promptSha256,
          inputDigest: built.inputDigest,
          outputSha256,
          latencyMs,
          servedNode,
          httpStatus: res.status,
          validatorAccepted: validated.ok,
          validatorReason: validated.ok ? null : validated.reason,
          proposal: validated.ok ? validated.value : null,
          error: null,
        };
      } catch (err) {
        results[idx] = {
          findingId: finding.findingId,
          detectorKind: finding.detectorKind,
          entityCode: finding.entityCode,
          indicatorCode: finding.indicatorCode,
          period: finding.period,
          promptSha256: built.promptSha256,
          inputDigest: built.inputDigest,
          outputSha256: null,
          latencyMs: Math.round(performance.now() - t0),
          servedNode: null,
          httpStatus: null,
          validatorAccepted: false,
          validatorReason: null,
          proposal: null,
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        inFlight -= 1;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(effectiveSlots, selected.length) }, () => runWorker()));

  const attemptedItems = results.length;
  const acceptedItems = results.filter((r) => r.validatorAccepted).length;
  const rejectedItems = attemptedItems - acceptedItems;
  const latencies = results.map((r) => r.latencyMs).filter((ms): ms is number => typeof ms === 'number');
  const meanLatencyMs = latencies.length > 0 ? round2(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;

  return {
    status: 'executed',
    model,
    endpoint,
    readyUrl,
    temperature: 0,
    reasoningEffort: 'none',
    headroomReserve,
    maxConcurrentSlots: effectiveSlots,
    observedFree: ready.observedFree,
    configuredCapacity: ready.configuredCapacity,
    holdReason: null,
    attemptedItems,
    acceptedItems,
    rejectedItems,
    acceptRate: attemptedItems > 0 ? round2(acceptedItems / attemptedItems) : null,
    meanLatencyMs,
    maxObservedConcurrency,
    items: results,
  };
}

export async function probePublicMetadataSummary(
  url = 'https://api.worldbank.org/v2/indicator/GC.DOD.TOTL.GD.ZS?format=json',
  fetchImpl: FetchLike = fetch,
): Promise<PublicMetadataProbeResult> {
  const fetchedAt = new Date().toISOString();
  const issue = validatePublicHttpsUrl(url);
  if (issue) {
    return {
      ok: false,
      url,
      fetchedAt,
      httpStatus: null,
      sha256: null,
      indicatorId: null,
      indicatorName: null,
      sourceOrg: null,
      fullTextBytesHeld: 0,
      piiExcluded: true,
      r2Used: false,
      error: issue.message,
    };
  }
  try {
    const res = await fetchChecked(url, { signal: AbortSignal.timeout(10_000) }, undefined, fetchImpl);
    if (!res.ok) {
      return {
        ok: false,
        url,
        fetchedAt,
        httpStatus: res.status,
        sha256: null,
        indicatorId: null,
        indicatorName: null,
        sourceOrg: null,
        fullTextBytesHeld: 0,
        piiExcluded: true,
        r2Used: false,
        error: `HTTP ${res.status}`,
      };
    }
    const text = await res.text();
    const sha256 = sha256Prefixed(text);
    const parsed = JSON.parse(text) as unknown;
    const entry = Array.isArray(parsed) && Array.isArray(parsed[1]) ? (parsed[1][0] as Record<string, unknown> | undefined) : undefined;
    return {
      ok: true,
      url,
      fetchedAt,
      httpStatus: res.status,
      sha256,
      indicatorId: typeof entry?.id === 'string' ? entry.id : null,
      indicatorName: typeof entry?.name === 'string' ? entry.name : null,
      sourceOrg: typeof entry?.sourceOrganization === 'string' ? entry.sourceOrganization : null,
      fullTextBytesHeld: 0,
      piiExcluded: true,
      r2Used: false,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      url,
      fetchedAt,
      httpStatus: null,
      sha256: null,
      indicatorId: null,
      indicatorName: null,
      sourceOrg: null,
      fullTextBytesHeld: 0,
      piiExcluded: true,
      r2Used: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function buildEvidenceMarkdown(report: ToukeiEvidenceReport): string {
  const lines: string[] = [
    '# Kensho Track A — Official Statistics Contradiction & Definition-Shift Audit (AWAI-4722)',
    '',
    `- Parent issue: \`${report.parentIssue}\` / Scope: \`${report.scope}\``,
    `- Generated at: \`${report.generatedAt}\``,
    `- Dataset label: \`${report.fixtureLabel}\` (\`liveTelemetry=${report.liveTelemetry}\`)`,
    `- Snapshot \`basisCid\`: \`${report.basisCid}\``,
    `- Schema DDL \`sha256\`: \`${report.schemaDdlSha256}\``,
    `- Input digest: \`${report.inputDigest}\``,
    `- Governance: \`b2Compatible=${report.b2Compatible}\`, \`durableObjectsUsed=${report.durableObjectsUsed}\`, \`r2Used=${report.r2Used}\`, \`piiExcluded=${report.piiExcluded}\`, \`fullTextBytesHeld=${report.fullTextBytesHeld}\``,
    '',
    '## Detector Summary',
    '',
    `| Metric | Value |`,
    `| --- | ---: |`,
    `| Claims validated | ${report.auditSummary.claimCount} |`,
    `| Disagreements detected | ${report.auditSummary.disagreementCount} |`,
    `| Findings synthesized | ${report.auditSummary.findingCount} |`,
    `| Allocation plans | ${report.auditSummary.allocationPlanCount} |`,
    `| Unmeasured identities (null preserved) | ${report.auditSummary.unmeasuredIdentityCount} |`,
    `| Cross-agency divergence | ${report.auditSummary.byDetector['cross-agency-divergence']} |`,
    `| Methodology/definition shift | ${report.auditSummary.byDetector['methodology-definition-shift']} |`,
    `| Arithmetic identity break | ${report.auditSummary.byDetector['arithmetic-identity-break']} |`,
    `| Revision drift | ${report.auditSummary.byDetector['revision-drift']} |`,
    '',
    '## Read-Only Ontology SQL Query Summaries (`dialect: palantir`)',
    '',
    '| Query ID | Rows | Scanned | Read-Only |',
    '| --- | ---: | ---: | --- |',
    ...report.sqlQuerySummaries.map((q) => `| \`${q.queryId}\` | ${q.rowCount} | ${q.scannedRows} | ${q.readOnly} |`),
    '',
  ];

  if (report.pilot) {
    lines.push(
      '## Bounded Murakumo Pilot',
      '',
      `- Status: \`${report.pilot.status}\`${report.pilot.holdReason ? ` (${report.pilot.holdReason})` : ''}`,
      `- Model: \`${report.pilot.model}\` (\`temperature=${report.pilot.temperature}\`, \`reasoning_effort=${report.pilot.reasoningEffort}\`)`,
      `- Capacity: \`observedFree=${report.pilot.observedFree ?? 'unmeasured'}\`, \`configured=${report.pilot.configuredCapacity ?? 'unmeasured'}\`, \`headroomReserve=${report.pilot.headroomReserve}\`, \`maxConcurrentSlots=${report.pilot.maxConcurrentSlots}\`, \`maxObservedConcurrency=${report.pilot.maxObservedConcurrency}\``,
      `- Items: \`attempted=${report.pilot.attemptedItems}\`, \`accepted=${report.pilot.acceptedItems}\`, \`rejected=${report.pilot.rejectedItems}\`, \`acceptRate=${report.pilot.acceptRate ?? 'unmeasured'}\`, \`meanLatencyMs=${report.pilot.meanLatencyMs ?? 'unmeasured'}\``,
      '',
    );
    if (report.pilot.items.length > 0) {
      lines.push('| Finding ID | Detector | Latency (ms) | Node | Accepted | Prompt SHA-256 (prefix) | Reason / Error |');
      lines.push('| --- | --- | ---: | --- | --- | --- | --- |');
      for (const item of report.pilot.items) {
        lines.push(
          `| \`${item.findingId}\` | \`${item.detectorKind}\` | ${item.latencyMs ?? 'n/a'} | \`${item.servedNode ?? 'n/a'}\` | ${item.validatorAccepted} | \`${item.promptSha256.slice(0, 19)}\` | ${item.validatorReason ?? item.error ?? 'ok'} |`,
        );
      }
      lines.push('');
    }
  }

  lines.push(
    '> All outputs are read-only evidence/proposals (`proposalOnly=true`, `grantsAuthority=false`, `dataEqualsAuthority=false`). No fraud, guilt, or intent verdicts are generated.',
    '',
  );
  return lines.join('\n');
}

export function writeToukeiEvidence(dir: string, report: ToukeiEvidenceReport): { jsonPath: string; mdPath: string } {
  mkdirSync(dir, { recursive: true });
  const jsonPath = path.join(dir, 'pilot-report.json');
  const mdPath = path.join(dir, 'README.md');
  writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  writeFileSync(mdPath, buildEvidenceMarkdown(report), 'utf8');
  return { jsonPath, mdPath };
}

function parseArgs(argv: string[]): {
  pilot: boolean;
  publicMetadata: boolean;
  maxSlots: number;
  maxItems: number;
  writeEvidenceDir: string | null;
} {
  let pilot = false;
  let publicMetadata = false;
  let maxSlots = MURAKUMO_HARD_MAX_SLOTS;
  let maxItems = MURAKUMO_HARD_MAX_ITEMS;
  let writeEvidenceDir: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--pilot') pilot = true;
    else if (arg === '--public-metadata') publicMetadata = true;
    else if (arg === '--max-slots' && i + 1 < argv.length) maxSlots = Number(argv[++i]);
    else if (arg === '--max-items' && i + 1 < argv.length) maxItems = Number(argv[++i]);
    else if (arg === '--write-evidence' && i + 1 < argv.length) writeEvidenceDir = argv[++i];
  }
  return { pilot, publicMetadata, maxSlots, maxItems, writeEvidenceDir };
}

function summarizeQueries(summaries: readonly ToukeiSqlQuerySummary[]): ToukeiEvidenceReport['sqlQuerySummaries'] {
  return summaries.map((q) => ({
    queryId: q.queryId,
    rowCount: q.rowCount,
    scannedRows: q.scannedRows,
    readOnly: q.readOnly,
    columns: q.columns,
    sampleRows: q.rows.slice(0, 5),
  }));
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const audit = runToukeiContradictionAudit({
    claims: TOUKEI_CURATED_FIXTURE.claims,
    indicatorRules: TOUKEI_CURATED_FIXTURE.indicatorRules,
    identitySpecs: TOUKEI_CURATED_FIXTURE.identitySpecs,
    maxConcurrentSlots: Math.min(MURAKUMO_HARD_MAX_SLOTS, Math.max(1, Math.floor(args.maxSlots))),
    headroomReserveSlots: MURAKUMO_HEADROOM_RESERVE,
    priorityRank: 2,
  });
  const snap = buildToukeiAuditSnapshot(audit);
  const querySummaries = evaluateToukeiSqlQueries(snap.verified);

  const pilot = args.pilot
    ? await runBoundedMurakumoPilot(audit.findings, {
      maxSlots: args.maxSlots,
      maxItems: args.maxItems,
    })
    : null;

  const publicMetadataProbe = args.publicMetadata
    ? await probePublicMetadataSummary()
    : null;

  const report: ToukeiEvidenceReport = {
    scope: 'codex:AWAI-4722',
    parentIssue: 'AWAI-4721',
    generatedAt: new Date().toISOString(),
    fixtureLabel: TOUKEI_CURATED_FIXTURE.label,
    liveTelemetry: TOUKEI_CURATED_FIXTURE.liveTelemetry,
    schemaDdlSha256: KENSHO_DDL_SHA256,
    basisCid: snap.basisCid,
    inputDigest: audit.inputDigest,
    b2Compatible: true,
    durableObjectsUsed: false,
    r2Used: false,
    piiExcluded: true,
    fullTextBytesHeld: 0,
    auditSummary: audit.summary,
    unmeasuredIdentities: audit.unmeasuredIdentities,
    sqlQuerySummaries: summarizeQueries(querySummaries),
    pilot,
    publicMetadataProbe,
  };

  if (args.writeEvidenceDir) {
    const written = writeToukeiEvidence(args.writeEvidenceDir, report);
    console.log(JSON.stringify({ written, basisCid: report.basisCid, pilotStatus: pilot?.status ?? 'skipped', auditSummary: audit.summary }, null, 2));
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
