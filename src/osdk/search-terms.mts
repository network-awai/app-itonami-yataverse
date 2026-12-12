export const searchTerms = (value: unknown) => String(value ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function areWithinEdits(expected: string[], other: string, limit: number): boolean {
  const actual = [...other];
  if (Math.abs(expected.length - actual.length) > limit) return false;
  const size = actual.length;
  const outside = limit + 1;
  let before = new Int32Array(size + 2);
  let prev = new Int32Array(size + 2).fill(outside);
  let row = new Int32Array(size + 2).fill(outside);
  for (let j = 0; j <= Math.min(size, limit); j++) prev[j] = j;
  // Adjacent transpositions are one edit. Only the band reachable within the limit is visited.
  for (let i = 1; i <= expected.length; i++) {
    const lo = Math.max(1, i - limit);
    const hi = Math.min(size, i + limit);
    row[lo - 1] = lo === 1 ? i : outside;
    row[hi + 1] = outside;
    for (let j = lo; j <= hi; j++) {
      const cost = expected[i - 1] === actual[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && expected[i - 1] === actual[j - 2] && expected[i - 2] === actual[j - 1]) {
        row[j] = Math.min(row[j], before[j - 2] + 1);
      }
    }
    [before, prev, row] = [prev, row, before];
  }
  return prev[size] <= limit;
}

export function compileFuzzyTerm(term: string, maxEdits?: number): (word: string) => boolean {
  const expected = [...term];
  // AUTO:3,6 gives short terms exact matching and allows more edits on longer terms.
  const edits = maxEdits ?? (expected.length < 3 ? 0 : expected.length < 6 ? 1 : 2);
  if (!edits) return word => word === term;
  return word => word === term || areWithinEdits(expected, word, edits);
}

type TermSearch = { type?: unknown; value?: unknown; fuzzy?: unknown; analyzerSelection?: unknown };

const termOperators = new Set([
  'containsAllTerms', 'containsAnyTerm', 'containsAllTermsInOrder',
  'containsAllTermsInOrderPrefixLastTerm', 'startsWith',
]);
const compiledTermQueries = new WeakMap<TermSearch, (value: unknown) => boolean>();

export function isTermSearch(type: unknown): boolean {
  return typeof type === 'string' && termOperators.has(type);
}

export function supportsTermSearch({ type, value, fuzzy, analyzerSelection }: TermSearch): boolean {
  return isTermSearch(type) && typeof value === 'string'
    && (analyzerSelection === undefined || analyzerSelection === 'BASE_ANALYZER' || analyzerSelection === 'PHONETIC_ANALYZER')
    && (fuzzy === undefined || (typeof fuzzy === 'boolean' && (type === 'containsAnyTerm' || type === 'containsAllTerms')))
    && (fuzzy !== true || analyzerSelection !== 'PHONETIC_ANALYZER');
}

export function matchesTextTerms(query: TermSearch, value: unknown): boolean {
  let test = compiledTermQueries.get(query);
  if (!test) {
    const required = [...new Set(searchTerms(query.value))].map(term => ({
      term, approximate: query.fuzzy === true ? compileFuzzyTerm(term) : undefined,
    }));
    test = actual => {
      const available = new Set(searchTerms(actual));
      const matches = ({ term, approximate }: typeof required[number]) => {
        if (available.has(term)) return true;
        if (approximate) {
          for (const candidate of available) if (approximate(candidate)) return true;
        }
        return false;
      };
      return query.type === 'containsAllTerms' ? required.every(matches) : required.some(matches);
    };
    compiledTermQueries.set(query, test);
  }
  return test(value);
}
