import { encode as encodePng, hasPngSignature } from 'fast-png';
import { PDFDocument } from 'pdf-lib';
import { decode as decodeTiff, type TiffIfd } from 'tiff';

export const TIFF_MEDIA_TYPE = 'image/tiff';
export const normalizedImagePdfTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const pixelLimit = 8 * 1024 * 1024;
const pageLimit = 64;
const maxPdfPageSize = 14400;

export function hasTiffSignature(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 8 && (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 42 && bytes[3] === 0)
    || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && bytes[3] === 42)
  );
}

function invalidTiff(): never {
  throw new Error('Invalid or unsupported TIFF image');
}

function checkDirectories(bytes: Uint8Array<ArrayBuffer>): number {
  if (!hasTiffSignature(bytes)) invalidTiff();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const littleEndian = bytes[0] === 0x49;
  const typeWidths = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
  const seen = new Set<number>();
  let offset = view.getUint32(4, littleEndian);
  while (offset !== 0) {
    if (seen.size >= pageLimit || seen.has(offset) || offset < 8 || offset + 2 > view.byteLength) invalidTiff();
    seen.add(offset);
    const entryCount = view.getUint16(offset, littleEndian);
    const end = offset + 2 + entryCount * 12;
    if (entryCount > 256 || end + 4 > view.byteLength) invalidTiff();
    const tags = new Set<number>();
    for (let cursor = offset + 2; cursor < end; cursor += 12) {
      const tag = view.getUint16(cursor, littleEndian);
      const width = typeWidths[view.getUint16(cursor + 2, littleEndian)];
      const count = view.getUint32(cursor + 4, littleEndian);
      // This decoder follows these pointers recursively even in metadata-only mode.
      if (tag === 0x8769 || tag === 0x8825 || tags.has(tag) || !width || count === 0) invalidTiff();
      tags.add(tag);
      const size = width * count;
      if (size > 64 * 1024) invalidTiff();
      if (size > 4 && view.getUint32(cursor + 8, littleEndian) + size > view.byteLength) invalidTiff();
    }
    offset = view.getUint32(end, littleEndian);
  }
  if (seen.size === 0) invalidTiff();
  return seen.size;
}

async function checkDeflate(bytes: Uint8Array<ArrayBuffer>, expected: number) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > expected) invalidTiff();
    }
    if (size !== expected) invalidTiff();
  } finally {
    await reader.cancel();
  }
}

async function checkStrips(bytes: Uint8Array<ArrayBuffer>, page: TiffIfd) {
  const { width, height, bitsPerSample, samplesPerPixel, compression, rowsPerStrip, stripOffsets, stripByteCounts } = page;
  const grayscale = page.type === 0 || page.type === 1;
  const channels = grayscale ? 1 : 3;
  const sampleBits = page.fields.get(258);
  if ((!grayscale && page.type !== 2) || page.tiled || page.planarConfiguration !== 1
      || page.fillOrder !== 1 || page.sampleFormat !== 1
      || (bitsPerSample !== 8 && !(bitsPerSample === 1 && samplesPerPixel === 1))
      || (samplesPerPixel !== channels && !(page.type !== 0 && page.alpha && samplesPerPixel === channels + 1))
      || (typeof sampleBits !== 'number' && Array.from(sampleBits ?? []).some(bit => bit !== bitsPerSample))
      || ![1, 8, 32946].includes(compression) || !Number.isInteger(rowsPerStrip) || rowsPerStrip < 1) invalidTiff();

  const count = Math.ceil(height / rowsPerStrip);
  const rowBytes = Math.ceil(width * samplesPerPixel * bitsPerSample / 8);
  if (stripOffsets?.length !== count || stripByteCounts?.length !== count) invalidTiff();
  let compressedSize = 0;
  for (let strip = 0; strip < count; strip++) {
    const offset = stripOffsets[strip];
    const size = stripByteCounts[strip];
    const expanded = rowBytes * Math.min(rowsPerStrip, height - strip * rowsPerStrip);
    compressedSize += size;
    if (!Number.isInteger(offset) || !Number.isInteger(size)
        || offset < 8 || size < 1 || offset + size > bytes.byteLength || compressedSize > bytes.byteLength) invalidTiff();
    if (compression === 1) {
      if (size < expanded) invalidTiff();
    } else {
      await checkDeflate(bytes.subarray(offset, offset + size), expanded);
    }
  }
}

function pageSize(pixels: number, resolution?: number, unit?: number): number {
  const points = resolution && (unit === 2 || unit === 3)
    ? pixels * 72 / (resolution * (unit === 3 ? 2.54 : 1))
    : pixels;
  if (!Number.isFinite(points) || points <= 0 || points > maxPdfPageSize) throw new Error('Image exceeds PDF page dimensions');
  return points;
}

async function addImage(pdf: PDFDocument, bytes: Uint8Array, tiff?: TiffIfd) {
  const image = await pdf.embedPng(bytes);
  const width = pageSize(image.width, tiff?.xResolution, tiff?.resolutionUnit);
  const height = pageSize(image.height, tiff?.yResolution, tiff?.resolutionUnit);
  pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
}

async function validateTiff(bytes: Uint8Array<ArrayBuffer>, single = false) {
  const pageCount = checkDirectories(bytes);
  if (single && pageCount !== 1) invalidTiff();
  const metadata = decodeTiff(bytes, { ignoreImageData: true });
  if (metadata.length !== pageCount) invalidTiff();
  let pixels = 0;
  for (const page of metadata) {
    const { width, height } = page;
    pixels += width * height;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || pixels > pixelLimit) invalidTiff();
    await checkStrips(bytes, page);
  }
}

export async function decodeMapImage(bytes: Uint8Array<ArrayBuffer>) {
  await validateTiff(bytes, true);
  const [page] = decodeTiff(bytes);
  if (!page || page.type === 0 || page.bitsPerSample !== 8 || !(page.data instanceof Uint8Array)
      || page.data.length !== page.width * page.height * page.samplesPerPixel) invalidTiff();
  return page;
}

async function addTiff(pdf: PDFDocument, bytes: Uint8Array<ArrayBuffer>) {
  await validateTiff(bytes);
  for (const page of decodeTiff(bytes)) {
    if (!(page.data instanceof Uint8Array) || page.data.length !== page.width * page.height * page.samplesPerPixel) invalidTiff();
    if (page.bitsPerSample === 1) {
      for (let index = 0; index < page.data.length; index++) page.data[index] *= 255;
    }
    const png = encodePng({ width: page.width, height: page.height, channels: page.samplesPerPixel, data: page.data });
    await addImage(pdf, png, page);
  }
}

export async function imageToPdf(
  bytes: Uint8Array<ArrayBuffer>, format: string, outputLimit: number,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  if (format === TIFF_MEDIA_TYPE) {
    await addTiff(pdf, bytes);
  } else {
    if (bytes.byteLength < 33 || !hasPngSignature(bytes)) throw new Error('Incomplete PNG header');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    if (width === 0 || height === 0 || width * height > pixelLimit) throw new Error('PNG exceeds the PDF pixel limit');
    await addImage(pdf, bytes);
  }
  const result = await pdf.save({ addDefaultPage: false });
  if (result.byteLength > outputLimit) throw new Error('PDF exceeded the result limit');
  return result;
}
