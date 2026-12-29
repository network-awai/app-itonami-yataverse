## ELI5
<!-- 専門外の読み手でも 2〜3 行で価値と影響範囲が分かる説明 -->

## Problem & Linked Issue
- Linear: `AWAI-XXXX`（親: `AWAI-XXXX`）
- Bot Item: `#XXXX`（該当する場合）

## Before / After
- Before:
- After:

## DesignDecision & OSDK Receipt
- `decisionId` / `inputsDigest` / 勝者案（該当する場合）:
- `VALIDATE_ONLY` -> `VALIDATE_AND_EXECUTE` receipt digest（該当する場合）:
- `dataEqualsAuthority: false` / `proposalOnly: true`:

## Performance Contract & Golden Journey
- `perf-awai-network-yataverse-sql` N=20 / 10N=200 回数変化（`sqlQueries` / `b2RangeRequests` / `carv2BlockReads` / `fullBucketScans`）:
- `gj-awai-net-02-yataverse-b2-range` 実行結果:
- 未計測項目（`unmeasured` と明記、`0` / `pass` 埋め禁止、`AWAI-18`）:

## Yataverse Storage & Security Checklist
- [ ] Zero `.sh` / `.mjs` scripts added (`.mts` / `.ts` + `pnpm` only)
- [ ] Zero Durable Objects (`durableObjectsUsed=false`) and zero Cloudflare R2 (`r2Used=false`, B2 + IPLD/CARv2 only)
- [ ] Metadata-only default preserved (`fullTextBytesHeld=0`, `AWAI-4607`)
- [ ] `ADR-0093`: zero secrets, keys, tokens, or PII; port `8788` untouched
- [ ] `KOTOBA-262`: no Hermes or unapproved runtime dependencies
- [ ] AI assistance disclosure included (or `none`)

## Risk & Rollback
- 想定される失敗モード・残存リスク:
- ロールバック手順（1 コマンドまたは revert 対象 PR）:
- `requiresOwner`: `false` / `true`（理由）

## Handan Scope
- Linear: `AWAI-XXXX` / Scope: `codex:AWAI-XXXX`
