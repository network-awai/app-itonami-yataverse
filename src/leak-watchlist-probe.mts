// Streaming watchlist probe over the published hash-only email index
// (AWAI-4533 Track A).
//
// The epoch5 email index is ~1.84GB of JSON: it must never be materialized
// as one string or one parsed graph (PR613 hit V8 string-length limits and
// OOM-class memory). This module scans the index as a byte stream, hashing
// every byte so the caller can verify the published sha256 BEFORE trusting
// any hit, and matches watchlist entries by sha256(email)[:16] only.
//
// Privacy (ADR-0093): raw watchlist addresses stay in host memory only.
// Reports carry counts, emailHash16 values, domain hashes
// (sha256(domain)[:16]), and member/archive locators -- never a raw
// address, never a raw watchlist domain.
import crypto from 'node:crypto';
import {
  domainOfEmail,
  emailHash16,
  normalizeDomain,
  normalizeEmail,
} from './leak-email-lookup.mts';

export const EPOCH5_PACK_CID = 'bafyreih4ldmvospus32kdjz7dd6khsk3ld3qfqhvdkfmgfan3tjiyaakv4';
export const EPOCH5_EMAIL_INDEX_KEY = `epoch5-email-index/${EPOCH5_PACK_CID}.json`;
export const EPOCH5_EMAIL_INDEX_SHA256 = 'd114fe5ee78761dae9d142f6615d3e227179a2a703741b2e05bd7d5525cf3f20';
export const EPOCH5_EMAIL_INDEX_ENTRIES = 5466981;
export const WATCHLIST_KEYCHAIN_SERVICE = 'yataverse-leak-watchlist';

export const sha256hexOf = (value: string): string =>
  crypto.createHash('sha256').update(value, 'utf8').digest('hex');

/** Domain reference for reports: sha256(normalizedDomain)[:16], never the domain itself. */
export function domainHash16(domain: string): string {
  return sha256hexOf(normalizeDomain(domain)).slice(0, 16);
}

export interface WatchlistProbeHit {
  readonly emailHash16: string;
  readonly hitCount: number;
  readonly memberPaths: string[];
  readonly archiveIds: string[];
}

export interface WatchlistDomainHit {
  readonly domainHash16: string;
  readonly hitCount: number;
  readonly archiveIds: string[];
}

export interface WatchlistProbeReport {
  readonly probed: number;
  readonly watchlistSource: string;
  readonly indexEntries: number;
  readonly indexSha256: string;
  readonly indexSha256Verified: boolean;
  readonly exactWithHits: number;
  readonly exactTotalHits: number;
  readonly exactHits: WatchlistProbeHit[];
  readonly domainWithHits: number;
  readonly domainTotalHits: number;
  readonly domainHits: WatchlistDomainHit[];
  readonly elapsedMs: number;
}

export interface WatchlistRefs {
  /** emailHash16 -> normalized email held only in memory for domain derivation. */
  readonly byHash: Map<string, string>;
  /** normalized domain -> domainHash16. */
  readonly domains: Map<string, string>;
}

/** Build in-memory exact/domain reference sets from normalized watchlist emails. */
export function watchlistRefs(emails: readonly string[]): WatchlistRefs {
  const byHash = new Map<string, string>();
  const domains = new Map<string, string>();
  for (const raw of emails) {
    const email = normalizeEmail(raw);
    if (!email.includes('@')) continue;
    byHash.set(emailHash16(email), email);
    const domain = domainOfEmail(email);
    if (domain) domains.set(domain, domainHash16(domain));
  }
  return { byHash, domains };
}

/**
 * Parse a watchlist secret value: lines and/or comma-separated addresses,
 * `#` comments ignored. Same conventions as leak-email-lookup loadWatchlist.
 */
export function parseWatchlistText(text: string): string[] {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    for (const part of line.split('#')[0]!.split(',')) {
      const email = part.trim().toLowerCase();
      if (email.includes('@') && email.length <= 320) out.add(email);
    }
  }
  return [...out];
}

const ENTRY_RE =
  /\{\s*"emailHash16"\s*:\s*"([0-9a-f]{16})"\s*,\s*"domain"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"memberPath"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"archiveId"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"memberSha256"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"byteSize"\s*:\s*\d+\s*\}/g;

function unescapeJsonString(s: string): string {
  try {
    return JSON.parse(`"${s}"`) as string;
  } catch {
    return s;
  }
}

/**
 * Incrementally scan index JSON text held in `carry`. Returns the unprocessed
 * tail (an incomplete trailing entry, bounded by entry size). Matches are
 * reported via `onEntry` in stream order.
 */
export function scanIndexText(
  carry: string,
  onEntry: (e: { emailHash16: string; domain: string; memberPath: string; archiveId: string }) => void,
): string {
  ENTRY_RE.lastIndex = 0;
  let lastEnd = 0;
  let m: RegExpExecArray | null;
  while ((m = ENTRY_RE.exec(carry)) !== null) {
    onEntry({
      emailHash16: m[1]!,
      domain: unescapeJsonString(m[2] ?? ''),
      memberPath: unescapeJsonString(m[3] ?? ''),
      archiveId: unescapeJsonString(m[4] ?? ''),
    });
    lastEnd = m.index + m[0].length;
  }
  return carry.slice(lastEnd);
}

/**
 * Probe a byte stream of index JSON against watchlist references.
 * Hashes every byte; the caller compares `indexSha256` with the published
 * digest and must discard the report on mismatch (fail closed).
 * Member locators per exact hit are capped at `maxLocatorsPerHit`.
 */
export async function probeIndexStream(
  stream: AsyncIterable<Uint8Array>,
  refs: WatchlistRefs,
  opts: {
    watchlistSource: string;
    probed: number;
    maxLocatorsPerHit?: number;
    startedAt?: number;
  },
): Promise<WatchlistProbeReport> {
  const startedAt = opts.startedAt ?? Date.now();
  const maxLocators = opts.maxLocatorsPerHit ?? 5;
  const hash = crypto.createHash('sha256');
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let carry = '';
  let entries = 0;
  const exact = new Map<string, { count: number; memberPaths: string[]; archives: Set<string> }>();
  const domainHits = new Map<string, { count: number; archives: Set<string> }>();

  const onEntry = (e: { emailHash16: string; domain: string; memberPath: string; archiveId: string }): void => {
    entries++;
    if (refs.byHash.has(e.emailHash16)) {
      let agg = exact.get(e.emailHash16);
      if (!agg) {
        agg = { count: 0, memberPaths: [], archives: new Set() };
        exact.set(e.emailHash16, agg);
      }
      agg.count++;
      if (agg.memberPaths.length < maxLocators) agg.memberPaths.push(e.memberPath);
      agg.archives.add(e.archiveId);
    }
    const domainRef = e.domain ? refs.domains.get(normalizeDomain(e.domain)) : undefined;
    if (domainRef) {
      let agg = domainHits.get(domainRef);
      if (!agg) {
        agg = { count: 0, archives: new Set() };
        domainHits.set(domainRef, agg);
      }
      agg.count++;
      agg.archives.add(e.archiveId);
    }
  };

  for await (const part of stream) {
    hash.update(part);
    carry += decoder.decode(part, { stream: true });
    carry = scanIndexText(carry, onEntry);
    if (carry.length > 1024 * 1024) throw new Error('leak-watchlist-probe-index-malformed: entry-too-large');
  }
  carry += decoder.decode();
  carry = scanIndexText(carry, onEntry);
  if (carry.trim() && carry.trim() !== ']' && carry.trim() !== '[') {
    // A trailing partial entry means the stream was truncated mid-entry.
    // The sha256 check will also fail; surface it as a scan error too.
    throw new Error(`leak-watchlist-probe-truncated-entry: tail=${carry.trim().slice(0, 80)}`);
  }
  const indexSha256 = hash.digest('hex');
  const exactHits: WatchlistProbeHit[] = [...exact.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([emailHash16Value, agg]) => ({
      emailHash16: emailHash16Value,
      hitCount: agg.count,
      memberPaths: agg.memberPaths,
      archiveIds: [...agg.archives].sort(),
    }));
  const domainHitRows: WatchlistDomainHit[] = [...domainHits.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([domainHash, agg]) => ({
      domainHash16: domainHash,
      hitCount: agg.count,
      archiveIds: [...agg.archives].sort(),
    }));
  return {
    probed: opts.probed,
    watchlistSource: opts.watchlistSource,
    indexEntries: entries,
    indexSha256,
    indexSha256Verified: false, // set by caller after comparing to the published digest
    exactWithHits: exactHits.length,
    exactTotalHits: exactHits.reduce((n, h) => n + h.hitCount, 0),
    exactHits,
    domainWithHits: domainHitRows.length,
    domainTotalHits: domainHitRows.reduce((n, h) => n + h.hitCount, 0),
    domainHits: domainHitRows,
    elapsedMs: Date.now() - startedAt,
  };
}
