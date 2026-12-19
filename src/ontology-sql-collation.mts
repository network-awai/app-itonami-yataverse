// Locale-aware ORDER BY for Yataverse Ontology SQL (codex:ontology-sql-collate).
//
// `ORDER BY expr COLLATE 'ja-JP' [ASC|DESC] [NULLS FIRST|LAST]` compares two Utf8 sort keys with
// Intl.Collator(tag, { usage: 'sort', sensitivity: 'variant' }). Unicode extension keys in the tag
// (`-u-co-phonebk`, `-u-kn-true`, `-u-kf-upper`) select ICU options. Every other pair of values (NULLs,
// numbers, timestamps, mixed types) compares exactly as before through compareValues.
//
// Intl.Collator has no sort key, so the collation is a comparator on the ORDER BY spec, not a
// value transformation. See docs/ontology-sql-i18n.md.
import { canonicalLanguageTag } from './ontology-sql-mf2.mts';

export const SQL_COLLATION_OPTIONS = Object.freeze({ usage: 'sort', sensitivity: 'variant' } as const);
export const SQL_COLLATION_ERROR = 'sql-invalid-language-tag';
const MAX_CACHED_COLLATORS = 64;
const collators = new Map<string, Intl.Collator>();

/**
 * Canonical BCP 47 tag of a COLLATE clause. Fails closed (`sql-invalid-language-tag`) for a malformed tag
 * and for a tag the runtime's ICU data has no collation for (`xx`, `und`), so a typo never silently sorts in
 * root order.
 */
export function collationLanguageTag(raw: unknown, fail: (code: string, message: string) => never): string {
  const tag = canonicalLanguageTag(raw);
  if (tag === null) fail(SQL_COLLATION_ERROR, `COLLATE requires a BCP 47 language tag, got ${JSON.stringify(raw)}`);
  let supported: string[] = [];
  try {
    supported = Intl.Collator.supportedLocalesOf(tag);
  } catch {
    supported = [];
  }
  if (supported.length === 0) fail(SQL_COLLATION_ERROR, `COLLATE ${JSON.stringify(tag)} has no collation in this runtime`);
  return tag;
}

/** Shared Intl.Collator for a canonical tag (bounded cache). */
export function sqlCollator(tag: string): Intl.Collator {
  let collator = collators.get(tag);
  if (!collator) {
    if (collators.size >= MAX_CACHED_COLLATORS) collators.delete(collators.keys().next().value as string);
    collator = new Intl.Collator(tag, SQL_COLLATION_OPTIONS);
    collators.set(tag, collator);
  }
  return collator;
}

/** Collator of a compiled ORDER BY spec, or null without COLLATE. */
export function specCollator(spec: { collation?: string | null } | null | undefined): Intl.Collator | null {
  return spec?.collation ? sqlCollator(spec.collation) : null;
}

/**
 * Compare two non-NULL sort keys. Two strings use the collator; a collator tie between different strings
 * (canonically equivalent or ignorable code points) falls back to the code-point order, so the sort stays
 * total and deterministic. Anything else uses `fallback` (compareValues).
 */
export function compareCollated(a: unknown, b: unknown, collator: Intl.Collator | null,
  fallback: (a: unknown, b: unknown) => number): number {
  if (collator && typeof a === 'string' && typeof b === 'string') {
    const c = collator.compare(a, b);
    if (c !== 0 || a === b) return c;
  }
  return fallback(a, b);
}
