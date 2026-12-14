// Worker bundlers resolve the literal import at each call site. The loopback
// runtime installs a loader for exactly these local assets before serving jobs.
export type MediaAsset =
  | './foundry-aac-decoder.wasm'
  | './foundry-video-decoder.wasm'
  | '@embedpdf/pdfium/pdfium.wasm'
  | '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'
  | '@tesseract.js-data/jpn/4.0.0_best_int/jpn.traineddata.gz'
  | 'tesseract.js-core/tesseract-core-lstm.wasm'
  | './foundry-mpg123.wasm'
  | './foundry-mp3-encoder.wasm';

type Binary = WebAssembly.Module | ArrayBuffer;
type Loader = (asset: MediaAsset) => Promise<Binary>;
let local: Loader | undefined;

export function installMediaAssetLoader(load: Loader) {
  if (local && local !== load) throw new Error('Media asset loader already configured');
  local = load;
}

export async function mediaAsset<T extends Binary>(name: MediaAsset, bundled: () => Promise<{ default: T }>) {
  if (!local) return bundled();
  return { default: await local(name) as T };
}
