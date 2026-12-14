// Optional Node.js External Subprocess Bridge Client for Amu Native Binaries
// (`amu-native-aarch64` / `amu-native-x86_64`).
//
// Deliberately isolated from the `workerd`-safe core modules (`src/snapshot-v2/*.mts`):
// invokes an external executable over stdin/stdout length-prefixed canonical DAG-CBOR
// frames (`encodeBridgeWireFrame` / `decodeBridgeWireFrame`) and returns a standard
// `KotobaseSnapshotBridge` testable via `verifyBridgeConformance`.

import { spawnSync } from 'node:child_process';
import type { BridgeProviderDescriptor, KotobaseSnapshotBridge } from './bridge-contract.mts';
import { SnapshotV2Error } from './codec.mts';
import { createFramedWireBridge, createFramedWireServer } from './native-bridge-client.mts';

export interface SubprocessNativeBridgeOptions {
  readonly timeoutMs?: number;
  readonly maxBufferBytes?: number;
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * Create a `KotobaseSnapshotBridge` backed by an external native executable speaking
 * length-prefixed DAG-CBOR frames (`uint32 LE || canonical_dag_cbor`) over stdin/stdout.
 */
export function createSubprocessNativeBridge(
  command: string,
  args: readonly string[] = [],
  descriptor: Partial<BridgeProviderDescriptor> = {},
  options: SubprocessNativeBridgeOptions = {},
): KotobaseSnapshotBridge {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxBuffer = options.maxBufferBytes ?? 32 * 1024 * 1024;

  const transport = (requestFrame: Uint8Array): Uint8Array => {
    const res = spawnSync(command, [...args], {
      input: requestFrame,
      timeout: timeoutMs,
      maxBuffer,
      cwd: options.cwd,
      env: options.env,
    });
    if (res.error) {
      throw new SnapshotV2Error(
        ':bridge/subprocess-spawn-failed',
        `failed to execute native bridge "${command}": ${res.error.message}`,
      );
    }
    if (res.status !== 0) {
      const stderr = res.stderr ? res.stderr.toString('utf8').trim() : '';
      throw new SnapshotV2Error(
        ':bridge/subprocess-nonzero-exit',
        `native bridge "${command}" exited with status ${String(res.status)}${stderr ? `: ${stderr}` : ''}`,
      );
    }
    if (!res.stdout || res.stdout.length === 0) {
      throw new SnapshotV2Error(':bridge/truncated-frame', `native bridge "${command}" returned empty stdout`);
    }
    return new Uint8Array(res.stdout.buffer, res.stdout.byteOffset, res.stdout.byteLength);
  };

  return createFramedWireBridge(
    transport,
    {
      providerId: descriptor.providerId ?? `kotobase-subprocess:${command}`,
      role: descriptor.role ?? 'kotobase-direct-binding',
      target: descriptor.target ?? (process.arch === 'arm64' ? 'amu-native-aarch64' : 'amu-native-x86_64'),
      transport: descriptor.transport ?? 'framed-ipc-dag-cbor',
      ...descriptor,
    },
    { statelessArchiveFallback: true },
  );
}

/**
 * Helper for a Node.js stdio framed bridge process: reads one length-prefixed request frame
 * from `stdin`, dispatches it through `createFramedWireServer(bridge)`, and writes the
 * length-prefixed response frame to `stdout`.
 */
export async function serveSingleFramedRequestOverStdio(bridge: KotobaseSnapshotBridge): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const reqBuf = Buffer.concat(chunks);
  const reqFrame = new Uint8Array(reqBuf.buffer, reqBuf.byteOffset, reqBuf.byteLength);
  const server = createFramedWireServer(bridge);
  const resFrame = server(reqFrame);
  await new Promise<void>((resolve, reject) => {
    process.stdout.write(resFrame, (err) => (err ? reject(err) : resolve()));
  });
}
