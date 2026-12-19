import { decodeAvroXzWith } from '../../src/foundry-dataset-avro-xz.mts';

let xzModule: Promise<WebAssembly.Module> | undefined;

export function loadWorkerAvroXzModule() {
  return xzModule ??= import('./avro-xz-decompress.wasm').then(({ default: compiled }) => compiled);
}

export function decodeAvroXz(block: Uint8Array, onOutput: (bytes: Uint8Array) => void, onMemoryLimit: () => never) {
  return decodeAvroXzWith(loadWorkerAvroXzModule, block, onOutput, onMemoryLimit);
}
