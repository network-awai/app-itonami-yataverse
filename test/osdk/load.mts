// Shared loaders for the OSDK loopback tests and scripts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { withCriteriaOverlay, type OntologyModel } from '../../src/osdk/model.mts';
import { loadModels } from '../../src/osdk/models.mts';
import type { Overlay } from './conformance-cases.mts';

export function loadOverlay(): Overlay {
  const raw = JSON.parse(readFileSync(fileURLToPath(new URL('./criteria-overlay.json', import.meta.url)), 'utf8'));
  delete raw.$comment;
  return raw;
}

export function deleteProbe(): OntologyModel {
  return JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/delete-probe.model.json', import.meta.url)), 'utf8'));
}

/** The three pinned ontologies plus the delete probe, with the conformance overlay applied. */
export function conformanceModels(overlay = loadOverlay()): OntologyModel[] {
  return [...loadModels(), deleteProbe()].map((model) => withCriteriaOverlay(model, overlay[model.id] as never));
}

/** Test-only ontology with closed allowedValues (oneOf) parameters (Spec Gap #3). */
export function oneOfProbe(): OntologyModel {
  return JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/oneof-probe.model.json', import.meta.url)), 'utf8'));
}
