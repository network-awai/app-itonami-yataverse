// Structural parser for the public MUFGカード個人会員規約 HTML page (codex:mufg-jal-ontology-sql).
//
// It turns the page into 条 / 項 / 号 records: number, heading, the 編 / 章 / 節 it sits in, and the plain text
// of each 項 and 号. The full text is used only in memory to cut short excerpts (at most 125 characters) and
// to find numbers; the ontology stores excerpts, paraphrases and the source URL, never the whole text.
// Node built-ins only, no network: the caller passes the HTML it fetched.

export interface Go { go: number; text: string }
export interface Ko { ko: number; text: string; go: Go[] }
export interface Jo { jo: number; midashi: string; hen: string | null; sho: string | null; setsu: string | null; ko: Ko[] }
export interface KiyakuParse { title: string; han: string | null; kaitei: string | null; jo: Jo[]; betsuhyo: { ban: number; midashi: string; text: string; images: string[] }[] }

const ENT: Record<string, string> = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&reg;': '®', '&times;': '×', '&divide;': '÷', '&yen;': '¥' };
const entity = (m: string) => ENT[m] ?? (/^&#x[0-9a-f]+;$/i.test(m) ? String.fromCodePoint(parseInt(m.slice(3, -1), 16)) : /^&#\d+;$/.test(m) ? String.fromCodePoint(Number(m.slice(2, -1))) : m);
export function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<span class="listHeading">([^<]*)<\/span>/g, '$1')
    .replace(/<\/(td|th)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z#0-9]+;/gi, entity)
    .replace(/[ \t\r\n　]+/g, ' ')
    .trim();
}

/** Split one article body into 項 (top-level <li>) and 号 (<li> of a nested <ol class="listType04_01">). */
function parseBody(body: string): Ko[] {
  const tok = /<(\/?)(ol|li|table)\b([^>]*)>/gi;
  const ko: Ko[] = [];
  // stack entries: 'ko-ol' | 'go-ol' | 'other-ol' | 'table'
  const stack: string[] = [];
  let koBuf: string | null = null, goBuf: string | null = null, last = 0;
  const append = (s: string) => { if (goBuf !== null) goBuf += s; else if (koBuf !== null) koBuf += s; };
  let m: RegExpExecArray | null;
  let sawOl = false;
  while ((m = tok.exec(body))) {
    append(body.slice(last, m.index));
    last = tok.lastIndex;
    const [, close, tag, attrs] = m;
    const t = tag.toLowerCase();
    const inTable = stack.includes('table');
    if (t === 'table') { if (close) stack.pop(); else stack.push('table'); append(close ? ' ' : ' '); continue; }
    if (t === 'ol') {
      if (close) { stack.pop(); continue; }
      sawOl = true;
      const depthKo = stack.filter((x) => x === 'ko-ol').length;
      if (inTable) stack.push('other-ol');
      else if (depthKo === 0 && !stack.includes('go-ol')) stack.push('ko-ol');
      else if (/listType04_01/.test(attrs) || /listType04/.test(attrs)) stack.push(stack.includes('go-ol') ? 'other-ol' : 'go-ol');
      else stack.push('other-ol');
      continue;
    }
    // li
    const top = stack[stack.length - 1];
    if (!close) {
      if (top === 'ko-ol') { koBuf = ''; goBuf = null; }
      else if (top === 'go-ol') { goBuf = ''; }
      else append(' ');
    } else {
      if (top === 'go-ol' && goBuf !== null) {
        const k = ko.length ? ko[ko.length - 1] : null;
        const cur = { go: 0, text: plainText(goBuf) };
        pendingGo.push(cur); goBuf = null; void k;
      } else if (top === 'ko-ol' && koBuf !== null) {
        ko.push({ ko: ko.length + 1, text: plainText(koBuf), go: pendingGo.splice(0).map((g, i) => ({ go: i + 1, text: g.text })) });
        koBuf = null;
      }
    }
  }
  if (!ko.length) {
    // No numbered 項 (a single paragraph, possibly with a table of numbered rows such as 第56条): one 項,
    // and each table row headed "(n)" becomes 号 n.
    const lead = plainText(body.split(/<table\b/i)[0]);
    const rows = [...body.matchAll(/<tr>\s*<th>\((\d+)\)<\/th>([\s\S]*?)<\/tr>/g)].map((r) => ({ go: Number(r[1]), text: plainText(r[2]) }));
    const text = rows.length ? lead : plainText(body);
    if (text || rows.length) ko.push({ ko: 1, text, go: rows });
  }
  void sawOl;
  return ko;
}
// 号 collected while the enclosing 項 is still open.
const pendingGo: Go[] = [];

export function parseKiyakuHtml(html: string): KiyakuParse {
  const h = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '');
  const title = plainText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(h)?.[1] ?? '');
  const head = plainText(h.slice(0, h.indexOf('<h2') > 0 ? h.indexOf('<h2') : 0));
  const han = /(\d{4}年\d{1,2}月版)/.exec(head)?.[1] ?? null;
  const kaitei = /(\d{4}年\d{1,2}月\d{1,2}日改定)/.exec(plainText(h))?.[1] ?? null;
  // Main body: from the first <h2 class="ttl02"> to the 別表 section.
  const start = h.indexOf('<h2 class="ttl02"');
  const body = h.slice(start);
  const marks = [...body.matchAll(/<h([34]) class="ttl0[34]"[^>]*>([\s\S]*?)<\/h\1>/g)];
  let hen: string | null = null, sho: string | null = null, setsu: string | null = null;
  const jo: Jo[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < marks.length; i++) {
    const mk = marks[i];
    const text = plainText(mk[2]);
    if (mk[1] === '3') {
      for (const part of mk[2].split(/<br\s*\/?>/i).map(plainText)) {
        if (/^第\d+編/.test(part)) { hen = part; sho = null; setsu = null; }
        else if (/^第\d+章/.test(part)) { sho = part; setsu = null; }
        else if (/^第\d+(節|款)/.test(part)) { if (/節/.test(part)) setsu = part; else setsu = (setsu?.split(' / ')[0] ?? '') ? `${setsu!.split(' / ')[0]} / ${part}` : part; }
      }
      continue;
    }
    const a = /^第(\d+)条\s*[（(](.*)[）)]\s*$/.exec(text);
    if (!a) continue;
    const n = Number(a[1]);
    if (seen.has(n)) break; // the page repeats nothing after the main body; stop at a second 第1条
    seen.add(n);
    const from = mk.index! + mk[0].length;
    const to = i + 1 < marks.length ? marks[i + 1].index! : body.length;
    let seg = body.slice(from, to);
    const cut = seg.search(/<h[23] class="ttl0[23]"[^>]*>\s*(別表|別紙)/);
    if (cut >= 0) seg = seg.slice(0, cut);
    pendingGo.length = 0;
    jo.push({ jo: n, midashi: a[2].trim(), hen, sho, setsu, ko: parseBody(seg) });
  }
  // 別表 1..6
  const betsuhyo: KiyakuParse['betsuhyo'] = [];
  const bm = [...h.matchAll(/<h[2-5][^>]*>\s*(別表(\d+)[^<]*)<\/h[2-5]>/g)];
  for (let i = 0; i < bm.length; i++) {
    const from = bm[i].index! + bm[i][0].length;
    const to = i + 1 < bm.length ? bm[i + 1].index! : Math.min(h.length, from + 20_000);
    const seg = h.slice(from, to).split(/<footer|<div id="footer"|class="pagetop/)[0];
    betsuhyo.push({ ban: Number(bm[i][2]), midashi: plainText(bm[i][1]), text: plainText(seg), images: [...seg.matchAll(/<img[^>]*src="([^"]+)"/g)].map((x) => x[1]) });
  }
  return { title, han, kaitei, jo, betsuhyo };
}

/** At most `max` characters (code points), cut at a sentence end when one is near. */
export function excerpt(text: string, max = 125): string {
  const cps = [...text];
  if (cps.length <= max) return text;
  const head = cps.slice(0, max).join('');
  const dot = head.lastIndexOf('。');
  return dot >= 40 ? head.slice(0, dot + 1) : cps.slice(0, max - 1).join('') + '…';
}

// ── Committed data form: excerpts, numbers and hashes only ──────────────────

export interface KiyakuDataGo { go: number; bassui: string; suchi: string[]; hash: string }
export interface KiyakuDataKo { ko: number; bassui: string; suchi: string[]; hash: string; go: KiyakuDataGo[] }
export interface KiyakuDataJo { jo: number; midashi: string; hen: string | null; sho: string | null; setsu: string | null; bassui: string; suchi: string[]; hash: string; ko: KiyakuDataKo[] }
export interface KiyakuData {
  schema: 'yataverse.ribo-jal.kiyaku/v1';
  kiyakuId: string; jigyoshaId: string; meisho: string; han: string; kaiteiBi: string; sourceUrl: string; retrievedAt: string;
  htmlSha256: string; jo: KiyakuDataJo[]; betsuhyo: { ban: number; midashi: string; gazoUrl: string[] }[];
}

/** Numbers that matter for comparisons: percentages, yen amounts, day counts, "÷365" style divisors. */
export function suchiOf(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/年?\d+(?:\.\d+)?[％%]|\d[\d,]*(?:万|千)?円|毎月\d+日|\d+日|÷\d{3}/g)) out.add(m[0].replace('％', '%'));
  return [...out].slice(0, 12);
}

/** Text hash that ignores the 2025 rename 本会員 → 本人会員, so unchanged clauses compare equal across versions. */
export async function textHash(text: string): Promise<string> {
  const norm = text.replace(/本人会員/g, '本会員').replace(/\s+/g, '');
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(norm));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

export async function toKiyakuData(p: KiyakuParse, meta: { kiyakuId: string; jigyoshaId: string; meisho: string; han: string; kaiteiBi: string; sourceUrl: string; retrievedAt: string; htmlSha256: string; baseUrl: string }): Promise<KiyakuData> {
  const abs = (u: string) => new URL(u, meta.baseUrl).toString();
  const jo: KiyakuDataJo[] = [];
  for (const j of p.jo) {
    const all = j.ko.map((k) => [k.text, ...k.go.map((g) => g.text)].join(' ')).join(' ');
    const ko: KiyakuDataKo[] = [];
    for (const k of j.ko) {
      const go: KiyakuDataGo[] = [];
      for (const g of k.go) go.push({ go: g.go, bassui: excerpt(g.text, 60), suchi: suchiOf(g.text), hash: await textHash(g.text) });
      ko.push({ ko: k.ko, bassui: excerpt(k.text, 60), suchi: suchiOf(k.text), hash: await textHash(k.text + k.go.map((g) => g.text).join('')), go });
    }
    jo.push({ jo: j.jo, midashi: j.midashi, hen: j.hen, sho: j.sho, setsu: j.setsu, bassui: excerpt(j.ko[0]?.text ?? '', 125), suchi: suchiOf(all), hash: await textHash(j.midashi + all), ko });
  }
  const betsuhyo = p.betsuhyo.filter((b, i, xs) => xs.findIndex((x) => x.ban === b.ban) === i).map((b) => ({ ban: b.ban, midashi: b.midashi, gazoUrl: b.images.slice(0, 2).map(abs) }));
  const { baseUrl: _b, ...m } = meta;
  return { schema: 'yataverse.ribo-jal.kiyaku/v1', ...m, jo, betsuhyo };
}
