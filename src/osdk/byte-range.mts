type RangeResult = { start: number; end: number } | { unsatisfiable: true } | null;

/** Parse one inclusive byte range. An unsupported or malformed range is ignored. */
export function byteRange(range: string | null, length: number, allowSuffix = true): RangeResult {
  if (range === null) return null;
  const match = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(range.trim());
  if (!match) return null;
  const [, first, last] = match;
  if (!first) {
    if (!allowSuffix || !last) return null;
    const size = Number(last);
    return size === 0 || length === 0 ? { unsatisfiable: true } : { start: Math.max(0, length - size), end: length - 1 };
  }
  const start = Number(first);
  if (last && Number(last) < start) return null;
  if (start >= length) return { unsatisfiable: true };
  return { start, end: last ? Math.min(Number(last), length - 1) : length - 1 };
}
