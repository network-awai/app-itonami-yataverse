import { compileFuzzyTerm, searchTerms } from './search-terms.mts';

type Span = { start: number; end: number; gaps: number };
type TokenIndex = Map<string, Span[]>;
type Rule = { key: string; find: (index: TokenIndex) => Span[]; alternatives?: Rule[] };
type IntervalFilter = (value: string) => boolean;

const maxAlternatives = 128;
const compiled = new WeakMap<{ rule?: unknown }, IntervalFilter | null>();

function indexTerms(value: string): TokenIndex {
  const index: TokenIndex = new Map();
  for (const [start, term] of searchTerms(value).entries()) {
    const span = { start, end: start + 1, gaps: 0 };
    const positions = index.get(term);
    if (positions) positions.push(span);
    else index.set(term, [span]);
  }
  return index;
}

/** Retain spans that do not strictly enclose a smaller match. */
function minimal(spans: Span[]): Span[] {
  spans.sort((a, b) => b.start - a.start || a.end - b.end || a.gaps - b.gaps);
  const result: Span[] = [];
  let right = Infinity;
  for (const span of spans) {
    if (span.end >= right) continue;
    result.push(span);
    right = span.end;
  }
  return result.reverse();
}

function orderedSpans(children: readonly Span[][]): Span[] {
  const positions = children.map(() => 0);
  const result: Span[] = [];
  for (const first of children[0]) {
    let end = first.end;
    let gaps = 0;
    for (let i = 1; i < children.length; i++) {
      const spans = children[i];
      while (spans[positions[i]]?.start < end) positions[i]++;
      const next = spans[positions[i]];
      if (!next) return result;
      gaps += next.start - end;
      end = next.end;
    }
    result.push({ start: first.start, end, gaps });
  }
  return result;
}

function unorderedSpans(children: readonly Span[][], repetitions: readonly boolean[]): Span[] {
  const positions = children.map(() => 0);
  const result: Span[] = [];
  // Advance the leftmost list to enumerate candidate windows without forming combinations.
  while (true) {
    let left = 0;
    let start = Infinity;
    let end = 0;
    let width = 0;
    for (let i = 0; i < children.length; i++) {
      const span = children[i][positions[i]];
      if (!span) return result;
      if (span.start < start) {
        left = i;
        start = span.start;
      }
      end = Math.max(end, span.end);
      // A repeated rule groups sibling occurrences for the sweep. Its internal
      // gaps still belong to this conjunction.
      width += span.end - span.start - (repetitions[i] ? span.gaps : 0);
    }
    result.push({ start, end, gaps: Math.max(0, end - start - width) });
    positions[left]++;
  }
}

function conjunction(children: Rule[], ordered: boolean, maxGaps: number): Rule {
  const groups: { rule: Rule; count: number }[] = [];
  if (ordered) {
    for (const rule of children) groups.push({ rule, count: 1 });
  } else {
    const distinct = new Map<string, { rule: Rule; count: number }>();
    for (const rule of children) {
      const group = distinct.get(rule.key);
      if (group) group.count++;
      else distinct.set(rule.key, { rule, count: 1 });
    }
    groups.push(...distinct.values());
  }
  const repetitions = groups.map(group => group.count > 1);
  return {
    key: "[" + JSON.stringify(['all', ordered, maxGaps]) + "," + children.map(rule => rule.key).join(',') + "]",
    find(index) {
      const lists = groups.map(({ rule, count }) => {
        const spans = rule.find(index);
        // Identical unordered rules require separate occurrences.
        return count === 1 ? spans : minimal(orderedSpans(Array<Span[]>(count).fill(spans)));
      });
      if (lists.length === 1) return lists[0].filter(span => span.gaps <= maxGaps);
      const spans = ordered ? orderedSpans(lists) : unorderedSpans(lists, repetitions);
      return minimal(spans).filter(span => span.gaps <= maxGaps);
    },
  };
}

function termRule(term: string, prefix = false, edits = 0): Rule {
  const key = JSON.stringify([term, prefix, edits]);
  if (!prefix && edits === 0) return { key, find: index => index.get(term) ?? [] };
  const matches = prefix ? (word: string) => word.startsWith(term) : compileFuzzyTerm(term, edits);
  return {
    key,
    find(index) {
      const spans: Span[] = [];
      for (const [word, positions] of index) {
        if (matches(word)) for (const position of positions) spans.push(position);
      }
      return spans.sort((a, b) => a.start - b.start);
    },
  };
}

function disjunction(alternatives: Rule[], key: string): Rule {
  return { key, alternatives, find: index => minimal(alternatives.flatMap(rule => rule.find(index))) };
}

function combineRules(children: Rule[], ordered: boolean, maxGaps: number): Rule | undefined {
  if (!children.some(child => child.alternatives)) return conjunction(children, ordered, maxGaps);
  // A shorter OR match can enclose less text but leave an invalid gap in its parent.
  // Keep the alternatives separate until the parent's positional constraints run.
  let sequences: Rule[][] = [[]];
  for (const child of children) {
    const choices = child.alternatives ?? [child];
    if (sequences.length * choices.length > maxAlternatives) return undefined;
    sequences = sequences.flatMap(sequence => choices.map(rule => [...sequence, rule]));
  }
  const key = '[' + JSON.stringify(['all', ordered, maxGaps]) + ',' + children.map(rule => rule.key).join(',') + ']';
  return disjunction(sequences.map(sequence => conjunction(sequence, ordered, maxGaps)), key);
}

function compileRule(raw: unknown): Rule | undefined {
  let complexity = 128;
  function build(value: unknown, depth: number): Rule | undefined {
    if (depth > 12 || --complexity < 0 || value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const { type, query, term, fuzziness, ordered, maxGaps, rules } = value as Record<string, unknown>;
    if (type === 'fuzzy') {
      if (typeof term !== 'string' || (fuzziness !== undefined && fuzziness !== 0 && fuzziness !== 1 && fuzziness !== 2)) return undefined;
      const terms = searchTerms(term);
      return terms.length === 1 ? termRule(terms[0], false, Number(fuzziness ?? 2)) : undefined;
    }
    if (type !== 'prefixOnLastToken' && type !== 'match' && type !== 'allOf' && type !== 'anyOf') return undefined;
    if (type === 'match' || type === 'allOf') {
      if (typeof ordered !== 'boolean'
          || (maxGaps !== undefined && (typeof maxGaps !== 'number' || !Number.isSafeInteger(maxGaps) || maxGaps < -1))) return undefined;
    }
    const gapLimit = typeof maxGaps === 'number' && maxGaps >= 0 ? maxGaps : Infinity;
    if (type === 'match' || type === 'prefixOnLastToken') {
      if (typeof query !== 'string') return undefined;
      const terms = searchTerms(query);
      complexity -= terms.length;
      if (!terms.length || complexity < 0) return undefined;
      const prefix = type === 'prefixOnLastToken';
      return conjunction(terms.map((word, i) => termRule(word, prefix && i === terms.length - 1)),
        prefix || ordered === true, prefix ? 0 : gapLimit);
    }
    if (!Array.isArray(rules) || !rules.length || rules.length > complexity) return undefined;
    const children: Rule[] = [];
    for (const item of rules) {
      const child = build(item, depth + 1);
      if (!child) return undefined;
      children.push(child);
    }
    if (type === 'allOf') return combineRules(children, ordered === true, gapLimit);
    const alternatives = children.flatMap(child => child.alternatives ?? [child]);
    return alternatives.length <= maxAlternatives
      ? disjunction(alternatives, '["any",' + children.map(child => child.key).join(',') + ']')
      : undefined;
  }
  return build(raw, 0);
}

function compilePhrasePrefix(value: unknown): IntervalFilter | null {
  if (typeof value !== 'string') return null;
  const exact = searchTerms(value);
  const prefix = exact.pop();
  if (prefix === undefined) return null;
  // Resume an overlapping phrase without revisiting input tokens.
  const fallback = new Array<number>(exact.length).fill(0);
  for (let i = 1, matched = 0; i < exact.length; i++) {
    while (matched > 0 && exact[matched] !== exact[i]) matched = fallback[matched - 1];
    if (exact[matched] === exact[i]) matched++;
    fallback[i] = matched;
  }
  return text => {
    let matched = 0;
    for (const term of searchTerms(text)) {
      if (matched === exact.length && term.startsWith(prefix)) return true;
      while (matched > 0 && exact[matched] !== term) matched = fallback[matched - 1];
      if (exact[matched] === term) matched++;
    }
    return false;
  };
}

export function compileIntervalFilter(filter: { rule?: unknown; value?: unknown; type?: unknown }): IntervalFilter | undefined {
  if (!compiled.has(filter)) {
    if (filter.type === 'startsWith' || filter.type === 'containsAllTermsInOrderPrefixLastTerm') {
      compiled.set(filter, compilePhrasePrefix(filter.value));
    } else {
      const rule = compileRule(filter.rule);
      compiled.set(filter, rule ? value => rule.find(indexTerms(value)).length > 0 : null);
    }
  }
  return compiled.get(filter) ?? undefined;
}
