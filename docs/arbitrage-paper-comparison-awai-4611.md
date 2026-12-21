# Paper comparison across the 8-strategy catalog (AWAI-4611)

Track 2 under AWAI-4556. Bot item 1479, Linear AWAI-4611, blocked by AWAI-4610 / PR #480 (merged), feeds AWAI-4565. Read-only public data collection plus deterministic paper comparison. Guardrails on every path. \`executionEnabled=false\`, \`execution=none\`, \`requiresOwner=true\`, \`executionPermission=false\`, \`proposalOnly=true\`, kill switch engaged, \`ActivationRequest=0\`, zero live trades, zero public feeds/notifications/emails, zero broker/wallet/key binding, zero port 8788 or \`.gftd.\` touch.

Machine-readable evidence. [evidence/20261221-awai-4611-strategy-paper-comparison.json](evidence/20261221-awai-4611-strategy-paper-comparison.json). Reproducer. \`scripts/evaluate-arbitrage-strategies-awai-4611.mts\`.

## arb-observe continuity (read-only check)

- \`launchctl print gui/501/network.awai.arb-observe\` shows the LaunchAgent loaded, runs=151, last exit code 0, StartInterval 60s. State at print was not running (expected between interval ticks). No \`retired-JUN-1525\` re-disablement was found.
- Data dir \`~/github/workspaces/awai-arb/price-observation\` holds history from 2026-11-21. The 2026-12-21 file had 153 lines at check time, latest tick \`2026-12-21T11:10:50.362+00:00\`. Files for 2026-12-06 through 2026-12-20 are absent from the listing and the Dec 5 file has 17 lines, so there is a real gap in collection. Nothing was deleted or truncated here.
- The \`murakumo\` source is still slow and not-fresh. Latest tick shows 10327 ms elapsed with \`not_fresh_reasons=["slow answer 10327 ms"]\`, and the models endpoint took about 10.4s on direct fetch. Coinbase and Kraken sources in the same tick are fresh.

## Public sources fetched (2026-12-21T11:11Z)

All values below are raw fetched values. Unreachable or unscraped fields stay \`null\`/\`unknown\`.

| Strategy | Source | Status | Raw values used |
|---|---|---|---|
| cex-spot-taker / maker | local price-observation tick + Coinbase/Kraken spot | 200 | BTC-USD gap 1.044 bps, ETH-USD 0.302 bps, USDC-USD 1.500 bps. Coinbase BTC-USD 45119.2, ETH-USD 1488.92. Kraken fee page 200 but no clean maker/taker table extracted. Coinbase pricing pages 403. Maker schedule stays null. |
| triangular-spot | Kraken public Ticker/Depth XBTUSD, ETHUSD, ETHXBT | 200 | BTC ask 45107.3 bid 45107.2. ETH ask 1488.28 bid 1488.27. ETH per BTC bid 0.032991 ask 0.033000 (depth best bid 0.033001). |
| funding-rate-basis | Hyperliquid info, OKX funding-rate, Kraken Futures tickers, dYdX indexer | 200 (Deribit fetch-failed) | Hyperliquid BTC funding 0.0000125/hr (0.125 bps/hr), ETH 0.0000124187/hr. OKX BTC-USDT-SWAP fundingRate 0.0000820628709785 per period. Kraken PF_XBTUSD relativeFundingRate 0.0000133169. dYdX BTC nextFundingRate 0.00000111. Hyperliquid perps tier0 taker 0.045% maker 0.015% from fetched fees.md. |
| lending-rate-spread | DefiLlama yields pools | 200 | Aave v3 Ethereum USDC supply APY 3.3705% TVL 451,559,794 USD. USDT 2.874% TVL 555,328,727 USD. WETH 1.39249%. Borrow APY, gas and withdrawal costs are null. |
| cex-dex-spot | DexScreener Uniswap v3 WETH/USDC pair + Coinbase ETH-USD | 200 (1inch 401, Graph fetch-failed) | Pool priceUsd 1489.34, liquidity 55,739,650.7 USD, volume h24 26,503,628.78 USD. Coinbase ETH-USD 1488.92. Swap fee tier, gas and slippage at size are null. |
| fx-regional-spread | Coinbase BTC-JPY, Kraken XBTJPY, Frankfurter, ECB | 200 | Coinbase BTC-JPY spot 7284766.13. Frankfurter USD/JPY 161.5 dated 2026-12-18. ECB implied JPY per USD 161.48 (172.87/1.0704, 2026-12-18). Kraken JPY book is wide (ask 7297546 bid 7059627) so its mid is unreliable. Wire/withdrawal cost null. |
| compute-inference-arbitrage | Murakumo models/health (metadata only), OpenRouter DeepSeek page | 200 | Murakumo qwen4-35b-a3b is_ready true, 8 ready / 8 free / 0 busy replicas, price null, pricing null. Health ok true. OpenRouter deepseek/deepseek-chat lists 0.2574 USD per 1M input and 1.029 USD per 1M output. Local unit cost, electricity and amortization are null. Models are not like-for-like. |

## Deterministic ontology comparison

The script builds a VALIDATE_ONLY snapshot with the 8 catalog strategies verbatim from AWAI-4610 plus one opportunity, one signal and three TradeDesign rows (strict nulls, proposal $1000, proposal $10000). It runs each function twice and requires identical rows.

- \`listArbitrageStrategies\` deterministic true, 8 rows, all \`execution=none\`, \`executionEnabled=false\`, \`requiresOwner=true\`.
- \`evaluatePaperStrategyViability\` deterministic true. Every \`paperHypothesisScore\` and \`paperViability\` is \`null\` because \`paperCostScore\`/\`paperCostEvidenceRef\` stay null under the strict view. \`phaseBGateStatus\` is read-only and does not cap the paper score.
- \`compareArbitrageStrategies\` deterministic true, null scores sort last.
- \`forecastPaperPnl\` deterministic true. Strict row (quantity/limitPrice null) returns \`paperPnlEstimate=null\`. Proposal rows return -13.8956 USD at 1000 USD notional and -138.9559 USD at 10000 USD notional on the 1.044 bps BTC gap after the 140 bps hypothesis. Both are labelled \`estimation\` with \`execution=none\`.

Basis CID recorded in the evidence JSON. Snapshot verification uses \`verifyOntologySnapshot\` with the expected basis CID.

## Paper screening result

Strict view means net edge is computed only when every required friction was actually fetched. Unknown friction stays null and blocks promotion.

| Strategy | Gross edge | Known friction | Strict net | Proposal net | Verdict |
|---|---:|---:|---:|---:|---|
| cex-spot-taker | 1.044 bps | 140 bps (AWAI-4604 fee 130 + slippage 10) | -138.956 bps | -138.956 bps | fail-hurdle |
| cex-spot-maker-inventory | 1.044 bps | null (maker schedule not re-fetched) | null | null | unknown |
| triangular-spot | 0.908 bps | 120 bps hypothesis (3 x 40 bps) | null | -119.092 bps | fail-hurdle |
| funding-rate-basis | 0.125 bps/hr | 4.5 bps taker fetched, spot/borrow unknown | null | null | unknown |
| lending-rate-spread | 0.4965 pp supply spread | null | null | null | unknown |
| cex-dex-spot | 2.821 bps | null (fee tier/gas null) | null | null | unknown |
| fx-regional-spread | 2.724 bps | null (wire cost null) | null | null | unknown |
| compute-inference-arbitrage | null | null | null | null | unknown |

Zero strategies have verified positive expected net edge after fees, slippage and known friction. Track 3 candidates for AWAI-4565 under the strict rule are therefore empty. That is a valid result. No winner is forced. The proposal view also has zero positives on this snapshot, since the triangular hypothesis hurdle and the taker hurdle both exceed the observed gross edges by two orders of magnitude.

## Blockers handed to AWAI-4565

- Maker fee schedules for Kraken and Coinbase spot were not cleanly re-fetched. Kraken fee page returned 200 HTML without an extractable table and Coinbase pricing pages returned 403. Any maker-inventory claim needs a governed schedule receipt plus inventory and fill evidence.
- Transfer, rebalance and network receipts are absent for cex-spot-taker and maker-inventory.
- DEX swap fee tier, Ethereum gas, slippage at size and bridge costs are null. The Uniswap pool price alone cannot support a net edge.
- Per-leg triangular fee schedule refetch and leg feasibility receipts are absent. The cycle math on fetched books is +0.908 bps gross before any fee.
- Funding history stability, spot-leg fees and borrow/margin costs are absent. Hourly funding snapshots annualize to a hypothesis, not locked income.
- Lending borrow APY, gas, withdrawal costs and utilization series are absent. Supply APY spread alone is not a borrow/lend spread.
- FX wire/withdrawal and JPY transfer fees are absent. The Kraken JPY book spread (about 327 bps between bid and ask at fetch) makes mid-based FX claims unsafe.
- Murakumo local unit cost, electricity, amortization, throughput and quality equivalence are absent. The models endpoint is slow (about 10s) and returns null pricing for qwen4-35b-a3b. External DeepSeek pricing is fetched metadata only and is not like-for-like.
- Deribit funding endpoint fetch failed and stays null.

## Verification

- \`node scripts/evaluate-arbitrage-strategies-awai-4611.mts\` with the repo deps fallback on this fresh worktree. Determinism true for all four functions.
- \`node --test test/arbitrage-trade-ontology.test.mts\`
- \`pnpm run osdk:compile:check arbitrage-trade\`

