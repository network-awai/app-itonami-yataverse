// Only these published modules have been checked for the shared list and the
// independent per-client memoization of the ontology version (including retries).
import { createHash } from 'node:crypto';

const releases = new Set(['2.95.0', '2.96.0', '2.105.0']);
const digests = {
  esm: 'c9f85ce8642fcb472a4d574ddaa1e946cd00ed022cbdea87e7bcdb92b6ee4734',
  cjs: 'ecb4081744ab78cda6da55eae50e650893db7e4e79ce3d2261b403ba6f59db10',
};

export function isolateBulkCatalog(source: string, version: string, format: keyof typeof digests): string | undefined {
  if (!releases.has(version) || createHash('sha256').update(source).digest('hex') !== digests[format]) return;
  return source.replace('cachedAllOntologies ??=', 'const cachedAllOntologies =');
}
