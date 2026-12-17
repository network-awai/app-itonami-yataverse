// Minimal read-only XLSX reader for public registry spreadsheets (codex:kinyu-horitsu-ontology-sql).
//
// The 金融庁 免許・許可・登録等を受けている業者一覧 are published as .xlsx. This reads the ZIP central
// directory, inflates xl/sharedStrings.xml and each xl/worksheets/sheetN.xml with node:zlib, and returns
// the cell grid as strings. No dependency, no network, no formula evaluation, no macro or external link.

import zlib from 'node:zlib';

const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

interface ZipEntry { name: string; method: number; compressedSize: number; size: number; localOffset: number }

function entries(buf: Uint8Array): ZipEntry[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i -= 1) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('xlsx: no end of central directory');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n += 1) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('xlsx: bad central directory');
    const method = dv.getUint16(p + 10, true);
    const compressedSize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const localOffset = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
    out.push({ name, method, compressedSize, size, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function read(buf: Uint8Array, e: ZipEntry): string {
  if (e.size > MAX_ENTRY_BYTES) throw new Error(`xlsx: entry too large: ${e.name}`);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(e.localOffset, true) !== 0x04034b50) throw new Error('xlsx: bad local header');
  const start = e.localOffset + 30 + dv.getUint16(e.localOffset + 26, true) + dv.getUint16(e.localOffset + 28, true);
  const data = buf.subarray(start, start + e.compressedSize);
  const raw = e.method === 0 ? data : e.method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES }) : null;
  if (!raw) throw new Error(`xlsx: unsupported compression ${e.method}`);
  return new TextDecoder().decode(raw);
}

const XML_ENT: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
export function xmlText(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|apos);|&#x([0-9a-f]+);|&#(\d+);/gi, (m, _n, hex, dec) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : XML_ENT[m] ?? m);
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Every worksheet as a grid of trimmed strings (empty string for empty cells). */
export function readXlsx(bytes: Uint8Array): { sheet: string; rows: string[][] }[] {
  const list = entries(bytes);
  const byName = new Map(list.map((e) => [e.name, e]));
  const sstXml = byName.has('xl/sharedStrings.xml') ? read(bytes, byName.get('xl/sharedStrings.xml')!) : '';
  const sst = [...sstXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    xmlText([...m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const wb = byName.has('xl/workbook.xml') ? read(bytes, byName.get('xl/workbook.xml')!) : '';
  const names = [...wb.matchAll(/<sheet\b[^>]*name="([^"]*)"/g)].map((m) => xmlText(m[1]));
  const sheets = list.filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name))
    .sort((a, b) => Number(a.name.match(/(\d+)\.xml$/)![1]) - Number(b.name.match(/(\d+)\.xml$/)![1]));
  return sheets.map((e, i) => {
    const xml = read(bytes, e);
    const rows: string[][] = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const row: string[] = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1];
        const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
        const type = attrs.match(/\bt="([^"]+)"/)?.[1];
        const body = c[2] ?? '';
        let v = '';
        if (type === 's') v = sst[Number(body.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? -1)] ?? '';
        else if (type === 'inlineStr') v = xmlText([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
        else v = xmlText(body.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '');
        const idx = ref ? colIndex(ref) : row.length;
        while (row.length < idx) row.push('');
        row[idx] = v.replace(/[\s　]+/g, ' ').trim();
      }
      rows.push(row);
    }
    return { sheet: names[i] ?? `sheet${i + 1}`, rows };
  });
}
