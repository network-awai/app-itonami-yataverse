#!/usr/bin/env node
// The daily revenue review of yataverse.com from counts and public prices (AWAI-4148).
//
//   node scripts/usage/daily-review.mts <ledger.jsonl>    review of the last S0 record in the ledger
//   node scripts/usage/daily-review.mts                   review of the published first record
//
// It reads the S0 record (docs/usage-s0.md) and nothing else: no invoice, no payer, no content, no key.
// What nobody counted is `unknown`. Only a counted 0 is 0.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Known = number | 'unknown';
const DAYS = 30; // B2 bills a month as 30 days
export const B2_USD_PER_TB_MONTH = 6.95; // https://www.backblaze.com/pricing.md, read 2026-12-25
/** What a paid write costs the writer, once: README.md "Paid writes (x402)". */
export const PRICE = { usdcPerMiB: 0.01, usdcMin: 0.001 } as const;

/** Counts for one day. `stored` comes from S0; the others have no counter yet. */
export interface Day {
  readonly at: string; readonly storedBytes: number;
  readonly servedBytes: Known; readonly restores: Known; readonly restoresVerified: Known;
  /** Paid writes by others, and by us. Test networks count in neither. */
  readonly externalPaidWrites: Known; readonly externalUsdc: Known; readonly internalUsdc: Known; readonly computeUsd: Known;
}
/** docs/usage-s0.md, "First record". */
export const FIRST: Day = {
  at: '2026-12-05T07:20:52Z', storedBytes: 1_830_098_890, servedBytes: 'unknown', restores: 'unknown', restoresVerified: 'unknown',
  externalPaidWrites: 'unknown', externalUsdc: 'unknown', internalUsdc: 'unknown', computeUsd: 'unknown',
};

/** The part of a day a review can use from one S0 record. */
export function dayOf(record: { kind?: string; at?: string; storage?: { stored?: { total?: { bytes?: number } } } }): Day {
  const bytes = record?.storage?.stored?.total?.bytes;
  if (record?.kind !== 'yataverse.usage.s0' || !record.at || !Number.isSafeInteger(bytes) || bytes! < 0) throw new Error('not an S0 usage record');
  return { ...FIRST, at: record.at, storedBytes: bytes! };
}

/** USD to keep `bytes` for `days` in `copies` full copies at the B2 rate. */
export const keepUsd = (bytes: number, days: number, copies: number): number => (bytes / 1e12) * B2_USD_PER_TB_MONTH * (days / DAYS) * copies;
/** What one paid write of `bytes` brings, once. */
export const writePrice = (bytes: number): number => Math.max(PRICE.usdcMin, Math.ceil((bytes * PRICE.usdcPerMiB * 1e6) / 2 ** 20) / 1e6);
/** Years of storage that the price of one MiB pays for, by copies. Storage only: no serving, no compute, no payment fee. */
export const yearsPaid = (copies: number): number => writePrice(2 ** 20) / keepUsd(2 ** 20, 365, copies);

const add = (...xs: Known[]): Known => (xs.some((x) => x === 'unknown') ? 'unknown' : (xs as number[]).reduce((a, b) => a + b, 0));

export function reviewOf(day: Day) {
  const storageUsd = keepUsd(day.storedBytes, 1, 1);
  // Serving through Cloudflare costs nothing at B2; what Cloudflare itself costs is not counted.
  const cost = add(storageUsd, day.computeUsd);
  const margin: Known = day.externalUsdc === 'unknown' || cost === 'unknown' ? 'unknown' : day.externalUsdc - cost;
  const missing = (['servedBytes', 'restores', 'restoresVerified', 'externalPaidWrites', 'externalUsdc', 'internalUsdc', 'computeUsd'] as const).filter((k) => day[k] === 'unknown');
  return {
    at: day.at, gbDays: day.storedBytes / 1e9, storageUsd, servedGb: day.servedBytes === 'unknown' ? 'unknown' as const : day.servedBytes / 1e9,
    externalUsdc: day.externalUsdc, internalUsdc: day.internalUsdc, margin,
    verdict: margin === 'unknown' ? 'not-decidable' as const : margin > 0 ? 'covers-its-cost' as const : 'does-not-cover-its-cost' as const,
    missing, yearsPaidByOneMiB: { oneCopy: yearsPaid(1), twoCopies: yearsPaid(2) },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  const day = file ? dayOf(JSON.parse(readFileSync(file, 'utf8').trim().split('\n').at(-1)!)) : FIRST;
  console.log(JSON.stringify(reviewOf(day), null, 2));
}
