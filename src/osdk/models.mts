// Load the committed compact models for the pinned ontologies.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { OntologyModel } from './model.mts';

export const MODEL_IDS = ['pc-7735hs-shipment', 'bot-execution', 'storage-worktree'] as const;

export function loadModels(ids: readonly string[] = MODEL_IDS): OntologyModel[] {
  return ids.map((id) => JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${id}.model.json`, import.meta.url)), 'utf8')));
}
