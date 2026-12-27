// AWAI-4719: Feed real arbitrage observations into world-twin-forecast
// (non-fixture proof) and run deterministic read-only evaluations of
// evaluateArbitrageFeedback (awai.cybernetics-feedback.v1 / JUN-1876) and
// computeArbitrageToWellbecomingPreview (AWAI-4546).
//
// Zero .sh / zero .mjs. VALIDATE_ONLY. No live trades, no secrets, no public
// feeds/notifications/emails, no Backblaze B2 upload claim without receipt,
// no port 8788 or *.gftd.* touch. Existing immutable evidence JSON files under
// docs/evidence/20261221-awai-*.json are read strictly read-only.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../src/ontology.mts';
import { executeOntologySqlFunction } from '../src/ontology-sql.mts';
import { OntologyStore } from '../src/osdk/store.mts';
import {
  ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA,
  ARBITRAGE_EXECUTION,
  ARBITRAGE_GUARDRAILS,
  ARBITRAGE_STRATEGY_CATALOG,
  ARBITRAGE_TRADE_LINKS,
  ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA,
  arbitrageReadOnlyFunctions,
  arbitrageTradeModel,
  computeArbitrageToWellbecomingPreviewRows,
  evaluateArbitrageFeedbackRows,
} from '../src/arbitrage-trade-ontology.mts';
import {
  WORLD_TWIN_FORECAST_SCHEMA,
  WORLD_TWIN_GUARDRAILS,
  WORLD_TWIN_OUTCOME_SCHEMA,
  WORLD_TWIN_SNAPSHOT_SCHEMA,
  buildFeedbackProposalActionParams,
  buildWorldTwinSnapshot,
  sha256Prefixed,
  validateWorldTwinAction,
  worldTwinConnectorId,
  worldTwinForecastModel,
} from '../src/world-twin-forecast-ontology.mts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_DATA_DIR = path.join(os.homedir(), 'github/workspaces/awai-arb/price-observation');
const DEFAULT_EVIDENCE_OUT = path.join(ROOT, 'docs/evidence/20261227-awai-4719-arbitrage-feedback-twin.json');
const REPO_BLOB_BASE = 'https://github.com/network-awai/app-itonami-yataverse/blob/main';
const EVIDENCE_4584_REL = 'docs/evidence/20261221-awai-4584-real-observations.json';
const EVIDENCE_4604_REL = 'docs/evidence/20261221-awai-4604-us-taker-paper-estimate.json';
const EVIDENCE_4611_REL = 'docs/evidence/20261221-awai-4611-strategy-paper-comparison.json';
const OBSERVER_ID = 'observer:arbitrage-real-ingest' as const;
const FEEDBACK_SCOPE = 'codex:AWAI-4719' as const;
const STRICT_AS_OF = '2026-12-27T00:00:00.000Z' as const;
const CONTROLLER_PROBE_AS_OF = '2026-12-21T11:15:00.000Z' as const;

const sha256Hex = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
const round2 = (n: number): number => Math.round(n * 100) / 100;
const round6 = (n: number): number => Math.round(n * 1_000_000) / 1_000_000;

function argVal(argv: readonly string[], flag: string, fallback: string): string {
  const index = argv.indexOf(flag);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
}

function portableDisplayPath(absPath: string): string {
  const home = path.resolve(os.homedir());
  const resolved = path.resolve(absPath);
  if (resolved === home) return '~';
  if (resolved.startsWith(home + path.sep)) {
    return '~/' + resolved.slice(home.length + 1).split(path.sep).join('/');
  }
  return resolved.split(path.sep).join('/');
}

type EvidenceFile = {
  rel: string;
  abs: string;
  bytes: Buffer;
  sha256: string;
  url: string;
  json: Record<string, any>;
};

function readImmutableEvidence(rel: string): EvidenceFile {
  const abs = path.join(ROOT, rel);
  const bytes = readFileSync(abs);
  return {
    rel,
    abs,
    bytes,
    sha256: sha256Hex(bytes),
    url: `${REPO_BLOB_BASE}/${rel}`,
    json: JSON.parse(bytes.toString('utf8')) as Record<string, any>,
  };
}

function groupSignalCount(evidence: Record<string, any>, venuePair: string, asset: string): number {
  const summary = (evidence.functions?.summaries ?? []).find((s: any) => s.function === 'analyzeMarketSpreads');
  const group = (summary?.groups ?? []).find((g: any) => g.venuePair === venuePair && g.asset === asset);
  return Number(group?.signalCount ?? 0);
}

function worldTwinFact(type: 'WorldTwinSnapshot' | 'TwinForecastRecord' | 'TwinOutcomeObservation', pk: string, row: Record<string, unknown>) {
  return { id: `${type}:${pk}`, connectorId: worldTwinConnectorId(type), ...row };
}

function arbFact(type: string, pk: string, row: Record<string, unknown>) {
  return { id: `${type}:${pk}`, connectorId: `arbitrage-trade.${type}`, ...row };
}

type JsonlTick = {
  started_at: string;
  gaps?: Array<{
    comparable?: boolean;
    instrument?: string;
    diff_bps?: number | null;
    fetch_skew_ms?: number;
    low?: { source?: string; price?: number };
    high?: { source?: string; price?: number };
  }>;
};

function buildFromLocalJsonl(dataDir: string, files: readonly string[]) {
  const parsed: Array<{ name: string; sha256: string; ticks: JsonlTick[] }> = [];
  for (const name of files) {
    const bytes = readFileSync(path.join(dataDir, name));
    const lines = bytes.toString('utf8').split('\n').filter((line) => line.trim().length > 0);
    const ticks = lines.map((line) => JSON.parse(line) as JsonlTick);
    parsed.push({ name, sha256: sha256Hex(bytes), ticks });
  }
  const snapshots: Array<Record<string, unknown>> = [];
  const forecasts: Array<Record<string, unknown>> = [];
  const outcomes: Array<Record<string, unknown>> = [];
  const allTicks = parsed.flatMap((p) => p.ticks).sort((a, b) => a.started_at.localeCompare(b.started_at));
  const split = Math.max(1, Math.floor(allTicks.length / 2));
  const originTicks = allTicks.slice(0, split);
  const evalTicks = allTicks.slice(split);
  const originDigest = sha256Hex(parsed.map((p) => `${p.name}:${p.sha256}`).join('\n'));
  const originSnapId = 'snap-arb-jsonl-origin';
  const originLastAt = new Date(originTicks[originTicks.length - 1].started_at).toISOString();
  const originFirstAt = new Date(originTicks[0].started_at).toISOString();
  snapshots.push({
    snapshotId: originSnapId,
    domain: 'market',
    sourceId: `real-jsonl:awai-arb:${files[0]}..${files[files.length - 1]}`,
    sourceUrl: `${REPO_BLOB_BASE}/${EVIDENCE_4584_REL}`,
    observedAt: originLastAt,
    validFrom: originFirstAt,
    validTo: originLastAt,
    epistemicStatus: 'observed',
    provenanceCid: 'bafkreiarbjsonl' + originDigest.slice(0, 40),
    sha256Digest: `sha256:${originDigest}`,
    rowCount: originTicks.length,
    fullTextBytesHeld: 0,
    piiExcluded: true,
    storageBackend: 'local-fixture',
  });
  const countUsableAndAbove = (ticks: readonly JsonlTick[], instrument: string, threshold: number) => {
    let usable = 0;
    let above = 0;
    for (const tick of ticks) {
      for (const gap of tick.gaps ?? []) {
        if (gap.instrument !== instrument) continue;
        if (gap.diff_bps !== null && gap.diff_bps !== undefined && gap.comparable === true && (gap.fetch_skew_ms ?? Number.POSITIVE_INFINITY) <= 5000) {
          usable += 1;
          if (gap.diff_bps >= threshold) above += 1;
        }
      }
    }
    return { usable, above };
  };
  for (const instrument of ['BTC-USD', 'ETH-USD', 'USDC-USD'] as const) {
    const o = countUsableAndAbove(originTicks, instrument, 10);
    const e = countUsableAndAbove(evalTicks, instrument, 10);
    const prob = o.usable > 0 ? round2((o.above / o.usable) * 100) : 0;
    const fcId = `fc-arb-jsonl-${instrument.toLowerCase()}-10bps`;
    forecasts.push({
      forecastId: fcId,
      snapshotId: originSnapId,
      runId: 'run-awai-4719-jsonl',
      question: `Observed JSONL: ${instrument} shows >= 1 comparable gap >= 10 bps in evaluation half?`,
      modelKind: 'paper',
      horizonDays: 1,
      predictedProbability: prob,
      predictedValue: null,
      lowerBound: null,
      upperBound: null,
      falsifiersJson: JSON.stringify([`${OBSERVER_ID} sees 0 usable ${instrument} gaps >= 10 bps in evaluation window`]),
      premisesJson: JSON.stringify({ fixture: false, instrument, thresholdBps: 10, originUsable: o.usable, originAbove: o.above }),
      seedDigest: sha256Prefixed(`awai-4719:jsonl:${fcId}:${originDigest}`),
      createdAt: originLastAt,
    });
    if (evalTicks.length > 0 && e.usable > 0) {
      outcomes.push({
        outcomeId: `obs-arb-jsonl-${instrument.toLowerCase()}-10bps`,
        forecastId: fcId,
        scoredBy: OBSERVER_ID,
        result: e.above > 0 ? 'hit' : 'miss',
        realizedValue: e.above,
        sourceRef: `${REPO_BLOB_BASE}/${EVIDENCE_4584_REL}`,
        sourceDigest: `sha256:${originDigest}`,
        observedAt: new Date(evalTicks[evalTicks.length - 1].started_at).toISOString(),
        seedReplaced: false,
      });
    }
  }
  return {
    ingestionMode: 'live-local-jsonl' as const,
    missingHostDataDir: null,
    missingHostReason: null,
    sources: parsed.map((p) => ({ name: p.name, ticks: p.ticks.length, sha256: p.sha256 })),
    snapshots,
    forecasts,
    outcomes,
    evidence4611: readImmutableEvidence(EVIDENCE_4611_REL),
  };
}

function buildFromRepoEvidence(missingHostDataDir: string) {
  const ev4584 = readImmutableEvidence(EVIDENCE_4584_REL);
  const ev4604 = readImmutableEvidence(EVIDENCE_4604_REL);
  const ev4611 = readImmutableEvidence(EVIDENCE_4611_REL);

  const t0At = new Date(ev4584.json.source.lastStartedAt).toISOString();
  const t0From = new Date(ev4584.json.source.firstStartedAt).toISOString();
  const t1At = new Date(ev4604.json.source.lastStartedAt).toISOString();
  const t1From = new Date(ev4604.json.source.firstStartedAt).toISOString();
  const t2At = new Date(ev4611.json.arbObserve.latestTickStartedAt).toISOString();
  const t2FetchedAt = new Date(ev4611.json.fetchedAt).toISOString();

  const snapshots: Array<Record<string, unknown>> = [
    {
      snapshotId: 'snap-arb-real-4584',
      domain: 'market',
      sourceId: `real-evidence:awai-4584:${ev4584.json.source.filesDigestSha256.slice(0, 16)}`,
      sourceUrl: ev4584.url,
      observedAt: t0At,
      validFrom: t0From,
      validTo: t0At,
      epistemicStatus: 'observed',
      provenanceCid: String(ev4584.json.snapshot.basisCid),
      sha256Digest: `sha256:${ev4584.sha256}`,
      rowCount: Number(ev4584.json.source.ticks),
      fullTextBytesHeld: 0,
      piiExcluded: true,
      storageBackend: 'local-fixture',
    },
    {
      snapshotId: 'snap-arb-real-4604',
      domain: 'market',
      sourceId: `real-evidence:awai-4604:${ev4604.json.source.filesDigestSha256.slice(0, 16)}`,
      sourceUrl: ev4604.url,
      observedAt: t1At,
      validFrom: t1From,
      validTo: t1At,
      epistemicStatus: 'observed',
      provenanceCid: String(ev4604.json.snapshot.basisCid),
      sha256Digest: `sha256:${ev4604.sha256}`,
      rowCount: Number(ev4604.json.source.ticks),
      fullTextBytesHeld: 0,
      piiExcluded: true,
      storageBackend: 'local-fixture',
    },
    {
      snapshotId: 'snap-arb-real-4611',
      domain: 'market',
      sourceId: `real-evidence:awai-4611:${ev4611.json.ontology.carSha256.slice(0, 16)}`,
      sourceUrl: ev4611.url,
      observedAt: t2FetchedAt,
      validFrom: t2At,
      validTo: t2FetchedAt,
      epistemicStatus: 'observed',
      provenanceCid: String(ev4611.json.ontology.basisCid),
      sha256Digest: `sha256:${ev4611.sha256}`,
      rowCount: Number(ev4611.json.arbObserve.todayLinesAtCheck),
      fullTextBytesHeld: 0,
      piiExcluded: true,
      storageBackend: 'local-fixture',
    },
  ];

  const ep4584 = Number(ev4584.json.mapping.episodesRecorded); // 1971
  const ep4604 = Number(ev4604.json.mapping.episodesRecorded); // 1972
  const clear140_4604 = Number(ev4604.json.sensitivityView.clearHurdle); // 3
  const knownPersist4604 = Number(
    (ev4604.json.functions.summaries ?? []).find((s: any) => s.function === 'forecastPaperSpreadPersistence')?.knownPersistence ?? 0,
  ); // 456

  const btc0 = ev4584.json.source.instruments['BTC-USD'];
  const eth0 = ev4584.json.source.instruments['ETH-USD'];
  const usdc0 = ev4584.json.source.instruments['USDC-USD'];
  const btc1 = ev4604.json.source.instruments['BTC-USD'];
  const eth1 = ev4604.json.source.instruments['ETH-USD'];
  const usdc1 = ev4604.json.source.instruments['USDC-USD'];

  const cbToKrBtc0 = groupSignalCount(ev4584.json, 'coinbase->kraken', 'BTC');
  const cbToKrEth0 = groupSignalCount(ev4584.json, 'coinbase->kraken', 'ETH');
  const krToCbBtc0 = groupSignalCount(ev4584.json, 'kraken->coinbase', 'BTC');
  const krToCbEth0 = groupSignalCount(ev4584.json, 'kraken->coinbase', 'ETH');

  const cbToKrBtc1 = groupSignalCount(ev4604.json, 'coinbase->kraken', 'BTC');
  const cbToKrEth1 = groupSignalCount(ev4604.json, 'coinbase->kraken', 'ETH');
  const krToCbBtc1 = groupSignalCount(ev4604.json, 'kraken->coinbase', 'BTC');
  const krToCbEth1 = groupSignalCount(ev4604.json, 'kraken->coinbase', 'ETH');

  const deltaTicks = Number(ev4604.json.source.ticks) - Number(ev4584.json.source.ticks); // 20
  const deltaBtcAbove = Number(btc1.atOrAboveThreshold) - Number(btc0.atOrAboveThreshold); // 0
  const deltaEthAbove = Number(eth1.atOrAboveThreshold) - Number(eth0.atOrAboveThreshold); // 1
  const deltaUsdcAbove = Number(usdc1.atOrAboveThreshold) - Number(usdc0.atOrAboveThreshold); // 0
  const deltaCbToKr = (cbToKrBtc1 - cbToKrBtc0) + (cbToKrEth1 - cbToKrEth0); // 0
  const deltaEthEp = (cbToKrEth1 - cbToKrEth0) + (krToCbEth1 - krToCbEth0); // 1
  const deltaKrToCbEth = krToCbEth1 - krToCbEth0; // 1

  const strat4611Taker = (ev4611.json.strategies ?? []).find((s: any) => s.strategyId === 'cex-spot-taker');
  const strat4611Maker = (ev4611.json.strategies ?? []).find((s: any) => s.strategyId === 'cex-spot-maker-inventory');
  const takerGross4611 = Number(strat4611Taker?.grossEdgeBps);

  const pBtc20 = round2((1 - Math.pow(1 - Number(btc0.atOrAboveThreshold) / Number(btc0.usable), deltaTicks)) * 100);
  const pEth20 = round2((1 - Math.pow(1 - Number(eth0.atOrAboveThreshold) / Number(eth0.usable), deltaTicks)) * 100);

  const forecasts: Array<Record<string, unknown>> = [
    {
      forecastId: 'fc-arb-ro-01', snapshotId: 'snap-arb-real-4584', runId: 'run-awai-4719-ro-t0',
      question: 'Real observed (AWAI-4584->4604): USDC-USD clears 10 bps in subsequent 20-tick batch?',
      modelKind: 'paper', horizonDays: 16, predictedProbability: 5.0,
      predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify([`${OBSERVER_ID}: USDC-USD delta atOrAboveThreshold == 0 in AWAI-4604`]),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4584', formula: 'baseline low-prior floor 5.0% when 0/17356 observed', originUsable: usdc0.usable, originAbove: usdc0.atOrAboveThreshold }),
      seedDigest: sha256Prefixed(`awai-4719:fc-arb-ro-01:${ev4584.sha256}`),
      createdAt: t0At,
    },
    {
      forecastId: 'fc-arb-ro-02', snapshotId: 'snap-arb-real-4604', runId: 'run-awai-4719-ro-t1',
      question: 'Real observed (AWAI-4604->4611): CEX spot taker BTC-USD clears 140 bps hurdle on next tick?',
      modelKind: 'paper', horizonDays: 1, predictedProbability: round2((clear140_4604 / ep4604) * 100),
      predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify([`${OBSERVER_ID}: cex-spot-taker grossEdgeBps <= 140 in AWAI-4611`]),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4604', formula: 'clearHurdle / episodesRecorded * 100', clearHurdle: clear140_4604, episodesRecorded: ep4604, hurdleBps: 140 }),
      seedDigest: sha256Prefixed(`awai-4719:fc-arb-ro-02:${ev4604.sha256}`),
      createdAt: t1At,
    },
    {
      forecastId: 'fc-arb-ro-03', snapshotId: 'snap-arb-real-4604', runId: 'run-awai-4719-ro-t1',
      question: 'Real observed (AWAI-4604->4611): Next BTC-USD tick initiates >= 10 bps persistent episode?',
      modelKind: 'paper', horizonDays: 1, predictedProbability: round2((knownPersist4604 / ep4604) * 100),
      predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify([`${OBSERVER_ID}: BTC-USD grossEdgeBps < 10.0 in AWAI-4611`]),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4604', formula: 'knownPersistence / episodesRecorded * 100', knownPersistence: knownPersist4604, episodesRecorded: ep4604, thresholdBps: 10 }),
      seedDigest: sha256Prefixed(`awai-4719:fc-arb-ro-03:${ev4604.sha256}`),
      createdAt: t1At,
    },
    {
      forecastId: 'fc-arb-ro-04', snapshotId: 'snap-arb-real-4584', runId: 'run-awai-4719-ro-t0',
      question: 'Real observed (AWAI-4584->4604): Next >= 10 bps episode is ETH-USD kraken->coinbase?',
      modelKind: 'paper', horizonDays: 16, predictedProbability: round2((krToCbEth0 / ep4584) * 100),
      predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify([`${OBSERVER_ID}: kraken->coinbase ETH signalCount delta == 0 in AWAI-4604`]),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4584', formula: 'krToCbEth / episodesRecorded * 100', krToCbEth: krToCbEth0, episodesRecorded: ep4584 }),
      seedDigest: sha256Prefixed(`awai-4719:fc-arb-ro-04:${ev4584.sha256}`),
      createdAt: t0At,
    },
    {
      forecastId: 'fc-arb-ro-05', snapshotId: 'snap-arb-real-4584', runId: 'run-awai-4719-ro-t0',
      question: 'Real observed (AWAI-4584->4604): Next >= 10 bps episode is ETH-USD (either direction)?',
      modelKind: 'paper', horizonDays: 16, predictedProbability: round2(((cbToKrEth0 + krToCbEth0) / ep4584) * 100),
      predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify([`${OBSERVER_ID}: ETH-USD episode count delta == 0 in AWAI-4604`]),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4584', formula: 'ethEpisodes / episodesRecorded * 100', ethEpisodes: cbToKrEth0 + krToCbEth0, episodesRecorded: ep4584 }),
      seedDigest: sha256Prefixed(`awai-4719:fc-arb-ro-05:${ev4584.sha256}`),
      createdAt: t0At,
    },
    {
      forecastId: 'fc-arb-ro-06', snapshotId: 'snap-arb-real-4584', runId: 'run-awai-4719-ro-t0',
      question: 'Real observed (AWAI-4584->4604): Next >= 10 bps episode has direction coinbase->kraken?',
      modelKind: 'paper', horizonDays: 16, predictedProbability: round2(((cbToKrBtc0 + cbToKrEth0) / ep4584) * 100),
      predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify([`${OBSERVER_ID}: coinbase->kraken episode count delta == 0 in AWAI-4604`]),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4584', formula: 'coinbaseToKrakenEpisodes / episodesRecorded * 100', coinbaseToKrakenEpisodes: cbToKrBtc0 + cbToKrEth0, episodesRecorded: ep4584 }),
      seedDigest: sha256Prefixed(`awai-4719:fc-arb-ro-06:${ev4584.sha256}`),
      createdAt: t0At,
    },
    {
      forecastId: 'fc-arb-ro-07', snapshotId: 'snap-arb-real-4584', runId: 'run-awai-4719-ro-t0',
      question: 'Real observed (AWAI-4584->4604): BTC-USD has >= 1 tick >= 10 bps in subsequent 20-tick batch?',
      modelKind: 'paper', horizonDays: 16, predictedProbability: pBtc20,
      predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify([`${OBSERVER_ID}: BTC-USD atOrAboveThreshold delta == 0 across 20 ticks`]),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4584', formula: '1 - (1 - atOrAbove/usable)^20', usable: btc0.usable, atOrAbove: btc0.atOrAboveThreshold, batchTicks: deltaTicks }),
      seedDigest: sha256Prefixed(`awai-4719:fc-arb-ro-07:${ev4584.sha256}`),
      createdAt: t0At,
    },
    {
      forecastId: 'fc-arb-ro-08', snapshotId: 'snap-arb-real-4584', runId: 'run-awai-4719-ro-t0',
      question: 'Real observed (AWAI-4584->4604): ETH-USD has >= 1 tick >= 10 bps in subsequent 20-tick batch?',
      modelKind: 'paper', horizonDays: 16, predictedProbability: pEth20,
      predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify([`${OBSERVER_ID}: ETH-USD atOrAboveThreshold delta == 0 across 20 ticks`]),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4584', formula: '1 - (1 - atOrAbove/usable)^20', usable: eth0.usable, atOrAbove: eth0.atOrAboveThreshold, batchTicks: deltaTicks }),
      seedDigest: sha256Prefixed(`awai-4719:fc-arb-ro-08:${ev4584.sha256}`),
      createdAt: t0At,
    },
    {
      forecastId: 'fc-arb-ro-09', snapshotId: 'snap-arb-real-4604', runId: 'run-awai-4719-ro-t1',
      question: 'Real observed (AWAI-4604->4611): CEX spot taker stays <= 140 bps (zero strict net-positive) on next tick?',
      modelKind: 'paper', horizonDays: 1, predictedProbability: round2(((ep4604 - clear140_4604) / ep4604) * 100),
      predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify([`${OBSERVER_ID}: cex-spot-taker grossEdgeBps > 140 in AWAI-4611`]),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4604', formula: '(episodesRecorded - clearHurdle) / episodesRecorded * 100', clearHurdle: clear140_4604, episodesRecorded: ep4604 }),
      seedDigest: sha256Prefixed(`awai-4719:fc-arb-ro-09:${ev4604.sha256}`),
      createdAt: t1At,
    },
    {
      forecastId: 'fc-arb-ro-10', snapshotId: 'snap-arb-real-4604', runId: 'run-awai-4719-ro-t1',
      question: 'Real observed (AWAI-4604->4611): cex-spot-maker-inventory clears maker fees on next snapshot?',
      modelKind: 'paper', horizonDays: 1, predictedProbability: 25.0,
      predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify([`${OBSERVER_ID}: verified maker fee schedule shows netEdgeBps <= 0 or remains unverified`]),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4604', note: 'maker schedule unknown at origin; tests honest cannot-tell outcome when subsequent scrape fails/403' }),
      seedDigest: sha256Prefixed(`awai-4719:fc-arb-ro-10:${ev4604.sha256}`),
      createdAt: t1At,
    },
    {
      forecastId: 'fc-arb-ro-11', snapshotId: 'snap-arb-real-4611', runId: 'run-awai-4719-ro-t2',
      question: 'Real observed (AWAI-4611->future): Next resumed 24h arb-observe window clears 140 bps taker hurdle?',
      modelKind: 'paper', horizonDays: 1, predictedProbability: 15.0,
      predictedValue: null, lowerBound: null, upperBound: null,
      falsifiersJson: JSON.stringify([`${OBSERVER_ID}: zero comparable ticks > 140 bps in resumed 24h window`]),
      premisesJson: JSON.stringify({ fixture: false, origin: 'AWAI-4611', note: 'open forecast awaiting resumed live arb-observe ticks' }),
      seedDigest: sha256Prefixed(`awai-4719:fc-arb-ro-11:${ev4611.sha256}`),
      createdAt: t2FetchedAt,
    },
  ];

  const outcomes: Array<Record<string, unknown>> = [
    {
      outcomeId: 'obs-arb-ro-01', forecastId: 'fc-arb-ro-01', scoredBy: OBSERVER_ID,
      result: deltaUsdcAbove > 0 ? 'hit' : 'miss', realizedValue: deltaUsdcAbove,
      sourceRef: ev4604.url, sourceDigest: `sha256:${ev4604.sha256}`, observedAt: t1At, seedReplaced: false,
    },
    {
      outcomeId: 'obs-arb-ro-02', forecastId: 'fc-arb-ro-02', scoredBy: OBSERVER_ID,
      result: takerGross4611 > 140 ? 'hit' : 'miss', realizedValue: round6(takerGross4611),
      sourceRef: ev4611.url, sourceDigest: `sha256:${ev4611.sha256}`, observedAt: t2FetchedAt, seedReplaced: false,
    },
    {
      outcomeId: 'obs-arb-ro-03', forecastId: 'fc-arb-ro-03', scoredBy: OBSERVER_ID,
      result: takerGross4611 >= 10 ? 'hit' : 'miss', realizedValue: round6(takerGross4611),
      sourceRef: ev4611.url, sourceDigest: `sha256:${ev4611.sha256}`, observedAt: t2FetchedAt, seedReplaced: false,
    },
    {
      outcomeId: 'obs-arb-ro-04', forecastId: 'fc-arb-ro-04', scoredBy: OBSERVER_ID,
      result: deltaKrToCbEth > 0 ? 'hit' : 'miss', realizedValue: deltaKrToCbEth,
      sourceRef: ev4604.url, sourceDigest: `sha256:${ev4604.sha256}`, observedAt: t1At, seedReplaced: false,
    },
    {
      outcomeId: 'obs-arb-ro-05', forecastId: 'fc-arb-ro-05', scoredBy: OBSERVER_ID,
      result: deltaEthEp > 0 ? 'hit' : 'miss', realizedValue: deltaEthEp,
      sourceRef: ev4604.url, sourceDigest: `sha256:${ev4604.sha256}`, observedAt: t1At, seedReplaced: false,
    },
    {
      outcomeId: 'obs-arb-ro-06', forecastId: 'fc-arb-ro-06', scoredBy: OBSERVER_ID,
      result: deltaCbToKr > 0 ? 'hit' : 'miss', realizedValue: deltaCbToKr,
      sourceRef: ev4604.url, sourceDigest: `sha256:${ev4604.sha256}`, observedAt: t1At, seedReplaced: false,
    },
    {
      outcomeId: 'obs-arb-ro-07', forecastId: 'fc-arb-ro-07', scoredBy: OBSERVER_ID,
      result: deltaBtcAbove > 0 ? 'hit' : 'miss', realizedValue: deltaBtcAbove,
      sourceRef: ev4604.url, sourceDigest: `sha256:${ev4604.sha256}`, observedAt: t1At, seedReplaced: false,
    },
    {
      outcomeId: 'obs-arb-ro-08', forecastId: 'fc-arb-ro-08', scoredBy: OBSERVER_ID,
      result: deltaEthAbove > 0 ? 'hit' : 'miss', realizedValue: deltaEthAbove,
      sourceRef: ev4604.url, sourceDigest: `sha256:${ev4604.sha256}`, observedAt: t1At, seedReplaced: false,
    },
    {
      outcomeId: 'obs-arb-ro-09', forecastId: 'fc-arb-ro-09', scoredBy: OBSERVER_ID,
      result: takerGross4611 <= 140 ? 'hit' : 'miss', realizedValue: round6(takerGross4611),
      sourceRef: ev4611.url, sourceDigest: `sha256:${ev4611.sha256}`, observedAt: t2FetchedAt, seedReplaced: false,
    },
    {
      outcomeId: 'obs-arb-ro-10', forecastId: 'fc-arb-ro-10', scoredBy: OBSERVER_ID,
      result: strat4611Maker?.strictNetEdgeBps === null || strat4611Maker?.strictNetEdgeBps === undefined
        ? 'cannot-tell'
        : (Number(strat4611Maker.strictNetEdgeBps) > 0 ? 'hit' : 'miss'),
      realizedValue: strat4611Maker?.strictNetEdgeBps === null || strat4611Maker?.strictNetEdgeBps === undefined
        ? null
        : Number(strat4611Maker.strictNetEdgeBps),
      sourceRef: ev4611.url, sourceDigest: `sha256:${ev4611.sha256}`, observedAt: t2FetchedAt, seedReplaced: false,
    },
  ];

  return {
    ingestionMode: 'immutable-repo-evidence-fallback' as const,
    missingHostDataDir,
    missingHostReason: 'ENOENT: host path absent; network.awai.arb-observe LaunchAgent unloaded/retired (.retired-JUN-1525)',
    sources: [
      { path: ev4584.rel, sha256: ev4584.sha256, basisCid: ev4584.json.snapshot.basisCid, ticks: ev4584.json.source.ticks, episodes: ep4584 },
      { path: ev4604.rel, sha256: ev4604.sha256, basisCid: ev4604.json.snapshot.basisCid, ticks: ev4604.json.source.ticks, episodes: ep4604 },
      { path: ev4611.rel, sha256: ev4611.sha256, basisCid: ev4611.json.ontology.basisCid, todayLinesAtCheck: ev4611.json.arbObserve.todayLinesAtCheck, strategies: (ev4611.json.strategies ?? []).length },
    ],
    snapshots,
    forecasts,
    outcomes,
    evidence4611: ev4611,
  };
}

function buildArbitrageEvaluationSnapshot(ev4611: EvidenceFile) {
  const model = arbitrageTradeModel();
  const objectTypes = Object.values(model.objectTypes).map((t) => ({
    id: t.apiName,
    name: t.displayName,
    key: [t.primaryKey],
    titleProperty: t.titleProperty,
    attributes: Object.fromEntries(Object.entries(t.properties).map(([name, prop]) => [name, prop.dataType.type])),
  }));
  const connectors = objectTypes.map((t) => ({
    id: `arbitrage-trade.${t.id}`,
    name: t.name,
    objectType: t.id,
    status: 'implemented',
  }));
  const localLinks = ARBITRAGE_TRADE_LINKS.filter((l) => model.objectTypes[l.sourceType] && model.objectTypes[l.targetType]);
  const relations = localLinks.map((l) => ({
    apiName: l.apiName,
    sourceObjectType: l.sourceType,
    sourceRelationApiName: `${l.apiName}_source`,
    targetObjectType: l.targetType,
    targetRelationApiName: `${l.apiName}_target`,
    backingObjectType: l.sourceType,
    sourceKeyColumn: model.objectTypes[l.sourceType].primaryKey,
    targetKeyColumn: l.foreignKeyProperty,
  }));

  const btcGross = Number((ev4611.json.strategies ?? []).find((s: any) => s.strategyId === 'cex-spot-taker')?.grossEdgeBps ?? 1.0441165859247825);
  const sigPublishedAt = new Date(ev4611.json.arbObserve.latestTickStartedAt).toISOString();
  const facts: Array<Record<string, unknown>> = [];
  for (const entry of ARBITRAGE_STRATEGY_CATALOG) {
    facts.push(arbFact('ArbitrageStrategy', entry.strategyId, {
      strategyId: entry.strategyId,
      title: entry.title,
      strategyClass: entry.strategyClass,
      requiredDataKinds: entry.requiredDataKinds,
      dataAvailability: entry.dataAvailability,
      knownFrictionModel: entry.knownFrictionModel,
      missingEvidenceFields: entry.missingEvidenceFields,
      evidenceRef: entry.evidenceRef,
      observedEpisodeCount: entry.observedEpisodeCount,
      clearHurdleCount: entry.clearHurdleCount,
      hurdleBps: entry.hurdleBps,
      feeAssumptionBps: entry.feeAssumptionBps,
      slippageAssumptionBps: entry.slippageAssumptionBps,
      paperCostScore: entry.paperCostScore,
      paperCostEvidenceRef: entry.paperCostEvidenceRef,
      schemaVersion: 'awai-arb.arbitrage-strategy.v1',
      execution: 'none',
      executionEnabled: false,
      requiresOwner: true,
    }));
  }
  facts.push(arbFact('ArbitrageOpportunity', 'opp-awai4719', {
    opportunityId: 'opp-awai4719',
    title: 'AWAI-4719 real-observation feedback and wellbecoming preview',
    kind: 'information',
    severity: 'low',
    scope: 'cross-venue',
    topicCategory: 'spot-crypto',
    status: 'observed',
    estimatedAffectedPopulation: 0,
    evidenceRefs: `sha256:${ev4611.sha256}`,
    generatedAt: sigPublishedAt,
    createdAt: sigPublishedAt,
    executionEnabled: false,
    complianceFrameworks: 'NoExecution,EducationalOnly',
    requiresOwner: true,
  }));
  facts.push(arbFact('ArbitrageSignal', 'sig-awai4719-btc', {
    signalId: 'sig-awai4719-btc',
    opportunityId: 'opp-awai4719',
    venuePair: 'kraken->coinbase',
    asset: 'BTC',
    spreadBps: btcGross,
    durationSeconds: 60,
    paperPnl: null,
    paperPnlLabel: 'estimation',
    feeAssumptionBps: 130,
    slippageAssumptionBps: 10,
    execution: 'none',
    status: 'proposed',
    publishedAt: sigPublishedAt,
    evidenceRefs: `sha256:${ev4611.sha256}`,
    executionEnabled: false,
    complianceFrameworks: 'NoExecution,EducationalOnly',
  }));
  const designBase = {
    signalId: 'sig-awai4719-btc',
    marketId: 'BTC-USD@kraken',
    venue: 'kraken',
    venueId: 'kraken',
    asset: 'BTC',
    side: 'research',
    costPerformanceScore: null,
    costEvidenceRef: null,
    killSwitch: false,
    requiresOwner: true,
    execution: 'none',
    state: 'draft',
    reviewedAt: null,
    createdAt: sigPublishedAt,
    executionEnabled: false,
    complianceFrameworks: 'NoExecution,EducationalOnly',
  };
  facts.push(arbFact('TradeDesign', 'design-awai4719-strict', {
    tradeDesignId: 'design-awai4719-strict',
    ...designBase,
    quantity: null,
    limitPrice: null,
    maxNotional: null,
    feeAssumptionBps: null,
    slippageAssumptionBps: null,
    reviewNote: 'strict null baseline; no Q1/Q2 or realized net profit',
  }));
  facts.push(arbFact('TradeDesign', 'design-awai4719-proposal1000', {
    tradeDesignId: 'design-awai4719-proposal1000',
    ...designBase,
    quantity: 1000 / 45107.55,
    limitPrice: 45107.55,
    maxNotional: 1000,
    feeAssumptionBps: 130,
    slippageAssumptionBps: 10,
    reviewNote: 'PROPOSAL_ONLY paper size $1000; never live capital',
  }));
  facts.push(arbFact('TradeDesign', 'design-awai4719-proposal10000', {
    tradeDesignId: 'design-awai4719-proposal10000',
    ...designBase,
    quantity: 10000 / 45107.55,
    limitPrice: 45107.55,
    maxNotional: 10000,
    feeAssumptionBps: 130,
    slippageAssumptionBps: 10,
    reviewNote: 'PROPOSAL_ONLY paper size $10000; never live capital',
  }));

  const built = buildOntologySnapshot({
    id: 'arbitrage-trade-awai4719-feedback-preview',
    includeDefaults: false,
    objectTypes,
    connectors,
    relations,
    facts,
    sqlFunctions: Object.values(arbitrageReadOnlyFunctions()),
  }, { limits: { maxFacts: 30000, maxQuads: 500000, maxBytes: 67108864 } });
  const snap = verifyOntologySnapshot(built.carBytes, {
    expectedBasisCid: built.basisCid,
    limits: { maxFacts: 30000, maxQuads: 500000, maxBytes: 67108864 },
  });
  return { built, snap };
}

function buildArbitrageWorldTwinBundle(options: { dataDir?: string } = {}) {
  const dataDir = path.resolve(options.dataDir ?? DEFAULT_DATA_DIR);
  const jsonlFiles = existsSync(dataDir)
    ? readdirSync(dataDir).filter((name) => /^price_observations-\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)).sort()
    : [];
  const ingested = jsonlFiles.length > 0
    ? buildFromLocalJsonl(dataDir, jsonlFiles)
    : buildFromRepoEvidence(portableDisplayPath(dataDir));

  // Validate every world-twin record strictly in VALIDATE_ONLY mode (store stays empty).
  const wtModel = worldTwinForecastModel();
  const wtStore = new OntologyStore(wtModel);
  const wtFacts: Array<Record<string, unknown>> = [];
  const validationCounts = { snapshots: 0, forecasts: 0, outcomes: 0, feedbackProposals: 0 };

  for (const params of ingested.snapshots) {
    const res = validateWorldTwinAction(wtStore, 'ingest-world-twin-snapshot', params);
    if (res.validation.result !== 'VALID' || res.edits[0]?.type !== 'addObject') {
      throw new Error(`ingest-world-twin-snapshot VALIDATE_ONLY failed for ${String(params.snapshotId)}: ${JSON.stringify(res.validation)}`);
    }
    const row: Record<string, unknown> = { ...res.edits[0].row };
    delete row.id;
    for (const key of Object.keys(wtModel.objectTypes.WorldTwinSnapshot.properties)) if (!(key in row)) row[key] = null;
    wtFacts.push(worldTwinFact('WorldTwinSnapshot', String(params.snapshotId), row));
    validationCounts.snapshots += 1;
  }
  for (const params of ingested.forecasts) {
    const res = validateWorldTwinAction(wtStore, 'freeze-twin-forecast', params);
    if (res.validation.result !== 'VALID' || res.edits[0]?.type !== 'addObject') {
      throw new Error(`freeze-twin-forecast VALIDATE_ONLY failed for ${String(params.forecastId)}: ${JSON.stringify(res.validation)}`);
    }
    const row: Record<string, unknown> = { ...res.edits[0].row };
    delete row.id;
    for (const key of Object.keys(wtModel.objectTypes.TwinForecastRecord.properties)) if (!(key in row)) row[key] = null;
    wtFacts.push(worldTwinFact('TwinForecastRecord', String(params.forecastId), row));
    validationCounts.forecasts += 1;
  }
  for (const params of ingested.outcomes) {
    const res = validateWorldTwinAction(wtStore, 'record-twin-outcome', params);
    if (res.validation.result !== 'VALID' || res.edits[0]?.type !== 'addObject') {
      throw new Error(`record-twin-outcome VALIDATE_ONLY failed for ${String(params.outcomeId)}: ${JSON.stringify(res.validation)}`);
    }
    const row: Record<string, unknown> = { ...res.edits[0].row };
    delete row.id;
    for (const key of Object.keys(wtModel.objectTypes.TwinOutcomeObservation.properties)) if (!(key in row)) row[key] = null;
    wtFacts.push(worldTwinFact('TwinOutcomeObservation', String(params.outcomeId), row));
    validationCounts.outcomes += 1;
  }
  if (wtStore.count() !== 0) throw new Error('world-twin VALIDATE_ONLY store must remain empty');

  const wtBuilt = buildWorldTwinSnapshot(wtFacts, 'world-twin-arbitrage-awai4719-real-observations');
  const wtSnap = verifyOntologySnapshot(wtBuilt.carBytes, { expectedBasisCid: wtBuilt.basisCid });

  const runTwice = (name: string, params: Record<string, unknown> = {}) => {
    const first = executeOntologySqlFunction(wtSnap, name, params).rows;
    const second = executeOntologySqlFunction(wtSnap, name, params).rows;
    return { rows: first, deterministic: JSON.stringify(first) === JSON.stringify(second) };
  };
  const wtSnapshots = runTwice('listWorldTwinSnapshots', { domain: 'market' });
  const wtLedger = runTwice('listTwinForecastsWithOutcomes', { domain: 'market' });
  const wtAccuracy = runTwice('computeForecastAccuracyAndBrier', { domain: 'market' });
  const wtBands = runTwice('computeCalibrationBands', { domain: 'market' });
  const wtFeedback = runTwice('deriveNegativeFeedbackProposals', { scope: FEEDBACK_SCOPE, domain: 'market' });

  const feedbackRow = wtFeedback.rows[0];
  const proposalParams = buildFeedbackProposalActionParams(
    feedbackRow,
    ingested.snapshots.map((s) => String(s.sha256Digest)),
  );
  const proposalValidation = validateWorldTwinAction(wtStore, 'propose-negative-feedback', proposalParams);
  if (proposalValidation.validation.result !== 'VALID' || wtStore.count() !== 0) {
    throw new Error(`propose-negative-feedback VALIDATE_ONLY failed: ${JSON.stringify(proposalValidation.validation)}`);
  }
  validationCounts.feedbackProposals = 1;

  // Build arbitrage-trade snapshot and run both new SQL functions twice.
  const { built: arbBuilt, snap: arbSnap } = buildArbitrageEvaluationSnapshot(ingested.evidence4611);
  const strictFeedbackParams = {
    asOf: STRICT_AS_OF,
    observedAt: new Date(ingested.evidence4611.json.fetchedAt).toISOString(),
  };
  const probeFeedbackParams = {
    asOf: CONTROLLER_PROBE_AS_OF,
    observedAt: new Date(ingested.evidence4611.json.fetchedAt).toISOString(),
    target: 0.01,
    delaySteps: 1,
    loopGain: 0.25,
    controllerActions: 2,
    disturbanceClasses: 1,
    deadband: 0.001,
    dampingFactor: 0.5,
    maxStepDelta: 0.01,
  };
  const fbStrict1 = evaluateArbitrageFeedbackRows(arbSnap, strictFeedbackParams).rows;
  const fbStrict2 = evaluateArbitrageFeedbackRows(arbSnap, strictFeedbackParams).rows;
  const fbProbe1 = evaluateArbitrageFeedbackRows(arbSnap, probeFeedbackParams).rows;
  const fbProbe2 = evaluateArbitrageFeedbackRows(arbSnap, probeFeedbackParams).rows;
  const wb1 = computeArbitrageToWellbecomingPreviewRows(arbSnap, {}).rows;
  const wb2 = computeArbitrageToWellbecomingPreviewRows(arbSnap, {}).rows;

  const deterministicChecks = {
    listWorldTwinSnapshots: wtSnapshots.deterministic,
    listTwinForecastsWithOutcomes: wtLedger.deterministic,
    computeForecastAccuracyAndBrier: wtAccuracy.deterministic,
    computeCalibrationBands: wtBands.deterministic,
    deriveNegativeFeedbackProposals: wtFeedback.deterministic,
    evaluateArbitrageFeedbackStrict: JSON.stringify(fbStrict1) === JSON.stringify(fbStrict2),
    evaluateArbitrageFeedbackProbe: JSON.stringify(fbProbe1) === JSON.stringify(fbProbe2),
    computeArbitrageToWellbecomingPreview: JSON.stringify(wb1) === JSON.stringify(wb2),
  };
  if (Object.values(deterministicChecks).some((ok) => !ok)) {
    throw new Error(`Determinism check failed: ${JSON.stringify(deterministicChecks)}`);
  }

  const report = {
    schema: 'awai.arbitrage.feedback-twin-evidence.v1',
    ticket: 'AWAI-4719',
    scope: FEEDBACK_SCOPE,
    parent: 'AWAI-4565',
    related: ['AWAI-4699', 'JUN-1876', 'AWAI-4546', 'AWAI-4584', 'AWAI-4604', 'AWAI-4611'],
    evaluatedAt: STRICT_AS_OF,
    provenance: {
      isFixture: false,
      originKind: ingested.ingestionMode === 'live-local-jsonl' ? 'real-observed-local-jsonl' : 'real-observed-repo-evidence',
      ingestionMode: ingested.ingestionMode,
      missingHostDataDir: ingested.missingHostDataDir,
      missingHostReason: ingested.missingHostReason,
      storageBackendUsed: 'local-fixture',
      b2Uploaded: false,
      b2ReceiptPresent: false,
      storageBackendNote: 'Uses world-twin-forecast schema enum value local-fixture honestly because no Backblaze B2 upload or verified receipt occurred; observations come from real immutable evidence files, NOT synthetic fixtures.',
      sources: ingested.sources,
    },
    validation: {
      mode: 'VALIDATE_ONLY',
      storeRowsAfterValidation: wtStore.count(),
      validatedCounts: validationCounts,
    },
    worldTwinForecast: {
      snapshotId: 'world-twin-arbitrage-awai4719-real-observations',
      basisCid: wtBuilt.basisCid,
      carSha256: sha256Hex(Buffer.from(wtBuilt.carBytes)),
      carBytes: wtBuilt.carBytes.length,
      schemas: {
        snapshot: WORLD_TWIN_SNAPSHOT_SCHEMA,
        forecast: WORLD_TWIN_FORECAST_SCHEMA,
        outcome: WORLD_TWIN_OUTCOME_SCHEMA,
      },
      snapshots: wtSnapshots.rows,
      forecastsWithOutcomes: wtLedger.rows,
      accuracyAndBrier: wtAccuracy.rows[0],
      calibrationBands: wtBands.rows,
      negativeFeedbackProposal: feedbackRow,
      validatedProposalActionParams: proposalParams,
    },
    arbitrageTradeIntegration: {
      snapshotId: 'arbitrage-trade-awai4719-feedback-preview',
      basisCid: arbBuilt.basisCid,
      carSha256: sha256Hex(Buffer.from(arbBuilt.carBytes)),
      carBytes: arbBuilt.carBytes.length,
      schemas: {
        cyberneticsFeedback: ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA,
        wellbecomingPreview: ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA,
      },
      evaluateArbitrageFeedbackStrict: {
        params: strictFeedbackParams,
        rows: fbStrict1,
      },
      evaluateArbitrageFeedbackProbe: {
        label: 'PROPOSAL_ONLY_CONTROLLER_PROBE',
        note: 'Supplies target/delaySteps/loopGain/variety at a fresh timestamp strictly to verify bounded-stable propose-adjust mechanics on observed cex-spot-taker; unobserved strategies stay hold/unmeasured and maxStartsProposal stays 0.',
        params: probeFeedbackParams,
        rows: fbProbe1,
      },
      computeArbitrageToWellbecomingPreviewStrict: {
        params: {},
        rows: wb1,
      },
    },
    deterministicTwice: deterministicChecks,
    guardrails: {
      executionEnabled: ARBITRAGE_GUARDRAILS.executionEnabled,
      execution: ARBITRAGE_EXECUTION,
      requiresOwner: true,
      killSwitch: 'engaged',
      activationRequests: 0,
      proposalOnly: WORLD_TWIN_GUARDRAILS.proposalOnly,
      grantsAuthority: WORLD_TWIN_GUARDRAILS.grantsAuthority,
      dataEqualsAuthority: WORLD_TWIN_GUARDRAILS.dataEqualsAuthority,
      fullTextBytesHeld: WORLD_TWIN_GUARDRAILS.fullTextBytesHeld,
      piiExcluded: WORLD_TWIN_GUARDRAILS.piiExcluded,
      r2Used: WORLD_TWIN_GUARDRAILS.r2Used,
      liveTradesExecuted: false,
      publicFeedPublished: false,
      notificationsSent: false,
      emailsSent: false,
      port8788Touched: false,
      gftdTouched: false,
    },
  };
  const worldTwinCarBytes = Uint8Array.from(wtBuilt.carBytes);
  return {
    report,
    worldTwinCarBytes,
    worldTwinBasisCid: wtBuilt.basisCid,
    worldTwinCarSha256: sha256Hex(Buffer.from(worldTwinCarBytes)),
    ingested,
  };
}

export function buildArbitrageWorldTwinReport(options: { dataDir?: string } = {}) {
  return buildArbitrageWorldTwinBundle(options).report;
}

export function materializeArbitrageWorldTwinCar(options: { dataDir?: string } = {}) {
  const bundle = buildArbitrageWorldTwinBundle(options);
  return {
    snapshotId: bundle.report.worldTwinForecast.snapshotId,
    basisCid: bundle.worldTwinBasisCid,
    carSha256: bundle.worldTwinCarSha256,
    byteLength: bundle.worldTwinCarBytes.length,
    carBytes: bundle.worldTwinCarBytes,
    ingested: bundle.ingested,
    report: bundle.report,
  };
}

function main() {
  const argv = process.argv.slice(2);
  const dataDir = argVal(argv, '--data-dir', DEFAULT_DATA_DIR);
  const evidenceOut = path.resolve(ROOT, argVal(argv, '--evidence-out', DEFAULT_EVIDENCE_OUT));
  const report = buildArbitrageWorldTwinReport({ dataDir });
  mkdirSync(path.dirname(evidenceOut), { recursive: true });
  writeFileSync(evidenceOut, JSON.stringify(report, null, 2) + '\n');
  process.stdout.write(JSON.stringify({
    evidenceOut: path.relative(ROOT, evidenceOut),
    ingestionMode: report.provenance.ingestionMode,
    worldTwinBasisCid: report.worldTwinForecast.basisCid,
    worldTwinCarSha256: report.worldTwinForecast.carSha256,
    arbitrageBasisCid: report.arbitrageTradeIntegration.basisCid,
    accuracyAndBrier: report.worldTwinForecast.accuracyAndBrier,
    deterministicTwice: report.deterministicTwice,
  }, null, 2) + '\n');
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  main();
}
