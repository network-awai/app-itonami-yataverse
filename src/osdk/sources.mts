import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The @osdk/maker definitions this server serves, from src/osdk/registry.json.
// Most live in workspaces that other agents use; they are read, hashed and
// copied, never written. An entry with "vendored" is compiled from a
// byte-for-byte copy committed in this repository instead (Yataverse item
// 538), so CI can reproduce its model without any other workspace; "source"
// then names the upstream folder that scripts/osdk/vendor-ontology.mts
// copies from.
export interface OntologySource {
  id: string;
  label: string;
  path: string;
  displayName: string;
  description: string;
}

export interface RegistryEntry {
  id: string;
  /** Folder under the workspaces root that holds ontology.mts (upstream, for vendored entries). */
  source: string;
  /** Repository-relative folder that holds the committed copy of ontology.mts. */
  vendored?: string;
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
    if (seen.has(entry.id)) throw new Error(`registry: duplicate id ${entry.id}`);
    seen.add(entry.id);
    return {
      id: entry.id, source: entry.source, ...(entry.vendored ? { vendored: entry.vendored } : {}),
      displayName: entry.displayName, description: entry.description,
    };
  });
}

export const REGISTRY: RegistryEntry[] = parseRegistry(JSON.parse(readFileSync(fileURLToPath(new URL('./registry.json', import.meta.url)), 'utf8')));

export const WORKSPACES = process.env.YATAVERSE_OSDK_WORKSPACES ?? `${os.homedir()}/github/workspaces`;
const repoRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

/** Upstream ontology.mts of a registry entry, under the workspaces root. */
export const upstreamPath = (entry: RegistryEntry) => `${WORKSPACES}/${entry.source}/ontology.mts`;

export const SOURCES: OntologySource[] = REGISTRY.map((entry) => ({
  id: entry.id,
  label: entry.source,
  path: entry.vendored ? path.join(repoRoot, entry.vendored, 'ontology.mts') : upstreamPath(entry),
  displayName: entry.displayName,
  description: entry.description,
}));
