// AWAI-4611 Track 2: read-only public data collection and deterministic
// paper comparison across the 8-strategy catalog (AWAI-4610).
// Private/PROPOSAL_ONLY. VALIDATE_ONLY. No live trades, no keys, no feeds.
// Strict view keeps unknown costs null. The proposal view only reuses
// numbers actually fetched over public HTTPS on 2026-12-21 and is labelled
// ESTIMATION_HYPOTHESIS. Zero passing strategies is a valid outcome.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../src/ontology.mts';
import { executeOntologySqlFunction } from '../src/ontology-sql.mts';
import { ARBITRAGE_EXECUTION, ARBITRAGE_GUARDRAILS, ARBITRAGE_STRATEGY_CATALOG, ARBITRAGE_STRATEGY_GUARDRAILS, ARBITRAGE_TRADE_LINKS, arbitrageReadOnlyFunctions } from '../src/arbitrage-trade-ontology.mts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = (d: string | Buffer) => createHash('sha256').update(d).digest('hex');
const fact = (t: string, id: string, v: Record<string, unknown>) => ({ id: t + ':' + id, connectorId: 'arbitrage-trade.' + t, ...v });
const bps = (a: number, b: number) => ((a - b) / b) * 10000;

// Public HTTPS snapshots fetched 2026-12-21T11:11Z. Raw values only.
// Unreachable or unscraped fields stay null / unknown. No number is invented.
const FETCHED_AT = '2026-12-21T11:11:39Z';
const SOURCES = {
  krakenTicker: 'https://api.kraken.com/0/public/Ticker?pair=XBTUSD,ETHUSD,XETHXXBT',
  krakenDepthBtc: 'https://api.kraken.com/0/public/Depth?pair=XBTUSD&count=5',
  krakenDepthEth: 'https://api.kraken.com/0/public/Depth?pair=ETHUSD&count=5',
  krakenDepthEthXbt: 'https://api.kraken.com/0/public/Depth?pair=ETHXBT&count=5',
  coinbaseSpot: 'https://api.coinbase.com/v2/prices/{BTC,ETH,USDC}-USD/spot',
  coinbaseJpy: 'https://api.coinbase.com/v2/prices/BTC-JPY/spot',
  krakenJpy: 'https://api.kraken.com/0/public/Ticker?pair=XBTJPY',
  frankfurter: 'https://api.frankfurter.app/latest?from=USD&to=JPY',
  ecb: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml',
  hyperliquidCtx: 'POST https://api.hyperliquid.xyz/info {type:metaAndAssetCtxs}',
  hyperliquidFunding: 'POST https://api.hyperliquid.xyz/info {type:fundingHistory,coin:BTC}',
  okxFunding: 'https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP',
  krakenFutures: 'https://futures.kraken.com/derivatives/api/v3/tickers/PF_XBTUSD',
  dydxMarkets: 'https://indexer.dydx.trade/v4/perpetualMarkets',
  deribitFunding: 'https://api.deribit.com/api/v2/public/get_funding_rate_history?instrument_name=BTC-PERPETUAL&count=1',
  defillamaYields: 'https://yields.llama.fi/pools',
  dexscreenerEthUsdc: 'https://api.dexscreener.com/latest/dex/pairs/ethereum/0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640',
  hyperliquidFees: 'https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees.md',
  krakenFeesPage: 'https://www.kraken.com/features/fee-schedule',
  coinbasePricingPage: 'https://www.coinbase.com/pricing',
  murakumoModels: 'https://api.murakumo.cloud/v1/models',
  murakumoHealth: 'https://api.murakumo.cloud/health',
  openrouterDeepseek: 'https://openrouter.ai/deepseek/deepseek-chat',
} as const;

type FetchRecord = { url: string; status: number | string; fetchedAt: string; values: Record<string, unknown> };
const FETCHES: FetchRecord[] = [
  { url: SOURCES.krakenTicker, status: 200, fetchedAt: '2026-12-21T11:11:03Z', values: { XXBTZUSD: { ask: 45107.3, bid: 45107.2, last: 45107.5 }, XETHZUSD: { ask: 1488.28, bid: 1488.27, last: 1488.27 }, XETHXXBT: { ask: 0.033, bid: 0.032991, last: 0.033 } } },
  { url: SOURCES.krakenDepthBtc, status: 200, fetchedAt: '2026-12-21T11:11:03Z', values: { bestAsk: 45107.3, bestBid: 45107.2 } },
  { url: SOURCES.krakenDepthEth, status: 200, fetchedAt: '2026-12-21T11:11:03Z', values: { bestAsk: 1488.28, bestBid: 1488.27 } },
  { url: SOURCES.krakenDepthEthXbt, status: 200, fetchedAt: '2026-12-21T11:11:39Z', values: { bestAskEthPerBtc: 0.033007, bestBidEthPerBtc: 0.033001 } },
  { url: SOURCES.coinbaseSpot, status: 200, fetchedAt: '2026-12-21T11:11:39Z', values: { BTC_USD: 45119.2, ETH_USD: 1488.92, USDC_USD: 1.0 } },
  { url: SOURCES.coinbaseJpy, status: 200, fetchedAt: '2026-12-21T11:11:03Z', values: { BTC_JPY_coinbaseSpot: 7284766.1347345642, ETH_JPY_coinbaseSpot: 240373.5843927649 } },
  { url: SOURCES.krakenJpy, status: 200, fetchedAt: '2026-12-21T11:11:03Z', values: { XXBTZJPY: { ask: 7297546, bid: 7059627, last: 7292993 }, note: 'wide JPY book; spread makes mid unreliable' } },
  { url: SOURCES.frankfurter, status: 200, fetchedAt: '2026-12-21T11:11:03Z', values: { amount: 1, base: 'USD', date: '2026-12-18', rates: { JPY: 161.5 } } },
  { url: SOURCES.ecb, status: 200, fetchedAt: '2026-12-21T11:11:05Z', values: { cubeTime: '2026-12-18', USD_per_EUR: 1.0704, JPY_per_EUR: 172.87, implied_JPY_per_USD: 172.87 / 1.0704 } },
  { url: SOURCES.hyperliquidCtx, status: 200, fetchedAt: '2026-12-21T11:11:14Z', values: { BTC: { fundingPerHour: 0.0000125, markPx: 45132, midPx: 45134.5, oraclePx: 45148 }, ETH: { fundingPerHour: 0.0000124187, markPx: 1489.3, midPx: 1489.35, oraclePx: 1489.97 } } },
  { url: SOURCES.hyperliquidFunding, status: 200, fetchedAt: '2026-12-21T11:11:14Z', values: { BTC: [{ fundingRate: 0.0000116047, time: 1797847200067 }, { fundingRate: 0.0000125, time: 1797850800058 }] } },
  { url: SOURCES.okxFunding, status: 200, fetchedAt: '2026-12-21T11:11:14Z', values: { BTC_USDT_SWAP: { fundingRate: 0.0000820628709785, settFundingRate: 0.0000625419337919, premium: -0.0004691438346313, fundingTimeMs: 1797868800000 } } },
  { url: SOURCES.krakenFutures, status: 200, fetchedAt: '2026-12-21T11:11:39Z', values: { PF_XBTUSD: { fundingRatePctPerHour: 0.600297008982265026, relativeFundingRate: 0.000013316904166667, markPrice: 45117.63169731359, indexPrice: 45111.7 }, PF_ETHUSD: { relativeFundingRate: 0.0000109949625 } } },
  { url: SOURCES.dydxMarkets, status: 200, fetchedAt: '2026-12-21T11:11:15Z', values: { BTC_USD_nextFundingRate: 0.00000111363636363636, ETH_USD_nextFundingRate: 0.00000476136363636364 } },
  { url: SOURCES.deribitFunding, status: 'fetch-failed', fetchedAt: '2026-12-21T11:11:03Z', values: { note: 'TypeError fetch failed; kept null, not fabricated' } },
  { url: SOURCES.defillamaYields, status: 200, fetchedAt: '2026-12-21T11:11:39Z', values: { aaveV3EthereumUSDC: { apy: 3.3705, tvlUsd: 451559794 }, aaveV3EthereumUSDT: { apy: 2.874, tvlUsd: 555328727 }, aaveV3EthereumWETH: { apy: 1.39249, tvlUsd: 467920972 }, sparkSavingsUSDT: { apy: 4.25, tvlUsd: 640156614 }, caveat: 'supply APY only; borrow APY, utilization, gas and withdrawal costs not in this snapshot' } },
  { url: SOURCES.dexscreenerEthUsdc, status: 200, fetchedAt: '2026-12-21T11:11:40Z', values: { pairAddress: '0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640', dexId: 'uniswap', labels: ['v3'], base: 'WETH', quote: 'USDC', priceUsd: 1489.34, priceNative: 1489.342, liquidityUsd: 55739650.7, volumeH24Usd: 26503628.78, caveat: 'pool price only; swap fee tier, gas, slippage at size and bridge cost are null' } },
  { url: SOURCES.hyperliquidFees, status: 200, fetchedAt: '2026-12-21T11:11:39Z', values: { perpsBaseTier0: { takerPct: 0.045, makerPct: 0.015 }, note: 'volume-tiered; tier 0 base rate from fetched fees.md' } },
  { url: SOURCES.krakenFeesPage, status: '200-scrape-inconclusive', fetchedAt: '2026-12-21T11:11:15Z', values: { note: 'fee page returned 200 HTML but no clean maker/taker table was extracted; Kraken spot/maker fees stay null in strict view. AWAI-4604 baseline (Kraken Pro taker 0.40%) is cited separately, not re-fetched here.' } },
  { url: SOURCES.coinbasePricingPage, status: 403, fetchedAt: '2026-12-21T11:11:15Z', values: { note: '403 on pricing pages; Coinbase fee tiers stay null in strict view. AWAI-4604 baseline cites Coinbase Advanced taker ~0.90% from prior evidence, not re-fetched here.' } },
  { url: SOURCES.murakumoModels, status: 200, fetchedAt: '2026-12-21T11:11:58Z', elapsedMsNote: 'slow ~10.4s, consistent with arb-observe not-fresh', values: { qwen4_35b_a3b: { id: 'qwen4-35b-a3b', is_ready: true, ready_replicas: 8, free_replicas: 8, busy_replicas: 0, context_window: 16384, price: null, pricing: null, note: 'no price field in model object; local unit cost unknown/null' } } },
  { url: SOURCES.murakumoHealth, status: 200, fetchedAt: '2026-12-21T11:11:58Z', values: { ok: true, service: 'local-murakumo' } },
  { url: SOURCES.openrouterDeepseek, status: 200, fetchedAt: '2026-12-21T11:11:39Z', values: { model: 'deepseek/deepseek-chat', inputPer1MUsd: 0.2574, outputPer1MUsd: 1.029, note: 'DeepSeek V3 listed price on OpenRouter; not like-for-like with qwen4-35b-a3b quality/latency' } },
];

// Latest arb-observe tick (read-only local evidence, 2026-12-21 file).
const LOCAL_TICK = { startedAt: '2026-12-21T11:10:50.362+00:00', linesToday: 153, gapsBps: { 'BTC-USD': 1.0441165859247825, 'ETH-USD': 0.30232538609520065, 'USDC-USD': 1.5001125084379676 }, murakumoSource: { elapsedMs: 10327, fresh: false, notFreshReasons: ['slow answer 10327 ms'] } };

// Deterministic paper estimates. Strict view: unknown frictions stay null,
// so expected net edge is null unless every required cost was fetched.
// Proposal view: ESTIMATION_HYPOTHESIS using only fetched numbers; still
// null wherever a required cost is missing (gas, transfer, borrow, maker
// schedule, local unit cost). Nothing here is presented as live capital.
const krakenBtcBid = 45107.2, krakenBtcAsk = 45107.3;
const krakenEthBid = 1488.27, krakenEthAsk = 1488.28;
const ethPerBtcBid = 0.032991, ethPerBtcAsk = 0.033;
const triangleCycleBps = (((1 / krakenBtcAsk) / ethPerBtcBid * krakenEthBid) - 1) * 10000; // USD->BTC (ask), BTC->ETH (bid is ETH per BTC, divide), ETH->USD (bid)
const fxImpliedJpyPerBtcFromUsd = 45119.2 * 161.5;
const fxGrossBps = ((fxImpliedJpyPerBtcFromUsd - 7284766.1347345642) / 7284766.1347345642) * 10000;
const hlFundingBpsPerHourBtc = 0.0000125 * 10000;
const COSTS = {
  awai4604TakerHurdleBps: 140,
  hyperliquidPerps: { takerBps: 4.5, makerBps: 1.5, source: SOURCES.hyperliquidFees },
  triangular3LegTakerBps: null, // per-leg Kraken spot taker not cleanly re-fetched; AWAI-4604 cites 40bps Kraken Pro taker per leg => 120bps hypothesis only
  triangularProposalHypothesisBps: 3 * 40,
  lendingGasAndWithdrawalBps: null,
  dexSwapFeeAndGasBps: null,
  fxTransferWireBps: null,
  murakumoLocalUnitCostUsdPerToken: null,
};

function strategyPaper(id: string) {
  switch (id) {
    case 'cex-spot-taker':
      return { grossEdgeBps: 1.0441165859247825, knownFrictionBps: 140, frictionSource: 'AWAI-4604 baseline fee 130 + slippage 10; transfer/rebalance/network excluded and unknown', strictNetEdgeBps: 1.0441165859247825 - 140, proposalNetEdgeBps: 1.0441165859247825 - 140, verdict: 'fail-hurdle', missing: ['transfer-receipt', 'rebalance-receipt', 'network-fee-receipt'] };
    case 'cex-spot-maker-inventory':
      return { grossEdgeBps: 1.0441165859247825, knownFrictionBps: null, frictionSource: 'maker schedule not cleanly re-fetched (Kraken/Coinbase fee pages inconclusive/403); pre-funded inventory fill evidence absent', strictNetEdgeBps: null, proposalNetEdgeBps: null, verdict: 'unknown', missing: ['maker-fee-schedule', 'inventory-balances', 'maker-fill-evidence', 'dual-venue-depth-series'] };
    case 'triangular-spot':
      return { grossEdgeBps: triangleCycleBps, knownFrictionBps: COSTS.triangularProposalHypothesisBps, frictionSource: 'proposal hypothesis only: 3 legs x 40bps AWAI-4604 Kraken Pro taker; strict per-leg schedule not re-fetched', strictNetEdgeBps: null, proposalNetEdgeBps: triangleCycleBps - COSTS.triangularProposalHypothesisBps, verdict: triangleCycleBps - COSTS.triangularProposalHypothesisBps > 0 ? 'proposal-positive-unverified' : 'fail-hurdle', missing: ['per-leg-fee-schedule-refetch', 'leg-feasibility-receipts'] };
    case 'funding-rate-basis':
      return { grossEdgeBps: hlFundingBpsPerHourBtc, knownFrictionBps: 4.5, frictionSource: 'Hyperliquid perps tier0 taker 0.045% fetched; spot leg fee, borrow/margin, transfer unknown. Funding is hourly snapshot, not locked income.', strictNetEdgeBps: null, proposalNetEdgeBps: null, verdict: 'unknown', missing: ['spot-leg-fee', 'borrow-margin-costs', 'funding-history-stability', 'transfer-receipts'], annualizedCarryHypothesisBps: hlFundingBpsPerHourBtc * 24 * 365 };
    case 'lending-rate-spread':
      return { grossEdgeBps: 3.3705 - 2.874, knownFrictionBps: null, frictionSource: 'DefiLlama supply APYs fetched (Aave USDC 3.3705% vs USDT 2.874%); borrow APY, gas, withdrawal/transfer costs null', strictNetEdgeBps: null, proposalNetEdgeBps: null, verdict: 'unknown', missing: ['borrow-apy', 'gas-receipts', 'withdrawal-transfer-costs', 'utilization-series'] };
    case 'cex-dex-spot':
      return { grossEdgeBps: ((1489.34 - 1488.92) / 1488.92) * 10000, knownFrictionBps: null, frictionSource: 'DexScreener Uniswap v3 WETH/USDC pool priceUsd 1489.34 vs Coinbase ETH-USD 1488.92; swap fee tier, gas, slippage null', strictNetEdgeBps: null, proposalNetEdgeBps: null, verdict: 'unknown', missing: ['dex-swap-fee-tier', 'gas-receipts', 'pool-depth-at-size', 'bridge-transfer-receipts'] };
    case 'fx-regional-spread':
      return { grossEdgeBps: fxGrossBps, knownFrictionBps: null, frictionSource: 'Frankfurter USD/JPY 161.5 (2026-12-18) x Coinbase BTC-USD implies JPY vs Coinbase BTC-JPY spot; Kraken JPY book wide/stale. Wire/withdrawal cost null.', strictNetEdgeBps: null, proposalNetEdgeBps: null, verdict: 'unknown', missing: ['fx-withdrawal-wire-cost', 'jpy-transfer-fees', 'regional-quote-series'] };
    case 'compute-inference-arbitrage':
      return { grossEdgeBps: null, knownFrictionBps: null, frictionSource: 'Murakumo qwen4-35b-a3b listed with null price; OpenRouter DeepSeek V3 $0.2574/$1.029 per 1M fetched but not like-for-like. Electricity/amortization null.', strictNetEdgeBps: null, proposalNetEdgeBps: null, verdict: 'unknown', missing: ['murakumo-unit-cost-receipts', 'throughput-quality-equivalence', 'latency-series'] };
    default:
      return { grossEdgeBps: null, knownFrictionBps: null, frictionSource: 'unknown', strictNetEdgeBps: null, proposalNetEdgeBps: null, verdict: 'unknown', missing: [] };
  }
}

function buildSnapshot() {
  const model = JSON.parse(readFileSync(path.join(ROOT, 'src/osdk/fixtures/arbitrage-trade.model.json'), 'utf8'));
  const objectTypes = Object.values(model.objectTypes).map((t: any) => ({ id: t.apiName, name: t.displayName, key: [t.primaryKey], titleProperty: t.titleProperty, attributes: Object.fromEntries(Object.entries(t.properties).map(([n, p]: any) => [n, p.dataType.type])) }));
  const connectors = objectTypes.map((t: any) => ({ id: 'arbitrage-trade.' + t.id, name: t.name, objectType: t.id, status: 'implemented' }));
  const localLinks = ARBITRAGE_TRADE_LINKS.filter((l: any) => model.objectTypes[l.sourceType] && model.objectTypes[l.targetType]);
  const relations = localLinks.map((l: any) => ({ apiName: l.apiName, sourceObjectType: l.sourceType, sourceRelationApiName: l.apiName + '_source', targetObjectType: l.targetType, targetRelationApiName: l.apiName + '_target', backingObjectType: l.sourceType, sourceKeyColumn: model.objectTypes[l.sourceType].primaryKey, targetKeyColumn: model.objectTypes[l.sourceType].properties[l.foreignKeyProperty] ? l.foreignKeyProperty : l.foreignKeyProperty }));
  const facts: Array<Record<string, unknown>> = [];
  for (const e of ARBITRAGE_STRATEGY_CATALOG) {
    facts.push(fact('ArbitrageStrategy', e.strategyId, { strategyId: e.strategyId, title: e.title, strategyClass: e.strategyClass, requiredDataKinds: e.requiredDataKinds, dataAvailability: e.dataAvailability, knownFrictionModel: e.knownFrictionModel, missingEvidenceFields: e.missingEvidenceFields, evidenceRef: e.evidenceRef, observedEpisodeCount: e.observedEpisodeCount, clearHurdleCount: e.clearHurdleCount, hurdleBps: e.hurdleBps, feeAssumptionBps: e.feeAssumptionBps, slippageAssumptionBps: e.slippageAssumptionBps, paperCostScore: e.paperCostScore, paperCostEvidenceRef: e.paperCostEvidenceRef, schemaVersion: 'awai-arb.arbitrage-strategy.v1', execution: 'none', executionEnabled: false, requiresOwner: true }));
  }
  facts.push(fact('ArbitrageOpportunity', 'opp-awai4611', { opportunityId: 'opp-awai4611', title: 'AWAI-4611 public paper snapshots', kind: 'information', severity: 'low', scope: 'cross-venue', topicCategory: 'spot-crypto', status: 'observed', estimatedAffectedPopulation: 0, evidenceRefs: 'sha256:' + sha(JSON.stringify(FETCHES)), generatedAt: '2026-12-21T11:11:00Z', createdAt: '2026-12-21T11:11:00Z', executionEnabled: false, complianceFrameworks: 'NoExecution,EducationalOnly', requiresOwner: true }));
  facts.push(fact('ArbitrageSignal', 'sig-awai4611-btc', { signalId: 'sig-awai4611-btc', opportunityId: 'opp-awai4611', venuePair: 'kraken->coinbase', asset: 'BTC', spreadBps: LOCAL_TICK.gapsBps['BTC-USD'], durationSeconds: 60, paperPnl: null, paperPnlLabel: 'estimation', feeAssumptionBps: 130, slippageAssumptionBps: 10, execution: 'none', status: 'proposed', publishedAt: LOCAL_TICK.startedAt, evidenceRefs: 'local-tick:2026-12-21T11:10:50Z', executionEnabled: false, complianceFrameworks: 'NoExecution,EducationalOnly' }));
  facts.push(fact('TradeDesign', 'design-awai4611-strict', { tradeDesignId: 'design-awai4611-strict', signalId: 'sig-awai4611-btc', marketId: 'BTC-USD@kraken', venue: 'kraken', venueId: 'kraken', asset: 'BTC', side: 'research', quantity: null, limitPrice: null, maxNotional: null, feeAssumptionBps: null, slippageAssumptionBps: null, costPerformanceScore: null, costEvidenceRef: null, killSwitch: false, requiresOwner: true, execution: 'none', state: 'draft', reviewNote: null, reviewedAt: null, createdAt: '2026-12-21T11:11:00Z', executionEnabled: false, complianceFrameworks: 'NoExecution,EducationalOnly' }));
  facts.push(fact('TradeDesign', 'design-awai4611-proposal1000', { tradeDesignId: 'design-awai4611-proposal1000', signalId: 'sig-awai4611-btc', marketId: 'BTC-USD@kraken', venue: 'kraken', venueId: 'kraken', asset: 'BTC', side: 'research', quantity: 1000 / 45107.55, limitPrice: 45107.55, maxNotional: 1000, feeAssumptionBps: 130, slippageAssumptionBps: 10, costPerformanceScore: null, costEvidenceRef: null, killSwitch: false, requiresOwner: true, execution: 'none', state: 'draft', reviewNote: 'ESTIMATION_HYPOTHESIS PROPOSAL_ONLY $1000 paper size; never live capital', reviewedAt: null, createdAt: '2026-12-21T11:11:00Z', executionEnabled: false, complianceFrameworks: 'NoExecution,EducationalOnly' }));
  facts.push(fact('TradeDesign', 'design-awai4611-proposal10000', { tradeDesignId: 'design-awai4611-proposal10000', signalId: 'sig-awai4611-btc', marketId: 'BTC-USD@kraken', venue: 'kraken', venueId: 'kraken', asset: 'BTC', side: 'research', quantity: 10000 / 45107.55, limitPrice: 45107.55, maxNotional: 10000, feeAssumptionBps: 130, slippageAssumptionBps: 10, costPerformanceScore: null, costEvidenceRef: null, killSwitch: false, requiresOwner: true, execution: 'none', state: 'draft', reviewNote: 'ESTIMATION_HYPOTHESIS PROPOSAL_ONLY $10000 paper size; never live capital', reviewedAt: null, createdAt: '2026-12-21T11:11:00Z', executionEnabled: false, complianceFrameworks: 'NoExecution,EducationalOnly' }));
  const built = buildOntologySnapshot({ id: 'arbitrage-trade-awai4611-paper-comparison', includeDefaults: false, objectTypes, connectors, relations: relations as any, facts, sqlFunctions: Object.values(arbitrageReadOnlyFunctions()) }, { limits: { maxFacts: 30000, maxQuads: 500000, maxBytes: 67108864 } });
  return { built, factsCount: facts.length };
}

function main() {
  const { built } = buildSnapshot();
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid, limits: { maxFacts: 30000, maxQuads: 500000, maxBytes: 67108864 } });
  const run = (name: string) => { const a = executeOntologySqlFunction(snap, name, {}).rows; const b = executeOntologySqlFunction(snap, name, {}).rows; return { rows: a, deterministic: JSON.stringify(a) === JSON.stringify(b) }; };
  const listed = run('listArbitrageStrategies');
  const evaluated = run('evaluatePaperStrategyViability');
  const compared = run('compareArbitrageStrategies');
  const pnl = run('forecastPaperPnl');
  const papers = ARBITRAGE_STRATEGY_CATALOG.map((e) => ({ strategyId: e.strategyId, ...strategyPaper(e.strategyId) }));
  const passStrict = papers.filter((p) => p.strictNetEdgeBps !== null && p.strictNetEdgeBps > 0).map((p) => p.strategyId);
  const passProposal = papers.filter((p) => p.proposalNetEdgeBps !== null && p.proposalNetEdgeBps > 0).map((p) => p.strategyId);
  const evidence = {
    schema: 'awai.arbitrage.strategy-paper-comparison.v1',
    ticket: 'AWAI-4611', scope: 'codex:AWAI-4611', parent: 'AWAI-4556', feeds: 'AWAI-4565',
    fetchedAt: FETCHED_AT,
    sourceFiles: ['docs/arbitrage-strategy-catalog-awai-4610.md', 'docs/evidence/20261221-awai-4610-strategy-catalog.json', 'ontology/arbitrage-trade/ontology.mts', 'src/arbitrage-trade-ontology.mts', 'scripts/import-arbitrage-observations.mts'],
    arbObserve: { launchAgent: 'gui/501/network.awai.arb-observe', state: 'loaded, runs=151, last exit code 0, interval 60s, not running at instant of print (StartInterval)', dataDir: '~/github/workspaces/awai-arb/price-observation', todayFile: 'price_observations-2026-12-21.jsonl', todayLinesAtCheck: LOCAL_TICK.linesToday, latestTickStartedAt: LOCAL_TICK.startedAt, historyPreserved: true, gapNote: 'no files 2026-12-06..2026-12-20 in listing; Dec 5 file has 17 lines then gap until Dec 21. History not deleted or truncated by this task.', retiredJUN1525ReDisabled: false, murakumoSourceStillSlowNotFresh: true, murakumo: LOCAL_TICK.murakumoSource, errLog: '5x DEADLINE tick did not finish in 55 s (historical)' },
    fetches: FETCHES,
    costs: COSTS,
    derived: { triangleCycleBps, fxImpliedJpyPerBtcFromUsd, fxGrossBps, hlFundingBpsPerHourBtc, cexDexGrossBps: ((1489.34 - 1488.92) / 1488.92) * 10000, lendingSpreadPp: 3.3705 - 2.874 },
    strategies: papers,
    screening: { strictPositiveNetEdge: passStrict, proposalPositiveNetEdge: passProposal, track3CandidatesForAWAI4565: passStrict, note: 'Track 3 extraction uses the strict view only. Proposal-positive but unverified legs (e.g. triangular hypothesis) are NOT promoted. Zero survivors is valid.' },
    notionalPolicy: { label: 'PROPOSAL_ONLY', kind: 'ESTIMATION_HYPOTHESIS', sizesUsd: [1000, 10000], note: 'Illustrative paper sizes to inspect forecastPaperPnl mechanics alongside the strict null baseline. Never presented as live capital allocation.', strictBaseline: 'quantity/limitPrice/maxNotional null => paperPnlEstimate null' },
    ontology: { basisCid: built.basisCid, carSha256: sha(Buffer.from(built.carBytes)), carBytes: built.carBytes.length, deterministicTwice: { listArbitrageStrategies: listed.deterministic, evaluatePaperStrategyViability: evaluated.deterministic, compareArbitrageStrategies: compared.deterministic, forecastPaperPnl: pnl.deterministic }, listed: listed.rows, evaluated: evaluated.rows, compared: compared.rows, forecastPaperPnl: pnl.rows },
    guardrails: { executionEnabled: false, execution: ARBITRAGE_EXECUTION, requiresOwner: true, proposalOnly: true, executionPermission: false, grantsAuthority: false, killSwitch: 'engaged', activationRequests: 0, liveTradesExecuted: false, publicFeedPublished: false, notificationsSent: false, emailsSent: false, brokerWalletKeyBinding: false, port8788Touched: false, gftdTouched: false, strategyGuardrails: ARBITRAGE_STRATEGY_GUARDRAILS, baseGuardrailsExecutionEnabled: ARBITRAGE_GUARDRAILS.executionEnabled },
    blockersForAWAI4565: ['maker fee schedules for Kraken/Coinbase spot not cleanly re-fetched (403/inconclusive scrape)', 'transfer/rebalance/network receipts absent for cex-spot-taker and maker-inventory', 'DEX swap fee tier, Ethereum gas, slippage-at-size and bridge costs null', 'per-leg triangular fee schedule refetch and leg feasibility receipts absent', 'perp funding history stability, spot-leg fees, borrow/margin costs absent', 'lending borrow APY, gas, withdrawal costs and utilization series absent', 'FX wire/withdrawal and JPY transfer fees absent; Kraken JPY book wide', 'Murakumo local unit cost, electricity/amortization and quality equivalence absent; models endpoint slow (~10s) and price null', 'Deribit funding endpoint fetch-failed; kept null'],
  };
  const evidenceOut = path.join(ROOT, 'docs/evidence/20261221-awai-4611-strategy-paper-comparison.json');
  mkdirSync(path.dirname(evidenceOut), { recursive: true });
  mkdirSync(path.join(ROOT, '.agent-output/awai4611'), { recursive: true });
  writeFileSync(path.join(ROOT, '.agent-output/awai4611/snapshot.car'), Buffer.from(built.carBytes));
  writeFileSync(evidenceOut, JSON.stringify(evidence, null, 2) + '\n');
  process.stdout.write(JSON.stringify({ evidenceOut, basisCid: built.basisCid, deterministic: evidence.ontology.deterministicTwice, strictPositive: passStrict, proposalPositive: passProposal, evaluatedScores: evaluated.rows.map((r: any) => [r.strategyId, r.paperHypothesisScore, r.paperViability]), pnl: pnl.rows }, null, 2) + '\n');
}
main();

