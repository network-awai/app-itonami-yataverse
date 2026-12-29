# Leak email/domain lookup — private runbook (owner Mac only)

Deterministic exact-email and domain lookup over the torrent corpus. No
network, no LLM, no B2: everything runs locally against a hash-only index.
The owner address is never hardcoded, never committed, and never printed —
reports carry `emailHash16` plus hit counts and member/archive locators only.

## 1. Build (or fetch) the hash-only index

Option A — from a `leak-resume-run.mts` sweep (VKE or Mac):

```sh
node scripts/leak-resume-run.mts \
  --dir <samples-or-pvc-mount> \
  --progress .agent-output/leak-resume/progress.json \
  --out .agent-output/leak-resume/analyses.json \
  --email-index-out .agent-output/leak-resume/email-index.json
```

`email-index.json` contains only `emailHash16` + locators. Verify it leaks
nothing before moving it:

```sh
grep -c '@' .agent-output/leak-resume/email-index.json  # expect 0
```

Option B — from a local samples directory (Mac):

```sh
node scripts/leak-email-lookup.mts --build-index \
  --dir <samples-dir> --index-out .agent-output/leak-resume/email-index.json
```

## 2. Prepare the private watchlist (never commit)

```sh
printf 'you@example.com\n' > ~/.config/yataverse/watchlist.txt
chmod 600 ~/.config/yataverse/watchlist.txt
```

One address per line; `#` comments and blanks are ignored. `LEAK_WATCHLIST`
(env, comma-separated) and `LEAK_WATCHLIST_FILE` also work. Prefer the file
over `--email` (argv is visible in `ps`).

## 3. Probe

```sh
node scripts/leak-email-lookup.mts \
  --index .agent-output/leak-resume/email-index.json \
  --watchlist ~/.config/yataverse/watchlist.txt \
  --out .agent-output/leak-resume/watchlist-report.json
```

Single checks without a file:

```sh
node scripts/leak-email-lookup.mts --index <index> --email 'you@example.com'
node scripts/leak-email-lookup.mts --index <index> --domain 'example.com'
```

## 4. Read the report

- `probed` / `withHits` / `totalHits`: counts only.
- Each hit: `emailHash16`, `hitCount`, `memberPaths`, `archiveIds`.
- Map `emailHash16` back to your address locally with:
  `node -e "console.log(require('node:crypto').createHash('sha256').update('you@example.com').digest('hex').slice(0,16))"`.
- `hitCount > 0` means the address text appears in those corpus members
  (combo/dump context per the member path). Rotate credentials for any hit;
  critical when paired with a password-bearing member.

## 5. Hygiene

- Keep `watchlist.txt` and reports at mode 0600 under `~/.config/yataverse/`.
- Never paste the watchlist, the report's `memberPaths` contents, or member
  plaintext into PRs, Linear, or prompts. Hit counts + archive ids are safe.
- The index cannot answer substring/typo queries — exact normalized
  (trim + lowercase) match only, by design.
