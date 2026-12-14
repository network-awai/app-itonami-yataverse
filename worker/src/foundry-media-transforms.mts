import { base64url } from 'jose';
import { sealedR2 } from './foundry-r2-envelope.mts';
import { PDFDocument } from 'pdf-lib';
import { isMediaType, type PublicMediaItem } from '../../src/osdk/media-references.mts';
import { requireStreamingQueryPreview } from '../../src/osdk/streaming-query.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { audioWaveform, encodeDecodedAudio, isAudioType, transformAudio, WAV_CHANNEL_LIMIT, WAV_RATE_LIMIT,
  type AudioEncoding, type AudioOperation } from './foundry-media-audio.mts';
import { extractContainerAudio, isVideoContainerType, TS_MEDIA_TYPE } from './foundry-media-containers.mts';
import { DICOM_MEDIA_TYPE, renderDicomLayer } from './foundry-media-dicom.mts';
import { attachmentMediaType, emailBody, EML_MEDIA_TYPE, parseEml, type EmailBodyFormat } from './foundry-media-email.mts';
import { imageToPdf, normalizedImagePdfTypes, TIFF_MEDIA_TYPE } from './foundry-media-image-pdf.mts';
import { MP3_MEDIA_TYPE } from './foundry-media-mp3.mts';
import { isOcrLanguage, ocrPng, pdfOcrDpi, type OcrLanguage, type OcrSettings } from './foundry-media-ocr.mts';
import { extractPdfText, pdfPageDimensions, renderPdfPage, type PdfPageRender, type PdfTextSettings } from './foundry-media-pdf.mts';
import { sheetJson, spreadsheetFormat } from './foundry-media-spreadsheet.mts';
import { decodePngRaster, encodeRaster, type Raster } from './foundry-media-raster.mts';
import { adjustImageTone, type ImageTone } from './foundry-media-tone.mts';
import { convertVideoContainer, isVideoContainerFormat, type VideoChunk, type VideoContainerFormat }
  from './foundry-media-video-container.mts';
import { detectVideoScenes, extractVideoFrame, sceneThresholds, type VideoSceneSensitivity } from './foundry-media-video.mts';
import { workerMediaTransformJobs, type MediaTransformJobStorage } from './foundry-media-transform-jobs.mts';

export const MEDIA_TRANSFORM_SCOPE = 'api:mediasets-transform';
const transformPath = /^\/api\/v2\/mediasets\/([^/]+)\/items\/([^/]+)\/(?:transform|transformationJobs\/([^/]+)(?:\/(result))?)$/;
const previewOnly = new Set(['preview']);
const inputLimit = 20_000_000;
const outputLimit = 4 * 1024 * 1024;
const cropPixelLimit = 4 * 1024 * 1024;
const jobIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const mediaFormats = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;
const angles = { DEGREE_90: 90, DEGREE_180: 180, DEGREE_270: 270 } as const;
type ImageFormat = typeof mediaFormats[keyof typeof mediaFormats];
type ImageBindingTransform = {
  width?: number;
  height?: number;
  fit?: 'contain' | 'squeeze';
  rotate?: typeof angles[keyof typeof angles];
};
type Crop = { kind: 'crop'; xOffset: number; yOffset: number; width: number; height: number };
type ImageOperation = ImageBindingTransform | Crop | ImageTone;
type ImagePlan = { kind: 'image'; contentType: FrameImageOptions['contentType']; operations: ImageOperation[] };
type PdfPlan = { kind: 'pdf'; start: number; end: number; strictEnd: boolean };
type PdfImagePlan = { kind: 'pdfImage'; contentType: ImageFormat; page: PdfPageRender };
type PdfTextPlan = ({ kind: 'pdfText' } & PdfTextSettings) | { kind: 'pdfPageDimensions' };
type PdfOcrPlan = { kind: 'pdfOcr'; pageNumber: number } & OcrSettings;
type ImageOcrPlan = { kind: 'imageOcr' } & OcrSettings;
type EmailPlan = { kind: 'emailBody'; format: EmailBodyFormat } | { kind: 'emailAttachment'; index: number; mimeType: string };
type SpreadsheetPlan = { kind: 'spreadsheet'; sheetName: string };
type ImagePdfPlan = { kind: 'imagePdf' };
type WaveformPlan = { kind: 'audioWaveform'; peaksPerSecond: number };
type VideoContainerPlan = { kind: 'videoContainer'; encoding: VideoContainerFormat; chunk?: VideoChunk };
type VideoAudioPlan = { kind: 'videoAudio'; encoding: AudioEncoding };
type FrameImageOptions = { contentType: ImageFormat | typeof TIFF_MEDIA_TYPE; width?: number; height?: number };
type VideoImagePlan = FrameImageOptions & { kind: 'videoImage'; timestamp: number };
type DicomImagePlan = FrameImageOptions & { kind: 'dicomImage'; layer?: number };
type VideoScenePlan =
  | { kind: 'videoSceneTimestamps'; sensitivity: VideoSceneSensitivity }
  | { kind: 'videoSceneArchive'; sensitivity: VideoSceneSensitivity; contentType: FrameImageOptions['contentType'] };
type TransformPlan = VideoContainerPlan | VideoScenePlan | DicomImagePlan | VideoImagePlan | VideoAudioPlan | AudioOperation | WaveformPlan | ImagePdfPlan | ImagePlan | PdfPlan | PdfImagePlan | PdfTextPlan | PdfOcrPlan | ImageOcrPlan | EmailPlan | SpreadsheetPlan;
type ImageHandle = {
  transform(operation: ImageBindingTransform): ImageHandle;
  output(options: { format: ImageFormat }): Promise<{ response(): Response }>;
};
type Images = { input(source: ReadableStream<Uint8Array>): ImageHandle };
type Reader = { ontologyRid: string; subject: string; clientId?: string };
type MediaJob = {
  reader: Reader;
  tokenRequired?: boolean;
  source: { mediaSetRid: string; mediaItemRid: string; digest: string };
  result?: { contentType: string; data: string };
};
type Route = { item: string[]; jobId?: string; result: boolean };
type ReadBody = (body: Request | Response, cap: number) => Promise<Uint8Array<ArrayBuffer> | null>;

const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'MediaTransformationUnavailable');
const invalid = (parameter: string) => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidArgument', { parameter });
const unsupported = () => new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedMediaTransformation');

export function mediaTransformRoute(path: string): Route | undefined {
  const match = transformPath.exec(path);
  if (match) return { item: [match[1], match[2]], jobId: match[3], result: match[4] === 'result' };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function dimension(value: unknown, parameter = 'transformation.operations'): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 8192) throw invalid(parameter);
  return value;
}

function imageOperation(value: unknown): ImageOperation {
  if (!record(value)) throw invalid('transformation.operations');
  const { type, width, height, angle, autoOrient } = value;
  if (type === 'rotate') {
    if (typeof angle !== 'string' || !Object.hasOwn(angles, angle)) throw invalid('transformation.operations.angle');
    return { rotate: angles[angle as keyof typeof angles] };
  }
  if (type === 'crop') {
    return {
      kind: 'crop',
      xOffset: nonnegativeInt32(value.xOffset, 'transformation.operations.xOffset'),
      yOffset: nonnegativeInt32(value.yOffset, 'transformation.operations.yOffset'),
      width: dimension(width),
      height: dimension(height),
    };
  }
  if (type === 'grayscale') return { kind: type };
  if (type === 'contrast') {
    const contrast = value.contrastType;
    if (!record(contrast)) throw invalid('transformation.operations.contrastType');
    if (contrast.type === 'equalize') return { kind: 'equalize' };
    if (contrast.type === 'binarize') {
      const { threshold } = contrast;
      if (threshold === undefined) return { kind: 'binarize' };
      const parameter = 'transformation.operations.contrastType.threshold';
      const level = nonnegativeInt32(threshold, parameter);
      if (level > 255) throw invalid(parameter);
      return { kind: 'binarize', threshold: level };
    }
    if (contrast.type === 'rayleigh') {
      const { sigma } = contrast;
      if (typeof sigma !== 'number' || !Number.isFinite(sigma) || sigma <= 0 || sigma > 1) {
        throw invalid('transformation.operations.contrastType.sigma');
      }
      return { kind: 'rayleigh', sigma };
    }
    throw unsupported();
  }
  if (type === 'resizeToFitBoundingBox') {
    return { width: dimension(width), height: dimension(height), fit: 'contain' };
  }
  if (type === 'resize') {
    if (autoOrient !== undefined) throw unsupported();
    if (width === undefined && height === undefined) throw invalid('transformation.operations');
    return {
      ...(width === undefined ? {} : { width: dimension(width) }),
      ...(height === undefined ? {} : { height: dimension(height) }),
      fit: width !== undefined && height !== undefined ? 'squeeze' : 'contain',
    };
  }
  throw unsupported();
}

function nonnegativeInt32(value: unknown, parameter: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 0x7fffffff) {
    throw invalid(parameter);
  }
  return value;
}

function pdfOperation(encoding: unknown, operation: unknown): PdfPlan {
  if (!record(encoding) || encoding.type !== 'pdf' || !record(operation) || operation.type !== 'slicePdfRange') {
    throw unsupported();
  }
  const start = nonnegativeInt32(operation.startPageInclusive, 'transformation.operation.startPageInclusive');
  const end = nonnegativeInt32(operation.endPageExclusive, 'transformation.operation.endPageExclusive');
  if (end <= start) throw invalid('transformation.operation.endPageExclusive');
  const strictEnd = operation.strictlyEnforceEndPage;
  if (strictEnd !== undefined && typeof strictEnd !== 'boolean') {
    throw invalid('transformation.operation.strictlyEnforceEndPage');
  }
  return { kind: 'pdf', start, end, strictEnd: strictEnd ?? false };
}

function imageFormat(encoding: unknown): ImageFormat {
  if (!record(encoding) || typeof encoding.type !== 'string' || !Object.hasOwn(mediaFormats, encoding.type)) {
    throw unsupported();
  }
  return mediaFormats[encoding.type as keyof typeof mediaFormats];
}

function pdfImageOperation(encoding: unknown, operation: unknown): PdfImagePlan {
  if (!record(operation) || (operation.type !== 'renderPage' && operation.type !== 'renderPageToFitBoundingBox')) {
    throw unsupported();
  }
  const fit = operation.type === 'renderPageToFitBoundingBox';
  const pageNumber = operation.pageNumber === undefined ? 0
    : nonnegativeInt32(operation.pageNumber, 'transformation.operation.pageNumber');
  const width = operation.width === undefined && !fit ? undefined : dimension(operation.width, 'transformation.operation.width');
  const height = operation.height === undefined && !fit ? undefined : dimension(operation.height, 'transformation.operation.height');
  return { kind: 'pdfImage', contentType: imageFormat(encoding), page: { pageNumber, width, height, fit } };
}

function frameImageContentType(encoding: unknown): FrameImageOptions['contentType'] {
  return record(encoding) && encoding.type === 'tiff' ? TIFF_MEDIA_TYPE : imageFormat(encoding);
}

function frameImageOptions(encoding: unknown, operation: Record<string, unknown>): FrameImageOptions {
  return {
    contentType: frameImageContentType(encoding),
    width: operation.width === undefined ? undefined : dimension(operation.width, 'transformation.operation.width'),
    height: operation.height === undefined ? undefined : dimension(operation.height, 'transformation.operation.height'),
  };
}

function videoContainerOperation(encoding: unknown, operation: unknown): VideoContainerPlan {
  if (!record(encoding) || !isVideoContainerFormat(encoding.type) || !record(operation)) throw unsupported();
  if (operation.type === 'transcode') return { kind: 'videoContainer', encoding: encoding.type };
  if (operation.type !== 'chunk') throw unsupported();
  const chunk = {
    index: nonnegativeInt32(operation.chunkIndex, 'transformation.operation.chunkIndex'),
    milliseconds: positiveAudioInteger(operation.chunkDurationMilliseconds, 0x7fffffff,
      'transformation.operation.chunkDurationMilliseconds'),
  };
  return { kind: 'videoContainer', encoding: encoding.type, chunk };
}

function videoImageOperation(encoding: unknown, operation: unknown): VideoImagePlan {
  if (!record(operation) || (operation.type !== 'extractFirstFrame' && operation.type !== 'extractFramesAtTimestamps')) {
    throw unsupported();
  }
  const timestamp = operation.type === 'extractFirstFrame' ? 0 : operation.timestamp;
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp < 0) {
    throw invalid('transformation.operation.timestamp');
  }
  return { kind: 'videoImage', timestamp, ...frameImageOptions(encoding, operation) };
}

function videoSceneOperation(type: 'videoToText' | 'videoToArchive', encoding: unknown, operation: unknown): VideoScenePlan {
  if (!record(operation) || operation.type !== (type === 'videoToText' ? 'getTimestampsForSceneFrames' : 'extractSceneFrames')) {
    throw unsupported();
  }
  const { sceneScore = 'STANDARD' } = operation;
  if (typeof sceneScore !== 'string' || !Object.hasOwn(sceneThresholds, sceneScore)) {
    throw invalid('transformation.operation.sceneScore');
  }
  const sensitivity = sceneScore as VideoSceneSensitivity;
  if (type === 'videoToText') return { kind: 'videoSceneTimestamps', sensitivity };
  if (!record(encoding) || encoding.type !== 'tar') throw unsupported();
  return { kind: 'videoSceneArchive', sensitivity, contentType: frameImageContentType(operation.encoding) };
}

function dicomImageOperation(encoding: unknown, operation: unknown): DicomImagePlan {
  if (!record(operation) || operation.type !== 'renderImageLayer') throw unsupported();
  const layer = operation.layerNumber === undefined ? undefined
    : nonnegativeInt32(operation.layerNumber, 'transformation.operation.layerNumber');
  return { kind: 'dicomImage', layer, ...frameImageOptions(encoding, operation) };
}

function ocrLanguages(languages: unknown[]): OcrLanguage[] {
  return languages.map(language => {
    if (!record(language) || language.type !== 'language' || !isOcrLanguage(language.language)) throw unsupported();
    return language.language;
  });
}

function ocrSettings(parameters: unknown): OcrSettings {
  if (!record(parameters) || !record(parameters.outputFormat) || !Array.isArray(parameters.languages)) {
    throw invalid('transformation.operation.parameters');
  }
  const { type } = parameters.outputFormat;
  if (type !== 'text' && type !== 'hocr') throw unsupported();
  return { format: type, languages: ocrLanguages(parameters.languages) };
}

function imageTextOperation(operation: unknown): ImageOcrPlan {
  if (!record(operation) || operation.type !== 'ocr') throw unsupported();
  return { kind: 'imageOcr', ...ocrSettings(operation.parameters) };
}

function pdfTextOperation(operation: unknown): PdfTextPlan | PdfOcrPlan {
  if (!record(operation)) throw invalid('transformation.operation');
  if (operation.type === 'getPdfPageDimensions') return { kind: 'pdfPageDimensions' };
  if (operation.type === 'ocrOnPage') {
    const pageNumber = nonnegativeInt32(operation.pageNumber, 'transformation.operation.pageNumber');
    return { kind: 'pdfOcr', pageNumber, ...ocrSettings(operation.parameters) };
  }
  if (operation.type !== 'extractTextV2') throw unsupported();
  const { config, pageRange } = operation;
  if (!record(config) || !Array.isArray(config.languages)) throw invalid('transformation.operation.config');
  const mode = config.mode === undefined ? 'AUTO' : config.mode;
  if (mode !== 'ELECTRONIC' && mode !== 'SCAN' && mode !== 'AUTO') throw unsupported();
  if (config.format !== undefined && config.format !== 'TEXT') throw unsupported();
  const languages = mode === 'ELECTRONIC' ? [] : ocrLanguages(config.languages);
  if (pageRange === undefined) return { kind: 'pdfText', range: { start: 0 }, mode, languages };
  if (!record(pageRange)) throw invalid('transformation.operation.pageRange');
  const start = pageRange.startPageInclusive === undefined ? 0
    : nonnegativeInt32(pageRange.startPageInclusive, 'transformation.operation.pageRange.startPageInclusive');
  const end = pageRange.endPageExclusive === undefined ? undefined
    : nonnegativeInt32(pageRange.endPageExclusive, 'transformation.operation.pageRange.endPageExclusive');
  if (end !== undefined && end < start) throw invalid('transformation.operation.pageRange.endPageExclusive');
  return { kind: 'pdfText', range: { start, end }, mode, languages };
}

function emailOperation(type: 'emailToText' | 'emailToAttachment', operation: unknown): EmailPlan {
  if (!record(operation)) throw invalid('transformation.operation');
  if (type === 'emailToText' && operation.type === 'getEmailBody') {
    const { outputFormat } = operation;
    if (outputFormat !== 'HTML' && outputFormat !== 'TEXT') throw invalid('transformation.operation.outputFormat');
    return { kind: 'emailBody', format: outputFormat };
  }
  if (type === 'emailToAttachment' && operation.type === 'getEmailAttachment') {
    if (!isMediaType(operation.mimeType)) throw invalid('transformation.operation.mimeType');
    return {
      kind: 'emailAttachment', mimeType: operation.mimeType.toLowerCase(),
      index: nonnegativeInt32(operation.attachmentIndex, 'transformation.operation.attachmentIndex'),
    };
  }
  throw unsupported();
}

function spreadsheetOperation(operation: unknown): SpreadsheetPlan {
  if (!record(operation) || operation.type !== 'convertSheetToJson') throw unsupported();
  if (typeof operation.sheetName !== 'string' || operation.sheetName.length === 0) {
    throw invalid('transformation.operation.sheetName');
  }
  return { kind: 'spreadsheet', sheetName: operation.sheetName };
}

function audioEncoding(value: unknown, parameter: string): AudioEncoding {
  if (!record(value)) throw unsupported();
  if (value.type === 'mp3' || value.type === 'ts') return { type: value.type };
  if (value.type !== 'wav') throw unsupported();
  const sampleRate = value.sampleRate === undefined ? undefined
    : positiveAudioInteger(value.sampleRate, WAV_RATE_LIMIT, parameter + '.sampleRate');
  const layout = value.audioChannelLayout;
  if (layout === undefined) return { type: 'wav', sampleRate };
  if (!record(layout) || layout.type !== 'numberOfChannels') throw unsupported();
  return { type: 'wav', sampleRate, channels: positiveAudioInteger(
    layout.numberOfChannels, WAV_CHANNEL_LIMIT, parameter + '.audioChannelLayout.numberOfChannels',
  ) };
}

function positiveAudioInteger(value: unknown, limit: number, parameter: string) {
  const number = nonnegativeInt32(value, parameter);
  if (number === 0 || number > limit) throw invalid(parameter);
  return number;
}

function audioOperation(type: 'audio' | 'audioToText', operation: unknown): AudioOperation | WaveformPlan {
  if (!record(operation)) throw invalid('transformation.operation');
  if (type === 'audioToText') {
    if (operation.type !== 'waveform') throw unsupported();
    return { kind: 'audioWaveform', peaksPerSecond: positiveAudioInteger(
      operation.peaksPerSecond, 1000, 'transformation.operation.peaksPerSecond',
    ) };
  }
  if (operation.type !== 'channel' && operation.type !== 'chunk' && operation.type !== 'convert') throw unsupported();
  const encoding = audioEncoding(operation.encodeFormat, 'transformation.operation.encodeFormat');
  if (operation.type === 'convert') return { kind: 'audioConvert', encoding };
  if (operation.type === 'channel') return { kind: 'audioChannel', encoding,
    index: nonnegativeInt32(operation.channel, 'transformation.operation.channel') };
  return { kind: 'audioChunk', encoding,
    index: nonnegativeInt32(operation.chunkIndex, 'transformation.operation.chunkIndex'),
    milliseconds: positiveAudioInteger(operation.chunkDurationMilliseconds, 0x7fffffff, 'transformation.operation.chunkDurationMilliseconds'),
  };
}

async function transformRequest(request: Request, readBody: ReadBody): Promise<TransformPlan> {
  const bytes = await readBody(request, 64 * 1024);
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw invalid('body'); }
  if (!record(value) || !record(value.transformation)) throw invalid('transformation');
  const { type, encoding, operations, operation } = value.transformation;
  if (type === 'audio' || type === 'audioToText') return audioOperation(type, operation);
  if (type === 'dicomToImage') return dicomImageOperation(encoding, operation);
  if (type === 'video') return videoContainerOperation(encoding, operation);
  if (type === 'videoToImage') return videoImageOperation(encoding, operation);
  if (type === 'videoToText' || type === 'videoToArchive') return videoSceneOperation(type, encoding, operation);
  if (type === 'videoToAudio') {
    if (!record(operation) || operation.type !== 'extractAudio') throw unsupported();
    return { kind: 'videoAudio', encoding: audioEncoding(encoding, 'transformation.encoding') };
  }
  if (type === 'imageToDocument') {
    if (!record(operation) || operation.type !== 'createPdf') throw unsupported();
    return { kind: 'imagePdf' };
  }
  if (type === 'documentToDocument') return pdfOperation(encoding, value.transformation.operation);
  if (type === 'documentToImage') return pdfImageOperation(encoding, value.transformation.operation);
  if (type === 'documentToText') return pdfTextOperation(value.transformation.operation);
  if (type === 'imageToText') return imageTextOperation(value.transformation.operation);
  if (type === 'emailToText' || type === 'emailToAttachment') return emailOperation(type, value.transformation.operation);
  if (type === 'spreadsheetToText') return spreadsheetOperation(value.transformation.operation);
  if (type !== 'image') throw unsupported();
  const contentType = frameImageContentType(encoding);
  if (!Array.isArray(operations) || operations.length > 16) throw invalid('transformation.operations');
  return { kind: 'image', contentType, operations: operations.map(imageOperation) };
}

async function fingerprint(item: PublicMediaItem) {
  return {
    mediaSetRid: item.mediaSetRid, mediaItemRid: item.mediaItemRid,
    digest: base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', item.bytes))),
  };
}

function status(job: MediaJob) {
  return job.result ? 'SUCCESSFUL' : 'FAILED';
}

function notFound(id: string) {
  return new StoreError(404, 'NOT_FOUND', 'TransformationJobNotFound', { transformationJobId: id });
}

function sameOwner(left: Reader, right: Reader) {
  return left.ontologyRid === right.ontologyRid && left.subject === right.subject && left.clientId === right.clientId;
}

function cropRaster(source: Raster, crop: Crop): Raster {
  const { width, height, channels, data } = source;
  if (crop.xOffset + crop.width > width || crop.yOffset + crop.height > height) {
    throw new RangeError('Crop lies outside the image');
  }
  const rowSize = crop.width * channels;
  const sampleCount = rowSize * crop.height;
  const cropped = data instanceof Uint16Array ? new Uint16Array(sampleCount) : new Uint8Array(sampleCount);
  for (let row = 0; row < crop.height; row++) {
    const start = ((crop.yOffset + row) * width + crop.xOffset) * channels;
    cropped.set(data.subarray(start, start + rowSize), row * rowSize);
  }
  return { width: crop.width, height: crop.height, channels, data: cropped };
}

async function runImages(
  data: Uint8Array<ArrayBuffer>, images: Images, format: ImageFormat, readBody: ReadBody, operation?: ImageBindingTransform,
): Promise<Uint8Array<ArrayBuffer>> {
  const pipeline = images.input(new Blob([data]).stream());
  const response = (await (operation ? pipeline.transform(operation) : pipeline).output({ format })).response();
  if (!response.ok || response.headers.get('content-type') !== format) {
    await response.body?.cancel();
    throw new Error('Image transform did not produce the expected output');
  }
  const bytes = await readBody(response, outputLimit);
  if (!bytes?.byteLength) throw new Error('Image transform exceeded the result limit or produced no data');
  return bytes;
}

function isThumbnail(bytes: Uint8Array) {
  if (bytes.length < 30) return false;
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (header.getUint32(0) !== 0x52494646 || header.getUint32(8) !== 0x57454250
      || header.getUint32(4, true) + 8 !== bytes.length) return false;
  switch (header.getUint32(12)) {
    case 0x56503820: return (header.getUint16(26, true) & 0x3fff) === 200; // VP8
    case 0x5650384c: return bytes[20] === 0x2f && (header.getUint16(21, true) & 0x3fff) === 199; // VP8L
    case 0x56503858: return bytes[26] === 0 && header.getUint16(24, true) === 199; // VP8X
    default: return false;
  }
}

// Both routes resolve the source and its grant afresh before opening the derivative.
export async function serveMediaThumbnail(
  operation: string, item: PublicMediaItem, reader: Reader, readBody: ReadBody,
  bucket: Parameters<typeof sealedR2>[0], key: string | undefined, images: Images | undefined,
  charge?: (bytes?: number) => Promise<void>,
) {
  const store = sealedR2<{ data: string }>(bucket, key, {
    prefix: 'media/thumbnails/', type: 'media-thumbnail-v1', limit: 6 * 1024 * 1024,
    unavailable: 'MediaTransformationUnavailable', tooLarge: 'MediaTransformationTooLarge',
  });
  const binding = [reader.ontologyRid, reader.subject, reader.clientId, await fingerprint(item),
    item.viewRid, item.mediaSetViewRids, item.mediaType];
  const id = base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(JSON.stringify(binding)))));
  const saved = await store.get(id);
  const headers = { 'cache-control': 'private, no-store' };
  if (operation.endsWith('/retrieve')) {
    if (!saved) throw new StoreError(404, 'NOT_FOUND', 'TransformationNotFound');
    const bytes = Uint8Array.from(base64url.decode(saved.value.data));
    if (!isThumbnail(bytes)) throw unavailable();
    return new Response(bytes, { headers: { ...headers, 'content-type': 'image/webp' } });
  }
  if (!saved) {
    if (!images) throw unavailable();
    await charge?.();
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      if (!item.mediaType.startsWith('image/') || item.bytes.length > inputLimit) throw new Error('Invalid image');
      // The Images binding defaults to scale-down. Smaller images also need a 200px result.
      bytes = await runImages(item.bytes, images, 'image/webp', readBody, { width: 200, fit: 'contain' });
      if (!isThumbnail(bytes)) throw new Error('Unexpected thumbnail dimensions');
    } catch {
      return Response.json({ type: 'failed' }, { headers });
    }
    await charge?.(bytes.length);
    if (!await store.save(id, { data: base64url.encode(bytes) }) && !await store.get(id)) throw unavailable();
  }
  return Response.json({ type: 'successful' }, { headers });
}

const sceneFileExtensions = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', [TIFF_MEDIA_TYPE]: 'tiff',
} as const;
const tarBlockSize = 512;

function sceneTarHeader(filename: string, size: number) {
  const header = new Uint8Array(tarBlockSize);
  const encoder = new TextEncoder();
  const write = (offset: number, value: string) => header.set(encoder.encode(value), offset);
  write(0, filename);
  write(100, '0000644');
  write(108, '0000000');
  write(116, '0000000');
  write(124, size.toString(8).padStart(11, '0'));
  write(136, '00000000000');
  write(148, '        ');
  write(156, '0');
  write(257, 'ustar');
  write(263, '00');
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  write(148, checksum.toString(8).padStart(6, '0'));
  header[154] = 0;
  return header;
}

async function archiveVideoScenes(
  item: PublicMediaItem, plan: Extract<VideoScenePlan, { kind: 'videoSceneArchive' }>,
  images: Images | undefined, readBody: ReadBody,
) {
  const { contentType, sensitivity } = plan;
  const suffix = sceneFileExtensions[contentType];
  const entries: { header: Uint8Array; bytes: Uint8Array }[] = [];
  let size = 2 * tarBlockSize; // End-of-archive blocks.
  await detectVideoScenes(item.bytes, sensitivity, async ({ timestamp }, rasterize) => {
    const raster = await rasterize();
    const encoded = encodeRaster(raster, contentType === TIFF_MEDIA_TYPE ? 'tiff' : 'png');
    const bytes = images && (contentType === 'image/jpeg' || contentType === 'image/webp')
      ? await runImages(encoded, images, contentType, readBody) : encoded;
    size += tarBlockSize + Math.ceil(bytes.byteLength / tarBlockSize) * tarBlockSize;
    if (size > outputLimit) throw new Error('Video scene archive exceeded the result limit');
    const sequence = String(entries.length + 1).padStart(4, '0');
    entries.push({ header: sceneTarHeader('scene-' + sequence + '-' + timestamp.toFixed(6) + '.' + suffix, bytes.byteLength), bytes });
  });
  const archive = new Uint8Array(size);
  let offset = 0;
  for (const { header, bytes } of entries) {
    archive.set(header, offset);
    archive.set(bytes, offset + tarBlockSize);
    offset += tarBlockSize + Math.ceil(bytes.byteLength / tarBlockSize) * tarBlockSize;
  }
  return { contentType: 'application/x-tar', data: base64url.encode(archive) };
}

function needsImageBinding(item: PublicMediaItem, plan: ImagePlan) {
  return item.mediaType !== 'image/png' || plan.contentType === 'image/jpeg' || plan.contentType === 'image/webp'
    || (plan.operations.length === 0 && plan.contentType !== TIFF_MEDIA_TYPE)
    || plan.operations.some(operation => !('kind' in operation));
}

async function transformImage(item: PublicMediaItem, images: Images | undefined, plan: ImagePlan, readBody: ReadBody) {
  let data = item.bytes;
  let format = item.mediaType;
  let raster: Raster | undefined;
  const viaBinding = (bytes: Uint8Array<ArrayBuffer>, type: ImageFormat, operation?: ImageBindingTransform) => {
    if (!images) throw unavailable();
    return runImages(bytes, images, type, readBody, operation);
  };
  for (const [index, operation] of plan.operations.entries()) {
    if ('kind' in operation) {
      if (!raster) {
        if (format !== 'image/png') data = await viaBinding(data, 'image/png');
        raster = await decodePngRaster(data, cropPixelLimit);
      }
      raster = operation.kind === 'crop' ? cropRaster(raster, operation) : adjustImageTone(raster, operation);
    } else {
      if (raster) {
        data = encodeRaster(raster, 'png');
        if (data.byteLength > outputLimit) throw new Error('Intermediate PNG exceeded the result limit');
        raster = undefined;
      }
      const nextFormat = index === plan.operations.length - 1 && plan.contentType !== TIFF_MEDIA_TYPE
        ? plan.contentType : 'image/png';
      data = await viaBinding(data, nextFormat, operation);
      format = nextFormat;
    }
  }
  if (plan.contentType === TIFF_MEDIA_TYPE) {
    if (!raster) {
      if (format !== 'image/png') data = await viaBinding(data, 'image/png');
      raster = await decodePngRaster(data, cropPixelLimit);
    }
    if (raster.data.byteLength > outputLimit) throw new Error('TIFF exceeded the result limit');
    data = encodeRaster(raster, 'tiff');
  } else if (raster) {
    data = encodeRaster(raster, 'png');
    if (data.byteLength > outputLimit) throw new Error('PNG exceeded the result limit');
    if (plan.contentType !== 'image/png') data = await viaBinding(data, plan.contentType);
  } else if (format !== plan.contentType || plan.operations.length === 0) {
    data = await viaBinding(data, plan.contentType);
  }
  if (data.byteLength > outputLimit) throw new Error('Image exceeded the result limit');
  return { contentType: plan.contentType, data: base64url.encode(data) };
}

async function slicePdf(item: PublicMediaItem, plan: PdfPlan): Promise<NonNullable<MediaJob['result']>> {
  const source = await PDFDocument.load(item.bytes, { updateMetadata: false, throwOnInvalidObject: true });
  const pageCount = source.getPageCount();
  const end = Math.min(plan.end, pageCount);
  if (plan.start >= end || (plan.strictEnd && plan.end > pageCount)) {
    throw new RangeError('Page range exceeds the document');
  }

  const result = await PDFDocument.create({ updateMetadata: false });
  const indices = Array.from({ length: end - plan.start }, (_, index) => plan.start + index);
  for (const page of await result.copyPages(source, indices)) result.addPage(page);
  const bytes = await result.save({ addDefaultPage: false });
  if (bytes.byteLength > outputLimit) throw new Error('PDF exceeded the result limit');
  return { contentType: 'application/pdf', data: base64url.encode(bytes) };
}

async function pdfToImage(item: PublicMediaItem, plan: PdfImagePlan, images: Images | undefined, readBody: ReadBody) {
  const png = await renderPdfPage(item.bytes, plan.page);
  const data = images && plan.contentType !== 'image/png'
    ? await runImages(png, images, plan.contentType, readBody)
    : png;
  if (data.byteLength > outputLimit) throw new Error('Rendered page exceeded the result limit');
  return { contentType: plan.contentType, data: base64url.encode(data) };
}

async function pdfToJson(item: PublicMediaItem, plan: PdfTextPlan) {
  const json = plan.kind === 'pdfText'
    ? await extractPdfText(item.bytes, plan, outputLimit)
    : await pdfPageDimensions(item.bytes, outputLimit);
  return { contentType: 'application/json' as const, data: base64url.encode(new TextEncoder().encode(json)) };
}

async function ocrResult(png: Uint8Array<ArrayBuffer>, settings: OcrSettings, page: number, dpi?: number): Promise<NonNullable<MediaJob['result']>> {
  const data = new TextEncoder().encode(await ocrPng(png, settings, page, dpi));
  if (data.byteLength > outputLimit) throw new Error('OCR exceeded the result limit');
  const contentType = settings.format === 'hocr' ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8';
  return { contentType, data: base64url.encode(data) };
}

async function transformEmail(item: PublicMediaItem, plan: EmailPlan): Promise<NonNullable<MediaJob['result']>> {
  const email = await parseEml(item.bytes);
  let contentType: string;
  let bytes: Uint8Array;
  if (plan.kind === 'emailBody') {
    contentType = plan.format === 'HTML' ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8';
    bytes = new TextEncoder().encode(await emailBody(email, plan.format));
  } else {
    const attachment = email.attachments[plan.index];
    if (!attachment || attachmentMediaType(attachment) !== plan.mimeType || typeof attachment.content === 'string') {
      throw new Error('Email attachment did not match the requested index and MIME type');
    }
    contentType = plan.mimeType;
    bytes = attachment.content instanceof Uint8Array ? attachment.content : new Uint8Array(attachment.content);
  }
  if (bytes.byteLength > outputLimit) throw new Error('Email transform exceeded the result limit');
  return { contentType, data: base64url.encode(bytes) };
}

export async function serveMediaTransform(
  route: Route, request: Request, url: URL, item: PublicMediaItem, reader: Reader, readBody: ReadBody,
  openStore: () => MediaTransformJobStorage | null, key: unknown, images: Images | undefined,
  chargeWrite: (bytes?: number) => Promise<void>, authorization: 'full' | 'token' | 'existing',
): Promise<Response> {
  requireStreamingQueryPreview(url, previewOnly);
  const store = workerMediaTransformJobs<MediaJob>(openStore, key, readBody);
  if (route.jobId !== undefined) {
    if (!jobIdPattern.test(route.jobId)) throw notFound(route.jobId);
    const job = await store.get(route.jobId);
    if (!job || !sameOwner(job.reader, reader) || (job.tokenRequired && authorization === 'existing')
        || job.source.mediaSetRid !== item.mediaSetRid
        || job.source.mediaItemRid !== item.mediaItemRid || job.source.digest !== (await fingerprint(item)).digest) {
      throw notFound(route.jobId);
    }
    if (!route.result) return Response.json({ jobId: route.jobId, status: status(job) });
    if (!job.result) throw new StoreError(400, 'INVALID_ARGUMENT', 'TransformationJobNotSuccessful', { transformationJobId: route.jobId });
    const bytes = Uint8Array.from(base64url.decode(job.result.data));
    return new Response(bytes, { headers: {
      'content-type': job.result.contentType, 'content-length': String(bytes.byteLength),
      'content-disposition': 'attachment', 'content-security-policy': 'sandbox', 'x-content-type-options': 'nosniff',
    } });
  }

  await chargeWrite();
  const plan = await transformRequest(request, readBody);
  let run: () => Promise<NonNullable<MediaJob['result']>>;
  if (plan.kind === 'videoImage' || plan.kind === 'dicomImage') {
    const supportedType = plan.kind === 'videoImage' ? isVideoContainerType(item.mediaType)
      : item.mediaType.toLowerCase().split(';', 1)[0].trim() === DICOM_MEDIA_TYPE;
    if (!supportedType) throw unsupported();
    const { contentType } = plan;
    const normalize = contentType === 'image/jpeg' || contentType === 'image/webp';
    if (normalize && !images) throw unavailable();
    run = async () => {
      const encoding = contentType === TIFF_MEDIA_TYPE ? 'tiff' : 'png';
      const extracted = plan.kind === 'videoImage' ? await extractVideoFrame(item.bytes, { ...plan, encoding })
        : renderDicomLayer(item.bytes, { ...plan, encoding });
      const bytes = normalize && images ? await runImages(extracted, images, contentType, readBody) : extracted;
      if (bytes.byteLength > outputLimit) throw new Error('Image frame exceeded the result limit');
      return { contentType: plan.contentType, data: base64url.encode(bytes) };
    };
  } else if (plan.kind === 'videoSceneTimestamps' || plan.kind === 'videoSceneArchive') {
    if (!isVideoContainerType(item.mediaType)) throw unsupported();
    if (plan.kind === 'videoSceneTimestamps') {
      run = async () => {
        const result = await detectVideoScenes(item.bytes, plan.sensitivity);
        const bytes = new TextEncoder().encode(JSON.stringify(result));
        return { contentType: 'application/json', data: base64url.encode(bytes) };
      };
    } else {
      if ((plan.contentType === 'image/jpeg' || plan.contentType === 'image/webp') && !images) throw unavailable();
      run = () => archiveVideoScenes(item, plan, images, readBody);
    }
  } else if (plan.kind === 'videoContainer') {
    if (!isVideoContainerType(item.mediaType)) throw unsupported();
    run = async () => {
      const result = await convertVideoContainer(item.bytes, plan.encoding, outputLimit, plan.chunk);
      return { contentType: result.contentType, data: base64url.encode(result.bytes) };
    };
  } else if (plan.kind === 'videoAudio') {
    if (!isVideoContainerType(item.mediaType)) throw unsupported();
    run = async () => {
      const result = await extractContainerAudio(item.bytes, plan.encoding.type, outputLimit);
      if (result.type !== 'pcm') {
        return { contentType: result.type === 'ts' ? TS_MEDIA_TYPE : MP3_MEDIA_TYPE, data: base64url.encode(result.bytes) };
      }
      const converted = await encodeDecodedAudio(result.audio, { kind: 'audioConvert', encoding: plan.encoding }, outputLimit);
      return { contentType: converted.contentType, data: base64url.encode(converted.bytes) };
    };
  } else if (plan.kind === 'audioConvert' || plan.kind === 'audioChunk' || plan.kind === 'audioChannel' || plan.kind === 'audioWaveform') {
    if (!isAudioType(item.mediaType)) throw unsupported();
    run = async () => {
      if (plan.kind !== 'audioWaveform') {
        const result = await transformAudio(item.bytes, item.mediaType, plan, outputLimit);
        return { contentType: result.contentType, data: base64url.encode(result.bytes) };
      }
      const bytes = new TextEncoder().encode(JSON.stringify(await audioWaveform(item.bytes, item.mediaType, plan.peaksPerSecond)));
      if (bytes.byteLength > outputLimit) throw new Error('Audio waveform exceeded the result limit');
      return { contentType: 'application/json', data: base64url.encode(bytes) };
    };
  } else if (plan.kind === 'spreadsheet') {
    const format = spreadsheetFormat(item.mediaType);
    if (!format) throw unsupported();
    run = async () => {
      const json = await sheetJson(item.bytes, format, plan.sheetName, outputLimit);
      const bytes = new TextEncoder().encode(JSON.stringify(json));
      if (bytes.byteLength > outputLimit) throw new Error('Spreadsheet JSON exceeded the result limit');
      return { contentType: 'application/json', data: base64url.encode(bytes) };
    };
  } else if (plan.kind === 'emailBody' || plan.kind === 'emailAttachment') {
    if (item.mediaType.toLowerCase() !== EML_MEDIA_TYPE) throw unsupported();
    run = () => transformEmail(item, plan);
  } else if (plan.kind === 'imagePdf') {
    const format = item.mediaType.toLowerCase();
    if (format !== TIFF_MEDIA_TYPE && !normalizedImagePdfTypes.has(format)) throw unsupported();
    let source: () => Promise<Uint8Array<ArrayBuffer>>;
    if (format === TIFF_MEDIA_TYPE) {
      source = async () => item.bytes;
    } else {
      if (!images) throw unavailable();
      source = () => runImages(item.bytes, images, 'image/png', readBody);
    }
    run = async () => {
      const pdf = await imageToPdf(await source(), format, outputLimit);
      return { contentType: 'application/pdf', data: base64url.encode(pdf) };
    };
  } else if (plan.kind === 'image') {
    if (!item.mediaType.startsWith('image/')) throw unsupported();
    if (!images && needsImageBinding(item, plan)) throw unavailable();
    run = () => transformImage(item, images, plan, readBody);
  } else if (plan.kind === 'imageOcr') {
    if (!images) throw unavailable();
    if (!item.mediaType.startsWith('image/')) throw unsupported();
    run = async () => ocrResult(await runImages(item.bytes, images, 'image/png', readBody), plan, 0);
  } else {
    if (item.mediaType !== 'application/pdf') throw unsupported();
    if (plan.kind === 'pdfImage') {
      if (plan.contentType !== 'image/png' && !images) throw unavailable();
      run = () => pdfToImage(item, plan, images, readBody);
    } else if (plan.kind === 'pdf') {
      run = () => slicePdf(item, plan);
    } else if (plan.kind === 'pdfOcr') {
      run = async () => {
        const png = await renderPdfPage(item.bytes, { pageNumber: plan.pageNumber, fit: false, scale: pdfOcrDpi / 72 });
        return ocrResult(png, plan, plan.pageNumber, pdfOcrDpi);
      };
    } else {
      run = () => pdfToJson(item, plan);
    }
  }
  if (item.bytes.byteLength > inputLimit) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'MediaTransformationInputTooLarge');
  const job: MediaJob = { reader, source: await fingerprint(item), ...(authorization === 'token' ? { tokenRequired: true } : {}) };
  try {
    job.result = await run();
  } catch {
    // Results never include decoder diagnostics or partial output.
  }
  const jobId = await store.save(job, chargeWrite);
  return Response.json({ jobId, status: status(job) });
}
