// Load the committed compact models for the registered ontologies (src/osdk/registry.json).
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { OntologyModel } from './model.mts';
import { REGISTRY } from './sources.mts';

export const MODEL_IDS: readonly string[] = REGISTRY.map((entry) => entry.id);

export function loadModels(ids: readonly string[] = MODEL_IDS): OntologyModel[] {
  return ids.map((id) => {
    const file = fileURLToPath(new URL(`./fixtures/${id}.model.json`, import.meta.url));
    if (!existsSync(file)) throw new Error(`ontology ${id} is registered but ${file} is missing; run pnpm osdk:compile ${id} in a task worktree`);
    const model = JSON.parse(readFileSync(file, 'utf8')) as OntologyModel;
    if (model.id !== id) throw new Error(`${file} holds ontology ${model.id}, expected ${id}`);
    const aliases = REGISTRY.find((entry) => entry.id === id)?.aliases;
    return aliases?.length ? { ...model, aliases } : model;
  });
}
