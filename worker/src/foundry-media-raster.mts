import { convertIndexedToRgb, decode as decodePng, encode as encodePng, hasPngSignature } from 'fast-png';

export const MAX_RASTER_PIXELS = 8 * 1024 * 1024;
export type Raster<T extends Uint8Array | Uint16Array = Uint8Array | Uint16Array> = {
  width: number;
  height: number;
  channels: number;
  data: T;
};

export function checkRasterSize(width: number, height: number, maxPixels = MAX_RASTER_PIXELS) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
      || width > 8192 || height > 8192 || width * height > maxPixels) {
    throw new Error('Raster exceeds the pixel limit');
  }
}

export function rasterSize(sourceWidth: number, sourceHeight: number, options: { width?: number; height?: number }) {
  const width = options.width ?? (options.height === undefined ? sourceWidth
    : Math.max(1, Math.round(options.height * sourceWidth / sourceHeight)));
  const height = options.height ?? (options.width === undefined ? sourceHeight
    : Math.max(1, Math.round(options.width * sourceHeight / sourceWidth)));
  checkRasterSize(width, height);
  return { width, height };
}

const adam7 = [
  [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
  [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
] as const;

async function boundedPng(bytes: Uint8Array<ArrayBuffer>, maxPixels: number): Promise<Uint8Array<ArrayBuffer>> {
  if (bytes.byteLength < 33 || !hasPngSignature(bytes)) throw new Error('Incomplete PNG header');
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  checkRasterSize(width, height, maxPixels);

  const depth = bytes[24];
  const channels = [1, 0, 3, 1, 2, 0, 4][bytes[25]];
  const interlace = bytes[28];
  if (!channels || ![1, 2, 4, 8, 16].includes(depth) || interlace > 1) throw new Error('Invalid PNG image header');
  const passes = interlace ? adam7 : [[0, 0, 1, 1]];
  let expandedBytes = 0;
  for (const [x, y, stepX, stepY] of passes) {
    const columns = Math.ceil((width - x) / stepX);
    const rows = Math.ceil((height - y) / stepY);
    if (columns > 0 && rows > 0) expandedBytes += (Math.ceil(columns * channels * depth / 8) + 1) * rows;
  }

  const imageChunks: Uint8Array<ArrayBuffer>[] = [];
  const filtered = [bytes.subarray(0, 8)];
  let filteredLength = 8;
  let offset = 8;
  let ended = false;
  while (!ended && offset + 12 <= bytes.byteLength) {
    const size = header.getUint32(offset);
    const type = header.getUint32(offset + 4);
    const end = offset + 12 + size;
    if (end > bytes.byteLength) throw new Error('Truncated PNG chunk');
    if (offset === 8 ? type !== 0x49484452 || size !== 13 : type === 0x49484452) {
      throw new Error('Invalid PNG header chunk');
    }
    if (type === 0x49444154) imageChunks.push(bytes.subarray(offset + 8, end - 4)); // IDAT
    ended = type === 0x49454e44; // IEND
    // The raster operations only consume color samples. Skip ancillary metadata
    // other than transparency, including independently compressed ICC profiles.
    if ((type & 0x20000000) === 0 || type === 0x74524e53) { // tRNS
      filtered.push(bytes.subarray(offset, end));
      filteredLength += end - offset;
    }
    offset = end;
  }
  if (!ended || imageChunks.length === 0) throw new Error('Incomplete PNG image');

  // Limit the inflated stream before invoking the PNG sample decoder.
  const reader = new Blob(imageChunks).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let seen = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      seen += value.byteLength;
      if (seen > expandedBytes) throw new Error('PNG exceeds the expected scanline bytes');
    }
    if (seen !== expandedBytes) throw new Error('Incomplete PNG scanlines');
  } finally {
    await reader.cancel();
  }

  if (filteredLength === bytes.byteLength) return bytes;
  const sanitized = new Uint8Array(filteredLength);
  offset = 0;
  for (const chunk of filtered) {
    sanitized.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return sanitized;
}

export async function decodePngRaster(bytes: Uint8Array<ArrayBuffer>, maxPixels: number): Promise<Raster> {
  const png = decodePng(await boundedPng(bytes, maxPixels), { checkCrc: true });
  const { width, height, depth, channels } = png;
  if (png.palette) {
    const data = convertIndexedToRgb(png);
    return { width, height, channels: data.length / (width * height), data };
  }
  const alpha = png.transparency;
  if (depth >= 8 && !alpha) {
    const data = png.data instanceof Uint8ClampedArray
      ? new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength) : png.data;
    return { width, height, channels, data };
  }

  const outputChannels = channels + (alpha ? 1 : 0);
  const data = depth === 16 ? new Uint16Array(width * height * outputChannels)
    : new Uint8Array(width * height * outputChannels);
  const packedStride = Math.ceil(width * depth / 8);
  const mask = (1 << depth) - 1;
  const max = depth === 16 ? 65535 : 255;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      const index = pixel * outputChannels;
      let transparent = Boolean(alpha);
      for (let channel = 0; channel < channels; channel++) {
        const bit = x * depth;
        const value = depth < 8
          ? (png.data[y * packedStride + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask
          : png.data[pixel * channels + channel];
        data[index + channel] = depth < 8 ? value * 255 / mask : value;
        transparent &&= value === alpha?.[channel];
      }
      if (alpha) data[index + channels] = transparent ? 0 : max;
    }
  }
  return { width, height, channels: outputChannels, data };
}

export function encodeRaster(raster: Raster, encoding: 'png' | 'tiff'): Uint8Array<ArrayBuffer> {
  const { width, height, channels, data } = raster;
  const depth = data instanceof Uint16Array ? 16 : 8;
  if (encoding === 'png') return Uint8Array.from(encodePng({ ...raster, depth }));

  // Classic little-endian TIFF, one interleaved strip with optional straight alpha.
  const hasAlpha = channels === 2 || channels === 4;
  const fields = hasAlpha ? 14 : 13;
  const indirect = 8 + 2 + fields * 12 + 4;
  const resolution = indirect + (channels > 2 ? channels * 2 : 0);
  const pixelStart = resolution + 16;
  const bytes = new Uint8Array(pixelStart + data.byteLength);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x002a4949, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, fields, true);
  const sampleBits = channels > 2 ? indirect : channels === 2 ? depth | (depth << 16) : depth;
  const entries = [
    [256, 4, 1, width], [257, 4, 1, height], [258, 3, channels, sampleBits],
    [259, 3, 1, 1], [262, 3, 1, channels > 2 ? 2 : 1], [273, 4, 1, pixelStart],
    [277, 3, 1, channels], [278, 4, 1, height], [279, 4, 1, data.byteLength],
    [282, 5, 1, resolution], [283, 5, 1, resolution + 8], [284, 3, 1, 1], [296, 3, 1, 1],
  ];
  if (hasAlpha) entries.push([338, 3, 1, 2]);
  for (const [index, [tag, fieldType, count, value]] of entries.entries()) {
    const offset = 10 + index * 12;
    view.setUint16(offset, tag, true);
    view.setUint16(offset + 2, fieldType, true);
    view.setUint32(offset + 4, count, true);
    view.setUint32(offset + 8, value, true);
  }
  if (channels > 2) {
    for (let channel = 0; channel < channels; channel++) view.setUint16(indirect + 2 * channel, depth, true);
  }
  for (let value = resolution; value < pixelStart; value += 4) view.setUint32(value, 1, true);
  if (data instanceof Uint16Array) {
    for (let index = 0; index < data.length; index++) view.setUint16(pixelStart + 2 * index, data[index], true);
  } else {
    bytes.set(data, pixelStart);
  }
  return bytes;
}
