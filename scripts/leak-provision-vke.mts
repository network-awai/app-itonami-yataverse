#!/usr/bin/env node
// Agent VKE provisioning for epoch5 (Mac-side).
//
// Authority: owner decision on item 1692 (2026-12-29) — the agent prepares
// keys itself in the host keystore and proceeds; no human supplies keys.
//
// What it does (secret values never printed, logged, or committed):
//   1. Loads the snapshot page key + runner keypair from the Mac config dir
//      (creating the runner keypair on first use, never overwriting).
//   2. Wraps the page key for the runner (ciphertext-only envelope).
//   3. Creates/refreshes the bounded `leak-runner-keys` Secret in
//      namespace yataverse-leak from 0600 temp files (removed afterwards).
//   4. Writes the epoch5 recipient PUBLIC key onto the PVC staging dir via
//      an ephemeral read-write pod (public material; pod spec carries no
//      secrets). Prints the public key + fingerprint for the record.
//
// The transport PRIVATE key stays in the login keychain and is never read
// by this script: VKE jobs are public-key-only (reseal needs the public
// half; the seal job reads PVC plaintext + the runner envelope).
//
// Usage: KUBECONFIG=<vke kubeconfig> node scripts/leak-provision-vke.mts
//   --recipient-public-hex <64hex> [--namespace yataverse-leak] [--json]
import crypto from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  loadSnapshotPageKey,
  loadOrCreateRunnerKeypair,
  wrapSnapshotKeyForRunner,
} from '../src/snapshot-keys.mts';

const strFlag = (key: string): string | undefined => {
  const i = process.argv.indexOf(`--${key}`);
  return i < 0 ? undefined : process.argv[i + 1];
};

function kubectl(args: string[]): string {
  return execFileSync('kubectl', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
    env: { ...process.env },
  });
}

function main(): void {
  const pubHex = (strFlag('recipient-public-hex') ?? '').trim();
  if (!/^[0-9a-f]{64}$/i.test(pubHex)) throw new Error('leak-provision-recipient-public-invalid');
  const namespace = strFlag('namespace') ?? 'yataverse-leak';
  if (!process.env.KUBECONFIG) throw new Error('leak-provision-kubeconfig-missing: set KUBECONFIG');
  const pageKey = loadSnapshotPageKey();
  const runner = loadOrCreateRunnerKeypair();
  const envelope = wrapSnapshotKeyForRunner(pageKey, runner.publicKeyBytes32);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-prov-'));
  try {
    const runnerFile = path.join(tmp, 'snapshot-runner-private.hex');
    const envelopeFile = path.join(tmp, 'wrapped-page-key.json');
    fs.writeFileSync(runnerFile, Buffer.from(runner.privateKeyBytes32).toString('hex') + '\n', { mode: 0o600 });
    fs.writeFileSync(envelopeFile, JSON.stringify(envelope), { mode: 0o600 });
    try {
      kubectl(['-n', namespace, 'delete', 'secret', 'leak-runner-keys', '--ignore-not-found=true']);
    } catch { /* recreate below */ }
    kubectl(['-n', namespace, 'create', 'secret', 'generic', 'leak-runner-keys',
      `--from-file=snapshot-runner-private.hex=${runnerFile}`,
      `--from-file=wrapped-page-key.json=${envelopeFile}`]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  // Stage the recipient PUBLIC key on the PVC (ephemeral pod, no secrets).
  const podYaml = `apiVersion: v1
kind: Pod
metadata:
  name: leak-pubkey-stage
  namespace: ${namespace}
spec:
  restartPolicy: Never
  nodeSelector:
    vke.vultr.com/node-pool: vpn
  tolerations:
  - key: mithril.fund/ci
    operator: Equal
    value: dedicated
    effect: NoSchedule
  containers:
  - name: stage
    image: busybox:1.36
    command: ["sh","-c","printf '${pubHex}' > /work/recipient-public-v3.hex && chmod 644 /work/recipient-public-v3.hex && wc -c /work/recipient-public-v3.hex && echo STAGED"]
    volumeMounts:
    - name: work
      mountPath: /work
  volumes:
  - name: work
    persistentVolumeClaim:
      claimName: leak-staging
`;
  const podFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'leak-pod-')), 'pod.yaml');
  fs.mkdirSync(path.dirname(podFile), { recursive: true });
  fs.writeFileSync(podFile, podYaml, { mode: 0o600 });
  execSync(`kubectl apply -f ${podFile}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 });
  const fingerprint = 'sha256:' + crypto.createHash('sha256').update(Buffer.from(pubHex, 'hex')).digest('hex').slice(0, 16);
  const out = {
    ok: true,
    namespace,
    secret: 'leak-runner-keys',
    pageKeyFingerprint: envelope.pageKeyFingerprint,
    recipientPublicHex: pubHex,
    recipientFingerprint: fingerprint,
    stagedPubkey: '/work/recipient-public-v3.hex',
  };
  process.stdout.write((process.argv.includes('--json') ? JSON.stringify(out, null, 2) : `secret=${out.secret} pageKey=${out.pageKeyFingerprint} recipient=${out.recipientFingerprint}\n`) + '\n');
}

main();
