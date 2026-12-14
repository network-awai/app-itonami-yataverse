/// <reference path="./foundry-media-tesseract.d.ts" />
import { mediaAsset } from './foundry-media-assets.mts';
import { hasPngSignature } from 'fast-png';

const languageModels = {
  ENG: { code: 'eng', load: () => mediaAsset('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', () => import('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')) },
  JPN: { code: 'jpn', load: () => mediaAsset('@tesseract.js-data/jpn/4.0.0_best_int/jpn.traineddata.gz', () => import('@tesseract.js-data/jpn/4.0.0_best_int/jpn.traineddata.gz')) },
} as const;

export type OcrLanguage = keyof typeof languageModels;
export type OcrFormat = 'text' | 'hocr';
export type OcrSettings = { format: OcrFormat; languages: readonly OcrLanguage[] };

export function isOcrLanguage(value: unknown): value is OcrLanguage {
  return typeof value === 'string' && Object.hasOwn(languageModels, value);
}
export const pdfOcrDpi = 180;
const maxPixels = 4 * 1024 * 1024;

export type OcrSession = {
  recognize(bytes: Uint8Array<ArrayBuffer>, format: OcrFormat, page: number, dpi?: number): string;
  close(): void;
};

function validatePng(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.byteLength < 33 || !hasPngSignature(bytes)) throw new Error('OCR input is not PNG');
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  if (width === 0 || height === 0 || width * height > maxPixels) throw new RangeError('OCR input exceeds the pixel limit');
}

export async function openOcr(languages: readonly OcrLanguage[]): Promise<OcrSession> {
  const [{ default: create }, { default: compiled }] = await Promise.all([
    import('tesseract.js-core/tesseract-core-lstm.js'),
    mediaAsset('tesseract.js-core/tesseract-core-lstm.wasm', () => import('tesseract.js-core/tesseract-core-lstm.wasm')),
  ]);
  const engine = await create({
    instantiateWasm(imports, ready) {
      const instance = new WebAssembly.Instance(compiled, imports);
      ready(instance, compiled);
      return instance.exports;
    },
    // Emscripten must use the compiled module, without looking up a fallback file.
    wasmBinary: new Uint8Array(),
    print() {},
    printErr() {},
  });

  const models = [...new Set<OcrLanguage>(languages.length ? languages : ['ENG'])].map(language => languageModels[language]);
  for (const { code, load } of models) {
    const { default: compressed } = await load();
    const model = await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    engine.FS.writeFile('/' + code + '.traineddata', new Uint8Array(model));
  }
  const languageCodes = models.map(model => model.code).join('+');
  const api = new engine.TessBaseAPI();
  const close = () => {
    try { api.End(); }
    finally { engine.destroy(api); }
  };
  try {
    if (api.Init('/', languageCodes, 1) !== 0) throw new Error('Could not load the OCR language model');
  } catch (error) {
    close();
    throw error;
  }

  return {
    recognize(bytes, format, page, dpi) {
      validatePng(bytes);
      engine.FS.writeFile('/input', bytes);
      try {
        api.SetImageFile();
        if (dpi !== undefined) api.SetSourceResolution(dpi);
        if (api.Recognize(null) !== 0) throw new Error('OCR failed');
        return format === 'hocr' ? api.GetHOCRText(page) : api.GetUTF8Text();
      } finally {
        try { api.Clear(); }
        finally { engine.FS.unlink('/input'); }
      }
    },
    close,
  };
}

export async function ocrPng(bytes: Uint8Array<ArrayBuffer>, settings: OcrSettings, page: number, dpi?: number) {
  const session = await openOcr(settings.languages);
  try { return session.recognize(bytes, settings.format, page, dpi); }
  finally { session.close(); }
}
