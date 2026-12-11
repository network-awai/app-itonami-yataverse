// ABI of the unmodified, pinned xz-decompress module described in avro-xz-decompress.LICENSE.
type XzDecoder = {
  memory: WebAssembly.Memory;
  create_context(): number;
  destroy_context(context: number): void;
  supply_input(context: number, size: number): void;
  get_next_output(context: number): number;
};
const xzOk = 0;
const xzEnd = 1;
const xzMemLimit = 4;
let xzModule: Promise<WebAssembly.Module> | undefined;

export async function decodeAvroXz(block: Uint8Array, onOutput: (bytes: Uint8Array) => void, onMemoryLimit: () => never) {
  const module = await (xzModule ??= import('./avro-xz-decompress.wasm').then(({ default: compiled }) => compiled));
  const decoder = new WebAssembly.Instance(module).exports as XzDecoder;
  const context = decoder.create_context();
  const header = () => new Uint32Array(decoder.memory.buffer, context, 7);
  const [capacity, inputPointer, , , outputPointer] = header();
  let offset = 0;
  try {
    while (true) {
      const [, , inputRead, inputSize] = header();
      if (inputRead === inputSize) {
        const chunk = block.subarray(offset, offset + capacity);
        new Uint8Array(decoder.memory.buffer, inputPointer, capacity).set(chunk);
        decoder.supply_input(context, chunk.byteLength);
        offset += chunk.byteLength;
      }
      const before = header()[2];
      const status = decoder.get_next_output(context);
      const [, , consumed, available, , produced] = header();
      if (status === xzMemLimit) return onMemoryLimit();
      if (status !== xzOk && status !== xzEnd) throw new Error('Invalid Avro XZ stream');
      if (produced) onOutput(new Uint8Array(decoder.memory.buffer, outputPointer, produced).slice());
      header()[5] = 0;
      if (status === xzEnd) {
        if (offset !== block.byteLength || consumed !== available) throw new Error('Trailing data in Avro XZ stream');
        return;
      }
      if (consumed === before && !produced) throw new Error('Truncated Avro XZ stream');
    }
  } finally { decoder.destroy_context(context); }
}
