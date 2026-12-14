import { checkRasterSize, decodePngRaster, encodeRaster, rasterSize, type Raster } from '../../worker/src/foundry-media-raster.mts';
import type { serveMediaTransform } from '../../worker/src/foundry-media-transforms.mts';

type ImageProcessor = NonNullable<Parameters<typeof serveMediaTransform>[8]>;
type Operation = Parameters<ReturnType<ImageProcessor['input']>['transform']>[0];
const limit = 4 * 1024 * 1024;

async function decode(bytes: Uint8Array<ArrayBuffer>): Promise<Raster> {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return decodePngRaster(bytes, limit);
  const { default: jpeg } = await import('jpeg-js');
  const frame = jpeg.decode(bytes, {
    useTArray: true, maxResolutionInMP: 4, maxMemoryUsageInMB: 96, tolerantDecoding: false,
  });
  checkRasterSize(frame.width, frame.height, limit);
  return { ...frame, channels: 4 };
}

function resize(frame: Raster, op: Operation): Raster {
  const { width: w, height: h, channels, data } = frame;
  const swap = op.rotate === 90 || op.rotate === 270;
  const size = op.fit === 'contain' && op.width && op.height
    ? (op.width * h < op.height * w ? { width: op.width } : { height: op.height }) : op;
  const { width, height } = swap ? { width: h, height: w } : rasterSize(w, h, size);
  checkRasterSize(width, height, limit);
  if (!op.rotate && w === width && h === height) return frame;
  const output = data instanceof Uint16Array ? new Uint16Array(width * height * channels) : new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let u = swap ? y : (x + 0.5) * w / width - 0.5;
    let v = swap ? x : (y + 0.5) * h / height - 0.5;
    if (op.rotate === 180 || op.rotate === 270) u = w - 1 - u;
    if (op.rotate === 180 || op.rotate === 90) v = h - 1 - v;
    u = Math.min(w - 1, Math.max(0, u));
    v = Math.min(h - 1, Math.max(0, v));
    const left = Math.floor(u), top = Math.floor(v), right = Math.min(w - 1, left + 1), bottom = Math.min(h - 1, top + 1);
    const dx = u - left, dy = v - top;
    for (let c = 0; c < channels; c++) {
      const a = data[(top * w + left) * channels + c] * (1 - dx) + data[(top * w + right) * channels + c] * dx;
      const b = data[(bottom * w + left) * channels + c] * (1 - dx) + data[(bottom * w + right) * channels + c] * dx;
      output[(y * width + x) * channels + c] = Math.round(a * (1 - dy) + b * dy);
    }
  }
  return { width, height, channels, data: output };
}

async function webpEncoder() {
  const { readFile } = await import('node:fs/promises');
  const { createHash } = await import('node:crypto');
  const path = new URL(import.meta.resolve('@jsquash/webp/codec/enc/webp_enc.wasm'));
  if (path.protocol !== 'file:') throw new Error('Expected local WebP encoder');
  const wasmBinary = await readFile(path);
  if (createHash('sha256').update(wasmBinary).digest('hex') !== 'b6085bb6702f144e9dc6016d58d230b34a84976bf0d080b7390b4b4b137d6ab7') {
    throw new Error('Invalid WebP encoder');
  }
  const { default: initialize } = await import('@jsquash/webp/codec/enc/webp_enc.js');
  return initialize({ wasmBinary, noInitialRun: true });
}
let encoder: ReturnType<typeof webpEncoder> | undefined;

async function encode(frame: Raster, format: string) {
  if (format === 'image/png') return encodeRaster(frame, 'png');
  if (format !== 'image/jpeg' && format !== 'image/webp') throw new Error('Unsupported local image format');
  const { width, height, channels, data } = frame;
  const rgba = Buffer.alloc(width * height * 4);
  const scale = data instanceof Uint16Array ? 257 : 1;
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.round(data[i * channels + (channels < 3 ? 0 : c)] / scale);
    rgba[i * 4 + 3] = channels === 2 || channels === 4 ? Math.round(data[i * channels + channels - 1] / scale) : 255;
  }
  if (format === 'image/webp') {
    const { defaultOptions } = await import('@jsquash/webp/meta.js');
    const module = await (encoder ??= webpEncoder());
    const bytes = module.encode(Uint8Array.from(rgba), width, height, defaultOptions);
    if (!bytes) throw new Error('WebP encoding failed');
    return Uint8Array.from(bytes);
  }
  const { default: jpeg } = await import('jpeg-js');
  return Uint8Array.from(jpeg.encode({ width, height, data: rgba }, 90).data);
}

export const localImages: ImageProcessor = {
  input(source) {
    let operation: Operation = {};
    return {
      transform(value) { operation = value; return this; },
      async output({ format }) {
        const frame = await decode(new Uint8Array(await new Response(source).arrayBuffer()));
        const bytes = await encode(resize(frame, operation), format);
        return { response: () => new Response(bytes, { headers: { 'content-type': format } }) };
      },
    };
  },
};
