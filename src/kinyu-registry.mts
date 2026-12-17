// Public registries -> Jigyosha / Toroku rows (codex:kinyu-horitsu-ontology-sql).
//
// 金融庁「免許・許可・登録等を受けている業者一覧」(.xlsx) for banks, 信用金庫, 信用組合, 労働金庫, 系統金融機関 and
// 貸金業者 (財務局長登録), and 経済産業省「登録事業者一覧」(PDF, read as `pdftotext -layout` text) for
// 登録包括信用購入あっせん業者 and 登録個別信用購入あっせん業者. Pure: callers pass bytes / text they fetched.
// 代表者 (a person's name) and telephone numbers are dropped: only the business name, 法人番号, prefecture,
// head-office address, registration number and supervising office are kept.
import { readXlsx } from './kinyu-xlsx.mts';

export interface RegistryRow {
  registry: string; seido: string; gyotai: string; meisho: string; houjinBango: string | null; todofuken: string | null;
  honten: string | null; shokan: string | null; torokuBango: string | null; torokubi: string | null; asOf: string | null; confidence: number;
}

export const FSA_SOURCES = [
  { file: 'ginkou', url: 'https://www.fsa.go.jp/menkyo/menkyoj/ginkou.xlsx', seido: 'ginko-menkyo' },
  { file: 'shinkin', url: 'https://www.fsa.go.jp/menkyo/menkyoj/shinkin.xlsx', seido: 'shinkin-menkyo' },
  { file: 'shinkumi', url: 'https://www.fsa.go.jp/menkyo/menkyoj/shinkumi.xlsx', seido: 'shinkumi-ninka' },
  { file: 'rokin', url: 'https://www.fsa.go.jp/menkyo/menkyoj/rokin.xlsx', seido: 'rokin-menkyo' },
  { file: 'keito', url: 'https://www.fsa.go.jp/menkyo/menkyoj/keito.xlsx', seido: 'keito-ninka' },
  { file: 'kasi', url: 'https://www.fsa.go.jp/menkyo/menkyoj/kasi.xlsx', seido: 'kashikin-toroku' },
] as const;
export const METI_SOURCES = [
  { file: 'tourokuhoukatsuichiran', url: 'https://www.meti.go.jp/policy/economy/consumer/credit/tourokuhoukatsuichiran.pdf', seido: 'houkatsu-shinyo-konyu-assen-toroku' },
  { file: 'tourokukobetsuichiran', url: 'https://www.meti.go.jp/policy/economy/consumer/credit/tourokukobetsuichiran.pdf', seido: 'kobetsu-shinyo-konyu-assen-toroku' },
] as const;

const z2h = (s: string) => s.replace(/[０-９Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
const stripCount = (s: string) => s.replace(/\s*【[^】]*】\s*/g, '').trim();
const KANJI_DIGIT: Record<string, number> = { '〇': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

/** 令和８年９月24日現在 -> 2026-09-24 (令和 = 2018 + n, 平成 = 1988 + n, 昭和 = 1925 + n). */
export function warekiToIso(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = z2h(s).replace(/元年/, '1年').replace(/[〇一二三四五六七八九]/g, (c) => String(KANJI_DIGIT[c]));
  const m = t.match(/(令和|平成|昭和)\s*(\d+)年\s*(\d+)月\s*(\d+)日/);
  if (m) {
    const base = m[1] === '令和' ? 2018 : m[1] === '平成' ? 1988 : 1925;
    return `${base + Number(m[2])}-${m[3].padStart(2, '0')}-${m[4].padStart(2, '0')}`;
  }
  const m2 = t.match(/(令和|平成)\s*(\d+)年\s*(\d+)月末/);
  if (m2) {
    const y = (m2[1] === '令和' ? 2018 : 1988) + Number(m2[2]), mo = Number(m2[3]);
    return `${y}-${String(mo).padStart(2, '0')}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}`;
  }
  return null;
}

const GYOTAI_OF_SECTION: [RegExp, string][] = [
  [/都市銀行/, 'toshi-ginko'], [/信託銀行/, 'shintaku-ginko'], [/第二地方銀行/, 'dai2-chiho-ginko'], [/地方銀行/, 'chiho-ginko'],
  [/外国銀行/, 'gaikoku-ginko-shiten'], [/信用金庫連合会/, 'shinkin-rengokai'], [/信用金庫/, 'shinkin'], [/信用協同組合連合会/, 'shinkumi-rengokai'],
  [/信用組合/, 'shinkumi'], [/労働金庫連合会/, 'rokin-rengokai'], [/労働金庫/, 'rokin'], [/農林中央金庫/, 'norinchukin'], [/信用農業協同組合連合会/, 'shinren'],
  [/信用漁業協同組合連合会/, 'shingyoren'], [/その他/, 'sonota-ginko'],
];

/** One FSA .xlsx -> rows. Column layouts differ per sheet; the header row names them. */
export function parseFsaXlsx(bytes: Uint8Array, source: { file: string; seido: string }): RegistryRow[] {
  const out: RegistryRow[] = [];
  for (const sh of readXlsx(bytes)) {
    const asOf = warekiToIso(sh.rows.slice(0, 3).flat().find((c) => /現在/.test(c)));
    const hi = sh.rows.findIndex((r) => r.some((c) => /^(銀行名|名称|貸金業者名)$/.test(c)));
    if (hi < 0) continue;
    const head = sh.rows[hi];
    const col = (re: RegExp) => head.findIndex((c) => re.test(c));
    const cName = col(/^(銀行名|名称|貸金業者名)$/), cHb = col(/法人番号/), cAddr = col(/所在地/), cShokan = col(/^(所管|管轄)$/), cPref = col(/都道府県/), cBango = col(/登録番号/), cBi = col(/登録年月日/);
    let section = sh.sheet, shokan: string | null = null, pref: string | null = null;
    for (const r of sh.rows.slice(hi + 1)) {
      if (r[0]) section = r[0];
      if (cShokan >= 0 && r[cShokan]) shokan = stripCount(r[cShokan]);
      if (cPref >= 0 && r[cPref]) pref = stripCount(r[cPref]);
      const meisho = (r[cName] ?? '').trim();
      if (!meisho) continue;
      const hb = (r[cHb] ?? '').replace(/\D/g, '') || null;
      const gyotai = source.seido === 'kashikin-toroku' ? 'kashikin' : (GYOTAI_OF_SECTION.find(([re]) => re.test(section))?.[1] ?? GYOTAI_OF_SECTION.find(([re]) => re.test(sh.sheet))?.[1] ?? 'sonota');
      const addr = cAddr >= 0 ? (r[cAddr] || null) : null;
      out.push({
        registry: source.file, seido: source.seido, gyotai, meisho, houjinBango: hb && hb.length === 13 ? hb : null,
        todofuken: pref ?? (addr ? (addr.match(/^(東京都|北海道|(?:京都|大阪)府|.{2,3}県)/)?.[1] ?? null) : null), honten: addr, shokan,
        torokuBango: cBango >= 0 ? (r[cBango] || null) : null, torokubi: cBi >= 0 ? warekiToIso(r[cBi]) : null, asOf, confidence: 0.95,
      });
    }
  }
  return out;
}

const PREF = /^(北海道|東京都|京都府|大阪府|[^\s]{2,3}県|アメリカ|イギリス|シンガポール|香港|フランス|ドイツ|韓国|中国)/;

/** METI 登録事業者一覧 text (pdftotext -layout). Lines without a registration number are wraps and are skipped. */
export function parseMetiText(text: string, source: { file: string; seido: string }): RegistryRow[] {
  const asOf = warekiToIso(text.match(/令和\s*\S+?年\s*\S+?月末/)?.[0]);
  const out: RegistryRow[] = [];
  let shokan: string | null = null;
  const lines = text.split('\n');
  const NUM = /(\S+?[（(](?:包|個)[）)]\s*第\s*\S+?号(?:\s*[-－ー]\s*\S+)?)/;
  const indent = (x: string) => x.length - x.trimStart().length;
  // A wrapped name: a line without a number whose text starts in the name column (indent < 35).
  const fragment = (x: string | undefined) => x && !NUM.test(x) && x.trim() && indent(x) < 35 && !/ページ|事業者名|認定番号|一覧/.test(x) ? x.trim().split(/\s{2,}/).at(-1)! : null;
  lines.forEach((raw, i) => {
    const num = raw.match(NUM);
    const fields = raw.trim().split(/\s{2,}/);
    if (/^(北海道|東北|関東|中部|近畿|中国|四国|九州)経済産業局$|総合事務局$/.test(fields[0] ?? '')) { shokan = fields[0]; fields.shift(); }
    if (!num) return;
    const torokuBango = z2h(num[1]).replace(/\s+/g, '');
    let name = fields[0] ?? '';
    let pref: string | null = null;
    let confidence = 0.9;
    if (indent(raw) >= 35 || PREF.test(name)) {
      // The name sits on the lines above and below (wrapped cell).
      name = [fragment(lines[i - 1]), fragment(lines[i + 1])].filter(Boolean).join('');
      pref = (fields[0] ?? '').match(PREF)?.[1] ?? null;
      confidence = 0.75;
    }
    for (const f of fields.slice(1)) { if (pref) break; const m = f.match(PREF); if (m) pref = m[1]; }
    const inline = name.match(/^(.+?)\s+(北海道|東京都|京都府|大阪府|\S{2,3}県)\s/);
    if (inline) { name = inline[1]; pref = pref ?? inline[2]; }
    name = name.replace(/\s+/g, ' ').trim();
    if (!name) return;
    const region = torokuBango.match(/^(北海道|東北|関東|中部|近畿|中国|四国|九州|沖縄)/)?.[1];
    if (region) shokan = region === '沖縄' ? '沖縄総合事務局' : `${region}経済産業局`;
    out.push({ registry: source.file, seido: source.seido, gyotai: source.seido.startsWith('houkatsu') ? 'houkatsu-shinyo-konyu-assen' : 'kobetsu-shinyo-konyu-assen', meisho: name, houjinBango: null, todofuken: pref, honten: null, shokan, torokuBango, torokubi: null, asOf, confidence: name.length > 26 ? Math.min(confidence, 0.7) : confidence });
  });
  return out;
}

/** Name key for matching METI rows (no 法人番号) to FSA rows: drop 株式会社 and spaces, fold widths. */
export const nameKey = (s: string) => z2h(s).replace(/株式会社|（株）|\(株\)|有限会社|合同会社|[\s・．.]/g, '').toUpperCase();
