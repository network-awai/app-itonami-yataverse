/// <reference path="./foundry-media-pdfium.d.ts" />
import { mediaAsset } from './foundry-media-assets.mts';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { encode as encodePng } from 'fast-png';
import { openOcr, pdfOcrDpi, type OcrLanguage, type OcrSession } from './foundry-media-ocr.mts';

export type PdfPageRender = {
  pageNumber: number;
  width?: number;
  height?: number;
  fit: boolean;
  scale?: number;
};

const rasterPixelLimit = 4 * 1024 * 1024;
const rasterDimensionLimit = 8192;
const renderAnnotations = 0x01;
const rgbaByteOrder = 0x10;
let runtime: Promise<WrappedPdfiumModule> | undefined;

async function loadPdfium() {
  const [{ init }, { default: wasm }] = await Promise.all([
    import('@embedpdf/pdfium'),
    mediaAsset('@embedpdf/pdfium/pdfium.wasm', () => import('@embedpdf/pdfium/pdfium.wasm')),
  ]);
  const pdf = await init({
    instantiateWasm(imports: WebAssembly.Imports, loaded: (instance: WebAssembly.Instance) => void) {
      const instance = new WebAssembly.Instance(wasm, imports);
      loaded(instance);
      return instance.exports;
    },
    locateFile() {
      throw new Error('PDF renderer must use the bundled WebAssembly module');
    },
  });
  pdf.FPDF_InitLibrary();
  return pdf;
}

function pdfium() {
  return runtime ??= loadPdfium().catch((error: unknown) => {
    runtime = undefined;
    throw error;
  });
}

function rasterSize(pageWidth: number, pageHeight: number, plan: Omit<PdfPageRender, 'pageNumber'>) {
  if (!Number.isFinite(pageWidth) || !Number.isFinite(pageHeight) || pageWidth <= 0 || pageHeight <= 0) {
    throw new Error('Invalid PDF page dimensions');
  }

  const widthScale = plan.width === undefined ? undefined : plan.width / pageWidth;
  const heightScale = plan.height === undefined ? undefined : plan.height / pageHeight;
  const scale = plan.fit && widthScale !== undefined && heightScale !== undefined
    ? Math.min(widthScale, heightScale)
    : widthScale ?? heightScale ?? plan.scale ?? 1;
  const width = plan.fit || plan.width === undefined ? Math.max(1, Math.round(pageWidth * scale)) : plan.width;
  const height = plan.fit || plan.height === undefined ? Math.max(1, Math.round(pageHeight * scale)) : plan.height;
  if (width > rasterDimensionLimit || height > rasterDimensionLimit || width * height > rasterPixelLimit) {
    throw new RangeError('Rendered page exceeds the raster limit');
  }
  return { width, height };
}

type OpenPdf = { pdf: WrappedPdfiumModule; memory: WebAssembly.Memory; document: number };

async function withPdf<T>(bytes: Uint8Array<ArrayBuffer>, use: (source: OpenPdf) => T | Promise<T>): Promise<T> {
  const pdf = await pdfium();
  const { wasmExports } = pdf.pdfium;
  const memory = Reflect.get(wasmExports, 'memory');
  if (!(memory instanceof WebAssembly.Memory)) throw new Error('PDFium memory export is unavailable');
  const input = wasmExports.malloc(bytes.byteLength);
  if (!input) throw new Error('Could not allocate PDF input');

  let document = 0;
  try {
    new Uint8Array(memory.buffer, input, bytes.byteLength).set(bytes);
    document = pdf.FPDF_LoadMemDocument(input, bytes.byteLength, '');
    if (!document) throw new Error('Could not open PDF');
    return await use({ pdf, memory, document });
  } finally {
    if (document) pdf.FPDF_CloseDocument(document);
    wasmExports.free(input);
  }
}

function withPage<T>({ pdf, document }: OpenPdf, index: number, use: (page: number) => T): T {
  const page = pdf.FPDF_LoadPage(document, index);
  if (!page) throw new Error('Could not load PDF page');
  try { return use(page); }
  finally { pdf.FPDF_ClosePage(page); }
}

function rasterizePage({ pdf, memory }: OpenPdf, page: number, plan: Omit<PdfPageRender, 'pageNumber'>) {
  const { width, height } = rasterSize(pdf.FPDF_GetPageWidthF(page), pdf.FPDF_GetPageHeightF(page), plan);
  const bitmap = pdf.FPDFBitmap_Create(width, height, 1);
  if (!bitmap) throw new Error('Could not allocate PDF bitmap');
  try {
    pdf.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
    pdf.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, renderAnnotations | rgbaByteOrder);
    const pixels = pdf.FPDFBitmap_GetBuffer(bitmap);
    const stride = pdf.FPDFBitmap_GetStride(bitmap);
    const rowBytes = width * 4;
    const data = new Uint8Array(rowBytes * height);
    for (let row = 0; row < height; row++) {
      const start = pixels + row * stride;
      data.set(new Uint8Array(memory.buffer, start, rowBytes), row * rowBytes);
    }
    return Uint8Array.from(encodePng({ width, height, data, channels: 4 }));
  } finally {
    pdf.FPDFBitmap_Destroy(bitmap);
  }
}

export function renderPdfPage(bytes: Uint8Array<ArrayBuffer>, plan: PdfPageRender): Promise<Uint8Array<ArrayBuffer>> {
  return withPdf(bytes, source => {
    if (plan.pageNumber >= source.pdf.FPDF_GetPageCount(source.document)) throw new RangeError('Page is outside the PDF');
    return withPage(source, plan.pageNumber, page => rasterizePage(source, page, plan));
  });
}

export type PdfTextRange = { start: number; end?: number };
export type PdfTextMode = 'ELECTRONIC' | 'SCAN' | 'AUTO';
export type PdfTextSettings = { range: PdfTextRange; mode: PdfTextMode; languages: readonly OcrLanguage[];
  maxPages?: number; signal?: AbortSignal };

function pageText({ pdf, memory }: OpenPdf, page: number, budget: number): string {
  const textPage = pdf.FPDFText_LoadPage(page);
  if (!textPage) throw new Error('Could not load PDF text');

  const { wasmExports } = pdf.pdfium;
  let buffer = 0;
  try {
    const chars = pdf.FPDFText_CountChars(textPage);
    if (chars < 0 || chars > budget) throw new Error('PDF text exceeded the result limit');
    if (chars === 0) return '';
    // Allocate two UTF-16 code units per character plus a terminator.
    const capacity = (chars * 2 + 1) * 2;
    buffer = wasmExports.malloc(capacity);
    if (!buffer) throw new Error('Could not allocate PDF text');
    const written = pdf.FPDFText_GetText(textPage, 0, chars, buffer);
    if (written <= 0 || written * 2 > capacity) throw new Error('Could not read PDF text');
    const encoded = new Uint8Array(memory.buffer, buffer, (written - 1) * 2);
    return new TextDecoder('utf-16le', { ignoreBOM: true }).decode(encoded).replace(/\r\n?/g, '\n');
  } finally {
    if (buffer) wasmExports.free(buffer);
    pdf.FPDFText_ClosePage(textPage);
  }
}

function pageJson(limit: number) {
  const encoder = new TextEncoder();
  const pages: string[] = [];
  let remaining = limit - 2;
  return {
    remaining: () => remaining,
    push(value: string | { width: number; height: number }) {
      if (pages.length) remaining--;
      const json = JSON.stringify(value);
      remaining -= encoder.encode(json).byteLength;
      if (remaining < 0) throw new Error('PDF JSON exceeded the result limit');
      pages.push(json);
    },
    finish: () => '[' + pages.join(',') + ']',
  };
}

export function extractPdfText(bytes: Uint8Array<ArrayBuffer>, { range, mode, languages, maxPages, signal }: PdfTextSettings, limit: number): Promise<string> {
  return withPdf(bytes, async source => {
    const count = source.pdf.FPDF_GetPageCount(source.document);
    const end = range.end ?? count;
    if (range.start > end || end > count) throw new RangeError('Page range exceeds the PDF');
    if (maxPages !== undefined && end - range.start > maxPages) throw new RangeError('PDF page limit exceeded');
    const output = pageJson(limit);
    let session: OcrSession | undefined;
    try {
      for (let index = range.start; index < end; index++) {
        signal?.throwIfAborted();
        const extracted = withPage(source, index, page => {
          const text = mode === 'SCAN' ? '' : pageText(source, page, output.remaining());
          if (mode === 'ELECTRONIC' || text.trim()) return { text };
          return { png: rasterizePage(source, page, { fit: false, scale: pdfOcrDpi / 72 }) };
        });
        if (extracted.png) {
          session ??= await openOcr(languages);
          output.push(session.recognize(extracted.png, 'text', index, pdfOcrDpi));
        } else {
          output.push(extracted.text);
        }
      }
      return output.finish();
    } finally {
      session?.close();
    }
  });
}

export function pdfPageDimensions(bytes: Uint8Array<ArrayBuffer>, limit: number): Promise<string> {
  return withPdf(bytes, ({ pdf, memory, document }) => {
    const { wasmExports } = pdf.pdfium;
    const pageSize = wasmExports.malloc(8);
    if (!pageSize) throw new Error('Could not allocate PDF page dimensions');
    try {
      const output = pageJson(limit);
      const count = pdf.FPDF_GetPageCount(document);
      for (let index = 0; index < count; index++) {
        if (!pdf.FPDF_GetPageSizeByIndexF(document, index, pageSize)) throw new Error('Could not read PDF page dimensions');
        const size = new DataView(memory.buffer, pageSize, 8);
        output.push({ width: size.getFloat32(0, true), height: size.getFloat32(4, true) });
      }
      return output.finish();
    } finally {
      wasmExports.free(pageSize);
    }
  });
}
