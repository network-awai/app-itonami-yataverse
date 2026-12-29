#!/usr/bin/env node
// Agent-provisioned X25519 transport recipient keypair (AWAI-4533 epoch5).
//
// Authority: owner decision on item 1692 (2026-12-29) — do not ask a human
// to supply/confirm keys; the agent prepares keys itself in the host
// keystore (ADR-0093: 21mbp holds keys in the host keystore) and proceeds.
//
// What it does:
//   1. Generates a fresh X25519 keypair via the repo's own
//      generateRecipientKeypair (src/torrent-peer-sync.mts).
//   2. Stores the PRIVATE half in the login keychain service
//      `yataverse-recipient-private-key` (canonical service in
//      src/snapshot-keys.mts). Falls back to a 0600 file
//      `recipient-private.hex` in the Yataverse config dir when the
//      keychain refuses headless writes; refuses to overwrite either slot.
//   3. Prints ONLY public material: publicKeyHex, fingerprint, storage slot.
//      The secret value is never printed, logged, or committed.
//
// Usage: node scripts/leak-transport-keygen.mts [--json]
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { generateRecipientKeypair } from '../src/torrent-peer-sync.mts';
import {
  KEYCHAIN_SERVICE_RECIPIENT,
  RECIPIENT_PRIVATE_FILE,
} from '../src/snapshot-keys.mts';
import { configDir } from '../src/config.mts';

const account = process.env.YATAVERSE_KEYCHAIN_ACCOUNT || process.env.USER || 'organizer';

function keychainHas(service: string, acct: string): boolean {
  try {
    execFileSync('security', ['find-generic-password', '-s', service, '-a', acct], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15_000,
    });
    return true;
  } catch {
    return false;
  }
}

function keychainAdd(service: string, acct: string, hex: string): boolean {
  try {
    execFileSync(
      'security',
      ['add-generic-password', '-s', service, '-a', acct, '-j', 'AWAI-4533 epoch5 transport recipient, agent-provisioned', '-w', hex],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000 },
    );
    return true;
  } catch {
    return false;
  }
}

function main(): void {
  if (process.platform !== 'darwin') throw new Error('leak-keygen-darwin-only');
  const dir = configDir(process.env);
  const file = path.join(dir, RECIPIENT_PRIVATE_FILE);
  if (fs.existsSync(file)) throw new Error(`leak-keygen-refuse-overwrite: ${file} exists`);
  if (keychainHas(KEYCHAIN_SERVICE_RECIPIENT, account)) {
    throw new Error(`leak-keygen-refuse-overwrite: keychain ${KEYCHAIN_SERVICE_RECIPIENT}/${account} exists`);
  }
  const kp = generateRecipientKeypair();
  const fingerprint = 'sha256:' + crypto.createHash('sha256').update(Buffer.from(kp.publicKeyHex, 'hex')).digest('hex').slice(0, 16);
  let stored = '';
  if (keychainAdd(KEYCHAIN_SERVICE_RECIPIENT, account, kp.privateKeyHex)) {
    if (!keychainHas(KEYCHAIN_SERVICE_RECIPIENT, account)) throw new Error('leak-keygen-keychain-verify-failed');
    stored = `keychain:${KEYCHAIN_SERVICE_RECIPIENT}/${account}`;
  } else {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, kp.privateKeyHex + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
    stored = `file:${file}`;
  }
  const out = { ok: true, stored, account, publicKeyHex: kp.publicKeyHex, fingerprint };
  process.stdout.write((process.argv.includes('--json') ? JSON.stringify(out, null, 2) : `stored=${out.stored}\npublicKeyHex=${out.publicKeyHex}\nfingerprint=${out.fingerprint}\n`) + '\n');
}

main();
