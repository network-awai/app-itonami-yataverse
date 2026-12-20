import { ZipReader, Uint8ArrayReader } from '@zip.js/zip.js/lib/zip-core-native.js';
import { parse as parseCsv } from 'csv-parse/browser/esm/sync';
import { zipSync } from 'fflate';
import type { WorkBook, WorkSheet } from 'xlsx-republish';

export const XLSX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const CSV_MEDIA_TYPE = 'text/csv';
type Format = 'XLSX' | 'CSV';
const csvSheetName = 'Sheet1';
const maxInputBytes = 20_000_000;
const maxZipBytes = 16 * 1024 * 1024;
const maxZipEntries = 4096;

export function spreadsheetFormat(mimeType: string): Format | undefined {
  switch (mimeType.toLowerCase()) {
    case XLSX_MEDIA_TYPE: return 'XLSX';
    case CSV_MEDIA_TYPE: return 'CSV';
  }
}

function csvText(bytes: Uint8Array): string {
  if (bytes.byteLength > maxInputBytes) throw new RangeError('CSV exceeds the input limit');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (text.includes('\0')) throw new Error('CSV contains a null byte');
  return text;
}

async function checkedXlsx(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  if (bytes.byteLength > maxInputBytes) throw new RangeError('XLSX exceeds the input limit');
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4) throw new Error('XLSX requires a ZIP archive');
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  const parts: Record<string, Uint8Array> = Object.create(null);
  let remaining = maxZipBytes;
  try {
    let count = 0;
    for await (const entry of reader.getEntriesGenerator()) {
      if (++count > maxZipEntries) throw new RangeError('XLSX exceeds the archive entry limit');
      if (entry.directory) continue;
      const { filename, uncompressedSize } = entry;
      if (Object.hasOwn(parts, filename) || /[\\\u0000]/.test(filename) || filename.split('/').some(part => !part || part === '.' || part === '..')) {
        throw new Error('Invalid XLSX archive path');
      }
      if (!Number.isSafeInteger(uncompressedSize) || uncompressedSize < 0 || uncompressedSize > remaining) {
        throw new RangeError('XLSX exceeds the expanded archive limit');
      }
      const content = new Uint8Array(uncompressedSize);
      let written = 0;
      await entry.getData(new WritableStream<Uint8Array>({
        write(chunk) {
          if (written + chunk.length > content.length) throw new RangeError('XLSX entry exceeds its declared size');
          content.set(chunk, written);
          written += chunk.length;
        },
      }), { checkSignature: true, useWebWorkers: false });
      if (written !== uncompressedSize) throw new Error('XLSX entry size mismatch');
      remaining -= written;
      parts[filename] = content;
    }
    const contentTypes = parts['[Content_Types].xml'];
    if (!contentTypes || !new TextDecoder().decode(contentTypes).toLowerCase()
        .includes('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml')) {
      throw new Error('Archive has no XLSX workbook');
    }
    // Give the worksheet parser a stored ZIP containing only the bytes already read and checked.
    return Uint8Array.from(zipSync(parts, { level: 0, mtime: new Date('1980-01-02T00:00:00Z') }));
  } finally {
    await reader.close();
  }
}

function requireGridBudget(rows: number, columns: number, limit: number) {
  // Even arrays of single-digit values require at least two JSON bytes per cell.
  if (rows * columns > Math.floor(limit / 2)) throw new RangeError('Spreadsheet grid exceeds the result limit');
}

function csvRows(bytes: Uint8Array, limit: number): (string | null)[][] {
  const text = csvText(bytes);
  let cells = 1;
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '"') quoted = !quoted;
    else if (!quoted && (character === ',' || character === '\n' || character === '\r')) {
      requireGridBudget(1, ++cells, limit);
      if (character === '\r' && text[index + 1] === '\n') index++;
    }
  }
  const table = parseCsv(text, { relax_column_count: true, max_record_size: limit }) as string[][];
  const columns = table.reduce((max, row) => Math.max(max, row.length), 0);
  requireGridBudget(table.length, columns, limit);
  return table.map(row => [...row, ...Array<null>(columns - row.length).fill(null)]);
}

async function readWorkbook(bytes: Uint8Array, metadata: boolean, sheetName?: string): Promise<WorkBook> {
  const { read } = await import('xlsx-republish');
  const book = read(await checkedXlsx(bytes), {
    type: 'array', bookSheets: metadata, bookProps: metadata, sheets: sheetName,
    cellDates: true, cellHTML: false, cellFormula: false, nodim: true,
  });
  if (!book.SheetNames?.length) throw new Error('Workbook has no worksheets');
  return book;
}

export async function spreadsheetMetadata(bytes: Uint8Array, format: Format) {
  if (format === 'CSV') {
    csvText(bytes);
    return { type: 'spreadsheet', format, sheetNames: [csvSheetName] };
  }
  const book = await readWorkbook(bytes, true);
  return { type: 'spreadsheet', format, sheetNames: book.SheetNames, title: book.Props?.Title, author: book.Props?.Author };
}

function xlsxTable(sheet: WorkSheet, utils: typeof import('xlsx-republish').utils, limit: number) {
  const merges = sheet['!merges'] ?? [];
  const extent = sheet['!ref'] ? utils.decode_range(sheet['!ref']).e : { r: -1, c: -1 };
  for (const range of merges) {
    extent.r = Math.max(extent.r, range.e.r);
    extent.c = Math.max(extent.c, range.e.c);
  }
  requireGridBudget(extent.r + 1, extent.c + 1, limit);
  const table = extent.r < 0 || extent.c < 0 ? [] : utils.sheet_to_json(sheet, {
    range: { s: { r: 0, c: 0 }, e: extent },
    header: 1, raw: true, blankrows: true, defval: null,
  });
  return { table, merged_cells: merges.map(range => utils.encode_range(range)) };
}

export async function sheetJson(bytes: Uint8Array, format: Format, sheetName: string, limit: number) {
  if (format === 'CSV') {
    if (sheetName !== csvSheetName) throw new Error('Requested CSV sheet does not exist');
    return { table: csvRows(bytes, limit), merged_cells: [] };
  }
  const [{ utils }, book] = await Promise.all([import('xlsx-republish'), readWorkbook(bytes, false, sheetName)]);
  const sheet = Object.hasOwn(book.Sheets, sheetName) ? book.Sheets[sheetName] : undefined;
  if (!sheet) throw new Error('Requested XLSX sheet does not exist');
  return xlsxTable(sheet, utils, limit);
}
