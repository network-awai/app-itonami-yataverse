// Parsers for codex:koku-sekai-ontology-sql: public airline registries, conditions of carriage and
// regulations. They turn cached public files into compact rows. No full text leaves a parser: an
// article becomes a number, a heading, an excerpt of at most 125 characters and the sha256 of its text.
import crypto from 'node:crypto';

export const EXCERPT_MAX = 125;
export const sha256 = (x: string | Uint8Array) => crypto.createHash('sha256').update(x).digest('hex');
const ZEN = '０１２３４５６７８９';
export const hankaku = (x: string) => x.replace(/[０-９]/g, (c) => String(ZEN.indexOf(c)));
export const excerpt = (x: string, n = EXCERPT_MAX) => { const c = [...x.replace(/\s+/g, ' ').trim()]; return c.length <= n ? c.join('') : c.slice(0, n - 1).join('') + '…'; };

export interface Article { jo: string; midashi: string; text: string }

// ── Conditions of carriage (国内旅客運送約款), from `pdftotext -layout` ───────────

/**
 * Split a 約款 into articles. A heading line starts with 第N条 (optionally の M) and is not a table of
 * contents line (dot leaders followed by a page number). Text runs to the next heading.
 */
export function parseYakkan(txt: string): Article[] {
  const lines = txt.replace(/\f/g, '\n').split('\n');
  const head = /^\s*第\s*([0-9０-９]+)\s*条(?:\s*の\s*([0-9０-９]+))?\s*[（(]?\s*([^\s（）()．.…]{1,40})?/;
  const out: Article[] = [];
  let cur: Article | null = null;
  for (const line of lines) {
    const m = head.exec(line);
    if (m && !/\.{4,}|…{2,}|\s\d+\s*$/.test(line)) {
      const jo = hankaku(m[1]) + (m[2] ? `-${hankaku(m[2])}` : '');
      if (cur) out.push(cur);
      cur = { jo, midashi: (m[3] ?? '').replace(/[（）()]/g, '').trim(), text: '' };
      const rest = line.slice(m[0].length).replace(/^[）)\s]+/, '');
      if (rest.trim()) cur.text += rest.trim() + '\n';
      continue;
    }
    if (cur) cur.text += line.trim() + '\n';
  }
  if (cur) out.push(cur);
  // Keep the first occurrence of each number (later repeats are cross-references in tables).
  const seen = new Set<string>();
  return out.filter((a) => (seen.has(a.jo) ? false : (seen.add(a.jo), true))).map((a) => ({ ...a, text: a.text.replace(/\n{2,}/g, '\n').trim() }));
}

// ── EUR-Lex HTML (Regulation 261/2004, Montreal Convention) ─────────────────

const strip = (html: string) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16))).replace(/\s+/g, ' ');

/** Articles of an EUR-Lex text: "Article N Heading ..." up to the next "Article N+1". */
export function parseEurLex(html: string, maxArticle = 200): Article[] {
  const t = strip(html);
  const out: Article[] = [];
  let from = 0;
  for (let n = 1; n <= maxArticle; n++) {
    const re = new RegExp(`Article ${n} ([A-Z][^.]{2,90}?) (?=\\d+\\. |\\(?[a-z]\\) |[A-Z])`, 'g');
    re.lastIndex = from;
    const m = re.exec(t);
    if (!m) break;
    const next = new RegExp(`Article ${n + 1} [A-Z]`, 'g');
    next.lastIndex = m.index + m[0].length;
    const nm = next.exec(t);
    const end = nm ? nm.index : Math.min(t.length, m.index + 6000);
    out.push({ jo: String(n), midashi: m[1].trim(), text: t.slice(m.index + m[0].length, end).trim() });
    from = m.index + m[0].length;
  }
  return out;
}

// ── eCFR XML (14 CFR parts) ─────────────────────────────────────────────────

export function parseCfr(xml: string): Article[] {
  const out: Article[] = [];
  for (const m of xml.matchAll(/<DIV8 N="([\d.]+)"[\s\S]*?<HEAD>([\s\S]*?)<\/HEAD>([\s\S]*?)<\/DIV8>/g)) {
    const head = strip(m[2]).replace(/^§\s*[\d.]+\s*/, '').trim();
    out.push({ jo: m[1], midashi: head.replace(/\.$/, ''), text: strip(m[3]).trim() });
  }
  return out;
}

// ── e-Gov law JSON (航空法) ──────────────────────────────────────────────────

type Node = { tag: string; attr?: Record<string, string>; children?: (Node | string)[] };
const textOf = (n: Node | string): string => (typeof n === 'string' ? n : (n.children ?? []).map(textOf).join(''));

/** Every Article of an e-Gov law_full_text tree, with its caption (見出し). */
export function parseEgovLaw(root: Node): Article[] {
  const out: Article[] = [];
  const walk = (n: Node | string) => {
    if (typeof n === 'string') return;
    if (n.tag === 'Article') {
      const cap = (n.children ?? []).find((c) => typeof c !== 'string' && c.tag === 'ArticleCaption') as Node | undefined;
      const body = (n.children ?? []).filter((c) => typeof c === 'string' || (c.tag !== 'ArticleCaption' && c.tag !== 'ArticleTitle')).map(textOf).join(' ');
      out.push({ jo: (n.attr?.Num ?? '').replace(/_/g, '-'), midashi: cap ? textOf(cap).replace(/[（）]/g, '') : '', text: body.replace(/\s+/g, ' ').trim() });
      return;
    }
    if (n.tag === 'SupplProvision') return; // 附則 are not part of the key articles
    for (const c of n.children ?? []) walk(c);
  };
  walk(root);
  return out;
}

// ── OpenFlights .dat (CSV with \N) ──────────────────────────────────────────

export function parseDat(text: string): (string | null)[][] {
  const rows: (string | null)[][] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const row: (string | null)[] = [];
    let i = 0;
    while (i <= line.length) {
      if (line[i] === '"') {
        let j = i + 1, v = '';
        while (j < line.length) { if (line[j] === '"' && line[j + 1] === '"') { v += '"'; j += 2; } else if (line[j] === '"') break; else v += line[j++]; }
        row.push(v); i = j + 2;
      } else {
        const j = line.indexOf(',', i); const e = j < 0 ? line.length : j;
        const v = line.slice(i, e); row.push(v === '\\N' ? null : v); i = e + 1;
        if (j < 0) break;
      }
    }
    rows.push(row);
  }
  return rows;
}

/** RFC 4180 CSV (OurAirports). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], v = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { v += '"'; i++; } else if (c === '"') q = false; else v += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(v); v = ''; }
    else if (c === '\n') { row.push(v); rows.push(row); row = []; v = ''; }
    else if (c !== '\r') v += c;
  }
  if (v || row.length) { row.push(v); rows.push(row); }
  const [h, ...body] = rows;
  return body.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])));
}

// ── Wikipedia fleet table ───────────────────────────────────────────────────

export interface FleetRow { kishu: string; kisu: number | null; chumon: number | null }

/**
 * The current-fleet rows of a Wikipedia fleet table: a table whose header names the aircraft and the
 * in-service count (Aircraft / In service / Orders, or 機種 / 保有数 / 発注数). A row starts with a
 * linked aircraft type; the next two cells are the counts (an em dash or blank means none / unknown).
 */
export function parseWikiFleet(wikitext: string): FleetRow[] {
  const w = wikitext.replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const out: FleetRow[] = [];
  for (const t of w.match(/\{\|[\s\S]*?\n\|\}/g) ?? []) {
    if (!/(In service|In Service|保有|運用)/.test(t) || !/(Aircraft|機種|機材)/.test(t) || /Retired|退役|Former|過去/.test(t.slice(0, 300))) continue;
    for (const row of t.split(/\n\|-[^\n]*/)) {
      const cells = row.split(/\n\||\|\|/).map((c) => c.replace(/^\s*(?:(?:rowspan|colspan|style|align)\s*=\s*"?[^|"]*"?\s*)+\|/, '').trim()).filter((c, i) => i > 0 || c);
      const first = cells.findIndex((c) => /^\[\[[^\]]+\]\]/.test(c));
      if (first < 0 || first > 1) continue;
      const m = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/.exec(cells[first])!;
      const name = (m[2] ?? m[1]).trim();
      if (!/(Airbus|Boeing|Embraer|Bombardier|ATR|De Havilland|Dash|Mitsubishi|Saab|Fokker|Cessna|Britten|Dornier|Comac|Sukhoi|エアバス|ボーイング|A3\d\d|7[0-9]7|ATR|DHC|CRJ|ERJ)/i.test(name)) continue;
      const n = (c: string | undefined) => { const x = (c ?? '').replace(/&mdash;|—|–|-/g, '').replace(/<[^>]+>/g, '').replace(/[^0-9]/g, ''); return x === '' ? null : Number(x); };
      const dash = (c: string | undefined) => /^(&mdash;|—|–|-)$/.test((c ?? '').trim());
      const kisu = dash(cells[first + 1]) ? 0 : n(cells[first + 1]);
      const chumon = dash(cells[first + 2]) ? 0 : n(cells[first + 2]);
      if (kisu === null && chumon === null) continue;
      if (!out.some((r) => r.kishu === name)) out.push({ kishu: name, kisu, chumon });
    }
    if (out.length) break;
  }
  return out;
}
