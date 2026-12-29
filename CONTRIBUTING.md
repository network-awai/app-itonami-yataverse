# Contributing to Yataverse

Yataverse (`network-awai/app-itonami-yataverse`) is the verified bytes plane for Awai Android apps and Itonami dapps.
`kotobase` (`kotoba-lang/kotobase`) is a library Yataverse may depend on, never the reverse ([ADR 0050](https://github.com/network-awai/network-awai-apex/blob/main/docs/adr/0050-kotobase-is-a-library-yataverse-is-a-service.md)).

## Scope & Issue Linkage

- Owned GitHub organizations only: `kotoba-lang`, `com-junkawasaki`, `cloud-itonami`, `network-awai`. Zero GFTD or mithril writes (`JUN-1836`).
- Link every PR to a **Kotoba Labs** Linear issue (`AWAI-XXXX`, `KOTOBA-XXXX`, or `JUN-XXXX`) and include its Handan scope (`codex:<ID>`).
- Use Conventional Commit prefixes (`feat:`, `fix:`, `perf:`, `test:`, `docs:`, `chore:`).

## AI Disclosure & Contributor Credit

- Disclose AI assistance in the PR description when an agent or LLM drafted code, tests, or docs.
- Maintainers may rework or re-implement submissions to fit storage, security, or ontology invariants while crediting the original contributor and linked issue.

## Repository Guardrails

- **Zero `.sh` and zero `.mjs` scripts**: write automation, harnesses, and tests in typed TypeScript (`.mts` / `.ts`) run via `node` and `pnpm`.
- **Storage invariants**:
  - Zero Durable Objects (`durableObjectsUsed=false`) on new storage/query paths.
  - Zero Cloudflare R2 (`r2Used=false`); use Backblaze B2 + IPLD/CARv2 only (`b2BackedOnly=true`).
  - Default payload retention is metadata-only (`fullTextBytesHeld=0`, `AWAI-4607`).
- **Security & hygiene**:
  - `ADR-0093`: never commit secrets, keys, tokens, private IPs, local paths, or PII.
  - Never bind, mutate, or interfere with port `8788`.
  - `KOTOBA-262`: do not add Hermes or unapproved external runtime dependencies without ontology review and license verification.
  - `AWAI-4545`: avoid broad `find`, `du`, and `grep` (`egrep`/`fgrep`); use `fd`, `rg`, or `git ls-files` on scoped paths.
  - `AWAI-18`: keep unmeasured timings or metrics explicitly as `'unmeasured'` — never coerce them to `0` or `'pass'`.

## Local Verification

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm run perf:yataverse-sql
pnpm run gj:yataverse-b2-range
```

`perf:yataverse-sql` enforces deterministic N=20 / 10N=200 operation counts (`sqlQueries`, `b2RangeRequests`, `carv2BlockReads`, zero full-bucket scans).
`gj:yataverse-b2-range` verifies deterministic CARv2 epoch generation, single-block HTTP Range CID verification, tamper rejection, and metadata-only invariants.
