import { isMediaRid } from '../../src/osdk/media-references.mts';
import { vectorScorer } from '../../src/osdk/nearest-neighbors.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { extractPdfText } from './foundry-media-pdf.mts';
import type { EmbedTexts } from './foundry-text-nearest-neighbors.mts';

export type DocumentSource = { mediaSetRid: string; mediaItemRid: string };
export type DocumentContext = { documents: DocumentSource[] } & ({
  mode: 'fullText';
} | {
  mode: 'relevantChunks'; embeddingModel: string; limit?: number; chunkSize?: number; overlap?: number;
});
export type DocumentAccess = {
  readMedia(source: DocumentSource, signal: AbortSignal): Promise<Response>;
  readBody(source: Response, limit: number): Promise<Uint8Array<ArrayBuffer> | null>;
  embed: EmbedTexts;
};
export type DocumentPassage = { text: string; citation: string };

const maxDocuments = 8;
const maxPdfBytes = 8 * 1024 * 1024;
const maxExtractedBytes = 256 * 1024;
const maxContextBytes = 128 * 1024;
const maxChunks = 64;
const maxChunkSize = 4096;
const batchSize = 16;

const badConfig = () => new StoreError(503, 'UNAVAILABLE', 'AipStudioUnavailable');
const tooLarge = () => new StoreError(400, 'INVALID_ARGUMENT', 'ContextSizeExceededLimit');

function documentSettings(config: DocumentContext) {
  if (!Array.isArray(config?.documents) || config.documents.length < 1 || config.documents.length > maxDocuments
      || config.documents.some(source => !isMediaRid(source?.mediaSetRid, 'set') || !isMediaRid(source?.mediaItemRid, 'item'))
      || new Set(config.documents.map(({ mediaSetRid, mediaItemRid }) => JSON.stringify([mediaSetRid, mediaItemRid]))).size !== config.documents.length) {
    throw badConfig();
  }
  if (config.mode === 'fullText') return config;
  if (config.mode !== 'relevantChunks' || typeof config.embeddingModel !== 'string'
      || !config.embeddingModel.trim() || config.embeddingModel.length > 256) throw badConfig();
  const chunkSize = config.chunkSize ?? maxChunkSize;
  const overlap = config.overlap ?? Math.min(512, chunkSize - 1);
  const limit = config.limit ?? 5;
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > maxChunkSize
      || !Number.isInteger(overlap) || overlap < 0 || overlap >= chunkSize
      || !Number.isInteger(limit) || limit < 1 || limit > 16) throw badConfig();
  return { ...config, chunkSize, overlap, limit };
}

function passage(text: string, source: DocumentSource, page: number): DocumentPassage {
  const citation = '<citation><mediaSetKey>' + source.mediaSetRid + '</mediaSetKey><mediaItemKey>'
    + source.mediaItemRid + '</mediaItemKey><page>' + page + '</page></citation>';
  return { text, citation };
}

async function pagesOf(source: DocumentSource, access: DocumentAccess, signal: AbortSignal): Promise<string[]> {
  signal.throwIfAborted();
  const media = await access.readMedia(source, signal);
  if ((media.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() !== 'application/pdf') {
    await media.body?.cancel();
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedDocumentType');
  }
  const bytes = await access.readBody(media, maxPdfBytes);
  if (!bytes) throw tooLarge();
  signal.throwIfAborted();
  try {
    const result = await extractPdfText(bytes, {
      range: { start: 0 }, mode: 'ELECTRONIC', languages: [], maxPages: 128, signal,
    }, maxExtractedBytes);
    return JSON.parse(result);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof RangeError || (error instanceof Error && /exceed|limit/i.test(error.message))) throw tooLarge();
    throw new StoreError(400, 'INVALID_ARGUMENT', 'DocumentTextUnavailable');
  }
}

async function rank(query: string, candidates: DocumentPassage[], model: string, limit: number, embed: EmbedTexts, signal: AbortSignal) {
  if (!candidates.length) return [];
  let scorer: ReturnType<typeof vectorScorer> | undefined;
  let dimension: number | undefined;
  const ranked: { index: number; score: number }[] = [];
  for (let index = 0; index < candidates.length; index += batchSize) {
    signal.throwIfAborted();
    const batch = candidates.slice(index, index + batchSize).map(item => item.text);
    const vectors = await embed(model, scorer ? batch : [query, ...batch], dimension, signal);
    if (!scorer) {
      const queryVector = vectors.shift()!;
      dimension = queryVector.length;
      if (queryVector.every(value => value === 0)) {
        throw new StoreError(502, 'UNAVAILABLE', 'InvalidEmbeddingResponse');
      }
      scorer = vectorScorer('COSINE_SIMILARITY', queryVector);
    }
    for (const [offset, vector] of vectors.entries()) {
      const score = scorer(vector);
      if (score !== undefined) ranked.push({ index: index + offset, score });
    }
  }
  return ranked.sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit).map(({ index }) => candidates[index]);
}

export async function studioDocumentPassages(config: DocumentContext | undefined, text: string,
  access: DocumentAccess, signal: AbortSignal): Promise<DocumentPassage[]> {
  if (config === undefined) return [];
  const settings = documentSettings(config);
  const candidates: DocumentPassage[] = [];
  for (const source of settings.documents) {
    for (const [index, page] of (await pagesOf(source, access, signal)).entries()) {
      if (!page.trim()) continue;
      if (settings.mode === 'fullText') {
        candidates.push(passage(page, source, index + 1));
      } else {
        const characters = Array.from(page);
        const step = settings.chunkSize - settings.overlap;
        for (let offset = 0; offset < characters.length; offset += step) {
          const end = Math.min(characters.length, offset + settings.chunkSize);
          const part = characters.slice(offset, end).join('').trim();
          if (part) candidates.push(passage(part, source, index + 1));
          if (candidates.length > maxChunks) throw tooLarge();
          if (end === characters.length) break;
        }
      }
    }
  }
  // Authorize and load every document before sending the first chunk for embedding.
  const passages = settings.mode === 'fullText' ? candidates
    : await rank(text, candidates, settings.embeddingModel, settings.limit, access.embed, signal);
  if (new TextEncoder().encode(JSON.stringify(passages)).byteLength > maxContextBytes) throw tooLarge();
  return passages;
}
