// AWAI-4717: Same-origin Yataverse /ipfs basemap loader with fail-closed two-pin verification.
// Zero external map APIs or third-party tile servers are permitted at runtime.
import {
  getBasemapLayer,
  resolveSameOriginBasemapUrl,
  verifyTwoPinUncompressedBytes,
  type BasemapLayerId,
} from '../../../ontology/geo-basemap/basemap-manifest.mts';

export interface LoadedBasemapLayer {
  readonly layerId: BasemapLayerId;
  readonly cid: string;
  readonly yataversePath: string;
  readonly gzipBytes: number;
  readonly rawBytes: number;
  readonly sha256: string;
  readonly verified: true;
  readonly featureCount: number;
  readonly geojson: {
    type: 'FeatureCollection';
    features: Array<{
      type: 'Feature';
      properties?: Record<string, unknown> | null;
      geometry?: unknown;
    }>;
  };
}

export interface LoadBasemapOptions {
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
  readonly decompressGzip?: (bytes: Uint8Array) => Promise<Uint8Array>;
  readonly sha256Hex?: (bytes: Uint8Array) => Promise<string>;
}

const memoryCache = new Map<string, Promise<LoadedBasemapLayer>>();

async function defaultDecompressGzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('basemap-decompress-unsupported: DecompressionStream gzip unavailable');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

async function defaultSha256Hex(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('basemap-sha256-unsupported: crypto.subtle unavailable');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export function clearBasemapLoaderCache(): void {
  memoryCache.clear();
}

export async function loadVerifiedBasemapLayer(
  layerId: BasemapLayerId,
  opts: LoadBasemapOptions = {},
): Promise<LoadedBasemapLayer> {
  const layer = getBasemapLayer(layerId);
  if (!layer) throw new Error('basemap-unknown-layer: ' + layerId);

  const resolvedUrl = resolveSameOriginBasemapUrl(layer.yataversePath, opts.baseUrl ?? '');
  const useCache = !opts.fetchImpl && !opts.decompressGzip && !opts.sha256Hex;
  const cacheKey = (opts.baseUrl ?? '') + '|' + layerId;

  if (useCache && memoryCache.has(cacheKey)) {
    return memoryCache.get(cacheKey)!;
  }

  const task = (async (): Promise<LoadedBasemapLayer> => {
    const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    const decompressGzip = opts.decompressGzip ?? defaultDecompressGzip;
    const sha256Hex = opts.sha256Hex ?? defaultSha256Hex;

    const res = await fetchImpl(resolvedUrl, { credentials: 'omit' });
    if (!res.ok) {
      throw new Error('basemap-fetch-failed: ' + layerId + ' status=' + res.status);
    }
    const gzBytes = new Uint8Array(await res.arrayBuffer());
    if (gzBytes.byteLength !== layer.gzipBytes) {
      throw new Error(
        'basemap-gzip-length-mismatch: expected ' + layer.gzipBytes + ', got ' + gzBytes.byteLength,
      );
    }

    const rawBytes = await decompressGzip(gzBytes);
    const actualSha = await sha256Hex(rawBytes);
    verifyTwoPinUncompressedBytes(rawBytes, layer, actualSha);

    const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as {
      type?: unknown;
      features?: unknown;
    };
    if (!parsed || parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) {
      throw new Error('basemap-geojson-invalid: expected FeatureCollection for ' + layerId);
    }

    return {
      layerId,
      cid: layer.cid,
      yataversePath: layer.yataversePath,
      gzipBytes: gzBytes.byteLength,
      rawBytes: rawBytes.byteLength,
      sha256: actualSha,
      verified: true,
      featureCount: parsed.features.length,
      geojson: parsed as LoadedBasemapLayer['geojson'],
    };
  })();

  if (useCache) {
    memoryCache.set(cacheKey, task);
    task.catch(() => {
      memoryCache.delete(cacheKey);
    });
  }
  return task;
}
