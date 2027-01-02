// Deterministic local email/PII leak lookup over the torrent corpus.
//
// NOT LLM-dependent: exact-email and domain matching are pure functions over
// sha256 hashes. Raw watchlist addresses are read locally (file or env), only
// ever hashed, and never written to records, logs, or packs. Reports contain
// only hit counts plus member/archive locators -- never leaked secrets or
// passwords.
//
// Hash convention matches src/leak-monitor.mts watch probes:
//   emailHash16 = sha256(normalizedEmail).slice(0, 16)
// so lookup hits join with existing WatchProbe.sha16 values.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const sha256hex = (b: Uint8Array | string): string =>
  crypto.createHash('sha256').update(b).digest('hex');

/** Normalize an email address for hashing: trim + lowercase. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** 16-hex-char lookup key for an email address. */
export function emailHash16(email: string): string {
  return sha256hex(normalizeEmail(email)).slice(0, 16);
}

/** Normalize a domain for hashing/comparison: lowercase, strip trailing dot. */
export function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/\.$/, '');
}

/** Registrable-domain-ish guard shared with leak-pipeline domain filtering. */
export function isDomainLike(value: string): boolean {
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(value);
}

/** Extract the domain part of a normalized email, or null. */
export function domainOfEmail(email: string): string | null {
  const at = normalizeEmail(email).lastIndexOf('@');
  if (at <= 0) return null;
  const domain = normalizeDomain(email.slice(at + 1));
  return domain && isDomainLike(domain) ? domain : null;
}

/** Shared deterministic email pattern (streaming extractors must reuse this). */
export const EMAIL_RE =
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/**
 * Deterministically extract unique normalized emails from text, bounded.
 * Pure function: no network, no model, no watchlist involved.
 */
export function extractEmails(
  text: string,
  maxEmails = 500,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  EMAIL_RE.lastIndex = 0;
  for (;;) {
    const m = EMAIL_RE.exec(text);
    if (!m) break;
    const email = normalizeEmail(m[0]);
    if (email.length > 320) continue;
    if (!seen.has(email)) {
      seen.add(email);
      out.push(email);
      if (out.length >= maxEmails) break;
    }
  }
  return out;
}

export interface LeakEmailIndexEntry {
  /** sha256(normalizedEmail)[:16]; the ONLY email-derived value stored. */
  readonly emailHash16: string;
  readonly domain: string;
  readonly memberPath: string;
  readonly archiveId: string;
  readonly memberSha256: string;
  readonly byteSize: number;
}

export interface LeakCorpusMember {
  readonly memberPath: string;
  readonly archiveId: string;
  readonly memberSha256: string;
  readonly text: string;
  readonly byteSize: number;
}

/**
 * Build a hash-only lookup index from corpus member texts.
 * The index JSON never contains a raw email address: only hashes plus
 * member/archive locators needed for hit reporting.
 */
export function buildEmailLookupIndex(
  members: readonly LeakCorpusMember[],
  opts: { maxEmailsPerMember?: number } = {},
): LeakEmailIndexEntry[] {
  const out: LeakEmailIndexEntry[] = [];
  const seen = new Set<string>();
  for (const m of members) {
    for (const email of extractEmails(m.text, opts.maxEmailsPerMember ?? 500)) {
      const key = `${emailHash16(email)}|${m.memberSha256}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const domain = domainOfEmail(email) ?? '';
      out.push({
        emailHash16: emailHash16(email),
        domain,
        memberPath: m.memberPath,
        archiveId: m.archiveId,
        memberSha256: m.memberSha256,
        byteSize: m.byteSize,
      });
    }
  }
  out.sort((a, b) =>
    a.emailHash16 < b.emailHash16
      ? -1
      : a.emailHash16 > b.emailHash16
        ? 1
        : a.memberPath < b.memberPath
          ? -1
          : 1,
  );
  return out;
}

export interface LeakEmailHit {
  readonly emailHash16: string;
  readonly hitCount: number;
  readonly memberPaths: string[];
  readonly archiveIds: string[];
}

export interface LeakDomainHit {
  readonly domain: string;
  readonly hitCount: number;
  readonly memberPaths: string[];
  readonly archiveIds: string[];
}

/** Exact-email point lookup over a hash-only index. */
export function queryEmailLookup(
  index: readonly LeakEmailIndexEntry[],
  email: string,
  limitMembers = 100,
): LeakEmailHit {
  const want = emailHash16(email);
  const memberPaths: string[] = [];
  const archiveSet = new Set<string>();
  let hitCount = 0;
  for (const e of index) {
    if (e.emailHash16 !== want) continue;
    hitCount++;
    if (memberPaths.length < limitMembers) memberPaths.push(e.memberPath);
    archiveSet.add(e.archiveId);
  }
  return {
    emailHash16: want,
    hitCount,
    memberPaths,
    archiveIds: [...archiveSet].sort(),
  };
}

/** Domain point lookup over a hash-only index (domain stored in clear as locator). */
export function queryDomainLookup(
  index: readonly LeakEmailIndexEntry[],
  domain: string,
  limitMembers = 100,
): LeakDomainHit {
  const want = normalizeDomain(domain);
  const memberPaths: string[] = [];
  const archiveSet = new Set<string>();
  let hitCount = 0;
  for (const e of index) {
    if (e.domain !== want) continue;
    hitCount++;
    if (memberPaths.length < limitMembers) memberPaths.push(e.memberPath);
    archiveSet.add(e.archiveId);
  }
  return { domain: want, hitCount, memberPaths, archiveIds: [...archiveSet].sort() };
}

/**
 * Load a private watchlist WITHOUT logging its contents.
 * File: one address per line, `#` comments and blanks ignored.
 * Env fallback: LEAK_WATCHLIST (comma-separated). Returns normalized
 * addresses plus the source label for count-only reporting.
 * Never hardcodes an owner address: callers must supply the file/env.
 */
export function loadWatchlist(opts: {
  file?: string;
  env?: NodeJS.ProcessEnv;
}): { emails: string[]; source: 'file' | 'env' | 'empty' } {
  const env = opts.env ?? process.env;
  const file = opts.file ?? env.LEAK_WATCHLIST_FILE ?? '';
  if (file && fs.existsSync(path.resolve(file))) {
    const emails = fs
      .readFileSync(path.resolve(file), 'utf8')
      .split(/\r?\n/)
      .map((l) => l.split('#')[0]!.trim().toLowerCase())
      .filter((l) => l.includes('@') && l.length <= 320);
    return { emails: [...new Set(emails)], source: 'file' };
  }
  const envList = String(env.LEAK_WATCHLIST ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.includes('@') && s.length <= 320);
  if (envList.length) return { emails: [...new Set(envList)], source: 'env' };
  return { emails: [], source: 'empty' };
}

export interface LeakWatchlistReport {
  readonly probed: number;
  readonly withHits: number;
  readonly totalHits: number;
  readonly hits: LeakEmailHit[];
  readonly source: 'file' | 'env' | 'empty';
}

/**
 * Probe a watchlist against the index. The report carries hashes and
 * locators only -- safe to persist; it cannot reveal addresses or secrets.
 */
export function probeWatchlistIndex(
  index: readonly LeakEmailIndexEntry[],
  watchlist: readonly string[],
  source: 'file' | 'env' | 'empty',
): LeakWatchlistReport {
  const hits: LeakEmailHit[] = [];
  for (const email of watchlist) {
    const hit = queryEmailLookup(index, email);
    if (hit.hitCount > 0) hits.push(hit);
  }
  return {
    probed: watchlist.length,
    withHits: hits.length,
    totalHits: hits.reduce((n, h) => n + h.hitCount, 0),
    hits,
    source,
  };
}

/** Snapshot fact rows for LeakEmailHit: hashes + locators, no raw addresses. */
export function emailHitsToFacts(report: LeakWatchlistReport): Array<Record<string, unknown>> {
  return report.hits.map((h) => ({
    id: `email-hit-${h.emailHash16}`,
    connectorId: 'leak.email-hit',
    lookupId: `email-hit:${h.emailHash16}`,
    emailHash16: h.emailHash16,
    hitCount: h.hitCount,
    memberPaths: h.memberPaths.join(','),
    archiveIds: h.archiveIds.join(','),
  }));
}
