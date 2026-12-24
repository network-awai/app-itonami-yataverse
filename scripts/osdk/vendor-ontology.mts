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
const SUMMARY_FILE = 'yataverse-model.json';
const SUMMARY_SCHEMA = 'yataverse.osdk-model.v1';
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
  const entryFile = entry.entry ?? 'ontology.mts';
  const copy = path.join(folder, entryFile);
  const provenanceFile = path.join(folder, 'PROVENANCE.json');
  const upstream = upstreamPath(entry);
  // A compiled-IR export (Yataverse item 889) travels with the demo rows Kanji
  // exported next to it (<name>-model.json -> <name>-rows.jsonl); both are
  // copied byte for byte and listed in PROVENANCE.json "files".
  const rowsFile = entryFile.endsWith('-model.json') ? entryFile.replace(/-model\.json$/, '-rows.jsonl') : undefined;
  const committed = existsSync(copy) ? readFileSync(copy) : undefined;
  const provenance = existsSync(provenanceFile) ? JSON.parse(readFileSync(provenanceFile, 'utf8')) : undefined;
  if (committed && provenance?.sha256 !== sha256(committed)) {
    failed = true;
    console.log(`${entry.id}: PROVENANCE.json sha256 does not match the committed copy`);
  }
  const badFiles = Object.entries<string>(provenance?.files ?? {}).filter(([file, digest]) => !existsSync(path.join(folder, file)) || sha256(readFileSync(path.join(folder, file))) !== digest);
  if (badFiles.length) {
    failed = true;
    console.log(`${entry.id}: files differ from PROVENANCE.json: ${badFiles.map(([file]) => file).join(', ')}`);
  }
  if (!existsSync(upstream)) {
    console.log(`${entry.id}: upstream ${entry.source}/${entryFile} not present on this host; committed copy ${committed ? sha256(committed) : 'MISSING'}`);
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
  mkdirSync(path.dirname(copy), { recursive: true });
  writeFileSync(copy, bytes);
  const files: Record<string, string> = {};
  let exportMeta: Record<string, unknown> = {};
  if (entryFile.endsWith('.json')) {
    files[entryFile] = sha256(bytes);
    const document = JSON.parse(bytes.toString('utf8'));
    if (document.ontologyIr) {
      exportMeta = {
        ontologyRid: document.ontologyRid, apiName: document.apiName, formalProfile: document.formalProfile,
        vocabularyConstraint: document.vocabularyConstraint, sourceBlockCids: document.sourceBlockCids,
        counts: { objectTypes: document.objectTypeCount, directedLinks: document.linkTypeCount, actionTypes: document.actionTypeCount },
      };
    }
    const upstreamRows = rowsFile && path.join(path.dirname(upstream), path.basename(rowsFile));
    if (rowsFile && upstreamRows && existsSync(upstreamRows)) {
      const rowBytes = readFileSync(upstreamRows);
      writeFileSync(path.join(folder, rowsFile), rowBytes);
      files[rowsFile] = sha256(rowBytes);
    }
  } else {
    // A maker source may sit next to a yataverse.osdk-model.v1 summary that
    // names its object, link and action types and pins the source sha256
    // (Yataverse item 930). It is copied byte for byte so osdk:compile can
    // refuse a model that disagrees with it. Rows are not vendored: they are a
    // live export loaded by osdk:sync, not a fixture.
    const upstreamSummary = path.join(path.dirname(upstream), SUMMARY_FILE);
    const summary = existsSync(upstreamSummary) ? readFileSync(upstreamSummary) : undefined;
    const document = summary && JSON.parse(summary.toString('utf8'));
    if (document?.schemaVersion === SUMMARY_SCHEMA && document.ontologyMtsSha256 === sha256(bytes)) {
      writeFileSync(path.join(path.dirname(copy), SUMMARY_FILE), summary!);
      files[path.posix.join(path.dirname(entryFile), SUMMARY_FILE)] = sha256(summary!);
      exportMeta = {
        ontologyRid: document.ontologyRid, apiName: document.apiName,
        counts: { objectTypes: document.objectTypes.length, linkTypes: document.linkTypes.length, actionTypes: document.actionTypes.length },
      };
    } else if (document?.schemaVersion === SUMMARY_SCHEMA) {
      throw new Error(`${entry.id}: upstream ${SUMMARY_FILE} pins ontology.mts ${document.ontologyMtsSha256}, but the source is ${sha256(bytes)}; re-export upstream first`);
    }
  }
  writeFileSync(provenanceFile, JSON.stringify({
    id: entry.id,
    upstream: `${entry.source}/${entryFile}`,
    upstreamRoot: 'YATAVERSE_OSDK_WORKSPACES (default ~/github/workspaces)',
    sha256: sha256(bytes),
    ...(Object.keys(files).length ? { files } : {}),
    ...exportMeta,
    // Kept across a refresh: osdk:compile compares the new criteria with it (AWAI-4323).
    ...(provenance?.actionCriteria ? { actionCriteria: provenance.actionCriteria } : {}),
    note: 'Byte-for-byte copy. Do not edit here; change upstream and run pnpm osdk:vendor <id>, then pnpm osdk:compile <id>.',
  }, null, 2) + '\n');
  console.log(`${entry.id}: copied ${Object.keys(files).length > 1 ? Object.entries(files).map(([file, digest]) => `${file} sha256 ${digest}`).join(', ') : `${bytes.length} bytes, sha256 ${sha256(bytes)}`}`);
}
if (failed) process.exit(1);
