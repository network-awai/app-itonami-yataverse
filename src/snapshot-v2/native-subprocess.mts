// Optional Node.js External Subprocess Bridge Client for Amu Native Binaries
// (`amu-native-aarch64` / `amu-native-x86_64`).
//
// Deliberately isolated from the `workerd`-safe core modules (`src/snapshot-v2/*.mts`):
// invokes an external executable over stdin/stdout length-prefixed canonical DAG-CBOR
// frames (`encodeBridgeWireFrame` / `decodeBridgeWireFrame`) and returns a standard
// `KotobaseSnapshotBridge` testable via `verifyBridgeConformance`.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BridgeProviderDescriptor, KotobaseSnapshotBridge } from './bridge-contract.mts';
import { SnapshotV2Error } from './codec.mts';
import { createFramedWireBridge, createFramedWireServer } from './native-bridge-client.mts';

export interface SubprocessNativeBridgeOptions {
  readonly timeoutMs?: number;
  readonly maxBufferBytes?: number;
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
}

export interface FileBackedNativeBridgeOptions extends SubprocessNativeBridgeOptions {
  /** Extra CLI arguments inserted before `<fileFlag> <reqTmpPath> <resTmpPath>`. */
  readonly extraArgs?: readonly string[];
  /** CLI flag introducing request/response paths. Default: `'--file'`. */
  readonly fileFlag?: string;
  /** Parent temp directory for transient binary frame files. Default: `os.tmpdir()`. */
  readonly tmpDir?: string;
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

/**
 * Create a `KotobaseSnapshotBridge` backed by an external native executable using
 * file-backed binary framed IPC (`<command> [...extraArgs] --file <reqTmpPath> <resTmpPath>`).
 *
 * Exchanges raw length-prefixed canonical DAG-CBOR frames (`uint32 LE || canonical_dag_cbor`)
 * on disk without hitting OS pipe/stdio buffer limits on large snapshots, and removes all
 * transient frame files in `finally`.
 */
export function createFileBackedNativeBridge(
  command: string,
  descriptor: Partial<BridgeProviderDescriptor> = {},
  options: FileBackedNativeBridgeOptions = {},
): KotobaseSnapshotBridge {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const maxBuffer = options.maxBufferBytes ?? 4 * 1024 * 1024;
  const fileFlag = options.fileFlag ?? '--file';
  const extraArgs = options.extraArgs ?? [];
  const baseTmpDir = options.tmpDir ?? tmpdir();

  const transport = (requestFrame: Uint8Array): Uint8Array => {
    const workDir = mkdtempSync(path.join(baseTmpDir, 'yv-native-ipc-'));
    const reqPath = path.join(workDir, 'request.frame.bin');
    const resPath = path.join(workDir, 'response.frame.bin');
    try {
      writeFileSync(reqPath, requestFrame);
      const res = spawnSync(command, [...extraArgs, fileFlag, reqPath, resPath], {
        timeout: timeoutMs,
        maxBuffer,
        cwd: options.cwd,
        env: options.env,
      });
      if (res.error) {
        throw new SnapshotV2Error(
          ':bridge/subprocess-spawn-failed',
          `failed to execute file-backed native bridge "${command}": ${res.error.message}`,
        );
      }
      if (res.status !== 0) {
        const stderr = res.stderr ? res.stderr.toString('utf8').trim() : '';
        throw new SnapshotV2Error(
          ':bridge/subprocess-nonzero-exit',
          `file-backed native bridge "${command}" exited with status ${String(res.status)}${stderr ? `: ${stderr}` : ''}`,
        );
      }
      if (!existsSync(resPath)) {
        throw new SnapshotV2Error(
          ':bridge/truncated-frame',
          `file-backed native bridge "${command}" did not write response file`,
        );
      }
      const resBuf = readFileSync(resPath);
      if (resBuf.length === 0) {
        throw new SnapshotV2Error(
          ':bridge/truncated-frame',
          `file-backed native bridge "${command}" wrote empty response file`,
        );
      }
      return new Uint8Array(resBuf.buffer, resBuf.byteOffset, resBuf.byteLength);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  };

  return createFramedWireBridge(
    transport,
    {
      providerId: descriptor.providerId ?? `kotobase-file-ipc:${command}`,
      role: descriptor.role ?? 'kotobase-direct-binding',
      target: descriptor.target ?? (process.arch === 'arm64' ? 'amu-native-aarch64' : 'amu-native-x86_64'),
      transport: descriptor.transport ?? 'framed-ipc-dag-cbor',
      ...descriptor,
    },
    { statelessArchiveFallback: true },
  );
}

/**
 * Helper for a file-backed framed bridge process (`--file <reqPath> <resPath>`):
 * reads one raw length-prefixed request frame from `reqPath`, dispatches it through
 * `createFramedWireServer(bridge)`, and writes the response frame to `resPath`.
 */
export function serveSingleFramedRequestOverFile(
  bridge: KotobaseSnapshotBridge,
  reqPath: string,
  resPath: string,
): void {
  const reqBuf = readFileSync(reqPath);
  const reqFrame = new Uint8Array(reqBuf.buffer, reqBuf.byteOffset, reqBuf.byteLength);
  const server = createFramedWireServer(bridge);
  const resFrame = server(reqFrame);
  writeFileSync(resPath, resFrame);
}
