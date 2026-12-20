import { inflateRawSync } from 'node:zlib';
import dicomParser, { type DataSet, type Element } from 'dicom-parser';
import { decode as decodeJpeg } from 'jpeg-js';
import { checkRasterSize, encodeRaster, MAX_RASTER_PIXELS, rasterSize, type Raster } from './foundry-media-raster.mts';

export const DICOM_MEDIA_TYPE = 'application/dicom';
const explicitBigEndian = '1.2.840.10008.1.2.2';
const rleSyntax = '1.2.840.10008.1.2.5';
const jpegBaseline = '1.2.840.10008.1.2.4.50';
const nativeSyntaxes = new Set(['1.2.840.10008.1.2', '1.2.840.10008.1.2.1', explicitBigEndian, '1.2.840.10008.1.2.1.99']);
const supportedSyntaxes = new Set([...nativeSyntaxes, rleSyntax, jpegBaseline]);
const maxInputBytes = 20_000_000;
const maxFrames = 65_536;
type Options = { layer?: number; width?: number; height?: number; encoding: 'png' | 'tiff' };
type Image = Omit<Raster, 'data'> & { bitsAllocated: number; bitsStored: number; highBit: number; signed: boolean; photometric: string };

export function hasDicomSignature(bytes: Uint8Array): boolean {
  return bytes.length >= 132 && bytes[128] === 0x44 && bytes[129] === 0x49 && bytes[130] === 0x43 && bytes[131] === 0x4d;
}

function boundedInflate(bytes: Uint8Array, position: number) {
  if (position < 132 || position >= bytes.length || position >= maxInputBytes) throw new Error('Invalid DICOM data offset');
  const decoded = inflateRawSync(bytes.subarray(position), { maxOutputLength: maxInputBytes - position });
  const joined = new Uint8Array(position + decoded.length);
  joined.set(bytes.subarray(0, position));
  joined.set(decoded, position);
  return joined;
}

function parseDicom(bytes: Uint8Array) {
  if (bytes.length > maxInputBytes || !hasDicomSignature(bytes)) throw new Error('Invalid DICOM Part 10 file');
  const meta = dicomParser.readPart10Header(bytes);
  const syntax = meta.string('x00020010');
  if (!syntax || !supportedSyntaxes.has(syntax)) throw new Error('Unsupported DICOM transfer syntax');
  const dataSet = dicomParser.parseDicom(bytes, {
    inflater: boundedInflate, ...(nativeSyntaxes.has(syntax) ? { untilTag: 'x7fe00010' } : {}),
  });
  return { dataSet, syntax };
}

function frameBytes(dataSet: DataSet, pixels: Element, syntax: string, frames: number, index: number, stride: number) {
  if (!nativeSyntaxes.has(syntax)) {
    const fragments = pixels.fragments;
    if (!pixels.encapsulatedPixelData || !fragments?.length) throw new Error('Missing compressed DICOM fragments');
    if (syntax === rleSyntax || !pixels.basicOffsetTable?.length && fragments.length === frames) {
      if (fragments.length !== frames) throw new Error('Invalid DICOM frame fragment count');
      return dicomParser.readEncapsulatedPixelDataFromFragments(dataSet, pixels, index, 1);
    }
    const offsets = pixels.basicOffsetTable?.length
      ? pixels.basicOffsetTable : dicomParser.createJPEGBasicOffsetTable(dataSet, pixels);
    if (offsets.length !== frames) throw new Error('Invalid DICOM basic offset table');
    return dicomParser.readEncapsulatedImageFrame(dataSet, pixels, index, offsets);
  }

  const size = frames * stride;
  if (pixels.hadUndefinedLength || pixels.length !== size + size % 2 || pixels.dataOffset + pixels.length > dataSet.byteArray.length) {
    throw new Error('Invalid native DICOM pixel length');
  }
  const start = pixels.dataOffset + index * stride;
  return dataSet.byteArray.subarray(start, start + stride);
}

function unpackRle(bytes: Uint8Array, segments: number, pixels: number) {
  if (bytes.length < 64 || segments < 1 || segments > 15) throw new Error('Invalid DICOM RLE header');
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (header.getUint32(0, true) !== segments) throw new Error('Wrong DICOM RLE segment count');

  const planes: Uint8Array[] = [];
  for (let segment = 0; segment < segments; segment++) {
    const start = header.getUint32((segment + 1) * 4, true);
    const end = segment + 1 < segments ? header.getUint32((segment + 2) * 4, true) : bytes.length;
    if (start < 64 || start >= end || end > bytes.length) throw new Error('Invalid DICOM RLE segment offsets');

    const output = new Uint8Array(pixels);
    let position = 0;
    for (let offset = start; offset < end && position < pixels;) {
      const control = header.getInt8(offset++);
      if (control === -128) continue;
      const length = control < 0 ? 1 - control : 1 + control;
      const consumed = control < 0 ? 1 : length;
      if (position + length > pixels || offset + consumed > end) throw new Error('DICOM RLE run exceeds segment bounds');
      if (control < 0) output.fill(bytes[offset], position, position + length);
      else output.set(bytes.subarray(offset, offset + length), position);
      position += length;
      offset += consumed;
    }
    if (position !== pixels) throw new Error('Incomplete DICOM RLE segment');
    planes.push(output);
  }
  return planes;
}

function normalize(r: number) {
  return Math.round(Math.max(0, Math.min(255, r)));
}

function monochromeBits(image: Image) {
  const shift = image.highBit - image.bitsStored + 1;
  const range = 1 << image.bitsStored;
  return (word: number) => {
    const sample = (word >>> shift) & (range - 1);
    return image.signed && sample >= range / 2 ? sample - range : sample;
  };
}

function readLut(dataSet: DataSet, sequence: string, signed: boolean) {
  const item = dataSet.elements[sequence]?.items?.[0]?.dataSet;
  if (!item) return undefined;
  const count = item.uint16('x00283002');
  const first = signed ? item.int16('x00283002', 1) : item.uint16('x00283002', 1);
  const bits = item.uint16('x00283002', 2);
  const data = item.elements.x00283006;
  if (count === undefined || first === undefined || bits === undefined || bits < 8 || bits > 16 || !data) {
    throw new Error('Invalid DICOM lookup table');
  }
  const length = count || 65536;
  const narrow = bits === 8 && data.length === length + length % 2;
  if (!narrow && data.length !== length * 2) throw new Error('Invalid DICOM lookup table length');
  return { max: (1 << bits) - 1, value: (input: number) => {
    const index = Math.max(0, Math.min(length - 1, Math.trunc(input) - first));
    return narrow ? item.byteArray[data.dataOffset + index] : item.uint16('x00283006', index)!;
  } };
}

function frameAttributes(dataSet: DataSet, index: number, tag: string): DataSet {
  const local = dataSet.elements.x52009230?.items?.[index]?.dataSet;
  const shared = dataSet.elements.x52009229?.items?.[0]?.dataSet;
  return local?.elements[tag]?.items?.[0]?.dataSet ?? shared?.elements[tag]?.items?.[0]?.dataSet ?? dataSet;
}

function renderMonochrome(dataSet: DataSet, image: Image, index: number, read: (pixel: number) => number) {
  const count = image.width * image.height;
  const out = new Uint8Array(count);
  const pixelTransform = frameAttributes(dataSet, index, 'x00289145');
  const modality = readLut(pixelTransform, 'x00283000', image.signed);
  const slope = pixelTransform.floatString('x00281053', 0) ?? 1;
  const intercept = pixelTransform.floatString('x00281052', 0) ?? 0;
  if (!Number.isFinite(slope) || slope === 0 || !Number.isFinite(intercept)) throw new Error('Invalid DICOM rescale');

  const voi = frameAttributes(dataSet, index, 'x00289132');
  const center = voi.floatString('x00281050', 0);
  const window = voi.floatString('x00281051', 0);
  const mode = voi.string('x00281056') ?? 'LINEAR';
  const windowed = center !== undefined && window !== undefined;
  if (windowed && (!Number.isFinite(center) || !Number.isFinite(window) || window <= 0
        || !['LINEAR', 'LINEAR_EXACT', 'SIGMOID'].includes(mode) || (mode === 'LINEAR' && window < 1))) {
    throw new Error('Invalid DICOM window');
  }
  const lookup = windowed ? undefined : readLut(voi, 'x00283010', image.signed || intercept < 0 || slope < 0);
  const padding = (tag: string) => image.signed ? dataSet.int16(tag) : dataSet.uint16(tag);
  const pad = padding('x00280120');
  const bound = padding('x00280121') ?? pad;
  const lowPad = pad !== undefined && bound !== undefined ? Math.min(pad, bound) : Infinity;
  const highPad = pad !== undefined && bound !== undefined ? Math.max(pad, bound) : -Infinity;
  const isPadding = (sample: number) => sample >= lowPad && sample <= highPad;
  const scale = (sample: number) => modality ? modality.value(sample) : sample * slope + intercept;

  let low = Infinity;
  let high = -Infinity;
  if (!windowed && !lookup) {
    for (let i = 0; i < count; i++) {
      const sample = read(i);
      if (isPadding(sample)) continue;
      const measured = scale(sample);
      low = Math.min(low, measured);
      high = Math.max(high, measured);
    }
  }
  const presentation = dataSet.string('x20500020');
  if (presentation !== undefined && presentation !== 'IDENTITY' && presentation !== 'INVERSE') {
    throw new Error('Unsupported DICOM presentation LUT');
  }
  const invert = presentation === 'INVERSE' || (presentation === undefined && image.photometric === 'MONOCHROME1');
  for (let i = 0; i < count; i++) {
    const sample = read(i);
    if (isPadding(sample)) continue;
    const value = scale(sample);
    let unit = 0;
    if (windowed) {
      if (mode === 'SIGMOID') unit = 1 / (1 + Math.exp(-4 * (value - center) / window));
      else if (mode === 'LINEAR_EXACT') unit = (value - center) / window + 0.5;
      else if (window === 1) unit = value <= center - 0.5 ? 0 : 1;
      else unit = (value - center + 0.5) / (window - 1) + 0.5;
    } else if (lookup) {
      unit = lookup.value(value) / lookup.max;
    } else if (high > low) {
      unit = (value - low) / (high - low);
    }
    if (!Number.isFinite(unit)) throw new Error('Invalid DICOM rendered intensity');
    const gray = normalize(255 * unit);
    out[i] = invert ? 255 - gray : gray;
  }
  return out;
}

function renderColor(image: Image, read: (pixel: number, component: number) => number) {
  const pixels = image.width * image.height;
  const out = new Uint8Array(pixels * 3);
  for (let i = 0; i < pixels; i++) {
    const first = read(i, 0);
    const second = read(i, 1);
    const third = read(i, 2);
    if (image.photometric === 'RGB') {
      out[i * 3] = first;
      out[i * 3 + 1] = second;
      out[i * 3 + 2] = third;
    } else {
      out[i * 3] = normalize(first + 1.402 * (third - 128));
      out[i * 3 + 1] = normalize(first - 0.344136 * (second - 128) - 0.714136 * (third - 128));
      out[i * 3 + 2] = normalize(first + 1.772 * (second - 128));
    }
  }
  return out;
}

function decodeLayer(bytes: Uint8Array, layer: number | undefined): Raster {
  const { dataSet, syntax } = parseDicom(bytes);
  const width = dataSet.uint16('x00280011') ?? 0;
  const height = dataSet.uint16('x00280010') ?? 0;
  checkRasterSize(width, height);
  const frames = dataSet.intString('x00280008') ?? 1;
  if (!Number.isInteger(frames) || frames < 1 || frames > maxFrames) throw new Error('Invalid DICOM layer count');
  const index = layer ?? Math.floor(frames / 2);
  if (!Number.isInteger(index) || index < 0 || index >= frames) throw new Error('DICOM layer number is out of range');

  const photometric = dataSet.string('x00280004') ?? '';
  const channels = dataSet.uint16('x00280002');
  if (channels !== 1 && channels !== 3) throw new Error('Unsupported DICOM component count');
  const color = channels === 3;
  if (!(color ? ['RGB', 'YBR_FULL', 'YBR_FULL_422'] : ['MONOCHROME1', 'MONOCHROME2']).includes(photometric)) {
    throw new Error('Unsupported DICOM photometric interpretation');
  }
  const bitsAllocated = dataSet.uint16('x00280100') ?? 0;
  const bitsStored = dataSet.uint16('x00280101') ?? 0;
  const highBit = dataSet.uint16('x00280102') ?? -1;
  const representation = dataSet.uint16('x00280103') ?? 0;
  const planar = dataSet.uint16('x00280006') ?? 0;
  if (![8, 16].includes(bitsAllocated) || bitsStored < 1 || bitsStored > bitsAllocated
      || highBit < bitsStored - 1 || highBit >= bitsAllocated || representation > 1 || planar > 1
      || color && (bitsAllocated !== 8 || bitsStored !== 8 || representation !== 0)) {
    throw new Error('Unsupported DICOM pixel layout');
  }
  const pixels = dataSet.elements.x7fe00010;
  if (!pixels) throw new Error('DICOM has no pixel data');
  const image: Image = {
    width, height, channels, photometric, signed: representation === 1,
    bitsAllocated, bitsStored, highBit,
  };
  const count = width * height;
  const unpack = monochromeBits(image);
  const nativeSubsampled = nativeSyntaxes.has(syntax) && photometric === 'YBR_FULL_422';
  if (nativeSubsampled && (planar !== 0 || width % 2 !== 0)) throw new Error('Unsupported subsampled DICOM layout');
  const stride = count * (nativeSubsampled ? 2 : channels * bitsAllocated / 8);
  const source = frameBytes(dataSet, pixels, syntax, frames, index, stride);

  let data: Uint8Array;
  if (syntax === jpegBaseline) {
    if (bitsAllocated !== 8 || bitsStored !== 8 || image.signed) throw new Error('Invalid baseline JPEG DICOM sample format');
    const jpeg = decodeJpeg(source, {
      useTArray: true, formatAsRGBA: false, colorTransform: photometric.startsWith('YBR'),
      maxResolutionInMP: MAX_RASTER_PIXELS / 1_000_000, maxMemoryUsageInMB: 64, tolerantDecoding: false,
    });
    if (jpeg.width !== width || jpeg.height !== height || jpeg.data.length !== count * 3) {
      throw new Error('JPEG dimensions differ from DICOM attributes');
    }
    data = color ? jpeg.data : renderMonochrome(dataSet, image, index, i => jpeg.data[i * 3]);
  } else if (syntax === rleSyntax) {
    if (photometric === 'YBR_FULL_422') throw new Error('Unsupported subsampled DICOM RLE');
    const planes = unpackRle(source, channels * bitsAllocated / 8, count);
    data = color ? renderColor(image, (pixel, component) => planes[component][pixel])
      : renderMonochrome(dataSet, image, index, i => unpack(bitsAllocated === 8 ? planes[0][i] : planes[0][i] * 256 + planes[1][i]));
  } else if (nativeSubsampled) {
    data = renderColor(image, (pixel, component) => {
      const pair = (pixel >> 1) * 4;
      return source[pair + (component === 0 ? pixel % 2 : component + 1)];
    });
  } else if (color) {
    data = renderColor(image, (pixel, component) => source[planar === 0 ? pixel * 3 + component : component * count + pixel]);
  } else {
    const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
    data = renderMonochrome(dataSet, image, index, i => unpack(bitsAllocated === 8 ? source[i] : view.getUint16(i * 2, syntax !== explicitBigEndian)));
  }
  return { width, height, channels, data };
}

function resizeLayer(source: Raster, options: Options): Raster {
  const { width, height } = rasterSize(source.width, source.height, options);
  if (width === source.width && height === source.height) return source;
  const data = new Uint8Array(width * height * source.channels);
  for (let y = 0; y < height; y++) {
    const fromY = Math.min(source.height - 1, Math.floor((y + 0.5) * source.height / height));
    for (let x = 0; x < width; x++) {
      const fromX = Math.min(source.width - 1, Math.floor((x + 0.5) * source.width / width));
      const original = (fromY * source.width + fromX) * source.channels;
      const destination = (y * width + x) * source.channels;
      for (let channel = 0; channel < source.channels; channel++) data[destination + channel] = source.data[original + channel];
    }
  }
  return { width, height, channels: source.channels, data };
}

export function renderDicomLayer(bytes: Uint8Array, options: Options) {
  return encodeRaster(resizeLayer(decodeLayer(bytes, options.layer), options), options.encoding);
}
