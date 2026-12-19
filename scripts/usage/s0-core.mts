// Pure parts of the S0 usage measurement (AWAI-3997, ADR 0053 §段階 S0).
// No network, no credentials: classify B2 object names, total the versions a listing returned,
// and turn bytes into a storage cost estimate. scripts/usage/s0.mts does the I/O.

/** One entry of b2_list_file_versions, reduced to the fields used here. */
export type B2Version = {
  fileName: string;
  fileId: string;
  action: 'upload' | 'hide' | 'start' | 'folder' | string;
  contentLength: number;
  uploadTimestamp: number;
};

export type Totals = { files: number; bytes: number };
export type ClassName = 'blocks' | 'drive-packs' | 'e2ee-packs' | 'receipts' | 'other';
export const CLASSES: readonly ClassName[] = ['blocks', 'drive-packs', 'e2ee-packs', 'receipts', 'other'];

/**
 * Which kind of object a name under the Worker's prefix is. The layout is the store layer's in
 * worker/src/index.mts: blocks at <prefix><cid>, Drive packs at <prefix>drive-packs/<sha256>,
 * end-to-end encrypted packs at <prefix>e2ee-packs/<sha256>, receipts at <prefix>receipts/...
 */
export function classify(name: string, prefix: string): ClassName {
  if (!name.startsWith(prefix)) return 'other';
  const rest = name.slice(prefix.length);
  if (rest.startsWith('drive-packs/')) return 'drive-packs';
  if (rest.startsWith('e2ee-packs/')) return 'e2ee-packs';
  if (rest.startsWith('receipts/')) return 'receipts';
  if (rest.length > 0 && !rest.includes('/')) return 'blocks';
  return 'other';
}

const emptyByClass = (): Record<ClassName, Totals> =>
  Object.fromEntries(CLASSES.map((c) => [c, { files: 0, bytes: 0 }])) as Record<ClassName, Totals>;

const add = (t: Totals, bytes: number) => { t.files += 1; t.bytes += bytes; };

export type Summary = {
  /** Names whose newest version is an upload: what a reader sees. */
  current: { total: Totals; byClass: Record<ClassName, Totals> };
  /** Every uploaded version, hidden or not: what B2 stores and bills. */
  stored: { total: Totals; byClass: Record<ClassName, Totals> };
  hideMarkers: number;
  unfinishedLargeFiles: number;
};

/**
 * Total a version listing. B2 lists versions by name, newest first within a name; this does not rely
 * on that order and picks the newest version of each name by uploadTimestamp (ties: later in list).
 */
export function summarize(versions: Iterable<B2Version>, prefix: string): Summary {
  const s: Summary = {
    current: { total: { files: 0, bytes: 0 }, byClass: emptyByClass() },
    stored: { total: { files: 0, bytes: 0 }, byClass: emptyByClass() },
    hideMarkers: 0,
    unfinishedLargeFiles: 0,
  };
  const newest = new Map<string, B2Version>();
  for (const v of versions) {
    if (v.action === 'folder') continue;
    if (v.action === 'start') { s.unfinishedLargeFiles += 1; continue; }
    if (v.action === 'hide') s.hideMarkers += 1;
    if (v.action === 'upload') {
      const cls = classify(v.fileName, prefix);
      add(s.stored.total, v.contentLength);
      add(s.stored.byClass[cls], v.contentLength);
    }
    const seen = newest.get(v.fileName);
    if (!seen || v.uploadTimestamp >= seen.uploadTimestamp) newest.set(v.fileName, v);
  }
  for (const v of newest.values()) {
    if (v.action !== 'upload') continue;
    const cls = classify(v.fileName, prefix);
    add(s.current.total, v.contentLength);
    add(s.current.byClass[cls], v.contentLength);
  }
  return s;
}

/** The B2 storage rate used for the estimate, with where and when it was read. */
export const B2_STORAGE_RATE = {
  usdPerTbPerMonth: 6.95,
  tbBytes: 1e12,
  source: 'https://www.backblaze.com/pricing.md',
  checkedAt: '2026-12-05',
  note: 'Pay-as-you-go rate, billed on byte-hours per 30 days. The 10 GB free tier is account-wide and '
    + 'the account holds other buckets, so this estimate applies no free tier to this bucket.',
} as const;

/** Monthly storage cost in USD for a byte count, rounded to cents. */
export function storageCostUsdPerMonth(bytes: number, rate = B2_STORAGE_RATE): number {
  if (!Number.isFinite(bytes) || bytes < 0) throw new RangeError('bytes must be a non-negative number');
  return Math.round((bytes / rate.tbBytes) * rate.usdPerTbPerMonth * 100) / 100;
}

export type Unknown = { value: 'unknown'; reason: string };
const unknown = (reason: string): Unknown => ({ value: 'unknown', reason });

/** The record appended once per day. Values that cannot be measured yet are `unknown`, never 0. */
export function buildRecord(input: {
  at: string; bucket: string; prefix: string; keyName: string; summary: Summary; listCalls: number;
}) {
  const { summary } = input;
  return {
    v: 1,
    kind: 'yataverse.usage.s0',
    issue: 'AWAI-3997',
    at: input.at,
    bucket: input.bucket,
    prefix: input.prefix,
    source: { api: 'b2_list_file_versions', keyName: input.keyName, listCalls: input.listCalls },
    storage: {
      current: summary.current,
      stored: summary.stored,
      hideMarkers: summary.hideMarkers,
      unfinishedLargeFiles: summary.unfinishedLargeFiles,
      awaiDrive: {
        files: summary.stored.byClass['drive-packs'].files + summary.stored.byClass['e2ee-packs'].files,
        bytes: summary.stored.byClass['drive-packs'].bytes + summary.stored.byClass['e2ee-packs'].bytes,
      },
    },
    perAccount: unknown('Plain Drive packs carry no requester (owner decision 2026-11-18). '
      + 'E2EE pack owners are in the registry Durable Object, which this script does not read.'),
    quotaRatio: unknown('No CapacityGrant exists yet (ADR 0053 S1), so there is no quota to divide by.'),
    transfer: unknown('Needs a Cloudflare API token that can read analytics; none is configured.'),
    cost: {
      storageUsdPerMonth: storageCostUsdPerMonth(summary.stored.total.bytes),
      rate: B2_STORAGE_RATE,
      transferUsdPerMonth: unknown('B2 egress to Cloudflare is free under the partner terms on the same '
        + 'page; Cloudflare-side cost depends on the plan and is not measured.'),
    },
  };
}
