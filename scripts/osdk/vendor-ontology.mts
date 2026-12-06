// Copy a registry entry's upstream @osdk/maker source into the repository
// (Yataverse item 538), or check that the committed copy still matches.
//
//   node scripts/osdk/vendor-ontology.mts <id>       copy upstream -> vendored folder
//   node scripts/osdk/vendor-ontology.mts --check    compare every vendored entry
//
// Only entries with "vendored" in src/osdk/registry.json are handled. The
// upstream workspace is read, never written. The copy is byte for byte and
// PROVENANCE.json records its sha256, so `pnpm osdk:compile` and CI build the
// model from the committed copy alone. --check reports drift and exits 1; an
// upstream folder that is absent (CI, other hosts) is reported and skipped.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGISTRY, upstreamPath } from '../../src/osdk/sources.mts';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const check = process.argv.includes('--check');
const selector = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
const entries = REGISTRY.filter((entry) => entry.vendored && (!selector || entry.id === selector));
if (!entries.length) throw new Error(selector ? `${selector} is not a vendored registry entry` : 'no vendored registry entries');

let failed = false;
for (const entry of entries) {
  if (entry.upstream) {
    // Pinned to a git commit by `pnpm osdk:accept stage` (Yataverse item 543):
    // the commit does not drift, so check only that the committed closure
    // still matches the sha256 of every file PROVENANCE.json lists.
    const folder = path.join(root, entry.vendored!);
    const provenance = JSON.parse(readFileSync(path.join(folder, 'PROVENANCE.json'), 'utf8'));
    const bad = Object.entries<string>(provenance.files ?? {}).filter(([file, digest]) => !existsSync(path.join(folder, file)) || sha256(readFileSync(path.join(folder, file))) !== digest);
    if (bad.length || provenance.upstream?.commit !== entry.upstream.commit) failed = true;
    if (!check) console.log(`${entry.id}: pinned to ${entry.upstream.repo}@${entry.upstream.commit}; refresh it with pnpm osdk:accept stage --update`);
    else console.log(`${entry.id}: ${bad.length ? `files differ from PROVENANCE.json: ${bad.map(([file]) => file).join(', ')}` : `matches ${entry.upstream.repo}@${entry.upstream.commit.slice(0, 12)}`}`);
    continue;
  }
  const folder = path.join(root, entry.vendored!);
  const copy = path.join(folder, 'ontology.mts');
  const provenanceFile = path.join(folder, 'PROVENANCE.json');
  const upstream = upstreamPath(entry);
  const committed = existsSync(copy) ? readFileSync(copy) : undefined;
  const provenance = existsSync(provenanceFile) ? JSON.parse(readFileSync(provenanceFile, 'utf8')) : undefined;
  if (committed && provenance?.sha256 !== sha256(committed)) {
    failed = true;
    console.log(`${entry.id}: PROVENANCE.json sha256 does not match the committed copy`);
  }
  if (!existsSync(upstream)) {
    console.log(`${entry.id}: upstream ${entry.source}/ontology.mts not present on this host; committed copy ${committed ? sha256(committed) : 'MISSING'}`);
    if (!committed) failed = true;
    continue;
  }
  const bytes = readFileSync(upstream);
  if (check) {
    const same = committed !== undefined && committed.equals(bytes);
    if (!same) failed = true;
    console.log(`${entry.id}: ${same ? 'matches upstream' : 'DRIFTED from upstream'} (upstream sha256 ${sha256(bytes)})`);
    continue;
  }
  mkdirSync(folder, { recursive: true });
  writeFileSync(copy, bytes);
  writeFileSync(provenanceFile, JSON.stringify({
    id: entry.id,
    upstream: `${entry.source}/ontology.mts`,
    upstreamRoot: 'YATAVERSE_OSDK_WORKSPACES (default ~/github/workspaces)',
    sha256: sha256(bytes),
    note: 'Byte-for-byte copy. Do not edit here; change upstream and run pnpm osdk:vendor <id>, then pnpm osdk:compile <id>.',
  }, null, 2) + '\n');
  console.log(`${entry.id}: copied ${bytes.length} bytes, sha256 ${sha256(bytes)}`);
}
if (failed) process.exit(1);
