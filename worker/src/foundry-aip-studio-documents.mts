// Thin Worker adapter delegating AIP Studio PDF document passage helpers to src/osdk/aip-agents-runtime.mts
// while injecting the Worker's bundled PDFium text extractor.
import {
  studioDocumentPassages as sharedStudioDocumentPassages,
  type DocumentAccess,
  type DocumentContext,
  type DocumentPassage,
  type DocumentSource,
} from '../../src/osdk/aip-agents-runtime.mts';
import { extractPdfText } from './foundry-media-pdf.mts';

export { type DocumentAccess, type DocumentContext, type DocumentPassage, type DocumentSource };

export function studioDocumentPassages(
  config: DocumentContext | undefined,
  text: string,
  access: DocumentAccess,
  signal: AbortSignal,
): Promise<DocumentPassage[]> {
  return sharedStudioDocumentPassages(
    config,
    text,
    { ...access, extractPdfText: access.extractPdfText ?? extractPdfText },
    signal,
  );
}
