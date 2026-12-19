import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { MediaAsset } from '../../worker/src/foundry-media-assets.mts';

// Generated from the pinned dependency bytes checked by prepare-foundry-codecs.
const checksums = new Map([
  ['./foundry-mpg123.wasm', 'f0e9e8848367320ccb757e4092f0d6809668cfe38f43139d47b447151d7dff6b'],
  ['./foundry-mp3-encoder.wasm', '85e81719250b9a667b1258143f689dda70e3e57a7e7c29ab0b4cef65c8f6eb9a'],
  ['./foundry-aac-decoder.wasm', 'b246c7e3581668525d4d5dff671958685e9dea9c39cfe3152b27a0d5923651ae'],
  ['./foundry-video-decoder.wasm', '6ce86335b0ed5d0c728a4ab41d19e022110b1e2b7b6ee968c12ff39d6b0dfae8'],
]);
const packaged = new Set([
  '@embedpdf/pdfium/pdfium.wasm',
  '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  '@tesseract.js-data/jpn/4.0.0_best_int/jpn.traineddata.gz',
  'tesseract.js-core/tesseract-core-lstm.wasm',
]);
const compiled = new Map<MediaAsset, Promise<WebAssembly.Module>>();

async function bytes(name: MediaAsset) {
  const digest = checksums.get(name);
  if (!digest && !packaged.has(name)) throw new Error('Unknown media asset');
  const url = digest ? new URL('../../worker/src/' + name, import.meta.url) : new URL(import.meta.resolve(name));
  if (url.protocol !== 'file:') throw new Error('Media assets must be local');
  const data = await readFile(url);
  if (digest && createHash('sha256').update(data).digest('hex') !== digest) throw new Error('Unexpected media codec digest');
  return Uint8Array.from(data);
}

export async function loadLocalMediaAsset(name: MediaAsset) {
  if (name.endsWith('.gz')) return (await bytes(name)).buffer;
  const loaded = compiled.get(name);
  if (loaded) return loaded;
  const next = bytes(name).then(value => WebAssembly.compile(value));
  compiled.set(name, next);
  try { return await next; }
  catch (error) { compiled.delete(name); throw error; }
}
