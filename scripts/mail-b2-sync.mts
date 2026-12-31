#!/usr/bin/env node
// Typed TypeScript CLI for AWAI-4778 Phase 2 (4A): Mail & Hozon encrypted
// snapshot-v2 sync + read-only credential readiness probe.
//
// Usage:
//   node scripts/mail-b2-sync.mts --check-credentials [--probe-b2-live] [--probe-r2-wrangler]
//   node scripts/mail-b2-sync.mts --plan [--ingest-dir <dir> | --otegami-bundles <file>]
//       [--hozon-manifests <file> --hozon-sealed-dir <dir>]
//       [--r2-prefix <prefix> | --r2-locator <inboxId>/<messageId> ...]
//       [--target-mode memory|local-car|live-b2] [--snapshot-epoch <n>]
//   node scripts/mail-b2-sync.mts --execute --validation-digest <sha256>
//       [--target-mode memory|local-car|live-b2] [--out-car <path>] [--out-receipt <path>]
//       [--page-key-handle <handle> | --synthetic-ephemeral-key]
//       [--b2-cred-handle <handle>] [--allow-egress] [--sql "<SQL>"]
//   node scripts/mail-b2-sync.mts --verify-car <path> [--expected-sha256 <hex>]
//       [--page-key-handle <handle>] [--sql "<SQL>"]
//
// Guardrails (ADR-0093):
//   - Never accepts raw secret/key flags on CLI argv.
//   - Never prints secret values, private keys, or plaintext mail content.
//   - Zero .sh/.mjs, zero Durable Objects, zero R2 target writes (`r2Used=false`).

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MailHozonAdapterError,
  assertNoSecretArgv,
  assertNoSecretLeakage,
  executeMailHozonSync,
  planMailHozonSync,
  probeCredentialReadiness,
  verifyLocalMailSnapshotCar,
  type MailHozonSyncOptions,
  type MailSyncTargetMode,
} from '../src/mail-hozon-adapter.mts';
import { MailSnapshotBridgeError, type SealedMailLocator } from '../src/mail-snapshot-bridge.mts';

const USAGE = `mail-b2-sync — Ciphertext-only Mail & Hozon -> B2 private snapshot-v2 CLI (AWAI-4778)

Commands (pick exactly one):
  --check-credentials                Inspect Kagitaba/config credential metadata (no secrets printed)
    --probe-b2-live                  Send read-only SigV4 HEAD probes for B2 keys (404 = auth+prefix OK)
    --probe-r2-wrangler              Run read-only wrangler r2 bucket info on itonami-mail-relay
  --plan                             VALIDATE_ONLY: validate sealed inputs & print validationDigest
  --execute --validation-digest HEX  VALIDATE_AND_EXECUTE: build & verify ciphertext-only snapshot-v2 pack
  --verify-car PATH                  Verify local CARv2 SHA-256, index, and run read-only Ontology SQL

Options:
  --ingest-dir DIR                   google-workspace-ingest output dir (otegami/bundles.json, hozon/*)
  --otegami-bundles FILE             Path to otegami/bundles.json
  --hozon-manifests FILE             Path to hozon/manifests.json
  --hozon-sealed-dir DIR             Path to hozon/sealed directory
  --r2-prefix PREFIX                 Read-only R2 mail-relay prefix (e.g. index/inbox_awai_main/)
  --r2-locator INBOX/MESSAGE         Explicit R2 locator (repeatable; works with Wrangler read-only GET)
  --r2-bucket NAME                   R2 bucket name (default: itonami-mail-relay)
  --r2-account-id HEX32              Cloudflare account ID (default: cloud-kotoba)
  --r2-cred-handle HANDLE            file:// | kagitaba:// | env:// | fd:// for read-only R2 S3 token
  --target-mode MODE                 memory | local-car | live-b2 (default: memory)
  --out-car PATH                     Output CARv2 path for --target-mode local-car
  --out-receipt PATH                 Optional output JSON receipt path
  --b2-cred-handle HANDLE            file:// | kagitaba:// | env:// | fd:// for B2 target writer
  --b2-verifier-handle HANDLE        file:// | kagitaba:// | env:// | fd:// for B2 verifier
  --page-key-handle HANDLE           file:// | kagitaba:// | env:// | fd:// for 32-byte snapshot page key (default prefers ~/.config/yataverse/mail-snapshot-page-key.hex mode 0600 before snapshot-page-key.hex)
  --synthetic-ephemeral-key          Use fresh in-memory random page key (memory/local-car ONLY)
  --allow-egress                     Required alongside --target-mode live-b2
  --snapshot-epoch N                 Positive integer snapshot epoch (default: 1)
  --archived-at ISO8601              Deterministic UTC ISO timestamp override
  --payload-retention-mode MODE      Only 'ciphertext-only' accepted for private mail
  --sql QUERY                        Read-only Ontology SQL query for verification
  --expected-sha256 HEX              Expected CARv2 SHA-256 for --verify-car
`;

const BOOLEAN_FLAGS = new Set([
  '--check-credentials',
  '--probe-b2-live',
  '--probe-r2-wrangler',
  '--plan',
  '--execute',
  '--synthetic-ephemeral-key',
  '--allow-egress',
  '--commercial-ok',
  '--help',
  '-h',
]);

const VALUE_FLAGS = new Set([
  '--verify-car',
  '--validation-digest',
  '--ingest-dir',
  '--otegami-bundles',
  '--hozon-manifests',
  '--hozon-sealed-dir',
  '--r2-prefix',
  '--r2-locator',
  '--r2-bucket',
  '--r2-account-id',
  '--r2-cred-handle',
  '--r2-inbox-id',
  '--r2-limit',
  '--target-mode',
  '--out-car',
  '--out-receipt',
  '--b2-cred-handle',
  '--b2-verifier-handle',
  '--page-key-handle',
  '--snapshot-epoch',
  '--archived-at',
  '--payload-retention-mode',
  '--sql',
  '--expected-sha256',
]);

function parseArgs(argv: readonly string[]): {
  readonly flags: Set<string>;
  readonly values: Map<string, string>;
  readonly locators: SealedMailLocator[];
} {
  assertNoSecretArgv(argv);
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const locators: SealedMailLocator[] = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (BOOLEAN_FLAGS.has(token)) {
      flags.add(token);
      continue;
    }
    const eqIdx = token.indexOf('=');
    const name = eqIdx > 0 ? token.slice(0, eqIdx) : token;
    if (!VALUE_FLAGS.has(name)) {
      throw new MailHozonAdapterError('mail-sync-unknown-arg', `unknown argument: ${name}`);
    }
    let val: string;
    if (eqIdx > 0) {
      val = token.slice(eqIdx + 1);
    } else {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new MailHozonAdapterError('mail-sync-missing-value', `missing value for ${name}`);
      }
      val = next;
      i += 1;
    }
    if (name === '--r2-locator') {
      const slash = val.indexOf('/');
      if (slash <= 0 || slash === val.length - 1 || val.includes('/', slash + 1)) {
        throw new MailHozonAdapterError('mail-invalid-locator', '--r2-locator must be <inboxId>/<messageId>');
      }
      locators.push({ inboxId: val.slice(0, slash), messageId: val.slice(slash + 1) });
    } else {
      values.set(name, val);
    }
  }
  return { flags, values, locators };
}

function buildSyncOptions(
  flags: Set<string>,
  values: Map<string, string>,
  locators: SealedMailLocator[],
): MailHozonSyncOptions {
  const rawMode = values.get('--target-mode') ?? 'memory';
  if (rawMode !== 'memory' && rawMode !== 'local-car' && rawMode !== 'live-b2') {
    throw new MailHozonAdapterError('mail-sync-invalid-target-mode', `invalid target mode '${rawMode}'`);
  }
  const targetMode: MailSyncTargetMode = rawMode;
  const epochRaw = values.get('--snapshot-epoch');
  let snapshotEpoch: bigint | undefined;
  if (epochRaw !== undefined) {
    if (!/^[1-9][0-9]*$/.test(epochRaw)) {
      throw new MailHozonAdapterError('mail-invalid-epoch', '--snapshot-epoch must be a positive integer');
    }
    snapshotEpoch = BigInt(epochRaw);
  }
  const limitRaw = values.get('--r2-limit');
  let r2Limit: number | undefined;
  if (limitRaw !== undefined) {
    if (!/^[0-9]+$/.test(limitRaw)) {
      throw new MailHozonAdapterError('mail-sync-invalid-limit', '--r2-limit must be a non-negative integer');
    }
    r2Limit = Number.parseInt(limitRaw, 10);
  }

  return {
    targetMode,
    egressPermitted: flags.has('--allow-egress'),
    syntheticEphemeralKey: flags.has('--synthetic-ephemeral-key'),
    commercialOk: flags.has('--commercial-ok'),
    ...(values.has('--ingest-dir') ? { ingestDir: values.get('--ingest-dir') } : {}),
    ...(values.has('--otegami-bundles') ? { otegamiBundlesPath: values.get('--otegami-bundles') } : {}),
    ...(values.has('--hozon-manifests') ? { hozonManifestsPath: values.get('--hozon-manifests') } : {}),
    ...(values.has('--hozon-sealed-dir') ? { hozonSealedDir: values.get('--hozon-sealed-dir') } : {}),
    ...(values.has('--r2-prefix') ? { r2Prefix: values.get('--r2-prefix') } : {}),
    ...(values.has('--r2-inbox-id') ? { r2InboxId: values.get('--r2-inbox-id') } : {}),
    ...(r2Limit !== undefined ? { r2Limit } : {}),
    ...(locators.length > 0 ? { r2Locators: locators } : {}),
    ...(values.has('--r2-bucket') ? { r2Bucket: values.get('--r2-bucket') } : {}),
    ...(values.has('--r2-account-id') ? { r2AccountId: values.get('--r2-account-id') } : {}),
    ...(values.has('--r2-cred-handle') ? { r2CredHandle: values.get('--r2-cred-handle') } : {}),
    ...(values.has('--out-car') ? { outCarPath: values.get('--out-car') } : {}),
    ...(values.has('--out-receipt') ? { outReceiptPath: values.get('--out-receipt') } : {}),
    ...(values.has('--b2-cred-handle') ? { b2CredHandle: values.get('--b2-cred-handle') } : {}),
    ...(values.has('--b2-verifier-handle') ? { b2VerifierHandle: values.get('--b2-verifier-handle') } : {}),
    ...(values.has('--page-key-handle') ? { pageKeyHandle: values.get('--page-key-handle') } : {}),
    ...(values.has('--validation-digest') ? { expectedValidationDigest: values.get('--validation-digest') } : {}),
    ...(values.has('--archived-at') ? { archivedAt: values.get('--archived-at') } : {}),
    ...(values.has('--payload-retention-mode') ? { payloadRetentionMode: values.get('--payload-retention-mode') } : {}),
    ...(values.has('--sql') ? { sql: values.get('--sql') } : {}),
    ...(snapshotEpoch !== undefined ? { snapshotEpoch } : {}),
  };
}

export async function runMailB2SyncCli(argv: readonly string[]): Promise<number> {
  try {
    const { flags, values, locators } = parseArgs(argv);
    if (flags.has('--help') || flags.has('-h') || argv.length === 0) {
      process.stdout.write(`${USAGE}\n`);
      return 0;
    }

    const modes = [
      flags.has('--check-credentials'),
      flags.has('--plan'),
      flags.has('--execute'),
      values.has('--verify-car'),
    ].filter(Boolean).length;
    if (modes !== 1) {
      throw new MailHozonAdapterError(
        'mail-sync-invalid-mode',
        'specify exactly one of --check-credentials, --plan, --execute, or --verify-car',
      );
    }

    let output: unknown;
    if (flags.has('--check-credentials')) {
      output = await probeCredentialReadiness({
        probeB2Live: flags.has('--probe-b2-live'),
        probeR2Wrangler: flags.has('--probe-r2-wrangler'),
        ...(values.has('--r2-account-id') ? { r2AccountId: values.get('--r2-account-id') } : {}),
        ...(values.has('--r2-bucket') ? { r2Bucket: values.get('--r2-bucket') } : {}),
      });
    } else if (flags.has('--plan')) {
      output = await planMailHozonSync(buildSyncOptions(flags, values, locators));
    } else if (flags.has('--execute')) {
      output = await executeMailHozonSync(buildSyncOptions(flags, values, locators));
    } else {
      output = await verifyLocalMailSnapshotCar({
        carPath: values.get('--verify-car')!,
        ...(values.has('--expected-sha256') ? { expectedSha256: values.get('--expected-sha256') } : {}),
        ...(values.has('--page-key-handle') ? { pageKeyHandle: values.get('--page-key-handle') } : {}),
        ...(values.has('--sql') ? { sql: values.get('--sql') } : {}),
      });
    }

    assertNoSecretLeakage(output);
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    return 0;
  } catch (err) {
    const code = err instanceof MailHozonAdapterError || err instanceof MailSnapshotBridgeError
      ? err.code
      : 'mail-sync-error';
    const message = err instanceof Error ? err.message : 'unexpected mail-b2-sync error';
    const payload = { ok: false, code, error: message };
    try {
      assertNoSecretLeakage(payload);
    } catch {
      process.stderr.write(`${JSON.stringify({ ok: false, code: 'mail-sync-secret-leak-refused', error: 'redacted' })}\n`);
      return 1;
    }
    process.stderr.write(`${JSON.stringify(payload)}\n`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMailB2SyncCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
