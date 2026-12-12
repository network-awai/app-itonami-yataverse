import { RE2JS } from 're2js';

const maxPatternLength = 1024;
const compiled = new WeakMap<{ value?: unknown }, RE2JS | null>();
const quoteRegex = (value: string) => value.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&');

function translate(pattern: string): string | undefined {
  let result = '';
  let quoted = false;
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const character = pattern[i];
    if (character === '\\') {
      const escaped = pattern[++i];
      if (escaped === undefined) return undefined;
      if (quoted) result += quoteRegex(escaped);
      else if ('dDsSwW'.includes(escaped)) result += '\\' + escaped;
      else if (/[a-z0-9]/iu.test(escaped)) return undefined;
      else if (inClass && escaped === '-') result += '\\-';
      else result += quoteRegex(escaped);
      continue;
    }
    if (!inClass && character === '"') {
      result += quoted ? ')' : '(?:';
      quoted = !quoted;
      continue;
    }
    if (quoted) {
      result += quoteRegex(character);
      continue;
    }
    if (inClass) {
      if (character === '[') return undefined;
      inClass = character !== ']';
    } else {
      if (character === '(' && pattern[i + 1] === '?') return undefined;
      if (character === '^' || character === '$') {
        result += '\\' + character;
        continue;
      }
      inClass = character === '[';
    }
    result += character;
  }
  return !quoted && !inClass ? result : undefined;
}

export function compileRegexFilter(filter: { value?: unknown }): RE2JS | undefined {
  const saved = compiled.get(filter);
  if (saved !== undefined) return saved ?? undefined;
  let regex: RE2JS | null = null;
  const value = filter.value;
  if (typeof value === 'string' && value.length <= maxPatternLength) {
    const pattern = translate(value);
    if (pattern !== undefined) {
      try {
        regex = RE2JS.compile(pattern, RE2JS.DOTALL);
      } catch {
        // An invalid or overly complex expression fails validation.
      }
    }
  }
  compiled.set(filter, regex);
  return regex ?? undefined;
}
