import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makerNamespace } from './maker-namespace.mts';
import { parseResidentProfile, type ResidentProfile } from './model.mts';

// The @osdk/maker definitions this server serves, from src/osdk/registry.json.
// Most live in workspaces that other agents use; they are read, hashed and
// copied, never written. An entry with "vendored" is compiled from a
// byte-for-byte copy committed in this repository instead (Yataverse item
// 538), so CI can reproduce its model without any other workspace; "source"
// then names the upstream folder that scripts/osdk/vendor-ontology.mts
// copies from.

export interface OntologySource {
  apiNamespace?: string;
  id: string;
  label: string;
  path: string;
  displayName: string;
  description: string;
  /** Vendored folder whose files (the entry's relative-import closure) compile together. */
  vendoredRoot?: string;
}

/** A source pinned to a git commit, fetched read-only by scripts/osdk/accept-ontology.mts. */
export interface GitUpstream {
  /** owner/name on github.com. */
  repo: string;
  /** Full 40-character commit SHA. */
  commit: string;
  /** Path of the maker entry file inside the repository. */
  path: string;
}

export interface RegistryEntry {
  /** Explicit Maker prefix, separate from the registry id and workspace prefix. */
  apiNamespace?: string;
  id: string;
  /** Folder under the workspaces root that holds ontology.mts (upstream, for vendored entries). */
  source: string;
  /** Repository-relative folder that holds the committed copy of ontology.mts. */
  vendored?: string;
  /**
   * Maker entry file inside the vendored folder (default ontology.mts). Only
   * with "vendored". A .json entry is already-compiled maker ontology IR (an
   * IR document, or a Kanji S-form export whose "ontologyIr" holds it) and is
   * compiled without running maker (Yataverse item 889).
   */
  entry?: string;
  /** Git upstream of a vendored entry (cloud-itonami acceptance, Yataverse item 543). */
  upstream?: GitUpstream;
  /** Former apiNames that still resolve to this ontology and its store (Yataverse item 543). */
  aliases?: string[];
  /**
   * What the resident server serves of this ontology (Yataverse item 757).
   * Without it the resident server serves every object type and action, as
   * before; a new cloud-itonami entry must have one (pnpm osdk:accept stage).
   */
  resident?: ResidentProfile;
  displayName: string;
  description: string;
}

const ID = /^[a-z][a-z0-9-]{0,62}$/;

/** Parse and validate the registry document. Ids must be unique lowercase slugs. */
export function parseRegistry(document: unknown): RegistryEntry[] {
  const list = (document as { ontologies?: unknown })?.ontologies;
  if (!Array.isArray(list) || !list.length) throw new Error('registry: "ontologies" must be a non-empty array');
  const seen = new Set<string>();
  return list.map((entry: any, index) => {
    for (const key of ['id', 'source', 'displayName', 'description']) {
      if (typeof entry?.[key] !== 'string' || !entry[key]) throw new Error(`registry entry ${index}: "${key}" must be a non-empty string`);
    }
    if (!ID.test(entry.id)) throw new Error(`registry entry ${index}: id ${JSON.stringify(entry.id)} must match ${ID}`);
    if (entry.source.startsWith('/') || entry.source.split('/').includes('..')) throw new Error(`registry entry ${entry.id}: source must be a relative folder without ..`);
    if (entry.vendored !== undefined && (typeof entry.vendored !== 'string' || !entry.vendored || entry.vendored.startsWith('/') || entry.vendored.split('/').includes('..'))) {
      throw new Error(`registry entry ${entry.id}: vendored must be a relative folder without ..`);
    }
    const relative = (value: unknown) => typeof value === 'string' && !!value && !value.startsWith('/') && !value.split('/').includes('..');
    if (entry.entry !== undefined && (!entry.vendored || !relative(entry.entry) || !/\.(m?ts|m?js|json)$/.test(entry.entry))) {
      throw new Error(`registry entry ${entry.id}: entry must be a relative .mts/.ts/.mjs/.js/.json path inside a vendored folder`);
    }
    if (entry.apiNamespace !== undefined && entry.entry?.endsWith('.json')) {
      throw new Error('apiNamespace requires a Maker source, not compiled IR');
    }
    if (entry.upstream !== undefined) {
      const up = entry.upstream;
      if (!entry.vendored) throw new Error(`registry entry ${entry.id}: upstream needs a vendored copy`);
      if (typeof up?.repo !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(up.repo)) throw new Error(`registry entry ${entry.id}: upstream.repo must be owner/name`);
      if (typeof up?.commit !== 'string' || !/^[0-9a-f]{40}$/.test(up.commit)) throw new Error(`registry entry ${entry.id}: upstream.commit must be a full commit SHA`);
      if (!relative(up?.path)) throw new Error(`registry entry ${entry.id}: upstream.path must be a relative path without ..`);
    }
    if (entry.aliases !== undefined && (!Array.isArray(entry.aliases) || !entry.aliases.every((alias: unknown) => typeof alias === 'string' && ID.test(alias)))) {
      throw new Error(`registry entry ${entry.id}: aliases must be a list of ids matching ${ID}`);
    }
    const resident = entry.resident !== undefined ? parseResidentProfile(entry.resident, `registry entry ${entry.id}`) : undefined;
    for (const name of [entry.id, ...(entry.aliases ?? [])]) {
      if (seen.has(name)) throw new Error(`registry: duplicate id ${name}`);
      seen.add(name);
    }
    return {
      ...(entry.apiNamespace !== undefined ? { apiNamespace: makerNamespace(entry.apiNamespace) } : {}),
      id: entry.id, source: entry.source, ...(entry.vendored ? { vendored: entry.vendored } : {}),
      ...(entry.entry ? { entry: entry.entry } : {}),
      ...(entry.upstream ? { upstream: { repo: entry.upstream.repo, commit: entry.upstream.commit, path: entry.upstream.path } } : {}),
      ...(entry.aliases?.length ? { aliases: [...entry.aliases] } : {}),
      ...(resident ? { resident } : {}),
      displayName: entry.displayName, description: entry.description,
    };
  });
}

export const REGISTRY: RegistryEntry[] = parseRegistry(JSON.parse(readFileSync(fileURLToPath(new URL('./registry.json', import.meta.url)), 'utf8')));

export const WORKSPACES = process.env.YATAVERSE_OSDK_WORKSPACES ?? `${os.homedir()}/github/workspaces`;
const repoRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

/** Upstream entry file (ontology.mts unless "entry" names another) of a registry entry, under the workspaces root. */
export const upstreamPath = (entry: RegistryEntry) => `${WORKSPACES}/${entry.source}/${entry.entry ?? 'ontology.mts'}`;

export const SOURCES: OntologySource[] = REGISTRY.map((entry) => ({
  id: entry.id,
  label: entry.source,
  ...(entry.apiNamespace ? { apiNamespace: entry.apiNamespace } : {}),
  path: entry.vendored ? path.join(repoRoot, entry.vendored, entry.entry ?? 'ontology.mts') : upstreamPath(entry),
  ...(entry.vendored ? { vendoredRoot: path.join(repoRoot, entry.vendored) } : {}),
  displayName: entry.displayName,
  description: entry.description,
}));
