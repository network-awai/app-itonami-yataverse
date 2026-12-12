// Resolve bytes at development install time. The Worker imports precompiled modules.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const mpg = createRequire(createRequire(import.meta.url).resolve('mpg123-decoder'));
const { WASMAudioDecoderCommon: Common } = await import(mpg.resolve('@wasm-audio-decoders/common'));
const { default: DecoderWasm } = await import(new URL('./src/EmscriptenWasm.js', import.meta.resolve('mpg123-decoder')));
new Common();
new DecoderWasm(Common);

const packages = new URL('../node_modules/', import.meta.url);
const inputs = [
  ['foundry-mpg123.wasm', 'f0e9e8848367320ccb757e4092f0d6809668cfe38f43139d47b447151d7dff6b',
    new Uint8Array(await Common.inflateDynEncodeString(DecoderWasm.wasm))],
  ['foundry-mp3-encoder.wasm', '85e81719250b9a667b1258143f689dda70e3e57a7e7c29ab0b4cef65c8f6eb9a',
    await readFile(new URL(import.meta.resolve('wasm-media-encoders/wasm/mp3')))],
  ['foundry-aac-decoder.wasm', 'b246c7e3581668525d4d5dff671958685e9dea9c39cfe3152b27a0d5923651ae',
    await readFile(new URL('@moq/libav/libav-6.10.9.0-opus-aac-af.wasm.wasm', packages))],
  ['foundry-video-decoder.wasm', '6ce86335b0ed5d0c728a4ab41d19e022110b1e2b7b6ee968c12ff39d6b0dfae8',
    await readFile(new URL('@libav.js/variant-mediarecorder-transcoder/dist/libav-4.10.6.1.1-mediarecorder-transcoder.wasm.wasm', packages))],
] as const;

for (const [name, digest, bytes] of inputs) {
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('Unexpected codec bytes in ' + name);
  const target = new URL('../worker/src/' + name, import.meta.url);
  try {
    await writeFile(target, bytes, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (!(await readFile(target)).equals(bytes)) throw new Error('Refusing to overwrite different bytes in ' + name);
  }
}
