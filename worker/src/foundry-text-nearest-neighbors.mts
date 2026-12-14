// Thin Worker adapter delegating text nearest-neighbor embedding helpers
// to the canonical shared Node/workerd implementation.
export {
  prepareTextNeighbors,
  requestEmbeddingTexts,
  requestEmbeddings,
  searchByText,
  type EmbedTexts,
  type QueryEmbedding,
} from '../../src/osdk/text-nearest-neighbors.mts';
