import { DEFAULT_LIMITS as ONTOLOGY_LIMITS, iriTerm } from '../ontology.mts';
import { encodeDagCbor } from '../dag-cbor.mts';

// Every admitted source fact has a registered, nonempty type and connector.
// Even a fact with no attributes has to encode both provenance fields.
const minimumFactBytes = encodeDagCbor({ 'ontology/type': 'x', 'ontology/source': 's' }).length;
const expandedBytes = 256 * 1024 * 1024;
const storedBytes = 2 * ONTOLOGY_LIMITS.maxBytes;
// Preserve the previous sum of source, RDF and stored block limits.
// A wider source can only consume capacity left unused by the other two.
const maxStoredAndExpandedBytes = storedBytes + expandedBytes + 4 * ONTOLOGY_LIMITS.maxBytes;
// The smallest normalized quad needs three nonempty one-byte IRIs.
const term = iriTerm('x');
const minimumRowBytes = encodeDagCbor({ subject: term, predicate: term, object: term }).length;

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
  maxStoredAndExpandedBytes: 24 * 1024 * 1024,
  packed: Object.freeze({
    maxBytes: 16 * 1024 * 1024,
    maxLegacyQuads: 50_000,
  }),
});

const {
  packed: _workerPacked,
  maxStoredAndExpandedBytes: _workerCombined,
  ...WORKER_BASE_LIMITS
} = WORKER_SNAPSHOT_LIMITS;

// Foundry reads resolve deployment-pinned CIDs and enforce their source's access boundary.
// Permit multiple 10,000-object pages within the ontology format limits.
// Keep public reads, Dataset rows and file changes at their existing limits.
export const FOUNDRY_SNAPSHOT_LIMITS = Object.freeze({
  ...WORKER_BASE_LIMITS,
  maxOntologyFacts: ONTOLOGY_LIMITS.maxFacts,
  // Deployment-pinned object snapshots may carry a large RDF projection.
  // The block budget excludes bounded CAR framing for encrypted reads.
  objectPayload: Object.freeze({
    // Reject impossible array lengths before decoding. Stored and expanded
    // bytes are checked independently, including on warm reads.
    maxOntologyFacts: Math.floor(ONTOLOGY_LIMITS.maxBytes / minimumFactBytes),
    // One section for all source blocks, another only for the dedicated
    // packed RDF block. A raw snapshot still fits in a single section.
    maxSectionBytes: Number(ONTOLOGY_LIMITS.maxBytes),
    // Use independent frames only for sources that could not previously
    // be published. Never inflate the whole facts block into a buffer.
    factFrames: Object.freeze({
      thresholdBytes: Number(ONTOLOGY_LIMITS.maxBytes),
      // Bound total decoding separately from the section and single-value caps.
      maxBytes: 8 * ONTOLOGY_LIMITS.maxBytes,
    }),
    maxBytes: storedBytes,
    maxStoredAndExpandedBytes,
    maxQuads: Math.floor(expandedBytes / minimumRowBytes),
    packed: Object.freeze({ maxBytes: expandedBytes, maxLegacyQuads: ONTOLOGY_LIMITS.maxQuads }),
    framingBytes: 4096,
  }),
});
