# AWAI-4533 key permanent-custody decision packet — REQUIRES OWNER (`requiresOwner: true`)

Prepared by worker, 2026-12-29. No keys or tokens were moved, copied, or
printed in this packet: presence and fingerprints only, per
`src/snapshot-keys.mts` `snapshotKeyStatus()`. The decision itself is the
owner's; this packet only scores the options.

## Observed custody state (this Mac, `snapshotKeyStatus()`)

| Key | Present | Location observed |
|---|---|---|
| Snapshot page key (AES-256, per-page AEAD) | yes | `~/.config/yataverse/snapshot-page-key.hex`, mode 0600 |
| Transport recipient private (X25519, opens B2 wrapped chunks) | **NO** | absent (file + keychain both empty) |
| VKE runner private (X25519, opens wrapped page-key envelope) | yes | `~/.config/yataverse/snapshot-runner-private.hex`, mode 0600 |

Consequences:

1. Epoch4 pack reads work from here (page key present — verified: 12,402
   entities, `murakumo_analysis` 12,371 + `archive_inventory` 31).
2. Wrapped transport chunks on B2 **cannot** be opened from this host. The
   only plaintext path is the VKE PVC (`/work/Collection 1`, 31 files,
   38,930,545,251 bytes). Any epoch5 convert that needs sealed-chunk input
   (non-PVC path) is blocked until the transport private key holder
   provisions it into a bounded job Secret.
3. A wrapped page-key envelope already sits on the PVC
   (`/work/wrapped-page-key.json`, from an earlier run) — ciphertext only,
   safe to leave; it opens only with the runner private key above.

## Decision question

Where do the three keys live permanently so that (a) epoch packs stay
queryable, (b) loss of any single laptop does not destroy access, and
(c) a stolen copy does not silently grant decryption?

## Options

- **A. Status quo**: 0600 files under `~/.config/yataverse/`, Time-Machine/
  disk backup as-is. Zero effort, single-host fate-sharing.
- **B. macOS keychain + offline backup**: move file keys into keychain
  services `yataverse-snapshot-page-key` / `yataverse-recipient-private-key`
  (`YATAVERSE_USE_KEYCHAIN=1`), keep one offline paper/hardware copy of each
  hex in a sealed envelope. Loaders already support this (`snapshot-keys.mts`
  `readKeychain`).
- **C. Split custody (2-of-2)**: page key stays on Mac (keychain), transport
  private stays with a second owner device; VKE jobs always use wrapped
  envelopes + bounded Secrets. No single host opens everything.
- **D. External vault (1Password/Vault/KMS-envelope)**: keys live in a vault
  with audit log; hosts fetch short-lived copies. Needs new code + a new
  dependency and trust root.

## Scoring (weights: recoverability 3, blast-radius 3, owner-effort 2, reversibility 2, auditability 1; 1–5 each)

| Criterion (weight) | A | B | C | D |
|---|---|---|---|---|
| Recoverability (3) | 2 (disk image only) = 6 | 4 (keychain sync + offline copy) = 12 | 3 (two holders must cooperate) = 9 | 4 (vault HA) = 12 |
| Blast radius (3) | 2 (any reader of backup reads keys) = 6 | 3 (keychain ACL + offline seal) = 9 | 5 (split) = 15 | 4 (vault ACL + audit) = 12 |
| Owner effort (2) | 5 (nothing) = 10 | 4 (one migration + one envelope) = 8 | 2 (two-device ceremony per epoch) = 4 | 1 (new infra + code) = 2 |
| Reversibility (2) | 5 = 10 | 4 (files can stay as fallback) = 8 | 3 = 6 | 1 = 2 |
| Auditability (1) | 1 = 1 | 2 = 2 | 3 = 3 | 5 = 5 |
| **Total** | **33** | **39** | **37** | **33** |

Highest total: **B (keychain + offline backup), 39**. Tie-break note: no tie
occurred. The score does not grant authority and does not change consent or
safety conditions.

## Recommendation (proposal only)

Adopt **B**, then locate or re-issue the missing transport recipient private
key first — without it, B cannot cover sealed-chunk input and epoch5 stays
PVC-only. Until the owner decides:

- Do NOT delete the PVC plaintext or sealed manifests (unique evidence).
- Do NOT copy `*.hex` anywhere new; do NOT paste fingerprints beyond this packet.
- Bounded VKE Secrets (`leak-runner-keys`) remain per-run, deleted after each
  convert (`kubectl -n yataverse-leak delete secret leak-runner-keys`).

## Owner action (exactly one step requested)

Reply with the chosen option (A/B/C/D) and, if the transport private key
exists elsewhere, how it should reach the next bounded convert (or confirm
PVC-only epoch5). On approval of B I will migrate the two present keys to
the keychain and record new fingerprints — not before.
