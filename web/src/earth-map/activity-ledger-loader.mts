// AWAI-5252: Scale-gated same-origin client loader for Living Map Phase 2
// Bot / Collector Activity & Commit DAG Ledger (GET /ontology/v1/activity/ledger).
// Zero external browser hosts, zero node:* imports, fail-closed host & schema validation,
// and ETag / If-None-Match (304 Not Modified) conditional polling.
import {
  ACTIVITY_LEDGER_SCHEMA,
  type ActivityLedgerResponse,
  type ActivityLedgerScaleFilter,
} from '../../../ontology/realtime/activity-ledger-ontology.mts';
import { isPrivateOrLoopbackHost } from '../../../src/private-host.mts';

export interface LoadActivityLedgerOptions {
  readonly scale: ActivityLedgerScaleFilter;
  readonly windowMin?: number;
  readonly baseUrl?: string;
  readonly ifNoneMatch?: string | null;
  readonly previous?: ActivityLedgerResponse | null;
  readonly fetchImpl?: typeof fetch;
}

export type LoadActivityLedgerResult =
  | {
      readonly status: 'ok';
      readonly httpStatus: 200;
      readonly url: string;
      readonly etag: string | null;
      readonly data: ActivityLedgerResponse;
    }
  | {
      readonly status: 'not-modified';
      readonly httpStatus: 304;
      readonly url: string;
      readonly etag: string | null;
      readonly data: ActivityLedgerResponse;
    };

export function resolveSameOriginActivityLedgerUrl(
  scale: ActivityLedgerScaleFilter,
  windowMin = 360,
  baseUrl = '',
): string {
  const safeWindow = Math.max(15, Math.min(360, Math.round(windowMin)));
  const path = `/ontology/v1/activity/ledger?scale=${encodeURIComponent(scale)}&window=${safeWindow}m`;
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) return path;

  let parsed: URL;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new Error('activity-loader-url-rejected: invalid baseUrl');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('activity-loader-url-rejected: baseUrl must use https');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('activity-loader-url-rejected: baseUrl must not include credentials, query, or hash');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error('activity-loader-url-rejected: private or loopback baseUrl forbidden');
  }
  if (host !== 'yataverse.com' && !host.endsWith('.yataverse.com')) {
    throw new Error('activity-loader-url-rejected: external host forbidden (' + host + ')');
  }
  return parsed.origin + path;
}

function isValidCoord(c: unknown): c is { lat: number; lon: number } {
  if (!c || typeof c !== 'object') return false;
  const o = c as { lat?: unknown; lon?: unknown };
  return (
    typeof o.lat === 'number'
    && Number.isFinite(o.lat)
    && o.lat >= -90
    && o.lat <= 90
    && typeof o.lon === 'number'
    && Number.isFinite(o.lon)
    && o.lon >= -180
    && o.lon <= 180
  );
}

export function validateActivityLedgerResponse(raw: unknown): ActivityLedgerResponse {
  if (!raw || typeof raw !== 'object') {
    throw new Error('activity-ledger-invalid: expected object');
  }
  const doc = raw as Partial<ActivityLedgerResponse>;
  if (doc.ok !== true || doc.schema !== ACTIVITY_LEDGER_SCHEMA) {
    throw new Error('activity-ledger-invalid: unexpected schema');
  }
  if (doc.r2Used !== false) {
    throw new Error('activity-ledger-guardrail: r2Used must be false');
  }
  if (doc.piiExcluded !== true) {
    throw new Error('activity-ledger-guardrail: piiExcluded must be true');
  }
  if (doc.durableObjectsUsed !== false) {
    throw new Error('activity-ledger-guardrail: durableObjectsUsed must be false');
  }
  if (!Array.isArray(doc.entries) || !Array.isArray(doc.checkpoints)) {
    throw new Error('activity-ledger-invalid: entries and checkpoints must be arrays');
  }
  for (const e of doc.entries) {
    if (!e || typeof e.entryId !== 'string' || typeof e.actor !== 'string' || typeof e.commitHead !== 'string') {
      throw new Error('activity-ledger-invalid: malformed entry');
    }
    if (!isValidCoord(e.hubCoord) || !isValidCoord(e.targetCoord)) {
      throw new Error('activity-ledger-invalid: entry coordinates out of WGS-84 bounds');
    }
    if (e.epistemicStatus !== 'observed') {
      throw new Error('activity-ledger-guardrail: non-observed entry rejected from activity ledger');
    }
    if (e.provenance !== 'observed' && e.provenance !== 'pinned-fallback' && e.provenance !== 'bot-commit') {
      throw new Error('activity-ledger-invalid: unexpected entry provenance');
    }
  }
  if (!doc.horizon || doc.horizon.proposalOnly !== true || doc.horizon.grantsAuthority !== false) {
    throw new Error('activity-ledger-guardrail: horizon slot must remain proposalOnly with zero authority');
  }
  return doc as ActivityLedgerResponse;
}

export async function loadActivityLedger(opts: LoadActivityLedgerOptions): Promise<LoadActivityLedgerResult> {
  const url = resolveSameOriginActivityLedgerUrl(opts.scale, opts.windowMin ?? 360, opts.baseUrl ?? '');
  const fetchFn = opts.fetchImpl ?? fetch;
  const headers: Record<string, string> = { accept: 'application/json' };
  if (opts.ifNoneMatch && opts.previous) {
    headers['if-none-match'] = opts.ifNoneMatch;
  }
  const res = await fetchFn(url, { method: 'GET', headers });
  const etag = res.headers.get('etag');

  if (res.status === 304 && opts.previous) {
    return {
      status: 'not-modified',
      httpStatus: 304,
      url,
      etag: etag ?? opts.ifNoneMatch ?? null,
      data: opts.previous,
    };
  }
  if (res.status !== 200) {
    throw new Error(`activity-ledger-http-${res.status}`);
  }
  const json = await res.json();
  const validated = validateActivityLedgerResponse(json);
  return {
    status: 'ok',
    httpStatus: 200,
    url,
    etag: etag ?? validated.head.etag,
    data: validated,
  };
}
