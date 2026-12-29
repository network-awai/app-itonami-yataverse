// AWAI-4751: Strict scale-gated lazy browser loader for self-hosted Yataverse /ipfs
// astronomical catalogs (L2 Minor Bodies, L3 Stars+Messier, L4 Galaxies+Clusters).
// Zero node:* imports, zero external runtime APIs, fail-closed two-pin SHA-256 verification.
import {
  COSMIC_CATALOG_MANIFEST,
  resolveSameOriginCatalogUrl,
  selectCatalogsForActiveScale,
  verifyCosmicCatalogTwoPin,
  type CosmicCatalogEntry,
  type CosmicCatalogId,
  type CosmicCatalogManifest,
} from '../../../ontology/cosmic-frame/cosmic-catalog-manifest.mts';
import {
  epochMsToJulianDate,
  type CosmicScaleId,
} from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';

export interface L2MinorBodyItem {
  readonly id: string;
  readonly name: string;
  readonly designation: string;
  readonly bodyClass: 'dwarf-planet' | 'asteroid' | 'comet' | 'tno' | 'centaur' | 'neo';
  readonly aAu: number;
  readonly e: number;
  readonly incDeg: number;
  readonly lonAscNodeDeg: number;
  readonly argPeriDeg: number;
  readonly meanAnomEpochDeg: number;
  readonly epochJd: number;
  readonly orbitalPeriodYears: number;
  readonly radiusKm: number;
  readonly provenance: string;
}

export interface EvaluatedMinorBody extends L2MinorBodyItem {
  readonly positionAu: [number, number, number];
  readonly distanceAu: number;
  readonly orbitRingAu: ReadonlyArray<[number, number, number]>;
}

export interface L3StarItem {
  readonly id: string;
  readonly kind: 'star';
  readonly name: string;
  readonly raDeg: number;
  readonly decDeg: number;
  readonly distanceLy: number;
  readonly vMag: number;
  readonly spectralClass: string;
  readonly galacticLonDeg: number;
  readonly galacticLatDeg: number;
  readonly xLy: number;
  readonly yLy: number;
  readonly zLy: number;
  readonly provenance: string;
}

export interface L3MessierItem {
  readonly id: string;
  readonly kind: 'messier';
  readonly messierId: string;
  readonly name: string;
  readonly objectType: string;
  readonly raDeg: number;
  readonly decDeg: number;
  readonly distanceLy: number;
  readonly constellation: string;
  readonly galacticLonDeg: number;
  readonly galacticLatDeg: number;
  readonly xLy: number;
  readonly yLy: number;
  readonly zLy: number;
  readonly provenance: string;
}

export interface L4GalaxyItem {
  readonly id: string;
  readonly name: string;
  readonly catalogRef: string;
  readonly objectType: 'Galaxy' | 'GalaxyGroup' | 'GalaxyCluster' | 'Supercluster' | 'Void';
  readonly galacticLonDeg: number;
  readonly galacticLatDeg: number;
  readonly distanceMpc: number;
  readonly redshiftZ: number;
  readonly sgxMpc: number;
  readonly sgyMpc: number;
  readonly sgzMpc: number;
  readonly note: string;
  readonly provenance: string;
}

export type LoadedCosmicCatalogPayload =
  | {
      readonly kind: 'l2';
      readonly items: readonly L2MinorBodyItem[];
    }
  | {
      readonly kind: 'l3';
      readonly stars: readonly L3StarItem[];
      readonly messier: readonly L3MessierItem[];
    }
  | {
      readonly kind: 'l4';
      readonly items: readonly L4GalaxyItem[];
    };

export interface LoadedCosmicCatalog {
  readonly id: CosmicCatalogId;
  readonly scale: 'solar-system' | 'milky-way' | 'cosmos';
  readonly cid: string;
  readonly url: string;
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly featureCount: number;
  readonly license: string;
  readonly sourceProvenance: string;
  readonly verified: true;
  readonly data: LoadedCosmicCatalogPayload;
}

export interface ScaleCatalogLoadResult {
  readonly scale: CosmicScaleId;
  readonly catalog: LoadedCosmicCatalog | null;
  readonly fetchedUrls: readonly string[];
  readonly skippedCatalogCount: number;
  readonly verified: boolean;
}

export interface LoadCosmicCatalogOptions {
  readonly baseUrl?: string;
  readonly manifest?: CosmicCatalogManifest;
  readonly fetchImpl?: typeof fetch;
  readonly decompressGzip?: (bytes: Uint8Array) => Promise<Uint8Array>;
  readonly sha256Hex?: (bytes: Uint8Array) => Promise<string>;
}

const memoryCache = new Map<string, Promise<LoadedCosmicCatalog>>();

async function defaultDecompressGzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('cosmic-catalog-decompress-unsupported: DecompressionStream gzip unavailable');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

async function defaultSha256Hex(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('cosmic-catalog-sha256-unsupported: crypto.subtle unavailable');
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

export function clearCosmicCatalogLoaderCache(): void {
  memoryCache.clear();
}

function parseCatalogPayload(entry: CosmicCatalogEntry, rawJson: unknown): LoadedCosmicCatalogPayload {
  if (!rawJson || typeof rawJson !== 'object') {
    throw new Error('cosmic-catalog-json-invalid: expected object for ' + entry.id);
  }
  const rec = rawJson as Record<string, unknown>;
  if (entry.scale === 'solar-system') {
    if (!Array.isArray(rec.items)) {
      throw new Error('cosmic-catalog-json-invalid: missing items array for ' + entry.id);
    }
    return { kind: 'l2', items: rec.items as L2MinorBodyItem[] };
  }
  if (entry.scale === 'milky-way') {
    if (!Array.isArray(rec.stars) || !Array.isArray(rec.messier)) {
      throw new Error('cosmic-catalog-json-invalid: missing stars/messier arrays for ' + entry.id);
    }
    return {
      kind: 'l3',
      stars: rec.stars as L3StarItem[],
      messier: rec.messier as L3MessierItem[],
    };
  }
  if (!Array.isArray(rec.items)) {
    throw new Error('cosmic-catalog-json-invalid: missing items array for ' + entry.id);
  }
  return { kind: 'l4', items: rec.items as L4GalaxyItem[] };
}

export async function loadCosmicCatalogForScale(
  scale: CosmicScaleId,
  opts: LoadCosmicCatalogOptions = {},
): Promise<ScaleCatalogLoadResult> {
  const manifest = opts.manifest ?? COSMIC_CATALOG_MANIFEST;
  const selected = selectCatalogsForActiveScale(manifest, scale);
  const skippedCatalogCount = Math.max(0, manifest.catalogs.length - selected.length);

  // Strict scale-gated lazy LOD: L0 and L1 perform ZERO cosmic catalog fetches.
  if (selected.length === 0) {
    return {
      scale,
      catalog: null,
      fetchedUrls: [],
      skippedCatalogCount,
      verified: false,
    };
  }

  const entry = selected[0]!;
  const resolvedUrl = resolveSameOriginCatalogUrl(entry.url, opts.baseUrl ?? '');
  const useCache = !opts.fetchImpl && !opts.decompressGzip && !opts.sha256Hex && !opts.manifest;
  const cacheKey = (opts.baseUrl ?? '') + '|' + entry.id + '|' + entry.cid;

  if (useCache && memoryCache.has(cacheKey)) {
    const catalog = await memoryCache.get(cacheKey)!;
    return {
      scale,
      catalog,
      fetchedUrls: [resolvedUrl],
      skippedCatalogCount,
      verified: true,
    };
  }

  const task = (async (): Promise<LoadedCosmicCatalog> => {
    const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    const decompressGzip = opts.decompressGzip ?? defaultDecompressGzip;
    const sha256Hex = opts.sha256Hex ?? defaultSha256Hex;

    const res = await fetchImpl(resolvedUrl, { credentials: 'omit' });
    if (!res.ok) {
      throw new Error('cosmic-catalog-fetch-failed: ' + entry.id + ' status=' + res.status);
    }
    const gzBytes = new Uint8Array(await res.arrayBuffer());
    const actualCompSha = await sha256Hex(gzBytes);
    if (gzBytes.byteLength !== entry.compressedBytes) {
      throw new Error(
        'cosmic-catalog-compressed-length-mismatch: expected ' + entry.compressedBytes + ', got ' + gzBytes.byteLength,
      );
    }
    if (actualCompSha.toLowerCase() !== entry.compressedSha256) {
      throw new Error(
        'cosmic-catalog-compressed-sha256-mismatch: expected ' + entry.compressedSha256 + ', got ' + actualCompSha,
      );
    }
    const rawBytes = await decompressGzip(gzBytes);
    const actualRawSha = await sha256Hex(rawBytes);
    verifyCosmicCatalogTwoPin(gzBytes, rawBytes, entry, actualCompSha, actualRawSha);

    const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as unknown;
    const data = parseCatalogPayload(entry, parsed);

    return {
      id: entry.id,
      scale: entry.scale,
      cid: entry.cid,
      url: entry.url,
      compressedBytes: gzBytes.byteLength,
      compressedSha256: actualCompSha,
      rawBytes: rawBytes.byteLength,
      rawSha256: actualRawSha,
      featureCount: entry.featureCount,
      license: entry.license,
      sourceProvenance: entry.sourceProvenance,
      verified: true,
      data,
    };
  })();

  if (useCache) {
    memoryCache.set(cacheKey, task);
    task.catch(() => {
      memoryCache.delete(cacheKey);
    });
  }

  const catalog = await task;
  return {
    scale,
    catalog,
    fetchedUrls: [resolvedUrl],
    skippedCatalogCount,
    verified: true,
  };
}

// ── Scale-gated Keplerian minor-body propagator (called ONLY when activeScale === 'solar-system') ──

const DEG_TO_RAD = Math.PI / 180;

function wrapRadTwoPi(rad: number): number {
  const twoPi = Math.PI * 2;
  const m = rad % twoPi;
  return m < 0 ? m + twoPi : m;
}

function solveEccentricAnomalyHighE(meanAnomRad: number, e: number): number {
  let E = e > 0.8 ? Math.PI : meanAnomRad;
  for (let i = 0; i < 12; i += 1) {
    const f = E - e * Math.sin(E) - meanAnomRad;
    const fp = 1 - e * Math.cos(E);
    const delta = f / fp;
    E -= delta;
    if (Math.abs(delta) < 1e-8) break;
  }
  return E;
}

function rotateMinorBodyPoint(
  xPrime: number,
  yPrime: number,
  wRad: number,
  omRad: number,
  iRad: number,
): [number, number, number] {
  const cosW = Math.cos(wRad);
  const sinW = Math.sin(wRad);
  const cosO = Math.cos(omRad);
  const sinO = Math.sin(omRad);
  const cosI = Math.cos(iRad);
  const sinI = Math.sin(iRad);
  const x = (cosW * cosO - sinW * sinO * cosI) * xPrime + (-sinW * cosO - cosW * sinO * cosI) * yPrime;
  const y = (cosW * sinO + sinW * cosO * cosI) * xPrime + (-sinW * sinO + cosW * cosO * cosI) * yPrime;
  const z = (sinW * sinI) * xPrime + (cosW * sinI) * yPrime;
  return [x, y, z];
}

export function evaluateMinorBodiesAtEpoch(
  items: readonly L2MinorBodyItem[],
  epochMs: number,
): EvaluatedMinorBody[] {
  const jd = epochMsToJulianDate(epochMs);
  return items.map((item) => {
    const periodDays = Math.max(1, item.orbitalPeriodYears * 365.25);
    const nRadPerDay = (Math.PI * 2) / periodDays;
    const M = wrapRadTwoPi(item.meanAnomEpochDeg * DEG_TO_RAD + nRadPerDay * (jd - item.epochJd));
    const e = Math.max(0, Math.min(0.99, item.e));
    const E = solveEccentricAnomalyHighE(M, e);
    const b = item.aAu * Math.sqrt(1 - e * e);
    const wRad = item.argPeriDeg * DEG_TO_RAD;
    const omRad = item.lonAscNodeDeg * DEG_TO_RAD;
    const iRad = item.incDeg * DEG_TO_RAD;
    const positionAu = rotateMinorBodyPoint(item.aAu * (Math.cos(E) - e), b * Math.sin(E), wRad, omRad, iRad);
    const distanceAu = Math.hypot(positionAu[0], positionAu[1], positionAu[2]);

    const orbitRingAu: Array<[number, number, number]> = [];
    for (let k = 0; k <= 64; k += 1) {
      const ang = (k / 64) * Math.PI * 2;
      orbitRingAu.push(rotateMinorBodyPoint(item.aAu * (Math.cos(ang) - e), b * Math.sin(ang), wRad, omRad, iRad));
    }

    return {
      ...item,
      positionAu,
      distanceAu: Math.round(distanceAu * 10000) / 10000,
      orbitRingAu,
    };
  });
}
