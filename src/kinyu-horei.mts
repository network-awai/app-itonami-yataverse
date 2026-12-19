// e-Gov 法令API v2 (laws.e-gov.go.jp/api/2) JSON -> article-level records (codex:kinyu-horitsu-ontology-sql).
//
// Input is the `law_full_text` tree that `GET /api/2/law_data/{law_id}?law_full_text_format=json` returns.
// Only the 本則 (MainProvision) is read. Each 条 keeps its number (枝番 as `30-5`), 見出し, the 編/章/節 it sits
// in, and each 項 / 号 as plain text in memory; the ontology stores excerpts of at most 125 characters and the
// e-Gov URL, never a whole provision. Pure: no network, the caller passes the JSON it fetched.

export interface EgovNode { tag: string; attr?: Record<string, string>; children?: (EgovNode | string)[] }
export interface HoreiGo { go: string; text: string }
export interface HoreiKo { ko: number; text: string; go: HoreiGo[] }
export interface HoreiArticle { jo: string; joLabel: string; midashi: string | null; hen: string | null; sho: string | null; setsu: string | null; deleted: boolean; ko: HoreiKo[] }

export const EXCERPT_MAX = 125;

export function textOf(n: EgovNode | string | undefined, skip: ReadonlySet<string> = new Set()): string {
  if (n === undefined) return '';
  if (typeof n === 'string') return n;
  if (skip.has(n.tag)) return '';
  // Rt (ruby reading) is dropped; table cells and columns get a separator.
  if (n.tag === 'Rt') return '';
  const inner = (n.children ?? []).map((c) => textOf(c, skip)).join(n.tag === 'TableRow' || n.tag === 'ItemSentence' ? ' ' : '');
  return n.tag === 'Column' || n.tag === 'TableColumn' ? inner + ' ' : inner;
}

const clean = (s: string) => s.replace(/[\s　]+/g, ' ').trim();

/** Cut a short excerpt: at most `max` characters, ending at a sentence or clause boundary where possible. */
export function excerpt(s: string | null | undefined, max = EXCERPT_MAX): string | null {
  if (!s) return null;
  const t = clean(s);
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const at = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('、'));
  return (at > max * 0.6 ? cut.slice(0, at + 1) : cut) + '…';
}

/** 第三十条の五 -> 30-5 (from the API's Num attribute 30_5). */
export const joKey = (num: string) => num.replace(/_/g, '-');

function child(n: EgovNode, tag: string): EgovNode | undefined {
  return (n.children ?? []).find((c): c is EgovNode => typeof c !== 'string' && c.tag === tag);
}
function kids(n: EgovNode, tag: string): EgovNode[] {
  return (n.children ?? []).filter((c): c is EgovNode => typeof c !== 'string' && c.tag === tag);
}

function parseArticle(a: EgovNode, ctx: { hen: string | null; sho: string | null; setsu: string | null }): HoreiArticle {
  const num = a.attr?.Num ?? '';
  const caption = child(a, 'ArticleCaption');
  const title = child(a, 'ArticleTitle');
  const ko: HoreiKo[] = kids(a, 'Paragraph').map((p, i) => {
    const sentence = clean(textOf(child(p, 'ParagraphSentence')));
    const go: HoreiGo[] = kids(p, 'Item').map((it) => ({ go: joKey(it.attr?.Num ?? ''), text: clean(textOf(child(it, 'ItemSentence'))) }));
    return { ko: Number(p.attr?.Num ?? i + 1), text: sentence, go };
  });
  const midashi = caption ? clean(textOf(caption)).replace(/^[（(]|[）)]$/g, '') : null;
  return { jo: joKey(num), joLabel: clean(textOf(title)), midashi, ...ctx, deleted: a.attr?.Delete === 'true' || /^削除$/.test(ko[0]?.text ?? ''), ko };
}

/** Every 条 of the 本則, in document order. */
export function parseEgovLaw(lawFullText: EgovNode): HoreiArticle[] {
  const out: HoreiArticle[] = [];
  const walk = (n: EgovNode, ctx: { hen: string | null; sho: string | null; setsu: string | null }) => {
    for (const c of n.children ?? []) {
      if (typeof c === 'string') continue;
      if (c.tag === 'SupplProvision') continue;
      if (c.tag === 'Article') { out.push(parseArticle(c, ctx)); continue; }
      const t = (tag: string) => clean(textOf(child(c, tag)));
      if (c.tag === 'Part') walk(c, { hen: t('PartTitle') || null, sho: null, setsu: null });
      else if (c.tag === 'Chapter') walk(c, { ...ctx, sho: t('ChapterTitle') || null, setsu: null });
      else if (c.tag === 'Section') walk(c, { ...ctx, setsu: t('SectionTitle') || null });
      else if (c.tag === 'Subsection' || c.tag === 'Division') walk(c, ctx);
      else if (c.tag === 'LawBody' || c.tag === 'MainProvision') walk(c, ctx);
    }
  };
  walk(lawFullText, { hen: null, sho: null, setsu: null });
  return out;
}

export const egovLawUrl = (lawId: string) => `https://laws.e-gov.go.jp/law/${lawId}`;
export const egovArticleApiUrl = (lawId: string, jo: string) => `https://laws.e-gov.go.jp/api/2/law_data/${lawId}?elm=MainProvision-Article_${jo.replace(/-/g, '_')}`;
