// AWAI-4640: column-projection pushdown helper for the client SQL worker.
// Derives the minimal column set a SQL query touches so the CARv2 Range
// reader fetches only those pages (plus eid/class routing columns).
const STANDARD = ['eid','class','name','domain','rel_path','byte_size','line_count','symbol_count','export_count','comment_ratio','is_pure_form','has_exports','source_cid','tx_epoch'];
export function projectedColumnsForSql(sql: string): string[] {
  const lower = sql.toLowerCase();
  const touched = STANDARD.filter((c) => new RegExp('\\b' + c + '\\b').test(lower));
  const need = new Set<string>(['eid', 'class', ...touched]);
  // SELECT * needs everything.
  if (/select\s+\*/.test(lower)) return [...STANDARD];
  return STANDARD.filter((c) => need.has(c));
}
export function byteSizeRangeForSql(sql: string): { lo: bigint; hi: bigint } | undefined {
  const m = /byte_size\s*>=?\s*(\d+)/i.exec(sql);
  const m2 = /byte_size\s*<=?\s*(\d+)/i.exec(sql);
  if (!m && !m2) return undefined;
  const lo = m ? BigInt(m[1]) : 0n;
  const hi = m2 ? BigInt(m2[1]) + 1n : 1n << 62n;
  return { lo, hi };
}
