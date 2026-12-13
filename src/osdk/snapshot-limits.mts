import { DEFAULT_LIMITS as ONTOLOGY_LIMITS } from '../ontology.mts';

/** Hard upper bounds for unauthenticated public Worker requests (callers can only tighten). */
export const WORKER_SNAPSHOT_LIMITS = Object.freeze({
  maxObjectTypes: 128,
  maxConnectors: 128,
  maxFacts: 10_000,
  maxQuads: 50_000,
  maxJoins: 64,
  maxJoinedRows: 25_000,
  maxBranches: 32,
  maxBranchEdits: 512,
  maxBlocks: 64,
  maxBytes: 8 * 1024 * 1024,
});

// Foundry reads resolve deployment-pinned CIDs and enforce their source's access boundary.
// Permit multiple 10,000-object pages within the ontology format limits.
// Keep public reads, Dataset rows and file changes at their existing limits.
export const FOUNDRY_SNAPSHOT_LIMITS = Object.freeze({
  ...WORKER_SNAPSHOT_LIMITS,
  maxOntologyFacts: ONTOLOGY_LIMITS.maxFacts,
  // Deployment-pinned object snapshots may carry a large RDF projection.
  // The block budget excludes bounded CAR framing for encrypted reads.
  objectPayload: Object.freeze({
    // Bound decoded source facts independently of per-query work.
    maxOntologyFacts: 100_000,
    maxBytes: ONTOLOGY_LIMITS.maxBytes,
    maxQuads: 400_000,
    // Bound total decode work to 256 one-MiB frames. Stored bytes, scalar
    // size and row count are independently bounded.
    packed: Object.freeze({ maxBytes: 256 * 1024 * 1024, maxLegacyQuads: ONTOLOGY_LIMITS.maxQuads }),
    framingBytes: 4096,
  }),
});
